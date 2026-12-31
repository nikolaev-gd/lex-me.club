// lex-waiting.js — the screen «Ждёт тебя» (18.12.2026, Gennady approved the canvas «Ждёт тебя», boards WtWeb, WtCases,
// WtEmpty, WtLoading, with his corrections): one place for everything that waits for Gennady's answer — the new look of
// the section Questions. The page and the Mac app (one build); the iPhone has its own (WaitingScreen.swift).
//
// The data are the records of the feed of questions (the chat `__lex_em_question__`, lex_em_feed_item), each with its
// `em_view`: only an open one stands, one snoozed till a later moment (`snoozed_until`) does not. The screen draws what
// the window gives it (update(turns)) — the same turns, on the same signals «em», as the feed of questions had; it reads
// nothing by itself. Its moves go through the window (deps.answer → em-answer).
//
// What stands, top to bottom:
//   «Сегодня · N» (em_view.today) and «Не срочно · N» — the labels of a group (LexSection.groupLabel, В7.58); an empty
//   group is not drawn; inside a group the newest first;
//   the card (CARD below) of each question;
//   the last row of the list, always — the way to «Сделал Lex ›», and under it after an answer of this visit «Ответил: …»;
//   nothing open — the empty state of a section (LexSection.emptyState, В7.61) «Ничего не ждёт» with the same way under it.
// Loading with no copy — the one ladder of loading (LexSkeleton.ladder, В7.87): 500 ms of nothing, then the skeletons of
// the cards (a label, two cards, a label, one card), 3 s — the word of the head, 10 s or an error — the empty state with
// Retry.
//
// CARD (the new common part «Карточка „Ждёт тебя“», lex-waiting.css): margins 0 16, 10 between cards, radius 14, ground
// --bg-surface, the frame 1 inside — «Сегодня» --attention 45 %, «Не срочно» --line; inside 12 14.
//   the head (≥ 28, 8 between): the face 28 — a person: the photo or the letter (LexMessage.avatar, В7.12); an agent: its
//   face (LexSection.agentFace, В7.56; Агент Профи — the mark of Profi.ru); the base or no `who` — the face of Lex; then
//   «кто · о чём» 15/600 in one line; at the right «Открыть чат ›» 13/600 --fg-muted in a zone of 44, only with a chat;
//   the question 15/21, 8 under the head, three lines at most — a press shows it whole;
//   the row of buttons, 10 under it, wrapping, 6 apart: the variants — the chips (LexMessage.button, В5): the suggested
//   one main, the rest second; a quiet variant («Пропустить») is not drawn (its place — «Не моё»); then the second chip
//   «Ответить»; at the end of the row (a mouse) two icons of 44 — the clock «Отложить до завтра», the cross «Не моё»:
//   seen under the mouse (always on a screen with no mouse), their words a tooltip of the system;
//   a variant pressed: the common ring of a waiting chip after 500 ms (lex-busy.css, В7.74), the others 0.5 and not
//   pressable; refused — «Не записалось: <why>» 13 --danger under the row, the buttons pressable again;
//   «Ответить»: the field under the row (as the field of Lex: --bg-bubble, radius 12, 15/21, 10 12, up to 6 lines), the
//   cursor in it at once; under it the main chip «Отправить» (0.5 while the field is empty) and the quiet «Отмена»;
//   gone (an answer written, snoozed, withdrawn — or the server says so): the card folds down — height → 0, opacity → 0,
//   12 down, 0.28 s ease; with «Reduce motion» only the opacity;
//   the letter after a call (em_view.source «call_draft»): its words whole, in place of the variants the main hold «Hold to
//   send to <who>» (LexMessage.sendHold, В7.23; op send) — gone: «Отправил: <who> · <channel>» under «Сделал Lex»; not gone:
//   «Не ушло: <why>», the hold holds again; «↩ Ответить» is the letter changed in words (op reply);
//   the menu of a right click (the common menu of a held button, В7.9, LexSendLater.menu): «Ответить», «Отложить до
//   завтра», «Не моё», «Открыть чат» (with a chat).
//
// create(deps) — deps:
//   answer(item, body)   → Promise<{ ok, text? | error? }>: em-answer of that question; body — { choice } (the index in
//                         the whole list of variants, quiet ones too), { op: 'snooze' }, { op: 'withdraw' },
//                         { op: 'reply', text }. A rejection is a refusal too (its message is the reason).
//   openChat(chat, item) «Открыть чат ›» and the item of the menu: the chat of that thing (the `chat` of em_view, or the
//                         chat of its `link` lex://chat/<ref>)
//   openDone()           «Сделал Lex ›»
// gives: el — the root (the window puts it where the feed stood); update(turns) — the turns of the feed (wc-thread.js
// shape: uid, authoredAt, emView); focus(uid) — that card in view and lit once it stands; loading(o) — the ladder of
// loading over the empty screen ({ retry }) → its ladder (done / fail / stop); reset() — a new visit: nothing of the
// last one (the fields, «Ответил: …») stays.
// Also LexWaiting.itemOf(turn) — the question of a turn as the screen takes it, or null (it does not stand).
// LexWaiting.replyLine(o) — «↩ Ответить» with its field under a row of the chat «Сделал Lex» (see it below); replyButton,
// replyField — the button and the field themselves, one for the card and the row.
(function (global) {
  'use strict';
  if (global.LexWaiting || typeof document === 'undefined') return;

  const LEAVE_MS = 280;
  const S = () => global.LexSection;
  const M = () => global.LexMessage;
  function make(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  // The marks, viewBox 24, drawn by a line (LexSection.markSvg): the clock and the cross of the row, the chevron.
  const CLOCK = ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'];
  const CROSS = ['M6 6l12 12', 'M18 6L6 18'];
  const CHEVRON = ['M9 6l6 6-6 6'];
  const mark = (paths, size, line) => S().markSvg(paths, size, line);
  const reduced = () => !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);

  // The chat of a thing: `chat` of em_view, else its link lex://chat/<ref> (or the plain address ?go=chat/…).
  function chatOf(v) {
    if (typeof v.chat === 'string' && v.chat.trim()) return v.chat.trim();
    const go = v.link && global.LexLinks && global.LexLinks.go ? global.LexLinks.go(String(v.link)) : null;
    return go && go.kind === 'chat' ? go.id : null;
  }
  function itemOf(t) {
    const v = t && t.emView;
    if (!t || !t.uid || !v || typeof v !== 'object' || v.state !== 'open') return null;
    const until = Date.parse(v.snoozed_until || v.snoozedUntil || '');
    if (Number.isFinite(until) && until > Date.now()) return null;
    const who = v.who && typeof v.who === 'object' ? v.who : null;
    const at = Date.parse(t.authoredAt || '');
    return { uid: String(t.uid), at: Number.isFinite(at) ? at : 0, v, who, today: v.today === true, chat: chatOf(v) };
  }
  const nameOf = (it) => String((it.who && it.who.name) || '').trim() || 'Lex';
  // The letter a person is to get after a call (em_view.source «call_draft»).
  const isDraft = (it) => it.v.source === 'call_draft';
  // The channel of a letter that went, as the line «Отправил: <who> · <channel>» says it.
  const CHANNELS = { telegram: 'Telegram', whatsapp: 'WhatsApp', max: 'Max', gmail: 'Gmail', email: 'почта', mail: 'почта', profi: 'Профи.ру', sms: 'SMS' };
  const channelWord = (c) => (c ? CHANNELS[String(c).toLowerCase()] || String(c) : '');
  const titleOf = (it) => {
    const about = String(it.v.about || '').trim() || (isDraft(it) ? 'письмо после созвона' : '');
    return about ? `${nameOf(it)} · ${about}` : nameOf(it);
  };
  // The face 28: a person — the photo or the letter; an agent — its face; the base or nobody named — Lex.
  function faceOf(it) {
    const w = it.who;
    if (w && w.kind === 'person' && String(w.name || '').trim()) return M().avatar(w.name, { size: 28, photo: w.photo || null });
    if (w && w.kind === 'agent' && w.key) return S().agentFace(String(w.key), { size: 28, name: nameOf(it) });
    return S().agentFace('lex', { size: 28, name: 'Lex' });
  }
  // What a card shows: the same — the very node stays (what is typed in its field, its cursor).
  const sigOf = (it, ui) => JSON.stringify([it.v.text, it.v.choices, it.who, it.v.about, it.today, it.chat,
    ui.pending, ui.error, ui.errorAt, ui.errorWord, ui.reply, ui.whole]);

  // ── «↩ Ответить» and its field: one part for the card and for a row of «Сделал Lex» (replyLine) ──
  // The quiet button of LexMessage.button with the arrow of a reply (another act, not a variant of the answer).
  function replyButton(open, busy, onClick) {
    const b = M().button({ label: 'Ответить', quiet: true, icon: M().replyIcon(16) });
    b.disabled = !!busy;
    b.setAttribute('aria-expanded', String(!!open));
    b.addEventListener('click', onClick);
    return b;
  }
  // The field as the field of Lex (--bg-bubble, radius 12, 15/21, up to six lines) and under it the main chip «Отправить»
  // (0.5 while the field is empty; the common ring while it goes) and the quiet «Отмена». Enter sends, Escape cancels.
  // o: { text, placeholder, busy, sending, onInput(value), onSend(), onCancel() }.
  function replyField(o) {
    const box = make('div', 'lex-wait-reply');
    const field = make('textarea', 'lex-wait-field');
    field.rows = 1;
    field.value = o.text || '';
    field.placeholder = o.placeholder || 'Твой ответ';
    field.setAttribute('aria-label', 'Твой ответ');
    field.disabled = !!o.busy;
    const send = M().button({ label: 'Отправить', main: true });
    const cancel = M().button({ label: 'Отмена', quiet: true });
    // The field grows with the words up to six lines (its max-height, lex-waiting.css), then scrolls.
    const sync = () => {
      field.style.height = 'auto';
      field.style.height = `${field.scrollHeight}px`;
      send.disabled = !!o.busy || !field.value.trim();
    };
    field.addEventListener('input', () => { o.onInput(field.value); sync(); });
    field.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); o.onCancel(); return; }
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); o.onSend(); }
    });
    if (o.sending) send.classList.add('is-busy');
    send.addEventListener('click', () => o.onSend());
    cancel.disabled = !!o.busy;
    cancel.addEventListener('click', () => o.onCancel());
    const btns = make('div', 'lex-wait-reply-btns');
    btns.append(send, cancel);
    box.append(field, btns);
    requestAnimationFrame(sync);
    send.disabled = !!o.busy || !String(o.text || '').trim();
    return box;
  }

  // ── The reply under a row of the chat «Сделал Lex» (Gennady 18.12.2026, rule 4) ──
  // The same line of acts as the card's, without the clock and the cross: «↩ Ответить»; pressed — the same field with
  // «Отправить» / «Отмена» under the row. What the press does is the window's (o.send(text) → em-answer op reply):
  //   { ok: true, chat }             the word went to the chat of the thing — under the row, quietly, «Ответил · Открыть чат ›»;
  //   { ok: true, send: true }       the window sends the words itself as a reply to this row in this chat (o.asReply →
  //                                  true once the word went) — under the row «Ответил»; the word did not go — the row
  //                                  is as it was (its bubble says «Not sent» with Retry), no «Ответил»;
  //   { ok: false, text } or a throw «Не записалось: <why>» under the field, the field stays with its words.
  // The state lives by the key of the row (o.key): a row drawn anew keeps its open field, its words and its answer.
  // o: { key, placeholder, send(text) → Promise<out>, asReply(text) → Promise<boolean>, openChat(chat) }.
  const LINES = new Map();
  function replyLine(o) {
    const st = LINES.get(o.key) || { open: false, text: '', pending: false, error: null, done: null };
    LINES.set(o.key, st);
    const root = make('div', 'lex-wait-line');
    root.dataset.key = o.key;
    const paint = () => {
      const focused = root.contains(document.activeElement);
      root.replaceChildren();
      if (st.done) {
        const said = make('div', 'lex-wait-said');
        said.appendChild(make('span', '', 'Ответил'));
        if (st.done.chat) {
          said.appendChild(make('span', '', '·'));
          const open = make('button', 'lex-wait-open is-inline');
          open.type = 'button';
          open.append(make('span', '', 'Открыть чат'), mark(CHEVRON, 14, 2));
          open.addEventListener('click', () => o.openChat(st.done.chat));
          said.appendChild(open);
        }
        root.appendChild(said);
        return;
      }
      const acts = make('div', 'lex-wait-acts');
      acts.appendChild(replyButton(st.open, st.pending, () => { st.open = !st.open; st.error = null; paint(); focusField(); }));
      root.appendChild(acts);
      if (st.open) {
        root.appendChild(replyField({ text: st.text, placeholder: o.placeholder, busy: st.pending, sending: st.pending,
          onInput: (v) => { st.text = v; }, onSend: go, onCancel: () => { if (st.pending) return; st.open = false; st.error = null; paint(); } }));
      }
      if (st.error) root.appendChild(make('div', 'lex-wait-note', `Не записалось: ${st.error}`));
      if (focused) focusField();
    };
    const focusField = () => { const f = root.querySelector('.lex-wait-field'); if (f) f.focus({ preventScroll: true }); };
    async function go() {
      const text = st.text.trim();
      if (!text || st.pending) return;
      st.pending = true;
      st.error = null;
      paint();
      let out = null;
      let why = null;
      let went = true;
      try {
        out = await o.send(text);
        if (!out || out.ok === false || out.error) why = (out && (out.text || out.error)) || 'сервер не принял ответ';
        else if (out.send === true) went = (await o.asReply(text)) === true;
      } catch (e) {
        why = (e && e.message) || 'нет связи с сервером';
      }
      st.pending = false;
      if (why) st.error = String(why);
      // The word the window sent did not go: its bubble stands «Not sent» with Retry — the row is as it was, no «Ответил».
      else if (!went) { st.open = false; st.text = ''; }
      else st.done = { chat: out.send === true ? null : (typeof out.chat === 'string' && out.chat ? out.chat : null) };
      paint();
    }
    paint();
    return root;
  }

  function create(deps) {
    const root = make('div', 'lex-wait');
    const list = make('div', 'lex-wait-list');
    root.appendChild(list);
    const cards = new Map();      // uid → { node, sig, item }
    const ui = new Map();         // uid → { pending: null | 'choice:<i>' | 'snooze' | 'withdraw' | 'reply', error, reply, text, whole }
    const gone = new Set();       // uids that left by a move of this screen (before the server says it)
    let items = [];
    let last = null;              // «Ответил: …» of this visit
    let focusAsk = null;
    let ladder = null;
    let drawn = false;
    const uiOf = (uid) => {
      if (!ui.has(uid)) ui.set(uid, { pending: null, error: null, reply: false, text: '', whole: false });
      return ui.get(uid);
    };

    // ── the moves ──
    async function move(it, body, what) {
      const u = uiOf(it.uid);
      if (u.pending) return;
      u.pending = what;
      u.error = null;
      paint();
      let out = null;
      let why = null;
      try {
        out = await deps.answer(it, body);
        if (!out || out.ok === false || out.error) why = (out && (out.text || out.error)) || 'сервер не принял ответ';
        // The letter after a call (op send): it went — queued or a stand's; failed — it did not.
        else if (what === 'send' && !(out.send && (out.send.state === 'queued' || out.send.state === 'stand'))) {
          why = out.text || (out.send && out.send.state === 'failed' ? 'отправка не прошла' : 'сервер не отправил');
        }
      } catch (e) {
        why = (e && e.message) || 'нет связи с сервером';
      }
      u.pending = null;
      if (why) {
        u.error = String(why);
        u.errorAt = what === 'reply' ? 'reply' : what.startsWith('choice:') || what === 'send' ? 'choice' : 'acts';
        u.errorWord = what === 'send' ? 'Не ушло' : 'Не записалось';
        paint();
        return;
      }
      if (what === 'send') {
        const ch = channelWord(out.send && out.send.channel);
        last = `Отправил: ${nameOf(it)}${ch ? ` · ${ch}` : ''}`;
      } else if (what.startsWith('choice:') || what === 'reply') {
        const said = what === 'reply' ? u.text.trim() : String(((it.v.choices || [])[body.choice] || {}).label || '');
        last = `Ответил: ${nameOf(it)} · ${said}`;
      }
      ui.delete(it.uid);
      gone.add(it.uid);
      paint();
    }
    const choose = (it, i) => move(it, { choice: i }, `choice:${i}`);
    const snooze = (it) => move(it, { op: 'snooze' }, 'snooze');
    const withdraw = (it) => move(it, { op: 'withdraw' }, 'withdraw');
    // The letter after a call goes by the hold (a press is refused by the server, 409: never sent).
    const sendDraft = (it) => move(it, { op: 'send', opId: S().newOpId() }, 'send');
    function openReply(it) {
      const u = uiOf(it.uid);
      if (u.pending) return;
      u.reply = true;
      u.error = null;
      paint();
      const n = cards.get(it.uid);
      const f = n && n.node.querySelector('.lex-wait-field');
      if (f) { f.focus({ preventScroll: true }); n.node.scrollIntoView({ block: 'nearest' }); }
    }
    function closeReply(it) {
      const u = uiOf(it.uid);
      if (u.pending) return;
      u.reply = false;
      u.error = null;
      paint();
    }
    function sendReply(it) {
      const u = uiOf(it.uid);
      const text = u.text.trim();
      if (!text || u.pending) return;
      move(it, { op: 'reply', text }, 'reply');
    }
    function menuOf(it, at) {
      if (!global.LexSendLater || !global.LexSendLater.menu) return;
      const n = cards.get(it.uid);
      const items = [
        { label: 'Ответить', icon: M().replyIcon(16), run: () => openReply(it) },
        { label: 'Отложить до завтра', icon: 'clock', run: () => snooze(it) },
        { label: 'Не моё', icon: 'close', run: () => withdraw(it) },
      ];
      if (it.chat) items.push({ label: 'Открыть чат', icon: 'open', run: () => deps.openChat(it.chat, it) });
      global.LexSendLater.menu({ plain: true, anchor: n ? n.node : root, lit: n ? n.node : null, align: 'left', at, items });
    }

    // ── one card ──
    function cardNode(it) {
      const u = uiOf(it.uid);
      const busy = !!u.pending;
      const node = make('div', `lex-wait-card${it.today ? ' is-today' : ''}`);
      node.dataset.uid = it.uid;
      const head = make('div', 'lex-wait-head');
      const who = make('span', 'lex-wait-who', titleOf(it));
      who.title = titleOf(it);
      head.append(faceOf(it), who);
      if (it.chat) {
        const open = make('button', 'lex-wait-open');
        open.type = 'button';
        open.append(make('span', '', 'Открыть чат'), mark(CHEVRON, 14, 2));
        open.addEventListener('click', () => deps.openChat(it.chat, it));
        head.appendChild(open);
      }
      // A letter after a call is shown whole: it is what will go.
      const draft = isDraft(it);
      const q = make('div', `lex-wait-q${u.whole || draft ? '' : ' is-cut'}`, String((draft && (it.v.letter || it.v.draft)) || it.v.text || ''));
      q.addEventListener('click', () => {
        if (u.whole || q.scrollHeight <= q.clientHeight + 1) return;
        u.whole = true;
        paint();
      });
      // The variants of the answer, in rows of chips.
      const row = make('div', 'lex-wait-btns');
      // The letter after a call: in place of the variants the main hold «Hold to send to <who>» (LexMessage.sendHold, the
      // Send of a card of a message to a person, В7.23): a tap sends nothing, the hold of 480 ms sends.
      if (draft) {
        const words = `Hold to send to ${nameOf(it)}`;
        const h = M().sendHold({ main: true, words, label: words, onSend: () => sendDraft(it) });
        h.send.disabled = busy;
        if (u.pending === 'send') h.send.classList.add('is-lex-late-busy');
        row.appendChild(h.send);
      }
      (draft ? [] : Array.isArray(it.v.choices) ? it.v.choices : []).forEach((c, i) => {
        if (!c || c.quiet) return;
        const b = M().button({ label: String(c.label || ''), main: !!c.suggested });
        if (u.pending === `choice:${i}`) b.classList.add('is-busy');
        b.disabled = busy;
        b.addEventListener('click', () => choose(it, i));
        row.appendChild(b);
      });
      // Under them, always the same line of acts: «↩ Ответить» (a quiet button with its arrow — another act, not one more
      // variant) at the left, the clock and the cross at the right.
      const acts = make('div', 'lex-wait-acts');
      acts.appendChild(replyButton(!!u.reply, busy, () => (u.reply ? closeReply(it) : openReply(it))));
      const icons = make('span', 'lex-wait-icons');
      for (const [paths, words, act, what] of [[CLOCK, 'Отложить до завтра', snooze, 'snooze'], [CROSS, 'Не моё', withdraw, 'withdraw']]) {
        const b = make('button', `lex-wait-icon${u.pending === what ? ' is-busy' : ''}`);
        b.type = 'button';
        b.title = words;
        b.setAttribute('aria-label', words);
        b.disabled = busy;
        b.appendChild(mark(paths, 18, 2));
        b.addEventListener('click', () => act(it));
        icons.appendChild(b);
      }
      acts.appendChild(icons);
      node.append(head, q);
      if (row.childElementCount) node.appendChild(row);
      // «Не записалось: …» under the buttons that were pressed: the variants, the line of acts (the clock, the cross, the
      // menu), or the field of a reply and its chips.
      const note = u.error ? make('div', 'lex-wait-note', `${u.errorWord || 'Не записалось'}: ${u.error}`) : null;
      if (note && u.errorAt === 'choice') node.appendChild(note);
      node.appendChild(acts);
      if (note && u.errorAt === 'acts') node.appendChild(note);
      if (u.reply) node.appendChild(replyBox(it, u, busy));
      if (note && u.errorAt === 'reply') node.appendChild(note);
      node.addEventListener('contextmenu', (e) => {
        if (e.target.closest && e.target.closest('.lex-wait-field')) return;
        e.preventDefault();
        const r = node.getBoundingClientRect();
        menuOf(it, e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + 16, y: r.top + 40 });
      });
      return node;
    }
    function replyBox(it, u, busy) {
      return replyField({ text: u.text, placeholder: `Ответ — ${nameOf(it)}`, busy, sending: u.pending === 'reply',
        onInput: (v) => { u.text = v; }, onSend: () => sendReply(it), onCancel: () => closeReply(it) });
    }

    // ── the list ──
    function doneRow() {
      const b = make('button', 'lex-wait-done');
      b.type = 'button';
      const m = make('span', 'lex-wait-done-mark');
      if (global.LexBrandMark) m.innerHTML = global.LexBrandMark.svgMarkup(14);
      b.append(m, make('span', 'lex-wait-done-name', 'Сделал Lex'), mark(CHEVRON, 16, 2));
      b.addEventListener('click', () => deps.openDone());
      return b;
    }
    // A card that left: it folds down where it stood, the rest come up after it.
    function leave(node) {
      if (node.classList.contains('is-gone')) return;
      node.style.height = `${node.offsetHeight}px`;
      void node.offsetHeight;
      node.classList.add('is-gone');
      setTimeout(() => node.remove(), reduced() ? 220 : LEAVE_MS + 40);
    }
    function paint() {
      if (!drawn) return;
      const now = items.filter((it) => !gone.has(it.uid));
      const want = new Set(now.map((it) => it.uid));
      for (const [uid, c] of [...cards]) {
        if (want.has(uid)) continue;
        cards.delete(uid);
        ui.delete(uid);
        leave(c.node);
      }
      const today = now.filter((it) => it.today).sort((a, b) => b.at - a.at);
      const later = now.filter((it) => !it.today).sort((a, b) => b.at - a.at);
      const nodes = [];
      const label = (key, text, n) => {
        let l = list.querySelector(`:scope > [data-key="${key}"]`);
        if (!l) { l = S().groupLabel(text, n); l.classList.add('lex-wait-label'); l.dataset.key = key; } else l.textContent = `${text} · ${n}`;
        return l;
      };
      const put = (it) => {
        const u = uiOf(it.uid);
        const sig = sigOf(it, u);
        const had = cards.get(it.uid);
        if (had && had.sig === sig) { had.item = it; return had.node; }
        const typing = had && had.node.contains(document.activeElement) ? document.activeElement : null;
        const node = cardNode(it);
        cards.set(it.uid, { node, sig, item: it });
        if (had) {
          had.node.replaceWith(node);
          // the cursor stays in the field drawn anew
          if (typing && typing.classList.contains('lex-wait-field')) {
            const f = node.querySelector('.lex-wait-field');
            if (f) { f.focus({ preventScroll: true }); try { f.setSelectionRange(typing.selectionStart, typing.selectionEnd); } catch (_) { /* none */ } }
          }
        }
        return node;
      };
      if (!now.length) {
        let empty = list.querySelector(':scope > .lex-wait-empty');
        if (!empty) {
          empty = S().emptyState({ section: 'questions', title: 'Ничего не ждёт' });
          empty.classList.add('lex-wait-empty');
          const d = doneRow();
          d.classList.add('is-empty');
          empty.appendChild(d);
        }
        nodes.push(empty);
      } else {
        if (today.length) nodes.push(label('today', 'Сегодня', today.length), ...today.map(put));
        if (later.length) nodes.push(label('later', 'Не срочно', later.length), ...later.map(put));
        nodes.push(list.querySelector(':scope > .lex-wait-done:not(.is-empty)') || doneRow());
      }
      let tail = list.querySelector(':scope > .lex-wait-last');
      if (last && now.length) {
        if (!tail) tail = make('div', 'lex-wait-last');
        tail.textContent = last;
        nodes.push(tail);
      }
      // In order, around the cards that are leaving (they fold where they stood).
      let at = list.firstChild;
      for (const n of nodes) {
        while (at && at !== n && at.classList && at.classList.contains('is-gone')) at = at.nextSibling;
        if (at === n) { at = at.nextSibling; continue; }
        list.insertBefore(n, at);
      }
      const keep = new Set(nodes);
      for (const n of [...list.children]) if (!keep.has(n) && !n.classList.contains('is-gone')) n.remove();
      root.classList.toggle('is-empty', !now.length);
      if (focusAsk && cards.has(focusAsk)) {
        const n = cards.get(focusAsk).node;
        focusAsk = null;
        requestAnimationFrame(() => {
          n.scrollIntoView({ block: 'center' });
          n.classList.add('is-lit');
          setTimeout(() => n.classList.remove('is-lit'), 1600);
        });
      }
    }

    return {
      el: root,
      update(turns) {
        items = (Array.isArray(turns) ? turns : []).map(itemOf).filter(Boolean);
        // a question the server shows open again stands again
        for (const uid of [...gone]) if (!items.some((it) => it.uid === uid)) gone.delete(uid);
        if (ladder) { const l = ladder; ladder = null; drawn = true; l.done(paint); return; }
        drawn = true;
        paint();
      },
      focus(uid) {
        focusAsk = uid ? String(uid) : null;
        if (drawn) paint();
      },
      loading(o) {
        if (ladder) ladder.stop();
        drawn = false;
        list.replaceChildren();
        cards.clear();
        if (!global.LexSkeleton) return null;
        ladder = global.LexSkeleton.ladder(list, {
          skeleton: () => {
            const K = global.LexSkeleton;
            const n = make('div', 'lex-skel lex-wait-skel');
            n.setAttribute('aria-hidden', 'true');
            const bar = () => make('div', 'lex-skel-bar is-12 lex-wait-skel-label');
            n.append(bar(), K.draftCard(), K.draftCard(), bar(), K.draftCard());
            return n;
          },
          // 10 s or an error: the empty state of the section with its own face and Retry (the words of the ladder, in Russian).
          empty: (why) => {
            const words = why === 'offline' ? ['Нет сети', 'Загрузится, когда сеть вернётся.']
              : why === 'error' ? ['Не загрузилось', 'Сервер Lex не ответил.'] : ['Ещё грузится', 'Сервер Lex отвечает медленно.'];
            return S().emptyState({ section: 'questions', title: words[0], line: words[1],
              action: o && o.retry ? { label: 'Ещё раз', onClick: o.retry } : null });
          },
          retry: o && o.retry,
          shown: o && o.shown,
        });
        return ladder;
      },
      reset() {
        if (ladder) { ladder.stop(); ladder = null; }
        for (const c of cards.values()) c.node.remove();
        cards.clear();
        ui.clear();
        gone.clear();
        last = null;
        focusAsk = null;
        items = [];
        drawn = false;
        list.replaceChildren();
      },
    };
  }

  global.LexWaiting = { create, itemOf, replyLine, replyButton, replyField };
})(typeof window !== 'undefined' ? window : globalThis);
