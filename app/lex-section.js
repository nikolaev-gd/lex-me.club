// lex-section.js — the frame of a section of Lex, on the page, the Mac app and the extension.
// It draws what every section has: the top bar with the title and the gear, the status line,
// a line of a list with the unread dot and the three dots, the screens inside a section with
// the way back, the watch over the server, the opening of an item. A section gives only what
// is its own: what stands in a line, what lies in the menu, what the head of an open item
// holds, which signals of the server mean «look again». A new section gets the rest by asking
// for a frame. The iPhone has the same frame in SectionFrame.swift. docs/spec/27-sections.md.
//
// No chrome.* and no word about any one section: every window loads this file, and not every
// window has every section.
//
// createFrame takes:
//   title          the name of the section
//   cls            one more class on the root, the section's own styles hang on it
//   back           the arrow of the window, see lex-back.js; 'own' — the section stands in a place of its own (not the
//                  page): the arrow is a button of its own bar and leads only inside this frame
//   out()          { title, go } of what stands outside the place, for the arrow on the first screen; null — none
//   root()         { title, go } of the screen outside the section the person comes from (the main page of the
//                  people), or null: the arrow of the section's first two screens leads there at once, and the
//                  section's own first screen is no stop on the way: with a root it is never shown, the screen the
//                  section is entered on stands over it
//   tools          buttons of the bar, on the first screen only; a button with an icon is
//                  iconButton(cls + ' lex-section-icon', svg, title, onClick), a zone of 44 (В7.11)
//   gear()         what the gear opens; no gear without it
//   signals,       the channel of the database's signals (lex-account-events.js) and which of
//   events         them mean «look again» for this section; no channel — no watch. The frame
//                  never asks the server on a timer (Gennady, 2026-11-13).
//   check(signal)  the look itself: signal — what came ({ event, payload }), null — a look to
//                  catch up, the channel being open again
//   onBack(id)     the person came back to this screen
(function (global) {
  'use strict';

  // A look that gave no answer for this long counts as failed, and the next one may go.
  const STUCK_MS = 15000;
  // A failed look is tried again after these pauses: something changed and is not on the
  // screen yet. This is no watch for news — it stops at the first good look.
  const AGAIN_MS = [1000, 2000, 5000, 10000, 20000, 30000];

  // The gear of a section — the drawing of Settings of the sidebar (wc-panel.js, webchat/index.html, lex-flow.js): one gear on
  // the screen, not two of a different drawing (the tester of the panel, 19.12.2026).
  const GEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.08 4.34 L11.01 2.45 L12.99 2.45 L13.92 4.34 L16.06 5.22 L18.05 4.55 L19.45 5.95 L18.78 7.94 L19.66 10.08 L21.55 11.01 L21.55 12.99 L19.66 13.92 L18.78 16.06 L19.45 18.05 L18.05 19.45 L16.06 18.78 L13.92 19.66 L12.99 21.55 L11.01 21.55 L10.08 19.66 L7.94 18.78 L5.95 19.45 L4.55 18.05 L5.22 16.06 L4.34 13.92 L2.45 12.99 L2.45 11.01 L4.34 10.08 L5.22 7.94 L4.55 5.95 L5.95 4.55 L7.94 5.22 Z"/><circle cx="12" cy="12" r="3.1"/></svg>';
  const DOTS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5h.01M12 12h.01M12 19h.01"/></svg>';
  // The pin of a pinned chat (В7.34), the same drawing as Pin in the menu of a chat (lex-send-later.js).
  const PIN = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Pinned"><path d="M12 17v5"/><path d="M8 3h8"/><path d="M9 3v7l-3 4h12l-3-4V3"/></svg>';
  // Mute in the card of a person (В7.41): the crossed bell 14 right after the name.
  const MUTED = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Muted"><path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5"/><path d="M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="M2 2l20 20"/></svg>';

  function make(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function button(cls, text, onClick) {
    const b = make('button', cls, text);
    b.type = 'button';
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  function iconButton(cls, icon, title, onClick) {
    const b = button(cls, null, onClick);
    b.innerHTML = icon;
    b.title = title;
    b.setAttribute('aria-label', title);
    return b;
  }

  const gearButton = (onClick) => iconButton('lex-section-gear lex-section-icon', GEAR, 'Settings', onClick);

  function newOpId() {
    if (global.LexTurnId && typeof global.LexTurnId.newOpId === 'function') return global.LexTurnId.newOpId();   // the one generator
    if (global.crypto && global.crypto.randomUUID) return global.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
  }

  // ── the three dots ──────────────────────────────────────────────────────────
  // The menu stands in the frame, outside the list: a list scrolls and would cut it.
  let closeMenu = null;

  function openMenu(anchor, items, host) {
    const again = closeMenu && closeMenu.anchor === anchor;
    if (closeMenu) closeMenu();
    if (again) return;
    const menu = make('div', 'lex-section-menu');
    menu.setAttribute('role', 'menu');
    // A press on the dots themselves is theirs: it closes the menu by the check above.
    const onPress = (e) => {
      const path = e.composedPath();
      if (!path.includes(menu) && !path.includes(anchor)) close();
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const close = () => {
      closeMenu = null;
      menu.remove();
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
    for (const it of items) {
      const item = button('lex-section-menu-item', it.label, () => { close(); it.onSelect(); });
      item.setAttribute('role', 'menuitem');
      menu.appendChild(item);
    }
    host.appendChild(menu);
    const h = host.getBoundingClientRect();
    const a = anchor.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    // The menu hangs from the right end of the dots. A list has no room below its last line.
    const floor = host.classList.contains('lex-section') ? h.bottom : window.innerHeight;
    const below = a.bottom + 4 + m.height <= floor - 4;
    menu.style.left = `${Math.max(4, a.right - h.left - m.width)}px`;
    menu.style.top = `${Math.max(4, (below ? a.bottom + 4 : a.top - m.height - 4) - h.top)}px`;
    closeMenu = close;
    closeMenu.anchor = anchor;
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
  }

  // items: [{ label, onSelect }]. host: where the menu stands, the frame when not named. cls — one
  // more class: `lex-section-icon` makes the dots a button of a bar, a zone of 44 (the head of a news).
  function moreButton(items, host, cls) {
    const b = iconButton(`lex-section-more${cls ? ` ${cls}` : ''}`, DOTS, 'More', () => {
      openMenu(b, items, host || b.closest('.lex-section'));
    });
    return b;
  }

  // ── a line of a list ────────────────────────────────────────────────────────
  // What stands in it is the section's: title, sub, mark (a small label at the title), dot
  // (not read yet), strong (bold whatever is read), wrap (the title and the sub take several
  // lines), end (a node at the right end of the sub line), more (the menu of the dots), id and
  // cls (of the main button), onClick. A line with a time has more: time (at the right end
  // of the title, listTime), pinned (the pin before the time) and bot (the last message is the
  // bot's: «Agent:» before it), and lead — the photo or the letter of the person 48 at the left
  // (LexMessage.avatar, В7.12; New orders — LexMessage.avatarMark), 12 before the words; the dot of
  // the unread then stands left of the photo. Its menu is the menu of a chat (lex-chat-menu.js).
  // unread — what the number of the unread of the line counts (В7.48): { chat: key }, { order: number }
  // or { section: id }; it stands at the right end of the sub line, and with a number the dot does not.
  // draft — the key of the chat of the line: while the chat has a draft (lex-drafts.js) the sub line says
  // «Draft:» in red and its first words, as in Telegram, in place of the last message (draftSub below).
  // lex — what the agent «Кто это» waits for in this chat (В7.54, the mark `whois.wait`: { kind, text }): the sub line
  // says «Lex:» and the headline of the agent's word in place of the last message, as «Draft:» does — «Lex:» in
  // `--attention` when it waits for a word of Gennady (a guess, a question), in `--fg` for an attach done by itself.
  // chat — the line opens a chat: a line of its own look, chatRow below.
  function row(o) {
    if (o.chat) return chatRow(o);
    const el = make('div', 'lex-section-row');
    // What the line was drawn from: its press, its menu and its own sub line read it when they are used, so a line kept in
    // place under a fresh drawing (LexMessage.morph, wc-messenger.js patch, 03.12.2026) does what the fresh one says.
    el.__row = o;
    const now = () => el.__row || o;
    // A line with a slot of the number takes its dot and its bold title from the number alone (chat_read_one.sql: one
    // «read» of a chat on the server — the number, the dot and the bold agree); `dot` is for a line with no slot.
    el.classList.toggle('is-unread', !!o.dot && !o.unread);
    el.classList.toggle('is-strong', !!o.strong);
    el.classList.toggle('is-wrap', !!o.wrap);
    // subLines: 3 — the title on one line, the sub on up to three (a block of memory of an agent, board AgMemory).
    el.classList.toggle('is-sub3', o.subLines === 3);
    el.classList.toggle('is-chat', o.time != null || !!o.pinned);
    el.classList.toggle('has-lead', !!o.lead);
    el.classList.toggle('is-muted', !!o.muted);
    const main = button(`lex-section-row-main${o.cls ? ` ${o.cls}` : ''}`, null, o.onClick ? (e) => { const f = now().onClick; if (f) f(e); } : null);
    if (o.id != null) main.dataset.id = o.id;
    // With a photo the words go into a block of their own, right of it.
    let words = main;
    if (o.lead) {
      main.appendChild(o.lead);
      words = make('span', 'lex-section-row-words');
      main.appendChild(words);
    }
    const top = make('span', 'lex-section-row-top');
    top.appendChild(make('span', 'lex-section-row-title', o.title));
    if (o.muted) {
      const bell = make('span', 'lex-section-row-muted');
      bell.innerHTML = MUTED;
      top.appendChild(bell);
    }
    if (o.mark) top.appendChild(make('span', 'lex-section-mark', o.mark));
    if (o.pinned) {
      const pin = make('span', 'lex-section-row-pin');
      pin.innerHTML = PIN;
      top.appendChild(pin);
    }
    if (o.time) top.appendChild(make('span', 'lex-section-row-time', o.time));
    words.appendChild(top);
    const sub = () => rowSub(o, now);
    // The status dot of the line (В7.136, statusDot below) stands where the unread of a chat of Lex or of an agent stood: a
    // line with it has no yellow dot of the unread — the dot says «done» while such a chat is unread, the title is bold.
    // A line with the number of people keeps its number; the dot stands left of it while Lex works in the chat.
    const st = o.status ? statusSlot(o.status, o.unread) : null;
    const num = o.unread && !(st && !o.unread.number) ? count(o.unread) : null;
    // A line of a person or of an order whose last unread word is Lex's answer: the blue dot, not the number (В7.136).
    if (num && st && o.status.chat != null) num.dataset.unreadLex = String(o.status.chat);
    const hasSub = !!(o.sub || o.draft || (o.lex && o.lex.text));
    if (o.end || (num && hasSub) || st) {
      const line = make('span', 'lex-section-row-subline');
      line.appendChild(sub());
      if (o.end) line.appendChild(o.end);
      if (st) line.appendChild(st);
      if (num) line.appendChild(num);
      words.appendChild(line);
    } else {
      if (hasSub) words.appendChild(sub());
      if (num) top.appendChild(num);
    }
    el.appendChild(main);
    if (o.more && o.more.length) {
      const b = iconButton('lex-section-more', DOTS, 'More', () => { openMenu(b, now().more || o.more, b.closest('.lex-section')); });
      el.appendChild(b);
    }
    if (num) { el.dataset.unreadHost = ''; paintCount(num); }
    if (st) { el.dataset.statusHost = ''; paintStatus(st); }
    return el;
  }

  // The words a server or an agent began with a small letter («ещё 8 вопросов»); a name written so («iPhone», a link) stays.
  const capital = (t) => String(t).replace(/^[а-яё]/, (c) => c.toUpperCase());
  // The words of the second line: the draft of the chat while it has one, what «Кто это» did there («Lex:»), else the last
  // words — with «Agent:» before the bot's, or with who says them (`who`: «Маркетолог …»; no words — the name alone). In the line
  // of a chat with a sign the name after it is the label of the sign: the colour and the air part it from the words, and they
  // start with a capital; «Ты» is not whose chat it is but who speaks, it keeps the colon.
  function rowSub(o, now) {
    const n = make('span', 'lex-section-row-sub');
    const own = () => {
      const x = now();
      const lex = x.lex && typeof x.lex === 'object' && String(x.lex.text || '').trim() ? x.lex : null;
      if (lex) return [make('span', `lex-section-row-lex${lex.kind === 'attached' ? '' : ' is-ask'}`, 'Lex:'), ' ', String(lex.text).trim()];
      if (x.who) {
        const label = !!(x.chat && x.face) && x.who !== 'Ты';
        return [make('span', `lex-section-row-who${label ? ' is-label' : ''}`, x.sub && !label ? `${x.who}:` : x.who), ...(x.sub ? [' ', label ? capital(x.sub) : x.sub] : [])];
      }
      return [...(x.bot ? [make('span', 'lex-section-row-bot', 'Agent:'), ' '] : []), x.sub || ''];
    };
    if (o.draft) draftSub(n, o.draft, own);
    else n.append(...own());
    return n;
  }

  // ── В7.34 the line of a chat ────────────────────────────────────────────────
  // THE LOOK of every line of a chat, in every list of the page. 'rail' — variant 1 «Линия» of the canvas «Список Lex: люди и
  // агенты, десять новых видов» (Gennady 01.01.2027: «давай сделаем вариант, который ты предложил, с точечками вот этими слева…
  // Внедри, пожалуйста, его везде»). The look before it («лицо у имени», 29.12.2026) had a sign and a name of an agent in every
  // second line and faces of 20: «мне не нужно видеть иконку от какого-то агента… а от людей хочется, чтобы кругляшки
  // оставались, чтоб фотография была видна».
  // One thin line runs down the left of a list, and on it stands who the line of the chat is of:
  //   a person who wrote last        — the photo large, the name and two lines of the words: when a person speaks it is seen;
  //   a person Gennady answered last — the photo small and the name alone: his own words he knows;
  //   all the rest (an agent, a chat of Lex, a feed of the base) — a dot and the topic, one line; the dot is its state (В7.136),
  //                                    a small grey one — read. No sign and no name of an agent.
  // A list whose second line is what it is about (what the search found, the agents, the feeds, a choice of chats) keeps it
  // (`full`). The iPhone: ChatLook (ChatRow.swift), the same word.
  const CHAT_LOOK = 'rail';
  // What stands on the line for a chat of a person — the photo, or the letter in grey, in a circle (only people are round), and for
  // the row «Archived», which is a door and not a chat, its sign: { person, photo, io } | { section: 'archive' }.
  function chatFace(f) {
    if (f.person != null && global.LexMessage) {
      return global.LexMessage.avatar(f.person || '?', { size: 48, photo: f.photo, io: f.io, quiet: true });
    }
    const n = make('span', 'lex-row-sign');
    n.setAttribute('aria-hidden', 'true');
    if (MARKS.section[f.section]) n.appendChild(markSvg(MARKS.section[f.section], 16, 1.8));
    return n;
  }
  // Who wrote last in a chat of a person: 'them' — the person, 'me' — Gennady, his agent, a service or nobody yet.
  // by — the server's word of it; a server before it — the ticks of his own last message say it.
  const saidOf = (by, tick) => (by === undefined ? (tick ? 'me' : 'them') : by === 'client' ? 'them' : 'me');
  // o: title — the name of the person (600; its description after « · » in grey, none with `desc: false`) or, with `topic`, what the
  // chat is about (400, as it is written: « · » of a topic parts nothing); face — chatFace (none or of anyone else — a dot); said — saidOf, a chat of a
  // person; full — the second line stands always; who, sub — the last words; pinned, end (the ticks of his last
  // message), muted, mark (a small label at the title), draft, lex, bot, unread, status, id, cls, onClick — as in row(); name — the
  // name of the chat when the title is not it (rowName); when — the day of a message the search found.
  // NO TIME in a list of chats (Gennady 01.01.2027: «убрали тайминг справа. И просто на всю ширину… чтобы там места было больше
  // сообщения»; 02.01.2027, variant A of the same canvas, «Без времени справа»): the topic, the name and the words take the whole
  // width, the number of a person stands on the line of the name, the order says what is newer and the chat itself — when.
  // A quiet line says a second line only for a draft and for a word of the agent «Кто это» («Lex:»); the last words stay in it
  // unseen (the small tile of a chat takes them, wc-board-chat.js widgetOf).
  function chatRow(o) {
    const person = !!o.face && o.face.person != null;
    const faced = person || (!!o.face && o.face.section === 'archive');
    const loud = person && !o.full && o.said !== 'me';
    const el = make('div', `lex-section-row is-chat-line is-look-${CHAT_LOOK}`);
    el.__row = o;
    const now = () => el.__row || o;
    el.classList.toggle('is-person', person);
    el.classList.toggle('is-loud', loud);
    el.classList.toggle('is-full', !!o.full);
    el.classList.toggle('is-topic', !!o.topic);
    el.classList.toggle('is-muted', !!o.muted);
    const main = button(`lex-section-row-main${o.cls ? ` ${o.cls}` : ''}`, null, o.onClick ? (e) => { const f = now().onClick; if (f) f(e); } : null);
    if (o.id != null) main.dataset.id = o.id;
    const node = make('span', 'lex-section-row-node');
    const badge = make('span', 'lex-section-row-badge');
    if (faced) {
      const face = make('span', 'lex-section-row-face');
      face.appendChild(chatFace(o.face));
      node.appendChild(face);
    } else node.appendChild(badge);
    const top = make('span', 'lex-section-row-top');
    top.appendChild(o.topic ? make('span', 'lex-section-row-title', o.title) : chatTitle(o.title, o.desc === false));
    if (o.muted) {
      const bell = make('span', 'lex-section-row-muted');
      bell.innerHTML = MUTED;
      top.appendChild(bell);
    }
    if (o.mark) top.appendChild(make('span', 'lex-section-mark', o.mark));
    const st = o.status ? statusSlot(o.status, o.unread) : null;
    const num = o.unread && !(st && !o.unread.number) ? count(o.unread) : null;
    // A line of a person or of an order whose last unread word is Lex's answer: the blue dot, not the number (В7.136).
    if (num && st && o.status.chat != null) num.dataset.unreadLex = String(o.status.chat);
    if (st) badge.appendChild(st);
    if (num) badge.appendChild(num);
    const marks = make('span', 'lex-section-row-marks');
    if (o.pinned) {
      const pin = make('span', 'lex-section-row-pin');
      pin.innerHTML = PIN;
      marks.appendChild(pin);
    }
    if (o.end) marks.appendChild(o.end);
    if (faced) marks.appendChild(badge);
    // One tree for a large row and a quiet one: a person who wrote and one answered keep the node of their row and the photo it has
    // loaded (LexBlocks.putRows).
    main.append(node, top, marks);
    if (o.when) main.appendChild(make('span', 'lex-section-row-time', o.when));
    main.appendChild(rowSub(o, now));
    el.appendChild(main);
    if (o.more && o.more.length) {
      const b = iconButton('lex-section-more', DOTS, 'More', () => { openMenu(b, now().more || o.more, b.closest('.lex-section')); });
      el.appendChild(b);
    }
    if (num) { el.dataset.unreadHost = ''; paintCount(num); }
    if (st) { el.dataset.statusHost = ''; paintStatus(st); }
    return el;
  }
  // THE ROWS OF A LIST GO TO THEIR PLACES. Every reorder slides them (Gennady 15.12.2026, as Telegram and iMessage; FLIP — First,
  // Last, Invert, Play), and so does a row that changes its height (В7.34): a person who wrote grows, one answered settles, a draft
  // comes or goes — the rows under it start where they stood and go by the difference, the photo from the size it had, the words
  // that came into a taller row dissolve in.
  // slideOf(rows, box) — before the list is drawn again: rows — [[key, row], …] as they stand; box — what scrolls the list and cuts
  // it (none — the window) → play(rows) after it, for the rows as they are now (none — the same nodes). What is off the screen does
  // not move, and nothing does when the system asks for less motion.
  const SLIDE = { duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
  const photoOf = (row) => row.querySelector('.lex-section-row-node > .lex-section-row-face > .lex-avatar');
  function slideOf(rows, box) {
    const was = new Map();
    if (!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      const v = box ? box.getBoundingClientRect() : { top: 0, bottom: global.innerHeight };
      for (const [key, row] of rows) {
        const r = row.getBoundingClientRect();
        if (!r.height || r.bottom < v.top - 80 || r.top > v.bottom + 80) continue;
        const photo = photoOf(row);
        was.set(key, { row, top: r.top, height: r.height, side: photo ? photo.getBoundingClientRect().width : 0 });
      }
    }
    return (after) => {
      const now = [];
      for (const [key, row] of after || [...was].map(([k, w]) => [k, w.row])) {
        const w = was.get(key);
        if (!w || !row.isConnected || typeof row.animate !== 'function') continue;
        // on its way still: from where it is seen now, not from where that way began
        for (const a of row.__slide || []) a.cancel();
        row.__slide = null;
        now.push({ row, w });
      }
      for (const x of now) {
        const r = x.row.getBoundingClientRect();
        x.photo = photoOf(x.row);
        const side = x.photo ? x.photo.getBoundingClientRect().width : 0;
        x.dy = x.w.top - r.top;
        x.taller = r.height - x.w.height >= 1;
        x.scale = side && x.w.side && Math.abs(x.w.side - side) >= 1 ? x.w.side / side : 1;
      }
      for (const { row, photo, dy, taller, scale } of now) {
        const played = [];
        if (Math.abs(dy) >= 1) played.push(row.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], SLIDE));
        if (scale !== 1) played.push(photo.animate([{ transform: `scale(${scale})` }, { transform: 'none' }], SLIDE));
        const words = taller ? row.querySelector('.lex-section-row-sub') : null;
        if (words) played.push(words.animate([{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1 }], SLIDE));
        if (played.length) row.__slide = played;
      }
    };
  }
  // The place of a mark a list puts on a line itself (lex-flow.js noticeMark): on the line of a list of chats, at a person by the
  // time; the end of the second line of any other.
  const badgePlace = (el) => el.querySelector('.lex-section-row-badge') || el.querySelector('.lex-section-row-subline') || el.querySelector('.lex-section-row-top');
  // The name of the chat a line opens: a feed of the base says its last event on top («Отправил — Полина…»), its name stands
  // in `name`.
  const rowName = (el) => {
    if (!el) return '';
    if (el.__row && el.__row.name) return String(el.__row.name);
    const t = el.querySelector ? el.querySelector('.lex-section-row-title') : null;
    return t ? t.textContent.trim() : '';
  };

  // The title of a line of a chat: the name before the first « · » (or « | » of a folder chat «Name | topic»), the rest — the
  // description, its separator drawn « · ». The text of the title stays the whole title (the readers of the line, VoiceOver):
  // « | » stays in it and is drawn as « · » by the style (.lex-section-row-desc.is-bar).
  function splitTitle(title) {
    const t = String(title == null ? '' : title);
    const at = [' · ', ' | '].map((sep) => [t.indexOf(sep), sep]).filter(([i]) => i > 0).sort((a, b) => a[0] - b[0])[0];
    return at ? { name: t.slice(0, at[0]), sep: at[1], rest: t.slice(at[0] + at[1].length) } : { name: t, sep: '', rest: '' };
  }
  // bare — the name alone is drawn (`desc: false`): the people of the folders he knows without it; the whole title stays in the
  // text and in the hint under the pointer.
  function chatTitle(title, bare) {
    const n = make('span', 'lex-section-row-title');
    const p = splitTitle(title);
    if (!p.sep) { n.textContent = p.name; return n; }
    n.classList.add(bare ? 'is-bare' : 'has-desc');
    if (bare) n.title = String(title);
    n.appendChild(make('span', 'lex-section-row-name', p.name));
    const desc = make('span', `lex-section-row-desc${p.sep === ' | ' ? ' is-bar' : ''}`);
    desc.append(make('span', 'lex-section-row-sep', p.sep), p.rest);
    n.appendChild(desc);
    return n;
  }

  // ── the number of the unread (В7.48) ─────────────────────────────────────────
  // The same count on every surface and on the icon of the iPhone (supabase/migrations/unread_counts.sql):
  // how many messages of a chat, or how many chats of a section, are not seen yet. The page holds the
  // server's last answer here (setUnread: from lex_missed_summary, from the answer of lex_chat_presence, at
  // the signal «unread»). Every number on the page is a slot that names what it counts, and a new answer
  // repaints them all in place: no list has to be drawn again for it. The host of a slot (an element with
  // data-unread-host — a line, a chat of the list Chats, a button of a section) gets the class has-count.
  let unreadNow = { chats: {}, orders: {}, sections: {}, lex: [], ask: [], waiting: {} };
  // What waits for Gennady, not what is unread (lex_unread.waiting, zhdet_tebya_odna_pravda.sql, 19.12.2026): the
  // questions of «Ждёт тебя» that wait now — the count of its screen. Its dot (a slot `{ waits: 'questions' }`: the place of
  // the sidebar, the entry of the drawer, its line in «Your move») stands while one waits, read or not; a server before the
  // key — the unread of the section, as before.
  const waitingOf = (id) => {
    const w = unreadNow.waiting || {};
    return Object.prototype.hasOwnProperty.call(w, id) ? Math.max(0, Math.floor(Number(w[id]) || 0)) : Math.max(0, Math.floor(Number(unreadNow.sections[id]) || 0));
  };
  // The chats whose last unread word is an answer of Lex (lex_unread.lex, status_dot_lex_last.sql): their line shows the
  // blue status dot «done» in place of the number of the person (Gennady, 05.12.2026: «если ответила моделька —
  // точечка, если ответил человек — число»). The key stands by itself: an answer counts in no number while the position
  // of the notifications of answers is Off — the default (status_dot_answer_off.sql). A chat read here leaves it at once
  // (readHorizon).
  let lexNow = new Set();
  const lexLast = (chat) => chat != null && lexNow.has(String(chat));
  // The yellow ones among them (lex_unread.ask, notification_levels.sql, 10.12.2026): the colour of a dot is the kind of the
  // event, not who sent it — a word that waits for Gennady (a question of the base, a draft after a call, an agent that
  // waits) is yellow «waiting», the rest blue «done». A subset of `lex`: a key read here leaves both at once.
  let askNow = new Set();
  const askLast = (chat) => lexLast(chat) && askNow.has(String(chat));
  // A section whose unread the numbers of the server do not count (News: lex_unread has no letters) — the page's own
  // count of it (setSectionUnread: the letters not read in the answer of Today); the slot shows the larger of the two.
  const ownSections = {};
  function unreadOf(what) {
    if (!what) return 0;
    const n = what.chat != null ? unreadNow.chats[what.chat]
      : what.order != null ? unreadNow.orders[what.order]
      : what.waits != null ? waitingOf(what.waits)
      : typeof what.dot === 'function' ? (what.dot() ? 1 : 0)
        : what.section != null ? Math.max(Number(unreadNow.sections[what.section]) || 0, Number(ownSections[what.section]) || 0) : 0;
    return Number(n) > 0 ? Math.floor(Number(n)) : 0;
  }
  // A number stands only in the lines of people (a client or a person wrote and Gennady has not answered: what.number);
  // everywhere else — agents, sections, chats of Lex — the same slot is the yellow dot, no digits. A line with a dot
  // (host class has-dot) shows it at its left, the entry of a section at its right.
  function paintCount(slot) {
    const d = slot.dataset;
    let n = unreadOf(d.unreadChat != null ? { chat: d.unreadChat }
      : d.unreadOrder != null ? { order: d.unreadOrder } : d.unreadWaits != null ? { waits: d.unreadWaits }
        : typeof slot.__dot === 'function' ? { dot: slot.__dot } : { section: d.unreadSection });
    const dot = d.dot != null;
    // the number of a line whose last unread word is Lex's: its status dot says «done» instead
    if (d.unreadLex != null && lexLast(d.unreadLex)) n = 0;
    // written only when it changes: a text set again is a new node (the rows of All stand on the screen beside the chat)
    const text = dot || !n ? '' : (n > 99 ? '99+' : String(n));   // no number — no «0» left unseen in the line
    if (slot.textContent !== text) {
      const t = slot.firstChild;
      if (t && t.nodeType === 3 && !t.nextSibling && text) t.data = text; else slot.textContent = text;
    }
    // a number of two digits stands further off the face it lies on (lex-section.css)
    if (slot.classList.contains('is-wide') !== text.length > 1) slot.classList.toggle('is-wide', text.length > 1);
    if (slot.hidden !== !n) slot.hidden = !n;
    const label = dot ? 'Unread' : `${n} unread`;
    if (slot.getAttribute('aria-label') !== label) slot.setAttribute('aria-label', label);
    const host = slot.closest('[data-unread-host]');
    if (host) host.classList.toggle(dot ? 'has-dot' : 'has-count', !!n);
  }
  function count(what) {
    const slot = make('span', what.number ? 'lex-section-count' : 'lex-section-count is-dot');
    if (!what.number) slot.dataset.dot = '';
    if (what.chat != null) slot.dataset.unreadChat = String(what.chat);
    else if (what.order != null) slot.dataset.unreadOrder = String(what.order);
    else if (what.waits != null) slot.dataset.unreadWaits = String(what.waits);
    // a dot of its own rule (the places of the drawer: the same dot as their row in the sidebar), asked at every repaint
    else if (typeof what.dot === 'function') { slot.__dot = what.dot; slot.dataset.unreadDot = ''; }
    else slot.dataset.unreadSection = String(what.section || '');
    paintCount(slot);
    return slot;
  }

  // ── В7.136 the status dot of a line ─────────────────────────────────────────
  // Gennady, 05.12.2026 («как у приличных людей», the side panel of the Claude app): a line of a list of chats says what
  // goes on in the chat by a dot at the right end of its second line, under the time — 8 in the line of a chat (В7.34), 6 in the
  // rest — no words, no spinner:
  //   working — grey (--fg-muted), its opacity breathes 1 → .35 → 1 in 1.4 s (still under «Reduce motion»): an agent or
  //             Lex works in the chat now — the live sign of the work, read or not;
  //   waiting — yellow (--attention): the agent asked Gennady and waits for his word — read or not, until he answers
  //             (Gennady 12.12.2026, as the side panel of the Claude app; it replaced «only while unread» of 08.12.2026);
  //   queued  — a ring 2 of grey (--fg-muted), its middle empty, never moving: the turn of Lex in the chat waits in the
  //             queue for a free place of the model (2026-12-05, Gennady: «процесс просто стоит… чтобы она стояла и
  //             отличалась от серенькой мигающей… чёрную точку какую-нибудь»; in the dark theme a dark dot in a grey rim);
  //   done    — blue (--lex-reply, the blue of the palette): the work is done (a task chat: closed) and Gennady has not
  //             read it;
  //   none    — no dot: done and read.
  // The dot is an image with its word for a reader of the screen (role img, aria-label Working | Waiting for you | Done):
  // the colour is not the only sign. Failed and Paused keep their words (agentState).
  const STATUS_WORDS = { working: 'Working', waiting: 'Waiting for you', queued: 'In queue', done: 'Done' };
  // Two more states of the same dot for the helpers of a turn (В7.138, 06.12.2026): a helper that ended — a still ring 2
  // of --fg-faint; one that failed — --danger. Not states of a line of a list.
  const HELPER_WORDS = { ended: 'Finished', failed: 'Failed' };
  function statusDot(state) {
    const n = make('span', 'lex-status-dot');
    n.setAttribute('role', 'img');
    n.set = (s) => {
      const on = STATUS_WORDS[s] || HELPER_WORDS[s] ? s : null;
      if (n.dataset.state !== undefined && n.dataset.state === (on || '')) return;
      n.dataset.state = on || '';
      n.className = `lex-status-dot${on ? ` is-${on}` : ''}`;
      n.hidden = !on;
      if (on && HELPER_WORDS[on]) n.setAttribute('aria-label', HELPER_WORDS[on]);
      else if (on) n.setAttribute('aria-label', STATUS_WORDS[on]); else n.removeAttribute('aria-label');
    };
    n.set(state);
    return n;
  }
  // Where Lex writes an answer now (the signal «chat» of the base: state «streaming» while it is written, any other state
  // when it ended — lex_signal_answer, lex_op_alive; chat_turn_signal_only.sql). No reading of its own: the signals every
  // window already hears (the window wires them: hearChat). An answer begun before the page came comes with the
  // numbers of the unread the window reads at its start (lex_unread.live, seedLive). A server that died says nothing: when its chat has been silent as long as the server itself gives an
  // answer (LexTurnFollow.quietMs, 90 s), its fate is read once (liveFate, the window's lex_op_state) — still written: the
  // deadline moves; else the dot goes. Every signal of the chat moves the deadline; nothing is asked on a clock otherwise.
  // A turn that waits in the queue for a free place (the signal «chat» state 'wait_slot', lex_unread.wait; turn_wait_slot.sql)
  // stands in the same map, marked queued: «in queue» until its 'streaming' (it begins) or its end ('wait_end' — it left
  // the queue). A chat where another op writes an answer stays «working»: the wait of a second op does not take its place.
  const liveNow = new Map();   // chat key → { op, timer, queued }
  const isLive = (key) => { const v = key != null && liveNow.get(String(key)); return !!v && !v.queued; };
  const isQueued = (key) => { const v = key != null && liveNow.get(String(key)); return !!v && !!v.queued; };
  let liveFate = null;         // op → Promise of lex_op_state (set by the window)
  const QUIET_MS = 91000;
  // The last answer written or turn waiting in any chat has ended: a new page that waited for it is taken now (wc-app.js,
  // applyNewPage — a reload never cuts a turn that waits in the queue, 06.12.2026).
  const liveQuiet = new Set();
  function liveGone() {
    if (liveNow.size) return;
    for (const fn of liveQuiet) { try { fn(); } catch (_) { /* the listener's own */ } }
  }
  function liveRepaint(k) {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('.lex-status-dot[data-status-chat]').forEach((s) => { if (s.dataset.statusChat === k) paintStatus(s); });
  }
  function liveArm(k, ms) {
    const v = liveNow.get(k);
    if (!v) return;
    clearTimeout(v.timer);
    v.timer = setTimeout(async () => {
      const w = liveNow.get(k);
      if (w !== v) return;
      let fate = null;
      if (liveFate && v.op) { try { fate = await liveFate(v.op); } catch (e) { fate = undefined; } }
      if (liveNow.get(k) !== v) return;
      const F = global.LexTurnFollow;
      const q = fate === undefined ? QUIET_MS : fate && F && F.quietMs ? F.quietMs(fate) : null;
      if (q != null) { liveArm(k, q); return; }
      liveNow.delete(k);
      liveRepaint(k);
      liveGone();
    }, ms);
  }
  function chatLive(key, on, op, queued) {
    if (key == null) return;
    const k = String(key);
    const v = liveNow.get(k);
    if (on) {
      const q = !!queued;
      let changed = !v;
      if (v) {
        // the wait of another op does not take the place of an answer being written
        if (q && !v.queued && op && v.op && v.op !== op) return;
        if (op) v.op = op;
        if (v.queued !== q) { v.queued = q; changed = true; }
      } else liveNow.set(k, { op: op || null, timer: null, queued: q });
      liveArm(k, QUIET_MS);
      if (changed) liveRepaint(k);
      return;
    }
    if (!v || (op && v.op && v.op !== op)) return;
    clearTimeout(v.timer);
    liveNow.delete(k);
    liveEnded.set(k, Date.now());
    liveRepaint(k);
    liveGone();
  }
  // The answers Lex writes right now by the server's own word (lex_unread.live: chat key → op, status_dot_lex_last.sql),
  // read with the numbers of the unread the window reads anyway: a window that opens in the middle of an answer shows the
  // grey dot at once. A chat whose end a signal told a moment ago is not lit again by an answer asked before that end.
  const liveEnded = new Map();   // chat key → when a signal ended its answer
  function seedLive(live, queued) {
    if (!live || typeof live !== 'object') return;
    const now = Date.now();
    for (const [k, op] of Object.entries(live)) {
      if (liveNow.has(k) || now - (liveEnded.get(k) || 0) < 15000) continue;
      chatLive(k, true, op || null, !!queued);
    }
  }
  // One signal «chat» ({ chat, op, state }): a row of Claude Code (uid mac:N) or an answer of the model.
  function hearChat(p) {
    if (!p || !p.chat) return;
    if (p.state === 'streaming') chatLive(p.chat, true, p.op || null);
    else if (p.state === 'wait_slot') chatLive(p.chat, true, p.op || null, true);
    else if (p.state) chatLive(p.chat, false, p.op || null);
  }
  // o: { chat (its key: the live work of Lex there and its unread), state (the list's word: working | waiting | done |
  // idle | closed …) }; unread — the line's own slot of the unread: a chat without a number is «done» while unread.
  function statusSlot(o, unread) {
    const n = statusDot(null);
    if (o.chat != null) n.dataset.statusChat = String(o.chat);
    if (o.state) n.dataset.statusBase = String(o.state);
    if (unread && !unread.number && unread.chat != null) n.dataset.statusUnread = String(unread.chat);
    // a line with the number of a person: «done» only while the last unread word is Lex's answer
    else if (unread && unread.number && o.chat != null) n.dataset.statusLex = String(o.chat);
    return n;
  }
  // The status dot of a chat of Lex standing in a line of its own (the list Chats, `.wc-conv`): working while Lex writes
  // there, done while it is unread.
  function chatStatusDot(chat) {
    const n = statusSlot({ chat }, { chat });
    paintStatus(n);
    return n;
  }
  // The one rule of the dot of a chat (Gennady 15.12.2026, 17:25–17:45: «Жёлтые точки у нас могут быть только тогда, когда
  // Claude Code мне прислал жёлтую точку… Синенькие тоже — только когда есть ответ от модели»; «зашёл — они всегда
  // закрываются»; docs/spec/20-chat.md «Отметки All»; the iPhone — ChatDot.swift): yellow — only a task chat of an agent that
  // waits for his word (its state `waiting`, or its unread word asks — lex_unread.ask), while that word is unread; grey —
  // while a model works there; blue — a word of a model not read; null — nothing. An opened chat takes its yellow and its
  // blue at once (readHorizon). Every line of a task chat asks it: «All» (lex-flow.js `allMark`), Flow, the folder of an
  // agent; an agent as a whole — agentStatus. o: { chat (its key), state (its word in the folder), unread, agent }.
  function chatDot(o) {
    o = o || {};
    if (o.unread && (o.state === 'waiting' || (o.agent && askLast(o.chat)))) return 'waiting';
    if (o.state === 'working' || isLive(o.chat)) return 'working';
    return o.unread ? 'done' : null;
  }
  // waiting > working (the list's or Lex's live work) > queued (Lex's turn waits for a place) > done (unread) > none.
  // The bold title of an unread chat goes with it. A task chat of an agent (a line with its key and its state): by chatDot —
  // yellow only while its word is unread; a dot given whole (an agent as a whole — agentStatus) stands as given.
  function paintStatus(n) {
    const d = n.dataset;
    // a chat of Lex answered and not read is «done» by the same key (its answer counts in no number: status_dot_answer_off.sql);
    // so is a task chat with a word of its agent not read, whatever the position of its notifications (agent_dot_read_by_scroll.sql)
    const unreadN = d.statusUnread != null ? unreadOf({ chat: d.statusUnread }) || (lexLast(d.statusUnread) ? 1 : 0)
      : d.statusLex != null && lexLast(d.statusLex) ? 1 : 0;
    // The kind of a word gives no yellow by itself (15.12.2026): an unread word that asks (lex_unread.ask) on a line that is
    // not a task chat of an agent is blue, as any word of a model.
    const dotKey = d.statusUnread != null ? d.statusUnread : d.statusLex;
    const keyed = dotKey != null || d.statusChat != null;
    // A line of «All» (lex-flow.js `allMark`, Gennady 15.12.2026): a dot is news. Yellow only on a task chat of an agent
    // whose word is unread; grey only while a model works there; blue only a word of a model unread; no ring of the queue.
    // `quiet` — a line that shows numbers only (New orders, Агент Профи, the calendar).
    const rule = d.statusRule;
    const s = rule === 'quiet' ? null
      : rule === 'all' ? (d.statusBase != null ? chatDot({ chat: d.statusChat, state: d.statusBase, agent: true,
        unread: unreadN > 0 || (d.statusChat != null && (lexLast(d.statusChat) || unreadOf({ chat: d.statusChat }) > 0)) })
        : isLive(d.statusChat) ? 'working' : unreadN > 0 ? 'done' : null)
      : keyed && (d.statusBase === 'waiting' || d.statusBase === 'working')
        ? chatDot({ chat: d.statusChat != null ? d.statusChat : dotKey, state: d.statusBase, agent: true, unread: unreadN > 0 })
        : d.statusBase === 'waiting' ? 'waiting'
          : d.statusBase === 'working' || isLive(d.statusChat) ? 'working'
            : isQueued(d.statusChat) ? 'queued'
              : d.statusBase === 'done' || unreadN > 0 ? 'done' : null;
    n.set(s);
    const host = n.closest('[data-status-host]');
    if (host && (d.statusUnread != null || d.statusLex != null)) host.classList.toggle('is-strong-unread', unreadN > 0);
    // The ticks of Gennady's last message and the sign of the model share the end of the line (07.12.2026): while the dot
    // stands (or the number of the person — has-count) the ticks are not shown (lex-section.css).
    if (host) host.classList.toggle('has-status', !!s);
  }
  // The state of an agent as a whole — its line (Gennady, 05.12.2026; the yellow — 15.12.2026, the rule of chatDot over its
  // chats): yellow while a chat of it waits for Gennady and its word is unread (`waiting_unread` of the list of agents,
  // agent_dot_read_by_scroll.sql; a server before it — a chat waits and one is unread), else grey while one works, else
  // blue while one is unread, else nothing. a: { state, waiting, working, unread, waitingUnread } of the list of agents;
  // the iPhone — LineStatus.agent.
  function agentStatus(a) {
    a = a || {};
    const wu = a.waitingUnread != null ? a.waitingUnread : a.waiting_unread;
    const waits = wu != null ? Number(wu) > 0 : (a.state === 'waiting' || Number(a.waiting) > 0) && Number(a.unread) > 0;
    if (waits) return 'waiting';
    if (a.state === 'working' || Number(a.working) > 0) return 'working';
    return Number(a.unread) > 0 ? 'done' : null;
  }
  // The chats marked important (2026-11-17, part 6, important_chats.sql) come with the numbers: a message a
  // person wrote there rings an alarm on the iPhone. An answer of a server before part 6 has no list: the
  // marks known stay.
  let importantNow = new Set();
  // The chats muted (their own position Off) and the agents muted as a whole (chat_read_one.sql) come with the numbers
  // too: the menu says Mute or Unmute. null — a server before it: the menus have no Mute.
  let mutedNow = null;
  let agentsMutedNow = null;
  // ── The read horizon (04.12.2026, docs/spec/21-chat-canvas.md «Одно «прочитано»») ──
  // A chat that came on the screen by the person's action is read HERE at once: its number, its dot, its share of the
  // entry of its section and of the icon go before the server has heard of it (Stream's markRead, Twilio's read horizon:
  // the client moves its own horizon, the server confirms). Until the server confirms, an answer of the numbers that left
  // before the write of «seen» was done is older than the read and does not put the chat back: its key is taken out of
  // it. The first answer that left after the write was done is the server's truth again (a message that came after the
  // read is unread there, and shows). A write that failed gives the chat back to the server's numbers.
  //   holdRead(key, { order, section, byMessage, again }) → { n, section, byMessage }: what was taken off (n 0 — nothing
  //   was unread); again — a new opening, whose write is still to come
  //   readDone(key) — the write of «seen» is done; readFailed(key) — it failed; readHeld(key) — the chat is read here
  //   and the server has not confirmed it yet (a list's own flag «unread» of that chat is not believed meanwhile)
  // An opening does NOT read the answer of the model that is the last unread word of the chat (answer_read_by_scroll.sql,
  // Gennady 08.12.2026): its blue dot stays until his first action in the open chat after it (wc-thread.js answerCheck). That read is held the
  // same way, apart: readAnswer(key) — the answer is read here (the dot goes at once); answerDone(key, ok) — its write.
  //   answerHeld(key) — the answer is read here and the server has not confirmed it yet.
  const READ_HOLD_MS = 20000;
  const readHolds = new Map();   // key → { order, section, byMessage, at, doneAt }
  // Each chat's share of the number on the icon (lex_unread `badge_chats`, badge_only_delivered.sql, 04.12.2026): the icon
  // counts only what came as a notification, so a chat read here takes off its share, not its number — a chat whose
  // notifications did not come takes nothing. null — a server before it: one a chat (a message each in Questions and the
  // calendar), an agent's chat none, as before.
  // Since 28.12.2026 (icon_counts_chats.sql) a share is one, however many messages; `badge_of` names the lines that share
  // one unit (the task chats of one agent): the icon loses it with the last of them.
  let badgeChatsNow = null;
  let badgeOfNow = {};
  const iconShareOf = (bc, k, h, n, of) => {
    if (!bc) return h.section === 'agents' ? 0 : h.byMessage ? n : 1;
    const who = of && of[k];
    if (who && Object.keys(bc).some((x) => x !== k && of[x] === who && Number(bc[x]) > 0)) return 0;
    return Number(bc[k]) || 0;
  };
  // The shares of the icon now, for the block «Notifications» of Today (its yellow numbers, Gennady 12.12.2026: the icon
  // shows 2 — the block shows which rows they are): a copy, or null — a server before badge_chats.
  const iconShares = () => (badgeChatsNow ? Object.assign({}, badgeChatsNow) : null);
  function holdRead(key, o) {
    if (key == null) return { n: 0 };
    const k = String(key);
    const x = Object.assign({ order: null, section: null, byMessage: false }, o || {});
    const n = unreadOf({ chat: k });
    // The echo of a write done already moves nothing of its hold; a new opening (again) waits for its own write.
    const was = readHolds.get(k);
    readHolds.set(k, { order: x.order != null ? String(x.order) : null, section: x.section || null, byMessage: !!x.byMessage,
      at: was && !x.again ? was.at : Date.now(), doneAt: was && !x.again ? was.doneAt : x.again ? null : Date.now(),
      n: Math.max(n, was && !x.again ? was.n || 0 : 0) });
    // badge — what the icon loses now (the Dock: webchat/wc-app.js readHere)
    const out = { n, section: x.section || null, byMessage: !!x.byMessage, badge: n ? iconShareOf(badgeChatsNow, k, x, n, badgeOfNow) : 0 };
    if (badgeChatsNow) delete badgeChatsNow[k];
    if (!n && !(x.order != null && unreadOf({ order: x.order }))) return out;
    setUnread(Object.assign({}, unreadNow));
    return out;
  }
  function readDone(key) { const h = readHolds.get(String(key)); if (h && !h.doneAt) h.doneAt = Date.now(); }
  function readFailed(key) { readHolds.delete(String(key)); }
  // The answer of the model read here by the person's first action in its chat (or «down», or his own word): the blue dot
  // goes at once, the answers of the numbers asked before its write was done do not put it back.
  function readAnswer(key) {
    if (key == null) return;
    const k = String(key);
    const h = readHolds.get(k) || { order: null, section: null, byMessage: false, at: Date.now(), doneAt: Date.now(), n: 0 };
    h.lexAt = Date.now();
    h.lexDoneAt = null;
    readHolds.set(k, h);
    if (lexNow.has(k)) setUnread(Object.assign({}, unreadNow, { lex: [...lexNow].filter((x) => x !== k), ask: [...askNow].filter((x) => x !== k) }));
  }
  function answerDone(key, ok) {
    const h = readHolds.get(String(key));
    if (!h || !h.lexAt) return;
    if (ok) { if (!h.lexDoneAt) h.lexDoneAt = Date.now(); } else { h.lexAt = null; h.lexDoneAt = null; }
  }
  const answerHeld = (key) => {
    const h = key != null && readHolds.get(String(key));
    return !!h && !!h.lexAt && Date.now() - h.lexAt <= READ_HOLD_MS && (!h.lexDoneAt || Date.now() - h.lexDoneAt < 2000);
  };
  // A list read without its moment (list_chats): its flag of a chat read here is taken as old until 2 s after the read.
  // How many were unread when the chat was read here (its hold): the chat that opens reads down to its first unread with
  // it, though its own number went to 0 at the press (webchat/wc-history.js folderLimit).
  const unreadAtRead = (key) => {
    const h = key != null && readHolds.get(String(key));
    return h && Date.now() - h.at <= READ_HOLD_MS ? h.n || 0 : 0;
  };
  const readHeld = (key) => {
    const h = key != null && readHolds.get(String(key));
    return !!h && Date.now() - h.at <= READ_HOLD_MS && (!h.doneAt || Date.now() - h.doneAt < 2000);
  };
  // The numbers of an answer with the chats read here taken out (asked — when the answer was asked for; unknown: older).
  function readHorizon(u, asked) {
    if (!readHolds.size || !u || typeof u !== 'object') return u;
    const now = Date.now();
    let out = null;
    for (const [k, h] of readHolds) {
      if (now - Math.max(h.at, h.lexAt || 0) > READ_HOLD_MS) { readHolds.delete(k); continue; }
      // the blue dot of an answer of Lex goes only with the read of that answer (readAnswer), not with the opening
      const lx = !!h.lexAt && now - h.lexAt <= READ_HOLD_MS && !(h.lexDoneAt && asked != null && asked >= h.lexDoneAt)
        && Array.isArray(u.lex) && u.lex.some((x) => String(x) === k);
      // asked after the server took the read: its numbers are newer than it (a message that came after) — they stand. The
      // hold itself stays to its end: an answer asked before the read may still come after this one (a slow read).
      const taken = !(h.doneAt && asked != null && asked >= h.doneAt) && now - h.at <= READ_HOLD_MS;
      const n = taken ? Number((u.chats || {})[k]) || 0 : 0;
      const no = taken && h.order != null ? Number((u.orders || {})[h.order]) || 0 : 0;
      if (!n && !no && !lx) continue;
      const bc = u.badge_chats && typeof u.badge_chats === 'object' ? u.badge_chats : null;
      if (!out) {
        out = Object.assign({}, u, { chats: Object.assign({}, u.chats), orders: Object.assign({}, u.orders), sections: Object.assign({}, u.sections) });
        if (bc) out.badge_chats = Object.assign({}, bc);
      }
      if (lx) {
        out.lex = (out.lex || []).filter((x) => String(x) !== k);
        if (Array.isArray(out.ask)) out.ask = out.ask.filter((x) => String(x) !== k);
      }
      if (!n && !no) continue;
      delete out.chats[k];
      if (h.order != null) delete out.orders[h.order];
      const share = h.byMessage ? Math.max(n, no) : 1;
      // the icon loses the chat's share of it (badge_chats), not its number: what did not come was never on it
      const icon = iconShareOf(bc && out.badge_chats, k, h, Math.max(n, no), u.badge_of);
      if (bc) delete out.badge_chats[k];
      if (h.section && Number(out.sections[h.section]) > 0) out.sections[h.section] = Math.max(0, Number(out.sections[h.section]) - share);
      if (out.badge != null) out.badge = Math.max(0, Number(out.badge) - icon);
      // badge_mac is badge (notification_levels.sql: the calendar counts on the Mac too)
      if (out.badge_mac != null) out.badge_mac = Math.max(0, Number(out.badge_mac) - icon);
    }
    return out || u;
  }
  // setUnread(u, asked) → the numbers it took (the chats read here out of them): asked — the moment the answer was asked
  // for (Date.now() before the request); a call without it is a change made here.
  function setUnread(u, asked) {
    if (!u || typeof u !== 'object') return u;
    u = readHorizon(u, asked);
    // a change made here that does not name `lex` or `ask` keeps the server's last word on them; a server before `ask`
    // (notification_levels.sql) has every dot blue
    const lex = Array.isArray(u.lex) ? u.lex : unreadNow.lex || [];
    const ask = Array.isArray(u.ask) ? u.ask : Array.isArray(u.lex) ? [] : unreadNow.ask || [];
    const marksWas = textOfMarks(unreadNow);
    // a change made here that does not name `waiting` (a chat read, a tab marked read) keeps the server's last word on it
    const waiting = u.waiting && typeof u.waiting === 'object' ? u.waiting : unreadNow.waiting || {};
    unreadNow = { chats: u.chats || {}, orders: u.orders || {}, sections: u.sections || {}, lex, ask, waiting };
    lexNow = new Set(lex.map(String));
    askNow = new Set(ask.map(String));
    seedLive(u.live);
    seedLive(u.wait, true);
    // an answer of the server says the shares (or, before badge_only_delivered.sql, has none); a change made here keeps them
    if (u.badge_chats && typeof u.badge_chats === 'object') {
      badgeChatsNow = Object.assign({}, u.badge_chats);
      badgeOfNow = u.badge_of && typeof u.badge_of === 'object' ? u.badge_of : {};
    }
    else if (u.badge != null) badgeChatsNow = null;
    if (Array.isArray(u.important)) importantNow = new Set(u.important.map(String));
    if (Array.isArray(u.muted)) mutedNow = new Set(u.muted.map(String));
    if (Array.isArray(u.agents_muted)) agentsMutedNow = new Set(u.agents_muted.map(String));
    keepHeld();
    // Only the slots of the unread.
    const slots = '.lex-section-count[data-unread-chat], .lex-section-count[data-unread-order], '
      + '.lex-section-count[data-unread-section], .lex-section-count[data-unread-waits], .lex-section-count[data-unread-dot]';
    if (typeof document !== 'undefined') document.querySelectorAll(slots).forEach(paintCount);
    // The status dots that say «done» while their chat is unread (В7.136) follow the same numbers.
    if (typeof document !== 'undefined') document.querySelectorAll('.lex-status-dot[data-status-unread], .lex-status-dot[data-status-lex]').forEach(paintStatus);
    if (textOfMarks(unreadNow) !== marksWas) for (const fn of marksHeard) { try { fn(unreadNow); } catch (e) { console.warn('[section] marks:', e && e.message); } }
    return u;
  }
  // The marks of the rows (the numbers, the dots and their colours): who follows them hears every change (onMarks) — the block
  // «Notifications» of Today, which shows the rows of the feed that have one (lex-today.js). The queue of the icon of before
  // (badge_queue.sql, lex_unread.queue) is gone: the icon is the sum of the yellow numbers of the feed (notification_levels.sql).
  const marksHeard = new Set();
  function textOfMarks(u) { try { return JSON.stringify([u.chats || {}, u.orders || {}, u.lex || [], u.ask || []]); } catch (_) { return ''; } }
  const onMarks = (fn) => { if (typeof fn === 'function') marksHeard.add(fn); return () => marksHeard.delete(fn); };
  const unread = () => unreadNow;
  function setSectionUnread(section, n) {
    if (!section) return;
    const v = Number(n) > 0 ? Math.floor(Number(n)) : 0;
    if ((ownSections[section] || 0) === v) return;
    ownSections[section] = v;
    if (typeof document !== 'undefined') document.querySelectorAll(`.lex-section-count[data-unread-section="${section}"]`).forEach(paintCount);
  }
  const isImportant = (chatKey) => chatKey != null && importantNow.has(String(chatKey));
  // A press of Mark as important or Mute holds for HOLD_MS over the answers of the numbers: an answer that left before the
  // server took the press would put the mark back for a moment (28.11.2026); the answer after it confirms the press.
  const HOLD_MS = 5000;
  const held = new Map();   // 'i:<key>' / 'm:<key>' → { set: 'i' | 'm', key, on, until }
  function hold(set, key, on) { held.set(`${set}:${key}`, { set, key, on, until: Date.now() + HOLD_MS }); }
  function keepHeld() {
    const now = Date.now();
    for (const [k, h] of held) {
      if (h.until < now) { held.delete(k); continue; }
      const into = h.set === 'i' ? importantNow : mutedNow;
      if (!into) continue;
      if (h.on) into.add(h.key); else into.delete(h.key);
    }
  }
  // A press of «Mark as important» shows at once; the next answer of the numbers confirms or puts it back.
  function markImportant(chatKey, on) {
    if (chatKey == null) return;
    const k = String(chatKey);
    if (on) importantNow.add(k); else importantNow.delete(k);
    hold('i', k, !!on);
    // an important chat is not muted (chat_read_one.sql)
    if (on && mutedNow) { mutedNow.delete(k); hold('m', k, false); }
  }
  // How many messages of a chat are unread — the one number its line, its dot and its menu go by.
  const chatUnread = (chatKey) => unreadOf(chatKey != null ? { chat: chatKey } : null);
  // Mute or Unmute in the menu of a chat: true — muted, false — not, undefined — the server has no Mute yet.
  const isMuted = (chatKey) => (mutedNow && chatKey != null ? mutedNow.has(String(chatKey)) : undefined);
  const isAgentMuted = (agentKey) => (agentsMutedNow && agentKey != null ? agentsMutedNow.has(String(agentKey)) : undefined);
  // A press of Mute shows at once; the next answer of the numbers confirms or puts it back.
  function markMuted(chatKey, on) {
    if (chatKey == null || !mutedNow) return;
    const k = String(chatKey);
    if (on) { mutedNow.add(k); importantNow.delete(k); hold('i', k, false); } else mutedNow.delete(k);
    hold('m', k, !!on);
  }
  function markAgentMuted(agentKey, on) {
    if (agentKey == null || !agentsMutedNow) return;
    if (on) agentsMutedNow.add(String(agentKey)); else agentsMutedNow.delete(String(agentKey));
  }

  // ── the draft of a chat in a list (2026-11-17) ──────────────────────────────
  // A chat with words typed and not sent shows «Draft: <the first words>» under its title, as in
  // Telegram: «Draft:» in the red of errors, the words in the grey of the sub line. Every list of chats
  // of the page — Chats and the lists of the sections — has the same slot; the window says what the drafts are
  // (setDrafts(line): line(key) → the words or null, LexDrafts.line) and repaints the slots in place
  // when one changes (paintDrafts): no list is drawn again for it.
  //   draftSub(slot, key, own)  the slot of a sub line: the draft while there is one, own() when not
  //   draft(key)                a slot of its own (the list Chats has no sub line): hidden with no draft
  let draftOf = () => null;
  function paintDraft(slot) {
    const words = slot.dataset.draftChat ? draftOf(slot.dataset.draftChat) : null;
    // A draft typed on: its words written in place, nothing put anew (18.12.2026: the rows of All in the sidebar stand on
    // the screen while a chat is typed in — every key recreated the two spans of every row of that chat).
    const kept = words && slot.classList.contains('is-draft') ? slot.querySelector(':scope > .lex-draft-words') : null;
    if (kept && slot.firstChild && slot.firstChild.classList && slot.firstChild.classList.contains('lex-draft-word')) { if (kept.textContent !== words) kept.textContent = words; }
    else if (words) slot.replaceChildren(make('span', 'lex-draft-word', 'Draft:'), ' ', make('span', 'lex-draft-words', words));
    else slot.replaceChildren(...(slot._own ? slot._own() : []));
    slot.classList.toggle('is-draft', !!words);
    if (slot._bare) slot.hidden = !words;
  }
  function draftSub(slot, key, own) {
    slot.dataset.draftChat = String(key);
    slot._own = own;
    paintDraft(slot);
    return slot;
  }
  function draft(key) {
    const slot = make('span', 'lex-draft');
    slot._bare = true;
    return draftSub(slot, key, null);
  }
  function setDrafts(line) {
    draftOf = typeof line === 'function' ? (key) => { try { return line(key); } catch (_) { return null; } } : () => null;
    paintDrafts();
  }
  function paintDrafts(keys) {
    if (typeof document === 'undefined') return;
    const only = Array.isArray(keys) ? new Set(keys.map(String)) : null;
    const slots = [...document.querySelectorAll('[data-draft-chat]')].filter((slot) => !only || only.has(slot.dataset.draftChat));
    // The first letter of a draft and its end change the height of a line of a chat (В7.34): the rows under it slide.
    const lists = new Set();
    for (const slot of slots) {
      const row = slot.classList.contains('is-draft') !== !!draftOf(slot.dataset.draftChat) && slot.closest('.lex-section-row.is-chat-line');
      if (row && row.parentNode) lists.add(row.parentNode);
    }
    const plays = [...lists].map((list) => slideOf([...list.children].map((n) => [n, n])));
    slots.forEach(paintDraft);
    plays.forEach((play) => play());
  }

  // The time of a line (a note, a run, the day of a message the search found), the device's day: today — the hour, yesterday — «Вчера», the last ten months — the day
  // and the month («30 дек.» on the 1st of January too), before — the date. The formatter is made once: a new Intl.DateTimeFormat costs
  // ~0.7 ms (V8, 14.12.2026), and every row of every list asked for one on each refresh by a signal (as the iPhone's
  // ISO formatters, ios/Lex/Lex/LexISO.swift).
  let dayMonthRu = null;
  function listTime(at, now) {
    const d = at instanceof Date ? at : new Date(at);
    if (!at || Number.isNaN(d.getTime())) return '';
    const n = now ? new Date(now) : new Date();
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const pad = (x) => String(x).padStart(2, '0');
    const days = Math.round((day(n) - day(d)) / 86400000);
    if (days <= 0) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (days === 1) return 'Вчера';
    if (d.getFullYear() === n.getFullYear() || days < 300) {
      if (!dayMonthRu) dayMonthRu = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
      return dayMonthRu.format(d);
    }
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
  }

  const markRead = (rowEl) => rowEl.classList.remove('is-unread');

  // ── items held and read ahead ───────────────────────────────────────────────
  // A press shows an item at once from what the window already holds: what the section read
  // of it the last time, or read ahead while its line was on the screen. The section asks the
  // server right after the press, and the fresh answer takes the place of the held one.
  // This holding lives as long as the window; the device keeps its own copy of every answer
  // (lex-reads.js), and after a restart a press takes that. docs/spec/27-sections.md.
  //
  // keep({ load, limit }):
  //   load(id, held)  the section's reading of one item; held — what is held of it now, so a
  //                   section can read only what changed since (a feed of Extended Mind)
  //   limit           how many items are held; the one used longest ago goes first
  // .get(id)          what is held, or null
  // .put(id, v, s)    hold v under the stamp s (the line's look: when it changes, the line is
  //                   read again); null lets the item go
  // .ahead(id, s)     read the item unless it is held under this stamp already
  // .watch(el, id, s) read it ahead once its line el comes on the screen (over the cover of its list, if it has one:
  //                   --lex-ahead-cover, the pocket of the drawer)
  // .unwatch()        the lines watched so far are gone (a list painted anew)
  // .watcher()        → { watch, unwatch } of its own lines: a second list of the same items
  const AHEAD_AT_ONCE = 2;
  const HELD = 80;

  function keep(opts) {
    const limit = opts.limit || HELD;
    const items = new Map();    // id → { value, stamp }, the one used last at the end
    const waiting = new Map();  // id → stamp, the ones to read, in the order they came
    const busy = new Map();     // id → stamp, the ones being read now
    const again = new Map();    // id → stamp, asked again while being read: once more after it
    let reading = 0;

    function hold(id, entry) {
      items.delete(id);
      items.set(id, entry);
      while (items.size > limit) items.delete(items.keys().next().value);
    }
    const isHeld = (id, stamp) => stamp != null && items.has(id) && items.get(id).stamp === stamp;

    function get(id) {
      const e = items.get(id);
      if (!e) return null;
      hold(id, e);
      return e.value;
    }
    function put(id, value, stamp) {
      if (value == null) { items.delete(id); return; }
      const old = items.get(id);
      hold(id, { value, stamp: stamp !== undefined ? stamp : (old ? old.stamp : null) });
    }

    function pump() {
      while (reading < AHEAD_AT_ONCE && waiting.size) {
        const [id, stamp] = waiting.entries().next().value;
        waiting.delete(id);
        if (isHeld(id, stamp)) continue;
        reading += 1;
        busy.set(id, stamp);
        const old = items.get(id);
        // What the window put meanwhile (the press brought a fresher answer) stays: a reading
        // that began before it is older than it.
        Promise.resolve()
          .then(() => opts.load(id, old ? old.value : null))
          .then((v) => { if (v != null && items.get(id) === old) put(id, v, stamp); })
          .catch((e) => console.warn('[section] read ahead:', e && e.message))
          .finally(() => {
            reading -= 1;
            busy.delete(id);
            if (again.has(id)) {
              const more = again.get(id);
              again.delete(id);
              waiting.delete(id);
              waiting.set(id, more);
            }
            pump();
          });
      }
    }
    function ahead(id, stamp) {
      if (id == null || isHeld(id, stamp)) return;
      if (busy.has(id)) {
        // Being read under this look: once is enough. Under another, or asked to read again:
        // once more after this reading, however many times it is asked meanwhile.
        if (stamp != null && busy.get(id) === stamp) return;
        again.set(id, stamp);
        return;
      }
      waiting.delete(id);
      waiting.set(id, stamp);
      pump();
    }

    // A line on the screen but under a cover of its list — the pocket of the drawer (В7.147), which the feed scrolls on
    // under to the bottom of the screen — is not seen yet: it is read when it comes out over the cover. The cover is the
    // inherited --lex-ahead-cover of the line (px of the bottom of the screen; none — 0), read once when it comes on.
    function coverOf(el) {
      try { return parseFloat(getComputedStyle(el).getPropertyValue('--lex-ahead-cover')) || 0; } catch (_) { return 0; }
    }
    function watcher() {
      const lines = new WeakMap();
      let observer = null;
      const covered = new Map();   // px of the cover → the observer of the lines under it
      const seen = (el) => { const line = lines.get(el); if (line) ahead(line.id, line.stamp); };
      function under(el, px) {
        let o = covered.get(px);
        if (!o) {
          o = new IntersectionObserver((entries) => {
            for (const en of entries) if (en.isIntersecting) { o.unobserve(en.target); seen(en.target); }
          }, { rootMargin: `0px 0px -${px}px 0px` });
          covered.set(px, o);
        }
        o.observe(el);
      }
      function watch(el, id, stamp) {
        if (!el || id == null) return;
        if (typeof IntersectionObserver === 'undefined') { ahead(id, stamp); return; }
        if (!observer) {
          observer = new IntersectionObserver((entries) => {
            for (const en of entries) {
              if (!en.isIntersecting) continue;
              observer.unobserve(en.target);
              const px = coverOf(en.target);
              const bottom = en.rootBounds ? en.rootBounds.bottom : global.innerHeight;
              if (px > 0 && en.boundingClientRect.top >= bottom - px) { under(en.target, Math.round(px)); continue; }
              seen(en.target);
            }
          });
        }
        lines.set(el, { id, stamp });
        observer.observe(el);
      }
      function unwatch() {
        if (observer) observer.disconnect();
        for (const o of covered.values()) o.disconnect();
      }
      return { watch, unwatch };
    }
    const { watch, unwatch } = watcher();

    return { get, put, ahead, watch, unwatch, watcher, forget: (id) => items.delete(id) };
  }

  // ── several instances of one section ────────────────────────────────────────
  // A section stands any number of times on the page: in the page's own place and in a tile. What one instance changed the
  // others hear at once: join(hear) → { tell(what, data), leave() }; tell reaches every instance but the one that spoke.
  // The data stays the server's — an instance told reads it again or marks what stands on its screen.
  function peers() {
    const all = new Set();
    return {
      join(hear) {
        const me = { hear };
        all.add(me);
        return {
          tell(what, data) {
            for (const p of [...all]) {
              if (p === me) continue;
              try { p.hear(what, data); } catch (e) { console.warn('[section] peer:', e && e.message); }
            }
          },
          leave() { all.delete(me); },
        };
      },
    };
  }

  // ── the frame ───────────────────────────────────────────────────────────────
  const BACK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  function createFrame(opts) {
    const root = make('section', `lex-section${opts.cls ? ` ${opts.cls}` : ''}`);
    const bar = make('header', 'lex-section-bar');
    const titleEl = make('div', 'lex-section-title', opts.title);
    const tools = make('div', 'lex-section-tools');
    tools.append(...(opts.tools || []));
    // The gear is a button with an icon of the bar, a zone of 44 (В7.11), as every tool of the bar.
    if (opts.gear) tools.appendChild(gearButton(opts.gear));
    // The centred head of a screen (В7.18, 22.11.2026, board AgF2HeadA): a slot 108 on each side, in the middle a button
    // 44 — the name 16/650 with a chevron 16 when it opens something, under it a line 13 (`--fg-muted`; `--attention` or
    // `--danger` by its tone — an agent's screens: «Paused» grey, «Failed: <reason>» red);
    // on the right the second button 44 (В7.7) with a mark 20 and a word. The arrow back stays where it is on the page
    // (the bar of the window, lex-back.js): the left slot only keeps the name in the middle.
    const center = make('div', 'lex-section-center');
    center.hidden = true;
    // The arrow: the window's, or a button of this bar (a section in a place of its own).
    const arrow = opts.back === 'own' ? iconButton('lex-section-back lex-section-icon', BACK, 'Back', () => { if (!api.arrowHeld || !api.arrowHeld()) back.go(); }) : null;
    const back = arrow ? global.LexBack.createBack(() => arrow) : opts.back;
    bar.append(titleEl, tools, center);
    if (arrow) { arrow.hidden = true; bar.prepend(arrow); }
    const status = make('div', 'lex-section-status');
    status.setAttribute('role', 'status');
    status.hidden = true;
    // The line of waiting of the head (LexBusy.wordPlace, В7.74): in a section with its own bar the word stands under
    // its title, in the place of the status line; a section whose head stands in the bar of the window leaves it there.
    // It goes last in the markup and stands under the status by `order` (lex-section.css): the bar, the status and the
    // body keep their places among the children.
    const waitWord = make('div', 'lex-section-wait');
    const first = { id: 'home', title: opts.title, body: make('div', 'lex-section-body'), top: 0, head: opts.head || null };
    root.append(bar, status, first.body, waitWord);
    // In a place of its own the text of a screen is read and selected: a press there is no start of a move of the place
    // (lex-board.js), and the place keeps its scroll when it stands elsewhere.
    const own = (body) => { if (arrow) { body.dataset.noDrag = '1'; body.dataset.boardScroll = '1'; } return body; };
    own(first.body);
    const stack = [first];
    // A section entered from outside (opts.root) is never on its first screen: it stays under the others, hidden, and the
    // arrow does not stop there (paintScreen).
    const stays = (screen) => !!opts.root && screen === first;
    first.body.hidden = stays(first);
    const top = () => stack[stack.length - 1];
    const isShown = () => root.isConnected && !root.closest('[hidden]');
    let dropWord = null;
    let dead = false;
    // The pill of the connection is the window's (#wc-wait, 14.12.2026): the section's own place stays empty.
    waitWord.hidden = true;

    // What the section says. The watch says nothing here: a lost connection is no red line (Gennady, 20.11.2026).
    let said = [''];
    function paintStatus() {
      const [text, isError, isBusy] = said;
      status.textContent = text || '';
      // Work going on: the common ring 14 before the words (lex-busy.css, В7.74).
      if (text && !isError && isBusy) status.prepend(ringNode());
      status.hidden = !text;
      status.classList.toggle('is-error', !!isError);
      status.classList.toggle('is-busy', !!text && !isError && !!isBusy);
    }
    function say(text, isError, isBusy) {
      said = [text, isError, isBusy];
      paintStatus();
    }

    // The arrow of the window leads from a screen inside the section to the one under it; from the first two
    // screens of a section entered from outside (opts.root) — out of the section, the screens starting over.
    let headPainted = false;
    let headSides = null;   // the watch of the second button's width (both slots grow to it, the name stays centred)
    // The same head asked again (the screen repainted, a signal): nothing is put anew (the motion check open-new-orders: the
    // pill of New orders and its gear were removed and added back in one frame).
    let headWas = null;
    const headKey = (h) => (h ? [h.title || top().title || '', h.sub || '', h.subTone || '', !!h.onTitle, h.titleLabel || '',
      h.action ? `${h.action.label || ''}|${h.action.ariaLabel || ''}|${(h.action.icon || []).join(',')}` : ''] : null);
    function paintHead(h) {
      const k = headKey(h);
      if (h && headWas && headPainted && headWas.tail === (h.tail || null) && headWas.lead === (h.lead || null)
        && JSON.stringify(headWas.k) === JSON.stringify(k) && (!arrow || arrow.parentNode)) {
        headWas.h = h;
        return;
      }
      headWas = h ? { k, tail: h.tail || null, lead: h.lead || null, h } : null;
      if (headSides) { headSides.disconnect(); headSides = null; }
      bar.classList.toggle('is-center', !!h);
      center.hidden = !h;
      titleEl.hidden = !!h;
      if (arrow) bar.prepend(arrow);
      if (!h) { if (headPainted) { center.replaceChildren(); headPainted = false; } return; }
      headPainted = true;
      const name = make('span', 'lex-section-head-name', h.title || top().title || '');
      const line = make('span', 'lex-section-head-line');
      line.appendChild(name);
      if (h.onTitle) line.appendChild(markSvg(['M9 6l6 6-6 6'], 16, 2));
      const mid = make(h.onTitle ? 'button' : 'div', 'lex-section-head');
      mid.appendChild(line);
      const tone = h.subTone === 'attention' ? ' is-attention' : h.subTone === 'danger' ? ' is-danger' : '';
      if (h.sub) mid.appendChild(make('span', `lex-section-head-sub${tone}`, h.sub));
      if (h.onTitle) {
        mid.type = 'button';
        mid.setAttribute('aria-label', h.titleLabel || `${h.title || ''}: settings`);
        mid.addEventListener('click', (e) => { const f = headWas && headWas.h && headWas.h.onTitle; if (f) f(e); });
      }
      const right = make('div', 'lex-section-slot is-right');
      const a = h.action;
      if (a && global.LexMessage && global.LexMessage.button) {
        const b = global.LexMessage.button({ label: a.label, icon: a.icon ? markSvg(a.icon, 20, 2) : null });
        b.classList.add('lex-section-head-action');
        if (a.ariaLabel) b.setAttribute('aria-label', a.ariaLabel);
        b.addEventListener('click', (e) => { const f = headWas && headWas.h && headWas.h.action && headWas.h.action.onClick; if (f) f(e); });
        right.appendChild(b);
      }
      if (h.tail) right.appendChild(h.tail);
      const left = make('div', 'lex-section-slot');
      if (arrow) left.appendChild(arrow);
      // The left slot keeps one icon button of 44 (h.lead): the order of the list (В7.73). The arrow back is the window's.
      if (h.lead) { left.appendChild(h.lead); left.classList.add('has-lead'); }
      center.replaceChildren(left, mid, right);
      // The second button shows its word whole: when it is wider than 108, both slots take its width, so the name
      // stays in the middle and is the one to give way (its lines cut themselves).
      const btns = [...right.children];
      if (btns.length && typeof global.ResizeObserver === 'function') {
        headSides = new global.ResizeObserver(() => {
          const w = `${Math.max(108, Math.ceil(btns.reduce((n, b) => n + b.getBoundingClientRect().width, 0)))}px`;
          left.style.flexBasis = w;
          right.style.flexBasis = w;
        });
        for (const b of btns) headSides.observe(b);
      }
    }
    let step = null;        // a step inside the first screen (Docs: the list over its page): { title, go }
    // The lowest screen the arrow stops on: the first one, or the one over it in a section entered from outside (opts.root).
    const floor = () => (opts.root && stack.length > 1 ? 1 : 0);
    const moved = new Set();
    function paintScreen() {
      paintArrow();
      for (const fn of [...moved]) { try { fn(); } catch (e) { console.warn('[section] moved:', e && e.message); } }
    }
    function paintArrow() {
      titleEl.textContent = top().title;
      paintHead(top().head);
      tools.hidden = stack.length > 1 || !!top().head;
      root.classList.toggle('is-inner', stack.length > 1);
      // A screen that is a chat stands on the ground of a chat, in a tile and in a window, as on the iPhone (14.12.2026).
      root.classList.toggle('is-chat', !!top().chat);
      // The arrow is the window's, one for everything on the screen: a section that is not on the screen does not write
      // it. A chat opened over a hidden section has its own way back, and a read of the section meanwhile (its list
      // answering late at the start of the Mac app, a model chosen in the chat) once put the section's own «back» there
      // — the press took the hidden section to its list, the arrow went, the chat stayed (27.11.2026). The section
      // writes the arrow when it comes on the screen (enter).
      if (!back || dead || (!arrow && !isShown())) return;
      const out = opts.root ? opts.root() : null;
      const away = opts.out ? opts.out() : null;
      // A root that names no way out (null: the screen was opened from the list «Flow» beside it) gives no arrow on the
      // first screen over the section's own: the list it came from stands on the screen.
      if (stack.length > 2 || (stack.length === 2 && !out && !opts.root)) back.cameFrom({ title: stack[stack.length - 2].title, go: pop });
      else if (out) back.cameFrom({ title: out.title, go: () => { reset(); return out.go(); } });
      else if (step && stack.length === 1) back.cameFrom(step);
      else if (away) back.cameFrom(away);
      else back.clear();
    }

    // Every screen over the first is taken off, at once: the section is entered afresh.
    function reset() {
      if (stack.length < 2) return;
      while (stack.length > 1) stack.pop().body.remove();
      const to = top();
      to.body.hidden = stays(to);
      to.body.scrollTop = to.top;
      say('');
      paintScreen();
    }

    // A screen over the current one. Everything under it stays alive, at its place.
    function push(screen) {
      const from = top();
      from.top = from.body.scrollTop;
      from.body.hidden = true;
      const body = own(make('div', 'lex-section-body'));
      root.appendChild(body);
      // screen.chat — the screen is a chat, not a list (New orders): the ground of a chat under it (`.lex-section.is-chat`).
      stack.push({ id: screen.id, title: screen.title, body, head: screen.head || null, chat: !!screen.chat });
      say('');
      paintScreen();
      return body;
    }

    function pop() {
      if (stack.length < 2) return undefined;
      stack.pop().body.remove();
      const to = top();
      to.body.hidden = stays(to);
      to.body.scrollTop = to.top;
      say('');
      paintScreen();
      return opts.onBack ? opts.onBack(to.id) : undefined;
    }

    // The watch follows the signals of the server: a signal of this section — a look. The
    // channel opens again after a break — one look, to catch up. A failed look is tried again
    // after a pause until one goes, and says nothing — no line, no toast (Gennady, 20.11.2026):
    // the screen keeps what it has, and the bot's alert tells what is broken. Looks never pile
    // up: what comes during one makes one more after it (lex-account-events.js, follow).
    let follower = null;
    let fails = 0;
    let againTimer = null;
    let looking = 0;
    function failed(e) {
      console.warn(`[section] ${opts.title}:`, e && e.message);
      fails += 1;
      if (againTimer || !follower) return;
      const pause = AGAIN_MS[Math.min(fails - 1, AGAIN_MS.length - 1)];
      againTimer = setTimeout(() => { againTimer = null; if (follower) follower.now(); }, pause);
    }
    async function look(signal) {
      const mine = Date.now();
      looking = mine;
      let stuck = null;
      try {
        await Promise.race([
          opts.check(signal),
          new Promise((_, no) => { stuck = setTimeout(() => no(new Error('no answer')), STUCK_MS); }),
        ]);
        if (looking !== mine) return;
        fails = 0;
        if (againTimer) { clearTimeout(againTimer); againTimer = null; }
      } catch (e) {
        if (looking === mine) failed(e);
      } finally {
        clearTimeout(stuck);
        if (looking === mine) looking = 0;
      }
    }

    function unwatch() {
      if (follower) follower.stop();
      follower = null;
      if (againTimer) { clearTimeout(againTimer); againTimer = null; }
      looking = 0;
      fails = 0;
    }

    // A press on an item. run(wanted) is the section's: wanted() turns false when the person
    // went elsewhere meanwhile, and then nothing moves. What failed goes to the status line, or
    // to onFail(text) when the item is opened from a screen that is not this section's (the tabs of the people).
    let opening = 0;
    async function open(run, failText, onFail) {
      opening += 1;
      const mine = opening;
      const wanted = () => opening === mine;
      try {
        await run(wanted);
      } catch (e) {
        if (!wanted()) return;
        const text = `${failText} ${(e && e.message) || ''}`.trim();
        if (onFail) onFail(text); else say(text, true);
      }
    }

    const api = {
      el: root,
      // Of a section in a place of its own: its bar and its arrow (null on the page); arrowHeld() — the press of the arrow
      // that ends now was a hold (the place showed its menu), it leads nowhere.
      bar,
      arrow,
      arrowHeld: null,
      say,
      push,
      pop,
      reset,
      open,
      isShown,
      get screen() { return top().id; },
      // The screens from the first one up, by their ids (the place of a tile after a reload, webchat/wc-board-section.js).
      get ids() { return stack.map((x) => x.id); },
      // ── a section in a place of its own: its screens as levels of that place (webchat/wc-board-nav.js) ──
      // The screens from the lowest one up: [{ title, go }] — go(): that screen on top. At least one.
      levels() {
        const out = stack.slice(floor()).map((x) => ({ title: (x.head && x.head.title) || x.title || opts.title,
          go: () => { while (stack.length > 1 && top() !== x) pop(); } }));
        if (step && stack.length === 1) out.unshift({ title: step.title, go: step.go });
        return out;
      },
      // One step back inside the section: the screen on top goes, else the step of the first screen. → true when it did.
      up() {
        if (stack.length > floor() + 1) { pop(); return true; }
        if (step && stack.length === 1) { step.go(); return true; }
        return false;
      },
      // fn() after the screen on top, its head or the way back changed. → stop().
      onMoved(fn) { moved.add(fn); return () => moved.delete(fn); },
      // The head of the screen on top: { title, sub, subTone: 'attention' | 'danger' | 'muted', onTitle, titleLabel,
      // action: { icon: [paths], label, ariaLabel, onClick }, lead: an icon button of 44 in the left slot (orderButton) }
      // — the centred head (В7.18); null — the title on the left.
      setHead(head) { top().head = head || null; paintScreen(); },
      get body() { return top().body; },
      // The section came on screen: the arrow stands as its screen needs it.
      enter: paintScreen,
      stopOpening() { opening += 1; },
      // A step inside the first screen: the arrow leads where `s` says; null — no step.
      setStep(s) { if (!s && !step) return; step = s || null; paintScreen(); },
      // Other tools in the bar of the first screen.
      setTools(nodes) { tools.replaceChildren(...nodes); },
      // The name over the first screen of a section in a place of its own.
      setTitle(text) { first.title = text; if (top() === first) titleEl.textContent = text; },
      watch() {
        if (dead || follower || !opts.check || !opts.signals) return;
        follower = opts.signals.follow(opts.events || [], look, {});
      },
      unwatch,
      // The section goes for good: nothing of this frame is left on the page, and nothing it began moves the screen.
      destroy() {
        if (dead) return;
        dead = true;
        moved.clear();
        unwatch();
        opening += 1;
        if (headSides) { headSides.disconnect(); headSides = null; }
        if (dropWord) dropWord();
        if (closeMenu && root.contains(closeMenu.anchor)) closeMenu();
        root.remove();
      },
      // A look now, as after a signal: the section knows something changed by itself.
      lookNow() { if (follower) follower.now(); },
    };
    frames.set(root, api);
    return api;
  }
  // The frame of a section by its element (the factory of sections asks it of what it built).
  const frames = new WeakMap();
  const frameOf = (el) => frames.get(el) || null;

  // ══ The parts of the sections of 21.11.2026 (ios/Lex/STANDARD.md, В7.56–В7.63) ══════════════════════════════
  // One drawing for every section that shows agents, settings, an empty screen or the menu of the sections: the
  // canvas «Новые разделы: одна система», board Parts. The iPhone draws the same parts in ios/Lex/Lex/Parts/
  // (AgentFace.swift, AgentState.swift, SettingRow.swift, NoteMenu.swift, SectionEmpty.swift, SectionEntries.swift,
  // SheetHead.swift) from the same marks: dev-tools/test-ios-standard.mjs compares them path by path.

  // The marks, viewBox 24, drawn by a line: one list of paths per mark. A circle and a rounded rectangle of the
  // board are written as paths, so the iPhone parses the very same strings (LexSVGPath).
  const MARKS = {
    agent: {
      'instruction-editor': ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
      'english-teacher': ['M2 5h6a4 4 0 0 1 4 4v11a3 3 0 0 0-3-3H2z', 'M22 5h-6a4 4 0 0 0-4 4v11a3 3 0 0 1 3-3h7z'],
      'correspondence-assistant': ['M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z'],
      whois: ['M6 8a4 4 0 1 0 8 0a4 4 0 1 0 -8 0', 'M2 21c.8-4 4-6 8-6 1.2 0 2.3.2 3.3.5', 'M17 12.5a2 2 0 1 1 2.7 1.9c-.5.2-.7.6-.7 1.1v.5', 'M19 19.5h.01'],
      deals: ['M4.5 4h2a1.5 1.5 0 0 1 1.5 1.5v13a1.5 1.5 0 0 1 -1.5 1.5h-2a1.5 1.5 0 0 1 -1.5 -1.5v-13a1.5 1.5 0 0 1 1.5 -1.5z', 'M11.5 4h2a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1 -1.5 1.5h-2a1.5 1.5 0 0 1 -1.5 -1.5v-7a1.5 1.5 0 0 1 1.5 -1.5z', 'M18.5 4h1a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1 -1.5 1.5h-1a1.5 1.5 0 0 1 -1.5 -1.5v-10a1.5 1.5 0 0 1 1.5 -1.5z'],
      'call-stitch': ['M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7', 'M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'],
      'call-summary': ['M6 3h9l4 4v14H6z', 'M14 3v5h5', 'M9 13h7', 'M9 17h5'],
      ideas: ['M9 18h6', 'M10 21h4', 'M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z'],
      // The eleventh agent (21.11.2026), not on the board: a paper clip in the same line.
      attachments: ['M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9'],
      // The twelfth (22.11.2026, «Профи-маркетолог»), not on the board: a line going up.
      'profi-marketer': ['M3 17l6-6 4 4 8-8', 'M15 7h6v6'],
      // The agents of the list with no sign of their own until 29.12.2026 (the canvas «Общий список Lex», variant D): Маркетолог —
      // a horn, Самоулучшение — a spark with a plus, Агент Коли — the cap of a student, the agent Календарь — the calendar.
      'threads-marketer': ['M4 10v4a1 1 0 0 0 1 1h2.5l9.5 4V5L7.5 9H5a1 1 0 0 0-1 1z', 'M8 15.2l1.2 4.3h2.4', 'M20 10.2a3 3 0 0 1 0 3.6'],
      'self-improvement': ['M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z', 'M19 16v4', 'M17 18h4'],
      'project-kolya': ['M12 5L2.5 9.5L12 14l9.5-4.5z', 'M6.5 11.6v4.2c0 1.4 2.5 2.7 5.5 2.7s5.5-1.3 5.5-2.7v-4.2', 'M21.5 9.5v5'],
      calendar: ['M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2z', 'M3 10h18', 'M8 3v4', 'M16 3v4'],
    },
    // The marks of the buttons of a head (В7.18): Activity — a clock (board AgF2HeadA); the order of a list (В7.73) —
    // three lines, each shorter than the one above.
    tool: {
      activity: ['M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M12 7v5l3 2'],
      order: ['M4 7h16', 'M7 12h10', 'M10 17h4'],
    },
    section: {
      agents: ['M7 8h10a3 3 0 0 1 3 3v6a3 3 0 0 1 -3 3h-10a3 3 0 0 1 -3 -3v-6a3 3 0 0 1 3 -3z', 'M12 4v4', 'M11 3a1 1 0 1 0 2 0a1 1 0 1 0 -2 0', 'M9 13v2', 'M15 13v2'],
      calendar: ['M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2z', 'M3 10h18', 'M8 3v4', 'M16 3v4'],
      reminders: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
      shopping: ['M3 4h2l2.4 11h10.2L20 7H6.2', 'M7.5 19a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0', 'M15.5 19a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0'],
      questions: ['M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M9.6 9.2a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.4v.6', 'M12 16.8h.01'],
      em: ['M12 4a3 3 0 0 0-5.6 1.2A3 3 0 0 0 4 10a3 3 0 0 0 .8 5.2A3.2 3.2 0 0 0 12 17z', 'M12 4a3 3 0 0 1 5.6 1.2A3 3 0 0 1 20 10a3 3 0 0 1-.8 5.2A3.2 3.2 0 0 1 12 17z', 'M12 4v16'],
      // News — «N-молния» (Gennady 15.12.2026, the canvas «News: новый вид», board NewIcons).
      news: ['M6 20V4', 'M18 20V4', 'M6 4l6.5 9H10l8 7'],
      // The rows of the one list that are no section of their own (29.12.2026, the same canvas): «New orders» — a tray, «Сделал Lex»
      // and the other feeds of the base — a tick in a circle.
      orders: ['M4 13l2.5-8h11L20 13v6H4z', 'M4 13h5l1 2h4l1-2h5'],
      done: ['M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M8 12.3l2.7 2.7L16 9.6'],
      // The archive of a list (2026-11-23, chat_archive.sql): a box with its lid — the face of the row «Archived».
      archive: ['M3 4h18v4H3z', 'M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8', 'M10 12h4'],
      // Docs (28.11.2026): a page with its folded corner — the page and the iPhone both have the section.
      docs: ['M6 3h8l4 4v14H6z', 'M14 3v4h4', 'M9 12h6', 'M9 16h6'],
    },
  };
  const SVG_NS = 'http://www.w3.org/2000/svg';
  // A mark as an svg node: the paths, a line of `stroke` in the colour of the text around it.
  function markSvg(paths, size, stroke) {
    const n = document.createElementNS(SVG_NS, 'svg');
    n.setAttribute('viewBox', '0 0 24 24');
    n.setAttribute('width', String(size));
    n.setAttribute('height', String(size));
    n.setAttribute('fill', 'none');
    n.setAttribute('stroke', 'currentColor');
    n.setAttribute('stroke-width', String(stroke));
    n.setAttribute('stroke-linecap', 'round');
    n.setAttribute('stroke-linejoin', 'round');
    n.setAttribute('aria-hidden', 'true');
    n.setAttribute('class', 'lex-mark');
    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      n.appendChild(p);
    }
    return n;
  }
  const sectionMark = (id, size) => markSvg(MARKS.section[id] || PAGE_MARKS[id] || MARKS.section.agents, size || 20, 2);

  // ── В7.56 the face of an agent ──────────────────────────────────────────────
  // A square with rounded corners, the mark of the agent by a line in the middle, half of the side. Sizes 40, 48, 96
  // (radius 10, 12, 18). People are circles (В7.12), agents and services are squares. The Profi agent has the mark
  // of Profi.ru (LexMessage.channel); an agent without a mark of its own — the mark of the section Agents.
  // o: { size: 24 (the pill of a head, В7.132) | 40 | 48 | 96, name (what a reader of the screen hears), quiet (on a ground of --bg-raised — a menu, a
  // banner — and in the empty state: the face lies on the hover wash, the mark in grey) }.
  // 28 — the head of a card «Ждёт тебя» (lex-waiting.js, 18.12.2026: radius 10, the mark 14). The key 'lex' — the face of
  // Lex itself (a question of the base, no one named): the mark of Lex in its colour on the same square.
  const FACE_SIZES = [24, 28, 40, 48, 96];
  function agentFace(key, o) {
    o = o || {};
    const size = FACE_SIZES.includes(o.size) ? o.size : 48;
    const n = make('span', `lex-face is-${size}${o.quiet ? ' is-quiet' : ''}`);
    if (o.name) { n.setAttribute('role', 'img'); n.setAttribute('aria-label', o.name); } else n.setAttribute('aria-hidden', 'true');
    if (key === 'lex' && global.LexBrandMark && typeof global.LexBrandMark.svgMarkup === 'function') {
      n.classList.add('is-lex');
      n.insertAdjacentHTML('beforeend', global.LexBrandMark.svgMarkup(Math.round(size / 2)));
      return n;
    }
    if (key === 'profi-marketer' && global.LexMessage && global.LexMessage.channel) {
      const m = global.LexMessage.channel('profi');
      m.setAttribute('width', String(size));
      m.setAttribute('height', String(size));
      n.classList.add('is-service');
      n.appendChild(m);
      return n;
    }
    n.appendChild(markSvg(MARKS.agent[key] || MARKS.section.agents, size / 2, 1.8));
    return n;
  }
  // The face of a section: the empty state and anything that stands for a whole section.
  function sectionFace(id, o) {
    const n = make('span', `lex-face is-${(o && o.size) || 48} is-quiet`);
    n.setAttribute('aria-hidden', 'true');
    n.appendChild(markSvg(MARKS.section[id] || PAGE_MARKS[id] || MARKS.section.agents, ((o && o.size) || 48) / 2, 1.8));
    return n;
  }

  // ── В7.63 the live line of a stage ──────────────────────────────────────────
  // The words of the five stages of a running agent (stage of /folders/agents/chats): what the list says after the
  // spinner and what the last line of a chat says while the agent works.
  const STAGES = {
    taken: 'Taking the task…',
    gathering: 'Reading the journal…',
    thinking: 'Thinking…',
    acting: 'Doing it…',
    writing: 'Writing the answer…',
  };
  const stageWords = (stage) => STAGES[stage] || 'Working…';
  // The common ring of a wait standing in a line (lex-busy.css, В7.74).
  function ringNode() {
    const n = make('span', 'lex-busy-ring is-inline');
    n.setAttribute('aria-hidden', 'true');
    return n;
  }
  // The spinner of a running agent is the same common ring (27.11.2026): `lex-spin` only names it and sets 12 or 14.
  function spinner(size) {
    const n = make('span', `lex-busy-ring is-inline lex-spin is-${size === 14 ? 14 : 12}`);
    n.setAttribute('aria-hidden', 'true');
    return n;
  }
  // The last line of the feed of a chat while its agent works: the spinner 14 and the stage 13. Nothing under the
  // message box. o: { stage } or { text }. .set(o) changes the words in place.
  function liveStage(o) {
    const n = make('div', 'lex-live-stage');
    n.setAttribute('role', 'status');
    const words = make('span', 'lex-live-stage-words');
    n.append(spinner(14), words);
    n.set = (x) => { words.textContent = x && x.text ? String(x.text) : stageWords(x && x.stage); };
    n.set(o);
    return n;
  }

  // ── В7.57 the state line of an agent ────────────────────────────────────────
  // The second line of a line of the list (В7.34), 14, in one line with the ellipsis. Since 05.12.2026 (Gennady: the dot as
  // in the side panel of the Claude app) a working or waiting agent has no word and no spinner here: the status dot of the
  // line says it (В7.136), and the line says what the agent says — the question of a waiting one (without «Waiting for
  // you:»), the last words of a working one (its step, its last word, the title of the task). Only what is wrong keeps its
  // word: «Paused», «Failed:» and the reason. o: { state: waiting | working | idle | paused | failed, text (the question
  // of the agent, the last thing it said or did — as the server or the section put it), reason (failed) }.
  function agentState(o) {
    o = o || {};
    const n = make('span', `lex-astate is-${o.state || 'idle'}`);
    const word = (cls, w) => make('span', `lex-astate-word ${cls}`, w);
    if (o.state === 'paused') n.append(word('is-paused', 'Paused'));
    else if (o.state === 'failed') n.append(word('is-failed', 'Failed:'), ' ', String(o.reason || o.text || ''));
    else n.textContent = String(o.text || '');
    return n;
  }
  // A line of the list of agents: its name, the state line, on the line of the list the status dot of the agent as a whole
  // (В7.136, agentStatus: yellow while a chat of it waits, grey while one works, blue while one is unread)
  // and the bold name while a chat of it is unread; a paused agent is dimmed as a whole. o: { key, name, state, text,
  // reason, unread (number of the chats unread), waiting, working (numbers of its chats), status (its own,
  // over agentStatus),
  // onClick, more, id }.
  function agentRow(o) {
    const el = row({
      id: o.id != null ? o.id : o.key,
      chat: true,
      topic: true,
      title: o.name || o.key,
      sub: agentState(o),
      full: true,
      status: { state: o.status !== undefined ? o.status : agentStatus(o) },
      more: o.more,
      onClick: o.onClick,
      cls: 'lex-agent-row',
    });
    el.classList.toggle('is-paused', o.state === 'paused');
    return el;
  }

  // ── В7.58 the label of a group in a list ────────────────────────────────────
  // «Today», «Previous 7 days», «Memory», with a number «Weeks · 4»: 13/600 in grey, 16 over it and 6 under it.
  function groupLabel(text, n) {
    return make('div', 'lex-group-label', n != null ? `${text} · ${n}` : String(text));
  }

  // ── В7.73 the order of a list ───────────────────────────────────────────────
  // An icon button of 44 with the mark `tool.order` in the left slot of the centred head (В7.18): a press opens the
  // menu Group by · Sort by (LexListOrder.menuItems, drawn by the window's menu В7.8). A choice other than the default
  // shows the button pressed (`is-on`), so the person sees the list is not in its usual order.
  // o: { prefs, onClick(anchor) }; the button answers `set(prefs)`.
  function orderButton(o) {
    const b = button('lex-section-icon lex-list-sort', null, () => o.onClick(b));
    b.appendChild(markSvg(MARKS.tool.order, 20, 2));
    b.set = (prefs) => {
      const L = global.LexListOrder;
      const label = L ? L.label(prefs) : 'Group and sort';
      b.title = label;
      b.setAttribute('aria-label', label);
      b.setAttribute('aria-haspopup', 'menu');
      b.classList.toggle('is-on', !!L && !L.isDefault(prefs));
    };
    b.set(o.prefs);
    return b;
  }

  // ── the switch (В7.59) ──────────────────────────────────────────────────────
  // 52 × 32 in a zone of 44: on — the track of the main colour and the knob of the background at the right. The native
  // checkbox stays under it: it brings the role, the focus, the space bar and the state for a reader of the screen.
  function toggle(on, onChange, label) {
    const input = make('input');
    input.type = 'checkbox';
    input.checked = !!on;
    input.setAttribute('role', 'switch');
    if (label) input.setAttribute('aria-label', label);
    input.addEventListener('change', () => onChange(input.checked, input));
    const track = make('span', 'lex-switch-track');
    track.appendChild(make('span', 'lex-switch-knob'));
    // A span, not a label: the input covers the whole box, and a row that is a label itself may hold it.
    const box = make('span', 'lex-switch');
    box.append(input, track);
    box.input = input;
    return box;
  }

  // ── В7.59 the row of a setting ──────────────────────────────────────────────
  // In a block of settings (settingsBlock): the title 17 and under it the note 13 (two lines at most) at the left, one
  // value at the right — one of three:
  //   menu:   { value, tone, onOpen(anchor) } — the words of the choice 15 and the up-down mark; the press opens the menu
  //           with notes (WcUI.menu with `note` items, В7.60) at the button. `tone` colours the words: 'attention' (the
  //           yellow: a choice that asks for care, «Alarm» of the notifications), 'faint' (a choice that turns a thing
  //           off, «Off»); none — the soft grey. dot: 'waiting' | 'done' — the status dot 6 of that colour before the
  //           words (В7.136: «Dot» of a kind of notifications, its colour the kind's)
  //   toggle: { on, onChange(on) } — the switch 52 × 32
  //   go:     { value, onClick() } — a way inside Lex: the words 15 and the chevron; the whole row is the button
  // o: { title, note, menu | toggle | go, id }.
  const UPDOWN = ['M8 9l4-4 4 4', 'M8 15l4 4 4-4'];
  const CHEVRON = ['M9 6l6 6-6 6'];
  function settingRow(o) {
    const words = make('span', 'lex-setting-words');
    words.appendChild(make('span', 'lex-setting-title', o.title));
    if (o.note) words.appendChild(make('span', 'lex-setting-note', o.note));
    let el;
    if (o.go) {
      el = button('lex-setting is-go', null, () => o.go.onClick && o.go.onClick());
      const val = make('span', 'lex-setting-value');
      if (o.go.value != null) val.appendChild(make('span', 'lex-setting-value-words', String(o.go.value)));
      val.appendChild(markSvg(CHEVRON, 16, 2));
      el.append(words, val);
    } else {
      el = make('div', 'lex-setting');
      el.appendChild(words);
      if (o.menu) {
        const b = button('lex-setting-menu', null, () => o.menu.onOpen && o.menu.onOpen(b));
        b.setAttribute('aria-haspopup', 'menu');
        b.setAttribute('aria-label', `${o.title}: ${o.menu.value}`);
        const words = make('span', 'lex-setting-value-words', String(o.menu.value || ''));
        const dot = statusDot(null);
        dot.classList.add('lex-setting-dot');
        b.append(dot, words, markSvg(UPDOWN, 16, 2));
        const tone = (t) => {
          b.classList.toggle('is-attention', t === 'attention');
          b.classList.toggle('is-faint', t === 'faint');
        };
        tone(o.menu.tone);
        dot.set(o.menu.dot || null);
        el.appendChild(b);
        el.setValue = (v, t, d) => {
          words.textContent = String(v || '');
          b.setAttribute('aria-label', `${o.title}: ${v}`);
          tone(t);
          dot.set(d || null);
        };
      } else if (o.toggle) {
        const sw = toggle(o.toggle.on, (on, input) => o.toggle.onChange && o.toggle.onChange(on, input), o.title);
        el.appendChild(sw);
        el.input = sw.input;
      }
    }
    if (o.id) el.dataset.setting = o.id;
    return el;
  }
  // The block around rows of settings: the ground of a card (--lex-section-bubble), radius 10, a line between rows.
  function settingsBlock(rows) {
    const n = make('div', 'lex-settings-block');
    for (const r of rows || []) if (r) n.appendChild(r);
    return n;
  }

  // ── В7.118 a group of settings, its foot and the lead of a screen of settings (02.12.2026) ─────────────────────
  // The screens of an agent's settings (variant A): a group — the label of a group (В7.58) over its blocks, 6 under it;
  // the foot — a line 13 in the muted grey under a block («Chats with you use your model.», «Used about 180 times a
  // day.»); the lead — what the screen is about, 15 in the soft grey over its first block. Inside both 14 at the sides,
  // as the words of a row of a setting.
  function settingsGroup(title, nodes) {
    const n = make('div', 'lex-settings-group');
    if (title) n.appendChild(groupLabel(title));
    for (const x of nodes || []) if (x) n.appendChild(x);
    return n;
  }
  function settingsFoot(text) { return make('div', 'lex-settings-foot', String(text || '')); }
  function settingsLead(text) { return make('div', 'lex-settings-lead', String(text || '')); }

  // ── В7.119 a row of actions over a list (02.12.2026) ───────────────────────────────────────────────────────────
  // Second buttons (В7.7) side by side over the list of a screen, each opening its menu (В7.8, В7.60): Monitor and
  // Today over the chats of the Profi agent. actionButton(label, onClick(button)) — the button with the chevron down;
  // actionsRow(buttons) — the row, the buttons share its width, 8 apart, 8 over and under it.
  const CHEVRON_DOWN = ['M6 9l6 6 6-6'];
  function actionButton(label, onClick) {
    const M = global.LexMessage;
    const b = M && M.button ? M.button({ label, trail: markSvg(CHEVRON_DOWN, 16, 2) }) : button('lex-btn', label, null);
    b.classList.add('lex-action-btn');
    b.setAttribute('aria-haspopup', 'menu');
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(b); });
    return b;
  }
  function actionsRow(buttons) {
    const n = make('div', 'lex-actions-row');
    for (const b of buttons || []) if (b) n.appendChild(b);
    return n;
  }

  // ── В7.59 the rows of the kinds of notifications (24.11.2026) ───────────────────────────────────────────────
  // One row per kind of notification with one menu of positions (В7.60; the board NotifMenu), the same where the
  // kinds are shown: the screen Settings → Notifications and the block «Notifications» of the settings of Profi.ru
  // (the iPhone: `NotificationKindsList`). The server keeps what it kept (notification_modes.sql, profi_bot_chat.sql,
  // notification_levels.sql): a mode — 'banner', 'dot' or 'none' — and the switch «breakthrough»; the four positions
  // (the four levels, Gennady 09–10.12.2026) are read from the two:
  //   Alarm  = mode 'banner' and breakthrough on — rings even in silent mode and focus;
  //   Banner = mode 'banner' and breakthrough off — a notification and the count;
  //   Dot    = mode 'dot' — a dot on its line: no notification, no count; its colour is the kind's (`dot`: yellow — it
  //            waits for Gennady, blue — done), the status dot of a line (В7.136) beside the word «Dot» of the row;
  //   Off    = mode 'none'.
  // «Count only» is gone (Gennady, 04.12.2026, badge_only_delivered.sql: what comes as a notification counts on the
  // icon, what does not come does not); a 'count' an older server still says is shown as Off. The rows of the agents
  // have the same positions.
  // A row of one switch (`switch_only`, «Important chats», alarm_loud.sql) has Alarm and Banner only.
  const KIND_POSITIONS = [
    { id: 'alarm', label: 'Alarm', note: 'Rings even in silent mode and focus', icon: 'bellRing', tone: 'attention' },
    { id: 'banner', label: 'Banner', note: 'A notification and the count', icon: 'bell' },
    { id: 'dot', label: 'Dot', note: 'A dot on its line: no notification, no count', icon: 'dot' },
    { id: 'none', label: 'Off', note: 'Nothing', icon: 'bellOff', tone: 'faint' },
  ];
  const offMode = (m) => m === 'none' || m === 'count';
  // A row of one chat or one agent set apart (`level`, chat_read_one.sql: the levels below the kinds — the agent, the
  // chat): Banner, Dot, Off, and «As the rest» — the own position goes, the one above holds (its note says which).
  const LEVEL_INHERIT = { id: 'inherit', label: 'As the rest', icon: 'bell' };
  const kindPositionOf = (k) => {
    if (k.level === true) return offMode(k.mode) ? 'none' : k.mode === 'dot' ? 'dot' : 'banner';
    const loud = k.breakthrough === true;
    if (k.switch_only === true) return loud ? 'alarm' : 'banner';
    const mode = k.mode || 'banner';
    if (offMode(mode)) return 'none';
    if (mode === 'dot') return 'dot';
    return loud ? 'alarm' : 'banner';
  };
  const positionWord = (m) => (offMode(m) ? 'Off' : m === 'dot' ? 'Dot' : 'Banner');
  // The status dot beside «Dot» (В7.136): the kind's colour — yellow «waiting» or blue «done»; a row with no colour
  // of its own (a chat or an agent set apart) — none.
  const dotStateOf = (k) => (k && k.dot === 'yellow' ? 'waiting' : k && k.dot === 'blue' ? 'done' : null);
  const kindChoicesOf = (k) => {
    if (k.level === true) {
      return [...KIND_POSITIONS.filter((p) => p.id !== 'alarm'),
        { ...LEVEL_INHERIT, note: `Its own position goes: ${positionWord(k.above)}, as the rest` }];
    }
    return k.switch_only === true ? KIND_POSITIONS.filter((p) => p.id === 'alarm' || p.id === 'banner') : KIND_POSITIONS;
  };
  // The calls that bring a kind to a position, in their order (each waits for the one before): the mode first, then the
  // switch. A switch left on under Off is cleared too, so that a later Banner is not secretly Alarm.
  // [] — the kind is there already.
  function kindPlanOf(k, to) {
    const at = { p_kind: k.kind, p_scope: k.scope || '' };
    const loud = k.breakthrough === true;
    const mode = k.mode || 'banner';
    const brk = (on) => ['lex_notification_breakthrough_set', { p_kind: at.p_kind, p_on: on, p_scope: at.p_scope }];
    const setMode = (m) => ['lex_notification_mode_set', { p_kind: at.p_kind, p_mode: m, p_scope: at.p_scope }];
    // a chat or an agent set apart: one call, the position or «inherit»
    if (k.level === true) return to === kindPositionOf(k) ? [] : [setMode(to === 'alarm' ? 'banner' : to)];
    if (k.switch_only === true) {
      if (to === 'alarm') return loud ? [] : [brk(true)];
      if (to === 'banner') return loud ? [brk(false)] : [];
      return [];
    }
    const plan = [];
    const wantMode = to === 'alarm' || to === 'banner' ? 'banner' : to;
    if (mode !== wantMode) plan.push(setMode(wantMode));
    if (to === 'alarm' && !loud) plan.push(brk(true));
    if (to !== 'alarm' && loud) plan.push(brk(false));
    return plan;
  }
  // «6 on · 3 off»: the kinds that tell the person in some way and the kinds that are off.
  function kindsSummary(kinds) {
    const off = (kinds || []).filter((k) => offMode(k.mode)).length;
    const on = (kinds || []).length - off;
    return `${on} on · ${off} off`;
  }
  // The list of the kinds, read from the server (`lex_notification_modes`) and written back to it (`lex_notification_mode_set`,
  // `lex_notification_breakthrough_set` → notification_prefs): the one store. o:
  //   rpc(name, args)  the call of a database function under the person's pass
  //   menu(anchor, items)   the menu with notes (WcUI.menu)
  //   tell(text, error)     the line of the screen; '' clears it
  //   only: 'profi'         the kinds of that group only, under no title (the block has its own)
  //   link: { group, onOpen }  a group drawn as one row with the chevron, «6 on · 3 off», that opens the screen where its kinds are
  //   kept()           optional: the copy this device kept (lex-reads.js, `lex_notification_modes`) — the list stands from
  //                    it at once; with no copy the ladder of loading (lex-skeleton.js) holds the place: the skeleton of
  //                    the rows from 500 ms, the word of the head at 3 s, Retry at 10 s
  // Returns { node, load() }. The sections and the kinds come from the server, so a new kind shows without a new build.
  function kindsList(o) {
    const node = make('div');
    let groups = [];
    const busy = new Set();
    const keyOf = (k) => `${k.kind}|${k.scope || ''}`;
    function paint(fresh) {
      groups = Array.isArray(fresh) ? fresh : [];
      const nodes = [];
      groups.forEach((g) => {
        const kinds = Array.isArray(g.kinds) ? g.kinds : [];
        if (!kinds.length) return;
        if (o.only) {
          if (g.group !== o.only) return;
          nodes.push(settingsBlock(kinds.map((k) => rowOf(k))));
        } else if (o.link && g.group === o.link.group) {
          nodes.push(settingsBlock([settingRow({
            title: g.title, note: 'The agent\'s messages are set in its own settings', id: `group|${g.group}`,
            go: { value: kindsSummary(kinds), onClick: () => o.link.onOpen() },
          })]));
        } else {
          nodes.push(groupLabel(g.title));
          nodes.push(settingsBlock(kinds.map((k) => rowOf(k))));
        }
      });
      node.replaceChildren(...nodes);
    }
    function rowOf(k) {
      const pos = kindChoicesOf(k).find((p) => p.id === kindPositionOf(k)) || KIND_POSITIONS[1];
      const row = settingRow({
        title: k.title, note: k.hint || '', id: keyOf(k),
        menu: {
          value: pos.label, tone: pos.tone, dot: pos.id === 'dot' ? dotStateOf(k) : null,
          onOpen: (anchor) => o.menu(anchor, kindChoicesOf(k).map((p) => ({
            label: p.label, note: p.note, checked: p.id === pos.id,
            ...(p.mark ? { svg: markSvg(p.mark, 18, 2) } : { icon: p.icon }),
            onSelect: () => choose(k, row, pos, p),
          }))),
        },
      });
      return row;
    }
    // The choice shows at once; the calls go one after another, and the screen is painted from the last answer.
    // A call that fails: the position before comes back — or, when a call before it already landed, what the
    // server holds now (its answer) — with the line about it. A kind whose calls are on their way takes no second choice.
    async function choose(k, row, from, to) {
      const key = keyOf(k);
      const plan = kindPlanOf(k, to.id);
      if (!plan.length || busy.has(key)) return;
      busy.add(key);
      row.setValue(to.label, to.tone, to.id === 'dot' ? dotStateOf(k) : null);
      let fresh = null;
      let landed = 0;
      try {
        for (const [fn, args] of plan) {
          const answer = await o.rpc(fn, args);
          landed++;
          if (Array.isArray(answer) && answer.length) fresh = answer;
        }
        o.tell('');
        if (fresh) paint(fresh);
        else {
          if (k.switch_only !== true) k.mode = to.id === 'alarm' ? 'banner' : to.id === 'inherit' ? k.above : to.id;
          k.breakthrough = to.id === 'alarm';
          paint(groups);
        }
      } catch (_) {
        if (!fresh && landed) fresh = await o.rpc('lex_notification_modes', {}).catch(() => null);
        if (Array.isArray(fresh) && fresh.length) paint(fresh);
        else row.setValue(from.label, from.tone, from.id === 'dot' ? dotStateOf(k) : null);
        o.tell('The choice did not reach the server. Try again.', true);
      } finally {
        busy.delete(key);
      }
    }
    async function load() {
      let shown = false;
      if (o.kept) {
        const c = await Promise.resolve(o.kept()).catch(() => null);
        if (Array.isArray(c)) {
          paint(c);
          shown = true;
          if (global.LexBusy && global.LexBusy.settle) global.LexBusy.settle();
        }
      }
      const K = global.LexSkeleton;
      const wait = !shown && K ? K.ladder(node, {
        skeleton: () => K.list(K.settingRow, 6),
        shown: () => node.isConnected,
        retry: () => { load(); },
      }) : null;
      try {
        const fresh = await o.rpc('lex_notification_modes', {});
        if (wait) wait.done(() => paint(fresh)); else paint(fresh);
        o.tell('');
      } catch (_) {
        if (wait) { wait.fail(); return; }
        if (!shown) o.tell('Could not read the settings. Close this screen and open it again.', true);
      }
    }
    return { node, load };
  }

  // ── В7.59 the block «About» (22.11.2026, board AgPassport) ─────────────────────
  // What a thing is, read only: a card of the ground of a bubble, radius 10, 12 14 inside; the head 13/600 in the
  // muted grey, under it on 4 the pairs — the caption 13 muted over the value 15 (the iPhone 17, as the text of the
  // card of a person, В7.41), 2 apart, pairs 10 apart. rows: [{ caption, value }]; a pair without a value is not drawn.
  function aboutBlock(title, rows) {
    const n = make('div', 'lex-about');
    if (title) n.appendChild(make('div', 'lex-about-head', title));
    for (const r of rows || []) {
      if (!r || r.value == null || String(r.value).trim() === '') continue;
      const pair = make('div', 'lex-about-pair');
      if (r.caption) pair.appendChild(make('div', 'lex-about-caption', r.caption));
      pair.appendChild(make('div', 'lex-about-value', String(r.value)));
      n.appendChild(pair);
    }
    return n;
  }

  // ── В7.152 the big words at the top of a list (15.12.2026, the page's pair of LexBigTabs) ──────────────────────
  // The head of a list as on the main page of the iPhone: the kinds of what the list holds as words in a row, the chosen
  // one --fg, the others --fg-dim, a press — another kind (nothing is read, nothing moves but the list). On the page the
  // words stand where the title of a section stands, at its size — 18/650 (В2: «заголовок раздела на странице»), so the
  // section looks like every other screen of the page; each word a zone of 44, 16 apart. The first user — the feed of News
  // («AI · 3DNews · Point.md», the board A2). o = { items: [{ id, label }], selected, onSelect(id), label } →
  // the node, with update(items, selected).
  function bigWords(o) {
    const n = make('div', 'lex-big-words');
    n.setAttribute('role', 'tablist');
    if (o.label) n.setAttribute('aria-label', o.label);
    let sel = o.selected;
    n.update = (items, selected) => {
      if (selected !== undefined) sel = selected;
      const list = items || [];
      // The same words: only the chosen one changes, nothing is drawn anew.
      const kids = [...n.children];
      if (kids.length === list.length && kids.every((x, i) => x.dataset.id === list[i].id && x.textContent === list[i].label)) {
        for (const x of kids) { const on = x.dataset.id === sel; x.classList.toggle('is-on', on); x.setAttribute('aria-selected', String(on)); }
        return;
      }
      n.replaceChildren(...list.map((it) => {
        const b = button(`lex-big-word${it.id === sel ? ' is-on' : ''}`, it.label, () => {
          if (it.id === sel) return;
          sel = it.id;
          for (const x of n.children) { const on = x.dataset.id === sel; x.classList.toggle('is-on', on); x.setAttribute('aria-selected', String(on)); }
          if (o.onSelect) o.onSelect(it.id);
        });
        b.dataset.id = it.id;
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(it.id === sel));
        return b;
      }));
    };
    n.update(o.items, sel);
    return n;
  }

  // ── В7.61 the empty state of a section ──────────────────────────────────────
  // One for every section: in the middle of the screen the face of the section (or of an agent) 48 on the hover wash,
  // the line 16/600, one line 14 in the faint grey under it, and when needed one second button (В7.7).
  // o: { section (the id of its mark) | face (a node), title, line, action: { label, onClick } }.
  function emptyState(o) {
    const n = make('div', 'lex-empty');
    n.appendChild(o.face || sectionFace(o.section || 'agents'));
    n.appendChild(make('div', 'lex-empty-title', o.title || ''));
    if (o.line) n.appendChild(make('div', 'lex-empty-line', o.line));
    if (o.action && global.LexMessage && global.LexMessage.button) {
      const b = global.LexMessage.button({ label: o.action.label });
      b.classList.add('lex-empty-act');
      b.addEventListener('click', () => o.action.onClick && o.action.onClick());
      n.appendChild(b);
    }
    return n;
  }

  // ── В7.62 the entries of the sections in the menu of chats ──────────────────
  // Lines of one block (the ground of a card, radius 10, a line between), 44 high: the mark 20, the title 15/600, the
  // yellow dot of the unread (В7.48) when the section waits. No chevrons: the whole line is the entry. The order and
  // the titles are the part's, whatever order and words the server sends: Agents, Calendar, Shopping list, Docs,
  // Questions, Extended Mind, News; a section the part does not know stands after them in the server's order, with its title.
  const ENTRY_ORDER = ['agents', 'calendar', 'shopping', 'docs', 'questions', 'em', 'news'];
  const ENTRY_TITLES = { agents: 'Agents', calendar: 'Calendar', shopping: 'Shopping list', docs: 'Docs', questions: 'Ждёт тебя', em: 'Extended Mind', news: 'News' };
  // entries(host, sections, onPick) → { setActive(id) }: sections — [{ id, title }] as the server named them; the line of
  // the open section stands chosen (--lex-section-active).
  function entries(host, sections, onPick) {
    host.replaceChildren();
    host.classList.add('lex-entries');
    host.setAttribute('role', 'navigation');
    host.setAttribute('aria-label', 'Sections');
    const list = (Array.isArray(sections) ? sections : []).filter((s) => s && s.id);
    const place = (s) => { const i = ENTRY_ORDER.indexOf(s.id); return i < 0 ? ENTRY_ORDER.length : i; };
    list.map((s, i) => ({ s, i })).sort((a, b) => place(a.s) - place(b.s) || a.i - b.i).forEach(({ s }) => {
      const b = button('lex-entry', null, () => onPick(s.id));
      b.dataset.section = s.id;
      const icon = make('span', 'lex-entry-icon');
      // s.mark — the paths of a mark of its own (the tiles «Today» and «New chat» of the drawer «Flow», lex-flow.js).
      icon.appendChild(Array.isArray(s.mark) ? markSvg(s.mark, 20, 2) : sectionMark(s.id, 20));
      b.append(icon, make('span', 'lex-entry-title', ENTRY_TITLES[s.id] || s.title || s.id));
      b.dataset.unreadHost = '';
      // s.slot — what its dot follows, given by the caller (the places of the drawer, wc-app.js paintDrawerPlaces); else
      // «Ждёт тебя» — while a question waits (lex_unread.waiting), the other sections — while something is unread
      const num = count(s.slot || (s.id === 'questions' ? { waits: 'questions' } : { section: s.id }));
      b.appendChild(num);
      b.classList.toggle('has-dot', !num.hidden);
      host.appendChild(b);
    });
    host.hidden = !host.childElementCount;
    const api = {
      setActive(id) {
        host.querySelectorAll('.lex-entry').forEach((b) => {
          const on = id != null && b.dataset.section === String(id);
          b.classList.toggle('is-active', on);
          if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
        });
      },
    };
    host._entries = api;
    return api;
  }

  // ══ The parts of «Today» of 27.11.2026 (ios/Lex/STANDARD.md, В7.84–В7.86) ═══════════════════════════════════════
  // The blocks of «Today» (lex-today.js; docs/archive/PLAN-HOME-TODAY-FLOW.md, iteration 1): a card per block, the line of the
  // scale of a day, the line of the shopping list. The iPhone draws the same in Parts/TodayCard.swift, DayLine.swift,
  // ShoppingLine.swift.

  // ── В7.84 the card of a block ────────────────────────────────────────────────
  // A card on the ground (--bg-surface, radius 10): the head 44 — the title 13/600 grey on the left, on the right the
  // number (13/600 grey, figures of one width; none at zero) or a link «Calendar ›» with a zone of 44; under it the
  // common lines of a list; more than `fold` lines — the first `fold` and a line «Show all N» that opens the card in
  // place («Show less» folds it); no line — one grey line of the empty. o: { title, count, countText (words in the place
  // of the number: «3 new»), link: { label, onClick }, rows: [nodes], empty: 'Nothing …', fold (3; Infinity — never
  // folded, the board), open, onToggle(open), next: { title, count, body } — a second head in the same card and the node
  // under it (the board: «Shopping list · N» and its checklist under the day) }.
  const TODAY_FOLD = 3;
  function todayCard(o) {
    o = o || {};
    const card = make('section', 'lex-today');
    const head = make('div', 'lex-today-head');
    const title = make('h3', 'lex-today-title', o.title || '');
    head.appendChild(title);
    const n = Math.max(0, Math.floor(Number(o.count) || 0));
    if (o.link && o.link.label) {
      const link = button('lex-today-link', `${o.link.label} ›`, () => o.link.onClick && o.link.onClick());
      link.setAttribute('aria-label', o.link.label);
      head.appendChild(link);
    } else if (o.countText) head.appendChild(make('span', 'lex-today-count', String(o.countText)));
    else if (n) head.appendChild(make('span', 'lex-today-count', String(n)));
    card.appendChild(head);
    card.setAttribute('aria-label', o.title || '');
    // A second head in the same card and what stands under it (the board: «Shopping list · N» under the day, its checklist).
    const tail = () => {
      const x = o.next;
      if (!x || !x.title) return;
      const h = make('div', 'lex-today-head is-next');
      h.appendChild(make('h3', 'lex-today-title', x.title));
      const k = Math.max(0, Math.floor(Number(x.count) || 0));
      if (k) h.appendChild(make('span', 'lex-today-count', String(k)));
      card.appendChild(h);
      if (x.body) { x.body.classList.add('lex-today-next'); card.appendChild(x.body); }
    };
    const rows = (Array.isArray(o.rows) ? o.rows : []).filter(Boolean);
    if (!rows.length) {
      if (o.empty) card.appendChild(make('div', 'lex-today-empty', o.empty));
      tail();
      return card;
    }
    const list = make('div', 'lex-section-list lex-today-rows');
    rows.forEach((r) => list.appendChild(r));
    card.appendChild(list);
    const fold = Number(o.fold) > 0 ? Math.floor(Number(o.fold)) : TODAY_FOLD;
    if (rows.length <= fold) { tail(); return card; }
    let open = !!o.open;
    const more = button('lex-today-more', '', () => {
      open = !open;
      paint();
      if (o.onToggle) o.onToggle(open);
    });
    function paint() {
      rows.forEach((r, i) => { r.hidden = !open && i >= fold; });
      more.textContent = open ? 'Show less' : `Show all ${rows.length}`;
      more.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    paint();
    card.appendChild(more);
    tail();
    return card;
  }

  // The place of a card of «Today» while nothing is known of it (no copy on the device, the answer on its way): the
  // ground of the card at the height of the folded card, empty — no word, no «Loading», no motion; the answer takes its
  // place. Hidden from a reader of the screen. TODAY_PLACE — the heights of the folded cards at their fullest: «Waiting for
  // you» — the head 44, three lines 68 and «Show all N» 44; «Day» — the head 44, three events 44 and the line of the
  // shopping list 68. The iPhone: TodayPlace (Parts/TodayCard.swift).
  const TODAY_PLACE = { waiting: 44 + 3 * 68 + 2 + 44, day: 44 + 3 * 44 + 68 + 2 };
  function todayPlace(height) {
    const card = make('div', 'lex-today lex-today-place');
    card.style.height = `${Math.max(0, Number(height) || 0)}px`;
    card.setAttribute('aria-hidden', 'true');
    return card;
  }

  // ── В7.85 the line of the scale of a day ─────────────────────────────────────
  // At least 44 high, the whole line is the button: on the left the column 44 — the time of the start 12 grey, figures of
  // one width; 8 right of it the plate (the plate: --bg-hover, radius 10, 6 10 inside), the title 14/600 in one line. The nearest
  // (`now`: the first one not past) — the plate in the wash of «look here», the time in --attention. What is past is not
  // drawn at all (the caller leaves it out). o: { time, title, now, label (what a reader of the screen hears), onClick }.
  // `past` (the board of «Today» on a wide window, which draws the whole day): an event that is over — the time and the
  // title in the colours of what is not looked at now.
  function dayLine(o) {
    o = o || {};
    const b = button(`lex-dayline${o.now ? ' is-now' : ''}${o.past && !o.now ? ' is-past' : ''}`, null, () => o.onClick && o.onClick());
    b.append(make('span', 'lex-dayline-time', o.time || ''), make('span', 'lex-dayline-plate', o.title || ''));
    b.setAttribute('aria-label', o.label || `${o.time || ''}, ${o.title || ''}`);
    return b;
  }

  // ── В7.86 the line of the shopping list ──────────────────────────────────────
  // The common line of a list (В7.34): the quiet face of the section 48, «Shopping list · N», the first names after a
  // comma in one line. No number on the right, no dot: a purchase is not an unread. o: { count, first: [names], onClick }.
  function shoppingLine(o) {
    o = o || {};
    const n = Math.max(0, Math.floor(Number(o.count) || 0));
    const first = (Array.isArray(o.first) ? o.first : []).map((x) => String(x || '').trim()).filter(Boolean);
    return row({
      lead: sectionFace('shopping', { size: 48 }),
      title: `Shopping list · ${n}`,
      sub: first.join(', '),
      onClick: o.onClick,
      cls: 'lex-shopline',
    });
  }

  // ══ The parts of the wide window of 27.11.2026 (ios/Lex/STANDARD.md, В7.88–В7.89; iteration 2 of
  // docs/archive/PLAN-HOME-TODAY-FLOW.md) ═══════════════════════════════════════════════════════════════════════════════
  // The page and the Mac app in a window from 1100: the rail on the left (the modes Today and Flow, the entries of the
  // sections, Settings) and the board «Today» on the whole window. The iPhone has neither: its screen is never that wide.

  // The marks of the rail that are not marks of a section (viewBox 24, a line): Today — the sun (the tile «Today» of the
  // drawer of a narrow window), Flow — the tray, Settings
  // — the gear of the panel's footer. Not in MARKS: the iPhone draws no rail, and MARKS is compared path by path with it.
  const PAGE_MARKS = {
    today: ['M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0', 'M12 2v2', 'M12 20v2', 'M2 12h2', 'M20 12h2', 'M5 5l1.4 1.4', 'M17.6 17.6L19 19', 'M5 19l1.4-1.4', 'M17.6 6.4L19 5'],
    flow: ['M4 13l2.5-8h11L20 13v6H4z', 'M4 13h5l1 2h4l1-2h5'],
    // Top up balance (28.11.2026, zahod 3): the wallet, under Settings.
    topup: ['M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3', 'M4 7.5V17a2 2 0 0 0 2 2h14v-11H6.5A2.5 2.5 0 0 1 4 7.5z', 'M16.5 13.5h.01'],
    // The pencil of a new chat (the head of «Flow», the tile of its drawer): the same paths as the pencil of the bar.
    pencil: ['M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7', 'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4Z'],
    // The spaces of the main page (zahod 4 of docs/archive/PLAN-HOME-BLOCKS.md): Messengers — the bubble, an own space — four
    // tiles, a new screen — the plus. Agents has the mark of its section.
    messengers: ['M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.6A8 8 0 1 1 21 12z'],
    // People (29.11.2026): two faces — the chats of the people.
    people: ['M9 11a4 4 0 1 0 0-8a4 4 0 0 0 0 8z', 'M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2', 'M16 3.13a4 4 0 0 1 0 7.75', 'M21 21v-2a4 4 0 0 0-3-3.85'],
    space: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
    // The marks Gennady picked for a space of his own in the dialog «New space» (29.11.2026–01.01.2027; kept with the space): the four tiles,
    // the star, the book, the heart, the case; the calendar, the people and the page are the marks of their sections.
    star: ['M12 3l2.7 5.6l6.1.9l-4.4 4.3l1 6.1L12 17l-5.4 2.9l1-6.1L3.2 9.5l6.1-.9z'],
    book: ['M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z', 'M4 21V5', 'M8 7h7'],
    heart: ['M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z'],
    brief: ['M4 8h16v11H4z', 'M9 8V5h6v3', 'M4 13h16'],
    // The tiles of the board and their menu «Add block» (the designer's grid, 29.11.2026): a folder of chats, what waits (a tray),
    // a list of chats (a bubble), the next meeting (a camera), a pinned chat (a pin), Lex (a spark). Here and not in
    // MARKS.section: those are the marks the iPhone shares (LexMarks); these the page alone draws.
    folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
    inbox: ['M4 13l2.5-8h11L20 13v6H4z', 'M4 13h5l1 2h4l1-2h5'],
    // The block «Notifications» (badge_queue.sql, 08.12.2026): the bell.
    bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
    chat: ['M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z'],
    video: ['M4 7h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z', 'M16 10.5l5-3v9l-5-3'],
    pin: ['M12 17v5', 'M9 3h6l-1 7 3 3v2H7v-2l3-3z'],
    spark: ['M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z'],
    plus: ['M12 5v14', 'M5 12h14'],
    settings: ['M10.08 4.34 L11.01 2.45 L12.99 2.45 L13.92 4.34 L16.06 5.22 L18.05 4.55 L19.45 5.95 L18.78 7.94 L19.66 10.08 L21.55 11.01 L21.55 12.99 L19.66 13.92 L18.78 16.06 L19.45 18.05 L18.05 19.45 L16.06 18.78 L13.92 19.66 L12.99 21.55 L11.01 21.55 L10.08 19.66 L7.94 18.78 L5.95 19.45 L4.55 18.05 L5.22 16.06 L4.34 13.92 L2.45 12.99 L2.45 11.01 L4.34 10.08 L5.22 7.94 L4.55 5.95 L5.95 4.55 L7.94 5.22 Z', 'M8.9 12a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0'],
  };

  // The mark of a space of his own (its `icon`, one of SPACE_ICONS; none — the four tiles).
  const SPACE_ICONS = Object.freeze(['space', 'star', 'book', 'heart', 'brief', 'calendar', 'people', 'docs']);
  const spaceMark = (icon) => (icon === 'calendar' || icon === 'docs' ? MARKS.section[icon]
    : (SPACE_ICONS.includes(icon) && PAGE_MARKS[icon]) || PAGE_MARKS.space);

  global.LexSection = { createFrame, frameOf, peers, row, listTime, markRead, moreButton, openMenu, iconButton, gearButton, make, button, newOpId, keep,
    count, setUnread, setSectionUnread, unread, waitingOf, iconShares, onMarks, askLast, holdRead, readDone, readFailed, readHeld, readAnswer, answerDone, answerHeld, lexLast, unreadAtRead, readHorizon, isImportant, markImportant, chatUnread, isMuted, markMuted, isAgentMuted, markAgentMuted,
    draft, setDrafts, paintDrafts, AGAIN_MS,
    splitTitle, chatFace, saidOf, slideOf, badgePlace, rowName, CHAT_LOOK, MARKS, markSvg, sectionMark, agentFace, sectionFace, agentState, agentRow, statusDot, agentStatus, chatDot, chatStatusDot, statusRepaint: paintStatus, chatLive, hearChat, isLive, isQueued,
    // Lex writes an answer or a turn waits in the queue in any chat of the account (any window, any device); fn — called when none does any more.
    // anyQueued — a turn waits for its place: a reload of the window would take it out of the queue.
    anyLive: () => liveNow.size > 0, anyQueued: () => [...liveNow.values()].some((v) => v.queued), onLiveQuiet: (fn) => { if (typeof fn === 'function') liveQuiet.add(fn); },
    setLiveFate: (fn) => { liveFate = typeof fn === 'function' ? fn : null; }, STAGES, stageWords, liveStage,
    groupLabel, orderButton, toggle, settingRow, settingsBlock, settingsGroup, settingsFoot, settingsLead, actionButton, actionsRow, kindsList, kindsSummary,
    kindPositions: { POSITIONS: KIND_POSITIONS, positionOf: kindPositionOf, choicesOf: kindChoicesOf, planOf: kindPlanOf },
    aboutBlock, emptyState, bigWords, entries, ENTRY_ORDER, ENTRY_TITLES, todayCard, todayPlace, dayLine, shoppingLine, TODAY_FOLD, TODAY_PLACE,
    PAGE_MARKS, SPACE_ICONS, spaceMark };
})(typeof window !== 'undefined' ? window : globalThis);
