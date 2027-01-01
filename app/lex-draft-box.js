// lex-draft-box.js — the window with a message to a person: ONE drawing and ONE door for every chat of Lex that has
// one (docs/spec/21-chat-canvas.md, «Окошко с текстом для человека»; plan PLAN-CHAT-UNIFY, stage 3, part «б»). One file
// for the page lex-me.club/app (the Mac app shows that page) and for the extension: the side panel and the standalone
// chat draw the windows of the base with it. The iPhone has the same window in Swift (ios/Lex/Lex/Parts/DraftWindow.swift,
// LexDraftWindow) on the same server calls.
//
// Where a window stands: under an answer of the model that prepared a message to a person —
//   - in an order chat of Profi.ru and a chat of the folders: a box of the chat (`windows` of profi_open and
//     folder_open), and the person's own text on its way (`outbox`) — lex-profi.js draws them through `windows` below;
//   - in the ordinary chat: a mark of the kind `box:<n>` of the base (supabase/functions/_shared/brain-boxes.ts) — the
//     text word for word, whom and where it goes, when, and the state of the task — drawn by `create` below (В7.51,
//     2026-11-20; Gennady: «отправка сообщения только в двух сценариях: либо когда я заранее предупредил, либо при
//     долгом нажатии»).
// The look is one card (В7.51, Gennady 07.12.2026: «одна жёлтая карточка на всю ширину ленты»): a message to a person
// that has not gone is never a bubble. The card: the head «Сообщение · <name> · <messenger> · изменено тобой · Ждёт тебя»,
// the quote it answers, the words 15 without a bubble, small lines (when it goes, a new person, files, the price), the
// row — the main hold «Hold to send to <first name>» (LexMessage.sendHold main: 480 ms, a tap sends nothing), «Править»
// (the field in the card), «Schedule…» (the one sheet LexSendLater.pick), the quiet «Отменить» at the end — and the line
// of the state under it. Only what went is a blue bubble (LexMessage.bubble side out). Several cards of one answer go by
// `data.seq`, 12 apart. Where a press goes is the door (`door` below), chosen by the profile of the chat.
//
// The states of a card of the base (cardOfMark):
//   state of the mark      what is drawn
//   черновик               yellow (is-ask): «Ждёт тебя»; the hold, «Править», «Schedule…», quiet «Отменить»; the line:
//                          the note of the last failure, red
//   не отправлено          yellow: «Hold to send again», «Править», «Schedule…», «Отменить»; «Не ушло · <Messenger>. <note>»
//   ждёт (with a time)     grey (is-wait): «Уйдёт <when> по Москве.»; «Hold to send now» (the hold, op now), «Править»
//                          (op text: the task changes where it waits), «Перенести…» (the sheet on its time, op at), «Отменить»
//   ждёт (now), идёт,      grey: «Отправляется · <Messenger>…», no buttons
//   отправляется
//   ушло, отправлено       the blue bubble that went (Copy inside) and the quiet caption «<name> · <Messenger> · <time>»
//   отменено               a quiet grey line «Отменено — сообщение не уйдёт.»
//   заменено, any other    grey, the words muted, «Заменено новым вариантом.» (a newer card to the same person)
// The states of a box of a chat (ready, scheduled, queued, sent, failed, unknown) are lex-profi.js's (boxView).
//
// LexDraftBox gives:
//   windows(deps) → { draw(view, acts), reset() } — the drawing of any window (below, «one window»)
//   create(deps) → controller { node(mark), reset() }
//       The windows of the base of one chat view, by `uid|kind` of the mark. node(mark) → the element of one window;
//       brainMarksNode (lex-answer-row.js, `boxes`) puts the nodes of an answer in its container.
//       deps = {
//         send(mark)         the hold of the button           → Promise of the answer of brain-action, or throws
//         text(mark, text)   Save in Edit                     → the same
//         cancel(mark)       «Отменить» of a draft or of a task that waits → the same
//         at(mark, when)     «Schedule…» (op at, when a Date) → the same; without it the card has no «Schedule…»
//         now(mark)          «Hold to send now» of a task that waits for its time (op now) → the same
//         apply(marks)       the whole list of marks the server gave: the caller replaces what the chat holds and
//                            draws it again (here, once — nobody else applies the answer of these calls)
//         pickQuote(mark)    the sheet of «Reply to…» and «Edit quote» (В7.172, 30.12.2026) with the messages of the person the card
//                            is for, whatever chat is open → Promise of { uid, piece, at } | null — «No quote» | undefined — closed
//         quote(mark, q)     what was picked there, to the server (op quote) → the same as send. Without these two the card has no
//                            such button; the quote it has (data.quote) is drawn all the same
//         openQuote(mark)    a press on the quote: the chat of that person at the message
//         io                 the loader of stored files: the small photo of a quote
//         copy(text)         Copy of the bubble that went → Promise<bool> (default: LexAnswerRow.copyText)
//         layer              a class the sheets get in the <body> (the windows of the extension: ytvocab-sl-portal)
//       }
//       The answer of brain-action: { ok, state, text, busy, marks }. A call resolves with it, whatever `ok` says, or
//       throws Error(reason) when the server was not reached (an HTTP error, no network): the adapters of the four
//       places give that one shape.
//   door(o) → the one way a window sends (below, «the door»); again(call) — a call tried again while it gets no answer
//   isBox(mark), boxesOf(list) → the windows of an answer, by data.seq
//   aliveIn(marks) → is a window on its way (отправляется, ждёт, идёт) or an old mark «send» (ждёт, идёт);
//       marks — an array, or a Map of uid → array
//   sameMarks(a, b) → the two lists say the same: a reading that brought nothing new must not draw the answer again
//       (a button under a held finger would be replaced)
//   look({ open, alive, ask }) → { now(read), stop() } — the readings of a chat with windows, one at a time, and the
//       repeat of a reading that failed (below, «the look at the queue»). No timer asks anything while a window is on
//       its way: every change of its task comes by the signal «marks» (Gennady, 21.11.2026).
//
// The hooks of the check pages and the live checks: the root of a window has data-kind (box:<n>) or data-window (the
// box of a chat) and data-state; the buttons have data-role: hold (the button that sends), edit, schedule, cancel, delete,
// edit-save, edit-cancel; the line under the row is .lex-draft-box-note (role=status).
(function (global) {
  'use strict';

  // The states of a window as the database says them (brain-boxes.ts): the words are the data's, not the screen's.
  const DRAFT = 'черновик';
  const SENDING = 'отправляется';
  const WAITS = 'ждёт';
  const RUNNING = 'идёт';
  const SENT = ['ушло', 'отправлено'];
  const CANCELLED = 'отменено';
  const NOT_SENT = 'не отправлено';
  const KNOWN = new Set([DRAFT, SENDING, WAITS, RUNNING, CANCELLED, NOT_SENT, ...SENT]);
  const BOX_KIND = /^(box|ask):\d+$/;   // ask — the window of a button (viewOfConsent): a build of before draws none of it
  const isAsk = (m) => !!m && /^ask:\d+$/.test(String(m.kind || ''));
  const ALIVE_BOX = new Set([SENDING, WAITS, RUNNING]);
  // The calls of a window that send to a person (send, and «Hold to send now» of one that waits for its time): the hold's
  // only (holdOf → sendHold), never a tap of the card's row.
  const SENDS = new Set(['send', 'now']);
  const ALIVE_OLD = new Set([WAITS, RUNNING]);
  // How many pieces of a text in pieces the messenger took already — the field of a mark's data and of a box of a chat
  // (KONTRAKT-kuski.md, 14.12.2026: `pieces_sent` of the sends of the base, brain.folder_sends and brain.actions_view).
  // A place whose server does not say it (the order chat of Profi.ru) counts nothing and says no «2 of 3».
  const SENT_PIECES = 'pieces_sent';

  // The words of a draft with their links (lex-links.js), to the letter: they go out as they are written.
  function linked(tag, cls, text) {
    const n = make(tag, cls);
    if (global.LexLinks) global.LexLinks.into(n, text || '', null, { captions: false }); else n.textContent = text || '';
    return n;
  }
  function make(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // The small marks of the card (В7.51): a message in the head, a tick or a cross by what became of it.
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function mark(d, cls) {
    const s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', '16');
    s.setAttribute('height', '16');
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '2');
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', cls);
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    s.appendChild(p);
    return s;
  }
  const cardMark = () => mark('M4 5h16v11H9l-5 4z', 'lex-draft-card-mark');
  const resultMark = (ok) => mark(ok ? 'M5 12.5l4.5 4.5L19 7' : 'M6 6l12 12M18 6L6 18', 'lex-draft-card-result-mark');

  // The head of the card (paintCard; also the message the agent of Profi.ru sends by itself while he is busy,
  // lex-profi.js busyNode). A message to a person (Gennady 14.12.2026, «вариант B»: «только будет кому и куда. И желательно на
  // одной строчке»): one line, whom and where — «Константин Гагарин · WhatsApp», the name 15/600 --fg, « · канал» --fg-muted,
  // an ellipsis when it does not fit; no mark, no «Сообщение», no «Ждёт тебя» (the yellow frame says it waits for him), no
  // «изменено тобой», and no «3 сообщения» (the hold says how many go). At its right end — the copying of the words of the
  // card (В7.22, Gennady 31.12.2026: «чтобы здесь можно было просто копировать текст… сверху справа»): c.copy() → Promise<bool>;
  // none — no mark. Any other card (the button «Разрешение»): the mark, what it is, whom, and «Ждёт тебя» at the right while
  // it waits for him.
  function headOf(c) {
    const head = make('div', 'lex-draft-card-head');
    if (!c.kind || c.kind === 'Сообщение') {
      head.classList.add('is-one');
      const one = make('span', 'lex-draft-card-one');
      if (c.who) one.append(make('b', 'lex-draft-card-who', c.who));
      if (c.messenger) one.append(make('span', 'lex-draft-card-where', c.messenger));
      one.title = [c.who, c.messenger].filter(Boolean).join(' · ');
      head.append(one);
      if (typeof c.copy === 'function') head.append(global.LexMessage.copyCorner(c.copy));
      return head;
    }
    head.append(cardMark(), make('span', 'lex-draft-card-kind', c.kind || 'Сообщение'));
    if (c.who) head.append(make('b', 'lex-draft-card-who', c.who));
    if (c.messenger) head.append(make('span', 'lex-draft-card-where', c.messenger));
    if (c.edited) head.append(make('span', 'lex-draft-card-edited', 'изменено тобой'));
    if (c.ask) head.append(make('span', 'lex-draft-card-wait', 'Ждёт тебя'));
    return head;
  }

  // «Reply to…» and «Edit quote» of a card whose quote may be changed (В7.172) — `quoteTap` of its view, a second button of its
  // row after «Schedule…» (Gennady 31.12.2026: «убрать вниз куда-нибудь, как обычную кнопку»; its place in the head is the
  // copying's), one for the cards of every chat: has — it answers something now; pick() — the sheet → what was picked,
  // undefined — closed.
  const quoteTap = (has, pick) => ({
    label: has ? 'Edit quote' : 'Reply to…', role: 'quote',
    run: async (press, acts) => {
      const q = await pick();
      if (q !== undefined) press('Saving…', () => acts.quote(q));
    },
  });

  // ── the marks ───────────────────────────────────────────────────────────────
  const isBox = (m) => !!m && BOX_KIND.test(String(m.kind || ''));
  const seqOf = (m) => {
    const n = Number(m && m.data && m.data.seq);
    return Number.isFinite(n) ? n : 0;
  };
  const numOf = (m) => Number(String(m.kind).slice(4)) || 0;
  // The server sorts by kind as text (box:10 before box:9): the order of the windows is data.seq.
  function boxesOf(list) {
    return (Array.isArray(list) ? list : []).filter(isBox).sort((a, b) => (seqOf(a) - seqOf(b)) || (numOf(a) - numOf(b)));
  }
  function flat(marks) {
    if (!marks) return [];
    if (marks instanceof Map) return [...marks.values()].flat();
    return Array.isArray(marks) ? marks : [];
  }
  function aliveMark(m) {
    if (!m) return false;
    const s = String(m.state || '');
    if (isBox(m)) return ALIVE_BOX.has(s);
    return m.kind === 'send' && ALIVE_OLD.has(s);
  }
  const aliveIn = (marks) => flat(marks).some(aliveMark);
  function sameMarks(a, b) {
    const x = flat(a);
    const y = flat(b);
    if (x.length !== y.length) return false;
    const sig = (list) => list.map((m) => JSON.stringify([m.uid, m.kind, m.state || null, m.note || '', m.data || null])).sort();
    const p = sig(x);
    const q = sig(y);
    return p.every((s, i) => s === q[i]);
  }

  // ── the words ───────────────────────────────────────────────────────────────
  const firstWord = (name) => String(name || '').trim().split(/\s+/)[0] || '';
  function messengerOf(ch) {
    const c = global.LexMessage && global.LexMessage.CHANNELS && global.LexMessage.CHANNELS[ch];
    return c ? c.name : '';
  }
  const sendingWords = (messenger) => (messenger ? `Sending to ${messenger}…` : 'Sending…');

  // ── the words of a card in pieces (В7.51, Gennady 14.12.2026) ──────────────
  // The main button says how many messages go: «Hold to send 3 messages to Елена», «Hold to send 2 messages again»,
  // «Hold to send 3 messages now»; one piece — the words as they were. The label read from the screen says it too.
  function manyHold(h, n) {
    if (!h || n < 2) return h;
    const M = global.LexMessage;
    const words = String(h.words || '').replace(/^Hold to send(?=$| )/, `Hold to send ${n} messages`);
    const label = String(h.label || '').replace(/^Send(?=$| )/, `Send ${n} messages`)
      .replace(/^Отправить(?= )/, `Отправить ${M && M.piecesWord ? M.piecesWord(n) : n}`);
    return Object.assign({}, h, { words, label });
  }
  // The line while the pieces go one after another (board 1а): «Sending 2 of 3 to Profi.ru…», «Отправляется 2 из 3 · Telegram…».
  function piecesGoing(text, k, n) {
    const t = String(text || '');
    if (n < 2) return t;
    if (/^Sending(?=$| |…)/.test(t)) return t.replace(/^Sending/, `Sending ${k} of ${n}`);
    if (/^Отправляется(?=$| |…)/.test(t)) return t.replace(/^Отправляется/, `Отправляется ${k} из ${n}`);
    return t;
  }
  // The line of a card in pieces that waits for its time (board 1в): «All 3 go one after another.», «Все 3 уйдут подряд.»
  const piecesAtOnce = (n, ru) => (n < 2 ? '' : ru ? `Все ${n} уйдут подряд.` : `All ${n} go one after another.`);
  const piecesIn = (text) => {
    const M = global.LexMessage;
    return M && M.piecesOf ? Math.max(1, M.piecesOf(text).length) : 1;
  };
  // How many pieces of a card the base has sent (the contract KONTRAKT-kuski.md): the field of a mark and of a box.
  const piecesSent = (o) => {
    if (!o || o[SENT_PIECES] == null) return null;
    const n = Number(o[SENT_PIECES]);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };

  // The line under the row, from the mark alone: { text, error } or null.
  function lineOf(m) {
    const d = m.data || {};
    const s = String(m.state || DRAFT);
    const note = String(m.note || '').trim();
    const messenger = messengerOf(d.channel);
    if (s === DRAFT) return note ? { text: note, error: true } : null;
    if (s === SENDING || s === RUNNING) return { text: sendingWords(messenger) };
    if (s === WAITS) return { text: d.when && !d.now ? `Scheduled for ${d.when} (Moscow).` : sendingWords(messenger) };
    if (SENT.includes(s)) {
      const who = String(d.name || '').trim();
      return { text: `Sent${who ? ` to ${who}` : ''}${messenger ? ` in ${messenger}` : ''}.` };
    }
    if (s === CANCELLED) return { text: 'Cancelled — it will not be sent.' };
    if (s === NOT_SENT) return { text: `Not sent${messenger ? ` to ${messenger}` : ''}. ${note}`.trim() };
    return { text: `State: ${s}` };
  }

  // Over the row of a draft: when it goes, a person the database does not know yet, the files that go with it.
  function infoOf(m) {
    const d = m.data || {};
    const out = [];
    if (d.when && !d.now) out.push(`Goes at ${d.when}, Moscow time.`);
    const who = String(d.name || '').trim();
    if (d.fresh && who) out.push(`New person: “${who}” will be added when it goes.`);
    const files = (Array.isArray(d.files) ? d.files : []).map((f) => String((f && f.name) || '')).filter(Boolean);
    if (files.length) out.push(`Files: ${files.join(', ')}`);
    return out;
  }

  // ── one window, whatever it holds ───────────────────────────────────────────
  // windows(deps) → { draw(view, acts), reset() } — the one drawing of a window with a message to a person, for every
  // chat that has one: a box of an order chat of Profi.ru and of a chat of the folders (lex-profi.js boxNode, the
  // person's own text on its way — outboxNode), a window of the base under an answer of the ordinary chat (create
  // below). One controller per chat view: it keeps what must survive a drawing of the chat again — the words typed in
  // Edit, the line of the last refusal, a press on its way — by view.key.
  //   deps = {
  //     apply(marks)   the marks an answer brought (a window of the base): the caller replaces what the chat holds
  //     refresh()      an answer without marks (a box of a chat): the caller reads the chat again → Promise
  //     follows        true — the caller's chat is read again by the signal of its section after a press the server
  //                    took (lex-profi.js): no reading of its own then
  //     putBack(text, opts)  the person's own text came back from its way (Cancel of one that waited): into the field;
  //                    opts.taken — the server took it off its way already: never lost, before the field's own words
  //     copy(text)     Copy of the bubble → Promise<bool> (default: LexAnswerRow.copyText)
  //     layer          a class the menu of «⋯» gets in the <body> (the windows of the extension: ytvocab-sl-portal)
  //   }
  //   view = {
  //     key       what survives a drawing again; root — the classes of the root (default lex-draft-box); data — its
  //               dataset (kind, state, window: the hooks of the checks); label — what a screen reader names it
  //     words, quote() → node | null, files — the bubble: the words (the names of the files when no words go), the
  //               message it answers; body — a node of the caller's own in place of the draft bubble (the person's
  //               own text on its way), none — no bubble at all (a box that went: only its line)
  //     writing   no window yet, one is to come (the answer is being written, or it ended and the server has not made
  //               the window yet): the bubble with Copy as it will stand, the row of `hold` (with `wait`) off; the
  //               window that comes is drawn onto this drawing — the same node, the same button turned on
  //     from      the key of the waiting drawing this window takes over (a box of a chat: its place under the answer)
  //     lineRoom  a box of the model with its row: its line of the state stands at the end of the row, no empty line
  //               under it (08.12.2026)
  //     faded     the bubble paler (cancelled)
  //     info      small lines over the row (when it goes, a new person, the files); price — «Price: …» under the bubble
  //     hold      the row that sends: { channel, words, label, fit, busy (the words while the press is on its way),
  //               items(press) → the items of «⋯» beyond Edit, wait — drawn off (no window yet), more — «⋯» stands
  //               (off) though nothing is in it yet } | null — no row
  //     editable  «Edit» in «⋯» (and the words of the bubble become a field, Save, Cancel); editLabel — its name
  //     taps      buttons a tap presses, nothing goes to a person by them: [{ label, role, act, busy, before }] —
  //               act names a call of acts; before — left of the hold
  //     line      { text, error } the line of the state; noteFirst — the line over the row (the person's own text)
  //   }
  //   acts = { send(), text(words), cancel(), …, any call a tap or an item names } → Promise of the answer of the door;
  //          an answer may carry `after` — the words that stand under the row, off, until the chat draws the new state;
  //          `words` — the words of the window as the server keeps them now; `note` — a line of the answer
  //     (below): { ok, text, busy, marks, putBack }; throws Error(why) when the server was not reached.
  // The nodes of a parent in this order, and only these: a node that stands in its place is never taken out (a node taken
  // out and put back loses the caret of a field in it, what is being typed or dictated into it, the press of a finger on
  // it): the others are put around it, the ones that went are taken out. The order of what stands is kept, so a node
  // moves only when the nodes before it are another order (08.12.2026: the field of Edit through a drawing of its answer).
  // A node that does have to move (it stood elsewhere) moves by moveBefore where the engine has it (Chrome 133+, the Mac
  // app): an atomic move keeps its focus; elsewhere insertBefore, as before.
  // The node that holds the caret (a field being typed in, 08.12.2026: Rename of a chat, an item of the shopping list) is
  // the one that never moves while it stands: the nodes that come after it in the new order and stood before it go after
  // it, not it before them — WebKit has no moveBefore, and there a field moved loses its caret and its words.
  function place(parent, nodes) {
    const keep = new Set(nodes);
    for (const n of [...parent.childNodes]) if (!keep.has(n)) n.remove();
    const ae = parent.ownerDocument && parent.ownerDocument.activeElement;
    const hold = ae && ae !== parent.ownerDocument.body
      ? nodes.find((n) => n.parentNode === parent && n.contains && n.contains(ae)) || null : null;
    let at = parent.firstChild;
    for (const n of nodes) {
      // the node held stays; the ones still standing before it come after it in the new order: each is put after it below
      if (n === hold) { at = n.nextSibling; continue; }
      if (at === n) { at = n.nextSibling; continue; }
      let moved = false;
      if (typeof parent.moveBefore === 'function' && n.isConnected && parent.isConnected) {
        try { parent.moveBefore(n, at); moved = true; } catch (_) { /* not movable atomically: inserted below */ }
      }
      if (!moved) parent.insertBefore(n, at);
    }
    return parent;
  }

  function windows(deps) {
    const d0 = deps || {};
    // What the person typed or was told, by window:
    //   edit — { text, field, fresh } while Edit is open
    //   line — { text, error, sig } what the last press left (a refusal, a failure); it belongs to the state the window
    //          is first drawn in after the answer of the press (an answer may bring the window's new state with it: «Not
    //          saved. It has already gone.» stands under the window that went) — another state later is another story
    //   busy — the words said while a press is on its way, or null
    //   after — { text, sig } a press the server took whose new state the chat has not drawn yet (the answer's `after`:
    //          «Sending to Telegram…»): the row stays off with these words until a drawing brings another state
    const ui = new Map();
    const drawn = new Map();
    const uiOf = (k) => {
      if (!ui.has(k)) ui.set(k, { edit: null, line: null, busy: null, after: null, saved: null, live: {} });
      return ui.get(k);
    };
    const sigOf = (view) => JSON.stringify([(view.data && view.data.state) || '', view.line ? view.line.text : '']);

    // The window drawn again where it stands, from the view it was drawn with last.
    function repaint(k) {
      const d = drawn.get(k);
      if (!d || !d.node.isConnected) return;
      const put = () => {
        const n = build(d.view, d.acts);
        if (n !== d.node) d.node.replaceWith(n);
        // Edit open in it (a refused Save): its field at its full height at once
        const u = ui.get(k);
        if (u && u.edit && u.edit.ed) u.edit.ed.grow();
      };
      const M = global.LexMessage;
      const at = d.node.parentElement;
      if (M && M.holdNode && at) M.holdNode(at, put, 'card', { follows: true }); else put();
    }

    // One press on a window: the call, what to say about it, what the answer brought applied once.
    async function act(view, saving, call) {
      const k = view.key;
      const u = uiOf(k);
      // A pressed window has said «Sending…» and turned its buttons off in place: it is never kept as it was drawn.
      const pressed = drawn.get(k);
      if (pressed) pressed.sig = null;
      let r = null;
      let why = '';
      try { r = await call(); } catch (e) { why = (e && e.message) ? String(e.message) : 'No connection.'; }
      const before = drawn.get(k);
      // The line takes the state of the first drawing after the answer (`build`): sig null until then.
      const keyed = { sig: null };
      u.after = null;
      // Save closed the field at once with the typed words on the card (`save` of paintEdit): a refusal opens it again on them.
      const typed = saving ? u.saved : null;
      u.saved = null;
      if (!r || typeof r !== 'object') {
        u.line = Object.assign({ text: `${saving ? 'Not saved' : 'Not done'}. ${why}`.trim(), error: true }, keyed);
        if (typed != null) u.edit = { text: typed, field: null, fresh: true };
      } else if (r.ok === false && !r.busy) {
        const reason = String(r.text || '').trim();
        u.line = Object.assign({ text: saving ? `Not saved. ${reason}`.trim() : (reason || 'Not done.'), error: true }, keyed);
        if (typed != null) u.edit = { text: typed, field: null, fresh: true };
      } else {
        // Done, or another press is being handled (busy): what the answer says is the window.
        // The answer may say the words the server keeps now (Save: its text; it has already gone: the text as it went)
        // and a line of its own («Not saved: the text has already gone.»): the window shows them until the chat
        // draws it anew.
        u.line = r.note ? Object.assign({ text: String(r.note), error: false }, keyed) : null;
        if (typeof r.words === 'string' || (typed != null && r.saved !== false)) {
          const d = drawn.get(k);
          if (d) d.view = Object.assign({}, d.view, { words: typeof r.words === 'string' ? r.words : typed });
        }
        // r.view — what the window shows of the change until the chat draws it anew (another quote, and the messenger it leads to)
        if (r.view && !r.busy) {
          const d = drawn.get(k);
          if (d) { d.view = Object.assign({}, d.view, r.view); d.sig = null; }
        }
        if (r.after && !r.busy) u.after = { text: String(r.after), sig: sigOf((before && before.view) || view) };
        if (saving && r.ok !== false) u.edit = null;
        // r.taken — the server took the text off its way (Cancel or Delete of the person's own text): the field takes it
        // even with words of its own in it, before them, so that nothing is lost.
        // (a text in pieces comes back as its words, paragraphs between the pieces: the sign of a cut never reaches the field)
        if (r.putBack && typeof d0.putBack === 'function') {
          const back = global.LexMessage && global.LexMessage.plainPieces ? global.LexMessage.plainPieces(String(r.putBack)) : String(r.putBack);
          try { d0.putBack(back, r.taken ? { taken: true } : undefined); } catch (_) { /* the field is not there */ }
        }
      }
      // The field of Edit is still open (the call failed, the server refused): the caret goes back into it, where the
      // words are to be mended — the button that was pressed is drawn anew and the focus would be lost.
      if (u.edit) u.edit.fresh = true;
      const marks = r && Array.isArray(r.marks) ? r.marks : null;
      if (marks && typeof d0.apply === 'function') {
        // The answer brings the window as it is now: drawn from it, with no «Sending…».
        u.busy = null;
        try { d0.apply(marks); } catch (_) { /* the caller could not draw: the window is drawn again below */ }
      } else if (r && typeof d0.refresh === 'function') {
        // (a card of the model only: the person's own text sends by profi_send_text, whose signal is this window's own echo
        // and is not heard — wc-history.js ECHO — so it reads itself)
        if (d0.follows && !saving && view.card && !(view.data && view.data.direct) && r.ok !== false && typeof r.state === 'string') {
          // The server took the press and named its new state, and the chat hears the signal of its section (profi,
          // folders) for that same write: one reading, by the signal — the words of the press stay on the card until
          // that drawing (the budgets card-send, card-schedule: one press, no second reading of the chat).
          if (!u.after && u.busy) u.after = { text: String(u.busy), sig: sigOf((before && before.view) || view) };
        } else if (d0.follows && r.saved === true && (saving ? typeof r.words === 'string' : !!r.view)) {
          // Edit → Save the server kept (profi_box_text, folder_send_text): the card shows its words already, and a change
          // touches the chat's section (profi, folders), whose signal draws it — not this window's echo (wc-history.js
          // ECHO); the same words touch nothing and change nothing. One reading (the budget card-edit-scheduled).
        } else {
          // A box of a chat: the chat is read again while the words of the press still stand under the row.
          try { await d0.refresh(); } catch (_) { /* the next reading of the chat brings it */ }
        }
      }
      u.busy = null;
      // The caller draws the chat again when the answer changed it; when it did not (a refusal, the same list) the
      // window is still the old node — and a node drawn while the press was on its way still says so: drawn again
      // here with what the press left in `ui`.
      const now = drawn.get(k);
      if (!before || now === before || (now && now.busy)) repaint(k);
      // Nothing more is asked after a press: what a task of the base does next comes by the signal «marks», what a box
      // of a chat does — by the signal of its section (profi, folders).
    }

    // What a window is drawn from, as words (03.12.2026, «без скачков»): the view (a node in it — by its markup, a
    // function that gives a node — by the node it gives), the names of its calls. A window that says the same is not
    // drawn again: a reading of the chat that changed another window leaves this one as it stands. Nothing is kept while
    // the person works in it (Edit open, a press on its way, a line of a press under it) and for the words still written.
    function drawSig(view, acts, u) {
      if (u.edit || u.busy || u.line || u.after || view.writing) return null;
      const out = {};
      for (const [name, v] of Object.entries(view)) {
        const x = typeof v === 'function' ? v() : v;
        out[name] = x && x.nodeType ? (x.outerHTML != null ? x.outerHTML : x.textContent) : x;
      }
      return JSON.stringify([out, Object.keys(acts || {}).sort()]);
    }

    function build(view, acts) {
      const M = global.LexMessage;
      const k = view.key;
      // The window the server made of a draft that stood waiting under the answer (view.from — the place of that draft):
      // it takes the waiting drawing over, its node and what the person did in it (03.12.2026, «черновик без шума»).
      if (view.from && view.from !== k && !drawn.has(k) && drawn.has(view.from)) {
        drawn.set(k, drawn.get(view.from));
        drawn.delete(view.from);
        if (ui.has(view.from) && !ui.has(k)) ui.set(k, ui.get(view.from));
        ui.delete(view.from);
      }
      const u = uiOf(k);
      const sig = drawSig(view, acts, u);
      const was = drawn.get(k);
      if (sig && was && was.sig === sig) {
        // The same window: it stands, its calls go to what the chat gives now (the server's window may carry more).
        was.view = view;
        was.acts = acts;
        return was.node;
      }
      // A draft that waited for its window (view.writing: the answer is being written, or it ended and the server has not
      // made the window yet) is drawn again ONTO itself: the same node, the same bubble, the same row — the row that stood
      // off and pale becomes the one that sends, nothing is made anew and nothing moves (03.12.2026, «черновик без шума»).
      const prev = was && was.pending && was.node.isConnected && !u.edit && !view.body ? was : null;
      // A window with Edit open is drawn again ONTO its node with the SAME field in it (08.12.2026: Save stayed off — the
      // first card of an answer went and Polina wrote meanwhile, their signals drew the answer anew, and each drawing made
      // a new field in a new node: the one with the caret was taken out of the page, the letters typed till the new one
      // took the caret were lost, words being dictated or composed broke off). Only what is around the field is new.
      const editing = !prev && u.edit && u.edit.ed && was && u.edit.root === was.node && !!view.editable ? was : null;
      // A window the server moved on by itself (no press of the person: its last drawing was a still one) keeps the
      // height it stood with — a button row that goes leaves its place, nothing under the window moves.
      const floor = !prev && was && was.sig && was.node.isConnected ? was.node.getBoundingClientRect().height : 0;
      // The calls of the window go through its entry: a window kept by a later drawing calls that drawing's acts.
      const entry = { view, acts, node: null, busy: !!u.busy, sig, pending: !!view.writing };
      // What the buttons of the window do is asked of `live` at the press, not kept in them: a button laid over by a later
      // drawing (prev) does what that drawing says.
      const live = u.live || (u.live = {});
      const a = {};
      for (const name of Object.keys(acts || {})) a[name] = (...x) => entry.acts[name](...x);
      // While Save is on its way the card shows the words it took (`u.saved`), not the server's earlier ones.
      let words = u.saved != null && !u.edit ? u.saved : typeof view.words === 'string' ? view.words : '';
      const files = Array.isArray(view.files) ? view.files : [];
      // A card some of whose pieces went has no Edit (the base, KONTRAKT-kuski.md: a text changed after a failure in the
      // middle is a new text, and the pieces that went would go again): only «Hold to send N messages again».
      const someGone = (Number(view.sent) || 0) > 0 && global.LexMessage && global.LexMessage.piecesOf
        && global.LexMessage.piecesOf(words).length > 1;
      const editable = !!view.editable && typeof a.text === 'function' && !someGone;
      // A window that cannot change any more has no Edit open; a line made under another state is not this window's.
      if (!editable) u.edit = null;
      if (u.line && u.line.sig === null) u.line.sig = sigOf(view);
      else if (u.line && u.line.sig !== sigOf(view)) u.line = null;
      if (u.after && u.after.sig !== sigOf(view)) u.after = null;

      const root = prev ? prev.node : editing ? editing.node : make('div', view.root || 'lex-draft-box');
      if (prev || editing) {
        root.className = view.root || 'lex-draft-box';
        for (const name of Object.keys(root.dataset)) delete root.dataset[name];
        root.removeAttribute('role');
        root.removeAttribute('aria-label');
      }
      if (view.faded) root.classList.add('is-cancelled');
      if (view.writing) root.classList.add('is-writing');
      if (view.lineRoom) root.classList.add('has-line');
      for (const [name, value] of Object.entries(view.data || {})) if (value != null) root.dataset[name] = String(value);
      if (view.label) {
        root.setAttribute('role', 'group');
        root.setAttribute('aria-label', view.label);
      }
      entry.node = root;
      if (floor) root.style.minHeight = `${Math.ceil(floor)}px`;
      drawn.set(k, entry);
      // The window stands inside the turn of the answer, and the turn has a menu of its own (Copy, Select: a right
      // button, the menu key or a held finger on the whole turn — lex-message.js attachMenu). The words of the
      // window are not the answer's: a finger held on it sends (the hold of the common part) and opens no second
      // menu, a right button or the menu key asks for the «⋯» of the window or the browser's own, not the answer's.
      // What the window does not fill (its empty side) stays the turn's.
      const own = (e) => e.target !== root;
      if (!prev && !editing) {
        root.addEventListener('pointerdown', (e) => {
          if (own(e) && (e.pointerType === 'touch' || e.pointerType === 'pen')) e.stopPropagation();
        });
        root.addEventListener('contextmenu', (e) => { if (own(e)) e.stopPropagation(); });
        root.addEventListener('keydown', (e) => {
          if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) e.stopPropagation();
        });
      }

      // line.lead — the first words of a failure in --danger 600, the reason after them --fg-muted («Not sent to
      // Profi.ru.» and why, board 1б): the line of a card that did not go.
      const putNote = (note, line) => {
        const lead = line && line.lead && String(line.text || '').startsWith(line.lead) ? line.lead : '';
        if (lead) note.replaceChildren(make('b', 'lex-draft-box-lead', lead), String(line.text).slice(lead.length));
        else note.textContent = line ? line.text : '';
        note.classList.toggle('is-error', !!(line && line.error));
        note.classList.toggle('has-lead', !!lead);
      };
      const newNote = () => {
        const note = make('div', 'lex-draft-box-note');
        note.setAttribute('role', 'status');
        return note;
      };
      const copyFn = typeof d0.copy === 'function' ? d0.copy
        : (global.LexAnswerRow && global.LexAnswerRow.copyText ? global.LexAnswerRow.copyText : null);
      const quoteNode = () => (typeof view.quote === 'function' ? view.quote() : null);
      const priceNode = () => (view.price ? make('div', 'lex-draft-box-info', `Price: ${view.price}`) : null);
      // A press: the words it says while it is on its way, every button of the window off, the call.
      const press = (busy, saving, call) => {
        if (u.busy) return;
        u.busy = busy;
        u.line = null;
        for (const b of root.querySelectorAll('button')) b.disabled = true;
        const note = root.querySelector('.lex-draft-box-note');
        if (note) putNote(note, { text: busy });
        act(view, saving, call);
      };

      // Edit opens on the window as it stands now (an item of a menu opened before the window was drawn again).
      // on — the window the press was on. The chat may have drawn the window anew and not put that drawing on the screen (its
      // answer drawn for a turn that was not taken): the one the person sees is the earlier drawing, and Edit opened a field in
      // the unseen one — for him the button did nothing (28.12.2026). The drawing of now takes the place of the one pressed.
      const startEdit = (on) => {
        u.edit = { text: gone && M.joinPieces ? M.joinPieces(left) : words, field: null, fresh: true };
        u.line = null;
        if (!root.isConnected && on && on !== root && on.isConnected) on.replaceWith(root);
        if (!root.isConnected) { repaint(k); return; }
        // The field takes the place of the words in one go, at its full height (29.12.2026): one line high for a frame, a long
        // card threw the feed by most of the screen — the row pressed and the words stand where they stood.
        M.holdNode(root, () => { paintEdit(); if (u.edit && u.edit.ed) u.edit.ed.grow(); }, 'edit', { follows: true });
      };
      live.edit = editable ? startEdit : null;
      // The one hold of a window — the only press that sends (LexMessage.sendHold → acts.send), for the row of the
      // window and for «Да» of the card alike.
      // A draft that waits for its window (h.wait) has the row already — the same words, the same «⋯» — off: a hold sends
      // nothing until the window comes and the same button turns on.
      const holdOf = (h, items) => {
        live.items = items || null;
        const { send, more } = M.sendHold({
          channel: h.channel,
          words: h.words,
          label: h.label,
          fit: !!h.fit,
          main: !!h.main,
          items: items ? () => (live.items ? live.items() : []) : null,
          // the hold sends by the drawing that stands now: a button laid over by a later drawing sends by that one
          onSend: () => { if (live.send) live.send(); },
        });
        // h.act — the call the hold makes (default send; «Hold to send now» of a card that waits for its time: now).
        const act = h.act || 'send';
        live.send = h.wait || typeof a[act] !== 'function' ? null : () => press(h.busy || 'Sending…', false, () => a[act]());
        send.dataset.role = 'hold';
        if (more) more.dataset.role = 'more';
        if (h.wait) { send.disabled = true; if (more) more.disabled = true; }
        return { send, more };
      };

      function paintView() {
        const note = newNote();
        // A press on its way, or one the server took whose new state is not drawn yet: the row is off, its words stand.
        const held = u.busy || (u.after ? u.after.text : null);
        const kids = [];
        // The person's own text on its way (view.body: his bubble with the clock of the queue); a message to a person that
        // has not gone is never a bubble here — it is the card (paintCard, 07.12.2026).
        if (view.body) kids.push(view.body);
        const price = priceNode();
        if (price) kids.push(price);
        for (const text of view.info || []) kids.push(make('div', 'lex-draft-box-info', text));

        const foot = make('div', 'lex-draft-box-foot');
        const tap = (t) => {
          const b = M.button({ label: t.label });
          if (t.role) b.dataset.role = t.role;
          b.disabled = !!held;
          b.addEventListener('click', () => press(t.busy || 'Working…', false, () => a[t.act]()));
          return b;
        };
        const taps = Array.isArray(view.taps) ? view.taps.filter((t) => typeof a[t.act] === 'function') : [];
        for (const t of taps) if (t.before) foot.append(tap(t));
        if (view.hold && (typeof a[view.hold.act || 'send'] === 'function' || view.hold.wait)) {
          const h = view.hold;
          const items = () => {
            const list = typeof h.items === 'function' ? (h.items((busy, call) => press(busy, false, call)) || []) : [];
            return editable ? list.concat([{ label: 'Edit', icon: 'pencil', run: () => startEdit() }]) : list;
          };
          const hasItems = editable || typeof h.items === 'function' || !!h.more;
          const { send, more } = holdOf(h, hasItems ? items : null);
          if (held) { send.disabled = true; if (more) more.disabled = true; }
          // The menu of «⋯» opens in the <body> of the page: a window of the extension asks for its layer there,
          // right after the common part opened it (the part's own listener runs first).
          if (d0.layer) {
            const layered = () => {
              for (const el of document.querySelectorAll('body > .lex-sl-menu, body > .lex-sl-catcher')) el.classList.add(d0.layer);
            };
            if (more) more.addEventListener('click', layered);
            send.addEventListener('contextmenu', layered);
          }
          foot.append(send);
          for (const t of taps) if (!t.before && !t.last) foot.append(tap(t));
          if (more) foot.append(more);
        } else {
          for (const t of taps) if (!t.before && !t.last) foot.append(tap(t));
        }
        for (const t of taps) if (!t.before && t.last) foot.append(tap(t));
        // The line: what a press says now, else what it left, else what the state says.
        putNote(note, held ? { text: held } : (u.line || view.line || null));
        if (view.noteFirst) kids.push(note);
        if (foot.childElementCount) kids.push(foot);
        if (!view.noteFirst) kids.push(note);
        root.classList.remove('is-editing');
        if (prev) layOnto(root, kids); else root.replaceChildren(...kids);
      }

      // The card (view.card; В7.20, В7.23, В7.51 — Gennady 07.12.2026: a message to a person that has not gone is one
      // card on the whole width of the lane everywhere in Lex, a blue bubble is only what went). Its looks, by card.look:
      //   ask       waits for him (a draft, one that did not go): the frame «посмотри сюда» (--attention 45 %), the head
      //             «Сообщение · <who> · <messenger> · Ждёт тебя», the words, the row: the hold (the main button, its
      //             fill), Edit, Schedule…, and the quiet Cancel at the end of the row
      //   wait      waits for its time or is on its way: the grey frame --line, as the cards of tasks; «Hold to send now»
      //             and Cancel, or no row
      //   replaced  a newer variant to the same person took its place: grey, its words muted, no row
      //   sent      what went (a chat whose lane has no message of its own for it — the main chat, the chats of agents):
      //             the blue bubble of what went, a quiet line under it: whom, the messenger, the time
      //   quiet     one quiet grey line (cancelled; what went where the lane has the real message)
      // card = { look, kind (default «Сообщение»), who, messenger, edited (the words are his own now: «изменено тобой»),
      //          editWord (the word of Edit), caption (sent), quiet (the line of quiet), ask, result (the window of a button) }
      // A tap on the hold sends nothing; hold.tip — the line it says then.
      const cardLook = () => {
        const c = view.card || {};
        return c.look || (c.ask ? 'ask' : 'wait');
      };
      // The head of a message is whom and where (14.12.2026: how many pieces go, the hold says) and the copying of its words
      // (31.12.2026), not in Edit. What is copied is asked of `live` at the press: a later drawing lays itself over the mark, and
      // the words may have changed since (Edit → Save, an answer still being written).
      const cardHead = (still) => headOf(Object.assign({}, view.card || {}, { ask: cardLook() === 'ask',
        copy: still && copyFn && left.some((p) => p.trim()) ? async () => copyFn(live.copied()) : null }));
      // The pieces of the words (В7.51, 14.12.2026): what has gone already (view.sent — how many pieces the base sent,
      // KONTRAKT-kuski.md) is not the card's any more; one piece is the words as they were.
      let all = [];
      let gone = 0;
      let left = [];
      // counted again when Save shows the typed words before the server answers (u.saved)
      const recount = () => {
        all = M.piecesOf ? M.piecesOf(words) : [words];
        gone = Math.max(0, Math.min(Number(view.sent) || 0, all.length - 1));
        left = all.slice(gone);
      };
      recount();
      const textNode = () => {
        if (left.length <= 1) return left.length ? linked('div', 'lex-draft-card-text', left[0]) : make('div', 'lex-draft-card-text', files.join('\n'));
        const box = make('div', 'lex-draft-card-text has-pieces');
        left.forEach((p, i) => { if (i) box.append(M.pieceRule()); box.append(linked('div', 'lex-draft-card-piece', p)); });
        return box;
      };
      // A button of the card's row: a tap; nothing goes to a person by it. t.run(press) — a tap that asks something first
      // (Schedule…: the sheet of the time), then presses; t.quiet — the quiet word at the end of the row (Cancel).
      const cardTap = (t, held) => {
        const b = M.button({ label: t.label, quiet: !!t.quiet, icon: t.icon && M.messageIcon ? M.messageIcon(t.icon, 16) : null });
        if (t.role) b.dataset.role = t.role;
        b.disabled = !!held || !!t.wait;
        live.taps[nameOf(b)] = () => {
          if (u.busy || t.wait) return;
          if (typeof t.run === 'function') t.run((busy, call) => press(busy, false, call), a);
          // a tap never sends: send and now are the hold's only (holdOf)
          else if (!SENDS.has(t.act)) press(t.busy || 'Working…', false, () => a[t.act]());
        };
        return pressed(b);
      };
      // A press of a button of the row does what the button SAYS NOW: a later drawing lays itself over the row (layOnto keeps
      // the nodes and the listeners of the first drawing), and a button that came or went moves the words of its neighbours
      // from node to node (31.12.2026: «Reply to…» came by «Schedule…», whose node took its words) — so the listener asks the
      // name of the button and `live`, never what it was made for. «Cancel» and «Save» of Edit are in it too: the row that comes
      // back after them is laid on their nodes.
      const nameOf = (b) => b.dataset.role || b.textContent.trim();
      const pressed = (b) => {
        b.addEventListener('click', () => {
          const name = nameOf(b);
          if (name === 'edit') { if (live.edit) live.edit(b.closest('.lex-draft-box')); }
          else if (name === 'edit-cancel') { if (u.edit && u.edit.leave) u.edit.leave(); }
          else if (name === 'edit-save') { if (u.edit && u.edit.save) u.edit.save(); }
          else if (live.taps && live.taps[name]) live.taps[name]();
        });
        return b;
      };
      function paintCard() {
        const c = view.card || {};
        live.taps = {};
        live.copied = () => left.map((p) => p.trim()).join('\n\n');
        const look = cardLook();
        const note = newNote();
        const held = u.busy || (u.after ? u.after.text : null);
        root.classList.add('is-card');
        for (const k of ['ask', 'wait', 'replaced', 'sent', 'quiet']) root.classList.toggle(`is-${k}`, look === k);
        const said = held ? { text: held } : (u.line || view.line || null);
        const line = said && view.going && all.length > 1 && view.sent != null ? Object.assign({}, said, { text: piecesGoing(said.text, gone + 1, all.length) }) : said;
        const lay = (kids) => { root.classList.remove('is-editing'); if (prev) layOnto(root, kids); else root.replaceChildren(...kids); };
        if (look === 'quiet') {
          // One quiet line; a line of a press (a refusal) stands under it.
          putNote(note, u.line || null);
          lay([make('div', 'lex-draft-card-line', c.quiet || ''), note]);
          return;
        }
        if (look === 'sent') {
          // What went: the bubble of what went, with Copy (В7.22), and whom, where and when under it.
          // In pieces: a bubble each, as they went (Copy — of its own words).
          const kids = (all.length ? all : [files.join('\n')]).map((p, i) => M.bubble({
            side: 'out', text: p, copy: copyFn && p ? async () => copyFn(p) : undefined, quote: i ? null : quoteNode() }));
          if (c.caption) kids.push(make('div', 'lex-draft-card-caption', c.caption));
          putNote(note, u.line || null);
          kids.push(note);
          lay(kids);
          return;
        }
        const kids = [cardHead(true)];
        const q = gone ? null : quoteNode();
        if (q) kids.push(q);
        kids.push(textNode());
        const price = priceNode();
        if (price) kids.push(price);
        for (const text of view.info || []) kids.push(make('div', 'lex-draft-box-info', text));
        const foot = make('div', 'lex-draft-box-foot');
        const h = view.hold;
        if (h && (typeof a[h.act || 'send'] === 'function' || h.wait)) {
          const { send } = holdOf(Object.assign({}, manyHold(h, left.length), { main: true }), null);
          if (held) send.disabled = true;
          if (h.tip) {
            send.addEventListener('click', () => {
              if (!send.disabled && !u.busy) putNote(note, { text: h.tip });
            });
          }
          foot.append(send);
        }
        if (editable || (view.writing && view.editLabel)) {
          const b = M.button({ label: c.editWord || 'Edit' });
          b.dataset.role = 'edit';
          b.disabled = !!held || !editable;
          // Edit opens the words of the drawing that stands now, not of the first one this button was made for: a draft
          // drawn while the answer was written ("Хорошо," — its first words) is laid over by the window with the whole
          // text, and the button stays (07.12.2026: Edit put the first words of the stream into the field).
          foot.append(pressed(b));
        }
        // Some pieces went (someGone): no «Schedule…» either — a send at a time is a new task of the whole text for the base,
        // and the pieces that went would go again (KONTRAKT-kuski.md); only the hold «… again» and the quiet Cancel stay.
        // «Reply to…», «Edit quote» (view.quoteTap; В7.172): what the card answers is chosen in the sheet of the chat, nothing
        // goes to a person by it; a card some of whose pieces went keeps what it answers.
        const taps = (Array.isArray(view.taps) ? view.taps : []).concat(view.quoteTap || [])
          .filter((t) => t.wait || typeof t.run === 'function' || typeof a[t.act] === 'function')
          .filter((t) => !(someGone && t.role === 'schedule') && !(someGone && t.role === 'quote'));
        for (const t of taps) if (!t.quiet) foot.append(cardTap(t, held));
        // The quiet Cancel never stands alone on a line: it goes with the second button before it, as on the iPhone.
        const quiet = taps.filter((t) => t.quiet).map((t) => cardTap(t, held));
        let tail = null;
        if (quiet.length) {
          const before = foot.lastElementChild;
          tail = make('div', 'lex-draft-box-tail');
          if (before && before !== foot.firstElementChild) tail.append(before);
          tail.append(...quiet);
          foot.append(tail);
        }
        if (foot.childElementCount) kids.push(foot);
        if (!line && c.result) {
          const r = make('div', `lex-draft-card-result ${c.result.ok ? 'is-ok' : 'is-no'}`);
          r.setAttribute('role', 'status');
          r.append(resultMark(c.result.ok), make('span', '', c.result.text));
          kids.push(r);
        }
        // A card with its row keeps no empty line under it (Gennady, 08.12.2026, in place of the room kept since 03.12):
        // its line of the state stands at the end of the row, where the quiet Cancel is — «Sending…» there in the row's
        // height (Cancel gone while every button is off), so the card does not move; only a failure, drawn again by the
        // chat, takes a line of its own under the row.
        if (view.lineRoom && foot.childElementCount && !(line && line.error)) (tail || foot).append(note);
        else kids.push(note);
        putNote(note, line);
        // The pieces that went, where the lane has no message of its own for them (the main chat, the chats of agents —
        // view.goneAbove): blue bubbles over the card, as the echo of the channel stands over it in a chat of a person
        // (board 1а); the card holds what has not gone.
        root.classList.toggle('has-gone', !!(gone && view.goneAbove));
        if (gone && view.goneAbove) {
          const col = make('div', 'lex-draft-card-gone');
          all.slice(0, gone).forEach((p, i) => col.append(M.bubble({
            side: 'out', text: p, copy: copyFn ? async () => copyFn(p) : undefined, quote: i ? null : quoteNode() })));
          const frame = make('div', 'lex-draft-card-frame');
          frame.append(...kids);
          lay([col, frame]);
          return;
        }
        lay(kids);
      }

      // Edit → Save (В7.20): the words of the bubble become a field in the same bubble; under it «Cancel» and «Save»
      // stand in place of the row that sends. A tap on them sends nothing to anyone. Save asks the server (acts.text);
      // Escape and Cancel throw away what was typed; Ctrl or Cmd with Enter saves. What was typed lives in `ui`, so a
      // drawing of the chat again does not lose it.
      function paintEdit() {
        const entry = u.edit;
        // The field of this Edit made by an earlier drawing of the same node: it stays where it stands, with its words, its
        // caret, its selection and its undo, and what is being typed into it (08.12.2026). Its listeners ask the entry, which
        // every drawing points at its own words and buttons.
        const ed = entry.ed && entry.root === root ? entry.ed : null;
        const old = ed ? null : entry.field;
        const keep = !ed && (!!entry.fresh || !!(old && old.isConnected && global.document.activeElement === old));
        const caret = !ed && old && old.isConnected ? [old.selectionStart, old.selectionEnd] : null;
        const had = ed && ed.field.isConnected && global.document.activeElement === ed.field ? [ed.field.selectionStart, ed.field.selectionEnd] : null;
        // Its row and its line stand with it (a drawing again lays nothing new where nothing changed): their presses ask the
        // entry, which this drawing points at its own leave and save.
        const parts = ed && entry.parts ? entry.parts : (() => {
          const cancel = pressed(M.button({ label: 'Cancel' }));
          cancel.dataset.role = 'edit-cancel';
          const keepIt = pressed(M.button({ label: 'Save', main: true }));
          keepIt.dataset.role = 'edit-save';
          const row = make('div', 'lex-draft-box-foot');
          row.append(cancel, keepIt);
          return { note: newNote(), cancelBtn: cancel, saveBtn: keepIt, foot: row };
        })();
        entry.parts = parts;
        const { note, cancelBtn, saveBtn, foot } = parts;
        putNote(note, u.busy ? { text: u.busy } : u.line);
        // The words of Edit are the pieces that have not gone (all of them, but after a failure in the middle); Save keeps
        // the ones that went before them, so the base still knows how many went.
        const whole = () => (gone ? M.joinPieces(all.slice(0, gone).concat(M.piecesOf(entry.text))) : entry.text);
        const changed = () => {
          const typed = entry.text.trim();
          return typed !== '' && whole().trim() !== (M.joinPieces ? M.joinPieces(all) : words).trim();
        };
        const leave = () => {
          if (u.busy) return;
          u.edit = null;
          u.line = null;
          // back to what the window is: the card (a message to a person), or the person's own text on its way
          if (view.card || (!view.body && !view.none)) paintCard(); else paintView();
        };
        // Save does not wait for the server (14.12.2026, Gennady: the field stood till the answer, then the card jumped): the
        // field closes at once, the card shows the typed words with «Saving…» under the row; a refusal opens the field again
        // on them with the line in red (`act`).
        const save = () => {
          if (u.busy || !changed()) return;
          // the whole text: the pieces that went before what was typed (none — what was typed)
          const typedNow = whole();
          u.saved = typedNow;
          words = typedNow;
          recount();
          u.edit = null;
          u.line = null;
          if (view.card || (!view.body && !view.none)) paintCard(); else paintView();
          press('Saving…', true, () => a.text(typedNow));
        };
        entry.leave = leave;
        entry.save = save;
        cancelBtn.disabled = !!u.busy;
        saveBtn.disabled = !!u.busy || !changed();
        // What the field does, by this drawing: its words, its Save, its line.
        entry.onInput = (v) => {
          entry.text = v;
          saveBtn.disabled = !!u.busy || !changed();
          if (note.textContent) putNote(note, null);
          u.line = null;
        };
        entry.onKey = (e) => {
          if (e.key === 'Escape') { e.preventDefault(); leave(); }
          else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
        };
        // The head says how many messages the pieces of Edit are while the scissors cut them.
        entry.onCount = (n) => {
          const kind = root.querySelector(':scope > .lex-draft-card-head > .lex-draft-card-kind');
          if (kind) kind.textContent = n > 1 ? M.piecesWord(n) : ((view.card && view.card.kind) || 'Сообщение');
        };
        let wrap = ed ? entry.wrap : null;
        // One field per piece, the scissors between paragraphs, «Join» between fields (LexMessage.editPieces, which makes
        // each field by editField).
        const made = ed || M.editPieces({
          value: entry.text,
          label: view.editLabel || 'Message to the person',
          onInput: (v) => { if (u.edit === entry && entry.onInput) entry.onInput(v); },
          onKey: (e) => { if (u.edit === entry && entry.onKey) entry.onKey(e); },
          onCount: (n) => { if (u.edit === entry && entry.onCount) entry.onCount(n); },
        });
        if (!wrap) {
          // The words become a field in the card itself, where they stood (07.12.2026: no bubble of a draft).
          wrap = make('div', 'lex-draft-card-field');
          wrap.append(made.body);
        }
        entry.ed = made;
        entry.field = made.field;
        entry.wrap = wrap;
        entry.root = root;
        root.classList.add('is-card');
        for (const k of ['ask', 'wait', 'replaced', 'sent', 'quiet']) root.classList.toggle(`is-${k}`, cardLook() === k);
        const kids = [cardHead(false)];
        const q = gone ? null : quoteNode();
        if (q) kids.push(q);
        kids.push(wrap);
        const price = priceNode();
        if (price) kids.push(price);
        kids.push(foot, note);
        root.classList.add('is-editing');
        // The field, its row and its line are never taken out to be put back: the head, the quote and the price are laid onto
        // the ones that stand (layOnto: the same nodes, what the fresh ones say).
        // Edit opening on the card keeps its head where it stands (the same words): the rest is laid anew.
        if (ed) layOnto(root, kids);
        else {
          const head = root.querySelector(':scope > .lex-draft-card-head');
          if (head && M.morph) kids[0] = M.morph(head, kids[0]);
          place(root, kids);
        }
        if (ed) {
          // a press that failed gives the caret back to the field, where the words are to be mended
          if (entry.fresh) made.focus();
          else if (had) {
            // A caller that puts the window into a node of its own (a list drawn anew, not laid in place) takes the field out
            // of the page for a moment: the caret comes back where it was at the next frame.
            global.requestAnimationFrame(() => {
              if (!made.field.isConnected || global.document.activeElement === made.field) return;
              made.field.focus({ preventScroll: true });
              try { made.field.setSelectionRange(had[0], had[1]); } catch (_) { /* no selection */ }
            });
          }
          entry.fresh = false;
          return;
        }
        if (keep) made.focus();
        if (caret && !entry.fresh) {
          global.requestAnimationFrame(() => {
            if (made.field.isConnected) { try { made.field.setSelectionRange(caret[0], caret[1]); } catch (_) { /* no selection */ } }
          });
        }
        entry.fresh = false;
      }

      // Everything is the card but the person's own text on its way (view.body) and a box that left nothing (view.none).
      if (u.edit && editable) paintEdit(); else if (view.card || (!view.body && !view.none)) paintCard(); else paintView();
      return root;
    }

    // The fresh parts of a window laid onto the ones that stand (prev in build): a part of the same kind (its first class)
    // becomes what the fresh one says where it stands (LexMessage.morph: the same node, its listeners — which ask `live`),
    // a part that came is put in its place, a part that went is taken out.
    function layOnto(root, kids) {
      const M = global.LexMessage;
      const used = new Set();
      const want = kids.map((f) => {
        const kind = f.classList && f.classList[0];
        const old = kind ? [...root.children].find((x) => !used.has(x) && x.classList[0] === kind) : null;
        if (!old || !M || !M.morph) return f;
        used.add(old);
        return M.morph(old, f, { own: [...old.classList] });
      });
      place(root, want);
    }

    return {
      draw: build,
      reset() { ui.clear(); drawn.clear(); },
    };
  }

  // ── a window of the base under an answer ────────────────────────────────────
  // The view of a mark `box:<n>` (the states of the table at the top of this file).
  // A window of a button (a mark ask:<n>, brain-boxes.ts): the same window asks «Да» to what its text says — the right to write
  // to a person by an assignment, what the calendar sends to people. No messenger, no Edit; «разрешено», «не разрешено».
  const ALLOWED = 'разрешено';
  const REFUSED = 'не разрешено';
  function viewOfConsent(m) {
    const d = m.data || {};
    const s = String(m.state || DRAFT);
    const note = String(m.note || '').trim();
    const name = String(d.name || '').trim();
    const line = s === DRAFT ? (note ? { text: note, error: true } : null)
      : s === SENDING ? { text: 'Секунду…' }
        : s === CANCELLED ? { text: 'Отказано — не действует.' }
          : s === REFUSED ? { text: note || 'Не вышло.', error: true } : s === ALLOWED ? { text: 'Разрешено.' } : { text: `Состояние: ${s}` };
    return {
      key: `${m.uid}|${m.kind}`, data: { kind: m.kind, state: s },
      label: `Разрешение${name ? ` · ${name}` : ''}`, words: typeof d.text === 'string' ? d.text : '', files: [],
      faded: s === CANCELLED || s === REFUSED,
      info: s === DRAFT && d.until ? [`Кнопка ждёт до ${d.until}.`] : [], editable: false,
      hold: s === DRAFT ? {
        main: true, fit: true, words: 'Да', label: 'Да — разрешить. Удерживай', tip: 'Удерживай «Да», чтобы разрешить.', busy: 'Секунду…',
      } : null,
      taps: s === DRAFT ? [{ label: 'Нет', role: 'cancel', act: 'cancel', busy: 'Секунду…' }] : [],
      line: s === ALLOWED || s === CANCELLED ? null : line,
      card: { kind: 'Разрешение', who: name, messenger: '', ask: s === DRAFT, result: s === ALLOWED || s === CANCELLED ? { ok: s === ALLOWED, text: line.text } : null },
    };
  }

  function viewOfMark(m) {
    const d = m.data || {};
    const s = String(m.state || DRAFT);
    const known = KNOWN.has(s);
    const editable = s === DRAFT || s === NOT_SENT;
    const messenger = messengerOf(d.channel);
    const name = String(d.name || '').trim();
    const first = firstWord(name);
    const again = s === NOT_SENT;
    return {
      key: `${m.uid}|${m.kind}`,
      data: { kind: m.kind, state: s },
      label: `Message to ${name || 'the person'}${messenger ? ` in ${messenger}` : ''}`,
      words: typeof d.text === 'string' ? d.text : '',
      files: (Array.isArray(d.files) ? d.files : []).map((f) => String((f && f.name) || '')).filter(Boolean),
      faded: s === CANCELLED,
      info: s === DRAFT || !known ? infoOf(m) : [],
      editable,
      editLabel: `Message to ${name || 'the person'}`,
      hold: editable ? {
        channel: d.channel,
        words: again ? 'Hold to send again' : first ? `Hold to send to ${first}` : 'Hold to send',
        label: `Send${again ? ' again' : ''} to ${name || 'the person'}${messenger ? ` on ${messenger}` : ''}. Hold to send`,
        busy: sendingWords(messenger),
      } : null,
      taps: s === WAITS ? [{ label: 'Cancel', role: 'cancel', act: 'cancel', busy: 'Cancelling…' }] : [],
      line: lineOf(m),
    };
  }

  // The card of the page (create({ card: true }), В7.51 since 28.11.2026): the same states, Russian words, «Да» for the
  // hold, «Править» and «Нет» by it. The time of «Сообщение ушло · Telegram · 14:02» is the moment the mark became
  // sent (m.sent_at, brain_marks_sent_at.sql), in the time of the device: «14:02» today, «27 нояб., 14:02» another day
  // of the year (the words of a date in a list, lex-section.js), «27.11.2025, 14:02» another year; none when the
  // server does not know it (a build of the server before it).
  const sentTime = (m, now) => {
    const at = Date.parse(String(m.sent_at || ''));
    if (!Number.isFinite(at)) return '';
    const t = new Date(at);
    const n = now ? new Date(now) : new Date();
    const pad = (x) => String(x).padStart(2, '0');
    const hm = `${pad(t.getHours())}:${pad(t.getMinutes())}`;
    if (t.getFullYear() === n.getFullYear() && t.getMonth() === n.getMonth() && t.getDate() === n.getDate()) return hm;
    if (t.getFullYear() === n.getFullYear()) {
      return `${new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(t)}, ${hm}`;
    }
    return `${pad(t.getDate())}.${pad(t.getMonth() + 1)}.${t.getFullYear()}, ${hm}`;
  };
  const REPLACED = 'заменено';
  // «ДД.ММ.ГГГГ ЧЧ:ММ» by Moscow (data.when of a mark, as the database says it) → the moment; null when it is not that.
  const moscowAt = (when) => {
    const x = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2})$/.exec(String(when || ''));
    if (!x) return null;
    const t = new Date(`${x[3]}-${x[2]}-${x[1]}T${x[4]}:${x[5]}:00+03:00`);
    return Number.isFinite(t.getTime()) ? t : null;
  };
  function cardOfMark(m, v) {
    const d = m.data || {};
    const s = v.data.state;
    const messenger = messengerOf(d.channel);
    const name = String(d.name || '').trim();
    const first = firstWord(name);
    const note = String(m.note || '').trim();
    const going = `Отправляется${messenger ? ` · ${messenger}` : ''}…`;
    const timed = !!(d.when && !d.now);
    const card = { who: name, messenger, edited: !!d.owner_edited, editWord: 'Править' };
    // A part was asked for and this messenger quotes a message whole: said before it goes, not found out after.
    const whole = d.quote && d.reply && d.reply.whole === true && messenger ? [`${messenger} процитирует сообщение целиком.`] : [];
    // In pieces (14.12.2026): the pieces that went are blue bubbles over the card (the lane of the main chat has no echo
    // of them), the card holds the rest.
    const n = piecesIn(v.words);
    const out = Object.assign({}, v, {
      label: `Сообщение ${name || 'человеку'}${messenger ? ` · ${messenger}` : ''}`,
      editLabel: `Сообщение ${name || 'человеку'}`,
      info: [], line: null, hold: null, taps: [], card,
      sent: piecesSent(d), goneAbove: true,
    });
    // «Schedule…»: the common sheet of the time (lex-send-later.js), then the server confirms the draft at that time;
    // «Перенести…» of a task that waits for its time — the same sheet, open on its time, and the server moves the task
    // (brain-action «at»: moveBox); the words stay.
    const sheet = (label, had) => ({
      label, role: 'schedule',
      run: async (press, acts) => {
        const L = global.LexSendLater;
        if (!L || typeof L.pick !== 'function' || typeof acts.at !== 'function') return;
        const at = await L.pick({ text: out.words, client: name, at: had || null, layer: typeof acts.layer === 'function' ? acts.layer() || null : null });
        if (at) press(had ? 'Переношу…' : 'Scheduling…', () => acts.at(at));
      },
    });
    const schedule = sheet('Schedule…', null);
    if (s === NOT_SENT && d.pieces_unknown === true) {
      // A piece went to the messenger with no answer (KONTRAKT-kuski.md): a second send is not safe — grey, no row, the
      // words of the server, as a box of a chat that is «unknown».
      card.look = 'wait';
      out.line = { text: `Не ушло${messenger ? ` · ${messenger}` : ''}.${note ? ` ${note}` : ''}`, error: true, lead: `Не ушло${messenger ? ` · ${messenger}` : ''}.` };
    } else if (s === DRAFT || s === NOT_SENT || !KNOWN.has(s) && s !== REPLACED && s !== CANCELLED) {
      const again = s === NOT_SENT;
      card.look = 'ask';
      if (timed) out.info.push(`Уйдёт ${d.when} по Москве.${n > 1 ? ` ${piecesAtOnce(n, true)}` : ''}`);
      if (d.fresh && name) out.info.push(`Новый человек: «${name}» — добавлю, когда сообщение уйдёт.`);
      if (v.files.length) out.info.push(`Файлы: ${v.files.join(', ')}`);
      out.info.push(...whole);
      if (s === DRAFT || s === NOT_SENT) {
        out.hold = {
          channel: d.channel,
          words: again ? 'Hold to send again' : first ? `Hold to send to ${first}` : 'Hold to send',
          label: `${again ? 'Отправить снова' : 'Отправить'} ${name || 'человеку'}${messenger ? ` в ${messenger}` : ''}. Удерживай, чтобы отправить`,
          busy: going,
        };
        out.taps = [schedule, { label: 'Отменить', role: 'cancel', act: 'cancel', busy: 'Отменяю…', quiet: true }];
      }
      out.line = s === DRAFT ? (note ? { text: note, error: true } : null)
        : s === NOT_SENT ? { text: `Не ушло${messenger ? ` · ${messenger}` : ''}.${note ? ` ${note}` : ''}`, error: true,
          lead: `Не ушло${messenger ? ` · ${messenger}` : ''}.` }
          : { text: `Состояние: ${s}` };
    } else if (s === WAITS && timed) {
      // Waits for its time: grey — it waits for nobody now. The row as a draft's (Gennady, 08.12.2026, as Slack): «Hold to
      // send now», «Править» (the words change where the task waits, the time stays), «Перенести…» (the time moves, the
      // words stay), the quiet «Отменить».
      card.look = 'wait';
      out.info.push(`Уйдёт ${d.when} по Москве.${n > 1 ? ` ${piecesAtOnce(n, true)}` : ''}`, ...whole);
      out.hold = { channel: d.channel, act: 'now', words: 'Hold to send now', busy: going,
        label: `Отправить ${name || 'человеку'} сейчас${messenger ? ` в ${messenger}` : ''}. Удерживай, чтобы отправить` };
      out.taps = [sheet('Перенести…', moscowAt(d.when)), { label: 'Отменить', role: 'cancel', act: 'cancel', busy: 'Отменяю…', quiet: true }];
    } else if (s === WAITS || s === SENDING || s === RUNNING) {
      card.look = 'wait';
      out.line = { text: going };
      out.going = true;
    } else if (SENT.includes(s)) {
      const t = sentTime(m);
      card.look = 'sent';
      card.caption = [name, messenger, t].filter(Boolean).join(' · ');
    } else if (s === CANCELLED) {
      card.look = 'quiet';
      card.quiet = 'Отменено — сообщение не уйдёт.';
    } else {
      card.look = 'replaced';
      out.line = { text: 'Заменено новым вариантом.' };
    }
    out.editable = (s === DRAFT || (s === NOT_SENT && d.pieces_unknown !== true)) ? v.editable : s === WAITS && timed;
    return out;
  }

  // create(deps) → { node(mark), reset() } — the windows of the base of one chat view (the contract at the top). The
  // calls go to deps.send, deps.text, deps.cancel (or a door of the base: door({ brain }) below).
  function create(deps) {
    const o = deps || {};
    const ctl = windows({ apply: o.apply, copy: o.copy, layer: o.layer });
    // What a card answers (30.12.2026; `quote`, `quotes`, `chat` of its data are counted by the server at every reading,
    // lex_card_data): the message over its words, and the word at the end of its head while it may be changed.
    function answers(v, m, acts) {
      const d = m.data || {};
      const M = global.LexMessage;
      const q = d.quote && typeof d.quote === 'object' && M && M.quote ? d.quote : null;
      if (q) v.quote = () => M.quote(q, { io: o.io || null, onPress: d.chat && typeof o.openQuote === 'function' ? () => o.openQuote(m) : null });
      if (d.quotes !== true || typeof o.pickQuote !== 'function' || typeof o.quote !== 'function') return;
      v.quoteTap = quoteTap(!!q, () => o.pickQuote(m));
      acts.quote = (x) => o.quote(m, x);
    }
    return {
      node(m) {
        const asked = isAsk(m);
        const v = asked ? viewOfConsent(m) : cardOfMark(m, viewOfMark(m));
        const acts = {
          send: () => o.send(m),
          text: (words) => o.text(m, words),
          cancel: () => o.cancel(m),
        };
        // «Schedule…» and «Hold to send now» of a card (brain-action «at» and «now»): where the caller gives them.
        if (!asked && typeof o.at === 'function') acts.at = (when) => o.at(m, when);
        if (!asked && typeof o.now === 'function') acts.now = () => o.now(m);
        // the sheet of «Schedule…» opens in the <body>: a window of the extension asks for its layer there (a call: every
        // act of a window reaches the card as a function, build → a)
        if (o.layer) acts.layer = () => o.layer;
        if (!acts.at && Array.isArray(v.taps)) v.taps = v.taps.filter((t) => t.role !== 'schedule');
        if (!asked) answers(v, m, acts);
        return ctl.draw(v, acts);
      },
      reset: ctl.reset,
    };
  }

  // ── the door ────────────────────────────────────────────────────────────────
  // door(o) → the one way a window (and the field's held arrow) sends to a person; where it goes is the profile of the
  // chat (LexChatProfile.doorOf): 'profi' — the database functions of an order chat (profi_send, profi_send_at,
  // profi_send_cancel, profi_box_text, profi_send_text), 'folder' — the edge function folder-send with the number of
  // the press of the box (win:<id>, a new try win:<id>:<n>; o.folderSend tries a lost answer again itself), 'brain' —
  // brain-action with the kind of the mark.
  //   o = { profile, kind (the door itself, when the table of profiles is not loaded: a page of a check), rpc(name, args), folderSend(body), brain(body), chatKey(), order(), closed() → the words why this
  //         chat takes no messages now | '' }
  //   → { kind, schedules (a box may wait for a time: the order chats and the chats of the folders), later (the held
  //       arrow's text may wait for a time: the same — LexChatProfile.laterOf), files (the files of the field go with the
  //       words of the held arrow: the chats of the folders — LexChatProfile.filesOf), send(w), at(w, date), cancel(w),
  //       text(w, words), direct(text, { quote, at, files }) }
  // A chat of the folders: the person's own text that waits for its time is a window too (w.direct, w.id — the row of
  // its send, w.op — the number of its press): send(w) sends it now (folder-send, the same number without a time),
  // cancel(w) takes it back (folder_send_cancel) and gives its words back for the field (putBack). A box of the model
  // knows the row of its latest send (w.sendId, w.press — folder_send_files.sql): at(w, date) gives it a time (its own
  // number when it waits already — the time moves, else a new try win:<id>:<n>), send(w) of a box that waits sends it
  // now by its number, cancel(w) of a box that waits is folder_send_cancel(sendId) — the box waits for a hold again.
  // Every call answers as brain-action does — { ok, text, state, channel, busy, marks, putBack, test } — or throws
  // Error(why) when the server was not reached. A call that got no answer at all (the connection dropped, a gateway
  // in front of the server) is tried again by itself with the SAME number of the press, after 1, 3 and 6 s: the server
  // keeps one send per number, so a press that did reach it is not sent twice; the number of a press lives until the
  // server answered it. A refusal of the server is final.
  const AGAIN_WAITS = [1000, 3000, 6000];
  const noAnswer = (err) => !!err && (err.network === true
    || /Failed to fetch|Load failed|NetworkError|network connection was lost/i.test(String(err.message || ''))
    || /^HTTP 50[234]\b/.test(String(err.message || '')));
  const NO_CONNECTION = 'No connection to the server of Lex. Press again: it will not go twice.';
  // A refusal of the server in its own words (12.12.2026): `message` of the base, `error` of a function, else
  // «The server of Lex did not take it.» — never the raw «HTTP 400 /rest/v1/rpc/… {…}». One reading for every door and
  // surface (LexErrorText.sendRefusal; the iPhone's LexError.sendWords). The status and the rest stay on the error.
  function refusal(err) {
    const E = global.LexErrorText;
    if (!err || !E || typeof E.sendRefusal !== 'function') return err;
    const words = E.sendRefusal(err);
    if (words === String(err.message || '')) return err;
    return Object.assign(new Error(words), { status: err.status, hint: err.hint, body: err.body, raw: err.message, cause: err });
  }
  // retryIf(err) — the caller's own word for «no answer» (WcHistory.folderSend: a gateway without the function's words);
  // the repeat, its pauses and its words stay this one (12.12.2026: folder-send had a loop and words of its own).
  async function again(call, waits, retryIf) {
    const list = Array.isArray(waits) ? waits : AGAIN_WAITS;
    const lost = (err) => noAnswer(err) || (typeof retryIf === 'function' && !!retryIf(err));
    for (let i = 0; ; i++) {
      try {
        return await call();
      } catch (err) {
        if (!lost(err)) throw refusal(err);
        if (i >= list.length) {
          const out = new Error(err && err.network ? String(err.message || NO_CONNECTION) : NO_CONNECTION);
          out.network = true;
          throw out;
        }
        await new Promise((r) => setTimeout(r, list[i]));
      }
    }
  }
  function newOp() {
    if (global.LexTurnId && typeof global.LexTurnId.newOpId === 'function') return global.LexTurnId.newOpId();   // the one generator
    const c = global.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function door(o) {
    const P = global.LexChatProfile;
    const kind = P && typeof P.doorOf === 'function' ? P.doorOf(o.profile) : (o.kind || 'brain');
    const later = kind !== 'brain';
    const files = P && typeof P.filesOf === 'function' ? !!P.filesOf(o.profile) : kind === 'folder';
    // The number of a press, by what it is: the same until the server answered it.
    const ops = new Map();
    const opOf = (what) => { if (!ops.has(what)) ops.set(what, newOp()); return ops.get(what); };
    // One call with its number: the number goes when the server answered (a refusal too), stays when it did not.
    // given — the number the press itself made (03.12.2026: the bubble of the press carries it, and the message the
    // server makes of it is found by it).
    async function numbered(what, call, given) {
      const op = given || opOf(what);
      try {
        const r = await again(() => call(op), kind === 'folder' ? [] : null);
        ops.delete(what);
        return r;
      } catch (err) {
        if (!noAnswer(err) && !(err && err.network)) ops.delete(what);
        throw err;
      }
    }
    const closed = () => (typeof o.closed === 'function' ? String(o.closed() || '') : '');
    const refused = (text) => ({ ok: false, text });
    // The piece of a quoted message an own text answers: { text, offset } → the same, checked; none → null.
    const pieceOf = (p) => (p && typeof p.text === 'string' && p.text
      ? { text: p.text, offset: Number.isInteger(p.offset) && p.offset >= 0 ? p.offset : null } : null);
    const answered = (r, extra) => Object.assign({ ok: true }, r && typeof r === 'object' ? r : {}, extra || {});

    if (kind === 'brain') {
      const call = (body) => again(async () => {
        const r = await o.brain(body);
        if (!r) throw new Error('No answer.');
        return r;
      });
      return {
        kind,
        schedules: false,
        later: false,
        files: false,
        send: (m) => call({ op: 'send', turnUid: m.uid, kind: m.kind }),
        text: (m, words) => call({ op: 'text', turnUid: m.uid, kind: m.kind, text: words }),
        cancel: (m) => call({ op: 'cancel', turnUid: m.uid, kind: m.kind }),
        // «Schedule…» of a card: the draft is confirmed at that time, or the task that waits moves to it; «Hold to send
        // now» of a task that waits for its time.
        at: (m, when) => (when instanceof Date && Number.isFinite(when.getTime())
          ? call({ op: 'at', turnUid: m.uid, kind: m.kind, at: when.toISOString() }) : Promise.resolve(refused('No time picked.'))),
        now: (m) => call({ op: 'now', turnUid: m.uid, kind: m.kind }),
        // The message the card answers and the part of it; q — { uid, piece, at }, null — no quote.
        quote: (m, q) => call({ op: 'quote', turnUid: m.uid, kind: m.kind,
          quote: q ? { uid: q.uid, ...(q.piece ? { text: q.piece, ...(Number.isInteger(q.at) ? { offset: q.at } : {}) } : {}) } : null }),
        direct: async () => refused('This chat sends to nobody without Lex.'),
      };
    }

    // The boxes of a chat of Profi.ru or of the folders: their words, their time and Cancel are the database's own
    // calls; only the send of a box of the folders goes by the Send of the chat (folder-send).
    const text = async (w, words) => {
      const r = await again(() => o.rpc('profi_box_text', { p_window: w.id, p_text: words }));
      const kept = r && typeof r.text === 'string' ? { words: r.text } : {};
      // It went (or is going) while it was being changed: the server keeps the text that went, Edit closes on it.
      if (r && r.saved === false) return answered(r, Object.assign(kept, { note: 'Not saved: the text has already gone.' }));
      return answered(r, kept);
    };
    // The message the card answers and the part of it (profi_box_quote, box_quote.sql): q — { uid, piece, at }, null — no quote.
    const quote = async (w, q) => {
      const r = await again(() => o.rpc('profi_box_quote', { p_window: w.id, p_quote_uid: q ? q.uid : null,
        p_quote_text: (q && q.piece) || null, p_quote_offset: q && q.piece && Number.isInteger(q.at) ? q.at : null }));
      return r && r.saved === false ? refused('It is on its way already: what it answers does not change.') : answered(r);
    };
    const cancel = async (w) => {
      const r = await again(() => o.rpc('profi_send_cancel', { p_window: w.id }));
      // removed — the server deleted the person's own text: its words come back for the field and are never lost (taken).
      const back = r && r.state === 'removed' && r.text ? r.text : null;
      return answered(r, { putBack: back, taken: !!back });
    };
    if (kind === 'folder') {
      // A box of the assistant: its text word for word, with the number of the press that ties the send to the box
      // (the box shows the state of its send, lex_folder_windows_json). A box that waits for its time goes now by the
      // number of its press without a time (the server sends the scheduled row at once); a new press of a box is a new
      // try win:<id>:<n>; `at` — the same at a time.
      const boxSend = async (w, at) => {
        const why = closed();
        if (why) return refused(why);
        if (!w || !w.id || !String(w.text || '').trim()) return refused('The box has no words.');
        const waits = w.state === 'scheduled' && w.press;
        const tries = w.press ? (Number(String(w.press).split(':')[2]) || 1) + 1 : 1;
        const opId = waits ? String(w.press) : tries > 1 ? `win:${w.id}:${tries}` : `win:${w.id}`;
        const out = await o.folderSend({
          chatKey: o.chatKey(), text: w.text, opId,
          ...(w.quote && w.quote.uid ? { quoteUid: w.quote.uid } : {}),
          ...(at ? { sendAt: at.toISOString() } : {}),
        });
        const s = out && out.send ? out.send : { state: at ? 'scheduled' : 'queued' };
        return answered(s, { test: !!s.test });
      };
      const send = async (w) => (w && w.direct ? sendNow(w) : boxSend(w, null));
      // A box at a time, or «Reschedule…» of what waits already: the number of its press with the new time moves it
      // (lex_folder_send_put); a row the watchman took already keeps its way and the press says so.
      const at = async (w, when) => {
        if (!w) return refused('Nothing to send.');
        if (!(when instanceof Date) || !Number.isFinite(when.getTime())) return refused('No time picked.');
        if (w.direct) {
          const why = closed();
          if (why) return refused(why);
          if (!w.op || !String(w.text || '').trim()) return refused('Nothing to send.');
          const out = await again(() => o.folderSend({ chatKey: o.chatKey(), text: w.text, opId: w.op, sendAt: when.toISOString(),
            ...(w.quoteUid ? { quoteUid: w.quoteUid } : {}) }), []);
          const s = out && out.send ? out.send : { state: 'scheduled' };
          return s.state === 'scheduled' ? answered(s) : refused('It is on its way already: the time does not change.');
        }
        const r = await boxSend(w, when);
        return w.state === 'scheduled' && r && r.ok !== false && r.state !== 'scheduled'
          ? refused('It is on its way already: the time does not change.') : r;
      };
      // Edit → Save of the person's own text that waits for its time: the words of the row of its send
      // (folder_send_text, scheduled_text.sql); a row the watchman took already keeps its words.
      const directText = async (w, words) => {
        const r = await again(() => o.rpc('folder_send_text', { p_id: w.id, p_text: words }));
        const kept = r && typeof r.text === 'string' ? { words: r.text } : {};
        if (r && r.saved === false) return answered(r, Object.assign(kept, { note: 'Not saved: it is on its way already.' }));
        return answered(r, kept);
      };
      const folderText = (w, words) => (w && w.direct ? directText(w, words) : text(w, words));
      // The person's own text, now or at a time (sendAt: the row waits in Lex, its watchman sends it then), with the
      // files of the field (opts.files — [{path, name, mime, bytes, kind}], uploaded already; LexChatProfile.filesOf):
      // opts.piece — { text, offset }: the words of the quoted message (opts.quote) the text answers, raw (quote_piece.sql);
      // one number for these words, this quote, this time and these files until the server answered them — the same
      // words sent now after they were scheduled are another press, never «send the scheduled one now». opts.began — when he
      // began to write it (LexDrafts.began): goes with a text sent now.
      const direct = async (words, opts) => {
        const why = closed();
        if (why) return refused(why);
        const t = String(words || '').trim();
        const quote = (opts && opts.quote) || null;
        const piece = quote ? pieceOf(opts && opts.piece) : null;
        const at = (opts && opts.at) || null;
        const list = files && opts && Array.isArray(opts.files) ? opts.files.filter((f) => f && f.path) : [];
        if (!t && !list.length) return refused('Nothing to send.');   // files alone go as a message without a caption
        const paths = list.map((f) => f.path).join(',');
        return numbered(`direct|${o.chatKey()}|${quote || ''}${piece ? `#${piece.text}` : ''}|${at ? at.toISOString() : ''}|${paths}|${t}`, async (op) => {
          const out = await o.folderSend({ chatKey: o.chatKey(), text: t, opId: op, ...(quote ? { quoteUid: quote } : {}),
            ...(piece ? { quoteText: piece.text, ...(piece.offset != null ? { quoteOffset: piece.offset } : {}) } : {}),
            ...(at ? { sendAt: at.toISOString() } : opts && opts.began ? { began: opts.began } : {}), ...(list.length ? { files: list } : {}) });
          const s = out && out.send ? out.send : { state: 'queued' };
          return answered(s, { test: !!s.test, op });
        }, (opts && opts.op) || null);
      };
      // The person's own text that waits: «Hold to send now» — the number of its press again, without a time.
      const sendNow = async (w) => {
        if (!w.op || !String(w.text || '').trim()) return refused('Nothing to send.');
        const out = await again(() => o.folderSend({ chatKey: o.chatKey(), text: w.text, opId: w.op,
          ...(w.quoteUid ? { quoteUid: w.quoteUid } : {}) }), []);
        const s = out && out.send ? out.send : { state: 'queued' };
        return answered(s, { test: !!s.test });
      };
      // Cancel of the person's own text that waits: the row is dropped and its words come back for the field. One the
      // watchman has taken already stays as it is (its state comes back, no words): nothing is put back twice.
      // A box of the model that waits for its time: the row of its send (w.sendId) is taken back the same way, and the box
      // waits for a hold again. A server without folder_send_files.sql gives no sendId: the box says so.
      const cancelSend = async (w) => {
        if (!w.direct && w.state === 'scheduled') {
          if (!w.sendId) return refused('Not cancelled: the server does not know this box\'s time yet. Try again in a minute.');
          const r = await again(() => o.rpc('folder_send_cancel', { p_id: w.sendId }));
          if (r && r.state !== 'dropped') return refused('It is on its way already: it cannot be taken back.');
          return answered(r);
        }
        if (!w.direct) return cancel(w);
        const r = await again(() => o.rpc('folder_send_cancel', { p_id: w.id }));
        const back = r && r.state === 'dropped' && !r.box && typeof r.text === 'string' && r.text ? r.text : null;
        if (r && r.state !== 'dropped') return refused('It is on its way already: it cannot be taken back.');
        return answered(r, { putBack: back, taken: !!back });
      };
      return { kind, schedules: true, later, files, send, text: folderText, quote, cancel: cancelSend, direct, at };
    }

    // An order chat of Profi.ru: the box goes to the monitor, which sends it where the window says. The site takes words
    // only: the files of the field do not go with the held arrow (files false).
    return {
      kind,
      schedules: true,
      later,
      files: false,
      text,
      quote,
      cancel,
      send: (w) => numbered(`send|${w.id}`, async (op) => answered(await o.rpc('profi_send', { p_op_id: op, p_window: w.id }))),
      at: (w, when) => numbered(`at|${w.id}|${when.toISOString()}`, async (op) =>
        answered(await o.rpc('profi_send_at', { p_op_id: op, p_window: w.id, p_at: when.toISOString() }))),
      // opts.op — the number the press made itself (03.12.2026, profi_send_link.sql): the window's turn is
      // 'profi:direct:<op>' and the message it becomes carries it back (send_op), so the bubble of the press is found by it.
      direct: (words, opts) => {
        const t = String(words || '');
        const quote = (opts && opts.quote) || null;
        const piece = quote ? pieceOf(opts && opts.piece) : null;
        const at = (opts && opts.at) || null;
        return numbered(`direct|${o.order()}|${quote || ''}${piece ? `#${piece.text}` : ''}|${at ? at.toISOString() : ''}|${t}`, async (op) => answered(await o.rpc('profi_send_text', {
          p_op_id: op, p_order: o.order(), p_text: t, p_at: at ? at.toISOString() : null,
          ...(quote ? { p_quote_uid: quote } : {}),
          ...(piece ? { p_quote_text: piece.text, ...(piece.offset != null ? { p_quote_offset: piece.offset } : {}) } : {}),
          // how long ago he began to write it, counted at every try (chat_talk_began.sql)
          ...(!at && opts && opts.began ? { p_typed_ms: Math.max(0, Date.now() - opts.began) } : {}),
        }), { op }), (opts && opts.op) || null);
      },
    };
  }

  // ── the look at the queue ───────────────────────────────────────────────────
  // What a window on its way does is told by the database itself: every change of its task — the hold of this or of
  // another device, the executor that took it, the message that went or did not, the time of a scheduled one, a
  // cancel — is a signal «marks», and the chat reads its marks then (now(read)). The queue of the database (`status`)
  // is asked only to catch up, once: when the chat opens and when the channel of signals is open again after a break
  // and its journal could not say what was missed (the follower of the signal gets null) — never on a timer (Gennady,
  // 21.11.2026: «по часам идут только сроки, где время и есть событие; новость приходит сигналом»).
  //   open()   the chat is still the open one
  //   alive()  a window of it is on its way (отправляется, ждёт, идёт; an old mark send in ждёт, идёт): only then is
  //            the queue asked; a draft that waits for the hold never is
  //   ask()    one `status` call, applying the marks it brings → Promise; rejects when it did not get through
  //   now()      the queue, once, now
  //   now(read)  a reading of the caller's own, now (the marks a signal names) → Promise, rejects when it failed;
  //              pass the same function every time: asked again while it runs, it runs once more after it
  //   stop()     the chat closed or changed: nothing waits, nothing is tried again
  // Never two readings at once. A reading that did not get through is tried again after the pauses of a failed read
  // of the sections (LexSection.AGAIN_MS: 1, 2, 5, 10, 20, 30 s, then 30 s again) while the chat is open — the repeat
  // of a failure, not a poll for news; any now() starts the ladder over.
  function look(o) {
    let gen = 0;
    let busy = -1;
    let timer = 0;
    let fails = 0;
    const queue = new Set();
    const failed = new Set();
    const open = () => (typeof o.open === 'function' ? !!o.open() : true);
    const status = () => o.ask();
    const pauses = () => (global.LexSection && Array.isArray(global.LexSection.AGAIN_MS) ? global.LexSection.AGAIN_MS : []);
    const unwait = () => {
      if (!timer) return;
      clearTimeout(timer);
      timer = 0;
      for (const r of failed) queue.add(r);
      failed.clear();
    };
    function again() {
      const list = pauses();
      if (timer || !list.length) return;
      fails += 1;
      timer = setTimeout(() => { timer = 0; for (const r of failed) queue.add(r); failed.clear(); pump(); },
        list[Math.min(fails - 1, list.length - 1)]);
    }
    function pump() {
      if (busy === gen) return;
      const read = queue.values().next().value;
      if (!read) { if (failed.size) again(); else fails = 0; return; }
      queue.delete(read);
      if (!open() || (read === status && !o.alive())) { pump(); return; }
      const g = gen;
      busy = g;
      Promise.resolve()
        .then(read)
        .then(() => { if (g === gen) failed.delete(read); }, () => { if (g === gen) failed.add(read); })
        .then(() => {
          if (busy === g) busy = -1;
          if (g === gen) pump();
        });
    }
    return {
      now(read) {
        unwait();
        fails = 0;
        queue.add(typeof read === 'function' ? read : status);
        pump();
      },
      stop() {
        gen += 1;
        busy = -1;
        clearTimeout(timer);
        timer = 0;
        fails = 0;
        queue.clear();
        failed.clear();
      },
    };
  }

  global.LexDraftBox = { create, windows, place, door, again, isBox, boxesOf, aliveIn, sameMarks, look, newOp, head: headOf, quoteTap,
    pieces: { many: manyHold, going: piecesGoing, atOnce: piecesAtOnce, count: piecesIn, sent: piecesSent, FIELD: SENT_PIECES } };
})(typeof window !== 'undefined' ? window : globalThis);
