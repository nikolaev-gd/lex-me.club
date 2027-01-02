// webchat/wc-thread.js — the message list: what stands in it and how it is drawn. Where the lane stands on the screen is
// wc-lane.js alone (WcLane): this file never writes a scroll (dev-tools/test-lane-scroll.mjs). A change of the lane goes
// through WcLane.change(why, fn); what grows by itself — the words of a stream, a late picture — is heard there, and
// WcLane.why(…) only says whose growth it was.
(function (global) {
  'use strict';

  const { el, toast } = WcUI;
  // A failure kept quiet here tells its place (lex-busy.js, «A failure leaves a trace»).
  const fault = (place, err) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault(place, err); };

  let elThread, elTurns, elEmpty, elJump;
  // Where the reader was before a press on a quote took him to the message (showTurn with back), or null.
  let backTop = null;

  // ── What the hand holds stays, what came is seen (29.12.2026; block 2, 2026-11-18) ─────────────
  // The signals of Gennady's account come in bursts — «profi» every 1–3 s while the bot works — and every one
  // drew the answers of an open order chat again, which took a selection away before ⌘C: «из чата нельзя
  // скопировать вообще ничего». So a redraw waited for the end of a selection, a held mouse, an open menu — with no end:
  // a selection forgotten in a chat held back every message that came into it (28.12.2026, the chat of Polina: the
  // notification came, the list on the left had her words, the open chat did not). Since 03.12.2026 a chat read again
  // changes only what differs (drawTurns), so it needs no waiting: it is drawn at once, and the messages under the hand
  // (LexMessage.heldIn) stay the very nodes they are — what the server says otherwise of them is drawn when they are let
  // go. Only a mouse held down over the feed, or typing in a block of it (LexMessage.isPressed), is waited for: a moment.
  //   key → { fn, idle }: idle — waits till nothing at all is held (LexMessage.isBusy); the last one of each key runs
  const waiting = new Map();
  let freeTimer = null;
  const partOf = (name) => { const M = global.LexMessage; return M && M[name] ? M[name] : null; };
  function busy() { const f = partOf('isBusy'); return !!(elThread && f && f(elThread)); }
  function pressed() { const f = partOf('isPressed'); return !!(elThread && f && f(elThread)); }
  function heldNow() { const f = partOf('heldIn'); return f && elTurns ? f(elTurns) : new Set(); }
  function owe(key, fn) { waiting.set(key, { fn, idle: true }); }
  // What was owed to the chat that leaves is not the next one's.
  function forgetOwed() { for (const key of ['held', 'held-feed', 'end', 'profi-boxes']) waiting.delete(key); }
  function flushWaiting() {
    clearTimeout(freeTimer);
    freeTimer = setTimeout(() => {
      if (!waiting.size) return;
      const down = pressed();
      const any = down || busy();
      const list = [...waiting].filter(([, w]) => !(w.idle ? any : down));
      for (const [key] of list) waiting.delete(key);
      for (const [, w] of list) { try { w.fn(); } catch (e) { console.warn('[wc] redraw:', e && e.message); } }
    }, 150);
  }
  document.addEventListener('selectionchange', () => { if (waiting.size) flushWaiting(); });
  document.addEventListener('lexmessagefree', () => { if (waiting.size) flushWaiting(); });
  let hooks = {};
  // The order chat of the Profi.ru section that is open, or null (lex-profi.js).
  let profiChat = null;
  // The words of every message of this lane are the one body of a message (LexMessage.body, 07.12.2026, «одно тело
  // сообщения»): one parser and one dialect in every kind of chat; a bubble or the whole width is where it stands.
  const BODY = { into: (node, text, opts) => global.LexMessage.body(node, text, opts) };
  // A block of text of an answer is mended in place (В7.81, 28.12.2026) — where there is a mouse: a finger that only
  // scrolls past would call the keyboard up.
  if (global.LexMarkdown && global.matchMedia && global.matchMedia('(hover: hover) and (pointer: fine)').matches) global.LexMarkdown.fields = true;
  // One's own bubble: the one bubble of a chat (lex-message.css .lex-bubble — 16/21, 4·8·5, 15, up to 480 and 86 %),
  // grey — a word to Lex (`is-self`). `.wc-bubble` is the lane's hook only: no size of its own.
  const OWN_BUBBLE = '.wc-bubble.lex-bubble.is-out.is-self';
  // Who keeps a message Lex did not take (wc-app.js): called with the person's turn and why.
  let onUnsent = null;
  // Requests whose chat the person left mid-answer: still read by the page, no longer shown. Each keeps
  // the words its stream has brought and the step it is at, for the return to its chat (reattach).
  const left = new Map();   // requestId → { text, cc, step }
  // The answer the server writes now that the last renderTurns drew as the stream (its follower's
  // request, number, uid, the words and the step it stood at), or null.
  let followedNow = null;
  // The streaming turn, keyed by requestId: {node, bubble, text}. A map rather
  // than one variable because a stopped stream can still deliver a trailing
  // frame after the next one has started.
  const live = new Map();
  // The requests of an edit in place, keyed by requestId: { cut: the old message and what came after it, mine: the
  // new version's question }. Not a word of the answer — they come back (undoEdit).
  const edits = new Map();
  // uid → when the answer of that number ended on this page (ms; the last 50): talkRunning(since) — an answer that ended
  // while a message to the person was written is not read yet. Kept apart from its node: a read of the chat draws it anew.
  const ended = new Map();
  function over(turn) {
    const uid = turn && turn.dataset.uid;
    if (!uid) return;
    ended.set(uid, Date.now());
    if (ended.size > 50) ended.delete(ended.keys().next().value);
  }
  // Every bubble a live voice conversation is writing into, keyed by the
  // server's item_id. A Map and not two variables — see the Voice section.
  const voiceBubbles = new Map();

  const nearBottom = () => WcLane.dist() < 60;

  // ── The service of the lane (the canvas «Служебное ленты», Gennady 29.11.2026) ──────────────────────────────────
  // docs/spec/20-chat.md, «Сообщения»: the floating date, the line «N new messages» where a chat with unread opens, the
  // button «down» with the count of the unread and «@» over it, the bubble «typing», the empty chats of people.
  let elCorner = null, elAt = null, elAtCount = null, elCount = null, elTyping = null;
  // The button «down» stands when the end is farther than this (or there is a place to come back to after a quote).
  // The follow of a printing answer is not this number: it lets go only by a move of the hand (wc-lane.js).
  const DOWN_FAR_PX = 150;
  // The glass bars the lane scrolls under: what is under them is not on the screen.
  function lanePad() {
    const cs = getComputedStyle(elThread);
    return { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 };
  }

  // The unread of a chat where messages come without the person (incoming): a turn that came (data-in) after `since` and
  // has not been half on the screen during this visit. The count lives for the visit: a repaint keeps what was read.
  let visitKey = null;
  let placedKey = null;
  let placedSince = null;   // { key, since } — the moment the line of this showing of the chat was put by
  const seenIds = new Set();
  let seenWatch = null;
  const idOfTurn = (n) => (n.dataset && (n.dataset.uid || n.dataset.at)) || '';
  function sinceMs() {
    const x = incoming && incoming.since ? Date.parse(incoming.since) : NaN;
    return Number.isFinite(x) ? x : null;
  }
  function unreadTurns() {
    const from = sinceMs();
    if (from === null || !elTurns) return [];
    return [...elTurns.children].filter((n) => !n.hidden && n.dataset.in === '1'
      && Date.parse(n.dataset.at || '') > from && !seenIds.has(idOfTurn(n)));
  }
  // A message mentions the owner: the server's mark on it (data-mention="me"), or a name of the owner in its words
  // (hooks.ownerNames, the names the account goes by). No server mark is sent yet (docs/spec/20-chat.md, «Сообщения»).
  function mentionsMe(n) {
    if (n.dataset.mention === 'me' || n.querySelector('[data-mention="me"]')) return true;
    const names = typeof hooks.ownerNames === 'function' ? (hooks.ownerNames() || []) : [];
    if (!names.length) return false;
    const text = [...n.querySelectorAll('.lex-bubble-text')].map((x) => x.textContent || '').join(' ');
    // A whole word, any case, with «@» before it or without: «Геннадий» is not «Геннадию», «Ghenadi» not «Ghenadie».
    return names.some((nm) => nm && new RegExp(`(^|[^\\p{L}\\p{N}_])@?${nm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu').test(text));
  }
  // Read: half of the message on the screen (or half of the screen taken by a long one).
  function watchSeen() {
    if (seenWatch) { seenWatch.disconnect(); seenWatch = null; }
    const list = unreadTurns();
    if (!list.length || typeof IntersectionObserver !== 'function') return;
    const pad = lanePad();
    seenWatch = new IntersectionObserver((seen) => {
      let changed = false;
      for (const e of seen) {
        if (!e.isIntersecting) continue;
        const half = e.intersectionRatio >= 0.5 || (e.rootBounds && e.intersectionRect.height >= e.rootBounds.height * 0.5);
        if (!half) continue;
        seenIds.add(idOfTurn(e.target));
        if (seenWatch) seenWatch.unobserve(e.target);
        changed = true;
      }
      if (changed) paintJump();
    }, { root: elThread, rootMargin: `-${Math.round(pad.top)}px 0px -${Math.round(pad.bottom)}px 0px`, threshold: [0, 0.25, 0.5, 0.75, 1] });
    for (const n of list) seenWatch.observe(n);
  }
  function firstUnreadBelow() {
    const bottom = elThread.getBoundingClientRect().bottom - lanePad().bottom;
    return unreadTurns().find((n) => n.getBoundingClientRect().top > bottom - 20) || null;
  }
  // The corner of the lane: «down» with the count of the unread (a yellow pill over it), «@» over it while an unread
  // message mentions the owner.
  function paintJump() {
    if (!elJump || !elThread) return;
    const un = unreadTurns();
    elJump.hidden = !(backTop !== null || WcLane.dist() > DOWN_FAR_PX);
    if (elCount) {
      elCount.hidden = !un.length;
      elCount.textContent = un.length > 99 ? '99+' : String(un.length);
    }
    const label = backTop !== null ? 'Back to the reply' : un.length ? `Scroll down · ${un.length} unread` : 'Scroll down';
    elJump.setAttribute('aria-label', label);
    elJump.title = label;
    if (elAt) {
      const at = un.filter(mentionsMe);
      elAt.hidden = !at.length;
      if (elAtCount) elAtCount.textContent = String(at.length);
    }
  }
  // Down, or to the first unread below the screen; it stands a little under the top, as a chat opens on it.
  function toUnread(n) { WcLane.toNode(n, { under: 56, smooth: true }); }

  // The floating date: the day line of the day at the top of the screen sticks under the bar (wc-app.css) and goes
  // out (0.2 s) 1 s after the scroll stops; a line that is not stuck stands always. The day lines are siblings in one
  // list, so the stuck ones of the days above stand under it, hidden.
  let daysTimer = null;
  // The next node after a day line that takes a place on the screen (a hidden message has no box).
  function shownAfter(d) {
    let n = d.nextElementSibling;
    while (n && !n.getClientRects().length) n = n.nextElementSibling;
    return n;
  }
  function paintDays(scrolled) {
    if (!elTurns) return;
    const lines = [...elTurns.querySelectorAll(':scope > .lex-msg-day')];
    if (!lines.length) return;
    const top = elThread.getBoundingClientRect().top + lanePad().top;
    let stuck = null;
    for (const d of lines) {
      const r = d.getBoundingClientRect();
      // Stuck: the line stands at the top and the first message of its day has gone up under it. Measured by what
      // follows the line, not by what is before it: the first line of the chat has nothing before it, and it stuck
      // for good over the words of the next days (29.11.2026).
      const after = shownAfter(d);
      const on = !!after && after.getBoundingClientRect().top < r.bottom - 1 && r.top - top < 12;
      d.classList.toggle('is-stuck', on);
      d.classList.remove('is-under');
      if (on) { if (stuck) stuck.classList.add('is-under'); stuck = d; }
    }
    // The next day comes up under the stuck one: it gives way.
    if (stuck) {
      const next = lines[lines.indexOf(stuck) + 1];
      if (next && next.getBoundingClientRect().top < stuck.getBoundingClientRect().bottom + 4) stuck.classList.add('is-under');
    }
    if (scrolled) for (const d of lines) d.classList.remove('is-faded');
    clearTimeout(daysTimer);
    daysTimer = setTimeout(() => {
      for (const d of elTurns.querySelectorAll(':scope > .lex-msg-day.is-stuck')) d.classList.add('is-faded');
    }, 1000);
  }

  // «Typing»: who of the chat writes or records now — [{ name, act: 'typing' | 'voice' }] — the bubble with the three
  // dots under the last message, the names small by it in a group; the words go to the head (WcHeader.setLive).
  let typing = [];
  function typingWords(list, group) {
    if (!list.length) return '';
    if (!group) return list[0].act === 'voice' ? 'recording a voice message…' : 'typing…';
    if (list.length === 1) return `${list[0].name} ${list[0].act === 'voice' ? 'is recording a voice message…' : 'is typing…'}`;
    if (list.length === 2) return `${list[0].name} and ${list[1].name} are typing…`;
    return `${list.length} people are typing…`;
  }
  function paintTyping() {
    const group = !!(profiChat && profiChat.data && profiChat.data.kind === 'group');
    if (global.WcHeader && WcHeader.setLive) WcHeader.setLive(typingWords(typing, group));
    if (elTyping) WcLane.change('typing', () => drawTyping(group));
  }
  // The same «typing» again (its signal comes every few seconds while the person writes) leaves the bubble as it stands:
  // its dots go on without a start over (03.12.2026, «без скачков»).
  let typingSig = '';
  function drawTyping(group) {
    const sig = typing.length ? JSON.stringify([group, typing]) : '';
    if (sig === typingSig && elTyping.hidden === !typing.length) return;
    typingSig = sig;
    elTyping.replaceChildren();
    elTyping.hidden = !typing.length;
    if (!typing.length) return;
    const bub = el('.wc-typing-bubble', {}, []);
    if (typing.length === 1 && typing[0].act === 'voice') {
      bub.classList.add('is-voice');
      bub.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
    } else for (let i = 0; i < 3; i++) bub.appendChild(el('i', {}, []));
    elTyping.appendChild(bub);
    if (group) elTyping.appendChild(el('small.wc-typing-names', {}, [typing.map((x) => x.name).join(', ')]));
    elTyping.setAttribute('aria-label', typingWords(typing, group));
  }

  // A change of the model in the chat with the model: a thin line before the question whose answer came from another
  // model than the answer before it (the model of an answer is on its turn, data-model).
  function paintModelLines() {
    if (!elTurns) return;
    const want = [];
    if (!profiChat && !incoming && global.LexMessage && LexMessage.notice) {
      const label = (id) => (global.LexAnswerRow && LexAnswerRow.modelLabel ? LexAnswerRow.modelLabel(id) : '') || id;
      let before = null;
      for (const a of [...elTurns.querySelectorAll(':scope > .wc-turn-assistant[data-model]')]) {
        const m = String(a.dataset.model || '').split(':')[0];
        if (!m) continue;
        if (before && m !== before) {
          let q = a.previousElementSibling;
          while (q && !q.classList.contains('wc-turn-user') && !q.classList.contains('wc-turn-assistant')) q = q.previousElementSibling;
          want.push({ at: q && q.classList.contains('wc-turn-user') ? q : a, text: `Model changed to ${label(a.dataset.model)}` });
        }
        before = m;
      }
    }
    const stand = [...elTurns.querySelectorAll(':scope > .wc-model-line')];
    if (stand.length === want.length && want.every((w, i) => stand[i].nextElementSibling === w.at && stand[i]._lexText === w.text)) return;
    for (const n of stand) n.remove();
    for (const w of want) {
      const line = LexMessage.notice({ line: true, text: w.text });
      line.classList.add('wc-model-line');
      line._lexText = w.text;
      elTurns.insertBefore(line, w.at);
    }
  }

  // The empty chat: of a person — a card in the middle (the photo or the letter 64, the name, the messenger, one line
  // of words); of a group — the same with the mark of a group; of the model — the mark of Lex 48 and a greeting by the
  // time of day. No buttons (Gennady 29.11.2026: a text goes to a person by a hold of the send button, as always).
  function paintEmpty() {
    if (!elEmpty) return;
    const logo = document.getElementById('wc-empty-logo');
    let card = elEmpty.querySelector(':scope > .wc-empty-card');
    let hi = elEmpty.querySelector(':scope > .wc-empty-hi');
    const data = profiChat && profiChat.data;
    const people = !!(data && (data.kind === 'person' || data.kind === 'group') && typeof profiChat.bar === 'function');
    if (logo) logo.hidden = people;
    if (!people) {
      if (card) card.remove();
      if (profiChat) { if (hi) hi.remove(); return; }
      if (!hi) { hi = el('.wc-empty-hi', {}, []); elEmpty.appendChild(hi); }
      const h = new Date().getHours();
      const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
      const name = typeof hooks.ownerName === 'function' ? String(hooks.ownerName() || '').trim() : '';
      hi.textContent = name ? `${part}, ${name}` : part;
      return;
    }
    if (hi) hi.remove();
    if (card) card.remove();
    const group = data.kind === 'group';
    let face = null;
    let line = '';
    try {
      const b = profiChat.bar();
      face = b && b.person ? b.person.querySelector('.lex-avatar') : null;
      const ch = b && b.person ? b.person.querySelector('.lex-profi-person-channel') : null;
      line = ch ? ch.textContent : '';
    } catch (_) { /* the head of the chat is the chat's own */ }
    const name = String(data.client || data.title || '').trim() || (group ? 'Group' : 'Chat');
    if (group) {
      face = el('.wc-empty-group', {}, []);
      face.innerHTML = '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><circle cx="9" cy="9" r="3.2"/><path d="M3.5 19c.7-3 2.8-4.6 5.5-4.6s4.8 1.6 5.5 4.6"/><circle cx="17" cy="10" r="2.6"/><path d="M16 14.6c2.3.1 3.9 1.5 4.5 4.4"/></svg>';
      const n = Number(data.members);
      line = Number.isFinite(n) && n > 0 ? `Group · ${n} member${n === 1 ? '' : 's'}` : (line || 'Group');
    } else {
      if (!face && global.LexMessage && LexMessage.avatar) face = LexMessage.avatar(name);
      if (data.handle) line = `${line ? `${line} · ` : ''}@${String(data.handle).replace(/^@/, '')}`;
    }
    const first = name.split(/\s+/)[0];
    card = el('.wc-empty-card', {}, []);
    if (face) card.appendChild(group ? face : el('.wc-empty-face', {}, [face]));
    card.append(el('.wc-empty-name', {}, [name]));
    if (line) card.append(el('.wc-empty-where', {}, [line]));
    card.append(el('p.wc-empty-line', {}, [`No messages here yet. Hold the send button to write to ${group ? 'the group' : first}.`]));
    elEmpty.appendChild(card);
  }

  // The one place "is this chat empty?" is decided — so it is also the one
  // place that tells the header, whose new-chat handle only exists while the
  // current chat has something in it. Anything that adds or clears turns goes
  // through here, which is why the handle cannot drift out of step.
  function setEmpty(isEmpty) {
    elEmpty.hidden = !isEmpty;
    if (isEmpty) paintEmpty();
    if (global.WcHeader && WcHeader.setHasContent) WcHeader.setHasContent(!isEmpty);
    // The main page of the people stands in place of an empty thread (wc-app.js paintHome): it gives way to the first
    // word and comes back with the empty one.
    if (hooks && typeof hooks.onEmpty === 'function') hooks.onEmpty(isEmpty);
  }

  // ── The menu of a message ────────────────────────────────────────────────
  // One for every chat and every surface (lex-message.js, attachMenu, block 2 of 2026-11-18): the right
  // button of a mouse, a finger held 480 ms, the key of the menu, «⋯» of the row under the message for a mouse. A mouse
  // held on the words selects them — in one's own message too.

  // Текст ЭТОГО хода как его написал человек. Нарезка на слова кладёт на
  // пузырь исходник (`lexSrc`) и дальше спрашивать надо его, а не то, что
  // читается из узлов: между кусками нарезка ставит РОВНО один пробел, и
  // сообщение с двойным пробелом или отступом вернулось бы из textContent
  // подправленным. Пузырь без нарезки исходника не несёт — тогда textContent и
  // есть исходник.
  function userText(bubble) {
    const src = bubble && bubble.dataset ? bubble.dataset.lexSrc : null;
    if (src != null) return src;
    // The words as they were written: the body draws them as typed (LexMessage.body, format 'plain'), the source rides on it.
    const own = bubble && bubble.dataset ? bubble.dataset.text : null;
    return (own != null) ? own : ((bubble && bubble.textContent) || '');
  }

  // ── Ход ЗАГОТОВКИ в ленте ────────────────────────────────────────────────
  // Вопрос, заданный заготовкой, — обычный вопрос беседы. «Edit» у него есть:
  // текст ложится в поле, а пилюля той же заготовки подсвечивается, и
  // отправка уходит через неё (wc-app.js editTurn). Слот заготовки — на узле.
  // Под ОТВЕТОМ заготовки строка та же, что под любым ответом: переспрос
  // сервер отправит той же заготовкой сам.
  // The menu of one's own message (block 2, 2026-11-18): the common menu of a message (LexMessage.attachMenu) —
  // Copy, Select, and Edit where it was before (an order chat has no second version of a message).
  // Edit of one's own message — the same from its menu and from the pencil of its row.
  // У хода заготовки правится только фраза: строку заготовки править
  // нельзя, она встаёт сама при отправке через ту же пилюлю.
  // In a chat of a person (19.11.2026) too: the words go back into the field and the next send is a new word to Lex or,
  // by a hold of the arrow, to the person. A chat of a person has no presets and no chosen words: no slot, no source.
  // Edit in place (chat_edit_in_place.sql, 23.11.2026): a message the server lists as `editable` — the arrow makes a
  // new version of it, its answer is written anew in its place (wc-app.js editTurn → sendEdit).
  function editUser(bubble, opts) {
    const turn = bubble.closest('.wc-turn-user');
    const uid = (turn && turn.dataset.uid) || null;
    return hooks.onEdit && hooks.onEdit(
      (bubble.dataset.editText != null) ? bubble.dataset.editText : userText(bubble),
      profiChat ? null : ((opts && opts.presetSlot) || null),
      profiChat ? null : uid,
      { inPlace: !!(uid && turn && turn.dataset.editable === '1'), uid });
  }
  function userMessageMenu(bubble, opts, row) {
    const turnOf = () => bubble.closest('.wc-turn-user');
    global.LexMessage.attachMenu(bubble, {
      side: 'out',
      text: () => userText(bubble),
      at: () => { const t = turnOf(); return (t && t.dataset.at) || null; },
      host: elTurns,
      // «⋯» — the last button of the row under the message (В7.78), not a circle beside the bubble.
      row: row || null,
      edit: () => editUser(bubble, opts),
      // «Send to … now» (19.11.2026): in a chat with a person behind it (an order, a person of a folder) a word to
      // Lex that was meant for him goes to him as it stands, at once, without the model — the first item of the
      // menu of the arrow of the field (profiChat.sendNow). The answer of Lex to it, still being written, stops.
      items: () => {
        // A message waiting behind the answer (chat_queue.sql): Delete takes it out of the queue until the turn reads it.
        const waiting = turnOf();
        if (waiting && waiting.classList.contains('is-waiting') && !waiting.classList.contains('is-answered') && waiting.dataset.op && hooks.onDropQueued) {
          return [{ label: 'Delete', icon: 'trash', danger: true, run: () => hooks.onDropQueued(waiting.dataset.op) }];
        }
        const go = profiChat && typeof profiChat.sendNow === 'function' ? profiChat.sendNow(userText(bubble)) : null;
        if (!go) return [];
        return [{
          label: go.label,
          icon: go.icon,
          run: () => {
            const next = (turnOf() || {}).nextElementSibling;
            if (next && next.classList.contains('is-streaming') && hooks.onStopCurrent) hooks.onStopCurrent();
            return go.run();
          },
        }];
      },
    });
  }

  // Пузырь хода заготовки: строка, пустая строка, фраза — так, как вопрос видит
  // учитель на следующих ходах (решение владельца 2026-09-22). Замену
  // присылает сервер; правило разбора общее с расширением (lex-word-pick.js).
  function presetParts(later) {
    const WP = global.LexWordPick;
    return (later && WP && typeof WP.splitPresetLater === 'function') ? WP.splitPresetLater(later) : null;
  }

  // ── Отдельный разговор заготовки: подпись над вопросом ──────────────────
  // Ход заготовки в режиме «отдельный разговор» учитель не видит никогда. Над
  // вопросом — строка «The teacher doesn't see this» с перечёркнутым глазом, на
  // узлах вопроса и ответа — ключ беседы заготовки (по нему «заново» идёт в её
  // беседу). Тот же вид, что в расширении (chat-surface.js markApartBubble).
  const APART_EYE = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" '
    + 'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M3 3l18 18"/><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8"/>'
    + '<path d="M9.9 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7a13 13 0 0 1-3.2 4.3"/>'
    + '<path d="M6.6 6.6C4.2 8 2.6 10.2 2 12c1 2.5 5 7 10 7a9.6 9.6 0 0 0 5.4-1.6"/></svg>';
  function markApart(turn, key) {
    if (!turn) return;
    turn.classList.add('wc-turn-apart');
    if (key) turn.dataset.threadKey = String(key);
    if (!turn.classList.contains('wc-turn-user')) return;
    const box = turn.firstElementChild || turn;
    if (box.querySelector(':scope > .wc-apart-note')) return;
    const note = el('.wc-apart-note');
    note.setAttribute('role', 'note');
    note.title = 'A separate conversation with this preset: its own history in this chat. Lex never sees it — neither in text nor in voice.';
    note.innerHTML = APART_EYE;
    note.append(el('span', { text: "Lex doesn't see this" }));
    box.prepend(note);
  }
  function unmarkApart(turn) {
    if (!turn) return;
    turn.classList.remove('wc-turn-apart');
    delete turn.dataset.threadKey;
    const note = turn.querySelector('.wc-apart-note');
    if (note) note.remove();
  }
  // Пузырь вопроса перерисовывается заменой узла (строка заготовки, материал)
  // — подпись и ключ переезжают на новый узел.
  function carryApart(from, to) {
    if (from && to && from.classList.contains('wc-turn-apart')) markApart(to, from.dataset.threadKey || null);
  }
  // A bubble of one's own the server says otherwise (the version of a preset, of «translate»; 03.12.2026, wave 2 item 2): the
  // node on the screen takes the fresh drawing in place (LexMessage.morph) — its place, its time and price stay.
  function intoUserTurn(old, node) {
    if (old.dataset.uid) node.dataset.uid = old.dataset.uid;
    if (old.dataset.at) node.dataset.at = old.dataset.at;
    carryApart(old, node);
    const M = global.LexMessage;
    const n = M && M.morph ? M.morph(old, node, { own: ['wc-turn-apart'] }) : (old.replaceWith(node), node);
    paintQuestionTime(n);
    if (lastMoney && n.dataset.uid) drawPrices([n], lastMoney);
  }

  // The files a drawn turn carries (userTurn keeps them on its node).
  function filesOfNode(node) {
    const f = node && node.querySelector('.lex-files[data-files]');
    try { return f ? JSON.parse(f.dataset.files) : null; } catch (_) { return null; }
  }

  // ── The earlier history (the system of loading, 27.11.2026) ──────────────────────────────────────────────────
  // How far from its top the earlier history of the server is asked for: a screen, so it stands before the reader is there.
  const EARLIER_PX = 900;
  function earlierPlace(more) {
    const old = elTurns.querySelector(':scope > .wc-earlier');
    // The place that stands stays (nothing of it is drawn again by a new message); its history is the chat's as it is now.
    if (old && !old.childElementCount) { old._lexMore = more; return old; }
    const place = el('.wc-earlier', {}, []);
    // The search in the chat reads the earlier pages itself (WcThread.loadEarlier).
    place._lexMore = more;
    let busy = false;
    const load = () => {
      // What was read already is drawn first (fillAbove).
      if (busy || !place.isConnected || held.length) return;
      busy = true;
      const K = global.LexSkeleton;
      const wait = K ? K.ladder(place, {
        skeleton: () => K.bubbles(3),
        put: (n) => WcLane.change('earlier', () => place.append(n)),
        empty: (why) => {
          const S = global.LexSection;
          if (!S || !S.emptyState) return null;
          return S.emptyState({ section: 'agents', title: why === 'offline' ? 'No network' : 'Not loaded',
            line: why === 'offline' ? 'It loads when the network is back.' : 'The earlier messages did not come.',
            action: { label: 'Retry', onClick: () => { if (wait) wait.stop(); busy = false; load(); } } });
        },
      }) : null;
      Promise.resolve().then(() => place._lexMore()).then(
        () => { if (wait) wait.stop(); busy = false; },
        () => { if (wait) wait.fail(); });
    };
    place._lexLoad = load;
    if (typeof IntersectionObserver === 'function') {
      const watch = new IntersectionObserver((seen) => {
        if (seen.some((x) => x.isIntersecting)) load();
      }, { root: elThread, rootMargin: `${EARLIER_PX}px 0px 0px 0px` });
      watch.observe(place);
    }
    return place;
  }

  // A picture of one's own message: an address, or { src, width, height } (the strip knows the size at the press, the
  // server's record keeps it). With the size its place is its own from the first frame — 220 at most each way, the
  // ratio kept (wc-app.css, .wc-turn-images img) — so nothing under it moves as the picture is decoded or comes back
  // from the server (27.11.2026). The size rides on the node for a bubble drawn again (setLastUserPreset).
  const TURN_IMAGE_MAX = 220;
  function turnImage(x) {
    const p = typeof x === 'string' ? { src: x } : x;
    if (!p || !p.src) return null;
    const img = el('img', { src: p.src, alt: '' });
    const w = Number(p.width) || 0;
    const h = Number(p.height) || 0;
    if (w > 0 && h > 0) {
      const k = Math.min(1, TURN_IMAGE_MAX / w, TURN_IMAGE_MAX / h);
      img.width = Math.max(1, Math.round(w * k));
      img.height = Math.max(1, Math.round(h * k));
      img.style.aspectRatio = `${w} / ${h}`;
      img.dataset.w = String(w);
      img.dataset.h = String(h);
    }
    return img;
  }
  const imagesOfNode = (node) => [...node.querySelectorAll('.wc-turn-images img')]
    .map((i) => ({ src: i.src, width: Number(i.dataset.w) || 0, height: Number(i.dataset.h) || 0 })).filter((p) => p.src);

  // The pictures of a message from its records in the bucket ({kind: 'image', path, width, height}) → [{src, width,
  // height}] for userTurn; a picture the bucket does not give is left out.
  async function picturesOf(atts) {
    const out = [];
    for (const a of Array.isArray(atts) ? atts : []) {
      if (!a || a.kind !== 'image' || !a.path || !global.WcAttach) continue;
      const src = await global.WcAttach.url(null, a.path).catch(() => null);
      if (src) out.push({ src, width: Number(a.width) || 0, height: Number(a.height) || 0 });
    }
    return out;
  }
  async function withPictures(node, q, atts) {
    const images = await picturesOf(atts);
    if (!images.length || !node.isConnected) return;
    WcLane.change('took', () => {
      const fresh = userTurn(String(q.text || ''), images, { files: global.LexFileAttach ? global.LexFileAttach.filesOf(atts) : [] });
      for (const k of ['op', 'uid', 'at']) if (node.dataset[k]) fresh.dataset[k] = node.dataset[k];
      node.replaceWith(fresh);
      paintQuestionTime(fresh);
      syncFeet();
    });
  }

  function userTurn(text, images, opts) {
    const bubble = el(OWN_BUBBLE);
    // Its words are the one body of a message as typed (format 'plain', 08.12.2026): every mark stays a sign — the stars
    // a dictation puts for a swear word are not bold — and the links, dates and every line break are found the same way.
    bubble.dataset.text = String(text == null ? '' : text);
    const words = global.LexMessage.body(el('.lex-bubble-text'), bubble.dataset.text, { format: 'plain' });
    // Long words fold by their lines (Show more, В7.82; Gennady 14.12.2026: «мои сообщения часто очень длинные»): the
    // word on a line of its own under them — the time is in the row under the bubble. Kept open by the words.
    const M = global.LexMessage;
    bubble.append(M.readMore && M.mayFold && M.mayFold(bubble.dataset.text)
      ? M.readMore(words, { key: `own:${bubble.dataset.text}` }) : words);
    if (opts && typeof opts.editText === 'string') bubble.dataset.editText = opts.editText;
    // Пузырь «translate» из выбранного материала (решение владельца
    // 2026-09-25): материал красным, пустая строка, допечатанное — без строки
    // заготовки. Части присылает сервер; «Edit» правит допечатанное.
    const pick = (opts && typeof opts.pick === 'string' && opts.pick && global.LexWordPick) ? opts.pick : '';
    if (pick) {
      const rest = typeof opts.rest === 'string' ? opts.rest : '';
      global.LexWordPick.paintPickBubble(bubble, pick, rest);
      bubble.dataset.lexPick = pick;
      bubble.dataset.lexRest = rest;
      bubble.dataset.editText = rest;
    }
    // Ход человека приходит текстом целиком, поэтому режется сразу — ждать
    // тут нечего. `ready` кладёт на пузырь исходник даже при выключенном
    // режиме: включение посреди беседы иначе нашло бы пузыри без исходника и
    // не смогло бы потом снять с них нарезку.
    if (global.WcWordPick) WcWordPick.ready(bubble, text, pick ? 'pick' : 'plain');
    const parts = [];
    if (images && images.length) {
      // The pictures one sends to the model (the board «Вложения», 29.11.2026): squares 96 over the bubble at the right,
      // a press opens the viewer (LexMessage.tiles, В7.21). The size of each rides on its picture (imagesOfNode).
      const shots = images.map((x) => (typeof x === 'string' ? { src: x } : x)).filter((p) => p && p.src);
      if (global.LexMessage && LexMessage.tiles && shots.length) {
        const strip = LexMessage.tiles(shots, { who: 'You' });
        strip.classList.add('wc-turn-images');
        strip.querySelectorAll('img').forEach((img, i) => {
          if (shots[i].width > 0 && shots[i].height > 0) { img.dataset.w = String(shots[i].width); img.dataset.h = String(shots[i].height); }
        });
        parts.push(strip);
      } else parts.push(el('.wc-turn-images', {}, images.map(turnImage).filter(Boolean)));
    }
    // Files of the message (2026-11-17): the cards of В7.21 over the bubble, at the right edge; a
    // press opens the file (an address of an hour from the storage, LexFileAttach.webIo).
    const fileList = (opts && Array.isArray(opts.files)) ? opts.files : [];
    const filesNode = fileList.length && global.LexMessage && global.LexFileAttach
      ? global.LexMessage.files(fileList, global.LexFileAttach.webIo, { free: true }) : null;
    if (filesNode) {
      parts.push(filesNode);
      // Kept on the node: a bubble drawn again (a preset's line, a pick) keeps its files.
      try { parts[parts.length - 1].dataset.files = JSON.stringify(fileList); } catch (err) { fault('feed: the files kept on the bubble', err); }
    }
    // A picture or a file without words is a message without a bubble (as in Telegram).
    if (String(text || '').trim() || !parts.length) parts.push(bubble);
    // The row of actions under one's own message (23.11.2026, as in claude.ai; В7.78): the time, Edit, Copy, «⋯» —
    // under the bubble at its right edge, seen with the mouse over the message (or after a touch of it); its place
    // is always kept, so the lane never jumps. The time is put by syncFeet (the turn gets its moment after it is drawn).
    const row = questionRow(bubble, opts);
    const foot = el('.wc-turn-foot.wc-turn-foot-question', {}, [row]);
    // Меню висит на ПУЗЫРЕ, а не на всей строке: строка тянется во всю ширину
    // ленты, и удержание в пустоте справа от короткого «hi» открывало бы меню
    // ниоткуда.
    userMessageMenu(bubble, opts, row);
    const turn = el('.wc-turn.wc-turn-user', {}, [el('div', {}, parts), foot]);
    turn._lexDrawnAt = Date.now();
    if (opts && opts.presetSlot) turn.dataset.presetSlot = String(opts.presetSlot);
    return turn;
  }

  // The switcher of the versions of one's own message (‹ 1 / 2 ›), the common part of the extension
  // (LexAnswerRow.setVersions): under the bubble, at its right edge. It stands where the edit goes in place (the
  // server's `editable`): in a chat with a person the versions of a word stop switching once he wrote after it.
  // A press asks the window for the other version (hooks.onSwitchVersion); while an answer is written it waits.
  function paintVersions(node, t) {
    const v = t && t.versions;
    if (!v || v.total < 2 || t.editable !== true || !global.LexAnswerRow || !global.LexAnswerRow.setVersions) return;
    // In the row of actions under the message (В7.78), which then stays shown (wc-app.css, .has-flip); a line of its
    // own only where the message has no row.
    const own = node.querySelector(':scope > .wc-turn-foot > .lex-answer-row');
    const row = own || el('.lex-answer-row.wc-user-versions');
    const go = (step) => {
      const uid = v.uids[v.idx - 1 + step];
      if (!uid || busyNow() || !hooks.onSwitchVersion) return;
      hooks.onSwitchVersion(uid, String(t.uid || ''));
    };
    global.LexAnswerRow.setVersions(row, {
      idx: v.idx, total: v.total,
      onPrev: () => go(-1), onNext: () => go(+1),
      prevTitle: 'Previous version', nextTitle: 'Next version',
    });
    // On the row of the message, not in its `> div`: in a chat with a person that div is the bubble itself
    // (lex-profi.js, dress). The row takes the whole width under the bubble (wc-app.css, .has-versions).
    node.classList.add('has-versions');
    if (!own) node.append(row);
  }
  const busyNow = () => live.size > 0;

  // Строка под ответом — общий модуль с расширением (lex-answer-row.js): в каждом
  // чате Lex — копирование, «⋯» и цена разработчику (решение Геннадия 09.12.2026;
  // syncFeet ниже).
  function answerRow(getText, bubbleOf) {
    return global.LexAnswerRow.create({
      getText,
      // The formatted answer and the plain one without the marks of Markdown (block 2, 2026-11-18).
      copy: bubbleOf ? () => copyAnswer(bubbleOf()) : null,
      copyLabel: 'Copy',
      onCopied: (ok) => {
        // The tick stands on the button itself. Clipboard is permissioned and can simply refuse (an insecure
        // origin, a shell that has not granted it): say so instead of failing mutely.
        if (!ok) toast('The browser refused clipboard access', { error: true });
      },
    });
  }
  const copyAnswer = (bubble) => global.LexMessage.copyText(global.LexMessage.plainOf(bubble), global.LexMessage.htmlOf(bubble));
  // The row under one's own message: Copy — its words as they were written; Edit — the same as Edit of its menu.
  function questionRow(bubble, opts) {
    const row = global.LexAnswerRow.create({
      getText: () => userText(bubble),
      copyLabel: 'Copy',
      onCopied: (ok) => { if (!ok) toast('The browser refused clipboard access', { error: true }); },
    });
    if (hooks.onEdit) global.LexAnswerRow.setEdit(row, { title: 'Edit', onClick: () => editUser(bubble, opts) });
    return row;
  }
  // The time in the row of one's own message: «21:08»; another day — «Yesterday, 21:08», «November 12, 21:08».
  function rowTime(at) {
    const M = global.LexMessage;
    if (!at || !M) return { text: '', title: '' };
    const time = M.timeOf(at);
    const day = M.dayOf(at);
    const d = new Date(at);
    return {
      text: !time ? '' : (!day || day === 'Today') ? time : day + ', ' + time,
      title: Number.isFinite(d.getTime()) ? d.toLocaleString() : '',
    };
  }
  // The menu of a model's answer, of a news and of a record (block 2): on the turn, the words are its bubble — a
  // bubble is drawn again on every frame of an answer, the turn stays.
  function answerMenu(turn, bubble, o) {
    global.LexMessage.attachMenu(turn, Object.assign({
      body: bubble,
      text: () => global.LexMessage.plainOf(bubble),
      html: () => global.LexMessage.htmlOf(bubble),
      who: () => 'Lex',
      at: () => turn.dataset.at || null,
      host: elTurns,
      select: true,   // a finger held on an answer selects its words (LexMessage.attachMenu, the kind «answer»)
    }, o || {}));
  }

  // The first message of a news chat: words of the letter, not a teacher's
  // answer. The one body with the role of a letter (only its bold, links and points are marks); the row under it — Copy and «⋯» only: no model
  // wrote it, so there is nothing to repeat with another model. Under it
  // «Обсуждение с Lex»: the talk with the model starts there (ios/Lex/STANDARD.md В7.32).
  // The first message of a news: the article (В7.32, the board A, 15.12.2026) — its head over it (the title, the lead, the
  // pictures), its text in its own look (LexNews.renderText → LexMessage.newsArticleText), never the body of an answer. The
  // head takes the node of the text (lexBind): the switch EN/RU and a translation that came put other words there.
  function newsTurn(text, head) {
    const bubble = el('.wc-bubble.wc-news-text');
    const words = global.LexNews.renderText(bubble, text);
    const talk = global.LexNews.talkLine ? global.LexNews.talkLine() : null;
    const foot = el('.wc-turn-foot', {}, [answerRow(() => turn.dataset.raw || '', () => bubble)]);
    const turn = el('.wc-turn.wc-turn-assistant.wc-turn-news', {}, [head, bubble, foot, talk]);
    turn.dataset.raw = text || '';
    // A news: its words without the line of its source; Copy link — the address of the source (the last link: «[Source]»
    // of a letter, «Источник: [3DNews](…)» of a site).
    const links = [...String(text || '').matchAll(/\]\((https?:[^)\s]+)\)/g)];
    const source = links.length ? links[links.length - 1][1] : null;
    answerMenu(turn, bubble, { html: null, who: () => 'News', link: source ? () => source : null,
      row: () => foot.querySelector(':scope > .lex-answer-row') });
    if (words && global.WcWordPick) WcWordPick.ready(bubble, words, 'news');
    if (head && head.lexBind) head.lexBind(bubble);
    return { turn, bubble };
  }

  function assistantTurn(text) {
    const bubble = el('.wc-bubble');
    // The parts of the turn between its words (вариант A, 16.12.2026: words — a fold of steps — words): every drawing of
    // the words leaves their places (lex-markdown.js slots), the work of the answer puts its folds and its plan in them.
    bubble.__lexSlots = {
      at: (src) => { const w = bubble.parentNode && works.get(bubble.parentNode); return w && w.slotsAt ? w.slotsAt(src.length) : []; },
      mount: (n) => { const w = bubble.parentNode && works.get(bubble.parentNode); if (w && w.mount) w.mount(n); },
    };
    if (text) BODY.into(bubble, text);
    const foot = el('.wc-turn-foot', {}, [answerRow(() => turn.dataset.raw || '', () => turn.querySelector('.wc-bubble'))]);
    const turn = el('.wc-turn.wc-turn-assistant', {}, [bubble, foot]);
    turn.dataset.raw = text || '';
    // «⋯» of the answer — the last button of its row (В7.78); a voice answer has no row, so no «⋯» either.
    answerMenu(turn, bubble, { row: () => turn.querySelector(':scope > .wc-turn-foot > .lex-answer-row') });
    // Готовый ответ (история, реплей) режется сразу; пустой — это открытый
    // поток, его режет done() по концу. Резать во время потока бессмысленно по
    // построению: BODY.into на каждом кадре кладёт новую отрисовку поверх
    // пузыря (lex-markdown.js morph) и снимает нарезку предыдущего кадра.
    if (text && global.WcWordPick) WcWordPick.ready(bubble, text, 'markdown');
    return { turn, bubble, foot };
  }

  // An entry of a feed of Extended Mind: the common message of lex-message.js — the name
  // in bold and the time, the text under them. A record of «Разбор» and «Обращения к базе»
  // is drawn from the view the server built of its data (em_entry). A question of the database
  // is drawn by the feed of questions (paintQuestions below); here it would stand as its words.
  // The feed «Разбор» (2026-11-14): its tab — 'people', 'work' or 'all' (null — another chat), the
  // records unfolded by a press (they stay so when the database extends them), the newest data of
  // every record by its uid (a press repaints from it), the press on «База задала тебе вопрос».
  let emLane = null;
  const emOpenUids = new Set();
  const emTurnsByUid = new Map();
  let emQuestionHook = null;
  const laneShows = (lane) => !emLane || emLane === 'all' || !lane || lane === emLane;
  // A record of «Разбор» drawn again in its place: a press folded or unfolded it.
  function repaintEm(t) {
    const old = [...elTurns.querySelectorAll('.wc-turn-em[data-uid]')].find((n) => n.dataset.uid === String(t.uid));
    if (old) old.replaceWith(global.LexMessage.cell(t, { chat: profiChat }));
  }
  function emEntryTurn(t) {
    if (t.origin === 'em_status') {
      const line = el('.wc-em-status', {}, []);
      line.textContent = t.text || '';
      const turn = el('.wc-turn.wc-turn-em.wc-turn-em-status', {}, [line]);
      if (t.uid) turn.dataset.uid = String(t.uid);
      if (t.authoredAt) turn.dataset.at = t.authoredAt;
      return turn;
    }
    const v = t.origin === 'em_question' ? t.emView : null;
    let msg;
    const look = t.emEntry && t.origin !== 'em_question' && t.emEntry.lane ? t.emEntry : null;
    if (look) {
      const uid = String(t.uid || '');
      if (uid) emTurnsByUid.set(uid, t);
      msg = global.LexMessage.entry(look, t.authoredAt, {
        open: emOpenUids.has(uid),
        onToggle: () => {
          if (emOpenUids.has(uid)) emOpenUids.delete(uid); else emOpenUids.add(uid);
          repaintEm(emTurnsByUid.get(uid) || t);
        },
        onQuestion: (asked) => { if (emQuestionHook) emQuestionHook(asked); },
      });
    } else if (t.emEntry && t.origin !== 'em_question') {
      msg = global.LexMessage.entry(t.emEntry, t.authoredAt);
      msg.classList.add('wc-em-text');
    } else {
      msg = global.LexMessage.message({ name: 'Extended Mind', at: t.authoredAt, text: (v && v.text) || t.text || '', cls: 'wc-em-text' });
    }
    const turn = el('.wc-turn.wc-turn-em', {}, [msg]);
    if (t.uid) turn.dataset.uid = String(t.uid);
    if (t.authoredAt) turn.dataset.at = t.authoredAt;
    turn.dataset.in = '1';
    global.LexMessage.attachMenu(msg, {
      text: () => global.LexMessage.plainOf(msg),
      who: () => (look && look.title) || 'Extended Mind',
      at: () => t.authoredAt || null,
      host: elTurns,
      select: true,   // a record of the feed is words with no plate: a finger selects them (the kind «answer»)
    });
    if (look) {
      turn.dataset.lane = look.lane;
      turn.hidden = !laneShows(look.lane);
    }
    return turn;
  }

  // A chat where messages come without the person (a feed, a question, an order chat): day
  // lines and the «Новые» line over the first message that came after `since` — the moment
  // the chat was last open (lex_chat_seen). null — an ordinary chat, no lines.
  let incoming = null;
  // The lines stand already (nothing of them changed): they are not drawn again.
  function remark() {
    if (!global.LexMessage) return;
    if (!incoming) { for (const n of elTurns.querySelectorAll(':scope > .lex-msg-day, :scope > .lex-msg-new:not(.is-answer)')) n.remove(); return; }
    if (!linesStand(incoming.since)) global.LexMessage.mark(elTurns, incoming.since);
  }
  // Would LexMessage.mark put the same lines at the same places? Read as it walks: a day line over the first shown message
  // of every day, «N new messages» over the first one that came after `since`.
  function linesStand(since) {
    const from = since ? new Date(since) : null;
    const fromMs = from && Number.isFinite(from.getTime()) ? from.getTime() : null;
    let unread = 0;
    if (fromMs !== null) for (const n of elTurns.children) if (!n.hidden && n.dataset.in === '1' && Date.parse(n.dataset.at || '') > fromMs) unread += 1;
    let newDone = fromMs === null;
    let day = null;
    let dayLine = null;
    let newLine = null;
    for (const n of elTurns.children) {
      if (n.classList.contains('lex-msg-day')) { if (dayLine || newLine) return false; dayLine = n; continue; }
      if (n.classList.contains('is-answer')) continue;   // the line over an answer not read (answerCheck)
      if (n.classList.contains('lex-msg-new')) { if (newLine) return false; newLine = n; continue; }
      if (n.hidden) continue;
      const ms = Date.parse(n.dataset.at || '');
      if (!Number.isFinite(ms)) continue;
      const wantNew = !newDone && n.dataset.in === '1' && ms > fromMs;
      if (wantNew) newDone = true;
      if (!!newLine !== wantNew || (wantNew && newLine.textContent !== global.LexMessage.newLine(unread).textContent)) return false;
      const d = new Date(ms).toDateString();
      const wantDay = d !== day;
      day = d;
      if (!!dayLine !== wantDay || (wantDay && dayLine.textContent !== global.LexMessage.dayLine(n.dataset.at).textContent)) return false;
      dayLine = null;
      newLine = null;
    }
    return !dayLine && !newLine;
  }
  // ── The feed of questions (2026-11-14, supabase/migrations/em_questions_feed.sql) ──────────
  // Every question of the database is one message (LexMessage.question, ios/Lex/STANDARD.md В7.24):
  // waiting — with its variants inside; answered or withdrawn — one line that unfolds. The waiting
  // questions the server put in one group stand as one message (LexMessage.questionPack, В7.25) at
  // the place of the newest of them; «One by one» lays them out there as single questions. The
  // server's line after an answer is not drawn: the line of the question says it. A hold on a question
  // or a pack opens the menu with Reply (В7.9): the next message is about it.
  let qFeed = null;            // { onAnswer(uid, choice) → Promise<{ ok, text }>, onReply({ uids, text }), screen? } while open
  const qTurns = new Map();    // uid → the turn of a question
  const qUi = {
    pending: new Map(),        // uid → { choice, sent, error }: a press on its way, sent, or refused
    open: new Set(),           // answered questions unfolded
    packs: new Map(),          // group → { all, each, openRow, recording: { done, total } | null }
  };
  const qTime = (t) => { const x = Date.parse((t && t.authoredAt) || ''); return Number.isFinite(x) ? x : 0; };
  const qOrder = (a, b) => (qTime(a) - qTime(b)) || String(a.uid).localeCompare(String(b.uid));

  // A hold on a question or a pack: the menu of a hold (В7.9) with Reply.
  function holdToReply(lit, uids, text, at) {
    global.LexMessage.attachMenu(lit, {
      text: () => global.LexMessage.plainOf(lit),
      who: () => 'Extended Mind',
      at: () => at || null,
      host: elTurns,
      reply: qFeed && qFeed.onReply ? () => qFeed && qFeed.onReply({ uids, text }) : null,
    });
  }

  function questionMessage(t) {
    const uid = String(t.uid);
    const v = t.emView || { text: t.text || '', state: 'open', choices: [] };
    const msg = global.LexMessage.question(v, {
      at: t.authoredAt,
      pending: qUi.pending.get(uid) || null,
      open: qUi.open.has(uid),
      onChoice: (i) => answerOne(uid, i),
      onToggle: () => {
        if (qUi.open.has(uid)) qUi.open.delete(uid); else qUi.open.add(uid);
        repaintQuestions();
      },
    });
    msg.dataset.uid = uid;
    holdToReply(msg, [uid], v.text || t.text || '', t.authoredAt);
    return msg;
  }

  function questionNode(t) {
    const node = el('.wc-turn.wc-turn-em.wc-turn-q', {}, [questionMessage(t)]);
    node.dataset.uid = String(t.uid);
    if (t.authoredAt) node.dataset.at = t.authoredAt;
    node.dataset.in = '1';
    return node;
  }

  function packNode(group, list) {
    const ui = qUi.packs.get(group) || { all: false, each: false, openRow: null, recording: null };
    qUi.packs.set(group, ui);
    const members = list.map((t) => ({ uid: String(t.uid), at: t.authoredAt, view: t.emView }));
    const node = el('.wc-turn.wc-turn-em.wc-turn-q.wc-turn-pack', {}, []);
    node.dataset.uid = members[members.length - 1].uid;
    node.dataset.uids = members.map((m) => m.uid).join(' ');
    if (list[list.length - 1].authoredAt) node.dataset.at = list[list.length - 1].authoredAt;
    node.dataset.in = '1';
    if (ui.each) {
      node.classList.add('is-each');
      for (const t of list) node.appendChild(questionMessage(t));
      return node;
    }
    const errors = new Map();
    for (const m of members) {
      const p = qUi.pending.get(m.uid);
      if (p && p.error) errors.set(m.uid, p.error);
    }
    const msg = global.LexMessage.questionPack({
      members, all: ui.all, openRow: ui.openRow, recording: ui.recording, errors, pending: qUi.pending,
    }, {
      onAll: () => answerPack(group),
      onOneByOne: () => { ui.each = true; repaintQuestions(); },
      onMore: () => { ui.all = true; repaintQuestions(); },
      onRow: (uid) => { ui.openRow = ui.openRow === uid ? null : uid; repaintQuestions(); },
      onChoice: (uid, i) => answerOne(uid, i),
    });
    msg.dataset.uids = node.dataset.uids;
    holdToReply(msg, members.map((m) => m.uid), global.LexMessage.packTitle(members), list[list.length - 1].authoredAt);
    node.appendChild(msg);
    return node;
  }

  // The questions in their places: a question by its time, a pack at the time of its newest question.
  // A feed of Extended Mind drawn again by its keys (03.12.2026, «без скачков»): a record that says the same (its markup)
  // stays the very node, with what is typed or open in it; only a changed one is replaced, a gone one leaves, a new one
  // comes at its time, and nothing that stands in its place is taken out to be put back.
  const feedKeyOf = (n) => `${n.className}|${n.dataset.uids || n.dataset.uid || n.dataset.at || ''}`;
  function layKeyed(sel, paint) {
    const old = new Map();
    for (const n of elTurns.querySelectorAll(`:scope > ${sel}`)) old.set(feedKeyOf(n), n);
    const want = [];
    paint((node) => want.push(node));
    const keep = new Set();
    const hand = old.size ? heldNow() : null;
    for (let i = 0; i < want.length; i++) {
      const o = old.get(feedKeyOf(want[i]));
      if (!o || keep.has(o)) continue;
      const same = o.outerHTML === want[i].outerHTML;
      if (!same && !hand.has(o)) continue;
      want[i] = o;
      keep.add(o);
      if (!same) owe('held-feed', () => { if (qFeed) repaintQuestions(); if (rFeed) repaintRequests(); });
    }
    for (const n of old.values()) if (!keep.has(n)) n.remove();
    for (const n of want) place(n);
  }
  function paintQuestions() {
    if (!qFeed) return;
    // The screen «Ждёт тебя» (lex-waiting.js, 18.12.2026) stands in the place of this feed: the questions go to it as they
    // come — the reading, a page before, a change on the signal — and nothing of them is drawn here.
    if (qFeed.screen) { qFeed.screen.update([...qTurns.values()]); return; }
    layKeyed('.wc-turn-q', paintQuestionsInto);
  }
  function paintQuestionsInto(place) {
    const turns = [...qTurns.values()].sort(qOrder);
    const groups = new Map();
    for (const t of turns) {
      const v = t.emView;
      if (!v || v.state !== 'open' || !v.group) continue;
      if (!groups.has(v.group)) groups.set(v.group, []);
      groups.get(v.group).push(t);
    }
    const packOf = new Map();
    for (const [g, list] of groups) if (list.length > 1) for (const t of list) packOf.set(String(t.uid), g);
    for (const [g, ui] of [...qUi.packs]) if (!ui.recording && !(groups.get(g) && groups.get(g).length > 1)) qUi.packs.delete(g);
    for (const t of turns) {
      const g = packOf.get(String(t.uid));
      if (!g) { place(questionNode(t)); continue; }
      const list = groups.get(g);
      if (list[list.length - 1] === t) place(packNode(g, list));
    }
  }
  // Among the turns by time: before the first turn that came later. A node that stands there already is not moved.
  function place(node) {
    const at = Date.parse(node.dataset.at || '');
    const next = Number.isFinite(at)
      ? [...elTurns.children].find((n) => n !== node && n.dataset && n.dataset.at && Date.parse(n.dataset.at) > at)
      : null;
    if (node.parentNode === elTurns && (next ? node.nextElementSibling === next : !node.nextElementSibling)) return;
    if (next) elTurns.insertBefore(node, next); else elTurns.append(node);
  }
  function repaintQuestions() {
    WcLane.change('questions', () => { paintQuestions(); remark(); });
  }

  async function answerOne(uid, i) {
    if (!qFeed || !qFeed.onAnswer) return;
    const now = qUi.pending.get(uid);
    if (now && !now.error) return;
    qUi.pending.set(uid, { choice: i });
    repaintQuestions();
    let res;
    try {
      const out = await qFeed.onAnswer(uid, i);
      res = (!out || !out.ok) ? { choice: i, error: (out && out.text) || 'the database did not take it' } : { choice: i, sent: true };
    } catch (e) {
      res = { choice: i, error: (e && e.message) || 'no connection' };
    }
    const t = qTurns.get(uid);
    if (t && t.emView && t.emView.state !== 'open') qUi.pending.delete(uid);
    else qUi.pending.set(uid, res);
    repaintQuestions();
  }

  // The button of a pack: every question of it answered with its variant of the pack, one press of
  // em-answer after another; what was not recorded stays in the pack, red.
  async function answerPack(group) {
    const ui = qUi.packs.get(group);
    if (!ui || ui.recording || !qFeed || !qFeed.onAnswer) return;
    const list = [...qTurns.values()].filter((t) => t.emView && t.emView.state === 'open' && t.emView.group === group).sort(qOrder);
    if (list.length < 2) return;
    ui.recording = { done: 0, total: list.length };
    repaintQuestions();
    for (const t of list) {
      const uid = String(t.uid);
      const k = t.emView.packChoice;
      if (!Number.isInteger(k)) { qUi.pending.set(uid, { choice: -1, error: 'the database has no variant for all' }); continue; }
      try {
        const out = await qFeed.onAnswer(uid, k);
        qUi.pending.set(uid, (!out || !out.ok) ? { choice: k, error: (out && out.text) || 'the database did not take it' } : { choice: k, sent: true });
      } catch (e) {
        qUi.pending.set(uid, { choice: k, error: (e && e.message) || 'no connection' });
      }
      const now = qTurns.get(uid);
      if (now && now.emView && now.emView.state !== 'open') qUi.pending.delete(uid);
      ui.recording.done++;
      repaintQuestions();
    }
    ui.recording = null;
    repaintQuestions();
  }

  // ── The feed «Обращения к базе» (2026-11-15, supabase/migrations/em_request_tasks.sql) ─────────
  // One task — one message (LexMessage.task, ios/Lex/STANDARD.md В7.30). The records of one task carry the
  // same task id from the server; the newest of them carries the look, the others say `merged`. The message
  // stands at the time of the task's last request: a new request brings it down. A task with nothing wrong
  // (`clean`) is off the screen: one line a day at the place of the newest of them — «Ещё 5 задач без
  // замечаний · Show» (В7.4 with a tick); Show brings them back in their places, Hide takes them away.
  let rFeed = false;
  const rTurns = new Map();    // uid → the turn of a record that has its task
  const rUi = {
    open: new Set(),           // tasks whose requests are open
    all: new Set(),            // … with every request, not the first five
    days: new Set(),           // days whose tasks without remarks are shown
  };
  const bubblesOn = () => !!profiChat || !!qFeed || rFeed || emLane != null;
  const atOf = (s) => { const x = Date.parse(s || ''); return Number.isFinite(x) ? x : 0; };
  const dayOfAt = (s) => { const d = new Date(atOf(s)); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
  const plural = (n, one, few, many) => {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many;
  };

  // The tasks of the records on the screen: by id, the look of the newest one.
  function requestTasks() {
    const byId = new Map();
    for (const t of rTurns.values()) {
      const k = t.emEntry && t.emEntry.task;
      if (!k || !k.id) continue;
      const g = byId.get(k.id) || { members: [], look: null, rep: null };
      g.members.push(String(t.uid));
      if (!k.merged && (!g.look || atOf(k.last) >= atOf(g.look.last))) { g.look = k; g.rep = t; }
      byId.set(k.id, g);
    }
    return [...byId.values()].filter((g) => g.look).sort((a, b) => atOf(a.look.last) - atOf(b.look.last));
  }

  function taskNode(g) {
    const id = g.look.id;
    const msg = global.LexMessage.task(g.look, {
      open: rUi.open.has(id),
      all: rUi.all.has(id),
      onToggle: () => {
        if (rUi.open.has(id)) { rUi.open.delete(id); rUi.all.delete(id); } else rUi.open.add(id);
        repaintRequests();
      },
      onMore: () => { rUi.all.add(id); repaintRequests(); },
    });
    const node = el('.wc-turn.wc-turn-em.wc-turn-rq', {}, [msg]);
    node.dataset.uid = String(g.rep.uid);
    node.dataset.uids = g.members.join(' ');
    node.dataset.at = g.look.last;
    node.dataset.in = '1';
    return node;
  }

  // The line of a day's tasks without remarks: «Ещё 5 задач без замечаний · Show» («5 задач без замечаний»
  // when the day has nothing else), shown — «5 задач без замечаний · Hide».
  function cleanLine(day, n, more, shown, at) {
    const words = `${n} ${plural(n, 'задача', 'задачи', 'задач')} без замечаний`;
    const b = global.LexMessage.fold({
      icon: 'check',
      text: !shown && more ? `Ещё ${words}` : words,
      action: shown ? 'Hide' : 'Show',
      onClick: () => {
        if (rUi.days.has(day)) rUi.days.delete(day); else rUi.days.add(day);
        repaintRequests();
      },
    });
    b.setAttribute('aria-expanded', String(shown));
    const node = el('.wc-turn.wc-turn-rq.wc-turn-rq-clean', {}, [b]);
    node.dataset.at = at;
    node.dataset.in = '1';
    return node;
  }

  // The tasks in their places: a task at the time of its last request; a day's line of the tasks without
  // remarks at the place of the newest of them.
  function paintRequests() {
    if (!rFeed) return;
    layKeyed('.wc-turn-rq', paintRequestsInto);
  }
  function paintRequestsInto(place) {
    const days = new Map();
    for (const g of requestTasks()) {
      const day = dayOfAt(g.look.last);
      const d = days.get(day) || { clean: [], other: 0 };
      if (g.look.clean) d.clean.push(g); else { d.other++; place(taskNode(g)); }
      days.set(day, d);
    }
    for (const [day, d] of days) {
      if (!d.clean.length) continue;
      const shown = rUi.days.has(day);
      if (shown) for (const g of d.clean) place(taskNode(g));
      place(cleanLine(day, d.clean.length, d.other > 0, shown, d.clean[d.clean.length - 1].look.last));
    }
  }
  function repaintRequests() {
    WcLane.change('requests', () => {
      paintRequests();
      remark();
      setEmpty(!elTurns.childElementCount);
    });
  }

  let lastMoney = null;
  let moneyGone = false;
  // The price of every message as it was drawn last: the same is not drawn again.
  const priceSigs = new WeakMap();
  function drawMoney(money) {
    moneyGone = false;
    drawPrices(elTurns.querySelectorAll('.wc-turn[data-uid]'), money);
    lastMoney = money;
    paintBrainMarks();
  }
  // The price under each message: whether it has one (answers[].priced), which number — the server's; one drawing for
  // every chat of the page (LexChatMoney.drawPrice), the window of the step on hover (lex-step-popup.js). It stands in the
  // row of actions of the message (В7.78) — the window's (.wc-turn-foot) or the common part's own (.lex-msg-foot) — and
  // shows and hides with it; a message with no row (a voice answer) — in the foot of its turn.
  function drawPrices(list, money) {
    for (const t of list) {
      const usd = global.LexChatMoney.answerPrice(money, t.dataset.uid, t.dataset.origin);
      const a = usd != null && money.answers ? money.answers.get(String(t.dataset.uid)) : null;
      const sig = usd == null ? '' : JSON.stringify([usd, !!money.stepPriced, a && a.model, a && a.effort]);
      const node = t.querySelector('.lex-answer-row-price');
      const row = global.LexAnswerRow.rowOf(t);
      const was = node ? node.parentElement : null;
      const stands = !!node && was === (row || t.querySelector(':scope > .wc-turn-foot'));
      if ((priceSigs.get(t) || '') === sig && stands === !!sig) continue;
      priceSigs.set(t, sig);
      const own = t.classList.contains('wc-turn-user');
      global.LexChatMoney.drawPrice(t, money, {
        side: own || (row && row.closest('[data-lex-side="out"]')) ? 'start' : 'end',
        getMoney: () => lastMoney,
        host: () => {
          if (row) return row;
          let foot = t.querySelector(':scope > .wc-turn-foot');
          if (!foot) {
            foot = el('.wc-turn-foot');
            if (own) foot.classList.add('wc-turn-foot-question');
            t.append(foot);
          }
          return foot;
        },
      });
      // A foot made for the price alone goes when the price moved into the row that came.
      if (was && was !== row && was.classList.contains('wc-turn-foot') && !was.childElementCount && row) was.remove();
    }
  }
  let brainHooks = null;
  // Что нарисовано под каждым ответом: по этому знаку видно, что пометки не менялись и узел
  // трогать не надо (окошко под зажатым пальцем не должно заменяться при каждом обновлении денег).
  const brainSigs = new WeakMap();
  // The numbers of the sources in the words of a finished answer (В7.105): its mark `sources` gives the ids it knows
  // (LexTurnWork.citesOf), the bubble is drawn again with them (lex-markdown.js keeps them on the bubble, so the cut of
  // Tap words and its undoing keep them too) — once per change of the list; a mark gone takes the numbers away. An
  // answer still being written, a voice answer and an order chat (its own drawing of an answer) are left as they are.
  const citeSigs = new WeakMap();
  function paintCites(t, list) {
    const LW = global.LexTurnWork;
    const bubble = t.querySelector(':scope > .wc-bubble');
    if (!bubble || profiChat || !(brainHooks && brainHooks.sources) || !LW || !LW.sourcesOf) return;
    if (t.classList.contains('is-streaming') || t.classList.contains('wc-turn-voice') || !t.dataset.raw) return;
    const mark = LW.sourcesOf(list);
    const cites = mark ? LW.citesOf(mark) : null;
    const sig = cites && cites.size ? JSON.stringify([...cites]) : '';
    if ((citeSigs.get(bubble) || '') === sig) return;
    citeSigs.set(bubble, sig);
    // Numbers only where the words name a source the list knows: an answer that names none is not drawn again at all
    // (its words stay as they stand, the cut of Tap words with them); the list is kept on the bubble for later drawings.
    const raw = t.dataset.raw;
    const names = !!sig && [...raw.matchAll(/\[[^\[\]\n]{1,400}\]/g)].some((b) => [...b[0].matchAll(/([СCДР])(\d{1,18})/gu)]
      .some((m) => cites.has((m[1] === 'C' ? 'С' : m[1]) + m[2])));
    if (!names && !bubble.__lexCitesNamed) { bubble.__lexCites = sig ? cites : null; return; }
    bubble.__lexCitesNamed = names;
    // Laid onto the words that stand (03.12.2026, «без скачков»): only the numbers come, nothing of the answer is drawn anew.
    BODY.into(bubble, t.dataset.raw, { cites: sig ? cites : null, inPlace: true });
    if (global.WcWordPick) WcWordPick.ready(bubble, t.dataset.raw, 'markdown');
  }
  // The row «N sources» of an answer (В7.105, LexTurnWork.sources): its own node right under the row of the answer, over
  // the windows and the cards, and never moving «Да» and «Отменить», which stand over that row. Drawn anew only when its
  // mark changes (the controller keeps it open or shut).
  const srcSigs = new WeakMap();
  function paintSources(t, list) {
    const ctl = brainHooks && brainHooks.sources;
    const LW = global.LexTurnWork;
    const old = t.querySelector(':scope > .lex-src');
    const mark = ctl && LW && LW.sourcesOf && !profiChat && !t.classList.contains('is-streaming') ? LW.sourcesOf(list) : null;
    if (!mark) { if (old) old.remove(); return; }
    const sig = JSON.stringify(mark.data);
    if (old && srcSigs.get(old) === sig) return;
    const node = ctl.node(mark);
    srcSigs.set(node, sig);
    if (old) old.replaceWith(node);
    else {
      const foot = t.querySelector(':scope > .wc-turn-foot');
      if (foot) foot.after(node); else t.append(node);
    }
  }
  function paintBrainMarks() {
    const marks = (lastMoney && lastMoney.marks) || new Map();
    const answers = [...elTurns.querySelectorAll('.wc-turn-assistant[data-uid]')];
    const last = answers[answers.length - 1] || null;
    const lastIsEnd = last && !last.classList.contains('is-streaming') && !last.nextElementSibling;
    for (const t of answers) {
      const old = t.querySelector(':scope > .lex-brain-marks');
      const list = marks.get(t.dataset.uid);
      paintCites(t, list);
      paintSources(t, list);
      if (!list || !global.LexAnswerRow || !global.LexAnswerRow.brainMarksNode) { if (old) old.remove(); continue; }
      const isLast = t === last && lastIsEnd;
      const sig = JSON.stringify([isLast, list]);
      if (old && brainSigs.get(old) === sig) continue;
      // Новый узел строится, пока старый ещё на странице: окошко видит в нём слова, которые человек
      // печатает в Edit, и фокус поля, и переносит их в новый.
      const fresh = global.LexAnswerRow.brainMarksNode(list, {
        isLast,
        onYes: () => brainHooks && brainHooks.onYes && brainHooks.onYes(),
        onCancel: (uid) => (brainHooks && brainHooks.onCancel ? brainHooks.onCancel(uid) : Promise.resolve(null)),
        boxes: (brainHooks && brainHooks.boxes) || null,
        tasks: (brainHooks && brainHooks.tasks) || null,
        deeds: (brainHooks && brainHooks.deeds) || null,
        // The marks that stand take the fresh drawing in place (03.12.2026, «без скачков»; LexAnswerRow layMarks).
        onto: old || null,
      });
      if (!fresh) { if (old) old.remove(); continue; }
      const node = fresh;
      brainSigs.set(node, sig);
      const foot = t.querySelector(':scope > .wc-turn-foot');
      // Окошки сообщений людям стоят под строкой ответа (копия, кнопка модели), как в чате заказа Профи;
      // старые пометки «Да» и «Отменить» — как были, над строкой.
      // Под источниками ответа, если они есть (они — первые под строкой ответа, paintSources).
      const under = t.querySelector(':scope > .lex-src') || foot;
      if (node.classList.contains('has-boxes')) { if (!under) { if (node.parentNode !== t) t.append(node); } else if (under.nextElementSibling !== node) under.after(node); }
      else if (foot) { if (node.nextElementSibling !== foot) t.insertBefore(node, foot); } else if (node.parentNode !== t) t.append(node);
    }
  }

  // Чья беседа у ответа: '' — урок; иначе ключ отдельного разговора заготовки
  // (у ответа, чей кадр ещё не пришёл, — общий знак «отдельный»).
  function threadOfTurn(t) {
    if (!t) return '';
    return t.dataset.threadKey || (t.classList.contains('wc-turn-apart') ? '?apart' : '');
  }
  // The rows under the answers (Gennady 09.12.2026: one standard for every chat of Lex — the main one, the corner window,
  // an agent, a person, a group, an order): Copy, «⋯» and the price of the step (to the developer). No Listen, no Retry,
  // no model button, no switcher of the versions of an answer: the model is chosen in «+». A voice answer has no row:
  // its price (to the developer) goes into the foot of its own (paintMoney).
  function syncFeet() {
    const turns = [...elTurns.querySelectorAll('.wc-turn-assistant')];
    for (const t of turns) {
      if (t.classList.contains('wc-turn-news')) continue;
      const foot = t.querySelector('.wc-turn-foot');
      const row = foot ? foot.querySelector('.lex-answer-row') : null;
      if (t.classList.contains('wc-turn-voice')) {
        const price = row && row.querySelector(':scope > .lex-answer-row-price');
        if (price) foot.append(price);
        if (row) row.remove();
        continue;
      }
      if (row) global.LexMessage.placeMore(t);
    }
    // The last answer of the lane shows its row always; the earlier ones — with the mouse over them or after a touch
    // (wc-app.css). One that is still being written has no row yet, and then none is «last».
    const lastAnswer = turns.length ? turns[turns.length - 1] : null;
    const lastFoot = lastAnswer && !lastAnswer.classList.contains('is-streaming')
      ? lastAnswer.querySelector(':scope > .wc-turn-foot') : null;
    for (const f of elTurns.querySelectorAll('.wc-turn-foot.is-last')) if (f !== lastFoot) f.classList.remove('is-last');
    if (lastFoot) lastFoot.classList.add('is-last');
    // The rows of one's own messages: the time of each (the moment of the turn; a turn just sent — when it was drawn).
    for (const u of elTurns.querySelectorAll(':scope > .wc-turn-user')) paintQuestionTime(u);
  }
  function paintQuestionTime(u) {
    const row = u && u.querySelector(':scope > .wc-turn-foot > .lex-answer-row');
    if (!row) return;
    const at = u.dataset.at || (u._lexDrawnAt ? new Date(u._lexDrawnAt).toISOString() : null);
    const time = rowTime(at);
    // No crossed eye «Only you see this» before the time of a word to Lex (Gennady 07.12.2026: the grey bubble says it).
    global.LexAnswerRow.setTime(row, time.text, time.title);
    global.LexMessage.placeMore(u.querySelector('[data-lex-menu]'));
  }

  // Прежний ответ вернуть на место: переспрос не дал ни слова (отказ, «стоп»
  // до первого слова). На сервере он не заменён — значит и на экране должен
  // остаться он, а не пустой пузырь.
  // An edit whose new version said nothing: its two turns go, the old message and what came after it are back.
  function undoEdit(ed, entry) {
    if (entry && entry.turn) entry.turn.remove();
    if (ed.mine && ed.mine.parentNode) ed.mine.remove();
    elTurns.append(...ed.cut.nodes);
    if (profiChat) profiChat.paintHidden(elTurns);
    syncFeet();
  }

  function restorePrevious(entry) {
    const prev = entry.retry;
    const fresh = works.get(entry.turn);
    if (fresh) { fresh.node.remove(); works.delete(entry.turn); }
    if (fresh && fresh.tail) fresh.tail.remove();
    if (prev.work) { works.set(entry.turn, prev.work); entry.turn.insertBefore(prev.work.node, entry.turn.firstChild); placeTail(entry.turn, prev.work); }
    entry.turn.classList.remove('is-streaming', 'wc-turn-error', 'wc-turn-gate');
    entry.turn.dataset.raw = prev.raw;
    entry.turn.dataset.model = prev.model || '';
    entry.bubble.textContent = '';
    if (prev.raw) BODY.into(entry.bubble, prev.raw);
    if (prev.raw && global.WcWordPick) WcWordPick.ready(entry.bubble, prev.raw, 'markdown');
  }

  // The height a retried bubble kept (beginRetry) goes when its answer ends: a shorter new answer closes the place in
  // 180 ms (LexMessage.grow), the lane keeping the reader on every frame.
  function unfloor(entry) {
    const b = entry && entry.retry && entry.bubble;
    if (!b || !b.style.minHeight) return;
    const from = b.getBoundingClientRect().height;
    b.style.minHeight = '';
    if (global.LexMessage && LexMessage.grow) LexMessage.grow(b, from);
  }

  // The words of an answer being written, on the screen: `shown` is what the pace let out (or all, without it). The line of
  // the work folds at the first of them (LexTurnWork text); the lane hears the growth (WcLane).
  function showWords(entry, shown, o) {
    entry.shown = shown;
    if (!shown) return;
    // The first words of this answer stand on the screen (the watch of speed: wc-app.js, wordActs).
    if (!entry.worded && shown.trim()) {
      entry.worded = true;
      if (hooks.onFirstWords) for (const [id, e] of live) if (e === entry) { hooks.onFirstWords(id); break; }
    }
    const w = works.get(entry.turn);
    if (w) w.text();
    const opts = { streaming: true, fadeMs: o && o.fadeMs };
    if (profiChat) profiChat.paintAnswer(entry.turn, entry.bubble, shown, BODY, true, opts);
    else BODY.into(entry.bubble, shown, opts);
    WcLane.why('chunk');
  }
  // «Send now» and the cross of a message waiting behind the answer (09.12.2026, chat_queue_steer.sql): in the row of its foot,
  // around the clock, seen without the mouse while it waits; gone with the clock when the model reads it (markQueued off).
  function waitActs(turn, row, mark) {
    if (row.querySelector(':scope > .wc-wait-act')) return;
    const now = document.createElement('button');
    now.type = 'button';
    now.className = 'lex-answer-row-btn wc-wait-act wc-wait-now';
    now.textContent = 'Send now';
    now.title = 'Lex stops what it does and reads this message now';
    now.addEventListener('click', (e) => {
      e.stopPropagation();
      if (now.disabled || !hooks.onSendNowQueued) return;
      now.disabled = true;
      hooks.onSendNowQueued(turn.dataset.op);
    });
    const drop = document.createElement('button');
    drop.type = 'button';
    drop.className = 'lex-answer-row-btn wc-wait-act wc-wait-drop';
    drop.title = 'Remove';
    drop.setAttribute('aria-label', 'Remove');
    drop.innerHTML = '<svg class="lex-answer-row-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    drop.addEventListener('click', (e) => { e.stopPropagation(); if (hooks.onDropQueued) hooks.onDropQueued(turn.dataset.op); });
    mark.before(now);
    mark.after(drop);
  }
  // ── The quick reply (chat_quick_reply.sql, 02.01.2027; ios/Lex/STANDARD.md В7.134) ────────────────────────────────────
  // A message sent while Lex works is answered at once by a second copy of the model, and the work over it goes on. The reply is an
  // ordinary answer under its message («<op>:q» on the server); data-quick — the number of that message. From the reply on the
  // message is an ordinary sent one; it stays a waiting node for the logic until the work reads it (took).
  const quickOf = (op) => elTurns.querySelector(`:scope > .wc-turn-assistant[data-quick="${CSS.escape(String(op))}"]`);
  const waitingNode = (op) => elTurns.querySelector(`:scope > .wc-turn-user.is-waiting[data-op="${CSS.escape(String(op))}"]`);
  // The turn right over this one is a quick reply.
  function quickOver(turn) {
    let p = turn && turn.previousElementSibling;
    while (p && !p.classList.contains('wc-turn')) p = p.previousElementSibling;   // the line of a day, «New messages»
    return !!(p && p.dataset.quick);
  }
  function quickTurn(op, q) {
    const text = String((q && q.text) || '').trim();
    const { turn, bubble } = assistantTurn(text);
    turn.dataset.quick = String(op);
    turn.dataset.uid = String((q && q.uid) || (global.LexTurnId ? global.LexTurnId.quickTurnUid(op) : ''));
    turn.dataset.at = String((q && q.at) || new Date().toISOString());
    if (profiChat) profiChat.paintAnswer(turn, bubble, text, BODY, false);
    if (global.WcWordPick) WcWordPick.ready(bubble, text, 'markdown');
    ownTurns.add(turn);   // it stays on the screen until a read of the chat has it (keepOwn)
    return turn;
  }
  // The pace of an answer's words (LexTurnWork.pacer; the look — Settings, «Text while answering»): one per answer, made at
  // its first words, starting from what is on the screen already (an answer followed from the server's read).
  function paceOf(entry) {
    if (entry.pace) return entry.pace;
    if (!global.LexTurnWork || typeof global.LexTurnWork.pacer !== 'function') return null;
    const bubble = entry.bubble;
    let perLine = 0;
    entry.pace = global.LexTurnWork.pacer({
      // a chat the person left keeps its words for the return (reattach): nothing is drawn for it
      paint: (shown, o) => { if ([...live.values()].includes(entry)) showWords(entry, shown, o); },
      // how many characters stand in a line of the bubble: its width by the width of an average letter, measured once
      lineChars: () => {
        if (!perLine) {
          const wide = bubble.clientWidth || 600;
          const cs = global.getComputedStyle ? getComputedStyle(bubble) : null;
          const size = cs ? parseFloat(cs.fontSize) || 15 : 15;
          perLine = Math.max(20, Math.floor(wide / (size * 0.5)));
        }
        return perLine;
      },
    });
    if (entry.shown == null) entry.shown = '';
    entry.pace.set(entry.shown);
    return entry.pace;
  }

  // The thinking and the steps of the work over an answer (lex-turn-work.js; ios/Lex/STANDARD.md В7.98, В7.99, В7.137): one
  // block per answer, first in its turn (over the words). Live from the stream (think, tool), for an answer read from the
  // chat — the server's steps of the visible answers in one call (paintSteps, lex_turn_steps_of). Every answer being
  // written has it from its first frame (startWork): the sign «Lex thinks», then the words of a step beside it. The steps
  // folded and read from the server — only in a chat of the model: a chat of a person, a group, an order or a feed has the
  // line alone over the words (fold false: gone at the first words); a chat of an agent is an ordinary chat of Lex
  // (30.11.2026) and has them: its words go to the model and no talk with a person lies around them (its profile). In
  // every chat, from the first words until the turn ends, the same sign stands under the last words with the words of a
  // step running then (the work's tail, placed first in .wc-turn-foot by placeTail — the place of the row of actions,
  // held from the first word, so the sign comes and goes moving nothing).
  const works = new WeakMap();
  // uid of an answer → its rows as lex_turn_steps_of gives them ([] — none): an answer read once is not asked again.
  const stepsCache = new Map();
  const modelChat = () => {
    if (!profiChat) return true;
    const p = typeof profiChat.profile === 'function' ? profiChat.profile() : null;
    return !!p && p.send === 'model' && !p.talk;
  };
  const worksHere = () => !!global.LexTurnWork && modelChat() && !qFeed && !rFeed && emLane == null;
  // The turn in order (вариант A) is drawn in every chat Lex answers in; its steps are read from the server only where
  // worksHere says (a person's chat keeps what the stream or the follow brought).
  const flowHere = () => !!global.LexTurnWork && !qFeed && !rFeed && emLane == null;
  // The steps of the helpers of an answer (В7.138) are read once, when its folded list or a helper in it opens (the chat
  // reads the steps of its answers without them): lex_turn_steps_of with p_with_helpers for this answer alone, kept in the
  // same copy (stepsCache) — never asked again in the life of the page, whatever is pressed.
  const helpersAsked = new Set();
  function readHelpers(turn) {
    const uid = turn && turn.dataset.uid;
    // An answer followed by reads (no stream here: turn.dataset.followed) is read at every opening while it runs — its
    // helper goes on working, and no frame brings its steps; one written by this page's stream has them from its frames.
    const following = turn && turn.dataset.followed === '1' && turn.classList.contains('is-streaming');
    if (!uid || (helpersAsked.has(uid) && !following) || !hooks.onReadSteps || (turn.classList.contains('is-streaming') && !following)) return;
    if (!following) helpersAsked.add(uid);
    Promise.resolve(hooks.onReadSteps([uid], { helpers: true })).then((got) => {
      const rows = got && Array.isArray(got[uid]) ? got[uid] : null;
      if (!rows || !rows.length) return;
      stepsCache.set(uid, rows);
      const t = elTurns.querySelector(`:scope > .wc-turn-assistant[data-uid="${CSS.escape(uid)}"]`);
      if (t && !t.classList.contains('is-streaming')) setSteps(t, rows, false);
      else if (t && following) { const w = works.get(t); if (w) WcLane.change('steps', () => w.set(rows, { running: true, texted: true })); }
    }).catch((err) => fault('feed: the steps of a helper not read', err));
  }
  // still — an answer of a still copy (dressStill): of another chat than the one open here, a chat of the model.
  function workOf(turn, make, still) {
    if (!turn) return null;
    let w = works.get(turn) || null;
    if (!w && make !== false && global.LexTurnWork) {
      w = global.LexTurnWork.create({
        fold: worksHere() || !!still,
        // вариант A: the steps after the first words stand between the words, in the order the model made them — in every
        // chat where Lex answers (16.12.2026: a person's chat too — Gennady watched one changing line there for minutes)
        flow: flowHere() || !!still,
        onSlots: () => reslot(turn),
        // The first step after the first words: its fold under the words (the bubble of a chat of the model).
        onUnder: (n) => { const b = turn.querySelector(':scope > .wc-bubble'); if (b) b.after(n); else turn.append(n); },
        // The steps of its helpers, read once at the first open (В7.138).
        helpers: () => readHelpers(turn),
      });
      works.set(turn, w);
      // First in the turn: over the words (an answer of an agent has no head over it since 05.12.2026).
      turn.insertBefore(w.node, turn.firstChild);
      placeTail(turn, w);
    }
    return w;
  }
  // The places between the words changed (a fold came, the turn ended): the words drawn last are drawn again with them, in
  // the same frame, laid onto what stands (lex-markdown.js keeps the slots' nodes). A bubble cut into words is cut again.
  function reslot(turn) {
    const bubble = turn && turn.querySelector(':scope > .wc-bubble');
    const last = bubble && bubble.__lexMdLast;
    if (!last || !global.LexMarkdown || typeof global.LexMarkdown.into !== 'function') return;
    const lay = () => {
      global.LexMarkdown.into(bubble, last.src, Object.assign({}, last.opts, { inPlace: true }));
      if (global.WcWordPick && bubble.dataset && bubble.dataset.lexSrc != null && !turn.classList.contains('is-streaming')) {
        WcWordPick.ready(bubble, bubble.dataset.lexSrc, bubble.dataset.lexKind);
      }
    };
    // (an answer of a still copy is not in the lane: the lane keeps no place for it)
    if (elTurns && elTurns.contains(turn)) WcLane.change('steps', lay); else lay();
  }
  // The answers of a still copy of a chat of the model (wc-board-chat.js drawCopy: what stands in a block until the frame of
  // its chat is up) get their steps as the chat itself draws them (paintSteps): «Думал N с», «Смотрел базу N раз» take lines
  // over the words, and a copy without them stood lower than the chat that takes its place (28.12.2026). map — the chat's
  // copy of steps (wc-history.js stepsKept).
  function dressStill(lane, map) {
    if (!lane || !map || typeof map !== 'object') return;
    for (const t of lane.querySelectorAll(':scope > .wc-turn-assistant[data-uid]')) {
      if (t.classList.contains('wc-turn-voice') || t.classList.contains('wc-turn-news')) continue;
      const rows = map[t.dataset.uid];
      const w = Array.isArray(rows) && rows.length ? workOf(t, true, true) : null;
      if (w) w.set(rows, { running: false });
    }
  }
  // The steps of an answer followed by reads (lex-turn-follow.js), read when its steps jumped (WcThread.tool): one read at a
  // time, one more after it when another jump came meanwhile.
  function readFollowed(entry) {
    const uid = entry.turn && entry.turn.dataset.uid;
    if (!uid || !hooks.onReadSteps) return;
    if (entry.followReading) { entry.followAgain = true; return; }
    entry.followReading = true;
    Promise.resolve(hooks.onReadSteps([uid])).then((got) => {
      const rows = got && Array.isArray(got[uid]) ? got[uid] : null;
      const w = works.get(entry.turn);
      if (rows && rows.length && w && entry.turn.classList.contains('is-streaming')) {
        WcLane.change('steps', () => w.set(rows, { running: true, texted: !!entry.text }));
      }
    }).catch((err) => fault('feed: the steps of an answer not read', err)).finally(() => {
      entry.followReading = false;
      if (entry.followAgain) { entry.followAgain = false; readFollowed(entry); }
    });
  }
  // The sign under the words while the turn lives (06.12.2026): in the kept place of the row of the actions, its first child.
  function placeTail(turn, w) {
    const foot = w && w.tail && turn.querySelector(':scope > .wc-turn-foot');
    if (foot && w.tail.parentNode !== foot) foot.insertBefore(w.tail, foot.firstChild);
  }
  // An answer starts to be written here (Send, a retry, the next answer after a message read by the step, an answer the
  // server writes, followed): the sign stands in the same frame the turn becomes `is-streaming` — no frame of an empty place.
  function startWork(turn, sign) {
    const w = workOf(turn);
    if (w) w.begin(sign);
    return w;
  }
  function keepSteps(turn) {
    const w = works.get(turn);
    const uid = turn && turn.dataset.uid;
    if (!w || !uid || turn.classList.contains('is-streaming')) return;
    if (stepsCache.size > 2000) stepsCache.clear();
    stepsCache.set(uid, w.rows());
    // The answer streamed here goes into the chat's copy of steps too: the next opening draws them in its first frame.
    if (hooks.onKeepSteps) hooks.onKeepSteps(uid, w.rows());
  }
  // The first frame of a chat stands with its steps (14.12.2026, «без догрузки»; docs/spec/20-chat.md, «Первый кадр
  // чата»): the chat's copy of steps (wc-history.js stepsKept) and what the opening read before its frame go into
  // stepsCache before the turns are painted, so paintSteps draws them in the same frame. An answer drawn by the stream
  // of this page keeps its own.
  function seedSteps(map) {
    if (!map || typeof map !== 'object') return;
    for (const uid of Object.keys(map)) if (Array.isArray(map[uid]) && !stepsCache.has(uid)) stepsCache.set(uid, map[uid]);
  }
  // Known, or asked by a paint and on its way: the opening does not ask it again.
  const stepsAsking = new Set();
  const stepsKnown = (uid) => stepsCache.has(uid) || stepsAsking.has(uid);
  // The steps of an answer as they were drawn last: the same are not drawn again.
  const stepSigs = new WeakMap();
  function setSteps(t, rows, running) {
    const w = workOf(t);
    if (!w) return;
    const sig = JSON.stringify([rows, running]);
    if (stepSigs.get(w) === sig) return;
    stepSigs.set(w, sig);
    w.set(rows, { running });
  }
  let stepsAsked = 0;
  function paintSteps() {
    if (!worksHere() || !hooks.onReadSteps) return;
    const want = [];
    const running = new Set();
    for (const t of elTurns.querySelectorAll(':scope > .wc-turn-assistant[data-uid]')) {
      if (t.classList.contains('wc-turn-voice') || t.classList.contains('wc-turn-news')) continue;
      const uid = t.dataset.uid;
      const run = t.classList.contains('is-streaming');
      const w = works.get(t);
      // The stream of this device draws its own answer; its steps are kept when it ends (keepSteps).
      if (run && w && !w.empty()) continue;
      if (!run && stepsCache.has(uid)) {
        const rows = stepsCache.get(uid);
        if (rows.length) setSteps(t, rows, false);
        continue;
      }
      if (run) running.add(uid);
      want.push(uid);
    }
    if (!want.length) return;
    const ask = ++stepsAsked;
    const asking = want.slice(0, 200);
    asking.forEach((u) => stepsAsking.add(u));
    const done = () => asking.forEach((u) => stepsAsking.delete(u));
    Promise.resolve(hooks.onReadSteps(asking)).finally(done).then((got) => {
      if (!got || typeof got !== 'object') return;
      for (const uid of want.slice(0, 200)) {
        const rows = Array.isArray(got[uid]) ? got[uid] : [];
        if (!running.has(uid)) stepsCache.set(uid, rows);
        if (!rows.length) continue;
        const t = elTurns.querySelector(`:scope > .wc-turn-assistant[data-uid="${CSS.escape(uid)}"]`);
        if (!t) continue;
        const run = t.classList.contains('is-streaming');
        const w = works.get(t);
        if (run && w && !w.empty() && !running.has(uid)) continue;
        setSteps(t, rows, run);
      }
      WcLane.why('steps');
    }).catch(() => { /* the steps are a picture of the work: without them the answer stands as it is */ });
  }

  // ── The drawers of the one cell of a message (LexMessage.cells; docs/spec/21-chat-canvas.md, «Одна ячейка сообщения») ──
  // A turn of the main chat — a word of Gennady to a model, an answer of a model, a word of the system, a news — in any
  // chat. ctx.opts — the options of renderTurns. → its node, or null when it shows nothing.
  const isRunning = (t, opts) => !!(opts && opts.follow && t.live && t.opId) && t.origin !== 'news' && t.origin !== 'voice';
  // An answer of the model stopped by the person, with words: «Stopped» under them — by the state of the turn, the same
  // whether the stream of this page ended so or the chat was read (docs/spec/20-chat.md, «Остановка хода»).
  const isStopped = (t) => t.state === 'stopped' && (!t.origin || t.origin === 'text') && !!String(t.text || '').trim();
  // «Stopped» stands at the right end of the line of actions under the answer (wc-app.css): that line is there from the
  // first word, so the press moves nothing. A turn with no such line (none is drawn so) has it under its words.
  function markStopped(turn, on) {
    const line = turn.querySelector(':scope > .wc-turn-stopped, :scope > .wc-turn-foot > .wc-turn-stopped');
    if (!on) { if (line) line.remove(); return; }
    if (line) return;
    const foot = turn.querySelector(':scope > .wc-turn-foot');
    const bubble = turn.querySelector(':scope > .wc-bubble');
    if (foot && foot.querySelector(':scope > .lex-answer-row')) foot.append(el('.wc-turn-stopped', { text: 'Stopped' }));
    else if (bubble) bubble.after(el('.wc-turn-stopped', { text: 'Stopped' }));
  }
  // What this page knows of an answer better than a reading made a moment before: one stopped here is not written any more
  // and has the words that were seen; one that has just ended here is not running (lex-stop.js, turns).
  function asKnown(t) {
    const S = global.LexStop && global.LexStop.turns;
    if (!S || !t || !t.opId || t.role !== 'assistant') return t;
    const said = S.asStopped(t);
    if (said !== t || !t.live || !S.ended(t.opId)) return said;
    const node = t.uid ? [...elTurns.querySelectorAll(':scope > .wc-turn-assistant[data-uid]')].find((n) => n.dataset.uid === String(t.uid)) : null;
    const raw = node ? String(node.dataset.raw || '') : '';
    return Object.assign({}, t, { live: null, state: 'done', text: raw.startsWith(String(t.text || '')) ? raw : t.text });
  }
  function turnNode(t, ctx) {
    const opts = ctx && ctx.opts;
    // t.images is a list of ready object URLs — the backend resolved them
    // from this browser's picture store while loading the conversation.
    if (t.role === 'user') {
      // Скрытая часть хода со словами («Word: "…"\nContext: "…"») уезжает
      // учителю и лежит в беседе, но человеку показывать её нельзя: в
      // живой ленте он видел только напечатанное, и перечитывание обязано
      // вести себя так же. Правило общее с расширением (лента одна и та
      // же: беседа из расширения читается здесь и наоборот).
      let visible = global.WcWordPick ? WcWordPick.visibleText(t.text) : t.text;
      let editText;
      const bub = (t.bubble && t.bubble.pick) ? t.bubble : null;
      const pp = (!bub && t.presetSlot) ? presetParts(t.later) : null;
      if (bub) {
        visible = global.LexWordPick.pickBubbleText(bub.pick, bub.rest);
        editText = bub.rest;
      } else if (pp && pp.line) {
        visible = global.LexWordPick.presetBubbleText(pp);
        editText = pp.phrase;
      }
      // Ход, от которого после этого ничего не осталось, — служебная
      // инструкция выключенного лексического попапа, а не реплика
      // человека. Пустой пузырь на её месте читался бы как «он ничего не
      // сказал». Но картинка без слов — законный вопрос (см.
      // ImageAttachment на iOS), и её дропать нельзя вместе с пустым
      // текстом: без этой оговорки такой ход пропадал из ленты целиком —
      // ни пузыря, ни картинки.
      const hasImage = (Array.isArray(t.images) && t.images.length > 0)
        || (Array.isArray(t.files) && t.files.length > 0);
      if (!hasImage && global.WcWordPick && WcWordPick.isHiddenOnly(visible)) return null;
      const node = userTurn(visible, t.images, {
        presetSlot: t.presetSlot || null, editText, files: t.files || null,
        ...(bub ? { pick: bub.pick, rest: bub.rest } : {}),
      });
      if (t.uid) node.dataset.uid = String(t.uid);
      if (t.authoredAt) node.dataset.at = t.authoredAt;
      if (t.editable === true) node.dataset.editable = '1';
      // Said in a voice talk: italic, as it was live, and a turn of its talk (foldVoiceTalks).
      if (t.origin === 'voice' || String(t.uid || '').indexOf('voice:') === 0) node.classList.add('wc-turn-voice');
      paintVersions(node, t);
      if (t.threadKey) markApart(node, t.threadKey);
      return node;
    } else {
      // An answer the server writes now (chat_turn_live.sql: running, its number, live): drawn as the
      // stream — the dots or the words so far, the grey line of the current step — and followed to
      // its end (wc-app.js followRunning). Only from the server's answer (opts.follow), never from
      // this device's copy: a copy may keep as running an answer that ended long ago.
      const running = isRunning(t, opts);
      // An answer with no word (stopped before the first one, the model said nothing) is not drawn: the
      // question stands alone (docs/spec/20-chat.md, «Остановка хода»). One the step that read a message closed with its
      // work (the server's `worked`, chat_queue_work_stays.sql) is drawn where the steps are shown: the folded line of its
      // steps alone, under its own message (paintSteps reads them by its uid).
      const worked = !running && t.worked === true && !String(t.text || '').trim() && worksHere();
      if (!running && !worked && !String(t.text || '').trim() && t.origin !== 'news' && t.origin !== 'voice') return null;
      const { turn } = t.origin === 'news'
        ? newsTurn(t.text, opts && opts.newsHead ? opts.newsHead(t.text) : null)
        : assistantTurn(t.text);
      if (worked) turn.classList.add('wc-turn-worked');
      if (running) {
        turn.classList.add('is-streaming');
        turn.dataset.followed = '1';
        const entry = { turn, bubble: turn.querySelector('.wc-bubble'), text: String(t.text || ''), shown: String(t.text || '') };
        // Its words are cut when it ends (done), as a stream's: every frame redraws the bubble.
        if (global.WcWordPick) WcWordPick.forgetBubble(entry.bubble);
        const step = t.live.step && typeof t.live.step === 'object' ? t.live.step : null;
        // The step it is at: the line of the work (LexTurnWork) — the sign, and the words of the step beside it.
        if (step && step.cc === true) entry.cc = true;
        const w = startWork(turn);
        if (w) {
          // The words first: a step the server is at with words on the screen is the step after them (the tail shows it).
          if (entry.text) w.text();
          if (step) {
            w.step({ phase: 'start', id: step.id || step.seq, name: step.name, label: step.label, line: step.line, cc: step.cc === true,
              pos: step.pos != null ? step.pos : entry.text.length });
            if (step.done === true) w.step({ phase: 'done', id: step.id || step.seq, name: step.name, ok: true });
          }
          // the helpers at work (chat_turn_live_helpers.sql): their line by the sign, as the stream draws it
          for (const h of (Array.isArray(t.live.helpers) ? t.live.helpers : [])) {
            const since = Date.parse(h.since || '');
            w.helper({ kind: 'helper', id: String(h.id), steps: Number(h.steps) || 0, ms: Number.isFinite(since) ? Math.max(0, Date.now() - since) : 0,
              now: h.now || null, status: 'running', label: h.label || '', pos: entry.text.length, followed: true });
          }
        }
        // the steps before the one the read names: read once, after the turn stands (its uid)
        if (step && Number(step.seq) > 1) { entry.followSeq = Number(step.seq); queueMicrotask(() => readFollowed(entry)); }
        const requestId = 'follow:' + t.opId;
        live.set(requestId, entry);
        followedNow = { requestId, opId: String(t.opId), uid: t.uid ? String(t.uid) : null, text: entry.text, stepSeq: step ? step.seq : null, stepDone: !!(step && step.done === true) };
      }
      // Сказанное голосом — под ним строки нет (syncFeet).
      if (t.origin === 'voice') turn.classList.add('wc-turn-voice');
      // Cut off while Lex spoke it (voice_turn_cut.sql: cut_voice, spoken_chars): the words heard, the faint tail,
      // «Interrupted» — as it was live.
      const cutVoice = t.cutVoice === true || t.cut_voice === true;
      if (t.origin === 'voice' && cutVoice) paintVoiceCut(turn, t.text, t.spokenChars != null ? t.spokenChars : t.spoken_chars);
      if (t.origin) turn.dataset.origin = String(t.origin);
      // Модель ответа (из денег беседы) — подпись кнопки модели.
      if (t.model) turn.dataset.model = t.model;
      // Уид реплики: по нему встаёт цена хода (paintMoney).
      if (t.uid) turn.dataset.uid = String(t.uid);
      const quickFor = t.uid && global.LexTurnId ? global.LexTurnId.quickOpOf(String(t.uid)) : '';
      if (quickFor) turn.dataset.quick = quickFor;
      if (t.authoredAt) turn.dataset.at = t.authoredAt;
      // A word of the bot of Profi.ru (its service chat) came without him: it counts for «N new messages» (14.12.2026, as
      // the iPhone's bot chat; LexMessage.mark, unreadTurns).
      if (t.origin === 'profi_bot') turn.dataset.in = '1';
      if (t.threadKey) markApart(turn, t.threadKey);
      // An answer with no word yet is its dots (wc-app.css): nothing is drawn over them.
      if (profiChat && !(running && !String(t.text || ''))) profiChat.paintAnswer(turn, turn.querySelector('.wc-bubble'), t.text, BODY, running);
      if (!running) markStopped(turn, isStopped(t));
      // Files of the answer (В7.112): a card with «Open» and download, a picture with its buttons over it, under the
      // words. The model gives none yet; the part stands for the day it does.
      const given = t.origin === 'news' || t.origin === 'voice' ? [] : [].concat(Array.isArray(t.files) ? t.files : [],
        Array.isArray(t.images) ? t.images.map((x) => (typeof x === 'string' ? { src: x } : x)) : []);
      const answerFiles = given.length && global.LexMessage && LexMessage.answerFiles && global.LexFileAttach
        ? LexMessage.answerFiles(given, global.LexFileAttach.webIo) : null;
      if (answerFiles) {
        const bubbleNode = turn.querySelector('.wc-bubble');
        if (bubbleNode) bubbleNode.after(answerFiles); else turn.appendChild(answerFiles);
      }
      // A development task of Lex still running (a «mac:N» row, streaming — Claude Code in the cloud or on the
      // Mac): Stop under it, from the server's answer only (docs/spec/20-chat.md, «Стоп задания»).
      const devTask = opts && opts.follow && global.LexMessage && LexMessage.devTaskOf
        ? LexMessage.devTaskOf(t.uid, t.state) : null;
      if (devTask && hooks.onDevStop) turn.appendChild(LexMessage.taskStop({ onStop: () => hooks.onDevStop(devTask) }));
      // A row of the chat «Сделал Lex» (a line of the base: base_ok, base_alert): «↩ Ответить» under it, with its field
      // (LexWaiting.replyLine, Gennady 18.12.2026, rule 4). What the press does is the window's (hooks.doneReply).
      if (!running && t.uid && (t.origin === 'base_ok' || t.origin === 'base_alert') && hooks.doneReply && global.LexWaiting) {
        const line = hooks.doneReply(t);
        // right under the words (and their files), over the row of the answer that comes under the mouse
        const over = turn.querySelector(':scope > .lex-answer-files') || turn.querySelector(':scope > .wc-bubble');
        if (line && over) over.after(line); else if (line) turn.appendChild(line);
      }
      return turn;
    }
  }
  // A record of a feed of Extended Mind (Разбор, Обращения, Questions).
  function emNode(t) {
    const turn = emEntryTurn(t);
    turn.dataset.origin = String(t.origin);
    return turn;
  }
  if (global.LexMessage && global.LexMessage.cells) {
    const C = global.LexMessage.cells;
    // The feeds of Extended Mind; a feed that lays its turns out itself takes them before the cell (renderTurns).
    C.register(['em_intake', 'em_request', 'em_question', 'em_status'], (t) => emNode(t));
    // A chat of a person, a group or an agent (folder_*) and an order chat (profi_*): the message is the chat's own —
    // lex-profi.js messageNode (the branch «who is this» too), callNode (a call with the client, В7.42). With no such
    // chat open a turn of these kinds is drawn by its look, as an ordinary turn.
    C.register(['folder_in', 'folder_out', 'folder_whois', 'agent_word', 'profi_client', 'profi_sent', 'profi_notice'],
      (t, ctx) => (ctx.chat ? ctx.chat.messageNode(t) : undefined));
    C.register('profi_call', (t, ctx) => (ctx.chat && ctx.chat.callNode ? ctx.chat.callNode(t) : undefined));
    // The main chat's kinds, the words of the system, and the looks (a kind the table does not know is a word of the system).
    C.register(['text', 'voice', 'claude_code', 'news', 'mac', 'call_summary', 'base_alert', 'base_ok',
      'send_wait', 'send_failed', 'profi_bot', 'profi_draft', 'profi_call_draft', 'look:answer', 'look:system', 'look:own'], turnNode);
  }

  // ── Only what changed is drawn (30.11.2026, docs/spec/20-chat.md, «Как лента рисует себя») ─────────────────────────
  // A chat read again (a signal, a new message, an edit) is laid over the one on the screen: a message whose turn says
  // the same keeps its very node — its selection, its open «Show more», its playing sound, its focus; only a message
  // that is new, changed or gone is drawn or taken off. What a node was drawn from is its signature: the turn as the
  // server gave it (without what is put on the node afterwards: the model, the pictures' fresh addresses, whether an Edit
  // goes in place), the chat it belongs to and the few words of that chat its drawer reads. No signature — a node of a
  // stream, of a press, of a voice talk: it is drawn anew from the server's turn, as before.
  const SIGS = new WeakMap();        // node → its signature
  let sigsOf = new Map();            // uid → the signature of the turn drawn last (the chat may put its own node in place)
  const chatNums = new WeakMap();    // the open chat's object → its number (a chat opened again is another one)
  let chatNum = 0;
  const numOf = (chat) => {
    if (!chat) return 0;
    if (!chatNums.has(chat)) chatNums.set(chat, ++chatNum);
    return chatNums.get(chat);
  };
  function sigOf(t, opts) {
    if (!t || !t.uid || t.origin === 'news' || (t.live && t.opId)) return null;
    const dev = !!(opts && opts.follow && global.LexMessage && LexMessage.devTaskOf && LexMessage.devTaskOf(t.uid, t.state));
    const d = profiChat && profiChat.data;
    const uid = String(t.uid);
    const own = d ? [d.client || '', d.title || '', d.kind || '', (d.channels && d.channels[uid]) || ''] : [];
    const { images, model, editable, live: _live, opId, ...said } = t;
    return `${numOf(profiChat)}|${emLane || ''}|${JSON.stringify([said, images ? images.length : 0,
      t.versions && t.versions.total > 1 ? editable === true : 0, dev, own])}`;
  }
  // The node of this turn on the screen, if it says the same and nothing else was drawn over it.
  function keptNode(node, t, sig) {
    if (!node || !sig) return null;
    const uid = String(t.uid);
    // A message of a person's chat the chat itself put in place (a reaction, a tick): drawn from the same turn.
    const was = SIGS.get(node) || (node.classList.contains('lex-profi-msg') && node.dataset.look !== undefined ? sigsOf.get(uid) : null);
    if (was !== sig) return null;
    const c = node.classList;
    if (c.contains('is-streaming') || c.contains('wc-turn-error') || c.contains('wc-turn-gate') || c.contains('lex-unsent')
      || c.contains('is-queued')) return null;
    if (c.contains('wc-turn-assistant') && node.dataset.raw !== String(t.text || '')) return null;
    SIGS.set(node, sig);
    // What is not in the signature: put on the node that stays.
    if (c.contains('wc-turn-assistant')) { if (t.model) node.dataset.model = t.model; else delete node.dataset.model; }
    if (c.contains('wc-turn-user')) { if (t.editable === true) node.dataset.editable = '1'; else delete node.dataset.editable; }
    if (profiChat && profiChat.paintAnswer && c.contains('wc-turn-assistant')) {
      // The drafts of an answer follow the server's windows (painted once per change, lex-profi.js paintAnswer).
      const bubble = node.querySelector(':scope > .wc-bubble');
      if (bubble && bubble.classList.contains('lex-profi-boxes')) profiChat.paintAnswer(node, bubble, node.dataset.raw, BODY, false);
    }
    return node;
  }
  // A node this page drew itself — the bubble of a word just sent, the answer its stream wrote — that says what the server's
  // turn says: it stays, and takes of the turn what it did not know. Not a word of it is drawn again.
  function adopted(node, t, sig) {
    if (!node || !sig || SIGS.has(node)) return null;
    const c = node.classList;
    if (['is-streaming', 'wc-turn-error', 'wc-turn-gate', 'lex-unsent', 'is-queued', 'wc-turn-news', 'wc-turn-voice', 'lex-profi-msg']
      .some((k) => c.contains(k)) || t.origin === 'voice' || t.origin === 'news') return null;
    const list = (x) => (Array.isArray(x) ? x.length : 0);
    const pictures = list(t.images);
    const files = list(t.files);
    if (t.role === 'assistant') {
      if (!c.contains('wc-turn-assistant') || pictures || files || String(t.uid || '').startsWith('mac:')) return null;
      if ((t.threadKey || '') !== (node.dataset.threadKey || '')) return null;
      if (String(node.dataset.raw || '').trim() !== String(t.text || '').trim()) return null;
      node.dataset.raw = String(t.text || '');
      if (node.dataset.quick) ownTurns.delete(node);   // the server's row now: it does not go with its message (unwait)
      if (t.model) node.dataset.model = t.model;
      if (t.origin) node.dataset.origin = String(t.origin);
      markStopped(node, isStopped(t));
    } else {
      if (!c.contains('wc-turn-user') || t.bubble || t.presetSlot || node.dataset.presetSlot || t.threadKey) return null;
      const bubble = node.querySelector('.wc-bubble');
      const said = global.WcWordPick ? WcWordPick.visibleText(t.text) : t.text;
      if ((bubble ? userText(bubble) : '').trim() !== String(said || '').trim()) return null;
      const own = node.querySelectorAll('.wc-turn-images img').length;
      const cards = filesOfNode(node);
      if (pictures > own || files > list(cards) || (cards || []).some((f) => f && f.busy)) return null;
      if (t.editable === true) node.dataset.editable = '1'; else delete node.dataset.editable;
      // The server has its row: it waits no more. One that stands as an ordinary message already (answered at once, Send now) is not
      // `is-queued` and is adopted here; still «waiting», it was taken off the screen with its reply by the same read (paintWaiting,
      // 02.01.2027: another device, where no frame of the stream says «took»).
      c.remove('is-waiting', 'is-now', 'is-answered');
      paintVersions(node, t);
      ownTurns.delete(node);
      // Its pictures and files are this page's: the server's record of them comes a moment later, the bubble stays as it is.
      if (own || list(cards)) { if (t.authoredAt) node.dataset.at = t.authoredAt; return node; }
    }
    if (t.authoredAt) node.dataset.at = t.authoredAt;
    SIGS.set(node, sig);
    return keptNode(node, t, sig);
  }
  // A message of a person, a group, an order or an agent the server says otherwise now (a re-read, a catch-up, a file that
  // came, an edit, 03.12.2026): its node stays where it stands and takes the fresh drawing in place (LexMessage.morph);
  // a message this page sent and the server has now (the press's own bubble at the end of the chat) is taken the same way.
  function morphed(node, t, sig) {
    if (!profiChat || typeof profiChat.drawAgain !== 'function') return null;
    if (!node) node = profiChat.pressNode ? profiChat.pressNode(t) : null;
    if (!node || !node.classList.contains('lex-profi-msg') || node.classList.contains('is-streaming')) return null;
    const fresh = global.LexMessage.cell(t, cellCtx);
    if (!fresh || !fresh.classList || !fresh.classList.contains('lex-profi-msg') || fresh.dataset.uid !== String(t.uid)) return null;
    const out = profiChat.drawAgain(node, fresh);
    ownTurns.delete(out);
    SIGS.set(out, sig);
    return out;
  }
  // The bubbles sent from this page that the server does not have yet, and the words Lex did not take: a chat read before
  // the server wrote the question must not take them off. Each stays after the message it stood under. They are of the chat
  // they were written in (laneChat): another chat opened in its place takes none of them — «Not sent» of an order stood in
  // the chat of the person pressed after it (29.12.2026); their own chat puts them back (restoreUnsent, paintPresses).
  const ownTurns = new Set();
  let laneChat = null;   // the key of the chat drawn in the lane; null — a new one, a news, none
  function keepOwn(nodes, sigs) {
    const here = new Set(nodes);
    for (const n of elTurns.children) {
      if (here.has(n) || !(ownTurns.has(n) || n.classList.contains('lex-unsent'))) continue;
      const uid = n.dataset.uid || (n.dataset.unsent && global.LexTurnId ? global.LexTurnId.userTurnUid(n.dataset.unsent) : '');
      if (uid && sigs.has(uid)) { ownTurns.delete(n); continue; }
      let prev = n.previousElementSibling;
      while (prev && !here.has(prev)) prev = prev.previousElementSibling;
      nodes.splice(prev ? nodes.indexOf(prev) + 1 : (n.previousElementSibling ? nodes.length : 0), 0, n);
      here.add(n);
    }
  }
  // ── An answer of the model not read yet (Gennady 08.12.2026, docs/spec/21-chat-canvas.md «Одно «прочитано»») ──────────
  // The lane shows it as any message: whole, at its end. It is read by his first action in this chat after it was written to
  // its end — the mouse moved over the lane or the field, a press, a key, a wheel, a touch — while the window is seen and in
  // front (hooks.answerSeen) and its end is on the screen; a long answer, by his own scroll that brings its end there (the
  // lane's `scrolled(false)`). «Down» and his own word read it wherever its end is. Nothing of the program reads it: the
  // opening, the chat on the screen, waiting, the lane's own scroll, a mouse event the browser makes up after a scroll (the
  // pointer did not move). One flag: passive listeners on the lane and the field while an answer waits, taken off at the read
  // (hooks.onAnswerRead → lex_chat_read_answer, one call). Over the first answer not read in the visit stands the line «New
  // messages» (LexMessage.newLine, `is-answer`) until the chat is left — none when the line of the person stands over it.
  //   hooks.answerChat() → { key, unread, agent } — the chat has answers of the model (unread: its last answer was not read
  //   when it opened; agent: a task chat of an agent, whose word — model and system, not Gennady's — is its answer), or null
  //   — a chat with none (a feed, the news, the service chat of Profi.ru).
  let ansChat = null;           // { key, unread, agent } of the visit
  let ansKnown = null;          // the answers standing (not written any more) when the chat opened: not new
  let ansOpen = null;           // the answer not read when the chat opened
  const ansRead = new Set();    // the answers read in this visit (uids)
  const ansReadNodes = new WeakSet();
  let ansWait = null;           // the answer that waits for his action
  let ansLine = null;           // the line «New messages» of the visit, or true — the person's line stands over the answer
  let ansOn = false;            // the listeners are on
  let ansAt = null;             // where the pointer was at its last move
  let ansEnd = null;            // its end is on the screen (null — to be measured: the lane moved or changed since)
  const ANS_EVENTS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchstart'];
  const uidOfTurn = (n) => n.dataset.uid || '';
  function isModelAnswer(n) {
    // the word of the agent in its task chat (lex-profi.js whoisNode: origin agent_word, by model or system)
    if (ansChat && ansChat.agent && n.dataset.origin === 'agent_word') return !n.classList.contains('is-gennady');
    if (!n.classList.contains('wc-turn-assistant')) return false;
    if (['wc-turn-news', 'wc-turn-error', 'wc-turn-gate', 'wc-turn-voice', 'lex-profi-msg', 'lex-unsent', 'is-queued']
      .some((c) => n.classList.contains(c))) return false;
    if (uidOfTurn(n).startsWith('mac:')) return false;
    // a chat of a person or of an order: the talk with the model, not a message of the person — the side the server gave
    // (data-talk), and an answer still written has none yet (lex-profi.js paintHidden reads it the same way)
    return profiChat ? n.dataset.talk !== '0' : true;
  }
  // The last turn of the lane, when it is an answer of the model.
  function lastAnswer() {
    for (let n = elTurns && elTurns.lastElementChild; n; n = n.previousElementSibling) {
      if (!n.classList.contains('wc-turn') || n.hidden || !n.getClientRects().length) continue;
      return isModelAnswer(n) ? n : null;
    }
    return null;
  }
  const ansIsRead = (n) => ansReadNodes.has(n) || (!!uidOfTurn(n) && ansRead.has(uidOfTurn(n)));
  // The chat opened: what stands in it is known; its last answer waits when the server says it is not read.
  function answersOpened() {
    const now = hooks.answerChat ? hooks.answerChat() : null;
    // The same visit drawn anew (the list of the server after an answer, no other chat between: clear() forgets the visit):
    // an answer new in it stays new, one read stays read.
    if (ansChat && now && ansKnown && now.key === ansChat.key && !qFeed && !rFeed && emLane == null) {
      ansChat = now;
      const last = lastAnswer();
      if (now.unread && last && !ansIsRead(last)) ansOpen = last;
      answerCheck();
      return;
    }
    answerForget();
    ansChat = now;
    ansKnown = new Set();
    if (!ansChat || qFeed || rFeed || emLane != null) { ansChat = null; return; }
    // every answer standing (a word of an agent too: its node is not .wc-turn-assistant, isModelAnswer knows it)
    for (const n of elTurns.querySelectorAll(':scope > .wc-turn')) {
      if (!n.classList.contains('is-streaming') && uidOfTurn(n) && isModelAnswer(n)) ansKnown.add(uidOfTurn(n));
    }
    const last = lastAnswer();
    if (ansChat.unread && last) ansOpen = last;
    answerCheck();
  }
  // Another chat or another visit: nothing of this one stays.
  function answerForget() {
    answerArm(false);
    if (ansLine && ansLine !== true) ansLine.remove();
    ansChat = null;
    ansOpen = null;
    ansWait = null;
    ansLine = null;
    ansRead.clear();
  }
  // After every drawing, the start and the end of an answer: which answer waits for his action; the line over the first
  // one of the visit (put with the answer in the same change: nothing moves later); the listeners on while one waits written.
  function answerCheck() {
    const n = ansChat ? lastAnswer() : null;
    let wait = null;
    if (n && !ansIsRead(n)) {
      const id = uidOfTurn(n);
      const isNew = n.classList.contains('is-streaming') || !(id && ansKnown && ansKnown.has(id));
      if (isNew || n === ansOpen || (ansOpen && id && uidOfTurn(ansOpen) === id)) wait = n;
    }
    ansWait = wait;
    ansEnd = null;
    if (wait && !ansLine) {
      let over = false;
      for (let p = wait.previousElementSibling; p && !over; p = p.previousElementSibling) over = p.classList.contains('lex-msg-new');
      // The answer to his own message sent in this visit: sending into a chat is having seen it (as Telegram clears the
      // unread mark on a send, 12.12.2026) — no «New messages» between his message and its answer.
      let before = wait.previousElementSibling;
      while (before && (!before.classList.contains('wc-turn') || before.dataset.quick)) before = before.previousElementSibling;
      if (!over && before && before.classList.contains('wc-turn-user') && ownTurns.has(before)) over = true;
      if (over) ansLine = true;
      else if (global.LexMessage && LexMessage.newLine) {
        ansLine = LexMessage.newLine();
        ansLine.classList.add('is-answer');
      }
    }
    // the line stands over its answer while the visit lasts (a drawing anew may have taken the node out)
    if (ansLine && ansLine !== true && !ansLine.isConnected) {
      const under = ansWait || [...elTurns.children].find((x) => ansLine.dataset.uid && x.dataset.uid === ansLine.dataset.uid);
      if (under) elTurns.insertBefore(ansLine, under);
    }
    if (ansLine && ansLine !== true && wait && uidOfTurn(wait)) ansLine.dataset.uid = uidOfTurn(wait);
    answerArm(!!wait && !wait.classList.contains('is-streaming'));
  }
  function answerArm(on) {
    if (on === ansOn) return;
    ansOn = on;
    ansAt = null;
    const field = document.querySelector('.wc-composer-wrap:not(.lex-live-copy *)');
    for (const t of [elThread, field]) {
      if (!t) continue;
      for (const k of ANS_EVENTS) { if (on) t.addEventListener(k, answerAct, { passive: true }); else t.removeEventListener(k, answerAct); }
    }
  }
  function answerAct(e) {
    if (e.type === 'pointermove') {
      // a move the browser makes up after a scroll or a change of the page leaves the pointer where it was: not his
      const was = ansAt;
      ansAt = { x: e.screenX, y: e.screenY };
      const moved = was ? was.x !== ansAt.x || was.y !== ansAt.y : !!(e.movementX || e.movementY);
      if (!moved) return;
    }
    answerTry(e.type);
  }
  // His action: the answer that waits is read when it is written to its end, the window is seen and in front, and its end is
  // on the screen.
  function answerTry(why) {
    const n = ansWait;
    if (!n || !n.isConnected) { answerArm(false); return; }
    if (n.classList.contains('is-streaming') || (hooks.answerSeen && !hooks.answerSeen())) return;
    if (ansEnd === null) {
      const r = elThread.getBoundingClientRect();
      ansEnd = n.getBoundingClientRect().bottom <= r.bottom - lanePad().bottom + 1;
    }
    if (!ansEnd) return;
    answerArm(false);
    answerReadNow(n, why);
  }
  function answerReadNow(n, why) {
    const id = uidOfTurn(n);
    ansReadNodes.add(n);
    if (id) ansRead.add(id);
    if (ansWait === n) ansWait = null;
    if (ansChat && hooks.onAnswerRead) hooks.onAnswerRead(ansChat.key, id, why);
  }
  // A press reads the answer that waits (the button «down», his own word), wherever its end is; one still written is read by
  // his action after its end.
  function answerPressed(why) {
    const n = ansWait;
    if (!n || !n.isConnected || n.classList.contains('is-streaming')) return;
    answerArm(false);
    answerReadNow(n, why);
  }

  // What the recorder of jumps says of the chat: its kind and the surface — no names, no keys.
  function laneInfo() {
    const d = profiChat && profiChat.data;
    const root = document.documentElement;
    const inMac = !!(global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.lexshell);
    const on = [root.hasAttribute('data-lex-embed') ? 'tile' : /[?&]window=/.test(location.search) ? 'window' : 'page',
      ...(inMac ? ['mac'] : []), ...(elThread.clientWidth <= 720 ? ['narrow'] : [])].join(' ');
    return { chat: d ? (d.kind || 'order') : qFeed || rFeed || emLane != null ? 'feed' : 'lex', on,
      v: (global.WC_BUILD && global.WC_BUILD.version) || '' };
  }
  // The lines among the messages their own painters keep in place (remark, paintModelLines, foldVoiceTalks).
  const LANE_LINES = ['lex-msg-day', 'lex-msg-new', 'wc-model-line', 'wc-vtalk-row', 'wc-vcard-lost'];
  const isLaneLine = (n) => LANE_LINES.some((k) => n.classList && n.classList.contains(k));
  // The list of nodes becomes what stands in the feed, in this order: what is not in it goes, a node at its place is not
  // touched. keepLines — some of them stood there before: the lines among them stay for their painters.
  function layOut(nodes, keepLines) {
    const want = new Set(nodes);
    for (const n of [...elTurns.childNodes]) {
      if (want.has(n) || (keepLines && isLaneLine(n))) continue;
      n.remove();
    }
    let at = elTurns.firstChild;
    for (const n of nodes) {
      while (at && at !== n && !want.has(at)) at = at.nextSibling;
      if (at === n) { at = n.nextSibling; continue; }
      elTurns.insertBefore(n, at);
    }
  }
  // The order over an order chat: the same node while the order says the same.
  let card = null;                   // { chat, sig, node }
  function firstCard() {
    if (!profiChat || !profiChat.firstMessage) { card = null; return null; }
    const d = profiChat.data || {};
    const sig = JSON.stringify([d.title, d.orderUrl, d.budget, d.chatUrl, d.facts, d.sections, d.foot, d.client]);
    if (card && card.chat === profiChat && card.sig === sig && card.node.parentNode === elTurns) return card.node;
    const node = profiChat.firstMessage();
    card = node ? { chat: profiChat, sig, node } : null;
    return node;
  }
  // The server's side of a turn on its node (renderTurns), and the signatures of the nodes the chat put in place.
  function settleNodes(list) {
    const byUid = new Map();
    for (const t of list) if (t && t.uid) byUid.set(String(t.uid), t);
    for (const node of elTurns.children) {
      const t = node.classList.contains('wc-turn') && node.dataset.uid ? byUid.get(node.dataset.uid) : null;
      if (!t) continue;
      const sig = sigsOf.get(node.dataset.uid);
      if (sig && !SIGS.has(node) && node.dataset.look !== undefined) SIGS.set(node, sig);
      const talk = sideOf(t);
      if (talk !== null && node.dataset.talk !== (talk ? '1' : '0')) node.dataset.talk = talk ? '1' : '0';
    }
  }
  // The side every node of a turn takes (data-talk: 1 — the talk with the model, 0 — the conversation with the
  // person), by the server's word on the turn or the list of lex-chat-money.js; the clean view of a chat of a person
  // reads it (lex-profi.js paintHidden), one rule with the iPhone (MessageKinds.isTalk).
  const sideOf = (t) => (global.LexChatMoney && global.LexChatMoney.kindTalk ? global.LexChatMoney.kindTalk(t.origin, t.talk) : null);

  // ── Drawn in parts (30.11.2026) ───────────────────────────────────────────────────────────────────────────────────
  // A long chat draws its end — or more, down from the place it stands on (the first unread, the entry of a tapped
  // notification, an answer the server writes) — and keeps the turns read before it as data (`held`); they are drawn by
  // parts over the first message as the reader comes to them, and the message under his eyes does not move. What is drawn
  // stays drawn until another chat opens: nothing selected, found or playing is taken away. A place that needs a message
  // not drawn yet draws up to it first (drawTo: a jump, a quote, a notification), a search in the chat, ⌘A and ⌘F — all
  // of it (drawAll). The feeds of Extended Mind lay themselves out and stand whole (100–200 entries).
  let drawsN = 0;
  const PART = 60;          // the turns a chat opens with
  const WHOLE = 80;         // a chat of so many stands whole
  const MORE = 40;          // drawn at a time
  const BEFORE = 12;        // the turns over the place a chat stands on
  let held = [];            // the turns read and not drawn, oldest first: the last of them stands right over the first drawn
  let cellCtx = { chat: null, opts: {} };
  const msOf = (t) => Date.parse((t && t.authoredAt) || '');
  const voiceOf = (t) => !!t && (t.origin === 'voice' || String(t.uid || '').indexOf('voice:') === 0);
  // A voice talk is not cut by the edge of what is drawn (its row says when it began and how long it was).
  function talkStart(list, i) {
    let at = i;
    for (;;) {
      let v = at;
      while (v < list.length && !voiceOf(list[v])) v += 1;
      let b = at - 1;
      while (b >= 0 && !voiceOf(list[b])) b -= 1;
      if (v >= list.length || b < 0 || !(msOf(list[v]) - msOf(list[b]) <= VOICE_GAP_MS)) return at;
      at = b;
    }
  }
  // The talk with Lex of one message that went is not cut either (its mark says how many, a press shows them all).
  const SENT_ORIGINS = ['folder_out', 'profi_sent'];
  const TALK_REACH = 300;
  function partStart(list, i) {
    const at = talkStart(list, i);
    if (!profiChat || at <= 0) return at;
    let b = at;
    let seen = false;
    while (b > 0 && at - b < TALK_REACH && SENT_ORIGINS.indexOf(list[b - 1].origin) < 0) { b -= 1; seen = seen || sideOf(list[b]) === true; }
    return seen ? talkStart(list, b) : at;
  }
  // Where the drawn part of these turns begins. keep — the chat stays as it is drawn now (read again where it stands).
  function startOf(list, opts, keep) {
    if (qFeed || rFeed || emLane != null || list.length <= WHOLE) return 0;
    let start = list.length - PART;
    const from = (i, over) => { if (i >= 0) start = Math.min(start, Math.max(0, i - over)); };
    const since = opts && opts.incoming && opts.incoming.since ? Date.parse(opts.incoming.since) : NaN;
    if (Number.isFinite(since)) from(list.findIndex((t) => msOf(t) > since), BEFORE);
    if (opts && opts.focusUid) from(list.findIndex((t) => String(t.uid) === String(opts.focusUid)), BEFORE);
    from(list.findIndex((t) => t.live && t.opId), 1);
    if (keep) {
      const drawn = new Set([...elTurns.children].map((n) => n.dataset && n.dataset.uid).filter(Boolean));
      from(list.findIndex((t) => t.uid && drawn.has(String(t.uid))), 0);
    }
    return partStart(list, start);
  }
  const heldAt = (uid) => held.findIndex((t) => String(t.uid) === String(uid));
  // The last `count` of the held turns drawn over the first message; what the reader looks at stays.
  function drawEarlier(count) {
    if (!held.length || !elThread) return 0;
    const from = partStart(held, Math.max(0, held.length - count));
    const part = held.slice(from);
    held = held.slice(0, from);
    const high = elThread.scrollHeight;
    WcLane.change('earlier', () => drawPart(part));
    if (backTop !== null) backTop += elThread.scrollHeight - high;
    return part.length;
  }
  function drawPart(part) {
    const bits = document.createDocumentFragment();
    for (const t of part) {
      const node = global.LexMessage.cell(t, cellCtx);
      if (!node) continue;
      const sig = t.uid ? sigOf(t, cellCtx.opts) : null;
      if (t.uid) sigsOf.set(String(t.uid), sig);
      if (sig) SIGS.set(node, sig);
      const talk = sideOf(t);
      if (talk !== null) node.dataset.talk = talk ? '1' : '0';
      bits.append(node);
    }
    const place = elTurns.querySelector(':scope > .wc-earlier');
    if (place) place.after(bits); else elTurns.prepend(bits);
    // The order stands over its chat once its first message does.
    const first = held.length ? null : firstCard();
    if (first && first.parentNode !== elTurns) elTurns.prepend(first);
    remark();
    paintModelLines();
    foldVoiceTalks();
    if (profiChat) {
      profiChat.paintHidden(elTurns);
      settleNodes(part);
      if (profiChat.series) profiChat.series(elTurns);
    }
    syncFeet();
    paintSteps();
    if (lastMoney) {
      drawPrices(elTurns.querySelectorAll('.wc-turn[data-uid]'), lastMoney);
      paintBrainMarks();
    }
  }
  function drawTo(uid) {
    const i = heldAt(uid);
    if (i >= 0) drawEarlier(held.length - i + BEFORE);
    return i >= 0;
  }
  function drawAll() { return drawEarlier(held.length); }
  // The reader comes to the first drawn message: the next part is drawn while it is still two screens away, when the
  // scroll rests (a place put back while a wheel's scroll goes on cuts its tail, measured in WebKit) — or at once, when
  // less than half a screen is left.
  const SCROLL_END = 'onscrollend' in global;
  let fillTimer = 0;
  let filling = false;
  function fillAbove(rest) {
    if (filling || !elThread || !elThread.clientHeight) return;
    clearTimeout(fillTimer);
    const high = elThread.clientHeight;
    if (held.length) {
      const want = Math.max(1600, high * 2);
      if (elThread.scrollTop >= want) return;
      if (!rest && elThread.scrollTop > high * 0.5) { fillTimer = setTimeout(() => fillAbove(true), SCROLL_END ? 600 : 250); return; }
      filling = true;
      try { for (let i = 0; i < 30 && held.length && elThread.scrollTop < want; i += 1) drawEarlier(MORE); } finally { filling = false; }
    }
    // Everything read is drawn and the top is near: the earlier history of the server.
    const place = held.length ? null : elTurns.querySelector(':scope > .wc-earlier');
    if (place && typeof place._lexLoad === 'function' && place.getBoundingClientRect().bottom > elThread.getBoundingClientRect().top - EARLIER_PX) place._lexLoad();
  }
  function forgetParts() {
    held = [];
    clearTimeout(fillTimer);
  }

  // ── A voice talk in the feed (docs/spec/30-voice.md, «Живой разговор» и «Разговор в ленте») ──────────────────────
  // While a talk goes on, a line «Voice talk · 19:20» with a pulsing dot stands over its first turn; the person's words
  // come as they are recognised, Lex's answer word by word — faint until spoken. When it ends, its run of voice turns
  // folds into one row «Voice talk · N min» (start time, chevron) that opens and closes the transcript in place; an
  // answer sent as text during the talk stays visible when folded. The same rule after a reload: a run is voice turns
  // (class wc-turn-voice or a «voice:» uid) with no more than five minutes between two of them — the rule of the iPhone
  // (VoiceTalkLine.swift, В7.70), except that a written turn between them does not end the run.
  const VOICE_GAP_MS = 300 * 1000;
  let voiceTalk = null;          // the talk going on now: { line, first }
  const openTalks = new Set();   // the talks the reader unfolded, by the uid of their first turn
  const lostTalks = new Set();   // the talks that ended with the connection lost (seen on this page only)
  // { key, anchor, node } — «Connection lost · Continue» under the last such talk (key: its first turn), or — a talk that
  // ended before anything was said, so there is no talk to stand under — under the turn that was last in the feed then
  // (anchor), or at the end of the feed (neither).
  let lostCard = null;
  let lostPlace = null;          // { key, anchor } of the last card, for the card again after a «Continue» that failed
  const voiceIcon = (name) => WcUI.icon(name);
  const isVoiceTurn = (n) => n.classList.contains('wc-turn')
    && (n.classList.contains('wc-turn-voice') || String(n.dataset.uid || '').indexOf('voice:') === 0);
  const talkKey = (first) => String(first.dataset.uid || first.dataset.at || '');
  const clockOf = (ms) => (global.LexMessage && global.LexMessage.timeOf ? global.LexMessage.timeOf(new Date(ms)) : '');

  // The words of a spoken answer, each a span that knows where it ends in the raw text (data-end): a count of
  // characters heard marks them said. The marks of Markdown are left out of the words; an answer heard to its end is
  // drawn with its Markdown when the talk ends (endVoice), as after a reload. prev — the words drawn so far: only what
  // came since is added, the last word grows in place.
  function voiceWords(bubble, raw, prev) {
    const toks = [];
    const re = /\S+\s*/g;
    let m;
    while ((m = re.exec(raw))) toks.push({ text: m[0], end: m.index + m[0].replace(/\s+$/, '').length });
    let words = prev && prev.spans.length && raw.indexOf(prev.raw) === 0 ? prev : null;
    if (!words) {
      bubble.replaceChildren();
      bubble.classList.add('wc-voice-words');
      words = { raw: '', spans: [] };
    }
    for (let i = Math.max(0, words.spans.length - 1); i < toks.length; i++) {
      let sp = words.spans[i];
      if (!sp) { sp = el('span.wc-vw'); bubble.append(sp); words.spans.push(sp); }
      const shown = toks[i].text.replace(/\*\*|__|`/g, '');
      if (sp.textContent !== shown) sp.textContent = shown;
      sp.dataset.end = String(toks[i].end);
    }
    words.raw = raw;
    return words;
  }
  // Mark the words heard (entry.said characters). → where the last word heard ends.
  function voiceSaid(entry) {
    let heard = 0;
    for (const sp of (entry.words ? entry.words.spans : [])) {
      const end = Number(sp.dataset.end) || 0;
      const on = end <= entry.said;
      if (sp.classList.contains('is-said') !== on) sp.classList.toggle('is-said', on);
      if (on) heard = end;
    }
    return heard;
  }
  // The small line under an answer cut off: «Interrupted», or «Connection lost» in red with its icon.
  function voiceLabel(turn, text, bad) {
    for (const n of turn.querySelectorAll(':scope > .wc-vlabel')) n.remove();
    if (!text) return;
    const bubble = turn.querySelector(':scope > .wc-bubble');
    const label = el('.wc-vlabel' + (bad ? '.is-bad' : ''), {}, [bad ? voiceIcon('wifiOff') : null, text]);
    if (bubble) bubble.after(label); else turn.append(label);
  }
  // A stored answer cut off mid-speech (cut_voice, spoken_chars): drawn as it was heard.
  function paintVoiceCut(turn, raw, chars) {
    const bubble = turn.querySelector(':scope > .wc-bubble');
    if (!bubble) return;
    const entry = { words: voiceWords(bubble, String(raw || ''), null), said: Math.max(0, Number(chars) || 0) };
    voiceSaid(entry);
    voiceLabel(turn, 'Interrupted', false);
  }

  // The first turn of a talk opens it: the line «Voice talk · 19:20» goes in just before it.
  function voiceTalkOpen(turn) {
    if (voiceTalk && voiceTalk.line.isConnected) return;
    if (lostCard) { lostCard.node.remove(); lostCard = null; }
    const line = el('.wc-vtalk-start', { role: 'status' }, [el('i', { 'aria-hidden': 'true' }), 'Voice talk · ' + clockOf(Date.now())]);
    voiceTalk = { line, first: turn };
    elTurns.append(line);
  }
  // The talk ended: its line goes, the run folds; lost — the row says «connection lost» and the card goes under it. A talk
  // in which nothing was said has no run to stand under: its card stands under the last turn of the feed (V3 of the
  // tester, 19.12.2026: such a talk went out with no word at all).
  function voiceTalkClose(opts) {
    const talk = voiceTalk;
    voiceTalk = null;
    if (talk) talk.line.remove();
    // The turns of the talk are no longer live (a talk that waited for the network kept them live across the wait).
    for (const n of elTurns ? elTurns.querySelectorAll(':scope > .wc-turn[data-vlive]') : []) delete n.dataset.vlive;
    if (opts.lost) {
      if (talk && talk.first.isConnected) {
        const key = talkKey(talk.first);
        lostTalks.add(key);
        lostPlace = { key, anchor: null };
      } else {
        const turns = elTurns ? elTurns.querySelectorAll(':scope > .wc-turn') : [];
        const lastTurn = turns.length ? turns[turns.length - 1] : null;
        lostPlace = { key: null, anchor: lastTurn ? talkKey(lastTurn) : null };
      }
      if (lostCard) lostCard.node.remove();
      lostCard = Object.assign({ node: lostCardNode(opts) }, lostPlace);
    }
    foldVoiceTalks();
    WcLane.why('voice');
  }
  function lostCardNode(opts) {
    // The second button of the standard (LexMessage.button, В7.7) with the wave of a voice talk.
    const again = global.LexMessage.button({ label: 'Continue', icon: voiceIcon('wave') });
    again.addEventListener('click', () => {
      if (lostCard) { lostCard.node.remove(); lostCard = null; }
      if (typeof opts.onCallAgain === 'function') opts.onCallAgain();
    });
    return el('.wc-vcard.wc-vcard-lost', { role: 'status' }, [
      voiceIcon('wifiOff'),
      el('.wc-vcard-body', {}, [
        el('b', { text: 'Connection lost' }),
        el('span', { text: opts.text || 'The talk is saved above. Continue picks it up from where it stopped.' }),
        el('.wc-vcard-actions', {}, [again]),
      ]),
    ]);
  }
  function talkRow(run, key, open) {
    const mins = Math.max(1, Math.ceil(Math.max(0, run.lastAt - run.firstAt) / 60000));
    const label = el('span.wc-vtalk-label', {}, [el('b', { text: 'Voice talk' }), ' · ' + mins + ' min']);
    if (lostTalks.has(key)) label.append(' · ', el('span.is-lost', { text: 'connection lost' }));
    const row = el('button.wc-vtalk-row', {
      type: 'button', 'aria-expanded': String(open),
      onclick: () => {
        if (openTalks.has(key)) openTalks.delete(key); else openTalks.add(key);
        foldVoiceTalks();
      },
    }, [el('span.wc-vtalk-icon', {}, [voiceIcon('wave')]), label,
      el('span.wc-vtalk-time', { text: Number.isFinite(run.firstAt) ? clockOf(run.firstAt) : '' }), voiceIcon('chevronDown')]);
    // The day line of the feed (LexMessage.mark) stands over the row, not between the row and its talk.
    if (run.first.dataset.at) row.dataset.at = run.first.dataset.at;
    return row;
  }
  // Find the talks among the turns and fold each finished one under its row (again after every change of the feed).
  function foldVoiceTalks() {
    if (!elTurns) return;
    const runs = [];
    let run = null;
    let pending = [];
    const close = () => { if (run) runs.push(run); run = null; pending = []; };
    for (const n of elTurns.children) {
      if (!n.classList.contains('wc-turn')) continue;
      if (isVoiceTurn(n)) {
        const at = Date.parse(n.dataset.at || '');
        if (run && Number.isFinite(at) && Number.isFinite(run.lastAt) && at - run.lastAt <= VOICE_GAP_MS) {
          run.texts.push(...pending);
          pending = [];
          run.voice.push(n);
          run.lastAt = at;
        } else {
          close();
          run = { voice: [n], texts: [], firstAt: at, lastAt: at, first: n, live: false };
        }
        if (n.dataset.vlive === '1') run.live = true;
      } else if (run) pending.push(n);
    }
    close();
    // What each turn of a talk carries, and the row of each talk: only what changed is touched.
    const look = new Map();
    const rows = [];
    let card = null;
    for (const r of runs) {
      if (r.live) continue;
      const key = talkKey(r.first);
      const open = openTalks.has(key);
      rows.push({ r, key, open, sig: JSON.stringify([key, open, lostTalks.has(key), r.firstAt, r.lastAt, r.first.dataset.at || '']) });
      for (const n of r.voice) look.set(n, open ? 'v' : 'vf');
      for (const n of r.texts) look.set(n, 't');
      if (lostCard && lostCard.key === key) card = r.voice[r.voice.length - 1];
    }
    for (const n of elTurns.children) {
      if (!n.classList.contains('wc-turn')) continue;
      const k = look.get(n) || '';
      n.classList.toggle('is-vt', !!k);
      n.classList.toggle('is-vt-folded', k === 'vf');
      n.classList.toggle('is-vt-text', k === 't');
    }
    const stand = [...elTurns.querySelectorAll(':scope > .wc-vtalk-row')];
    const same = stand.length === rows.length && rows.every((w, i) => stand[i]._lexSig === w.sig && stand[i].nextElementSibling === w.r.first);
    if (!same) {
      for (const n of stand) n.remove();
      for (const w of rows) {
        const row = talkRow(w.r, w.key, w.open);
        row._lexSig = w.sig;
        row.classList.toggle('lex-profi-hidden', w.r.first.classList.contains('lex-profi-hidden'));
        w.r.first.before(row);
      }
    }
    if (lostCard && !lostCard.key) {
      // The card of a talk with nothing said: under the turn that was last when it ended, or at the end of the feed.
      if (lostCard.anchor) card = [...elTurns.children].find((n) => n.classList.contains('wc-turn') && talkKey(n) === lostCard.anchor) || null;
      else if (lostCard.node.parentNode !== elTurns) elTurns.append(lostCard.node);
      if (!lostCard.anchor) return;
    }
    if (lostCard && !card) lostCard.node.remove();
    else if (card && lostCard.node.previousElementSibling !== card) card.after(lostCard.node);
  }

  const menuNow = () => { const f = partOf('menuIn'); return f && elTurns ? f(elTurns) : null; };
  // The drawing of renderTurns: what stands in the lane and, at the end, where the chat stands. again — the chat is read
  // again where it stands.
  // other — the lane held another chat till now
  function drawTurns(turns, opts, again, other) {
    // The reader stood where the chat put him (he has not let the follow go): the new line may still place him.
    const untouched = WcLane.following || !(opts && opts.keepPlace);
    const reading = again && !WcLane.following;
    if (!(opts && opts.keepPlace)) backTop = null;
    incoming = (opts && opts.incoming) || null;
    // The line «N new messages» stands where the opening put it while the chat is shown (03.12.2026, «без скачков»): a later
    // reading that says another moment of the last visit (the list held an older one, another device opened the chat) does
    // not move it, nor the reader with it — before, the line went away from over the reader, or the chat jumped to it.
    if (!again) placedSince = null;
    if (incoming && placedSince && placedSince.key === (incoming.key || '') && placedSince.since !== incoming.since) {
      incoming = Object.assign({}, incoming, { since: placedSince.since });
    }
    const keptNews = elThread.scrollTop;
    live.clear();
    edits.clear();
    followedNow = null;
    if (qFeed) qTurns.clear();
    if (rFeed) rTurns.clear();
    const stood = new Map();
    for (const n of elTurns.children) {
      if (n.classList.contains('wc-turn') && n.dataset.uid && !stood.has(n.dataset.uid)) stood.set(n.dataset.uid, n);
    }
    // The messages under the hand (a selection, an open menu) stay as they stand; what differs of them is owed.
    const hand = again ? heldNow() : null;
    let owed = false;
    const nodes = [];
    const list = turns;
    // A long chat draws its end; the rest of what was read waits (drawEarlier).
    const start = startOf(list, opts, again);
    if (!again) forgetParts();
    held = list.slice(0, start);
    if (profiChat && profiChat.know) profiChat.know(held);
    // An order chat begins with its order, as the first message of the client (lex-profi.js firstMessage).
    const first = held.length ? null : firstCard();
    if (first) nodes.push(first);
    // A feed shows its latest entries; the earlier ones come when the reader reaches its top (earlierPlace).
    const earlier = opts && opts.emEarlier ? earlierPlace(opts.emEarlier) : null;
    if (earlier) nodes.push(earlier);
    // Every turn is drawn by the one cell of a message (LexMessage.cell, lex-message.js): its kind names its drawer —
    // the drawers of this file (turnNode, emNode, registered over the object), or the chat of a person, a group, an
    // order or an agent (lex-profi.js messageNode, callNode).
    cellCtx = { chat: profiChat, opts: opts || {} };
    const sigs = new Map();
    let kept = 0;
    list.slice(start).forEach((t) => {
      // The feed of questions: a question takes its place after the loop (paintQuestions), the
      // server's line after an answer is said by the line of its question.
      if (qFeed && t.origin === 'em_question' && t.uid) { qTurns.set(String(t.uid), t); return; }
      if (qFeed && t.origin === 'em_status') return;
      // The feed of requests: a record with its task takes its place after the loop (paintRequests).
      if (rFeed && t.origin === 'em_request' && t.uid && t.emEntry && t.emEntry.task) { rTurns.set(String(t.uid), t); return; }
      const uid = t.uid ? String(t.uid) : '';
      const sig = uid && !sigs.has(uid) ? sigOf(t, opts) : null;
      if (uid && !sigs.has(uid)) sigs.set(uid, sig);
      const at = uid ? stood.get(uid) : null;
      const under = !!(at && hand && hand.has(at) && !at.classList.contains('is-streaming'));
      if (under && SIGS.get(at) !== sig) owed = true;
      let node = under ? at : sig ? (keptNode(at, t, sig) || adopted(at, t, sig) || morphed(at, t, sig)) : null;
      if (node) { stood.delete(uid); kept += 1; } else {
        node = global.LexMessage.cell(t, cellCtx);
        if (node && sig) SIGS.set(node, sig);
      }
      if (!node) return;
      nodes.push(node);
      const talk = sideOf(t);
      if (talk !== null) node.dataset.talk = talk ? '1' : '0';
    });
    sigsOf = sigs;
    if (owed) owe('held', () => WcThread.renderTurns(turns, Object.assign({}, opts, WcLane.following ? { keepDrawn: true } : { keepPlace: true })));
    else waiting.delete('held');
    if (!other) keepOwn(nodes, sigs);
    // The bubbles that go now: the words chosen in them go with them.
    if (global.WcWordPick) {
      if (!kept) WcWordPick.forgetAll();
      else {
        const stay = new Set(nodes);
        for (const n of elTurns.children) if (!stay.has(n)) for (const x of n.querySelectorAll('.wc-bubble')) WcWordPick.forgetBubble(x);
      }
    }
    layOut(nodes, kept > 0);
    paintQuestions();
    paintRequests();
    remark();
    paintModelLines();
    // The finished voice talks fold under their rows (after the day lines: a row takes the day line of its talk).
    foldVoiceTalks();
    // The visit of this drawing (wc-app.js incomingOpts: the chat and the moment it was last open): what was read
    // in it stays read through a repaint; a new visit counts anew and is placed on its new line once.
    const vKey = incoming && incoming.since ? `${incoming.key || ''}|${incoming.since}` : null;
    if (vKey !== visitKey) { visitKey = vKey; seenIds.clear(); placedKey = null; }
    const newLine = vKey && placedKey !== vKey ? elTurns.querySelector(':scope > .lex-msg-new:not(.is-answer)') : null;
    if (vKey) { placedKey = vKey; placedSince = { key: incoming.key || '', since: incoming.since }; }
    // After the day lines and the rows of the voice talks: what is off the screen takes them with it.
    if (profiChat) profiChat.paintHidden(elTurns);
    settleNodes(list.slice(start));
    // The runs of messages are told here, not only by their observer: the place is put right by the final heights.
    if (profiChat && profiChat.series) profiChat.series(elTurns);
    setEmpty(!elTurns.childElementCount);
    syncFeet();
    paintSteps();
    // A chat that is only the news starts at its first line. A card that was on
    // screen before its chat came stays where the person is reading.
    const newsOnly = list.length === 1 && list[0].origin === 'news';
    // The third exception: a tapped notification of an entry of a feed leads to that entry — a
    // question, or the pack that holds it.
    const focus = opts && opts.focusUid ? [...elTurns.querySelectorAll('.wc-turn[data-uid]')]
      .find((n) => n.dataset.uid === String(opts.focusUid) || (n.dataset.uids || '').split(' ').includes(String(opts.focusUid))) : null;
    // (a menu open over a message holds the place: a scroll would close it)
    const onNew = !!newLine && !focus && !newsOnly && !reading && untouched && !(again && menuNow());
    if (focus) {
      revealTalk(focus);
      WcLane.toNode(focus, { where: 'middle' });
      const lit = focus.querySelector('.lex-q') || focus;
      lit.classList.add('is-focus');
      setTimeout(() => lit.classList.remove('is-focus'), 1200);
    } else if (newsOnly) WcLane.toTop(opts && opts.keepPlace ? keptNews : 0);
    // The line «N new messages» a little under the top: room for the floating date over it.
    else if (onNew) WcLane.toNode(newLine, { under: 44, take: 'end' });
    if (WcLane.following) elJump.hidden = true;
  }

  // A message of the talk with Lex off the screen, led to by the search, a link or a quote: its talk is shown.
  function revealTalk(node) {
    if (node && node.classList.contains('lex-profi-hidden') && profiChat && profiChat.reveal) profiChat.reveal(node);
  }
  function reveal(node) {
    if (node.classList.contains('is-vt-folded')) {
      let row = node.previousElementSibling;
      while (row && !row.classList.contains('wc-vtalk-row')) row = row.previousElementSibling;
      if (row && row.getAttribute('aria-expanded') === 'false') row.click();
    }
    for (const b of node.querySelectorAll('.lex-more')) if (b.lexMore && b.lexMore.over && b.classList.contains('is-folded')) b.lexMore.btn.click();
    // The text of a voice message, folded under its «→A» (lex-message.js, voiceTextButton): opened, the found words show.
    for (const b of node.querySelectorAll('.lex-voice-totext[aria-expanded="false"]')) b.click();
    // The digest of a file, folded under its button in the line of the time (digestFold): opened, the found words show.
    for (const b of node.querySelectorAll('.lex-dg-btn[aria-expanded="false"]')) b.click();
  }

  const WcThread = {
    seedSteps,
    stepsKnown,
    dressStill,
    init(h) {
      hooks = h || {};
      elThread = document.getElementById('wc-thread');
      elTurns = document.getElementById('wc-turns');
      elEmpty = document.getElementById('wc-empty');
      elJump = document.getElementById('wc-jump');
      // The corner of the lane (index.html): «@» over «down», the count on «down»; the bubble «typing» under the turns.
      elCorner = document.getElementById('wc-corner');
      elAt = document.getElementById('wc-jump-at');
      elAtCount = elAt ? elAt.querySelector('.wc-jump-count') : null;
      elCount = elJump ? elJump.querySelector('.wc-jump-count') : null;
      elTyping = document.getElementById('wc-typing');
      // The runs of messages in a chat of a person (as in Telegram; lex-profi.js series): reckoned again whenever the
      // lane changes — drawn, a message drawn again, older history over it, a day line or a fold put — after the change
      // and before the frame is painted. Other chats have no profiChat and are not touched.
      if (elTurns && typeof MutationObserver === 'function') {
        new MutationObserver(() => { if (profiChat && profiChat.series) profiChat.series(elTurns); })
          .observe(elTurns, { childList: true });
      }
      // Знак Lex на пустом экране. Приходит из общего с расширением
      // lex-brand-mark.js — одна копия буквы на обе поверхности; в разметке
      // остаётся пустой контейнер.
      const logo = document.getElementById('wc-empty-logo');
      if (logo && global.LexBrandMark) logo.innerHTML = LexBrandMark.svgMarkup(48);

      // Where the lane stands: its one owner (wc-lane.js).
      WcLane.init({
        bars: () => { if (hooks.bars) hooks.bars(); },
        // A scroll, the reader's or its own: the floating date and the corner; the next part of what was read is drawn as
        // the reader comes to it.
        // The floating date shows for the reader's hand only: a scroll the lane makes itself (it follows a new line at the
        // end) does not flash it (03.12.2026).
        // His own scroll is his action: a long answer whose end it brought on the screen is read (answerTry).
        scrolled: (bySelf) => { paintDays(!bySelf); paintJump(); fillAbove(false); ansEnd = null; if (!bySelf && ansOn) answerTry('scroll'); },
        left: () => paintJump(),
        // The size of the lane (laned) or of what is in it: a picture decoded, the window resized.
        sized: (laned) => {
          ansEnd = null;
          if (laned) { fillAbove(true); paintDays(false); }
          paintJump();
        },
        info: laneInfo,
        // The message whose menu is open stays where it is on the screen while an answer grows under it, as when the chat is
        // read again (renderTurns); who read at the end is there again once the menu is closed.
        lit: () => { const n = menuNow(); if (n) owe('end', () => WcLane.toEnd({ smooth: true })); return n; },
      });
      if (SCROLL_END) elThread.addEventListener('scrollend', () => fillAbove(true), { passive: true });
      // A quote leads to its message (lex-profi.js openQuote knows the messages drawn): drawn before the press is heard.
      elTurns.addEventListener('click', (e) => {
        const q = held.length && e.target && e.target.closest ? e.target.closest('.lex-quote') : null;
        const turn = q && q.closest('.wc-turn[data-uid]');
        if (!turn) return;
        const look = profiChat && profiChat.data && profiChat.data.looks ? profiChat.data.looks[turn.dataset.uid] : null;
        const uid = look && look.quote && look.quote.uid ? String(look.quote.uid) : null;
        if (uid) drawTo(uid); else drawAll();
      }, true);
      // The whole chat before the browser selects all of it, looks in it for words or goes to its beginning.
      document.addEventListener('keydown', (e) => {
        if (!held.length || !elThread.clientHeight) return;
        const t = e.target;
        const edit = !!(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '')));
        const cmd = e.metaKey || e.ctrlKey;
        if ((cmd && e.code === 'KeyF') || (!edit && ((cmd && e.code === 'KeyA') || e.key === 'Home' || (e.metaKey && e.key === 'ArrowUp')))) drawAll();
      }, true);
      document.addEventListener('focusin', (e) => {
        if (held.length && e.target && e.target.closest && e.target.closest('#wc-find')) drawAll();
      });

      // A finger has no hover (23.11.2026, В7.78): a touch of a message of a talk with Lex shows its row of actions —
      // one message at a time; a touch of another moves it there, a second touch of the same one hides it. The last
      // answer shows its row anyway. A touch of a button, a link or a field is that control's own.
      let touchDown = false;
      elTurns.addEventListener('pointerdown', (e) => { touchDown = e.pointerType === 'touch' || e.pointerType === 'pen'; }, true);
      elTurns.addEventListener('click', (e) => {
        if (!touchDown) return;
        touchDown = false;
        const t = e.target;
        if (t && t.closest && t.closest('button, a[href], input, textarea, select, [contenteditable="true"]')) return;
        const turn = t && t.closest ? t.closest('#wc-turns > .wc-turn') : null;
        const on = turn && turn.querySelector(':scope > .wc-turn-foot > .lex-answer-row, .lex-answer-row-price') ? turn : null;
        for (const n of elTurns.querySelectorAll(':scope > .wc-turn.is-touched')) if (n !== on) n.classList.remove('is-touched');
        if (on) on.classList.toggle('is-touched');
      });

      // After a press on a quote the button «down» first brings the reader back to where he pressed it (as in
      // Telegram), the next press — to the end.
      // Then, while unread messages stand below the screen, it goes to the first of them; then to the end, and the chat
      // follows the end again (the canvas «Служебное ленты», 29.11.2026).
      elJump.addEventListener('click', () => {
        if (backTop !== null) {
          const top = backTop;
          backTop = null;
          WcLane.toTop(top, { smooth: true });
          paintJump();
          return;
        }
        const below = firstUnreadBelow();
        if (below) { toUnread(below); return; }
        elJump.hidden = true;
        answerPressed('down');
        WcLane.toEnd({ smooth: true });
      });
      // «@»: to the first unread message that mentions the owner — the jump of the chat to a message (showTurn).
      if (elAt) elAt.addEventListener('click', () => {
        const n = unreadTurns().find(mentionsMe);
        if (n && n.dataset.uid) WcThread.showTurn(n.dataset.uid);
        else if (n) toUnread(n);
      });
      WcBus.subscribe((msg) => {
        if (msg.type === 'STREAM_CHUNK') WcThread.chunk(msg);
        else if (msg.type === 'STREAM_DONE') WcThread.done(msg);
        else if (msg.type === 'STREAM_ERROR') WcThread.error(msg);
        else if (msg.type === 'STREAM_TOOL') WcThread.tool(msg);
        else if (msg.type === 'STREAM_THINK') WcThread.think(msg);
        else if (msg.type === 'STREAM_HELPER') WcThread.helper(msg);
        else if (msg.type === 'STREAM_PLAN') WcThread.plan(msg);
        else if (msg.type === 'STREAM_THOUGHT') WcThread.thought(msg);
        else if (msg.type === 'STREAM_WAIT') WcThread.wait(msg);
        else if (msg.type === 'STREAM_BOOT') WcThread.boot(msg);
        else if (msg.type === 'WC_TURN_MODEL') WcThread.setTurnModel(msg);
        else if (msg.type === 'WC_TURN_UIDS') WcThread.setTurnUids(msg);
        else if (msg.type === 'STREAM_USER_TEXT' && msg.bubblePick) WcThread.setLastUserPick(msg.bubblePick, msg.bubbleRest || '');
        else if (msg.type === 'STREAM_USER_TEXT' && msg.laterText) WcThread.setLastUserPreset(msg.laterText);
        // После перерисовки пузыря: куда лёг ход — в урок или в отдельный
        // разговор заготовки (msg.apartKey).
        if (msg.type === 'STREAM_USER_TEXT') WcThread.settleApart(msg.requestId, msg.apartKey || null);
      });
    },

    clear() {
      forgetOwed();
      if (global.WcWordPick) WcWordPick.forgetAll();
      live.clear();
      edits.clear();
      incoming = null;
      backTop = null;
      forgetParts();
      sigsOf = new Map();
      card = null;
      WcLane.fresh();
      WcLane.change('clear', () => elTurns.replaceChildren());
      // The chat on its way out (wc-app.js embedOpen) is out: what comes here now is of the one pressed — the grey bubbles of
      // its loading stood unseen under this class until the server answered, over an empty place (29.12.2026).
      elThread.classList.remove('is-leaving');
      ownTurns.clear();
      laneChat = null;
      answerForget();
      elJump.hidden = true;
      // Another chat: its unread, its typing, its place on the new line are its own.
      visitKey = null;
      placedKey = null;
      placedSince = null;
      seenIds.clear();
      if (seenWatch) { seenWatch.disconnect(); seenWatch = null; }
      typing = [];
      paintTyping();
      paintJump();
      setEmpty(true);
    },

    // The order chat that is open, or null (lex-profi.js createChat). Its turns are bubbles,
    // as in Telegram: the list carries the class of the common parts (lex-message.css).
    // The chat of a person, a group or an order on the screen and its name as in the list (lex-profi.js chatName); null — none.
    profiChatName() {
      return profiChat && profiChat.data && profiChat.name ? { key: String(profiChat.data.chatKey || ''), name: profiChat.name() } : null;
    },
    setProfiChat(chat) {
      profiChat = chat;
      elTurns.classList.toggle('lex-bubbles', bubblesOn());
      if (profiChat && profiChat.series) profiChat.series(elTurns);
    },

    // The feed «Разбор»: which tab is on the screen — 'people', 'work', 'all'; null — not this
    // feed. A record of another tab is off the screen, the day lines and «Новые» stand only over
    // what is shown, and the feed stands on its end, as a chat that just opened.
    setEmLane(lane) {
      const was = emLane;
      emLane = lane || null;
      elTurns.classList.toggle('is-intake', emLane != null);
      elTurns.classList.toggle('lex-bubbles', bubblesOn());
      if (emLane == null) { emOpenUids.clear(); emTurnsByUid.clear(); }
      for (const n of elTurns.querySelectorAll('.wc-turn-em[data-lane]')) n.hidden = !laneShows(n.dataset.lane);
      remark();
      if (emLane != null && was != null && was !== emLane) {
        elJump.hidden = true;
        WcLane.fresh();
        WcLane.settle('tab');
      }
    },

    // The press on «База задала тебе вопрос» of a record: (the words of its questions) → the page
    // opens the question.
    setEmQuestion(fn) { emQuestionHook = fn; },

    // The boxes of an order chat, from what the server says now.
    paintProfiBoxes() {
      if (!profiChat) return;
      const hand = heldNow();
      for (const t of elTurns.querySelectorAll('.wc-turn-assistant[data-uid]')) {
        if (t.classList.contains('is-streaming') || !t.dataset.raw) continue;
        const bubble = t.querySelector('.wc-bubble');
        if (hand.has(t)) { if (t.querySelector('.lex-profi-boxes')) owe('profi-boxes', () => WcThread.paintProfiBoxes()); continue; }
        if (bubble && t.querySelector('.lex-profi-boxes')) profiChat.paintAnswer(t, bubble, t.dataset.raw, BODY, false);
      }
      const chat = profiChat;
      // The time under a finished answer and a talk gone off the screen change the height: a reader at the end stays there.
      WcThread.still(() => { chat.paintHidden(elTurns); if (chat.series) chat.series(elTurns); }, null, true);
    },


    // Turns came while the chat is open: the screen stays where the person reads.
    repaintKeepingPlace(turns, opts) {
      // The reader who let the follow go (a move of his own up, however small) is not at the end: the message he reads
      // stays where it stands.
      WcThread.renderTurns(turns, Object.assign({}, opts, WcLane.following ? { keepDrawn: true } : { keepPlace: true }));
    },

    // The feed changes by fn (the talk with Lex shown or hidden, lex-profi.js): the turn `node` — the message pressed —
    // stays where it stands on the screen; none — a reader at the end stays at the end, else the first message seen stays.
    still(fn, node, keep) {
      if (!elThread) { fn(); return; }
      WcLane.change('view', fn, { node, loose: !node && !keep });
      elJump.hidden = nearBottom() && backTop === null;
      paintDays(false);
      requestAnimationFrame(() => { watchSeen(); paintJump(); fillAbove(true); });
    },
    // The turns of the chat this window has: drawn and read, not drawn yet.
    shownUids() {
      return held.map((t) => (t.uid ? String(t.uid) : '')).filter(Boolean)
        .concat([...elTurns.querySelectorAll('.wc-turn[data-uid]')].map((t) => t.dataset.uid));
    },
    // Everything read, drawn (the search in the chat, ⌘A, ⌘F and the checks).
    drawAll,

    // «Show in chat» of the sheet of a message (В7.37): the chat goes to the message — it stands in the
    // middle of the screen — and its bubble is lit for 1,5 s (a frame 2 --line-strong). The whole chat is
    // on the screen already (an order chat reads all its turns); a message it does not have — false.
    // opts.back — a press on a quote (block 2): the place the reader was is kept for the button «down».
    // opts.reveal — a message found by the search: what hides its words is opened first — the talk with Lex folded or
    // off the screen, a voice talk folded, a long text, the text of a voice message.
    showTurn(uid, opts) {
      drawTo(uid);
      const node = [...elTurns.querySelectorAll('.wc-turn[data-uid]')].find((n) => n.dataset.uid === String(uid));
      if (!node) return false;
      revealTalk(node);
      if (opts && opts.reveal) reveal(node);
      const was = elThread.scrollTop;
      // A message found by the search stays where it was put, however near the end: a chat read again does not follow the end.
      WcLane.toNode(node, { where: 'middle', take: opts && opts.reveal ? 'end' : 'near' });
      // The chat did not move (the message was on the screen): there is no place to come back to.
      const moved = Math.abs(elThread.scrollTop - was) > 8;
      if (opts && opts.back && moved) backTop = was;
      elJump.hidden = nearBottom() && backTop === null;
      const lit = node.querySelector('.lex-bubble, .lex-sticker-pic') || node;
      lit.classList.add('is-focus');
      setTimeout(() => lit.classList.remove('is-focus'), 1500);
      return true;
    },

    // A new or extended entry of the open feed: an extended one takes the place of the old,
    // a new one comes at the end. Nothing else of the chat is touched — an answer of the
    // model stays as the stream left it (its text reaches the server a moment later).
    // fn now; while the mouse is held down over the feed or a block of it is typed in — when that ends. What else the hand
    // holds (a selection, an open menu) stays through the drawing itself (drawTurns). key — one waiting redraw of a kind,
    // the last one wins.
    whenFree(key, fn) {
      if (!pressed()) { fn(); return; }
      waiting.set(key, { fn, idle: false });
    },
    // fn once nothing at all is held here: for what takes the whole page away (its new version).
    whenIdle(key, fn) {
      if (!busy()) { fn(); return; }
      owe(key, fn);
    },
    isBusy: () => busy(),

    upsertEmEntry(t) {
      if (!t || !t.uid) return;
      if (pressed()) { waiting.set(`em:${t.uid}`, { fn: () => WcThread.upsertEmEntry(t), idle: false }); return; }
      // The feed of questions: the question changes in its place, a pack gathers again.
      if (qFeed && (t.origin === 'em_question' || t.origin === 'em_status')) {
        if (t.origin === 'em_question') {
          const uid = String(t.uid);
          if (t.deleted) qTurns.delete(uid); else qTurns.set(uid, t);
          if (t.emView && t.emView.state !== 'open') qUi.pending.delete(uid);
        }
        repaintQuestions();
        setEmpty(!elTurns.childElementCount);
        return;
      }
      // The feed of requests: the record joins its task (or leaves it), the tasks stand again.
      if (rFeed && t.origin === 'em_request') {
        const uid = String(t.uid);
        if (!t.deleted && t.emEntry && t.emEntry.task) { rTurns.set(uid, t); repaintRequests(); return; }
        if (rTurns.delete(uid)) { repaintRequests(); if (t.deleted) return; }
      }
      const old = [...elTurns.querySelectorAll('.wc-turn-em[data-uid]')].find((n) => n.dataset.uid === String(t.uid));
      // The record under the hand (a selection in it, its menu open) changes once it is let go.
      if (old && heldNow().has(old)) { owe(`em:${t.uid}`, () => WcThread.upsertEmEntry(t)); return; }
      WcLane.change('entry', () => {
        if (t.deleted) { if (old) old.remove(); }
        else if (old) old.replaceWith(global.LexMessage.cell(t, { chat: profiChat }));
        else elTurns.append(global.LexMessage.cell(t, { chat: profiChat }));
        remark();
        setEmpty(!elTurns.childElementCount);
      });
    },

    // The feed of questions is open: { onAnswer(uid, choice), onReply({ uids, text }) }; null — it is
    // not. Its turns are bubbles: the list carries the class of the common parts (lex-message.css).
    setQuestionsFeed(hooks) {
      qFeed = hooks || null;
      if (!qFeed) { qTurns.clear(); qUi.pending.clear(); qUi.open.clear(); qUi.packs.clear(); }
      elTurns.classList.toggle('lex-bubbles', bubblesOn());
    },

    // The feed «Обращения к базе» is open (true) or not: its records stand as tasks (paintRequests). Its
    // turns are bubbles: the list carries the class of the common parts (lex-message.css).
    setRequestsFeed(on) {
      rFeed = !!on;
      if (!rFeed) { rTurns.clear(); rUi.open.clear(); rUi.all.clear(); rUi.days.clear(); }
      elTurns.classList.toggle('lex-bubbles', bubblesOn());
    },

    // Is this a news chat? The server wrote its first message.
    hasNewsTurn() { return !!elTurns.querySelector('.wc-turn-news') || held.some((t) => t.origin === 'news'); },

    // ⚠️ THE ONE PLACE WHERE A CHAT DECIDES WHERE IT STANDS WHEN IT IS DRAWN — every chat of the
    // page and of the Mac app comes through here, a new section's chats too. A chat with no unread
    // opens at its end (Gennady, 2026-11-14). A chat with unread (incoming: the moment it was last
    // open) opens on the line «N new messages», a little under the top — once a visit, on the first
    // drawing that knows the moment, and only while the reader has not moved it himself (Gennady,
    // 29.11.2026, the canvas «Служебное ленты»; the line lives until the chat is opened again).
    // The other exceptions: a chat that is only the news starts at its first line, and a repaint
    // (keepPlace, keepDrawn) keeps the place of the reader as any change of the lane does (wc-lane.js): the end at the
    // end, else the message under his eyes where it stood. The place is set in this very call: no frame shows another.
    // How many times a feed was laid here (wc-app.js embedOpen: has the chat pressed been drawn yet).
    draws: () => drawsN,
    renderTurns(turns, opts) {
      // A chat opened, not read again: nothing of the place before is kept.
      // The feed hidden by a press on another chat (wc-app.js embedOpen) is shown with what is drawn now.
      elThread.classList.remove('is-leaving');
      drawsN += 1;
      const again = !!(opts && (opts.keepPlace || opts.keepDrawn || opts.keepFirst));
      if (!again) { WcLane.fresh(); ownTurns.clear(); forgetOwed(); }
      const chat = opts && opts.chat != null ? String(opts.chat) : null;
      const other = chat !== null && laneChat !== null && chat !== laneChat;
      if (chat !== null) laneChat = chat;
      let list = (turns || []).map(asKnown);
      // The albums of a person's chat and the second a fresh photo waits for the rest of its album (lex-profi.js albums).
      if (profiChat && typeof profiChat.albums === 'function') {
        list = profiChat.albums(list, { again, shown: new Set(WcThread.shownUids()),
          rerun: () => WcThread.renderTurns(turns, Object.assign({}, opts, WcLane.following ? { keepDrawn: true } : { keepPlace: true })) });
      }
      // The message whose menu is open stays where it is on the screen (a scroll closes the menu); who read at the end is there
      // again once the menu is closed.
      const lit = again ? menuNow() : null;
      if (lit && WcLane.following) owe('end', () => WcLane.toEnd({ smooth: true }));
      WcLane.change(again ? 'read' : 'open', () => { drawTurns(list, opts, again, other); if (!again) answersOpened(); else answerCheck(); }, lit ? { node: lit } : null);
      requestAnimationFrame(() => {
        watchSeen();
        paintJump();
        paintDays(false);
        fillAbove(true);
      });
    },

    // A page of the earlier history came (wc-app.js emEarlierOf): its turns join what was read and are drawn as the reader
    // comes to them; nothing of the chat on the screen is drawn again. opts.emEarlier — the page before it, or null.
    addEarlier(turns, opts) {
      const have = new Set(WcThread.shownUids());
      const fresh = (turns || []).filter((t) => t && !(t.uid && have.has(String(t.uid))));
      const own = qFeed || rFeed || emLane != null;
      const more = opts && opts.emEarlier;
      // A chat drawn again meanwhile (its first reading with a page before it) says itself whether it has more.
      WcLane.change('earlier', () => {
        const old = elTurns.querySelector(':scope > .wc-earlier');
        if (old) old.remove();
        if (more) elTurns.prepend(earlierPlace(more));
      });
      held = fresh.filter((t) => {
        if (qFeed && t.origin === 'em_question' && t.uid) { if (!qTurns.has(String(t.uid))) qTurns.set(String(t.uid), t); return false; }
        if (qFeed && t.origin === 'em_status') return false;
        if (rFeed && t.origin === 'em_request' && t.uid && t.emEntry && t.emEntry.task) { if (!rTurns.has(String(t.uid))) rTurns.set(String(t.uid), t); return false; }
        return true;
      }).concat(held);
      if (profiChat && profiChat.know) profiChat.know(held);
      // The model of an answer comes with the money of the chat, not with its page.
      for (const t of fresh) {
        const m = t.role === 'assistant' && !t.model && t.uid && lastMoney && lastMoney.answers ? lastMoney.answers.get(String(t.uid)) : null;
        if (m && m.model && m.anchor !== 'question') t.model = global.LexAnswerRow.modelIdOfCharge(m.model, m.effort);
      }
      // A feed of Extended Mind lays itself out whole.
      if (own) {
        WcLane.change('earlier', () => {
          drawAll();
          if (qFeed) repaintQuestions();
          if (rFeed) repaintRequests();
        });
      }
      // The order of a chat and the top of what was read: drawn as the reader comes there.
      fillAbove(false);
      paintJump();
      paintDays(false);
    },

    // The earlier history of a feed or of a chat of a folder: no button — the reader reaches the top of the feed (it comes
    // within a screen, EARLIER_PX) and it is read. While it is on its way, the ladder of loading (lex-skeleton.js,
    // В7.87): nothing for 500 ms, then three skeletons of bubbles over the first message, which does not move — the
    // place of the screen grows above it; at 10 s or at an error the empty state with Retry. The turns that came stand
    // over it, and it stays where it was (renderTurns keepFirst).
    keepAtBottom() { WcLane.settle('field'); },

    // Замена хода заготовки пришла первым кадром — последний свой пузырь
    // заготовки перерисовывается строкой и фразой, до первого слова учителя.
    setLastUserPreset(later) {
      const all = [...elTurns.querySelectorAll('.wc-turn-user')];
      const old = all.pop();
      if (!old || !old.dataset.presetSlot) return;
      const pp = presetParts(later);
      if (!pp || !pp.line) return;
      const imgs = imagesOfNode(old);
      const node = userTurn(global.LexWordPick.presetBubbleText(pp), imgs,
        { presetSlot: old.dataset.presetSlot, editText: pp.phrase, files: filesOfNode(old) });
      intoUserTurn(old, node);
    },

    // Пузырь «translate» из выбранного материала — материалом и допечатанным:
    // сразу при нажатии (wc-app.js) и первым кадром ответа от сервера.
    setLastUserPick(pick, rest) {
      const all = [...elTurns.querySelectorAll('.wc-turn-user')];
      const old = all.pop();
      if (!old || !old.dataset.presetSlot || !pick) return;
      const imgs = imagesOfNode(old);
      // The server says what the press drew already: nothing to change.
      const b0 = old.querySelector('.wc-bubble');
      if (b0 && b0.dataset.lexPick === pick && (b0.dataset.lexRest || '') === String(rest || '')) return;
      const node = userTurn(global.LexWordPick.pickBubbleText(pick, rest), imgs,
        { presetSlot: old.dataset.presetSlot, editText: rest, pick, rest, files: filesOfNode(old) });
      intoUserTurn(old, node);
    },

    // Отдельный разговор заготовки. При нажатии пилюли (режим из списка) —
    // подпись над последним вопросом сразу (key null); первым кадром сервер
    // говорит, куда ход лёг на самом деле: ключ его беседы — подпись остаётся и
    // ключ ложится на вопрос и на ответ этого хода; кадр без ключа — ход ушёл
    // учителю, подпись снимается.
    markLastUserApart(key) {
      const old = [...elTurns.querySelectorAll('.wc-turn-user')].pop();
      if (old) markApart(old, key || null);
    },
    settleApart(requestId, key) {
      const old = [...elTurns.querySelectorAll('.wc-turn-user')].pop();
      const entry = live.get(requestId);
      if (key) {
        if (old) markApart(old, key);
        if (entry && entry.turn) markApart(entry.turn, key);
      } else if (old && old.classList.contains('wc-turn-apart') && !old.dataset.threadKey) {
        unmarkApart(old);
      }
    },

    // opts.opId — the number of the press: the uid of its turn on the server. The bubble stays on the screen until the
    // server has it, whatever is read meanwhile (keepOwn).
    appendUser(text, images, opts) {
      return WcLane.change('send', () => {
        setEmpty(false);
        const node = userTurn(text, images, opts);
        node.dataset.at = new Date().toISOString();
        if (opts && opts.opId && global.LexTurnId) {
          node.dataset.uid = global.LexTurnId.userTurnUid(opts.opId);
          ownTurns.add(node);
        }
        elTurns.append(node);
        paintQuestionTime(node);
        remark();
        if (profiChat) profiChat.paintHidden(elTurns);
        elJump.hidden = true;
        answerPressed('send');
        WcLane.toEnd();
        return node;
      });
    },

    // ── A message that waits for its files (27.11.2026) ──────────────────────
    // The bubble stands at the press; until its files are in the bucket and the turn is handed to the server, the
    // clock «In the queue» (LexMessage.ticks('queued'), В7.2) stands in the row under it, where the time is, and the
    // row is seen without the mouse. Gone — the clock is the tick «Sent» for 1 s (as a button that is done, В7.74),
    // then the row is as under any message of one's own (the chat with the model has no ladder of ticks).
    markQueued(turn, on) {
      if (!turn) return;
      const row = turn.querySelector(':scope > .wc-turn-foot > .lex-answer-row');
      let mark = row && row.querySelector(':scope > .lex-ticks');
      clearTimeout(turn._lexSentTimer);
      if (on === 'sent') {
        if (!mark) { turn.classList.remove('is-queued'); return; }
        global.LexMessage.setTicks(mark, 'sent');
        turn._lexSentTimer = setTimeout(() => { mark.remove(); turn.classList.remove('is-queued'); }, 1000);
        return;
      }
      turn.classList.toggle('is-queued', !!on);
      if (!on) { if (mark) mark.remove(); if (row) for (const b of row.querySelectorAll(':scope > .wc-wait-act')) b.remove(); return; }
      if (!row || !global.LexMessage || typeof global.LexMessage.ticks !== 'function') return;
      if (!mark) {
        mark = global.LexMessage.ticks('queued');
        const time = row.querySelector(':scope > .lex-answer-row-time');
        const price = row.querySelector(':scope > .lex-answer-row-price.is-start');
        if (time || price) (time || price).after(mark); else row.prepend(mark);
      } else global.LexMessage.setTicks(mark, 'queued');
      if (turn.classList.contains('is-waiting') && turn.dataset.op) waitActs(turn, row, mark);
    },
    // The cross of a waiting message, pressed: the bubble leaves at once (hold) and comes back if the model had it (late).
    holdWaiting(opId, on) {
      const node = elTurns.querySelector(`:scope > .wc-turn-user.is-waiting[data-op="${CSS.escape(String(opId))}"]`);
      if (!node) return false;
      WcLane.change('hold-waiting', () => { node.classList.toggle('is-dropping', !!on); syncFeet(); });
      return true;
    },
    // Send now of a waiting message (wc-app.js sendNowQueued): on — an ordinary sent message from the press: not pale (a
    // soft fade, wc-app.css), no clock, no Send now and no cross; it stays the waiting node for the logic (took moves it,
    // the server's list does not draw it twice). off — the server did not answer: pale again, its buttons back.
    sendNowLook(opId, on) {
      const node = elTurns.querySelector(`:scope > .wc-turn-user.is-waiting[data-op="${CSS.escape(String(opId))}"]`);
      if (!node) return false;
      node.classList.toggle('is-now', !!on);
      this.markQueued(node, !on);
      return true;
    },
    // ── A message sent while Lex answers (chat_queue.sql, 05.12.2026) ────────────────────────────────────────────
    // Until the model reads it, its foot has «Send now» before the clock and the cross after it (09.12.2026, «как в Claude
    // Code»; chat_queue_steer.sql): the cross takes it back, Send now gives it to the model at once (waitActs).
    // It stands at the end at once, pale, with the clock «In the queue», until the turn reads it at its next step (took)
    // or it goes as the next turn. data-op — its number: the server's frame and the menu's Delete find it by it.
    // Its pictures and files stand in it (07.12.2026): o.images [{src, width, height}], o.files (LexMessage.files).
    waitUser(text, opId, o) {
      const node = this.appendUser(text, (o && o.images) || [], { opId, files: (o && o.files) || [] });
      node.classList.add('is-waiting');
      node.dataset.op = String(opId);
      this.markQueued(node, true);
      return node;
    },
    // A message waiting behind the answer as the server has it ({op, text, attachments}: live.queue, the signal «chat»):
    // its pale bubble with its pictures and files — drawn, or drawn again once its attachments are known. Its pictures
    // are read from the bucket first, so the bubble stands once, whole.
    async waitQueued(q) {
      const op = String((q && q.op) || '');
      if (!op) return;
      const atts = Array.isArray(q.attachments) ? q.attachments : [];
      const files = global.LexFileAttach ? global.LexFileAttach.filesOf(atts) : [];
      const images = await picturesOf(atts);
      const sel = `:scope > .wc-turn-user[data-op="${CSS.escape(op)}"]`;
      const was = elTurns.querySelector(sel);
      if (was && (!was.classList.contains('is-waiting') || (!atts.length) || was.querySelector('.wc-turn-images, .lex-files'))) return;
      const fresh = this.waitUser(String(q.text || ''), op, { images, files });
      if (was) {
        was.replaceWith(fresh);
        if (quickOf(op)) { fresh.classList.add('is-answered'); this.markQueued(fresh, false); }
        syncFeet();
      }
    },
    // A second copy of the model answered the waiting message at once (the signal «chat» with state quick; live.queue[].quick of a
    // read): its words stand under it as an ordinary answer, the message is an ordinary sent one — not pale, no clock, no Send now,
    // no cross — and the answer over them goes on. q — { uid, text }. false — the message does not wait on this screen.
    quickReply(opId, q) {
      const op = String(opId);
      const node = waitingNode(op);
      if (!node || !q || !String(q.text || '').trim()) return false;
      if (quickOf(op)) return true;
      WcLane.change('quick', () => {
        node.classList.remove('is-now');
        node.classList.add('is-answered');
        this.markQueued(node, false);
        node.after(quickTurn(op, q));
        remark();
        if (profiChat) profiChat.paintHidden(elTurns);
        syncFeet();
        answerCheck();
      });
      return true;
    },
    // A message sent as a turn of its own that the server refused because Lex already answers in this chat (409
    // turn_running — another device's turn, or one this page did not see begin): its bubble, in place, becomes the pale
    // waiting one, its answer's place goes. null — it is not on the screen.
    toWaiting(requestId, opId) {
      this.cancelLive(requestId);
      const uid = global.LexTurnId ? global.LexTurnId.userTurnUid(opId) : '';
      const node = uid ? elTurns.querySelector(`:scope > .wc-turn-user[data-uid="${CSS.escape(uid)}"]`) : null;
      if (!node) return null;
      node.classList.add('is-waiting');
      node.dataset.op = String(opId);
      this.markQueued(node, true);
      return node;
    },
    // The number of a development task running in this chat (its row mac:<N> with its Stop), or null: the field's Stop
    // stops it too (LexStop.fieldWho).
    runningDevTask() {
      const row = elTurns.querySelector(':scope > .wc-turn[data-uid^="mac:"] .lex-task-stop');
      const m = row ? /^mac:(\d+)$/.exec(row.closest('.wc-turn').dataset.uid || '') : null;
      return m ? Number(m[1]) : null;
    },
    // The bubbles still waiting, by their numbers.
    waitingOps() {
      return [...elTurns.querySelectorAll(':scope > .wc-turn-user.is-waiting[data-op]')].map((n) => n.dataset.op);
    },
    // It is not waiting any more: removed (Delete), refused, or it went as a turn of its own — gone from the end.
    unwait(opId, o) {
      const node = waitingNode(opId);
      if (!node) return null;
      if (o && o.drop) {
        // what was said to it at once goes with it, unless it is a row of the server already
        const quick = quickOf(opId);
        const said = quick && ownTurns.has(quick) ? quick : null;
        ownTurns.delete(node);
        if (said) ownTurns.delete(said);
        WcLane.change('unwait', () => { node.remove(); if (said) said.remove(); syncFeet(); });
        return null;
      }
      node.classList.remove('is-waiting', 'is-now', 'is-answered');
      this.markQueued(node, false);
      return node;
    },
    // The bubbles of messages waiting behind the running answer as the server keeps them (live.queue of a chat read):
    // this page's own stand already; the others' (sent on another device) are drawn at the end, pale.
    paintWaiting(queue) {
      const want = (Array.isArray(queue) ? queue : []).filter((q) => q && q.op);
      const have = new Set(this.waitingOps());
      for (const q of want) {
        // what was said to it at once (chat_quick_reply.sql) — under it, once it stands
        const said = q.quick ? () => this.quickReply(q.op, { text: q.quick }) : null;
        if (!have.has(String(q.op)) || (Array.isArray(q.attachments) && q.attachments.length)) {
          const drawn = this.waitQueued(q);
          if (said) void drawn.then(said);
        } else if (said) said();
      }
      const keep = new Set(want.map((q) => String(q.op)));
      for (const op of have) if (!keep.has(op)) this.unwait(op, { drop: true });
    },
    // The turn read the waiting messages at its step (the frame lex_proxy_took): the answer so far ends here, the
    // messages stand after it as sent, and the words from now on go into a new answer under them; the messages still
    // waiting stay at the end. t — { ops, split, fromUid, answerUid, questions: [{op, uid, text, at}] }.
    took(requestId, t) {
      const entry = live.get(requestId);
      if (!entry || !t) return;
      // Only a question with its number is a message: lex_queue_take (chat_queue_whole.sql) puts an empty {} after each one
      // without attachments (`array || object || '{}'` appends both), and drawn it stood as an empty bubble under the
      // message (10.12.2026, the stand of copy-stand.ts --cc).
      const named = Array.isArray(t.questions) ? t.questions.filter((q) => q && q.op) : [];
      const qs = named.length ? named : (Array.isArray(t.ops) ? t.ops : []).map((op) => ({ op }));
      WcLane.change('took', () => {
        const w = works.get(entry.turn);
        // the turn goes on: its sign moves to the new answer as it is (one sign, its wave not restarted)
        const sign = w ? w.finish({ keepSign: true }) : null;
        // The answer ends on its place with its words, or — no words yet — with the steps it made (chat_queue_work_stays.sql,
        // 18.12.2026: the thinking and the work done before the message was read stay under their own message, as in Claude
        // Code): the folded line of its steps alone, no bubble and no row. A chat that shows no steps (a person, an order)
        // keeps the line of before: the answer with no words goes, as the read shows it.
        const worked = !entry.text && t.split !== false && !!w && !w.empty() && worksHere();
        if ((entry.text && t.split !== false) || worked) {
          entry.turn.classList.remove('is-streaming');
          if (t.fromUid) entry.turn.dataset.uid = String(t.fromUid);
          over(entry.turn);
          keepSteps(entry.turn);
          if (entry.text) BODY.into(entry.bubble, entry.text);
          else entry.turn.classList.add('wc-turn-worked');
        } else entry.turn.remove();
        let last = entry.turn.isConnected ? entry.turn : null;
        const place = (n) => { if (last) last.after(n); else elTurns.append(n); last = n; };
        const under = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);   // b stands after a
        for (const q of qs) {
          const op = String(q.op || '');
          let n = elTurns.querySelector(`:scope > .wc-turn-user[data-op="${CSS.escape(op)}"]`);
          if (n) {
            // What went to the person while this answer was written and before this message was said (a press, lex-profi.js
            // paintPresses) stays over it: the server orders them by their time (29.12.2026). No answer over it (it ended
            // without a word): the message goes to the end, under all of them.
            let p = last && n.previousElementSibling;
            while (p && p !== last && !p.classList.contains('lex-press')) p = p.previousElementSibling;
            if (p && p !== last && under(last, p)) last = p;
            n.classList.remove('is-waiting', 'is-now', 'is-answered');
            this.markQueued(n, false);
          }
          else {
            const atts = Array.isArray(q.attachments) ? q.attachments : [];
            n = userTurn(String(q.text || ''), [], { files: global.LexFileAttach ? global.LexFileAttach.filesOf(atts) : [] });
            n.dataset.op = op;
            if (q.uid) n.dataset.uid = String(q.uid);
            n.dataset.at = q.at ? String(q.at) : new Date().toISOString();
            // Its pictures, once read from the bucket: the same bubble drawn again with them, in its place.
            if (atts.some((a) => a && a.kind === 'image')) void withPictures(n, q, atts);
          }
          place(n);
          paintQuestionTime(n);
          // What was said to it at once stands under it: here already (the signal), or named by the frame alone.
          const said = quickOf(op) || (q.quick && String(q.quick.text || '').trim() ? quickTurn(op, q.quick) : null);
          if (said) place(said);
        }
        const { turn, bubble } = assistantTurn('');
        turn.classList.add('is-streaming');
        turn.dataset.at = new Date().toISOString();
        if (t.answerUid) turn.dataset.uid = String(t.answerUid);
        if (entry.turn.dataset.model) turn.dataset.model = entry.turn.dataset.model;
        place(turn);
        startWork(turn, sign);
        // The messages still waiting stay under the new answer, each with what was said to it at once.
        for (const n of elTurns.querySelectorAll(':scope > .wc-turn-user.is-waiting')) {
          if (!under(n, turn)) continue;
          const said = quickOf(n.dataset.op);
          elTurns.append(n, ...(said ? [said] : []));
        }
        live.set(requestId, { turn, bubble, text: '', cc: entry.cc });
        remark();
        syncFeet();
      });
    },

    // The files of that bubble are in the bucket: their cards become links, in the same place and size.
    setTurnFiles(turn, files) {
      const old = turn && turn.querySelector(':scope > div > .lex-files');
      if (!old || !global.LexMessage || !global.LexFileAttach) return;
      const node = global.LexMessage.files(files, global.LexFileAttach.webIo, { free: true });
      if (!node) return;
      try { node.dataset.files = JSON.stringify(files); } catch (err) { fault('feed: the files kept on the bubble', err); }
      old.replaceWith(node);
    },
    // Back in the chat of a message still waiting for its files: the same bubble at the end of the chat again.
    appendNode(turn) {
      if (!turn) return;
      setEmpty(false);
      elTurns.append(turn);
      paintQuestionTime(turn);
      if (profiChat) profiChat.paintHidden(elTurns);
      WcLane.why('own');
    },

    // ── A message Lex did not take ──────────────────────────────────────────
    // The person's bubble stays in the chat, marked by the common part of messages
    // (LexMessage.unsent): why it did not go and what can be done — Retry, Top up, Edit, Delete.
    setUnsentHook(fn) { onUnsent = typeof fn === 'function' ? fn : null; },

    // The person left the chat while this answer was on its way. Its words are no longer shown,
    // but the request goes on: the server writes the answer, and a refusal still reaches onUnsent.
    detach(requestId) {
      if (!requestId) return;
      const entry = live.get(requestId);
      live.delete(requestId);
      left.set(requestId, { text: entry ? String(entry.text || '') : '', cc: !!(entry && entry.cc), step: null });
      if (followedNow && followedNow.requestId === requestId) followedNow = null;
    },
    // The answer of a left chat ended without a refusal.
    settled(requestId) { left.delete(requestId); },
    // Back in the chat of an answer this page's own stream still reads (the person left it and came back, the
    // same tab): the bubble the server's read drew as the stream (renderTurns with follow) is that stream's again,
    // with the words it has brought — one answer, one painter (22.11.2026: a follow of the same answer beside the
    // own stream left the bubble cut). A follow stays for another tab, another device, a reload. true — taken.
    reattach(requestId) {
      const kept = left.get(requestId);
      const f = followedNow;
      const entry = f && live.get(f.requestId);
      if (!kept || !entry) return false;
      live.delete(f.requestId);
      followedNow = null;
      left.delete(requestId);
      if (kept.cc) entry.cc = true;
      // The stream's own words: everything it brought, from its first word (the read is a moment older, or the same) —
      // shown at once, no pace: a return to the chat.
      entry.text = kept.text;
      if (entry.pace) entry.pace.set(entry.text);
      if (entry.text) showWords(entry, entry.text, {});
      const w = workOf(entry.turn);
      if (kept.step && w) w.step(kept.step);
      live.set(requestId, entry);
      WcLane.why('reattach');
      return true;
    },

    // Mark a person's turn as not sent. o — the part's options (lex-message.js, unsent).
    paintUnsent(turn, o) {
      if (!turn) return;
      turn.classList.add('lex-unsent');
      // The part goes into the row AFTER its `> div`, not into it: in an order chat that div is
      // the bubble itself (lex-profi.js, dress), and the part would stand inside the bubble. The
      // class of the row lays the part out under the bubble in both chats (lex-message.css).
      for (const old of turn.querySelectorAll(':scope > .lex-unsent-note, :scope > div > .lex-unsent-note')) old.remove();
      const part = global.LexMessage && typeof global.LexMessage.unsent === 'function'
        ? global.LexMessage.unsent(o)
        : null;
      if (part) { part.classList.add('lex-unsent-note'); turn.append(part); }
      // Its own buttons stand under it (Retry, Edit, Delete): no row of actions as well (В7.78).
      const foot = turn.querySelector(':scope > .wc-turn-foot');
      if (foot) foot.hidden = true;
      syncFeet();
      // A chat of a person or an order: the word stays out of the line of the talk with Lex, on the screen with why.
      if (profiChat) profiChat.paintHidden(elTurns);
    },

    // A message kept on this device, put back at the end of the chat when it opens.
    appendUnsent(text, opts, o) {
      setEmpty(false);
      const node = userTurn(text, [], opts);
      node.dataset.at = (opts && opts.at) || new Date().toISOString();
      elTurns.append(node);
      if (o) this.paintUnsent(node, o);
      return node;
    },

    removeTurn(turn) {
      if (!turn || !turn.parentNode) return;
      turn.remove();
      if (!elTurns.querySelector('.wc-turn')) setEmpty(true);
      syncFeet();
    },

    // Переспрос пишется В ТОТ ЖЕ пузырь, а не добавляет второй ответ: это
    // замена ответа, а не ещё один. Прежний текст и модель запоминаются —
    // переспрос без единого слова возвращает их на место (restorePrevious).
    // false — переспрашивать нечего (не последний ответ, голосовой); иначе узел ответа.
    beginRetry(requestId, turn) {
      // Последний ответ ТОЙ ЖЕ беседы (урок или отдельный разговор заготовки):
      // обмен другой беседы ниже него переспросу не мешает.
      const all = [...elTurns.querySelectorAll('.wc-turn-assistant')];
      const own = turn ? threadOfTurn(turn) : null;
      const last = (own === null ? all : all.filter((t) => threadOfTurn(t) === own)).pop();
      if (!last || (turn && turn !== last) || last.classList.contains('wc-turn-voice')) return false;
      const bubble = last.querySelector('.wc-bubble');
      if (!bubble) return false;
      SIGS.delete(last);
      const retry = { raw: last.dataset.raw || '', model: last.dataset.model || '', work: works.get(last) || null };
      // The new version has its own thinking and steps; the old ones come back if it brings no word (restorePrevious).
      if (retry.work) { retry.work.node.remove(); works.delete(last); }
      // Пузырь переписывается — его слова в наборе указывали бы на текст,
      // которого больше нет.
      if (global.WcWordPick) WcWordPick.forgetBubble(bubble);
      // The bubble keeps the height of the words it had while the new ones are written into it (03.12.2026, «без
      // скачков»): nothing under it comes up at the press, and the new words grow into that place (unfloor at the end).
      const tall = bubble.getBoundingClientRect().height;
      if (tall > 0) bubble.style.minHeight = `${Math.ceil(tall)}px`;
      bubble.innerHTML = '';
      last.dataset.raw = '';
      last.classList.remove('wc-turn-error');
      last.classList.add('is-streaming');
      startWork(last);
      live.set(requestId, { turn: last, bubble, text: '', retry });
      syncFeet();
      answerCheck();
      WcLane.why('beginRetry');
      // Сам узел ответа (истинное значение): по его ключу беседы «заново»
      // отдельного разговора заготовки уходит в её беседу.
      return last;
    },

    // ── Edit in place ───────────────────────────────────────────────────
    // The edited message and everything after it leave the screen at the press; the new version and its answer
    // come at their place (the end). Not a word of the answer — the old ones come back (undoEdit) and the window
    // says why; the server keeps the old version selected then (lex_turn_pick moves it at the first word).
    // null — the message is not on the screen.
    cutForEdit(uid) {
      const from = uid ? elTurns.querySelector(`.wc-turn-user[data-uid="${CSS.escape(String(uid))}"]`) : null;
      if (!from) return null;
      const nodes = [];
      for (let n = from; n; n = n.nextElementSibling) {
        if (n.classList.contains('wc-turn') || n.classList.contains('lex-fold')) nodes.push(n);
      }
      if (global.WcWordPick) for (const n of nodes) for (const b of n.querySelectorAll('.wc-bubble')) WcWordPick.forgetBubble(b);
      for (const n of nodes) n.remove();
      syncFeet();
      return { nodes };
    },
    // The request of the new version: its question is the last own message on the screen now.
    markEdit(requestId, cut) {
      if (!requestId || !cut) return;
      const mine = [...elTurns.querySelectorAll(':scope > .wc-turn-user')].pop() || null;
      edits.set(requestId, { cut, mine });
    },

    // Opened before the first token so the reader sees the answer start.
    beginAssistant(requestId, opts) {
      setEmpty(false);
      const { turn, bubble } = assistantTurn('');
      turn.classList.add('is-streaming');
      turn.dataset.at = new Date().toISOString();
      elTurns.append(turn);
      if (profiChat) profiChat.dress(elTurns);
      // A message that waits for its files (wc-app.js waitFiles): the place of the answer is taken, but nothing is seen
      // there — no dots — until the message went (unqueue).
      if (opts && opts.queued) turn.hidden = true;
      startWork(turn);
      live.set(requestId, { turn, bubble, text: '' });
      // Пока ответ пишется, «заново» под ним не место — и под предыдущим тоже,
      // он больше не последний.
      syncFeet();
      answerCheck();
      WcLane.why('beginAssistant');
    },

    // The message of this answer went (its files are in the bucket): the dots stand under it now.
    unqueue(requestId) {
      const entry = live.get(requestId);
      if (!entry || !entry.turn.hidden) return;
      entry.turn.hidden = false;
      answerCheck();
      WcLane.why('unqueue');
    },
    // It did not go (a file did not upload, Stop while it waited): the place of its answer goes, nothing else.
    cancelLive(requestId) {
      const entry = live.get(requestId);
      if (entry) { entry.turn.remove(); live.delete(requestId); }
      left.delete(requestId);
      syncFeet();
    },

    // A step of the work (lex_proxy_tool): its words beside the sign over the answer, until the first words or the end.
    tool(msg) {
      const entry = live.get(msg.requestId);
      const away = !entry && left.get(msg.requestId);
      if (away) { if (msg.phase === 'start') { away.step = msg; if (msg.cc) away.cc = true; } return; }
      if (!entry) return;
      // The line of the work over the answer (LexTurnWork, В7.98): the sign and the words of the step, in every chat.
      if (msg.cc) entry.cc = true;
      // вариант A: where in the words the step began — the words received by its frame (the server keeps the same, pos)
      if (msg.phase === 'start' && msg.pos == null) msg = Object.assign({}, msg, { pos: entry.text.length });
      const w = workOf(entry.turn);
      // A turn followed by reads (no stream here, lex-turn-follow.js): a step whose number jumps over steps this window has
      // not seen — the steps of the answer are read once (16.12.2026, turn DF9A1638: the reads gave the current step only,
      // and the steps between were lost from the screen).
      if (msg.followed) entry.turn.dataset.followed = '1';
      if (msg.followed && msg.phase === 'start' && Number.isFinite(Number(msg.seq))) {
        const seq = Number(msg.seq);
        if (seq > (entry.followSeq == null ? 1 : entry.followSeq + 1)) readFollowed(entry);
        entry.followSeq = Math.max(seq, entry.followSeq || 0);
      }
      // the fold of a step after the words comes under them: the lane keeps its place in the same task
      if (w) WcLane.change('tool', () => w.step(msg));
      else WcLane.why('tool');
    },

    // A helper of the turn (lex_proxy_helper, lex_proxy_helper_step; STANDARD.md В7.138): its line over the answer while
    // the answer has no words; its steps are kept with the answer's (keepSteps → rows()).
    helper(msg) {
      const entry = live.get(msg.requestId);
      if (!entry) return;
      if (msg.pos == null) msg = Object.assign({}, msg, { pos: entry.text.length });
      // a turn followed by reads (requestId «follow:…», wc-app.js) tells a helper's state, never its steps: they are read
      if (String(msg.requestId || '').startsWith('follow:') && !msg.followed) msg = Object.assign({}, msg, { followed: true });
      const w = workOf(entry.turn);
      if (!w || typeof w.helper !== 'function') return;
      w.helper(msg);
      WcLane.why('helper');
    },

    // The words of the thinking (lex_proxy_thought, 16.12.2026): the last of them by the sign while the model thinks, all of
    // them under «Думал N с» by a press.
    thought(msg) {
      const entry = live.get(msg.requestId);
      if (!entry) return;
      const w = workOf(entry.turn);
      if (w && typeof w.thought === 'function') w.thought(msg);
    },

    // The plan of the work (lex_proxy_plan, вариант A): «План · 2 из 4» at the place of its first call, its marks as they are.
    plan(msg) {
      const entry = live.get(msg.requestId);
      if (!entry) return;
      const w = workOf(entry.turn);
      if (!w || typeof w.plan !== 'function') return;
      WcLane.change('plan', () => w.plan(Object.assign({}, msg, { pos: entry.text.length })));
    },

    // The turn waits in the queue for a free place (lex_proxy_wait / lex_proxy_go, 2026-12-05): «In queue» and the still
    // dot over the answer while it waits, then the sign «Lex thinks» again.
    wait(msg) {
      const entry = live.get(msg.requestId);
      if (!entry) return;
      const w = workOf(entry.turn);
      if (!w || typeof w.wait !== 'function') return;
      w.wait(!!msg.on);
      WcLane.why('wait');
    },

    // The Mac starts Claude Code for this turn (lex_proxy_boot, 16.12.2026): «Connecting…» and the grey breathing dot over the
    // answer until the model's first event, then the sign «Lex thinks».
    boot(msg) {
      const entry = live.get(msg.requestId);
      if (!entry) return;
      const w = workOf(entry.turn);
      if (!w || typeof w.boot !== 'function') return;
      w.boot(!!msg.on);
      WcLane.why('boot');
    },

    // The model thinks (the frame lex_proxy_think): «Thinking…» over the answer, then «Thought for Ns».
    think(msg) {
      const entry = live.get(msg.requestId);
      if (!entry) return;
      const w = workOf(entry.turn);
      if (!w) return;
      w.think(msg.phase, msg.ms);
      WcLane.why('think');
    },

    chunk(msg) {
      const entry = live.get(msg.requestId);
      // A stream of a chat the person left: its words are kept for the return (reattach), not shown.
      const away = !entry && left.get(msg.requestId);
      if (away) { if (msg.text) away.text += msg.text; return; }
      if (!entry) return;
      // A frame with no text is how the core reports the model it actually
      // used — it carries _debug_model and nothing else. Rendering it would
      // re-parse the document for no change.
      if (!msg.text) return;
      entry.text += msg.text;
      entry.turn.dataset.raw = entry.text;
      // Words came after a step: the step says nothing more beside the sign under the words (LexTurnWork grew).
      const w = works.get(entry.turn);
      if (w && w.grew) w.grew();
      // The words are let out at a steady pace, not as the network brings them (LexTurnWork.pacer): drawn on a frame.
      const pace = paceOf(entry);
      if (pace) pace.push(entry.text);
      else showWords(entry, entry.text, {});
    },

    // Модель хода — от серверной части в начале хода (WC_TURN_MODEL).
    setTurnModel(msg) {
      const entry = live.get(msg.requestId);
      if (!entry || !msg.modelId) return;
      entry.turn.dataset.model = String(msg.modelId);
      paintModelLines();
    },

    // Уиды пары — от серверной части в начале хода (WC_TURN_UIDS). Ответ —
    // живой пузырь этого хода; вопрос — последний вопрос перед ним (при
    // переспросе вопрос тот же, и уид у него прежний).
    setTurnUids(msg) {
      const entry = live.get(msg.requestId);
      if (!entry) return;
      if (msg.assistantUid) entry.turn.dataset.uid = String(msg.assistantUid);
      if (msg.userUid) {
        let prev = entry.turn.previousElementSibling;
        while (prev && !prev.classList.contains('wc-turn-user')) prev = prev.previousElementSibling;
        if (prev && !prev.dataset.uid) prev.dataset.uid = String(msg.userUid);
      }
    },

    // Деньги беседы на экране: цена под репликой — по готовому уиду, который
    // отдал сервер (list_chat_money, разбор — lex-chat-money.js). Что показывать и кому, решил сервер
    // (show_money); своего счёта у страницы нет. money === null — беседы нет
    // или денег не показывают: все цены снимаются.
    paintMoney(money) {
      // A repaint of the chat takes its money off and puts it back at once (wc-app.js resetMoney): the prices, the marks
      // and the sources under the messages that stay are not taken off for that.
      if (!money) {
        lastMoney = null;
        if (!moneyGone) { moneyGone = true; queueMicrotask(() => { if (moneyGone) drawMoney(null); }); }
        return;
      }
      // The prices, the marks and the sources come under the answers: the lane keeps what the reader reads (WcLane).
      WcLane.change('money', () => drawMoney(money));
    },

    // A message was drawn again in its place (lex-profi.js): the price of the money known stands under it again.
    paintPrice(turn) { if (lastMoney && turn && turn.dataset.uid) drawPrices([turn], lastMoney); },

    // The bubble of a press of a chat of a person, a group or an agent (lex-profi.js paintPresses, 03.12.2026): at the end
    // of the feed, among the bubbles this page drew itself (keepOwn), until its message takes it in place (morphed).
    pressPut(node) {
      if (!node) return;
      ownTurns.add(node);
      elTurns.appendChild(node);
      remark();
      if (profiChat && profiChat.series) profiChat.series(elTurns);
      if (profiChat && profiChat.paintHidden) profiChat.paintHidden(elTurns);
      setEmpty(false);
    },
    // A press that is gone (deleted, the chat dropped it): its bubble goes.
    pressDrop(node) {
      if (!node) return;
      ownTurns.delete(node);
      node.remove();
      if (profiChat && profiChat.series) profiChat.series(elTurns);
      setEmpty(!elTurns.childElementCount);
    },

    // Пометки под ответами в чатах с базой (lex-answer-row.js, brainMarksNode): «Да» под
    // последним дописанным ответом, сообщения в очереди базы с «Отменить». hooks:
    // onYes() и onCancel(uid) → Promise; boxes — контроллер окошек сообщений людям
    // (LexDraftBox.create, lex-draft-box.js: оно же ставит окошки под ответ, под строкой ответа).
    // setBrainMarks — новые пометки беседы без денег (ответ проверки очереди).
    setBrainHooks(hooks) { brainHooks = hooks || null; },
    setBrainMarks(list) {
      if (!lastMoney) return;
      const marks = new Map();
      for (const m of (Array.isArray(list) ? list : [])) {
        if (!m || !m.uid) continue;
        if (!marks.has(String(m.uid))) marks.set(String(m.uid), []);
        marks.get(String(m.uid)).push(m);
      }
      lastMoney = Object.assign({}, lastMoney, { marks });
      WcLane.change('marks', () => paintBrainMarks());
    },
    brainMarks() { return lastMoney && lastMoney.marks ? lastMoney.marks : new Map(); },

    done(msg) {
      const entry = live.get(msg.requestId);
      if (!entry) return;
      over(entry.turn);
      // The words held by the pace: the end shows them all at once; Stop keeps what the reader saw (the server cut the
      // answer by it, seenChars).
      if (entry.pace) {
        if (msg.stopped) { entry.pace.hold(); entry.text = entry.shown || ''; entry.turn.dataset.raw = entry.text; }
        // the rest comes at once: the lane keeps the end in the same task (what stands under the words — the fold of the
        // steps after them, the row — does not go down for a frame)
        else WcLane.change('done', () => entry.pace.flush());
      }
      unfloor(entry);
      const w = works.get(entry.turn);
      if (w) { if (msg.stopped || msg.lost) w.stop(); else w.finish(); }
      live.delete(msg.requestId);
      const ed = edits.get(msg.requestId);
      edits.delete(msg.requestId);
      if (ed && !entry.text) {
        undoEdit(ed, entry);
        if (hooks.onEditBack) hooks.onEditBack(msg.stopped ? null : 'Lex sent no answer: the message is as it was.');
        return;
      }
      // Переспрос, который не дал ни слова, — прежний ответ остаётся.
      if (entry.retry && !entry.text) {
        restorePrevious(entry);
        syncFeet();
        WcLane.why('done');
        return;
      }
      entry.turn.classList.remove('is-streaming');
      keepSteps(entry.turn);
      // The finished text, drawn once more without the caret and the mending of the stream (lex-markdown.js): what
      // stands now is what a reload will show.
      if (entry.text) {
        if (profiChat) profiChat.paintAnswer(entry.turn, entry.bubble, entry.text, BODY, false);
        else BODY.into(entry.bubble, entry.text);
      }
      // Stopped by the person with words already on the screen: a quiet «Stopped» under them (Е. «Остановлен»).
      if (entry.text) markStopped(entry.turn, !!msg.stopped);
      syncFeet();
      // Ответ дописан — вот теперь его можно резать на слова. Раньше нельзя:
      // каждый кадр потока кладёт отрисовку текста поверх пузыря и снимает нарезку.
      if (entry.text && global.WcWordPick) WcWordPick.ready(entry.bubble, entry.text, 'markdown');
      // The person pressed «stop» before the first word: the question stays, the empty answer goes and no
      // plaque comes in its place — the press is the explanation (19.11.2026: a red frame with «Stopped
      // before the first word.» under his own «stop» read as a failure). The iPhone drops it the same way
      // (`dropAnswerIfEmpty`); docs/spec/20-chat.md, «Остановка хода».
      // A followed answer the server no longer writes (msg.lost: it died mid-turn, or no word from it
      // for long) ends the same quiet way: no dots and no Stop left, and no red frame for a loss.
      if (!entry.text && (msg.stopped || msg.lost)) {
        WcLane.change('stop', () => {
          if (ansLine && ansLine !== true && ansLine.nextElementSibling === entry.turn) { ansLine.remove(); ansLine = null; }
          entry.turn.remove();
          syncFeet();
        });
        return;
      }
      // The message over it was answered at once and the work had nothing to add (chat_quick_reply.sql): that reply is the answer.
      // The steps made after the reading stay as a folded line, as a read of the chat draws them; with none nothing stays.
      if (!entry.text && quickOver(entry.turn)) {
        if (w && !w.empty() && worksHere()) entry.turn.classList.add('wc-turn-worked');
        else {
          WcLane.change('done', () => {
            if (ansLine && ansLine !== true && ansLine.nextElementSibling === entry.turn) { ansLine.remove(); ansLine = null; }
            entry.turn.remove();
            syncFeet();
          });
        }
        answerCheck();
        WcLane.why('done');
        return;
      }
      // An answer that ended without a single token is a failure the reader
      // must see; an empty bubble reads as "the model had nothing to say".
      if (!entry.text) {
        entry.turn.classList.add('wc-turn-error');
        entry.bubble.textContent = 'Lex sent no answer.';
      }
      // written to its end: his action reads it from now on
      answerCheck();
      WcLane.why('done');
    },

    error(msg) {
      const entry = live.get(msg.requestId);
      if (entry && entry.pace) entry.pace.flush();
      if (entry && works.get(entry.turn)) works.get(entry.turn).stop();
      const text = msg.error || 'Something went wrong.';

      // Кончились деньги — это не сбой, а следующий шаг, и человеку он должен
      // читаться так же, как в расширении: понятная строка и кнопка рядом.
      // Решается ДО развилок ниже: путей отрисовки три (пузырь пустой, ответ
      // начался, пузыря нет вовсе), а случай один.
      //
      // Служебный код (`LEX_BILLING_GATE`) с экрана уходит, но не пропадает:
      // без него в журнале не отличить отказ по деньгам от любого другого.
      const gate = LexBillingGate.isGateError(text);
      if (gate) lexLog('[wc-thread] billing gate:', text);

      // Ответ провайдера («Anthropic 529: {"type":"overloaded_error"}») человеку
      // тоже ничего не говорит — та же расшифровка, что в расширении, из общего
      // lex-error-text.js. Сырая строка уходит с экрана, но пишется в журнал.
      // Промпт не опубликован — сервер отказал ДО провайдера (424 + stage
      // 'prompt'). Не сбой и не перегрузка: заготовку не опубликовали, денег не
      // взяли. Текст берём из общего модуля — тот же, что показывает расширение.
      const promptMissing = !gate && LexErrorText.isPromptMissing(text);
      if (promptMissing) lexLog('[wc-thread] prompt missing:', text);
      // Разговор сброшен разработчиком, пока был открыт здесь (content-reset):
      // сервер отказал до денег, писать в него больше некуда — открыть заново.
      // Текст тот же, что в расширении, из общего модуля.
      // У модели нет цены — сервер отказал до провайдера (424 + stage
      // 'pricing'), денег не взяли. Текст с именем модели — из общего модуля.
      const modelUnpriced = !gate && !promptMissing
        && typeof LexErrorText.isModelUnpriced === 'function' && LexErrorText.isModelUnpriced(text);
      if (modelUnpriced) lexLog('[wc-thread] model unpriced:', text);
      // Чат заказа Profi.ru отказал до модели (424 + stage 'profi'): строку
      // для человека написал сервер, показываем её как есть.
      const profiRefused = !gate && !promptMissing && !modelUnpriced
        && typeof LexErrorText.isProfiRefused === 'function' && LexErrorText.isProfiRefused(text);
      if (profiRefused) lexLog('[wc-thread] profi refused:', text);
      const conversationReset = !gate && !promptMissing && !modelUnpriced && !profiRefused
        && typeof LexErrorText.isConversationReset === 'function' && LexErrorText.isConversationReset(text);
      if (conversationReset) lexLog('[wc-thread] conversation reset:', text);

      const providerText = !gate && !promptMissing && !modelUnpriced && !profiRefused && !conversationReset && LexErrorText.provider(text);
      if (providerText) lexLog('[wc-thread] provider error:', text);
      // Ответ, который переспрашивали, уже переспросили или сняли на другом
      // устройстве — сервер отказал до денег (409 regen_target_gone).
      const regenGone = !gate && typeof LexErrorText.isRegenTargetGone === 'function'
        && LexErrorText.isRegenTargetGone(text);
      // The chat changed under the screen on another device (409 chat_moved): nothing was sent.
      const chatMoved = !gate && !regenGone && typeof LexErrorText.isChatMoved === 'function'
        && LexErrorText.isChatMoved(text);
      const shown = regenGone ? LexErrorText.regenTargetGone()
        : chatMoved ? LexErrorText.chatMoved()
        : promptMissing ? LexErrorText.promptMissing(text)
        : profiRefused ? LexErrorText.profiRefused(text)
        : (modelUnpriced ? LexErrorText.modelUnpriced(text)
          : (conversationReset ? LexErrorText.conversationReset() : (providerText || text)));

      // An edit that brought not a word: the message and its answer come back as they were, the reason in a line.
      const ed = edits.get(msg.requestId);
      edits.delete(msg.requestId);
      if (ed && entry && !entry.text) {
        live.delete(msg.requestId);
        undoEdit(ed, entry);
        if (hooks.onEditBack) hooks.onEditBack(gate ? global.LexBillingGate.message(text) : shown);
        return;
      }
      // The person left this chat while Lex was taking the message (WcThread.detach): nothing of
      // it is on the screen now, the page only keeps it (onUnsent without a turn).
      if (!entry && left.has(msg.requestId)) {
        left.delete(msg.requestId);
        if (onUnsent) {
          onUnsent({ requestId: msg.requestId, turn: null,
            note: gate ? global.LexBillingGate.message(text) : shown, money: !!gate, gateRaw: gate ? text : null });
        }
        return;
      }
      // The box of a failure (lex-turn-work.js, В7.100): «Connection lost» when the network broke, else «Something went
      // wrong», the words of lex-error-text.js, Retry when the answer can be asked again (the regen of hooks.onRetry).
      const net = !gate && global.LexTurnWork && global.LexTurnWork.isNetError(text);
      const paint = (turn, bubble, again) => {
        turn.classList.add(gate ? 'wc-turn-gate' : 'wc-turn-error');
        if (gate) {
          bubble.textContent = '';
          // Сырая строка едет в блок: если сервер прислал числа (на ЭТОТ запрос
          // не хватает), человек увидит сколько нужно и сколько есть.
          bubble.append(LexBillingGate.createElement({ raw: text }));
        } else if (global.LexTurnWork) {
          bubble.textContent = '';
          turn.classList.add('has-fail');
          const onRetry = again && hooks.onRetry && !profiChat ? () => hooks.onRetry(again) : null;
          bubble.append(global.LexTurnWork.errorBox({ net, text: shown, onRetry }));
        } else {
          bubble.textContent = shown;
        }
      };

      if (entry) {
        live.delete(msg.requestId);
        over(entry.turn);
        unfloor(entry);
        entry.turn.classList.remove('is-streaming');
        if (entry.retry && !entry.text) {
          // Переспрос не удался: прежний ответ возвращается на место, а причина
          // (в том числе «пополните») встаёт заметкой под ним. Заметка — не
          // ответ: кнопка модели остаётся у прежнего ответа, и после пополнения
          // переспрашивают его же.
          restorePrevious(entry);
          const note = el('.wc-turn.wc-turn-notice', {}, [el('.wc-bubble')]);
          paint(note, note.firstChild, entry.turn);
          entry.turn.after(note);
          syncFeet();
          WcLane.why('error');
          return;
        }
        if (!entry.text) {
          // Lex did not take the message (Gennady, 2026-11-16): the person's own bubble stays,
          // marked as not sent, with the reason and Retry, as in other chats; the empty answer
          // goes. The page keeps it on this device (wc-app.js, onUnsent), so it is there again
          // when the chat is opened later.
          let ask = entry.turn.previousElementSibling;
          while (ask && !ask.classList.contains('wc-turn-user')) ask = ask.previousElementSibling;
          if (onUnsent && ask) {
            entry.turn.remove();
            onUnsent({
              requestId: msg.requestId,
              turn: ask,
              note: gate ? global.LexBillingGate.message(text) : shown,
              money: !!gate,
              gateRaw: gate ? text : null,
            });
            syncFeet();
            WcLane.why('error');
            return;
          }
          paint(entry.turn, entry.bubble);
          syncFeet();
          WcLane.why('error');
          return;
        }
        // Partial answer already on screen — keep it (it was paid for) and put
        // the failure under it rather than replacing what arrived. Больше в
        // этот пузырь ничего не придёт — значит он дописан, и слова в нём
        // такие же нажимаемые, как в целом ответе.
        if (global.WcWordPick) WcWordPick.ready(entry.bubble, entry.text, 'markdown');
      }
      setEmpty(false);
      const turn = el('.wc-turn', {}, [el('.wc-bubble')]);
      // A partial answer stands over the box: Retry asks that answer again.
      paint(turn, turn.firstChild, entry && entry.text ? entry.turn : null);
      elTurns.append(turn);
      WcLane.why('error');
    },

    // ── Voice ────────────────────────────────────────────────────────────
    // A spoken exchange writes into the same list as a typed one.
    //
    // ⚠️ ONE BUBBLE PER item_id, and that is the whole fix. This used to be two
    // variables — one "current" user bubble and one "current" assistant bubble
    // — which silently assumed the conversation is strictly alternating. It is
    // not: the teacher hearing itself opens a second utterance while the first
    // answer is still streaming, and with one variable per role the second
    // question appended BELOW an answer whose remaining text kept flowing into
    // the bubble above it. That is exactly the "reply above the question" the
    // owner photographed.
    //
    // Keyed by item_id, a bubble is created once, at the first event that
    // mentions its id, and is filled thereafter no matter what else arrives in
    // between. Document order therefore follows the order the server actually
    // opened the items, which is the order they were spoken.
    //
    // The reader's bubble is opened when the voice detector confirms SPEECH,
    // not when the transcript arrives: transcription is slower than detection,
    // so a bubble created on the transcript would land under the reply to it.
    beginVoiceUser(itemId) {
      if (!itemId || voiceBubbles.has(itemId)) return;
      setEmpty(false);
      const bubble = el(`${OWN_BUBBLE}.is-awaiting`, { text: '' });
      // .wc-turn-voice: italic, same as the extension's spoken bubbles
      // (styles.css .ytvocab-chat-msg-voice) — marks it as said, not typed.
      const turn = el('.wc-turn.wc-turn-user.wc-turn-voice', {}, [el('div', {}, [bubble])]);
      turn.dataset.uid = 'voice:' + itemId;
      turn.dataset.at = new Date().toISOString();
      turn.dataset.vlive = '1';
      voiceTalkOpen(turn);
      elTurns.append(turn);
      voiceBubbles.set(itemId, { turn, bubble, role: 'user' });
      WcLane.why('beginVoiceUser');
    },

    // The person's words as they are recognised: the last word stays muted until the recogniser settles on it
    // (final — the completed transcript).
    voiceUserText(itemId, text, final) {
      if (!itemId) return;
      if (!voiceBubbles.has(itemId)) WcThread.beginVoiceUser(itemId);
      const entry = voiceBubbles.get(itemId);
      if (!entry) return;
      const t = String(text || '');
      if (!t.trim()) {
        // A finished transcript with no words: nothing recognisable was said.
        if (final) WcThread.voiceUserMiss(itemId);
        return;
      }
      entry.role = 'user';
      entry.bubble.classList.remove('is-miss');
      const cut = final ? -1 : t.replace(/\s+$/, '').search(/\S+$/);
      if (cut > 0) entry.bubble.replaceChildren(document.createTextNode(t.slice(0, cut)), el('span.wc-vw-interim', { text: t.slice(cut) }));
      else if (cut === 0) entry.bubble.replaceChildren(el('span.wc-vw-interim', { text: t }));
      else entry.bubble.textContent = t;
      // The dots are a placeholder for "heard you, still transcribing"; the
      // moment there are words, it is no longer waiting.
      entry.bubble.classList.remove('is-awaiting');
      WcLane.why('voiceUserText');
    },

    // The person spoke and nothing recognisable came of it (the transcription failed or came back empty): the turn
    // stays in its place as a muted dashed «Didn't catch that» — Lex asks again in the next turn.
    voiceUserMiss(itemId) {
      if (!itemId) return;
      if (!voiceBubbles.has(itemId)) WcThread.beginVoiceUser(itemId);
      const entry = voiceBubbles.get(itemId);
      if (!entry || entry.role !== 'user' && entry.role !== 'miss') return;
      entry.role = 'miss';
      entry.bubble.classList.remove('is-awaiting');
      entry.bubble.classList.add('is-miss');
      entry.bubble.replaceChildren(voiceIcon('ear'), document.createTextNode('Didn\u2019t catch that'));
      WcLane.why('voiceUserMiss');
    },

    // A transcription that failed leaves nothing to show, and an empty bubble
    // reads as "they said nothing".
    dropVoiceUser(itemId) {
      const entry = itemId && voiceBubbles.get(itemId);
      if (!entry) return;
      entry.turn.remove();
      voiceBubbles.delete(itemId);
    },

    // Lex's answer as its transcript comes in — word by word, faint until it is spoken (voiceSpoken). No Markdown
    // while it is live: the whole bubble is not drawn again on every frame, only the words that came are added.
    voiceAssistantText(itemId, text) {
      if (!itemId) return;
      let entry = voiceBubbles.get(itemId);
      if (!entry) {
        setEmpty(false);
        const made = assistantTurn('');
        made.turn.classList.add('wc-turn-voice');
        // Уид, под которым сервер записал реплику и отдаёт цену хода.
        made.turn.dataset.uid = 'voice:' + itemId;
        made.turn.dataset.at = new Date().toISOString();
        made.turn.dataset.vlive = '1';
        voiceTalkOpen(made.turn);
        elTurns.append(made.turn);
        entry = { turn: made.turn, bubble: made.bubble, role: 'assistant', words: null, said: 0, cut: false };
        voiceBubbles.set(itemId, entry);
      }
      entry.turn.dataset.raw = text;
      entry.words = voiceWords(entry.bubble, String(text || ''), entry.words);
      voiceSaid(entry);
      syncFeet();
      WcLane.why('voiceAssistantText');
    },

    // How many characters of the answer have been heard (LexVoiceSpokenClock): the words up to there turn from
    // faint to the colour of the text. → the count snapped to the end of the last word heard.
    voiceSpoken(itemId, chars) {
      const entry = itemId && voiceBubbles.get(itemId);
      if (!entry || entry.role !== 'assistant' || entry.cut) return 0;
      entry.said = Math.max(entry.said, Number(chars) || 0);
      return voiceSaid(entry);
    },

    // The answer was cut off while Lex spoke it (barge-in, the end button, the link lost): what was heard stays,
    // the unspoken tail stays faint, a small label under it — «Interrupted», or «Connection lost» (bad).
    // → the characters heard, snapped to a word, for the stored turn (cut_voice, spoken_chars).
    voiceCut(itemId, chars, opts) {
      const entry = itemId && voiceBubbles.get(itemId);
      if (!entry || entry.role !== 'assistant' || entry.cut) return null;
      entry.said = Math.max(0, Number(chars) || 0);
      const heard = voiceSaid(entry);
      entry.cut = true;
      entry.said = heard;
      voiceLabel(entry.turn, opts && opts.label, opts && opts.bad);
      WcLane.why('voiceCut');
      return heard;
    },

    // Голос Google: ответ набежал на экран, а не прозвучало из него ничего
    // (обрыв раньше первого звука хода) — в беседу он не лёг, пузырь уходит.
    dropVoiceAssistant(itemId) {
      const entry = itemId && voiceBubbles.get(itemId);
      if (!entry || entry.role !== 'assistant') return;
      entry.turn.remove();
      voiceBubbles.delete(itemId);
      syncFeet();
    },

    // Called once when the whole conversation ends, not per turn: a bubble has
    // to stay addressable for as long as its item can still receive a late
    // final transcript. opts.lost — the talk ended because the connection was lost: the row says so and a card
    // under the talk offers «Continue» (opts.onCallAgain); opts.text — the card's line.
    // opts.pause — the link was lost and the page waits for the network to go on (wc-app.js): the bubbles are finished,
    // but the talk stays open — its line «Voice talk · HH:MM» and its turns unfolded — for the talk that goes on after
    // the wait; a later endVoice closes it.
    endVoice(opts) {
      const pause = !!(opts && opts.pause);
      voiceBubbles.forEach((entry) => {
        if (!pause) delete entry.turn.dataset.vlive;
        // Anything still showing the waiting dots never got a transcript.
        if (entry.role === 'user' && !entry.bubble.textContent) { entry.turn.remove(); return; }
        if (entry.role === 'miss') return;
        // An answer cut off keeps its words as they were heard — faint tail and label; it is not cut into words.
        if (entry.role === 'assistant' && entry.cut) return;
        // Heard to its end: drawn as it is after a reload — with its Markdown, every word in the colour of the text.
        if (entry.role === 'assistant' && entry.turn.dataset.raw) BODY.into(entry.bubble, entry.turn.dataset.raw);
        // Сказанное — тоже сообщение в этой ленте, и слова в нём нажимаются
        // так же. Режем ЗДЕСЬ, а не по ходу разговора: пока он идёт, обе
        // стороны переписывают свои пузыри на каждом кадре расшифровки.
        // Ответ учителя нарисован разметкой — источник для слов тот же сырой
        // текст и тот же вид, что у напечатанного ответа: иначе выключенные
        // слова склеили бы абзацы и сняли жирное.
        if (global.WcWordPick) {
          if (entry.role === 'assistant' && entry.turn.dataset.raw) WcWordPick.ready(entry.bubble, entry.turn.dataset.raw, 'markdown');
          else WcWordPick.ready(entry.bubble, entry.bubble.textContent, 'text');
        }
      });
      voiceBubbles.clear();
      if (pause) { WcLane.why('voice'); return; }
      voiceTalkClose(opts || {});
    },
    // The card «Connection lost · Continue» again, where it stood: a «Continue» pressed on it did not bring the talk up
    // (the server still does not answer — V2 of the tester, 19.12.2026), so the person can press again.
    // opts: { text, onCallAgain }.
    voiceLostAgain(opts) {
      if (voiceTalk) return;
      if (lostCard) lostCard.node.remove();
      lostCard = Object.assign({ node: lostCardNode(opts || {}) }, lostPlace || { key: null, anchor: null });
      foldVoiceTalks();
      WcLane.why('voice');
    },

    // Used when the keyboard opens: the last thing said must stay in view.
    // A send of the window (wc-app.js, lex-profi.js) reads the answer held; o.keep — the lane only goes to its end (a focus).
    scrollToEnd(o) { elJump.hidden = true; if (!(o && o.keep)) answerPressed('send'); WcLane.toEnd(); },
    // An answer of the model waits for his action (its node), for the checks.
    answerWaits: () => ansWait,

    // Who of the open chat writes or records a voice message now (a signal of the messengers; wc-app.js
    // onTyping): [{ name, act: 'typing' | 'voice' }]; [] or null — nobody. The bubble with the dots under the last
    // message and the words in the head of the chat.
    setTyping(list) {
      typing = (Array.isArray(list) ? list : []).filter((x) => x && x.name)
        .map((x) => ({ name: String(x.name), act: x.act === 'voice' ? 'voice' : 'typing' }));
      paintTyping();
    },
    // The words of the head for who writes now: «typing…» in a person's chat, «Мария is typing…», «Мария and Яна are
    // typing…», «3 people are typing…», «Илья is recording a voice message…» in a group.
    typingWords,
    // The unread of the open chat that have not been on the screen yet (the count on «down»).
    unreadCount() { return unreadTurns().length; },
    // Load one page more of the earlier history of the open chat, if it has more (the search in the chat goes to a
    // message not loaded yet): true — a page came.
    async loadEarlier() {
      if (drawAll()) return true;
      const place = elTurns && elTurns.querySelector(':scope > .wc-earlier');
      if (!place || typeof place._lexMore !== 'function') return false;
      const before = elTurns.querySelectorAll('[data-uid]').length;
      await place._lexMore();
      drawAll();
      return elTurns.querySelectorAll('[data-uid]').length > before;
    },
    // The thread is about to move to another place of the page (a tile of the board on the whole board and back, the
    // chat out of its tile): a scrolling node taken out and put back starts at its top. → a function that puts the
    // reader back: at the end when he followed it, else the first message on the screen where it stood.
    holdPlace() {
      return WcLane.hold();
    },
    hasEarlier() { if (held.length) return true; const place = elTurns && elTurns.querySelector(':scope > .wc-earlier'); return !!(place && place._lexMore); },

    // True while any stream is open — the composer asks before deciding
    // whether its button says "send" or "stop".
    isStreaming() { return live.size > 0; },
    // The question of a turn that has just ended takes Edit in place at once (wc-app.js, STREAM_DONE), as the server lists
    // it (`editable`, lex_chat_editable) when the chat is read again: answered with words, or stopped by the person before
    // the first word (o.stopped: its empty answer leaves the screen, the question stays — 07.12.2026, Gennady's chat of a
    // person: a pencil pressed before the chat was read again put the words into the field as a NEW message, and the same
    // question stood twice). In a chat with a person (o.last) only while nothing but its own answer came after it: a
    // message of the person or one that went to him fixes it, as on the server. A failure under it — it stays as it is.
    markEditable(uid, o) {
      const q = uid && [...elTurns.querySelectorAll('.wc-turn-user[data-uid]')].find((n) => n.dataset.uid === String(uid));
      if (!q) return;
      const next = (n) => { let x = n && n.nextElementSibling; while (x && !x.classList.contains('wc-turn')) x = x.nextElementSibling; return x; };
      const a = next(q);
      const answer = !!a && a.classList.contains('wc-turn-assistant');
      if (answer && a.classList.contains('wc-turn-error')) return;
      if (answer ? !(a.dataset.raw || (o && o.stopped)) : !(o && o.stopped && !a)) return;
      if (o && o.last && answer && next(a)) return;
      q.dataset.editable = '1';
    },
    // The answer the server writes now that the last render drew as the stream (renderTurns with
    // follow): { requestId, opId, uid, text, stepSeq } — wc-app.js follows it; null — none.
    followed() { return followedNow && live.has(followedNow.requestId) ? followedNow : null; },
    // Текст реплики с этим уидом на экране — или null, если её там нет.
    // Сверка ленты с беседой после голосового разговора (voice/feed-check.js).
    shownTextOf(uid) {
      const turn = [...elTurns.querySelectorAll('.wc-turn[data-uid]')].find((t) => t.dataset.uid === String(uid));
      const bubble = turn && turn.querySelector('.wc-bubble');
      if (!turn) { const i = heldAt(uid); if (i >= 0) return String(held[i].text || ''); }
      if (bubble) return (turn.classList.contains('wc-turn-user') && bubble.dataset.text != null ? bubble.dataset.text : bubble.textContent) || '';
      // A message of a person, of a group or a card has no bubble of the talk with Lex: what it says.
      if (turn) return (turn.querySelector('.lex-bubble-text') || turn).textContent || '';
      return null;
    },

    // Сколько знаков ответа человек УЖЕ ВИДИТ на экране. Печатающего буфера у
    // страницы нет — пришедшее рисуется сразу, — поэтому увиденное и есть весь
    // накопленный текст пузыря. Спрашивает «стоп»: это число уезжает серверу,
    // и он режет по нему реплику учителя.
    // С 05.12.2026 буфер есть (LexTurnWork.pacer): пришедшее выходит на экран
    // ровным шагом, и увиденное — то, что уже выпущено. Спрашивает его только
    // «стоп», в миг нажатия: с этого мига на экран больше ничего не выходит.
    seenChars(requestId) {
      const entry = live.get(requestId);
      if (!entry) return 0;
      if (!entry.pace) return String(entry.text || '').length;
      entry.pace.hold();
      return String(entry.shown || '').length;
    },
    // The exchange Lex is answering now, by the numbers of its turns: the answer being written, the person's words right over
    // it (one message, or the ones a step read together) and what waits behind it, with the answers it will get. Empty —
    // nothing is written here. A message that goes to the person meanwhile does not put it away (lex-profi.js localSend).
    // since — when that message was begun (ms): an answer that ended here after it, with its words, is of these too.
    talkRunning(since) {
      const out = [];
      const add = (turn) => {
        if (turn.dataset.uid) out.push(turn.dataset.uid);
        for (let p = turn.previousElementSibling; p; p = p.previousElementSibling) {
          if (!p.classList.contains('wc-turn')) continue;   // the line of a day, «New messages»
          if (!p.classList.contains('wc-turn-user') && !p.dataset.quick) break;
          if (p.dataset.uid) out.push(p.dataset.uid);
        }
      };
      for (const { turn } of live.values()) if (turn.isConnected) add(turn);
      const T = global.LexTurnId;
      if (out.length && T) for (const op of this.waitingOps()) out.push(T.userTurnUid(op), T.quickTurnUid(op), T.assistantTurnUid(op));
      if (since > 0) for (const t of elTurns.querySelectorAll(':scope > .wc-turn-assistant[data-uid]')) if (ended.get(t.dataset.uid) >= since) add(t);
      return out;
    },
    // The number of the answer being written by that request (setTurnUids, took); null — not said yet, or none.
    answerUid(requestId) {
      const entry = live.get(requestId);
      return (entry && entry.turn.dataset.uid) || null;
    },

    // Ровно та же проверка, что setEmpty() уже использует внутри renderTurns():
    // есть ли в открытой сейчас беседе хоть одно сообщение. Единственный
    // источник правды для решения про клавиатуру у боковой панели (wc-app.js).
    // Asked before init too (the board paints as soon as the account's layout is read): no thread yet — empty.
    isEmpty() { return !elTurns || !elTurns.childElementCount; },

    // The first words of the chat open here: the head calls a chat nobody named yet by them (wc-app.js syncTitle), as the
    // lists do by the words of the server (lex_flow_say: one line of its first question, 120 characters).
    firstWords() {
      const q = elTurns && elTurns.querySelector(':scope > .wc-turn-user [data-text]');
      return q ? q.dataset.text.replace(/^(\s*\[(word|voice)\]\s*)+/, '').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
    },

    // Сколько ответов учителя в ленте — первый ход беседы узнаётся по этому.
    answerCount() { return elTurns.querySelectorAll('.wc-turn-assistant').length + held.filter((t) => t.role === 'assistant').length; },

    // The numbers of the unread came after the chat opened (wc-app.js takeUnread): its last answer, not read, waits now.
    answersAgain() { if (ansChat && ansKnown && elTurns) answersOpened(); },
  };

  global.WcThread = WcThread;
})(typeof self !== 'undefined' ? self : globalThis);
