// wc-board-chat.js — the chats of the board (zahod 3 of docs/archive/PLAN-HOME-BLOCKS.md; docs/spec/20-chat.md, «Главная на
// компьютере», «Чаты на доске»; ios/Lex/STANDARD.md В7.101). The page and the Mac app (one build); the iPhone has its own.
//
// Every chat on the board is alive at once (Gennady 29.11.2026: «задумка как раз в том, чтобы все чаты полноценно
// работали»): each tile that holds a chat holds its own live chat — its feed, its field, its stream and its Stop, its
// draft, its search — the window of one chat of this page embedded in the tile (wc-board-live.js). Before 29.11.2026 the
// window's one thread and one field moved from tile to tile and the other tiles were snapshots.
//
// Which chat stands live in which tile (where a press inside a tile opens is decided in one place, wc-board-open.js:
// in that tile, as the next level of its own path, at any of the four sizes — Gennady 04.12.2026):
//   · a chat tile of any size, Small too (its feed and its field work in place, as the Small tile of Extended Mind) — its
//     chat (a merged tile — the chat of its tab), always, without a press;
//   · a list (Messengers, a folder, Agent chats, Agents, News) of any size — the unit «list + open»
//     (wc-board-unit.js): the chat pressed is a column of its own (leaf), each with its own place and slot, a stack with
//     «‹» when the tile is narrow; the list keeps its own (each list its own, whatever stands in other tiles — no other
//     tile is lit); nothing pressed yet — no chat: the place stands empty, «Pick a chat in the list.» (Gennady 11.12.2026:
//     a tab switched or Lex opened anew opens no chat by itself, so nothing is marked read without a press);
//   · a tile that is no unit («Your move», «Next meeting») — the chat pressed in it stands in its place, «‹» brings
//     back what it showed.
// No press inside a tile adds a tile beside it or puts a tile on the whole board (before 04.12.2026 a small list added
// the chat as a tile beside it, and a press in a Small chat tile put that tile on the whole board). The whole board is
// Gennady's own act only: ⋯ → «Full screen», or a double click on the empty place of a head (lex-board.js); anywhere else
// a double click does nothing. A press on a message bubble opens nothing (its text is selected, its menu is the
// message's own). The window narrower than 1100 has no board: a chat block there shows its line and its last messages
// and the field «Message <name>…» (LexFlow.peek; read, nothing taken), and a press opens the chat the window's own way.
//
// The head of a live chat — one for a chat tile, the chat right of a wide list, a tile on the whole board (В7.101, В7.132;
// Gennady 05.12.2026, the canvas «R2 — маленькая пилюля справа»; docs/spec/20-chat.md, «Шапка чата на доске»): no band.
// Left — «‹», a glass circle, only when there is somewhere to go back to (a list, a level inside the tile); right — the
// pill «who is it»: the name and the photo, under the mouse wider with what is said of him. The pill is a button: the
// screen of whom the chat is with, in the chat's place (a list left of it stays) — the card of a person (a person of a
// messenger, the client of an order of Profi.ru; lex-person.js mount), of a group of Telegram, WhatsApp, Max (the same
// door, person-card), the passport of an agent (wc-agents.js passportCard); «‹ <the chat>» back. While it is open the pill
// stands pressed. The chat of Lex has no pill (and the corner no head at all, only its pencil under the mouse).
// A merged tile has its tabs in the pill's place: the tab of the chat on the screen is its name (pressed again — the
// screen). The window's own chat (wc-app.js whoToggle) opens the same screen (entity) right of
// it, in its place under 640.
// A chat in the place of a screen is only hidden (display: none) — its frame keeps its stream, its words and its
// recording; nothing is marked read while it is hidden.
//
// Forwarding (decision 13): a message or its file carried from a live chat onto a chat tile, or «Forward to…» in the
// menu of the message, SENDS NOTHING: the words and the files go into the draft of the other chat (a file of a chat is
// copied next to the files a person attaches, attach-upload { copy }), and that chat opens with them in its field — Send
// is Gennady's «yes». Profi.ru takes words only. No message pops up after any of it (decision 14).
//
// create(d) — d:
//   today                 the board (lex-today.js create): block(id, place), chatBlocks(), refresh(), unmerge(id), removeBlock(id),
//                         carry(e, spec), unfocus(), focused, space, tiles(), answer, retitleChat(id, key, title, anew),
//                         layoutOf(), rekeyChat(id, fromKey, ref, label, place), setCornerChat(id, ref, label, place)
//   live                  the layer of the live chats (wc-board-live.js create)
//   boardMode()           the wide window in the mode Today (the rail, mode 'today')
//   openKey()             the conversation open in the window's own place now, or null
//   line(ref)             the line of that chat (lex-flow.js line), or null
//   turnsOf(ref)          → Promise of its last turns (folder_item / profi_item, read only), or null
//   wholeItemOf(ref)      → Promise of the item as the opening of the chat reads it (its last 80 messages and more)
//   copyFile(path, key, name)  → Promise of the record of the copy (LexFileAttach.webCopy), or null
//   placeOf(ref)          the place of a chat for its window (lex-chat-window.js), or null
//   placeOpen()           the place of the chat the window's own place opened (a press the board could not name), or null
//   back()                the window's own chat left for the board (goMode('today'))
//   paint()               the window paints what it shows again (paintHome)
//   menu(anchor, items)   a menu (WcUI.menu)
//   lexLine(ref)          the line of a chat of Lex (Flow's line of the conversation), or null; lexName(ref) — what that line is
//                         called now ('' — no such line), namesCame() below — told when it may have changed
//   openLex(chatKey)      a chat of Lex opened the window's own way (no tile to stand in, the board cannot take it)
//   onBoard(ref, full)    a chat with no tile to stand in, put on the board as a thing from outside → false: the window
//                         has no board on the screen (full — the window's own way, when the board is full)
//   windowOf(ref)         the item «Open in new window» for that chat (LexChatWindow.item), or null
//   paneOf(id, dims, block)  the list pane of a WIDE list block (wc-messenger.js: «Messengers», «Agent chats»), or null
//   isList(id)            a list tile (its row opens a chat inside it, lex-today.js isList)
//   unitPress(blockId, row, ref)  a row pressed in a unit (wc-board-unit.js press) → true when the unit took it
//   unitOpen(blockId, ref), unitNamed(blockId, ref)  a chat opened in a unit not by its row (wc-board-unit.js openIn, named)
//   open                  where a press inside a tile opens (wc-board-open.js create): press(id, what)
//   person(body)          the door of the card of a person or a group (person-card); personKept(chatKey) — its copy here
//   photo(ref)            the path of the photo of the person of a chat (chat-files/…), as the lists of the board hold it, or null
//   fileIo()              the files of the chats (the photo of a card), or null
//   agentPlace(who, o)    a screen of an agent in a tile: the section Agents at it (wc-board-section.js screen)
//   kept                  what stands open over a reload (webchat/wc-board-kept.js): the tab of a merged tile, a chat pressed
//                         in a list that is no unit, the card over a chat, what is inside a screen of an agent
//   agentCard(key)        the passport of an agent in a box of its own → { el, release() } (wc-agents.js passportCard): the
//                         window's own chat
// gives: noteClick(e), took(id), on(), live(id, dims, block), chatBlock(block, dims), sync(), leave(), openIn(id, ref),
// forwardMenu(payload, anchor), forwardTo, itemsOf(block), openRef(ref, blockId), openNew(), adopt(key), pickOf(id),
// tileOf(is), showIn(id, is), openedIn(is), tell(slot, place) — a chat asked from outside the board, namesCame() — the list named
// its chats anew, said(slot, word, data) — what a live chat says (wc-board-live.js).
// The corner of Lex (lexmain): a live chat at any size — its chat in the layout (setCornerChat), a new one until its first
// message names its key (said 'chat'); its head says no name, the pencil a new chat (cornerNew), the head pulls the
// conversation out (data-board-hpull) — as a tile under its name of now (lexName).
// WcBoardChat also gives entity(deps, who, o) and screenOf(kind, agent, deps) — the screen of whom a chat is with, for the
// window's own chat.
(function (global) {

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('board: ' + place, err, code); };
  const SVG = 'http://www.w3.org/2000/svg';
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  function icon(d) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    s.appendChild(p);
    return s;
  }
  const BACK_D = 'M15 5l-7 7 7 7';
  const NEW_D = 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4';
  // The talk with Lex (the spark of lex-profi.js cleanButton); struck through while only the talk with the person shows.
  const TALK_D = 'M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9zM19 14l.8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8z';
  const TALK_OFF_D = `${TALK_D}M3 3l18 18`;
  // The words shown, in one line and without a Profi.ru order number (lex-agent-words.js, one rule for every screen).
  const oneLine = (s) => (global.LexAgentWords ? global.LexAgentWords.shown(s || '') : String(s || '').replace(/\s+/g, ' ').trim());
  // The name of a chat is «Имя · кто он» (Gennady 05.12.2026; before it «Имя | кто он»): its first part is the name.
  const NAME_CUT = /\s[|\u00b7]\s/;
  // The short name of a chat for its tab: the client of an order, else the title before « · » (« | » of old).
  const shortOf = (c) => oneLine(c && c.client) || oneLine(String((c && c.title) || '').split(NAME_CUT)[0]) || 'Chat';
  const PRESS_MS = 8000;      // a press the window's own place answered with a chat within this time: that chat is the tile's
  const PREVIEW_MS = 60000;   // the last messages of a chat block are read again after this, when it is drawn
  const NEW = '__lex_new_chat__';   // the key of a new chat of Lex not yet sent (wc-app.js EMBED_NEW)
  // The feed of questions: its frame shows the screen «Ждёт тебя» (wc-app.js waitingSync) — no field, no feed of messages.
  const WAITING_KEY = '__lex_em_question__';
  // …and of a new chat with an agent, until its first words (wc-app.js agentDraftKey): `run` of the ref — the line of its
  // journal the chat is about.
  const AGENT_NEW = '__lex_agent_new__';
  const isNewRef = (ref) => !!(ref && (ref.chatKey === NEW || String(ref.chatKey || '').startsWith(AGENT_NEW)));
  const newAgentRef = (a, run) => Object.assign({ kind: 'agent', chatKey: `${AGENT_NEW}${a.key}`, agent: String(a.key), name: a.name || a.key, title: 'New chat' }, run ? { run } : null);
  const LETTER = '__lex_news__';    // a letter pulled out of News, its chat not opened yet (wc-board-unit.js newsPull)
  const CLOSE_D = 'M6 6l12 12M18 6L6 18';
  const N = global.WcBoardNav;      // what is open in a place, the widths, «‹» (wc-board-nav.js)
  const O = global.WcBoardOpen;     // where a press inside a tile opens, the size rules (wc-board-open.js)

  // ── the screen of whom a chat is with: one for a tile of the board and the window's own chat ──────────────────────
  // screenOf(kind, agent, deps) — what the name of a chat of that kind opens: 'person' (a person of a messenger, the
  // client of an order), 'group' (a group of a messenger: the same door, person-card), 'agent' (the passport), null —
  // nothing (the chat of Lex, a feed, a service).
  function screenOf(kind, agent, deps) {
    const P = global.LexChatProfile;
    const row = P && kind ? P.profileOfKind(kind) : null;
    let s = row && row.card === 'person' ? (kind === 'group' ? 'group' : 'person') : row && row.card === 'agent' ? 'agent' : null;
    if (s === 'agent' && (!agent || !deps.agentCard)) s = null;
    if ((s === 'person' || s === 'group') && (!deps.person || !global.LexPerson || !global.LexPerson.mount)) s = null;
    return s;
  }
  // entity(deps, who, o) — the screen: the card of a person or a group (lex-person.js mount), the passport of an agent
  // (deps.agentCard). deps: person, personKept, personChanged, fileIo, agentCard; who: { screen, chatKey, name, photo, sub, agent,
  // folder }; o: { key, close(), up(), hold(anchor)? } — ✕ and «‹» (the place's own, wc-board-nav.js). Gives { key, screen,
  // el, place(alone), close() → true when the card was deleted }.
  // place(false) — beside the chat (the agent's column): its word and ✕; place(true) — in its place: «‹ <the chat>».
  // A screen opened inside the card (the page of a person's card, lex-person.js `title(words, back)`): the head says its
  // words and ✕ goes back to the card, in either place.
  // deps.agentPlace(who, o) — the board: the screens of an agent are the section Agents itself, entered at that agent
  // (wc-board-section.js screen); the window's own chat has the passport alone (agentCard).
  function entity(deps, who, o) {
    if (who.screen === 'agent' && deps.agentPlace) return deps.agentPlace(who, o);
    const el = make('section', 'lex-board-ent');
    el.setAttribute('aria-label', `${who.name}: ${N.WORD[who.screen] || 'Card'}`);
    const body = make('div', 'lex-board-ent-body lex-fields');
    body.dataset.noDrag = '1';
    body.dataset.boardScroll = '1';   // the board keeps its place when a change of width moves it to another column
    el.append(make('div'), body);
    const e = { key: o.key, screen: who.screen, who, el, alone: null, inFull: false, title: null, back: null, edit: null, stop: null, card: null, pull: null };
    e.whole = (on) => { if (e.inFull === !!on) return; e.inFull = !!on; if (e.alone != null) paint(); };
    // What its head pulls out (wave 4, lex-board.js `data-board-hpull`): the screen as a tile of its own, or nothing.
    const mark = (head) => {
      if (!head || !head.dataset) return;
      if (e.pull) { head.dataset.boardHpull = '1'; head.__boardPull = e.pull; } else { delete head.dataset.boardHpull; head.__boardPull = null; }
    };
    e.pullBy = (spec) => { e.pull = spec || null; mark(el.firstChild); };
    const paint = () => {
      const head = make('div', 'lex-today-head lex-board-chat-head lex-board-ent-head');
      mark(head);
      if (e.alone && !e.back) {
        const back = make('button', 'lex-board-ent-back is-glass');
        back.type = 'button';
        back.title = `Back to ${who.name}`;
        back.setAttribute('aria-label', back.title);
        back.append(icon(BACK_D), make('span', 'lex-board-ent-back-name', who.name));
        N.pressBack(back, o.up, o.hold);
        head.appendChild(back);
        if (e.title) head.appendChild(make('h3', 'lex-today-title', e.title));
        head.appendChild(make('span', 'lex-board-head-fill'));
        if (e.edit && global.LexPerson && global.LexPerson.headEdit) head.appendChild(global.LexPerson.headEdit(e.edit));
      } else {
        if (e.back) head.classList.add('is-over');   // a screen over the card: its name and ✕ that returns to the card
        head.appendChild(make('h3', 'lex-today-title', e.title || N.WORD[e.screen] || 'Card'));
        head.appendChild(make('span', 'lex-board-head-fill'));
        // Alone on the whole board — «‹» of the board alone (e.whole): the rule of ‹ and ✕.
        const x = make('button', 'wc-icon-btn is-44 lex-board-chat-btn lex-board-ent-close lex-press');
        x.hidden = e.inFull && !e.back;
        x.type = 'button';
        x.title = e.back ? `Back to ${N.WORD[e.screen] || 'the card'}` : `Close the ${(N.WORD[e.screen] || 'card').toLowerCase()}`;
        x.setAttribute('aria-label', x.title);
        x.appendChild(icon(CLOSE_D));
        x.addEventListener('click', (ev) => { ev.stopPropagation(); if (e.back) e.back(); else o.close(); });
        if (e.edit && !e.back && global.LexPerson && global.LexPerson.headEdit) head.appendChild(global.LexPerson.headEdit(e.edit));
        head.appendChild(x);
      }
      el.replaceChild(head, el.firstChild);
    };
    // Out of the page and back (the board gives way to the blocks of a narrow window, another space) a node starts at its
    // top: the place read in it stands again.
    let top = null;
    let seen = false;
    body.addEventListener('scroll', () => { if (seen && body.clientHeight) top = body.scrollTop; }, { passive: true });
    const size = global.ResizeObserver ? new ResizeObserver(() => {
      const on = body.clientHeight > 0;
      if (on && !seen) { if (top == null) top = body.scrollTop; else if (Math.abs(body.scrollTop - top) > 1) body.scrollTop = top; }
      seen = on;
    }) : null;
    if (size) size.observe(body);
    e.place = (alone) => {
      if (e.alone === !!alone) return;
      e.alone = !!alone;
      el.classList.toggle('is-alone', e.alone);
      paint();
    };
    e.close = () => {
      if (size) size.disconnect();
      if (e.stop) { try { e.stop(); } catch (_) { /* gone */ } }
      el.remove();
      return !!(e.card && e.card.card && e.card.card.deleted);
    };
    if (who.screen === 'agent') {
      const c = deps.agentCard(who.agent.key);
      if (c && c.el) { body.appendChild(c.el); e.stop = c.release || null; }
    } else {
      const m = global.LexPerson.mount(body, {
        chatKey: who.chatKey, name: who.name, call: deps.person, kept: deps.personKept, changed: deps.personChanged || null,
        io: deps.fileIo ? deps.fileIo() : null,
        // A chat of a messenger whose card the server does not know shows what the chat knows; an order — the words.
        bare: who.folder ? { name: who.name, photo: who.photo, who: who.sub || null } : null,
        // edit — «Edit» of the card (15.12.2026): its button stands in the head, before the ✕
        title: (t, back, edit) => { e.title = t; e.back = back || null; e.edit = edit || null; if (e.alone != null) paint(); },
        // the card says another name (Edit of the name): «‹ <name>» of the head says it too
        named: (n) => { if (n === who.name) return; who.name = n; el.setAttribute('aria-label', `${n}: ${N.WORD[who.screen] || 'Card'}`); if (e.alone != null) paint(); },
      });
      e.card = m;
      e.stop = () => m.stop();
    }
    return e;
  }

  function create(d) {
    const LB = global.LexBlocks;
    const L = d.live;
    let press = null;          // { blockId, at } — the last press on a line the board could not name (an agent's)
    let tapped = null;         // { blockId, at } — the last press anywhere in a block (the pencil of «Chats»)
    const tabs = new Map();    // block id → the tab picked (this window's)
    const previews = new Map();   // refKey → { at, turns, reading }
    // slot → what is open in a tile that is no unit (wc-board-nav.js): the chat pressed for it (a list's own chat, a tile on
    // the whole board — its path) and the screen of whom its chat is with. A unit keeps its own (wc-board-unit.js).
    const navs = new Map();
    const navOf = (slot) => {
      let nav = navs.get(slot);
      if (!nav) { nav = N.create({ changed: () => d.today.refresh() }); navs.set(slot, nav); }
      return nav;
    };
    const chosen = {
      get: (slot) => { const nav = navs.get(slot); return (nav && nav.path.length && nav.refs.get(nav.path[0])) || null; },
      has: (slot) => !!chosen.get(slot),
      // A chat put into the tile (a press; nothing is drawn by it: its opening draws the board).
      set: (slot, ref) => { const nav = navOf(slot); const k = LB.refKey(ref); nav.refs.clear(); nav.refs.set(N.cleanPath([k])[0], ref); nav.seed([k]); },
      delete: (slot) => { const nav = navs.get(slot); if (nav) nav.seed([]); },
    };
    const nodes = new Map();   // slot → { el, host, chat } — the node of a live tile, the same each time
    const entTiles = new Map(); // slot → the screen standing as a tile of its own (entTile: pulled out by its head)
    const fresh = new Set();   // slots of chat tiles just pulled out: their frame loads at once (L.show { now })
    // Slots of chat tiles just pulled out, still until they have landed (land): nothing is made or loaded while the blocks make
    // room for the tile; the tile it left (the corner of Lex) asks its own frame for its new chat, as before. Handing the frame
    // over to the new tile was measured slower in WebKit at the drop (04.12.2026), so it is not done.
    const landing = new Set();
    // Slots whose next chat opens without taking the cursor (L.show { quiet }), once: a chat pulled out, a chat docked
    // into a unit — the keys stay on the board, ⌘Z undoes there. A press after it takes the cursor as always.
    const hush = new Set();
    const hushed = (slot) => hush.delete(slot);
    const whoWait = new Map(); // slot → how many times its head waited for its frame to name whom the chat is with
    const whoKept = new Map(); // slot → what its frame last said of whom the chat is with (whoOf)
    let inUse = null;          // the slot of the chat in use (pressed last), for the tile «Next meeting»
    let opening = false;       // openRef is clicking a section's line
    let rowAt = null;          // { blockId, at }: a row of a tile pressed last (the second click of a double click is swallowed)
    // What a press in a tile opens: a row of a list, a line that names a chat, the icon of a chat.
    const ROW = '[data-board-row], [data-board-open], .lex-section-row, .lex-tile.is-open, .lex-board-icon';

    const space = () => { try { return d.today.space || 'today'; } catch (_) { return 'today'; } };
    const slotOf = (blockId) => `${space()}|${blockId}`;
    const isLetter = (ref) => !!(ref && typeof ref.chatKey === 'string' && ref.chatKey.startsWith(LETTER));
    // A letter pulled out (wave 4): read only when it is open and seen — its tile opens it (open_news_item, which marks it
    // read) the first time the tile stands on the board in view; its chat then takes the letter's place in the tile (the
    // layout, no step of undo). Until then the tile says «Opening the letter…».
    const letters = new Map();   // block id → { key, box, seen: IntersectionObserver, shown, busy } — the same node each time
    function letterTile(blockId, ref) {
      let st = letters.get(blockId);
      if (st && st.key === ref.chatKey && st.box) return st.box;
      if (st && st.seen) st.seen.disconnect();
      const box = make('section', 'lex-today lex-board-chat lex-board-letter');
      box.setAttribute('aria-label', oneLine(ref.title) || 'News');
      const head = make('div', 'lex-today-head lex-board-chat-head');
      head.appendChild(make('h3', 'lex-today-title', oneLine(ref.title) || 'News'));
      const word = make('div', 'lex-today-empty', 'Opening the letter…');
      box.append(head, word);
      st = { key: ref.chatKey, box, seen: null, shown: false, busy: false, done: false };
      letters.set(blockId, st);
      const open = () => {
        if (st.busy || st.done || letters.get(blockId) !== st) return;
        // Seen: in view, on the board, not in the hand (a tile carried is not looked at yet).
        if (!st.shown || !box.isConnected || d.today.busy) { if (st.shown) setTimeout(open, 300); return; }
        st.busy = true;
        Promise.resolve(d.openLetter ? d.openLetter(ref.chatKey.slice(LETTER.length)) : null).then((r) => {
          if (!r || !r.chatKey) throw new Error('no chat');
          st.done = true;
          if (st.seen) st.seen.disconnect();
          d.today.rekeyChat(blockId, ref.chatKey, { kind: 'lex', chatKey: String(r.chatKey), title: r.title || ref.title });
        }).catch((e) => {
          console.warn('[board] letter:', e && e.message);
          word.textContent = 'The letter did not open.';
        }).finally(() => { st.busy = false; });
      };
      if (typeof IntersectionObserver === 'function') {
        st.seen = new IntersectionObserver((es) => { st.shown = es[es.length - 1].isIntersecting; open(); }, { threshold: 0.5 });
        st.seen.observe(box);
      } else { st.shown = true; setTimeout(open, 0); }
      return box;
    }

    // ── which chat stands live in a tile ───────────────────────────────────────────────────────────────────────────
    // A tab of a merged tile pulled out: its chat leaves the tile, the tab on the screen stays the one it was.
    function tabPull(block, i) {
      const c = block.chats[i];
      return {
        ref: c,
        from: {
          id: block.id, chat: LB.refKey(c),
          leave: () => {
            const was = tabs.get(block.id) || 0;
            tabs.set(block.id, i < was ? was - 1 : Math.min(was, block.chats.length - 2));
            return () => tabs.set(block.id, was);
          },
        },
      };
    }
    function pickedOf(block) {
      return Math.min(tabs.get(block.id) || 0, block.chats.length - 1);
    }
    // ── the corner of Lex (lex-board.js lexOf; docs/spec/20-chat.md, «Угол Lex — кнопка L»): the main chat, live in its
    // window of one cell (raised by the button L, hidden while folded — its frame and the words in its field stay), a new
    // chat when the layout holds none. Its head is the handle of its conversation: pulled (a mouse after 6 px, a finger held
    // 420 ms) it comes out as a chat tile of its own; the corner keeps that chat, so it is not drawn while the tile stands
    // (L lights the tile). A new chat is not pulled. Its pencil «New chat» leaves the conversation in the history of Lex.
    const CORNER_NEW = Object.freeze({ kind: 'lex', chatKey: NEW, title: 'Lex' });
    const cornerRef = (block) => (block && block.chat && block.chat.chatKey ? Object.assign({ kind: 'lex' }, block.chat) : CORNER_NEW);
    // slot → the key the corner left (pulled out, a new chat): a word of its frame still naming it is not the corner's chat.
    const cornerLeft = new Map();
    // THE NAME OF A CHAT OF LEX ON THE BOARD — one rule for the head of its block, its tab and the window of Lex (29.12.2026: a chat
    // begun in a block gets its key before its name; the layout kept «Chat», and the head said «Lex» for good while the list said
    // the name): what its row in the list says now (d.lexName: the name the server gave after the first answer, a rename, the first
    // words while it has none), else the name the layout keeps; '' — nobody knows one.
    function lexName(ref) {
      let now = '';
      try { now = d.lexName ? oneLine(d.lexName(ref)) : ''; } catch (_) { now = ''; }
      const kept = oneLine(ref && ref.title);
      return now || (kept === 'Chat' ? '' : kept);
    }
    // The same chat under its name of now (a chat of people or of an agent is named by whom it is with: whoOf).
    function called(ref) {
      const name = ref && ref.kind === 'lex' && !isNewRef(ref) ? lexName(ref) : '';
      return name && name !== ref.title ? Object.assign({}, ref, { title: name }) : ref;
    }
    // The name the layout is to keep for a chat of Lex now ('' — the one it keeps; a long name is cut there).
    function renamed(ref) {
      if (!ref || ref.kind !== 'lex' || isNewRef(ref)) return '';
      const name = LB.chatRef(called(ref)).title.trim();
      return name !== ref.title ? name : '';
    }
    // The pencil: a new chat in the corner; a new chat already — only the cursor into its field (no second empty chat).
    function cornerNew(blockId) {
      const slot = slotOf(blockId);
      const b = d.today.block(blockId);
      if (b && b.chat && b.chat.chatKey) {
        cornerLeft.set(slot, b.chat.chatKey);
        navOf(slot).close(true);
        if (d.today.setCornerChat) d.today.setCornerChat(blockId, null, 'New chat');
        d.today.refresh();
      }
      focusField(slot);
    }
    // A new chat with an agent in a chat tile, until it has its key (then it is the tile's chat).
    const newIn = (slot) => { const r = chosen.get(slot); return r && isNewRef(r) ? r : null; };
    // ── a chat in the window of Lex over its own chat (09.12.2026; since 18.12.2026 a thing from outside opens on the right): so
    // the window of the corner shows it over its own chat — the same live chat as in a tile (its head with «‹ <the one
    // before>», the card of whom it is with, its feed, its field), in a place of its own (`<corner>~in`: the frame of the
    // corner's own chat stays as it is, the next guest is asked of this frame — a switch, not a load).
    const guests = new Map();   // the slot of the corner → { ref, back(), backTo }
    function guest(slot, g) {
      if (g && g.ref) guests.set(slot, g);
      else if (guests.delete(slot) && L) L.sync();
    }
    // The place of the chat that stands in the window of Lex now: its guest's, else null (its own chat, or a section).
    const guestSlot = (slot) => (guests.has(slot) ? `${slot}~in` : null);
    // The chat live in a tile now (and the list pane beside it), or null: the tile draws itself.
    function liveOf(id, dims, block) {
      const slot = slotOf(id);
      const full = !!dims.full;
      if (block.id === LB.CORNER) {
        if (!full && !O.live(dims)) return null;
        const g = guests.get(slot);
        return g ? { slot: `${slot}~in`, ref: g.ref, guest: g, pressed: true } : { slot, ref: cornerRef(block), corner: true, pressed: true };
      }
      const pane = d.paneOf ? d.paneOf(id, dims, block) : null;
      if (pane) {
        const ref = chosen.get(slot);
        return ref ? { slot, ref, pane, pressed: true } : null;
      }
      // A chat tile is live at any size (wc-board-open.js): Small too, its feed and its field in place.
      if (LB.isChat(block)) {
        if (!full && !O.live(dims)) return null;
        // Still landing (land): the tile stands as the live chat will — its head, its last messages and its field — but its
        // frame does not load yet (12.12.2026: the small static card stood there till the landing ended, then the live chat).
        const still = !full && landing.has(slot);
        const n = newIn(slot);
        return n ? { slot, ref: n, fresh: true, pressed: true, still } : { slot, ref: block.chats[pickedOf(block)], pressed: full || fresh.has(slot), still };
      }
      // A tile that is no unit with a chat pressed in it («Your move», a list too): the chat stands in the tile in place of
      // what it showed, at any size, «‹» brings that back.
      if (chosen.get(slot) && (full || O.live(dims))) return { slot, ref: chosen.get(slot), inner: true, pressed: true };
      return null;
    }
    // A chat opened in a tile (wc-board-open.js chatIn): it stands there and only there — the tab of a chat tile, the column of
    // a unit, the tile's own chat of a tile that is no unit; at any size, the tile never goes on the whole board for it.
    function openIn(blockId, ref) {
      const b = d.today.block(blockId);
      if (!b || !ref) return false;
      const unit = d.unitOpen ? d.unitOpen(blockId, ref) : null;
      if (unit != null) return unit;
      const slot = slotOf(blockId);
      if (LB.isChat(b)) {
        const i = b.chats.findIndex((c) => LB.refKey(c) === LB.refKey(ref));
        if (i >= 0) tabs.set(b.id, i);
      } else {
        chosen.set(slot, ref);
      }
      d.today.refresh();
      return true;
    }

    // A row of the search of a list pressed (lex-search.js), or Enter on it: the chat opens as a press of its row in the
    // list opens it — in the column of its unit, else in the tile —, the cursor stays in the search; found —
    // the message its chat stands on (wc-board-live.js find).
    function openFound(blockId, ref0, found) {
      const ref = taskRef(ref0);
      if (!ref || !(ref.chatKey || ref.order) || !d.placeOf(ref)) return false;
      const is = (r) => LB.refKey(r) === LB.refKey(ref);
      const slot = slotOf(blockId);
      tapped = { blockId, at: Date.now() };
      if (d.unitFound && d.unitFound(blockId, ref)) { /* its column has it */ } else { hush.add(slot); if (!d.open.press(blockId, { ref })) { hush.delete(slot); return false; } }
      if (L) L.find(slot, found ? Object.assign({}, found) : null);
      return true;
    }
    // A chat a row of that tile names (its own press, not a row the board reads — «Questions» of «Your move», a task chat
    // of an agent, a letter of News): it opens in that tile (wc-board-open.js).
    const openHere = (blockId, ref) => d.open.press(blockId, { ref });
    // ── a chat asked from outside (a notification, a link): where it stands on the space on the screen. is(ref) — it ──
    // The chat tile that holds it (a tab of a merged one), or null.
    function tileOf(is) {
      const b = d.today.tiles().find((t) => LB.isChat(t) && t.chats.some(is));
      return b ? b.id : null;
    }
    // It stands there: its tab on the screen, no screen and no new chat over it. → the slot of its frame.
    function showIn(id, is) {
      const b = d.today.block(id);
      const i = b && LB.isChat(b) ? b.chats.findIndex(is) : -1;
      if (i < 0) return null;
      const slot = slotOf(id);
      tabs.set(id, i);
      chosen.delete(slot);
      const nav = navs.get(slot);
      if (nav) nav.close(true);
      fresh.add(slot);
      d.today.refresh();
      return slot;
    }
    // A list that is no unit with it open inside («Your move»), an agent's screen of its own with it open → { id, slot }.
    function openedIn(is) {
      const sp = `${space()}|`;
      for (const slot of navs.keys()) {
        const id = slot.slice(sp.length);
        const b = slot.startsWith(sp) && d.today.block(id);
        if (b && !LB.isChat(b) && chosen.has(slot) && is(chosen.get(slot)) && nodes.has(slot)) return { id, slot };
      }
      for (const [slot, t] of entTiles) if (slot.startsWith(sp) && t.e.chatRef && is(t.e.chatRef) && d.today.block(slot.slice(sp.length))) return { id: slot.slice(sp.length), slot: t.e.chatSlot };
      return null;
    }
    // Escape in a tile: the last level of the screen open in it (inside it first, then the screen). → true when it went.
    function escape(blockId) {
      const nav = navs.get(slotOf(blockId));
      if (nav && nav.screen) return nav.up();
      const t = entTiles.get(slotOf(blockId));
      return !!(t && t.e.up && t.e.up());
    }

    // ── the press ────────────────────────────────────────────────────────────────────────────────────────────────
    function noteClick(e) {
      // openRef clicks a line of the section itself (no tile to stand in): the window opens it its own way.
      if (opening) return;
      const t = e.target && e.target.closest ? e.target : null;
      const blk = t && t.closest('#wc-blocks .lex-block');
      if (!blk) return;
      const blockId = blk.dataset.id;
      // The second click of a double click is no press of its own: a double click opens no chat and closes none. It is
      // swallowed here, not only let by: on a row (or wherever it lands right after a row was pressed — the first click
      // has put a chat there) the row's own handler of the section would open the chat in the whole place of the window,
      // over the board (Gennady 01.12–02.12.2026: «Из блока People чат вообще не должен уходить на весь экран»).
      if (e.detail >= 2) {
        const on = t.closest(ROW);
        if ((on && !on.closest('.lex-search-found')) || (rowAt && rowAt.blockId === blockId && Date.now() - rowAt.at < 900)) {
          e.stopPropagation();
          e.preventDefault();
        }
        return;
      }
      tapped = { blockId, at: Date.now() };
      if (t.closest('.lex-board-tabs, .lex-board-chat-btn, .lex-board-who, .lex-board-ent, .lex-section-place, .lex-board-edges, .lex-today-link, .lex-section-more, .lex-tile-btns, .lex-live-host')) return;
      const row = t.closest(ROW);
      if (!row) return;
      rowAt = { blockId, at: Date.now() };
      // A row of a search is the search's press (lex-search.js, openFound).
      if (row.closest('.lex-search-found')) return;
      // A chat the line names (a person, an order, a chat of Lex): it opens in this tile and only there (wc-board-open.js) —
      // a row of a unit «list + open» in its column (wc-board-unit.js), else in the tile's own place —, at any size; the
      // window's own place is not touched (its chat, its field, its presence stay as they were).
      const ref = taskRef(row.__boardRef);
      if (ref && (ref.chatKey || ref.order) && d.open.press(blockId, { row, ref, named: !!d.placeOf(ref) })) {
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      // A line the board cannot name (an agent's chat with no agent known): the window opens it, and took() brings that
      // chat into this tile.
      press = { blockId, at: Date.now() };
    }
    // The line of a task chat of an agent: the place of its window (the task chat over the folder of its agent).
    function taskRef(ref) {
      if (!ref || ref.kind !== 'agent' || isNewRef(ref)) return ref;
      return ref.agent && ref.chatKey ? { kind: 'folder_message', chatKey: String(ref.chatKey), agent: String(ref.agent), title: ref.title || 'Agent' } : null;
    }
    // The window's own place opened a chat (openConversation): pressed in a tile a moment ago — it stands in that tile,
    // and the window's own place goes back to the board.
    function took(id) {
      const p = press;
      press = null;
      if (!p || !id || id === NEW || Date.now() - p.at > PRESS_MS || !d.boardMode()) return;
      const place = d.placeOpen ? d.placeOpen() : null;
      if (!place) return;
      const ref = Object.assign({ title: 'Chat' }, place, { chatKey: place.chatKey || String(id), kind: place.kind || 'agent-task' });
      setTimeout(() => { if (openIn(p.blockId, ref)) d.back(); }, 0);
    }
    // The window's own chat never stands in a tile any more: every live chat of the board is a tile's own.
    const on = () => false;

    // ── the node of a live tile ──────────────────────────────────────────────────────────────────────────────────
    // o: back() — «‹»; find() — the search in the chat; who — whom the chat is with (whoOf); onWho() — the name pressed
    // (the screen of who.screen); on — that screen is open.
    // The head drawn again says the same (a send in the chat, a new message: the board is drawn again): the one on the
    // screen stays (03.12.2026, «сообщение целиком»). The «‹» of a unit's first column (wc-board-unit.js) is the unit's.
    // noBack — the «‹» of the board and the button of the clean view are left out of both: the tile put on the whole
    // board (or back) gains or loses only the one, the frame naming its chat or the clean view turned only the other.
    function sameHead(old, head, noBack) {
      if (!old || !head || !old.classList || !old.classList.contains('lex-board-chat-head')) return false;
      const a = old.cloneNode(true);
      // the button of the hidden list (wc-board-unit.js, В7.120) and its room are the unit's as well
      for (const x of a.querySelectorAll('.lex-unit-back, .lex-unit-panel')) x.remove();
      a.classList.remove('lex-unit-head-room');
      // the pull the unit put on the head (setPull) is the unit's too
      if (!head.hasAttribute('data-board-hpull')) a.removeAttribute('data-board-hpull');
      // The photo of whom the chat is with comes a moment after the head is drawn (LexMessage.avatar: the picture, then
      // `has-photo` once it loaded, or no picture at all once it failed): the head on the screen has its outcome, a fresh
      // drawing not yet — the same head, its photo named by `data-photo` (03.12.2026: the live watcher saw the head of a
      // person's chat drawn anew at every paint of the board, 41 and 47 times a day).
      const bare = (x) => {
        // ⋯ and × of the block stand in the strip of the head (lex-blocks.js stripIn): the engine's, not the head's
        for (const t of x.querySelectorAll('.lex-block-tools')) t.remove();
        if (noBack) for (const b of x.querySelectorAll(':scope > .lex-board-back:not(.lex-unit-back), :scope > .lex-board-clean')) b.remove();
        for (const img of x.querySelectorAll('.lex-avatar > img')) img.remove();
        for (const f of x.querySelectorAll('.has-photo')) f.classList.remove('has-photo');
        // the photo that came after the head stood (its frame read the chat) is put into the face in place (keepHead): the
        // head is the same head (12.12.2026: it was drawn anew when the photo came)
        for (const f of x.querySelectorAll('.lex-avatar[data-photo]')) f.removeAttribute('data-photo');
        // the pill opened by a touch or folded by Escape is the same pill (В7.132)
        for (const p of x.querySelectorAll('.lex-board-pill')) p.classList.remove('is-open', 'is-shut');
        return x.outerHTML;
      };
      return bare(a) === bare(head.cloneNode(true));
    }
    // The head on the screen stays when the fresh drawing says the same; the tile put on the whole board or back (a double
    // click on the head, Escape, «‹») changes only its «‹»: that button alone comes or goes, the rest — the face, the name,
    // the photo already shown — stays (03.12.2026: the live watcher saw the head drawn anew at each such move, 44 a day).
    // The pill's words alone changed (the line under the name or «· about» came — the lists or the frame said it after the
    // head stood; a chat of Lex got its name or another one — its pill is a name alone): the words are put into the same pill,
    // the head stays (12.12.2026: it was drawn anew at each launch).
    const wordsOf = (h) => h.querySelector('.lex-board-pill-words, .lex-board-pill.is-still > .lex-board-pill-name');
    function samePill(old, head) {
      const a = wordsOf(old);
      const b = wordsOf(head);
      if (!a || !b || a.outerHTML === b.outerHTML) return false;
      const x = old.cloneNode(true); const y = head.cloneNode(true);
      for (const n of [x, y]) {
        const w = wordsOf(n); if (w) w.remove();
        const p = n.querySelector('.lex-board-who'); if (p) { p.removeAttribute('title'); p.removeAttribute('aria-label'); p.classList.remove('has-about'); }
      }
      if (!sameHead(x, y, true)) return false;
      const po = old.querySelector('.lex-board-who'); const pn = head.querySelector('.lex-board-who');
      // The same node of the words takes the new ones (14.12.2026, the motion check notify-far-order-chat: the words put
      // anew while the window of Lex grew moved 114–172 px on their own, apart from the head they stand in).
      // Only what differs changes (LexMessage.morph): the line of the name that says the same stays the same node.
      const M = global.LexMessage;
      if (M && M.morph) { a.className = b.className; M.morph(a, b); } else a.replaceWith(b);
      if (po && pn) { for (const k of ['title', 'aria-label']) po.setAttribute(k, pn.getAttribute(k) || ''); po.classList.toggle('has-about', pn.classList.contains('has-about')); }
      return true;
    }
    function keepHead(old, head) {
      if (!sameHead(old, head)) {
        if (!sameHead(old, head, true) && !samePill(old, head)) return false;
        const mine = (x) => x.querySelector(':scope > .lex-board-back:not(.lex-unit-back)');
        const was = mine(old);
        const now = mine(head);
        // The same «‹» stays and only says the new words: put anew it was a node removed and added back in one frame
        // (05.12.2026, the motion check switch-chat-8x8: the clean view changed, the «‹» was drawn again the same).
        if (was && now) {
          if (was.__hold !== now.__hold) was.replaceWith(now);
          else if (was.outerHTML !== now.outerHTML) {
            was.className = now.className;
            for (const k of ['title', 'aria-label']) { const v = now.getAttribute(k); if (v == null) was.removeAttribute(k); else was.setAttribute(k, v); }
          }
        }
        else if (was) was.remove();
        else if (now) { const unit = old.querySelector(':scope > .lex-unit-back'); old.insertBefore(now, unit ? unit.nextSibling : old.firstChild); }
        // The button of the clean view comes when the frame says its chat can have it (a moment after the head is drawn)
        // and turns with the view: that button alone, in the very corner (05.12.2026: the motion check saw the head of
        // Boris drawn anew 50 ms after the press on him).
        const cleanOf = (x) => x.querySelector(':scope > .lex-board-clean');
        const cw = cleanOf(old);
        const cn = cleanOf(head);
        // Turned: the same button says the new view (a press from the keyboard keeps its focus); its press reads `__o`.
        if (cw && cn) {
          if (cw.outerHTML !== cn.outerHTML) {
            cw.className = cn.className;
            cw.setAttribute('aria-pressed', cn.getAttribute('aria-pressed'));
            // the spark struck through or not: the path of the same icon (a new icon is a node drawn anew)
            const pw = cw.querySelector('svg > path');
            const pn = cn.querySelector('svg > path');
            if (pw && pn) pw.setAttribute('d', pn.getAttribute('d')); else cw.replaceChildren(...cn.childNodes);
          }
        }
        else if (cw) cw.remove();
        else if (cn) old.appendChild(cn);
      }
      // The face: a photo came (or went) — that face alone is put anew in its place; a photo already shown stays.
      const fw = old.querySelector('.lex-avatar');
      const fn = head.querySelector('.lex-avatar');
      if (fw && fn && (fw.dataset.photo || '') !== (fn.dataset.photo || '')) fw.replaceWith(fn);
      old.__o = head.__o;
      old.__block = head.__block;
      return true;
    }
    // The head of a chat in a tile (В7.101, В7.140; «Вариант 3», Gennady 08.12.2026): 56 high over the top of the feed. Left —
    // «‹» when there is somewhere to go back to, then whom the chat is with (whoButton; a merged tile — its tabs in that
    // place; a feed or a service — its name, no button); right — the pencil «New chat» of a chat of Lex or of an agent
    // (under the mouse) and the square of Lex, the clean view of the chat, in the very corner. How it lies over the feed
    // is one for every height (15.12.2026, Gennady: «вот эта полоска наверху, её не должно быть нигде»): pills on the
    // feed, no panel. The chat of Lex has no pill: it is known by its mark. No magnifier: the search of a chat is its ⌘F.
    function headOf(block, ref, o) {
      const head = make('div', 'lex-today-head lex-board-chat-head');
      // A head kept in place (sameHead) is handed the latest drawing's own: its buttons read them when pressed.
      head.__o = o;
      head.__block = block;
      const cur = () => head.__o || o;
      if (o.back) {
        const back = make('button', 'wc-icon-btn is-44 lex-board-chat-btn lex-board-back lex-board-glass');
        back.type = 'button';
        back.appendChild(icon(BACK_D));
        const name = o.backTo || d.today.spaceName || 'Today';
        back.title = `Back to ${name}`;
        back.setAttribute('aria-label', `Back to ${name}`);
        N.pressBack(back, (...a) => cur().back(...a), o.hold ? (...a) => (cur().hold || o.hold)(...a) : o.hold);
        back.__hold = !!o.hold;   // kept in place (keepHead) only while its press holds the same way
        head.appendChild(back);
      }
      // «Вариант 3» (Gennady 08.12.2026): whom the chat is with at the left, then the empty place of the head — a double
      // click there puts the tile on the whole board (lex-board.js) — and the buttons at the right: the pencil «New chat»,
      // the square of Lex (the clean view) in the very corner.
      const fill = make('span', 'lex-board-head-fill');
      const right = [];
      if (o.newChat) right.push(newChatButton((...a) => (cur().newChat || o.newChat)(...a)));
      // a new chat in a merged block is its own chat, not the tabs of the block
      const chats = block && LB.isChat(block) && !o.fresh ? block.chats.map(called) : null;
      if (chats && chats.length > 1) {
        const bar = make('div', 'lex-board-tabs lex-board-glass');
        bar.setAttribute('role', 'tablist');
        const picked = pickedOf(block);
        // The tab of the chat on the screen is its name: pressed again, it opens the screen of whom that chat is with
        // (and closes it), as the pill of a chat of one tab does; it stands pressed while the screen is open.
        const opens = !!(o.who && o.who.screen && o.onWho);
        chats.forEach((c, i) => {
          // The short name, whole (zahod 4: «Мар» of a tab cut by the row is gone — the row scrolls, a tab never shrinks).
          const tab = make('button', `wc-tab lex-board-tab${i === picked ? ' is-on' : ''}`, shortOf(c));
          tab.title = oneLine(c.title) || 'Chat';
          tab.type = 'button';
          tab.setAttribute('role', 'tab');
          tab.setAttribute('aria-selected', String(i === picked));
          if (i === picked && opens) {
            const what = o.who.screen === 'agent' ? 'the passport' : o.who.screen === 'group' ? 'the group' : 'the card';
            tab.title = `${o.who.name}: ${o.on ? 'close' : 'open'} ${what}`;
            tab.setAttribute('aria-pressed', String(!!o.on));
          }
          // Held and moved, its chat comes out of this tile as a tile of its own (moved at once it carries the tile).
          global.LexFlow.pullable(tab, () => tabPull(block, i));
          tab.addEventListener('click', (e) => {
            if (i === picked && opens) { e.stopPropagation(); cur().onWho(); } else pickTab(head.__block || block, i);
          });
          bar.appendChild(tab);
        });
        head.appendChild(bar);
        // The clean view of the chat on the screen, as in a tile of one chat: in the corner (05.12.2026).
        if (o.who && o.who.clean && o.who.clean.can) right.push(cleanButton(o.who.clean.on, () => { const w = cur().who || o.who; if (w && w.cleanToggle) w.cleanToggle(); }));
        // The tab on the screen stays in view: the row is drawn anew with every paint of the tile and starts at its left.
        requestAnimationFrame(() => {
          const on = bar.querySelector('.lex-board-tab.is-on');
          if (!on || !bar.isConnected) return;
          const b = bar.getBoundingClientRect();
          const r = on.getBoundingClientRect();
          if (r.right > b.right) bar.scrollLeft += r.right - b.right;
          else if (r.left < b.left) bar.scrollLeft -= b.left - r.left;
        });
      } else if (o.who && o.who.screen && o.onWho) {
        head.appendChild(whoButton(o.who, !!o.on, () => (cur().onWho || o.onWho)()));
        // The clean view in the very corner (Gennady 05.12.2026 ~19:20: «значочек искусственного интеллекта… справа в
        // углу»; 08.12.2026: the name at the left, Lex at the right).
        if (o.who.clean && o.who.clean.can) right.push(cleanButton(o.who.clean.on, () => { const w = cur().who || o.who; if (w && w.cleanToggle) w.cleanToggle(); }));
      } else if (ref && ref.chatKey === WAITING_KEY) {
        // The feed of questions is the screen «Ждёт тебя» (lex-waiting.js, 18.12.2026): the face of Questions and its name,
        // whatever title a layout of before keeps for the tile («Questions»).
        const name = make('span', 'lex-board-pill is-still');
        if (global.LexSection) name.appendChild(global.LexSection.sectionFace('questions', { size: 28 }));
        name.appendChild(make('span', 'lex-board-pill-name', 'Ждёт тебя'));
        head.appendChild(name);
      } else if (!o.lex) {
        // A chat with no screen that is no chat of Lex (a feed, a service): its name on the same glass, no button; its face as
        // its row of All has it (QA 19.12.2026, 05: «Агент Профи» had none) — the mark of Lex for a chat of Lex (Агент Профи),
        // the face of its agent for a chat of an agent.
        const name = make('span', 'lex-board-pill is-still');
        name.appendChild(pillFace(ref));
        name.appendChild(make('span', 'lex-board-pill-name', oneLine(ref && ref.title) || 'Chat'));
        head.appendChild(name);
      } else if (block && block.id !== LB.CORNER) {
        // A chat of Lex in a block («Сделал Lex», «Списки покупок», the chat with Lex of Main; QA 19.12.2026 09, 11): the pill
        // of every head — the mark of Lex 28 and the name of the chat, the one its row of the list says (lexName; nobody knows
        // one — «Lex»). A new one before its first word — «New chat», as its row of All says.
        const name = make('span', 'lex-board-pill is-still is-lex');
        name.appendChild(pillFace({ kind: 'lex' }));
        name.appendChild(make('span', 'lex-board-pill-name', isNewRef(ref) ? 'New chat' : lexName(ref) || 'Lex'));
        head.appendChild(name);
      }
      head.append(fill, ...right);
      return head;
    }
    // «Only the talk with the person» (05.12.2026, Gennady: «нажал — остались чисто сообщения с человеком, переписка с
    // моделью ушла… кнопочку аккуратненькую, квадратненькую»): the clean view of the chat in the frame (lex-profi.js
    // toggleAll, the button of the bar of a window) — the square of Lex 36 (В7.140) in the very corner of the head; the
    // spark 16 --fg-soft, struck through and --fg on the ground --bg-active while only the talk with the person shows.
    function cleanButton(on, press) {
      const b = make('button', 'wc-icon-btn lex-board-chat-btn lex-board-clean lex-board-square');
      b.type = 'button';
      b.title = 'Только переписка с человеком';
      b.setAttribute('aria-label', 'Только переписка с человеком');
      b.setAttribute('aria-pressed', String(!!on));
      if (on) b.classList.add('is-on');
      // the spark, struck through while on (Gennady 19.12.2026: «эту L… симпатичный значочек про отключение искусственного
      // интеллекта, её верните назад направо» — the yellow «L» of 18.12.2026 is gone from every head)
      b.appendChild(icon(on ? TALK_OFF_D : TALK_D));
      b.addEventListener('click', (e) => { e.stopPropagation(); press(); });
      return b;
    }
    // «New chat» — of a chat of Lex (the corner, a tile of Lex) or with the agent of the chat: a square 36 at the right of
    // the head that comes under the mouse.
    function newChatButton(press) {
      const b = make('button', 'wc-icon-btn lex-board-chat-btn lex-board-new lex-board-glass');
      b.type = 'button';
      b.title = 'New chat';
      b.setAttribute('aria-label', 'New chat');
      b.appendChild(icon(NEW_D));
      b.addEventListener('click', (e) => { e.stopPropagation(); press(); });
      return b;
    }
    let escHint = false;
    // «Who is it» (В7.140, «Вариант 3», Gennady 08.12.2026): the photo first (a person — a circle with the photo or the
    // letter; an agent — its face; 28 in its pill), then
    // the name and what is said of him — «Анна · куратор проекта» — and under them the line of the chat (its messenger,
    // «Group · …», «Profi.ru»). A low chat shows the name alone on its pill; what is said of him comes into the same pill
    // 300 ms after the mouse, the keys' focus or a first touch rests on it (the pill widens; lex-section.css); Escape takes
    // it away. A press opens the screen of whom the chat is with in the chat's place.
    // The face 28 of a pill with no screen: the mark of Lex (a chat of Lex, Агент Профи) or the face of the agent of the chat.
    function pillFace(ref) {
      const r = ref || {};
      if (r.kind !== 'lex' && r.agent && global.LexSection && LexSection.agentFace) {
        try { const f = LexSection.agentFace(String(r.agent), { size: 28 }); f.classList.add('lex-board-pill-face', 'is-sized'); return f; } catch (_) { /* the mark below */ }
      }
      // A chat of a person (of a folder of a messenger, an order of Profi.ru) whose screen is not known here — a block of a
      // window without a board (narrower than 1100), before its live chat: the person's photo or letter, as his row of All —
      // not the mark of Lex (the tester of the voice, 19.12.2026: «Anna Walker» with the yellow L at 1100 × 720).
      if (r.kind !== 'lex' && r.kind !== 'agent' && r.kind !== 'agent-task' && (r.client || r.order || /^__lex_(folder|profi)__\d+$/.test(String(r.chatKey || ''))) && global.LexMessage && LexMessage.avatar) {
        try {
          const f = LexMessage.avatar(r.client || r.title || '', { size: 28, photo: photoOf(r) });
          f.classList.add('lex-board-pill-face', 'is-sized');
          return f;
        } catch (_) { /* the mark below */ }
      }
      const f = make('span', 'lex-board-pill-face is-sized is-lex-mark');
      const mark = global.LexBrandMark && typeof global.LexBrandMark.svgMarkup === 'function' ? global.LexBrandMark.svgMarkup(16) : '';
      if (mark) f.insertAdjacentHTML('beforeend', mark); else f.textContent = 'L';
      return f;
    }
    function whoButton(who, on, press) {
      const b = make('button', 'lex-board-who lex-board-pill');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(on));
      const name = oneLine(who.pill || who.name) || 'Chat';
      const about = oneLine(who.about);
      const what = who.screen === 'agent' ? 'the passport' : who.screen === 'group' ? 'the group' : 'the card';
      b.title = `${name}${about ? ` · ${about}` : ''}: ${on ? 'close' : 'open'} ${what}`;
      b.setAttribute('aria-label', `${name}${about ? ` · ${about}` : ''}`);
      const M = global.LexMessage;
      let face = null;
      try {
        if (who.screen === 'agent' && who.agent && global.LexSection && LexSection.agentFace) face = LexSection.agentFace(who.agent.key, { size: 40 });
        else if (M) face = M.avatar(name, { size: 36, photo: who.photo || null, io: d.fileIo ? d.fileIo() : null });
      } catch (_) { face = null; }
      if (face) { face.classList.add('lex-board-pill-face', 'is-sized'); b.appendChild(face); }
      const words = make('span', 'lex-board-pill-words');
      const line = make('span', 'lex-board-pill-line');
      line.appendChild(make('span', 'lex-board-pill-name', name));
      if (about) { b.classList.add('has-about'); line.appendChild(make('span', 'lex-board-pill-about', `\u00a0· ${about}`)); }
      words.appendChild(line);
      const sub = oneLine(who.sub);
      if (sub) words.appendChild(make('span', 'lex-board-pill-sub', sub));
      else if (who.subWait) words.appendChild(make('span', 'lex-board-pill-sub is-wait', '\u00a0'));
      b.appendChild(words);
      // A finger has no mouse: the first touch opens the pill, the next one presses it.
      let touched = 0;
      b.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && about && !b.classList.contains('is-open')) touched = Date.now(); });
      b.addEventListener('keydown', (e) => { if (e.key === 'Escape' && b.classList.contains('has-about') && !b.classList.contains('is-shut')) { e.stopPropagation(); b.classList.add('is-shut'); b.classList.remove('is-open'); } });
      b.addEventListener('pointerleave', () => b.classList.remove('is-shut'));
      // Escape with the mouse resting on the pill (the keys elsewhere) takes the hint away too; Escape goes on to its
      // other work.
      if (!escHint) {
        escHint = true;
        document.addEventListener('keydown', (e) => {
          if (e.key !== 'Escape') return;
          for (const w of document.querySelectorAll('.lex-board-who.has-about:hover, .lex-board-who.has-about.is-open')) { w.classList.add('is-shut'); w.classList.remove('is-open'); }
        }, true);
      }
      b.addEventListener('blur', () => { b.classList.remove('is-shut'); b.classList.remove('is-open'); });
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (touched && Date.now() - touched < 800) { touched = 0; b.classList.add('is-open'); return; }
        touched = 0;
        press();
      });
      return b;
    }

    // ── whom the chat is with, and its screen ────────────────────────────────────────────────────────────────────
    // The kind of the chat (lex-chat-profile.js): what its frame says once it is up (the server's profile), before that
    // the kind its line carries. screen — what the name opens: 'person' (a person of a messenger, the client of an order),
    // 'group' (a group of a messenger: the same door), 'agent' (the passport; its key — from the frame or the line), null — no screen (the chat of Lex, a feed, a service).
    function whoOf(slot, ref) {
      const place = (ref && d.placeOf(ref)) || {};
      const key = String(place.chatKey || (ref && ref.chatKey) || '');
      const f = L && L.frameOf(slot);
      const app = f && f.ready ? L.appOf(f) : null;
      let who = null;
      try { who = app && app.embedWho ? app.embedWho() : null; } catch (_) { who = null; }
      if (who && who.chatKey !== key) who = null;
      // What the frame said of whom the chat is with stays while the frame sleeps or loads again (12.12.2026: the head fell
      // back to the name and a letter, then grew the line and the photo again at every return of a slept tile).
      if (who) whoKept.set(slot, who);
      else { const k0 = whoKept.get(slot); if (k0 && k0.chatKey === key) who = k0; }
      const P = global.LexChatProfile;
      let kind = who && who.kind;
      if (!kind) {
        const agentish = !!(ref && (ref.agent || ref.kind === 'agent' || ref.kind === 'agent-task'));
        if (!ref || ref.kind === 'lex' || (isNewRef(ref) && !ref.agent) || !key) kind = 'main';
        else if (isNewRef(ref)) kind = 'agent';
        else kind = P ? P.kindOf(key, { kind: agentish ? 'agent' : ref.kind }) : (ref.order ? 'order' : 'main');
      }
      // the agent's name before its frame says it: the ref's, else the row of All («Engineer»), not its key («engineer» stood
      // in the pill until the frame answered — the tester of the menus, 19.12.2026)
      const rowAgent = () => (d.agentName && ref && ref.agent ? oneLine(d.agentName(String(ref.agent), key)) : '') || oneLine(String(lineName(ref) || '').split(NAME_CUT)[0]);
      let agent = (who && who.agent) || (ref && ref.agent ? { key: String(ref.agent), name: ref.name || rowAgent() || String(ref.agent) } : null);
      // the frame says the key while its chat stands from the copy: the row's name in its place
      if (agent && agent.name === agent.key) { const n = rowAgent(); if (n) agent = Object.assign({}, agent, { name: n }); }
      const screen = screenOf(kind, agent, d);
      // A tile whose ref says only «Chat» (put before its list was read) takes the name its line says until the frame
      // names whom the chat is with (04.12.2026: the head said «Chat» and «C»).
      const told = oneLine(ref && (ref.client || ref.title));
      const name = oneLine(who && who.name) || (told && told !== 'Chat' ? told : '') || lineName(ref) || told || 'Chat';
      // The head says what the row of the list says; the person's own name (`name`) stays in the card and «‹ <name>».
      const live = who && L.chatNameOf ? L.chatNameOf(f) : null;
      const listed = kind === 'person' || kind === 'group' || kind === 'order';
      // The pill says the short name (В7.132): an agent — the agent, a person or a client — his own name (the part of a line
      // «Коля | ученик…» before « | » until the frame names him); what is said of him comes from the frame only (about).
      const short = (s) => oneLine(String(s || '').split(NAME_CUT)[0]);
      // The chat of a thing an agent placed — «Календарь · Позвонить в банк», as the head of the whole page and the iPhone say
      // it (wc-app.js thingHead, whoOfWindow): the frame names it so, the pill says the same (18.12.2026: the tile said
      // «Календарь» alone).
      const thing = kind === 'agent' && agent && agent.name && who && oneLine(who.name).startsWith(`${oneLine(agent.name)} · `) ? oneLine(who.name) : '';
      const pill = thing || (kind === 'agent' && agent && agent.name ? oneLine(agent.name) : oneLine(who && who.name) || short(ref && ref.client) || (told && told !== 'Chat' ? short(told) : '') || short(lineName(ref)) || 'Chat');
      const about = thing ? '' : oneLine(who && who.about) || (kind === 'agent' && ref && !isNewRef(ref) && oneLine(ref.title) !== 'Chat' ? oneLine(ref.title) : '');
      // The clean view of the chat (wc-app.js embedClean): the head draws its button, the frame keeps the state.
      let clean = null;
      try { clean = who && app && app.embedClean ? app.embedClean() : null; } catch (_) { clean = null; }
      // A chat of a person, a group or an order has the view: until its frame has read the chat, the square stands in the
      // corner already, so the pill does not step 40 px left when the frame answers (05.12.2026, the motion check on
      // Anna → Boris); a frame that has read the chat and says no takes it away.
      if ((kind === 'person' || kind === 'group' || kind === 'order') && !(clean && (clean.can || clean.known))) clean = { can: true, on: !!(clean && clean.on), known: false };
      return {
        clean, cleanToggle: () => { try { if (app && app.embedCleanToggle) app.embedCleanToggle(); } catch (_) { /* the frame is going */ } },
        kind, screen, chatKey: key, agent, person: (who && who.person) || null, fromFrame: !!who, folder: kind !== 'order',
        pill, about: about && about !== pill ? about : '',
        name, title: (listed && oneLine((live && live.key === key && live.name) || (ref && ref.title !== 'Chat' && ref.title))) || name,
        photo: (who && who.photo) || photoOf(ref),
        sub: oneLine(who && who.sub) || (isNewRef(ref) && ref.name ? oneLine(ref.name) : '') || (!who ? listedSub(kind, ref) : ''),
        // A person's or a group's chat whose line under the name is not known yet (no frame, no kept word, no list read):
        // the line's place stands empty, so the name does not move up when it comes (12.12.2026: 9 px at every launch).
        subWait: !who && (kind === 'person' || kind === 'group'),
      };
    }
    // Before its frame names whom the chat is with: the line under the name as the frame will say it (wc-app.js
    // whoOfWindow) — a person's messenger, «Group · <messenger>» — from the line of the lists on the device.
    function listedSub(kind, ref) {
      if (kind !== 'person' && kind !== 'group') return '';
      let line = null;
      try { line = d.listed ? d.listed(ref) : null; } catch (_) { line = null; }
      const M = global.LexMessage;
      const ch = line && (line.replyTo || line.channel);
      const where = ch && M && M.CHANNELS && M.CHANNELS[ch] ? M.CHANNELS[ch].name : '';
      return kind === 'group' ? (where ? `Group · ${where}` : 'Group') : where;
    }
    // The name the line of a chat says (the lists of the board), or ''.
    function lineName(ref) {
      if (!ref || ref.kind === 'lex' || isNewRef(ref)) return '';
      let row = null;
      try { row = d.line(ref); } catch (_) { row = null; }
      const v = oneLine(LexSection.rowName(row));
      return v && v !== 'Chat' ? v : '';
    }
    // The name of the chats of a tile kept in the layout (written later: no act of his). A chat whose ref says only «Chat»: once
    // the name of whom it is with is known (its frame, else its line), the tile keeps it; a ref that holds a name is never written
    // again. A chat of Lex is kept under the name its row says now, a rename with it: the head stands with it from the first frame
    // of the next start, before the list is read.
    const retitled = new Set();
    function nameTile(id, block, ref, who) {
      if (!LB.isChat(block) || !d.today.retitleChat) return;
      const keep = (c, name, anew) => {
        const k = `${slotOf(id)}#${LB.refKey(c)}`;
        if (retitled.has(k)) return;
        retitled.add(k);
        // One write at a time; a layout laid again with «Chat» (another window) is named again.
        setTimeout(() => { retitled.delete(k); d.today.retitleChat(id, LB.refKey(c), name, anew); }, 0);
      };
      for (const c of block.chats) { const name = renamed(c); if (name) keep(c, name, true); }
      if (!ref || isNewRef(ref) || ref.kind === 'lex') return;
      if (oneLine(ref.title) && oneLine(ref.title) !== 'Chat') return;
      const real = oneLine(who.title || who.name);
      if (!real || real === 'Chat' || !(who.fromFrame || lineName(ref))) return;
      keep(ref, real);
    }
    // The list beside the board named its chats anew (d.lexName: the server named a chat, it was renamed here or anywhere): a tile whose
    // head says another name is drawn again with it. Every head right — nothing is drawn.
    function namesCame() {
      if (!d.boardMode()) return;
      // (the window of Lex says no name; the layout keeps the one of its chat: Main with no blocks shows that chat as its block)
      const l = d.today.layoutOf ? d.today.layoutOf() : null;
      const c = l && l.lex && l.lex.chat ? Object.assign({ kind: 'lex' }, l.lex.chat) : null;
      const name = renamed(c);
      if (name) d.today.setCornerChat(LB.CORNER, Object.assign(c, { title: name }));
      for (const n of nodes.values()) if (n.names && n.el.isConnected && n.names() !== n.namesDrawn) { d.today.refresh(); return; }
    }
    // The name of whom the chat is with pressed: its screen opens, pressed again — closes (nav — what is open in that place).
    const whoPress = (nav, ref, who) => nav.toggle({ kind: 'chat', key: LB.refKey(ref), who });
    // The screen open in a place, where it stands (mode — wc-board-nav.js place): every level that stands — the list, the chat
    // and the screen; the chat and the screen (the list in «‹»); the screen alone in the chat's place. hold — the menu of
    // the whole path of a unit.
    // What was open inside it before a reload (`who.p0`, kept with the screen) stands in it again.
    function stood(s, e) { const p = s.who.p0; delete s.who.p0; if (p && e && e.restore) e.restore(p); return e; }
    const cardOf = (nav) => { const c = nav.save().screen; const p = c && nav.screen.node && nav.screen.node.position ? nav.screen.node.position() : null; return c && c.who ? Object.assign({}, c, { who: Object.assign({}, c.who, p ? { p0: p } : null) }) : null; };
    // The screen stands in the chat's place, always (Gennady 05.12.2026, the canvas «Карточка на месте чата»: what is pressed
    // inside a block opens in it as the next level; before it a tile wide enough put the screen right of the chat, 320 and
    // more). A wide list left of the chat stays where it stands; «‹ <the chat>» in the screen's head goes back to the chat.
    function entPlace(n, nav, hold) {
      const e = nav.entity((s) => stood(s, entity(d, s.who, {
        key: s.key, id: n.slot.slice(n.slot.indexOf('|') + 1).split('~')[0], slot: `${n.slot}~ent`, close: () => nav.close(), up: () => nav.up(), hold: hold || null,
        back: s.who.pill || s.who.name, moved: () => nav.moved(),
      })));
      n.chat.hidden = !!e;
      n.el.classList.toggle('has-ent', !!e);
      if (!e) return;
      e.place(true);
      if (e.el.parentNode !== n.el || n.el.lastChild !== e.el) n.el.appendChild(e.el);
      // Its head pulls it out (wave 4): the screen moves into a tile of its own, the chat stays without it; ⌘Z puts it back.
      e.pullBy(N.pullOf(nav, n.slot.slice(n.slot.indexOf('|') + 1).split('~')[0]));
    }

    // «New chat» with the agent of this chat, in the place it stands in (go(agent)); another chat has none here.
    function agentNew(ref, who, go) {
      const a = who.kind === 'agent' ? who.agent || (ref.agent ? { key: String(ref.agent), name: ref.name || String(ref.agent) } : null) : null;
      return a && go && !isNewRef(ref) ? () => go(a) : null;
    }
    // A new chat with an agent in a tile of its own chat (and in a list that holds a chat): it stands in place of it, «‹»
    // back; it is the tile's chat once its first words gave it a key (said 'chat').
    function newAgentIn(blockId, agent, run) {
      const b = d.today.block(blockId);
      if (!b) return false;
      if (!LB.isChat(b)) return openIn(blockId, newAgentRef(agent, run));
      const slot = slotOf(blockId);
      navOf(slot).close(true);
      chosen.set(slot, newAgentRef(agent, run));
      d.today.refresh();
      focusField(slot);
      return true;
    }
    // ── over a reload (d.kept) ──
    const cellsOpen = new Set();   // slots whose record is read
    function standAgain(id, block) {
      const slot = slotOf(id);
      if (cellsOpen.has(slot) || !d.kept) return;
      const v = d.kept.take(slot, 'chat');
      if (v === undefined) return;
      cellsOpen.add(slot);
      if (!v) return;
      if (LB.isChat(block) && v.tab && !tabs.has(id)) { const i = block.chats.findIndex((c) => LB.refKey(c) === v.tab); if (i > 0) tabs.set(id, i); }
      if (!LB.isChat(block) && v.chat && !chosen.has(slot)) chosen.set(slot, v.chat);
      if (v.card && v.card.who) navOf(slot).stand(v.card);
      // Whom the chat is with, as its frame said it last time: the head stands with it from the first frame after a reload.
      if (v.who && v.who.chatKey && !whoKept.has(slot)) whoKept.set(slot, v.who);
    }
    // What is open in the tile is kept, on the whole board too (the tile comes back from there with it).
    function save(id, block, dims, lv) {
      const slot = slotOf(id);
      if (!cellsOpen.has(slot)) return;
      const v = {};
      if (LB.isChat(block) && block.chats.length > 1 && pickedOf(block) > 0) v.tab = LB.refKey(block.chats[pickedOf(block)]);
      const ref = chosen.get(slot);
      if (!LB.isChat(block) && ref && !isNewRef(ref) && lv) v.chat = ref;
      const card = lv && navs.has(slot) ? cardOf(navOf(slot)) : null;
      if (card && card.key === LB.refKey(lv.ref)) v.card = card;
      // What the frame said of whom this chat is with (whoOf): the next launch's head says it at once (12.12.2026).
      const wk = lv && lv.ref ? whoKept.get(slot) : null;
      if (wk && wk.chatKey && wk.chatKey === String(lv.ref.chatKey || '')) {
        v.who = { kind: wk.kind || null, chatKey: wk.chatKey, person: wk.person || null, name: wk.name || '', photo: wk.photo || null, sub: wk.sub || '', agent: wk.agent || null, about: wk.about || '' };
      }
      d.kept.write(slot, 'chat', Object.keys(v).length ? v : null);
    }
    // A chat of Lex itself (not a feed, a service or a letter of News): its head has no pill (В7.132).
    const lexOwn = (ref) => !!ref && (ref.chatKey === NEW || (ref.kind === 'lex' && !/^__lex_(em|profi|news)_/.test(String(ref.chatKey || ''))));
    const peopleChat = (ref) => !!ref && ref.kind !== 'lex' && !ref.agent && !isNewRef(ref);
    function live(id, dims, block) {
      if (!L || !d.boardMode()) return null;
      if (LB.isChat(block) && isLetter(block.chats[pickedOf(block)])) return letterTile(id, block.chats[pickedOf(block)]);
      standAgain(id, block);
      const lv = liveOf(id, dims, block);
      if (!lv || !lv.guest) save(id, block, dims, lv);
      if (!lv) { const nav0 = navs.get(slotOf(id)); if (nav0) nav0.close(true); return null; }
      const { slot, pane, inner, fresh: newOne, corner, guest: inCorner } = lv;
      const ref = called(lv.ref);
      let n = nodes.get(slot);
      // The corner's conversation left it (pulled out, a new chat): a late word of its frame about it is not the corner's.
      if (corner && n && n.ref && !isNewRef(n.ref) && LB.refKey(n.ref) !== LB.refKey(ref)) cornerLeft.set(slot, LB.refKey(n.ref));
      const split = !!pane;
      if (!n || n.split !== split) {
        // The chat is a column of the tile: the list left of it (a wide list), the screen of whom it is with right of it.
        const host = make('div', 'lex-board-chat-body lex-board-live-host');
        const chat = make('div', 'lex-board-pane-chat lex-board-chat is-live');
        chat.append(make('div'), host);
        const el = make('section', split ? 'lex-today lex-board-list is-split is-live' : 'lex-today lex-board-chat lex-board-unit is-live');
        if (split) el.append(make('div'), chat);
        else el.append(chat);
        n = { el, chat, host, split, slot };
        nodes.set(slot, n);
      }
      const frame = () => L.frameOf(slot);
      // Another chat in the slot (a tab, a line pressed): the screen of the one before goes.
      const nav = navOf(slot);
      if (nav.screen && nav.screen.key !== LB.refKey(ref)) nav.close(true);
      // «‹» goes to a level inside the tile only: the chat at the root of a tile on the whole board has none (05.12.2026 —
      // its exit is the button in its head, Escape, a double click on the head, ⋯ «Exit full screen»).
      // A new chat of Lex in a block has no «‹»: its head is the head of every chat of Lex — the mark, «New chat», ⋯ × (the board,
      // 4); the way back to the chat it left is in ⋯ («Back to …», itemsOf) — the tester of the menus, 19.12.2026: «‹» alone,
      // no name, unexplained.
      const back = inCorner ? () => inCorner.back() : newOne ? null : split || inner ? () => { nav.to(0); } : null;
      const who = whoOf(slot, ref);
      // (whom the chat is with comes by its frame's word «who» — said(), below; no drawing of the board again on a timer)
      if (!newOne && !corner && !inCorner) nameTile(id, block, ref, who);
      // the names its head says now, and how to ask them again (namesCame)
      n.names = corner || inCorner ? null : () => (LB.isChat(block) && !newOne ? block.chats : [ref]).map((c) => called(c).title).join('\n');
      n.namesDrawn = n.names ? n.names() : '';
      const head = headOf(corner || inCorner ? null : block, ref, {
        back,
        fresh: !!newOne,
        backTo: inCorner ? inCorner.backTo : undefined,
        find: peopleChat(ref) ? () => { const app = frame() && L.appOf(frame()); if (app && app.embedFind) app.embedFind(); } : null,
        who,
        lex: corner || lexOwn(ref),
        on: !!nav.screen,
        onWho: who.screen ? () => whoPress(nav, ref, who) : null,
        newChat: corner ? () => cornerNew(id) : inCorner ? null : lexOwn(ref) && !isNewRef(ref) && LB.isChat(block) ? () => lexNewIn(slot) : agentNew(ref, who, (a) => newAgentIn(id, a)),
      });
      // The corner's head pulls its conversation out (lex-board.js HPULL: a mouse at once, a finger after a hold); the head of
      // a chat that came into the window of Lex from outside pulls that chat out as a chat tile, and the window lets it go
      // (09.12.2026).
      if (corner || inCorner) { head.dataset.boardHpull = ''; head.dataset.boardPullNow = '1'; }
      // (the head of the window of Lex: its empty place is taken through the invisible grip over the frame, wc-board-live.js)
      if (corner || inCorner) head.classList.add('lex-board-corner-head');

      // A tab or the name under a press stays till it ends (lex-board.js held).
      if (keepHead(n.chat.firstChild, head)) { /* the head on the screen stays */ } else if (!LB.held(n.chat.firstChild)) n.chat.replaceChild(head, n.chat.firstChild);
      if (inCorner) {
        n.chat.firstChild.__boardPull = () => {
          if (isNewRef(ref) || !(ref.chatKey || ref.order)) return null;
          const c = LB.chatRef(Object.assign({}, ref));
          return c ? { ref: c, from: { id, leave: () => (inCorner.left ? inCorner.left() : null) } } : null;
        };
      }
      if (corner) {
        // What the head carries is read at the press: the corner's chat as the layout holds it then (none — nothing).
        n.chat.firstChild.__boardPull = () => {
          const b = d.today.block(id);
          const c = b && b.chat && b.chat.chatKey ? LB.chatRef(Object.assign({ kind: 'lex' }, b.chat)) : null;
          return c ? { ref: called(c), from: { id, chat: LB.refKey(c) } } : null;
        };
      }
      if (split) n.el.replaceChild(pane, n.el.firstChild);
      n.chat.setAttribute('aria-label', oneLine(ref.title) || 'Chat');
      // What came from outside into the window of Lex is named by its key (the checks read it: check-board-stays.mjs).
      if (inCorner) n.el.dataset.cornerKey = LB.refKey(ref); else if (n.el.dataset.cornerKey) delete n.el.dataset.cornerKey;
      n.ref = ref;
      entPlace(n, nav, null);
      // (a tile still landing: no frame yet — the waiting look below stands, the frame comes when the landing is over)
      // (a frame that stands here already is the chat itself: no copy under it)
      const here = lv.still ? L.frameOf(slot) : null;
      const f = lv.still ? (here && here.ready && here.host === n.host ? here : { ready: false }) : L.show(slot, d.placeOf(ref) ? Object.assign({}, ref) : ref, n.host, { now: !!lv.pressed, quiet: hushed(slot), later: !!corner && !d.today.lexUp });
      // Until the frame is up: the still copy of the chat as the frame will draw it (copyIn); the frame takes its place when
      // the chat stands (waitGone). Drawn again when the last messages come (the device's copy, then the server's answer).
      if (!opensHere(f)) copyIn(n.host, ref, slot, f);
      return n.el;
    }
    // ── the chat of a column of a unit «list + open» (wc-board-unit.js) ──
    // leaf(slot, ref, o) — the chat live in a column of its own: its head (o.back — «‹ o.backTo»), its frame in its own
    // place (`.lex-board-live-host`, L.show with { now } for a chat pressed), the screen of whom it is with in its place
    // (entPlace). The same node for the slot each time. o: { nav, back, backTo, hold, now, archived } — nav: what is open
    // in the unit. A unit shows a chat only pressed (Gennady 11.12.2026: nothing picked — its place stands empty).
    // The chat of a column came, changed or went (29.12.2026): the row beside the board follows it (d.stands) once the block
    // has drawn. Not told, the row of a chat read there had no mark and went down in All while it was being read.
    let telling = false;
    function tellStands() {
      if (telling || !d.stands) return;
      telling = true;
      Promise.resolve().then(() => { telling = false; d.stands(); });
    }
    function leaf(slot, ref, o) {
      if (!L || !ref) return null;
      let n = nodes.get(slot);
      if (!n || !n.leaf) {
        const host = make('div', 'lex-board-chat-body lex-board-live-host');
        const chat = make('div', 'lex-board-pane-chat lex-board-chat is-live');
        chat.append(make('div'), host);
        const el = make('div', 'lex-unit-leaf is-live');
        el.append(chat);
        n = { el, chat, host, split: false, slot, leaf: true };
        nodes.set(slot, n);
      }
      const k = LB.refKey(ref);
      const nav = o.nav;
      const open = nav.screen && nav.screen.kind === 'chat' && nav.screen.key === k;
      n.named = o.named || null;
      const frame = () => L.frameOf(slot);
      const who = whoOf(slot, ref);
      // (whom the chat is with comes by its frame's word «who» — said(), below; no drawing of the board again on a timer)
      const head = headOf(null, ref, {
        back: o.back || null,
        backTo: o.backTo,
        hold: o.hold || null,
        find: peopleChat(ref) ? () => { const app = frame() && L.appOf(frame()); if (app && app.embedFind) app.embedFind(); } : null,
        who,
        lex: lexOwn(ref),
        on: !!open,
        onWho: who.screen ? () => whoPress(nav, ref, who) : null,
        newChat: agentNew(ref, who, o.newChat),
      });
      if (keepHead(n.chat.firstChild, head)) { /* the head on the screen stays */ }
      // «‹», the name or the magnifier under a press stays till it ends (lex-board.js held).
      else if (!LB.held(n.chat.firstChild)) {
        // The keys stood on «‹» (a chat opened from the search of a stack): they stand on the new one.
        const onBack = !!(document.activeElement && document.activeElement.classList.contains('lex-board-back') && n.chat.firstChild.contains(document.activeElement));
        n.chat.replaceChild(head, n.chat.firstChild);
        const b = onBack ? head.querySelector('.lex-board-back') : null;
        if (b) b.focus({ preventScroll: true });
      }
      // An archived chat says so under its head.
      let note = n.chat.querySelector(':scope > .lex-unit-note');
      if (o.archived && !note) { note = make('div', 'lex-unit-note', 'Archived'); n.chat.insertBefore(note, n.host); }
      else if (!o.archived && note) note.remove();
      n.chat.setAttribute('aria-label', oneLine(ref.title) || 'Chat');
      n.ref = ref;
      if (open || !nav.screen) entPlace(n, nav, o.hold);
      const f = L.show(slot, d.placeOf(ref) ? Object.assign({}, ref) : ref, n.host, { now: !!o.now, quiet: hushed(slot) });
      if (!opensHere(f)) copyIn(n.host, ref, slot, f);
      tellStands();
      return n.el;
    }
    // The chat of a column left (its level closed, another chat picked in its place): its frame goes.
    function dropLeaf(slot) {
      whoWait.delete(slot);
      const n = nodes.get(slot);
      if (n && n.leaf) nodes.delete(slot);
      if (L) L.drop(slot);
      tellStands();
    }
    // The chat of a column closed by «‹» (wc-board-unit.js): its node and its frame stay, off the board — hidden, its visit
    // ended, as a tile scrolled away — and the next chat pressed in the column is asked of that frame (a press, not a load).
    function parkLeaf(slot) {
      whoWait.delete(slot);
      if (L) L.sync();
      tellStands();
    }
    // The frame of a column's chat (⌘F of the unit asks it for its search).
    const findIn = (slot) => { const f = L && L.frameOf(slot); const app = f && f.ready ? L.appOf(f) : null; if (app && app.embedFind) { app.embedFind(); return true; } return false; };

    // The chats pressed on the board of the space on the screen: the one in use first (any tile), then the chat picked in
    // each unit, in the order of the tiles — [{ key, names, person }] («Next meeting» follows them, lex-today.js).
    function openChats() {
      if (!L) return [];
      const sp = space();
      const slots = [];
      const fs = L.focusedSlot();
      if (fs && fs.startsWith(`${sp}|`)) slots.push(fs);
      for (const t of d.today.tiles ? d.today.tiles() : []) { const n = nodes.get(`${sp}|${t.id}`); if (n && n.leaf && n.el.isConnected && !slots.includes(n.slot)) slots.push(n.slot); }
      const out = [];
      for (const slot of slots) {
        const f = L.frameOf(slot);
        if (!f || f.held || !f.ref) continue;
        const who = whoOf(slot, f.ref);
        if (who.kind === 'main' || who.kind === 'agent') continue;
        out.push({ key: who.chatKey, person: who.person, names: [who.name, f.ref.client, String(f.ref.title || '').split(NAME_CUT)[0]] });
      }
      return out;
    }

    // The menu of a chat tile's content by a right click (wc-app.js tileContentItems, 05.12.2026): its chat on the whole
    // place («Back to <space>» brings the board back), Unmerge of a merged tile, its own window where the window can.
    function itemsOf(block) {
      const items = [];
      if (!block || !LB.isChat(block)) return items;
      const ref = block.chats[pickedOf(block)];
      // a new chat of Lex put over the block's chat: back to that chat (it had a «‹» of its own in the head); «Open the chat
      // in full» would open the one it left, not the new one on the screen — not then
      // (a block not live — a window without a board — has no new chat over its own: nothing of it is told there)
      const slot = slotOf(block.id);
      const fresh = d.boardMode() ? newIn(slot) : null;
      if (ref && !isNewRef(ref) && !fresh && ((ref.kind === 'lex' && d.openLex) || lineOf(ref))) items.push({ label: 'Open the chat in full', icon: 'open', onSelect: () => openFull(ref) });
      if (fresh) {
        // the name of the chat it left, cut as a row of a menu is (an item of 600 px went over the next block — the tester)
        const was = oneLine(ref && called(ref).title) || 'the chat';
        items.push({ label: `Back to ${was.length > 32 ? `${was.slice(0, 31).trimEnd()}…` : was}`, icon: 'back', onSelect: () => { chosen.delete(slot); d.today.refresh(); } });
      }
      // a new chat over a merged block shows no tabs: nothing to unmerge in sight while it stands
      if (block.chats.length > 1 && !fresh) items.push({ label: 'Unmerge', icon: 'archive', onSelect: () => d.today.unmerge(block.id) });
      // The chat of the tab on the screen in a window of its own (docs/spec/20-chat.md, «Отдельное окно блока»).
      const win = ref && d.windowOf ? d.windowOf(ref) : null;
      if (win) items.push({ label: win.label, icon: win.icon, onSelect: win.run });
      return items;
    }
    // What the bar of the chat's own window has and the head of its tile has not (wc-app.js embedMenu), first in the menu of
    // the tile's content (a right click): of a chat tile — its chat, and «New chat» of a chat of Lex; of a unit — the chat of
    // its column.
    function menuItems(block) {
      const slot = slotOf(block.id);
      const n = nodes.get(slot);
      const f = L && n && n.el.isConnected ? L.frameOf(slot) : null;
      const app = f && f.ready ? L.appOf(f) : null;
      let items = [];
      try { items = app && app.embedMenu ? app.embedMenu() : []; } catch (_) { items = []; }
      const ref = LB.isChat(block) ? block.chats[pickedOf(block)] : null;
      // A chat of Lex itself: no feed, no service, no letter of News.
      // (only where the block is a live chat: a window without a board draws a copy, a new chat would not stand in it)
      if (ref && ref.kind === 'lex' && d.boardMode() && !/^__lex_(em|profi|news)_/.test(String(ref.chatKey)) && !newIn(slot) && !items.some((x) => x.label === 'Process again')) {
        items.unshift({ label: 'New chat', icon: 'pencil', onSelect: () => lexNewIn(slot) });
      }
      return items;
    }
    // A new chat of Lex in the place of a tile's chat of Lex (its pencil, ⋯ «New chat»): «‹» back to the chat it left.
    function lexNewIn(slot) { navOf(slot).close(true); chosen.set(slot, { kind: 'lex', chatKey: NEW, title: 'New chat' }); d.today.refresh(); focusField(slot); }
    function pickTab(block, i) {
      tabs.set(block.id, i);
      d.today.refresh();
    }
    // The chat a list tile shows as its own (lex-today.js pickedFor): the key of the chat pressed in it.
    function pickOf(id) {
      const ref = chosen.get(slotOf(id));
      return ref && !isNewRef(ref) ? String(ref.chatKey || '') || null : null;
    }

    // The chat the block of that id shows now — its tab, the chat pressed in it, the chat of the column of a list block (leaf):
    // the row of the list beside the board that stands picked (wc-app.js boardRow). A new chat not sent yet — none.
    function refIn(id) {
      if (!id) return null;
      const slot = slotOf(id);
      const pressed = chosen.get(slot);
      if (pressed) return isNewRef(pressed) ? null : pressed;
      const b = d.today.block(id);
      if (b && LB.isChat(b)) return b.chats[pickedOf(b)] || null;
      const n = nodes.get(slot);
      return n && n.leaf && n.el.isConnected && n.ref && !isNewRef(n.ref) ? n.ref : null;
    }

    // A tile chat opened from outside the board (the panel «Chats», a place brought back at the start, a forward):
    // in that tile.
    // No tile to stand in (a forward to a person who waits): the board takes it as a thing from
    // outside (wc-app.js showThing: the tile that holds it lit, else a tile of its own); only a board that cannot — the
    // window's own way, the whole place (02.12.2026: before it this went to the whole place at once).
    function openRef(ref, blockId) {
      if (blockId && d.boardMode() && ref && d.placeOf(ref) && openIn(blockId, ref)) return true;
      if (ref && d.onBoard && d.onBoard(ref, () => openFull(ref))) return true;
      return openFull(ref);
    }
    function openFull(ref) {
      if (ref && ref.kind === 'lex' && d.openLex) { d.openLex(ref.chatKey); return true; }
      const row = ref ? lineOf(ref) : null;
      const btn = row && (row.querySelector('.lex-section-row-main') || row);
      if (!btn) return false;
      opening = true;
      try { btn.click(); } finally { opening = false; }
      return true;
    }

    // A new chat of Lex from the pencil of «Chats» (the tile pressed, else the first «Chats» of the space): it stands in
    // that tile, at any size, with the cursor in its field; nothing is made until its
    // first message is sent (the frame names its key then: said 'chat'). false — no such tile on the board.
    function openNew() {
      if (!d.boardMode()) return false;
      const recent = tapped && Date.now() - tapped.at < 2000 ? tapped.blockId : null;
      const tiles = d.today.tiles ? d.today.tiles() : [];
      const isLex = (t) => t && (t.id === 'lexchats' || (LB.kindOf(t.id) === 'folder' && t.ref && String(t.ref.folder || '').replace(/^folder:/, '') === 'lex'));
      const blockId = recent && isLex(tiles.find((t) => t.id === recent)) ? recent : ((tiles.find(isLex) || {}).id || null);
      if (!blockId) return false;
      press = null;
      if (!openIn(blockId, { kind: 'lex', chatKey: NEW, title: 'New chat' })) return false;
      focusField(slotOf(blockId));
      return true;
    }
    // The cursor into the field of a live tile once its chat is up.
    // still() — the cursor is wanted there yet; a press or a key elsewhere meanwhile takes it.
    function focusField(slot, still) {
      let n = 0;
      let off = false;
      const acted = () => { off = true; };
      if (still) for (const t of ['pointerdown', 'keydown']) document.addEventListener(t, acted, { capture: true, once: true });
      const end = () => { if (still) for (const t of ['pointerdown', 'keydown']) document.removeEventListener(t, acted, true); };
      // The tile taken off meanwhile (Delete on the active tile before its chat stood there): no cursor into a field any
      // more — it would take the keys of the board, ⌘Z among them (05.12.2026, the walk of the board on a slow machine).
      const bid = String(slot).split('|').slice(1).join('|');
      const there = () => !d.today.block || !!d.today.block(bid);
      const had = there();
      const tryIt = () => {
        if (off || (still && !still()) || (had && !there())) { end(); return; }
        const f = L && L.frameOf(slot);
        // A chat asked of a frame that is up: its field takes the cursor once that chat stands there, on the screen.
        const app = f && f.ready && f.shown && f.standsRef ? L.appOf(f) : null;
        if (app && app.embedFocus && f.el.style.visibility !== 'hidden') { try { f.el.focus(); } catch (_) { /* gone */ } app.embedFocus(); end(); return; }
        if (n++ < 40) setTimeout(tryIt, 100); else end();
      };
      tryIt();
    }
    // Kept for the window's own place: a new chat there got its key (nothing of the board follows it any more).
    function adopt() {}

    // The chat opens in a frame whose app is up already (wc-board-live.js, the frame ready ahead): it stands itself in ~0.1 s,
    // and until then its place is empty as in the column of a list — no copy is drawn beside it, no messages read for one.
    const opensHere = (f) => !!(f && f.warm && !f.ready);
    // ── The still copy of a live chat until its frame stands (12.12.2026, Gennady: «полсекунды старый интерфейс» — the
    // messages of a person across the whole tile, then in the column; «ничего не должно показывать заглушку другого вида,
    // чем то, что её сменит») ──
    // The frame of a chat loads its page (three at a time, wc-board-live.js); a chat whose tile slept comes back the same
    // way. Until it stands, the tile shows the chat as the frame will draw it, not a picture of its own: the same parts in
    // the same places (web.dev «Optimize CLS»: a placeholder mirrors the final layout; React's Suspense: a fallback mirrors
    // what it stands for). The messages are the chat's own cells (LexMessage.cells — lex-profi.js messageNode of a chat
    // object made for the copy, the day lines and «N new messages» of LexMessage.mark, the runs of its series), in the
    // column of a chat in a tile (.wc-thread > .wc-turns, the rules wc-app.css gives html[data-lex-embed] and
    // .lex-live-copy alike), under the head's room the frame is told (LexBoardLive roomOf), at the end of the chat or on its
    // line «N new messages» as the frame opens it; the field is the chat's field (.wc-composer-wrap > .wc-composer, its «+»
    // and microphone) at its place. A chat of Lex shows its field only: its feed has no copy here. f — the frame of the slot.
    function copyIn(host, ref, slot, f) {
      let wait = host.querySelector(':scope > .lex-live-wait');
      if (f && f.ready) { if (wait) waitGone(wait, slot); return; }
      if (!f) return;
      const lex = ref.kind === 'lex' || isNewRef(ref);
      const k = LB.refKey(ref);
      if (!lex) previewOf(ref);
      const p = lex ? null : previews.get(k);
      const item = p && p.item && p.item.chat ? p.item : null;
      const turns = item ? copyTurns(item) : [];
      const last = turns.length ? turns[turns.length - 1] : null;
      const sig = `${k}#${turns.length}#${last ? `${last.uid || ''}:${String(last.text || '').length}` : ''}#${item && item.chat.since ? item.chat.since : ''}#${item && p.steps ? turns.reduce((n, t) => n + ((t.uid && p.steps[t.uid]) || []).length, 0) : 0}#${answerUnread(item) ? 1 : 0}`;
      if (wait && wait.dataset.sig === sig) return;
      const box = copyOf(ref, item, turns, slot, p && p.steps);
      // A reading that draws the same (the server's answer saying what the device's copy said): the copy on the screen stays
      // the very node — nothing is drawn anew.
      const lane0 = wait && wait.querySelector('.wc-turns');
      const lane1 = box.querySelector('.wc-turns');
      // (the numbers a drawing gives its parts — ids, aria-controls — are not what is drawn)
      const drawnOf = (n) => n.innerHTML.replace(/\s(?:id|aria-[a-z]+|for)="[^"]*\d[^"]*"/g, '');
      if (lane0 && lane1 && drawnOf(lane0) === drawnOf(lane1) && wait.dataset.drawn === (lex || item ? '1' : '')) { wait.dataset.sig = sig; return; }
      box.dataset.sig = sig;
      // drawn with what the chat will show (its messages, or a chat of Lex: its field) — the first frame of the launch
      // waits for it (wc-app.js firstFrameStands)
      box.dataset.drawn = lex || item ? '1' : '';
      // What was typed into the copy's field stays in the copy that takes its place, the cursor where it was.
      const was = wait && wait.querySelector('.wc-input-copy');
      const now = box.querySelector('.wc-input-copy');
      const typing = !!was && document.activeElement === was;
      if (was && now && was.value) now.value = was.value;
      if (wait) wait.replaceWith(box); else host.appendChild(box);
      if (host.isConnected && box.__place) box.__place();
      if (typing && now) { now.focus({ preventScroll: true }); try { now.setSelectionRange(was.selectionStart, was.selectionEnd); } catch (_) { /* none */ } }
    }
    // The turns of an item (folder_item / profi_item) as the frame takes them (WcHistory.turnOf), its own chat's only.
    function copyTurns(item) {
      const rows = item.chat && item.chat.conversation && Array.isArray(item.chat.conversation.turns) ? item.chat.conversation.turns : [];
      const key = item.chatKey;
      const H = global.WcHistory;
      if (!H || !H.turnOf) return [];
      return rows.filter((r) => r && (!key || !r.chat_key || r.chat_key === key)).map((r) => H.turnOf(r));
    }
    // The copy itself: .lex-live-wait.lex-live-copy > .wc-main > (.wc-thread > .wc-turns, .wc-thread-tail) + .wc-composer-wrap.
    function copyOf(ref, item, turns, slot, steps) {
      const lex = ref.kind === 'lex' || isNewRef(ref);
      const box = make('div', 'lex-live-wait lex-live-copy');
      // what the frame's root holds of its own (wc-app.js watchBarHeights: no bar over a chat in a tile, a field of one line)
      box.style.setProperty('--wc-topbar-h', '0px');
      box.style.setProperty('--wc-composer-h', `${56 + global.WcModelRow.height()}px`);
      const main = make('div', `wc-main${lex ? '' : ' is-profi-chat'}`);
      const thread = make('div', 'wc-thread');
      thread.setAttribute('aria-hidden', 'true');
      thread.inert = true;
      const lane = make('div', `wc-turns${lex ? '' : ' lex-bubbles'}`);
      thread.append(lane, make('div', 'wc-thread-tail'), make('div', 'lex-live-rest'));
      if (item && turns.length) drawCopy(lane, ref, item, turns, steps);
      // The copy holds the last messages only: when the chat has earlier ones, it is longer than its tile and stands at its
      // end — a copy too short to fill the tile (a clean view hides most of it) stands at the foot too, not from the top.
      const conv = item && item.chat && item.chat.conversation;
      thread.classList.toggle('has-more', !!(conv && conv.more));
      // «Ждёт тебя» has no field (an answer is typed in its card): its copy has none either, the frame lays the screen over it.
      const waits = ref.chatKey === WAITING_KEY;
      const wrap = make('div', 'wc-composer-wrap');
      if (!waits) wrap.append(fieldCopy(lex, ref.chatKey || null), global.WcModelRow.copy(ref.chatKey || null));
      main.append(thread, wrap);
      box.appendChild(main);
      // A press on the copy puts the cursor into its field at once: what is typed from the press on stands there and goes
      // into the chat's own field, in its order and the cursor at its end, when the frame stands (handOver; 12.12.2026 —
      // before it the keys typed while the copy lay there were lost).
      box.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const input = box.querySelector('.wc-input-copy');
        if (!input) return;
        e.preventDefault();
        input.focus({ preventScroll: true });
        // the cursor after the draft, as the chat's own field puts it
        try { input.setSelectionRange(input.value.length, input.value.length); } catch (_) { /* none */ }
      });
      // The chat of the frame takes the cursor itself as it stands (a chat pressed): the words go over at that very moment,
      // before any key could land in its field after them.
      const input = box.querySelector('.wc-input-copy');
      if (input) input.addEventListener('blur', (e) => {
        const into = () => { const f = L && L.frameOf ? L.frameOf(slot) : null; return f && f.el && (e.relatedTarget === f.el || document.activeElement === f.el) ? f : null; };
        // (the chat's own page takes it from inside its frame: the page sees no target, the frame is the active one a
        // moment later)
        // What the chat's field holds at this moment (its draft): a key that lands in it before the words go over comes
        // after them.
        let v0 = null;
        try { const f0 = L.frameOf(slot); const i0 = f0 && f0.el.contentDocument && f0.el.contentDocument.getElementById('wc-input'); v0 = i0 ? i0.value : null; } catch (_) { v0 = null; }
        const f = into();
        if (f) handOver(box, f, true, v0); else setTimeout(() => { const g = into(); if (g) handOver(box, g, true, v0); }, 0);
      });
      placeCopy(box, thread, lane, slot);
      return box;
    }
    const answerUnread = (item) => { const S = global.LexSection; return !!(item && item.chatKey && S && S.lexLast && S.lexLast(item.chatKey)); };
    // The cells of the chat: a chat object of lex-profi.js made for the copy draws each message as its frame does.
    const LAST_MS = 60;   // a long chat: the frame draws its end too (wc-thread.js startOf); the copy needs the screen's worth
    function drawCopy(lane, ref, item, turns, steps) {
      const M = global.LexMessage;
      const P = global.LexProfi;
      if (!M || !M.cells || !P || !P.createChat) return;
      let chat = null;
      try {
        chat = P.createChat({ folder: !ref.order, order: ref.order ? Number(ref.order) : undefined, still: (fn) => fn(), rpc: () => Promise.resolve(null) });
        chat.folder = !ref.order;
        chat.data = item;
      } catch (_) { return; }
      const ctx = { chat, opts: {} };
      for (const t of turns.slice(-LAST_MS)) {
        let node = null;
        try { node = M.cells.draw(t, ctx); } catch (_) { node = null; }
        // an answer of Lex with a text for the person: its window («Hold to send…»), as the chat draws it (wc-thread.js turnNode)
        const words = node && t.role === 'assistant' && String(t.text || '').trim() ? node.querySelector(':scope > .wc-bubble') : null;
        if (words && chat.paintAnswer) { try { chat.paintAnswer(node, words, t.text, { into: (n, text, o) => M.body(n, text, o) }, false); } catch (_) { /* its words */ } }
        if (node) lane.appendChild(node);
      }
      // a chat of the model: the steps over its answers, as the chat draws them (wc-thread.js modelChat, paintSteps)
      try {
        const as = steps && typeof chat.profile === 'function' ? chat.profile() : null;
        if (as && as.send === 'model' && !as.talk && global.WcThread && global.WcThread.dressStill) global.WcThread.dressStill(lane, steps);
      } catch (_) { /* the words alone */ }
      // the day lines and «N new messages» over the first message that came after the last visit (wc-thread.js remark)
      const since = item.chat && item.chat.since;
      if (M.mark) { try { M.mark(lane, since || null); } catch (_) { /* none */ } }
      // «New messages» over the last answer of Lex when it was not read yet (wc-thread.js answerCheck, wc-app.js answerChat)
      try {
        const last = answerUnread(item) ? [...lane.querySelectorAll(':scope > .wc-turn-assistant:not(.wc-turn-voice, .wc-turn-news)')].pop() : null;
        if (last && M.newLine && !lane.querySelector(':scope > .lex-msg-new')) { const l = M.newLine(); l.classList.add('is-answer'); lane.insertBefore(l, last); }
      } catch (_) { /* none */ }
      try { if (chat.paintHidden) chat.paintHidden(lane); } catch (_) { /* none */ }
      try { if (chat.series) chat.series(lane); } catch (_) { /* none */ }
    }
    // The field of a chat as its frame has it at rest: «+» at the left, the microphone at the right, and the place of the
    // voice button kept (a chat of a person has none: its place folded; wc-composer.js syncButton). No words in it.
    const PLUS_D = 'M12 5v14M5 12h14';
    const MIC = ['M5 11a7 7 0 0 0 14 0M12 18v4'];
    // The draft of the chat stands in it as the frame's field will hold it (LexDrafts, its words; 12.12.2026 — before it the
    // field of the copy stood empty and the words came with the frame), with the send button in place of the voice's.
    function fieldCopy(lex, key) {
      const D = global.LexDrafts;
      let draft = '';
      try { const d = key && D && D.get ? D.get(key) : null; draft = d && typeof d.text === 'string' ? d.text : ''; } catch (_) { draft = ''; }
      const sending = !!draft.trim();
      const form = make('div', 'wc-composer');
      const input = make('textarea', 'wc-input-copy');
      input.rows = 1;
      input.setAttribute('aria-label', 'Message');
      input.setAttribute('enterkeyhint', 'send');
      if (draft) { input.value = draft; input.dataset.draft = '1'; input.__draft = draft; }
      const acts = make('div', 'wc-composer-actions');
      const left = make('div', 'wc-composer-left');
      const plus = make('span', 'wc-icon-btn wc-composer-btn');
      plus.appendChild(icon(PLUS_D));
      left.appendChild(plus);
      const right = make('div', 'wc-composer-right');
      const mic = make('span', 'wc-icon-btn wc-composer-btn');
      const ms = icon(MIC[0]);
      const rect = document.createElementNS(SVG, 'rect');
      for (const [a, v] of [['x', 9], ['y', 2], ['width', 6], ['height', 12], ['rx', 3]]) rect.setAttribute(a, v);
      ms.insertBefore(rect, ms.firstChild);
      mic.appendChild(ms);
      // the slot as wc-composer.js syncButton leaves it: words to send — the round send; none — the voice of a chat of Lex,
      // or nothing (folded) in a chat with no voice
      const slotEl = make('div', `wc-send-slot${lex || sending ? '' : ' is-folded'}`);
      if (lex) {
        const talk = make('span', 'wc-round wc-voice-btn');
        talk.dataset.off = sending ? '1' : '0';
        talk.appendChild(icon('M4 10v4M8 6v12M12 3v18M16 6v12M20 10v4'));
        slotEl.appendChild(talk);
      }
      if (lex || sending) {
        const send = make('span', 'wc-round wc-send');
        send.dataset.off = sending ? '0' : '1';
        send.appendChild(icon('M12 19V5M5 12l7-7 7 7'));
        slotEl.appendChild(send);
      }
      right.append(mic, slotEl);
      acts.append(left, right);
      form.append(input, acts);
      return form;
    }
    // The copy stands as the frame will: the head's room and the notch the frame is told (LexBoardLive roomOf), the feed at
    // its end — or, a chat with messages that came since the last visit, its line «N new messages» 44 under the top of the
    // feed (wc-thread.js drawTurns: WcLane.toNode(line, { under: 44 })). At its end it stands so by its rules alone (the
    // column at the foot of the feed, .lex-live-copy .wc-thread.is-at-end — no scroll to set, right in its first frame);
    // on its line, and the room of the head, are set where the copy gets its size (a ResizeObserver, after the layout and
    // before the paint), in the frame of the board's drawing (requestAnimationFrame) and at once when its tile stands.
    const NEW_UNDER = 44;
    const rooms = new Map();   // slot → the room its frame was told last: a copy made again stands with it in its first frame
    function placeCopy(box, thread, lane, slot) {
      const line = lane.querySelector(':scope > .lex-msg-new:not(.is-answer)');
      thread.classList.toggle('is-at-end', !line);
      // On its line the feed is seen only placed: until then its field alone (never the top of the chat, then a jump).
      if (line) thread.style.visibility = 'hidden';
      const set = (name, v) => { if (v) { if (box.style.getPropertyValue(name) !== `${v}px`) box.style.setProperty(name, `${v}px`); } else if (box.style.getPropertyValue(name)) box.style.removeProperty(name); };
      const room = (r) => {
        set('--lex-head-over', r.over);
        set('--lex-notch-x', r.notch);
      };
      room(rooms.get(slot) || { over: 56, notch: 0 });
      const place = () => {
        if (!box.isConnected) return;
        const r = L && L.roomOf ? L.roomOf(box.parentElement) : null;
        if (r) { rooms.set(slot, r); room(r); }
        if (line && thread.clientHeight) {
          const pad = parseFloat(getComputedStyle(thread).paddingTop) || 0;
          const y = thread.scrollTop + line.getBoundingClientRect().top - thread.getBoundingClientRect().top - pad - NEW_UNDER;
          thread.scrollTop = Math.max(0, y);
          thread.style.visibility = '';
        }
      };
      box.__place = place;
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(place);
      if (typeof ResizeObserver !== 'function') return;
      const ro = new ResizeObserver(() => { if (!box.isConnected && box.__placed) { ro.disconnect(); return; } box.__placed = true; place(); });
      // the column too: a message that folds its long words (Show more) or takes its picture's height changes the column
      ro.observe(thread);
      ro.observe(lane);
    }
    // The still copy and its chat change places in ONE step (28.12.2026, Gennady: «наезжает текст»): the frame is seen
    // (LexBoardLive uncover) and the copy goes in the same task, so no frame of the screen holds both — both are transparent
    // and say the same words, together they are one text over another. Before it the frame faded in over the copy, and the
    // copy went after: 0.2 s of two texts on a free machine, seconds on a busy one (the fade runs in the compositor, the
    // page that had to take the copy was laying the chat).
    // The step waits for what makes the change unseen: the board placed the frame, the chat drew its messages (an order chat
    // draws after its reading) and its feed stands still — an answer gets its steps and its row a moment after its words —
    // for STILL_MS, at most SETTLE_MS (an answer being written never stands still). Words typed meanwhile wait for two looks
    // only (the room of the head comes to the frame a frame after it is ready): the chat's field shows them. At most 3 s for
    // a chat that does not say.
    const STILL_MS = 100;
    const SETTLE_MS = 500;
    function waitGone(w, slot) {
      if (w.__going) return;
      w.__going = true;
      const t0 = Date.now();
      const words = !!w.querySelector('.wc-turns > *');
      const typed0 = fieldOf(slot);
      if (L && L.cover) L.cover(slot);
      let look0 = '';
      let since = 0;      // the feed looks so since then
      let calm = 0;       // how many looks one after another found it so
      let drawnAt = 0;
      const look = () => {
        const f = L && L.frameOf ? L.frameOf(slot) : null;
        const now = Date.now();
        const s = f && f.el ? feedLook(f.el) : '';
        if (s && !drawnAt) drawnAt = now;
        if (s !== look0) { look0 = s; since = now; calm = 0; } else calm += 1;
        // (laid out anew at the size of its place, it is not seen yet: the copy taken then left the place empty for 0.1–0.2 s)
        const placed = !!(f && f.el && f.el.style.visibility === 'visible' && !f.lay);
        const input = w.querySelector('.wc-input-copy');
        const typing = (!!input && (document.activeElement === input || (input.dataset.draft === '1' ? input.value !== input.__draft : !!input.value))) || fieldOf(slot) !== typed0;
        const stands = !!s && ((calm >= 2 && (typing || now - since >= STILL_MS)) || now - drawnAt >= SETTLE_MS);
        // (seen already, whatever brought it there: the copy goes now)
        const seen = placed && f.el.classList.contains('is-ready');
        if (w.isConnected && now - t0 <= 3000 && !seen && !(placed && (stands || !words))) { requestAnimationFrame(look); return; }
        // (a block taken off the board keeps its copy in it and would come back with it: it goes all the same)
        handOver(w, f);
        w.remove();
        if (L && L.uncover) L.uncover(slot);
      };
      look();
    }
    // How the feed in a frame stands (its messages, its height, its place); '' — nothing of the chat drawn yet.
    function feedLook(el) {
      try {
        const doc = el.contentDocument;
        const main = doc && doc.querySelector('.wc-main');
        const n = doc ? doc.querySelectorAll('#wc-turns .wc-turn, #wc-turns .lex-msg').length : 0;
        if (!n && !(main && main.classList.contains('is-waiting'))) return '';
        const t = doc.querySelector('.wc-thread');
        return `${n}|${t ? `${t.scrollHeight}|${Math.round(t.scrollTop)}` : ''}`;
      } catch (_) { return 'x'; /* another origin: as it says */ }
    }
    const fieldOf = (slot) => { try { const f = L.frameOf(slot); const i = f && f.el.contentDocument.getElementById('wc-input'); return i ? i.value : ''; } catch (_) { return ''; } };
    // The words typed into the copy's field go into the chat's own field (its draft, LexDrafts — the field shows it), after
    // what the field holds, and the cursor goes there at their end; the cursor alone when it stood in the copy's field.
    function handOver(w, f, leaving, held) {
      const input = w && w.querySelector('.wc-input-copy');
      if (!input) return;
      // (a copy that stood with the chat's draft: only what was typed after it goes over — the draft is the field's own)
      const base = input.dataset.draft === '1' && input.__draft != null ? input.__draft : '';
      const typed = base && input.value.startsWith(base) ? input.value.slice(base.length) : input.value;
      const there = leaving || document.activeElement === input;
      if (!typed && !there) return;
      input.value = '';
      const app = f && f.ready && L.appOf ? L.appOf(f) : null;
      if (!app) return;
      try { f.el.focus(); } catch (_) { /* gone */ }
      // (held — what the field held when the cursor left the copy: keys typed into it since go after the words)
      const merged = (now) => (held != null && now.startsWith(held) ? `${held}${typed}${now.slice(held.length)}` : `${now}${typed}`);
      if (typed && typeof app.embedDraft === 'function') app.embedDraft((dr) => Object.assign({}, dr, { text: merged((dr && dr.text) || '') }));
      else if (typeof app.embedFocus === 'function') app.embedFocus();
    }
    // What a live chat says (wc-board-live.js): its chat changed (a new chat got its key), Escape, a forward, a carry.
    function said(slot, word, data) {
      // The tile of a slot (a chat inside a screen of the tile has a slot of its own: «<tile>~…»).
      const [sp, blockId] = [slot.slice(0, slot.indexOf('|')), slot.slice(slot.indexOf('|') + 1).split('~')[0]];
      if (word === 'ready') {
        const n = nodes.get(slot);
        const w = n && n.host.querySelector(':scope > .lex-live-wait');
        // The frame and the copy change places in one step once the chat stands (waitGone): no empty tile between them, no
        // two texts one over another.
        if (w) waitGone(w, slot);
        // The head names whom the chat is with as its frame knows it (the face, the line under the name, the agent).
        whoWait.delete(slot);
        if (n && n.el.isConnected) d.today.refresh();
      }
      // The frame knows whom its chat is with, or it changed (wc-app.js embedWhoTell): the head says it, once.
      if (word === 'who') { const n = nodes.get(slot); if (n && n.el.isConnected) d.today.refresh(); }
      // The clean view of the chat changed (its button in the head, a message sent to the person): the head says it anew.
      if (word === 'clean') { const n = nodes.get(slot); if (n && n.el.isConnected) d.today.refresh(); }
      // The first action in a chat nobody pressed yet: its unit picks it (the path of the tile), the frame stays as it is.
      // Another chat in use: the tile «Next meeting» follows it.
      if ((word === 'act' || word === 'focus') && slot !== inUse) {
        inUse = slot;
        if ((d.today.tiles ? d.today.tiles() : []).some((t) => t.id === 'meeting')) setTimeout(() => d.today.refresh(), 0);
      }
      // The corner's new chat got its key (its first message): the corner holds it from now on (the layout).
      // (in the place of its slot, not the one on the screen: he may have gone to another right after the send)
      if (word === 'chat' && data.key) {
        const b0 = d.today.block(blockId, sp);
        if (b0 && b0.id === LB.CORNER && slot === `${sp}|${blockId}`) {
          const key = String(data.key);
          if (cornerLeft.get(slot) === key || (b0.chat && b0.chat.chatKey === key)) return;
          cornerLeft.delete(slot);
          if (d.today.setCornerChat) d.today.setCornerChat(blockId, { kind: 'lex', chatKey: key, title: 'New chat' }, '', sp);
          d.today.refresh();
          return;
        }
      }
      if (word === 'chat' && data.key) {
        const ref = chosen.get(slot);
        const n = nodes.get(slot);
        const key = String(data.key);
        // (a chat of Lex has its key before its name: «New chat» until its row in the list says what it is called — lexName)
        const named = (r) => (r.agent ? { kind: 'folder_message', chatKey: key, agent: r.agent, title: r.name || 'Agent' }
          : { kind: 'lex', chatKey: key, title: 'New chat' });
        const b = d.today.block(blockId, sp);
        // A frame that still says the chat it left is not the new one's name.
        const old = b && LB.isChat(b) ? b.chats[pickedOf(b)] : null;
        if (n && n.leaf && n.named && (isNewRef(n.ref) || (n.ref && n.ref.order && !n.ref.chatKey))) n.named(isNewRef(n.ref) ? named(n.ref) : { chatKey: key });
        else if (n && n.leaf && isNewRef(n.ref) && d.unitNamed) d.unitNamed(blockId, named(n.ref));
        if (ref && isNewRef(ref) && (!old || LB.refKey(old) !== key)) {
          // A chat tile: the new chat takes the tile (⌘Z gives the one before back); a list — its own chat.
          if (old) { chosen.delete(slot); d.today.rekeyChat(blockId, LB.refKey(old), named(ref), 'New chat', sp); } else chosen.set(slot, named(ref));
          d.today.refresh();
        } else if (!ref && old && isNewRef(old) && L.frameOf(slot) && L.frameOf(slot).standsRef === LB.refKey(old)) {
          // The chat of the block itself is a new one (the main block of Main, wc-app.js mainOf): the block takes the key its
          // first word gave it (29.12.2026: it did not — its head said «New chat» for good, and the talk was gone from Main at
          // the next start). Only from the frame that stood on that new chat, not one still on its way from another.
          d.today.rekeyChat(blockId, LB.refKey(old), named(old), 'New chat', sp);
          d.today.refresh();
        }
      }
      // Escape nothing in the chat took: its tile on the whole board goes back first, with what is open in it — put there
      // by ⋯ → «Full screen» or a double click on the empty place of its head (the keys are in the chat then: its field
      // holds the cursor); the corner of Lex raised over it folds before (the keys in the corner or in the tile). Else, in a
      // chat opened from the search in the place of the list: the results again.
      if (word === 'escape' && sp === space() && (d.today.lexUp || (d.today.focused && d.today.focused === blockId))) { d.today.unfocus({ key: true }); return; }
      // Lex answered in the corner while it stood folded into its button L: the dot on it.
      if (word === 'answered' && slot === slotOf(blockId) && d.today.lexAnswered) {
        const b0 = d.today.block(blockId);
        if (b0 && b0.id === LB.CORNER) d.today.lexAnswered(sp);
      }
      if (word === 'escape' && sp === space() && d.unitBack && d.unitBack(blockId)) return;
      if (word === 'forward' && data.payload) {
        const f = L.frameOf(slot);
        forwardMenu(data.payload, shifted(f, data.rect));
      }
      if (word === 'carry') carryFrom(slot, data);
    }
    // A rect of a frame's own coordinates in the page's.
    function shifted(f, r) {
      const o = f && f.el ? f.el.getBoundingClientRect() : { left: 0, top: 0 };
      const x = (r && r.left) || 0;
      const y = (r && r.top) || 0;
      const w = (r && r.width) || 0;
      const h = (r && r.height) || 0;
      return { left: o.left + x, top: o.top + y, right: o.left + x + w, bottom: o.top + y + h, width: w, height: h, x: o.left + x, y: o.top + y };
    }

    // ── pulled out (wave 4, lex-board.js pullOut) ──
    // pulled(sp, id, on) — a tile just pulled out of a row or a head: a chat tile is live as soon as it has landed (a new slot,
    // the chat live as on the board everywhere); the pull let go nowhere (off) — its slot is let go.
    // loud — pressed or asked for from outside, not pulled: live at once, the cursor comes into its field.
    function pulled(sp, id, on, loud) {
      const slot = `${sp || space()}|${id}`;
      if (on) {
        fresh.add(slot);
        // (a chat kept alive from before stands at once and takes no cursor by itself: it is asked to, once it is there; a
        // press or a key elsewhere meanwhile keeps the cursor where it is)
        if (loud) setTimeout(() => { if (d.today.block(id)) focusField(slot, () => true); }, 0);
        else { hush.add(slot); land(slot); }
        return;
      }
      landing.delete(slot);
      fresh.delete(slot);
      hush.delete(slot);
      nodes.delete(slot);
      const t = entTiles.get(slot);
      if (t) { entTiles.delete(slot); t.close(); }
      if (L) L.drop(slot);
    }
    // A tile pulled out by the hand stands as the still copy of its chat while the blocks make room for it (lex-blocks.js, the
    // glide): the chat drawn meanwhile took the frames of that glide. Then it is live in the frame ready ahead
    // (wc-board-live.js ahead), about 0.4 s after the release, whatever the hand does. No frame ready — one has to be loaded, and
    // it waits until one is, or until the landing light is over (LANDED_MS) and the hand has rested for QUIET_MS — no pointer, key
    // or wheel — and then until the browser is idle (WebKit has no requestIdleCallback: a moment after). A click into it makes it
    // live at once. Till 30.12.2026 every tile pulled out waited for the hand (04.12.2026: a frame booting under it took the frames of the
    // Mac's WebKit): 1.3–4.9 s to a chat that scrolls, five times on his Mac on 29.12.2026 — a hand that has let go goes on moving.
    // Asked for from outside (loud) — live at once.
    const LANDED_MS = 700;
    const QUIET_MS = 1500;
    const GLIDE_LOOK_MS = 30;
    let handAt = 0;
    for (const t of ['pointermove', 'pointerdown', 'keydown', 'wheel']) {
      try { global.addEventListener(t, () => { handAt = Date.now(); }, { capture: true, passive: true }); } catch (_) { /* no window */ }
    }
    // A click into a tile still landing: it is live now, its field takes the cursor (a press, not a pull).
    try {
      global.addEventListener('click', (e) => {
        const w = e.target && e.target.closest ? e.target.closest('#wc-blocks .lex-block[data-id]') : null;
        const slot = w ? slotOf(w.dataset.id) : '';
        if (slot && landing.delete(slot)) { hush.delete(slot); d.today.refresh(); }
      }, { capture: true, passive: true });
    } catch (_) { /* no window */ }
    function land(slot) {
      landing.add(slot);
      const at = Date.now();
      const idle = (fn) => (typeof global.requestIdleCallback === 'function' ? global.requestIdleCallback(fn, { timeout: 800 }) : setTimeout(fn, 120));
      const live = () => { if (landing.delete(slot)) d.today.refresh(); };
      const go = () => {
        if (!landing.has(slot)) return;
        if (document.querySelector('.lex-blocks.is-gliding')) { setTimeout(go, GLIDE_LOOK_MS); return; }
        if (L && L.ahead()) { live(); return; }
        const wait = Math.max(at + LANDED_MS, handAt + QUIET_MS) - Date.now();
        if (wait > 0) { setTimeout(go, Math.min(wait, 200)); return; }
        idle(live);
      };
      // (the blocks begin to move with the next drawing of the board)
      requestAnimationFrame(() => setTimeout(go, GLIDE_LOOK_MS));
    }
    // entTile(id, dims, tile) — the screen of whom a chat is with as a tile of its own (kind «entity»: the card of a person
    // or a group, the passport of an agent); ✕ takes it off the board. The same node for the slot each time.
    function entTile(id, dims, tile) {
      const slot = slotOf(id);
      const r = (tile && tile.ref) || {};
      let t = entTiles.get(slot);
      if (!t) {
        const who = { screen: r.screen, chatKey: r.chatKey || '', name: r.name || 'Card', photo: null, sub: r.sub || '',
          agent: r.agent ? { key: String(r.agent), name: r.name || String(r.agent) } : null, folder: r.folder === '1' };
        if (!who.screen || (who.screen === 'agent' ? !who.agent || !d.agentCard : !d.person || !global.LexPerson || !global.LexPerson.mount)) return null;
        const e = entity(d, Object.assign(who, { at: r.at }), {
          key: `${r.screen}:${r.agent || r.chatKey}`, id, slot: `${slot}~ent`, close: () => d.today.removeBlock(id),
          up: () => !!(e.up && e.up()), back: d.today.spaceName, moved: () => {},
          note: () => { const x = entTiles.get(slot); if (x && x.kept && d.kept) d.kept.write(slot, 'ent', x.e.position()); },
        });
        e.el.classList.add('is-tile');
        const box = make('section', 'lex-today lex-board-chat lex-board-unit lex-board-ent-tile');
        box.appendChild(e.el);
        t = { box, e, close: () => { e.close(); box.remove(); } };
        entTiles.set(slot, t);
      }
      if (!t.kept) {
        const p = d.kept ? d.kept.take(slot, 'ent') : null;
        if (p === undefined && t.e.restore) return t.box;
        t.kept = true;
        if (p && t.e.restore) t.e.restore(p);
      }
      if (t.e.whole) t.e.whole(!!dims.full);
      // A screen of a section (an agent's) on the whole board stands as a tile of its own: «‹» only to a level inside it,
      // none at its root, no ✕; in its cells ✕ takes it off. The card of a person: its ✕ hidden on the whole board (whole).
      t.e.place(t.e.up && dims.full ? null : false);
      return t.box;
    }

    // The tiles off the board let go of what stood in them.
    function sync() {
      for (const slot of [...nodes.keys()]) if (!nodes.get(slot).el.isConnected && !(L && L.frameOf(slot))) nodes.delete(slot);
      for (const [id, st] of [...letters]) if (!d.today.block(id)) { if (st.seen) st.seen.disconnect(); letters.delete(id); }
      // The screen of a tile that went (its card, the section of an agent): nothing of it is left.
      for (const [slot, nav] of [...navs]) {
        if (!slot.startsWith(`${space()}|`) || d.today.block(slot.slice(slot.indexOf('|') + 1))) continue;
        nav.close(true);
        navs.delete(slot);
      }
      // A screen tile off the board (removed, a space switched away from and its tiles gone): its card stops.
      for (const [slot, t] of [...entTiles]) {
        const id = slot.slice(slot.indexOf('|') + 1);
        if (slot.startsWith(`${space()}|`) && !d.today.block(id)) { entTiles.delete(slot); t.close(); }
      }
      if (L) L.sync();
    }
    // The board is left (a space switched, Flow): a press waiting for the window's own place is forgotten. A tile on the
    // whole board stays so — Gennady put it there himself.
    function leave() {
      press = null;
    }
    // ── a chat block that is not live ────────────────────────────────────────────────────────────────────────────
    const lineOf = (ref) => (ref && ref.kind === 'lex' ? (d.lexLine ? d.lexLine(ref) : null) : d.line(ref));
    // ahead — read for a tile not drawn yet (warm): its coming redraws nothing; a drawing that asks it makes it a tile's.
    const turnsOfItem = (r) => (r && r.chat && r.chat.conversation && Array.isArray(r.chat.conversation.turns) ? r.chat.conversation.turns : null);
    // The server's answer of a few last messages over this device's copy of the whole chat: the copy's earlier messages
    // stay under the answer's (the frame draws its copy first, with them). null — the two do not touch: more messages came
    // since the copy than the answer holds.
    function mergedItem(kept, got) {
      const a = turnsOfItem(kept);
      const b = turnsOfItem(got);
      if (!a || !b || !b.length) return got;
      const first = b[0] && b[0].turn_uid;
      const i = first ? a.findIndex((t) => t && t.turn_uid === first) : -1;
      if (i < 0) return b.length >= a.length ? got : null;
      return Object.assign({}, got, { chat: Object.assign({}, got.chat, { conversation: Object.assign({}, got.chat.conversation, { turns: a.slice(0, i).concat(b) }) }) });
    }
    // The copy the window drew a chat from grows old while the chat goes on in its frame; the device's copy, which the frame
    // writes at every reading, does not. So a chat shown again reads it anew first (28.12.2026: after a long talk with Lex in
    // the chat of a person the last 12 messages touched nothing of the window's old copy, eleven of them were hidden by the
    // clean view, and the tile stood with one message until the chat came).
    const lastAt = (item) => { const t = turnsOfItem(item); const l = t && t[t.length - 1]; return l ? Date.parse(l.authored_at || l.created_at || '') || 0 : 0; };
    function keptAgain(ref, p, quiet) {
      if (!p.item || !d.keptItemOf) return Promise.resolve();
      return Promise.resolve(d.keptItemOf(ref)).then((got) => {
        const turns = turnsOfItem(got);
        if (!turns || !turns.length || lastAt(got) < lastAt(p.item)) return;
        const drawn = JSON.stringify(turnsOfItem(p.item)) === JSON.stringify(turns);
        p.item = got;
        p.turns = turns.slice(-12);
        if (!drawn && !p.ahead && !quiet) d.today.refresh();
      }).catch((err) => { fault('the copy of a chat was not read', err); });
    }
    // The frame of a chat fell asleep (wc-board-live.js sleep): the window takes the copy the frame left on the device, so
    // that the chat pressed again stands with its newest messages from the first drawing.
    function asleep(ref) {
      const p = ref ? previews.get(LB.refKey(ref)) : null;
      if (p) keptAgain(ref, p, true);
    }
    // The answer joined to the copy; when they do not touch, the chat as its opening reads it (d.wholeItemOf).
    function joined(ref, p, got) {
      const one = mergedItem(p.item, got);
      if (one || !d.wholeItemOf) return Promise.resolve(one || got);
      return Promise.resolve(d.wholeItemOf(ref)).then((all) => (turnsOfItem(all) ? all : got)).catch(() => got);
    }
    // The steps of the answers of a chat of the model, as this device keeps them (wc-history.js stepsKept): the copy stands
    // with them (drawCopy). A chat of people has none to read.
    function stepsFor(ref, p) {
      const H = global.WcHistory;
      if (peopleChat(ref) || ref.kind === 'lex' || !ref.chatKey || !H || !H.stepsKept) return Promise.resolve();
      return Promise.resolve(H.stepsKept(ref.chatKey)).then((m) => { if (m && typeof m === 'object') p.steps = m; }).catch((err) => { fault('the steps of the answers were not read', err); });
    }
    function previewOf(ref, ahead) {
      const k = LB.refKey(ref);
      let p = previews.get(k);
      if (!p) { p = { at: 0, turns: null, reading: null, ahead: !!ahead }; previews.set(k, p); }
      if (!ahead) p.ahead = false;
      // Nothing yet: this device's copy of the chat first (at once), the server's answer after it.
      // The whole item is kept too (p.item): the still copy of a live chat draws from it (copyIn).
      if (!p.turns && !p.keptAsked && (d.keptItemOf || d.keptTurnsOf)) {
        p.keptAsked = true;
        Promise.all([d.keptItemOf ? d.keptItemOf(ref) : d.keptTurnsOf(ref), stepsFor(ref, p)]).then(([got]) => {
          const turns = d.keptItemOf ? turnsOfItem(got) : got;
          if (p.turns || !Array.isArray(turns) || !turns.length) return;
          p.turns = turns.slice(-12);
          if (d.keptItemOf && !p.item) p.item = got;
          if (!p.ahead) d.today.refresh();
        }).catch((err) => { fault('the copy of a chat was not read', err); });
      }
      if (!p.reading && Date.now() - p.at > PREVIEW_MS && (d.itemOf || d.turnsOf)) {
        const again = keptAgain(ref, p);
        p.reading = Promise.resolve(d.itemOf ? d.itemOf(ref) : d.turnsOf(ref)).then((got) => Promise.all([stepsFor(ref, p), again])
          .then(() => (d.itemOf && got && got.chat ? joined(ref, p, got).then((item) => { p.item = item; }) : null)).then(() => got)).then((got) => {
          const turns = d.itemOf ? turnsOfItem(got) : got;
          const before = JSON.stringify(p.turns || null);
          p.turns = Array.isArray(turns) ? turns.slice(-12) : p.turns;
          p.at = Date.now();
          if (JSON.stringify(p.turns || null) !== before && !p.ahead) d.today.refresh();
        }).catch(() => { p.at = Date.now(); }).finally(() => { p.reading = null; });
      }
      return p.turns;
    }
    // A chat asked from outside (a click on a notification, 09.12.2026): this device's copy of its last messages read
    // ahead, so that its tile, when one is put, stands with them in its first frame. Only the copy: the server is read by
    // the tile that shows them (previewOf) — a chat that opens where it stands reads nothing more for it. → a promise of
    // them (null — none).
    // want — the notification is about a message (the uid of its turn, 14.12.2026): the chat is drawn only with it — a copy
    // that lacks it is not, the server's whole chat is read first (d.wantedItemOf: the copy again only when that fails or
    // takes long), and the copy the frame opens from holds it after that read.
    function warm(ref, want) {
      if (!ref || ref.kind === 'lex' || isNewRef(ref) || !d.keptTurnsOf) return Promise.resolve(null);
      const k = LB.refKey(ref);
      let p = previews.get(k);
      if (!p) { p = { at: 0, turns: null, reading: null, ahead: true }; previews.set(k, p); }
      if (want && d.wantedItemOf && !(turnsOfItem(p.item) || []).some((t) => t && t.turn_uid === want)) {
        if (p.wanted === want && p.kept) return p.kept;
        p.wanted = want;
        p.keptAsked = true;
        const go = Promise.all([d.wantedItemOf(ref, want), stepsFor(ref, p)]).then(([got]) => {
          const turns = turnsOfItem(got);
          if (Array.isArray(turns) && turns.length) {
            p.turns = turns.slice(-12);
            p.item = got;
            if (!p.ahead) d.today.refresh();
          }
          return p.turns;
        }).catch(() => p.turns);
        p.kept = go;
        // (no reading of the tile's own meanwhile: it would draw the copy, then the server's end of the chat over it)
        const r = go.then(() => { if (p.reading === r) p.reading = null; });
        p.reading = r;
        return go;
      }
      if (p.turns) return Promise.resolve(p.turns);
      if (!p.keptAsked) {
        p.keptAsked = true;
        // (the whole item too: the still copy of its tile draws from it, copyIn)
        p.kept = Promise.all([d.keptItemOf ? d.keptItemOf(ref) : d.keptTurnsOf(ref), stepsFor(ref, p)]).then(([got]) => {
          const turns = d.keptItemOf ? turnsOfItem(got) : got;
          if (!p.turns && Array.isArray(turns) && turns.length) {
            p.turns = turns.slice(-12);
            if (d.keptItemOf && !p.item) p.item = got;
            if (!p.ahead) d.today.refresh();
          }
          return p.turns;
        }).catch(() => null);
      }
      return p.kept || Promise.resolve(p.turns);
    }
    // The face of a chat on the board: of Lex — its mark, of an agent — the face of the agent, a square (В7.56), of a person —
    // the photo (the path of the stored file, chat-files/…: the line's own, else the list's) or the letter (В7.12).
    function faceOf(ref, lead) {
      const M = global.LexMessage;
      try {
        if (!M) return null;
        if (ref.kind === 'lex') return M.avatarBrand(36);
        if (ref.agent || ref.kind === 'agent' || ref.kind === 'agent-task') return LexSection.agentFace(ref.agent || '', { size: 40 });
        return M.avatar(ref.client || ref.title || '', { size: 36, photo: (lead && lead.dataset.photo) || photoOf(ref) });
      } catch (_) { return null; }
    }
    const photoOf = (ref) => (ref && d.photo ? d.photo(ref) : null);
    // The widget of a small chat tile from the chat's line (lex-section.js row): its face, its number, its title, its sub.
    function widgetOf(row, ref) {
      const w = make('div', 'lex-board-chat-w');
      const top = make('div', 'lex-board-chat-w-top');
      const lead = row && row.querySelector('.lex-section-row-face > .lex-avatar');
      const face = faceOf(ref, lead);
      if (face) top.appendChild(face);
      top.appendChild(make('span', 'lex-board-chat-w-gap'));
      const num = row && row.querySelector('.lex-section-count');
      if (num) { top.appendChild(num); w.dataset.unreadHost = ''; }
      w.appendChild(top);
      const title = row && row.querySelector('.lex-section-row-title');
      // The name 600 and the description after « · » in grey, as in the line of a chat (В7.34, LexSection.splitTitle).
      const full = (title && title.textContent) || oneLine(ref.title) || 'Chat';
      const split = global.LexSection && LexSection.splitTitle ? LexSection.splitTitle(full) : { name: full, sep: '' };
      const nameEl = make('div', 'lex-board-chat-w-name', split.name);
      if (split.sep) nameEl.appendChild(make('span', 'lex-board-chat-w-desc', ` · ${split.rest}`));
      w.appendChild(nameEl);
      // The last message: the line's own sub, else the last turn of the chat (read once for the preview, previewOf).
      // Gennady's own last message has no «You:» (08.12.2026, as in the lines of chats): the ticks of the line stand at its
      // right end — the line's own, or the step of the last turn (LexMessage.ticks); no step known — no tick.
      const sub = row && row.querySelector('.lex-section-row-sub');
      const lastLine = (words, tick) => {
        const l = make('div', 'lex-board-chat-w-lastline');
        words.className = 'lex-board-chat-w-last';
        l.appendChild(words);
        if (tick) l.appendChild(tick);
        return l;
      };
      if (sub && sub.textContent.trim()) {
        const tick = row.querySelector('.lex-section-row-marks > .lex-ticks');
        w.appendChild(lastLine(sub, tick ? tick.cloneNode(true) : null));
      } else if (ref.kind !== 'lex' && global.LexFlow && LexFlow.peekTurns) {
        const last = LexFlow.peekTurns(previewOf(ref)).filter((t) => t.text).pop();
        const M = global.LexMessage;
        const step = last && last.out && M && M.tickStatus ? M.tickStatus(last) : null;
        if (last) w.appendChild(lastLine(make('div', null, oneLine(last.text)), step && M.ticks ? M.ticks(step) : null));
      }
      const time = row && row.querySelector('.lex-section-row-time');
      if (time && time.textContent.trim()) w.appendChild(make('div', 'lex-board-chat-w-time', time.textContent));
      w.title = (title && title.textContent) || oneLine(ref.title) || 'Chat';
      return w;
    }
    // A chat block that is not live: the blocks of a window without a board (narrower than 1100) and the preview of «Add
    // block». On the board every chat tile is live (live(): wc-board-open.js live), so none of this stands there.
    function chatBlock(block, dims) {
      const chats = block.chats;
      const ref = called(chats[pickedOf(block)]);
      if (isLetter(ref) && d.boardMode()) return letterTile(block.id, ref);
      const card = make('section', 'lex-today lex-board-chat');
      card.setAttribute('aria-label', oneLine(ref.title) || 'Chat');
      card.appendChild(headOf(block, ref, {}));
      if (dims.size === 'icon') {
        // One cell: the face of the chat; a press opens it (the window's own way: there is no board here).
        const ic = make('section', 'lex-today lex-board-chat lex-board-icon');
        ic.setAttribute('aria-label', oneLine(ref.title) || 'Chat');
        const h = make('div', 'lex-today-head lex-board-icon-head');
        h.title = oneLine(ref.title) || 'Chat';
        const face = faceOf(ref, null);
        if (face) h.appendChild(face);
        ic.appendChild(h);
        ic.addEventListener('click', () => openRef(ref, block.id));
        return ic;
      }
      const body = make('div', 'lex-board-chat-peek');
      body.dataset.boardOpen = '1';
      body.__boardRef = ref;
      const row = lineOf(ref);
      // 2×2 of one chat: a widget — the face and the number of the unread, the name whole on two lines, the last message
      // on two. Made of the chat's own line, so its number stays the live slot of the page. A merged 2×2 is the widget of
      // its picked chat: «+N» beside the face steps to the next chat of the tile.
      if (dims.size === 'S') {
        card.classList.add('is-widget');
        card.removeChild(card.firstChild);   // the name is in the widget
        const w = widgetOf(row, ref);
        if (chats.length > 1) {
          const i = pickedOf(block);
          const next = make('button', 'wc-tab lex-board-tab lex-board-chat-w-next', `+${chats.length - 1}`);
          next.type = 'button';
          next.title = `Next chat: ${oneLine(chats[(i + 1) % chats.length].title) || 'Chat'}`;
          next.setAttribute('aria-label', next.title);
          next.addEventListener('click', (e) => { e.stopPropagation(); pickTab(block, (i + 1) % chats.length); });
          const top = w.querySelector('.lex-board-chat-w-top');
          if (top) top.insertBefore(next, top.children[1] || null);
        }
        body.appendChild(w);
      } else if (row) body.appendChild(row);
      // no row of All for it: its name is in the head already — no second line of the same name over its bubbles
      else if (!(global.LexFlow && LexFlow.peek)) body.appendChild(make('div', 'lex-today-empty', oneLine(ref.title) || 'Chat'));
      // 4×2: the chat as it will stand — its bubbles and the field (LexFlow.peek); the field opens it.
      if (dims.size !== 'S' && global.LexFlow && LexFlow.peek) {
        const turns = ref.kind !== 'lex' ? previewOf(ref) : null;
        body.appendChild(LexFlow.peek({
          turns: LexFlow.peekTurns(turns),
          hint: ref.kind === 'lex' ? 'Ask Lex…' : `Message ${shortOf(ref)}…`,
          noVoice: !!(ref.agent || ref.kind === 'agent' || ref.kind === 'agent-task'),
          onCompose: () => { if (openRef(ref, block.id)) focusField(slotOf(block.id)); },
        }));
      }
      // A press anywhere in it opens the chat (the window's own way: there is no board here).
      body.addEventListener('click', (e) => {
        if (e.target.closest('.lex-section-row-main, button, a')) return;
        openRef(ref, block.id);
      });
      card.appendChild(body);
      return card;
    }

    // ── forwarding ──────────────────────────────────────────────────────────────────────────────────────────────
    const isProfi = (ref) => !!(ref && (ref.order || ref.tab === 'profi'));
    const keyOf = (ref) => (ref && ref.chatKey) || '';
    function fits(ref, p) {
      if (!ref || !p || !keyOf(ref) || isNewRef(ref) || keyOf(ref) === p.from) return false;
      return isProfi(ref) ? !!p.text : !!(p.text || (p.files && p.files.length));
    }
    function targetOf(blockId) {
      const b = d.today.block(blockId);
      return b && LB.isChat(b) ? b.chats[pickedOf(b)] : null;
    }
    // The live chat of that key on the board, if any (its frame's field takes the forward at once).
    function liveAppOf(key) {
      let app = null;
      let held = true;
      if (L) L.each((f) => { if ((!app || (held && !f.held)) && f.ready && f.key === key) { const a = L.appOf(f); if (a && a.embedDraft && a.embedKey && a.embedKey() === key) { app = a; held = !!f.held; } } });
      return app;
    }
    // Into the draft of the other chat: its words after what it held, its files after the files it held. Nothing is sent.
    async function forwardTo(ref, p, blockId) {
      const D = global.LexDrafts;
      const key = keyOf(ref);
      if (!D || !key || !fits(ref, p)) return false;
      const recs = [];
      if (!isProfi(ref)) {
        for (const f of (p.files || [])) {
          const r = await Promise.resolve(d.copyFile(f.path, key, f.name)).catch(() => null);
          if (r) recs.push({ name: r.name || f.name || 'file', mime: r.mime || f.mime || '', bytes: r.bytes || f.bytes || 0,
            rec: { kind: 'file', path: r.path, mime: r.mime || f.mime || '', bytes: r.bytes || f.bytes || 0, name: r.name || f.name || 'file' } });
        }
      }
      if (!p.text && !recs.length) return false;
      const merge = (cur) => {
        const att = cur.attach && typeof cur.attach === 'object' ? cur.attach : {};
        return {
          text: [String(cur.text || '').trim(), p.text].filter(Boolean).join('\n\n'),
          reply: cur.reply || null,
          attach: recs.length || (att.files && att.files.length) || (att.images && att.images.length)
            ? { images: att.images || [], files: (att.files || []).concat(recs) } : null,
        };
      };
      const app = liveAppOf(key);
      if (app) {
        app.embedDraft(merge);
      } else {
        D.put(key, merge(D.get(key) || {}));
      }
      openRef(ref, blockId && d.boardMode() ? blockId : null);
      return true;
    }
    // A message carried out of a live chat (the frame says each move, wc-app.js): the board's carry over the page.
    let carrying = null;   // { slot, id }
    function carryFrom(slot, m) {
      const f = L && L.frameOf(slot);
      if (!f) return;
      const at = shifted(f, { left: m.x, top: m.y });
      if (m.phase === 'start') {
        const p = m.payload;
        if (!p || (!p.text && !(p.files && p.files.length))) return;
        const ghost = make('div', 'lex-board-carry', p.text ? oneLine(p.text).slice(0, 80) : ((p.files[0] && p.files[0].name) || 'File'));
        const id = 9000 + Math.floor(Math.random() * 1000);
        const e = { clientX: at.left, clientY: at.top, button: 0, pointerId: id };
        const ok = d.today.carry(e, {
          ghost,
          accepts: (bid) => fits(targetOf(bid), p),
          drop: (bid) => { forwardTo(targetOf(bid), p, bid).catch((er) => console.warn('[board] forward:', er && er.message)); },
        });
        carrying = ok ? { slot, id } : null;
        return;
      }
      if (!carrying || carrying.slot !== slot) return;
      const type = m.phase === 'move' ? 'pointermove' : (m.phase === 'cancel' ? 'pointercancel' : 'pointerup');
      let ev;
      try { ev = new PointerEvent(type, { clientX: at.left, clientY: at.top, pointerId: carrying.id, buttons: m.phase === 'move' ? 1 : 0, button: 0, bubbles: true }); }
      catch (_) { ev = new MouseEvent(type, { clientX: at.left, clientY: at.top, buttons: m.phase === 'move' ? 1 : 0, bubbles: true }); }
      global.dispatchEvent(ev);
      if (m.phase !== 'move') carrying = null;
    }
    // «Forward to…» of the menu of a message: the chats of the board first, then the people waiting.
    function forwardMenu(p, at) {
      if (!p) return;
      const seen = new Set();
      const items = [{ head: 'Forward to…' }];
      const add = (ref, blockId) => {
        const k = LB.refKey(ref);
        if (!ref || seen.has(k) || !fits(ref, p)) return;
        seen.add(k);
        items.push({ label: oneLine(called(ref).title) || 'Chat', onSelect: () => { forwardTo(ref, p, blockId).catch((err) => { fault('a message was not forwarded', err); }); } });
      };
      for (const b of d.today.chatBlocks()) for (const c of b.chats) add(c, b.id);
      const w = d.today.answer && d.today.answer.waiting;
      for (const r of (w && Array.isArray(w.rows) ? w.rows : [])) if (r && r.kind === 'person' && r.line) add(LB.chatRef(r.line), null);
      if (items.length === 1) items.push({ head: 'No chat to forward to' });
      d.menu(at, items);
    }

    return {
      noteClick, took, on, live, chatBlock, sync, leave, forwardMenu, forwardTo, itemsOf, openRef, openIn, openNew, openHere, menuItems, newAgentIn, newAgentRef, escape, get tapped() { return tapped && tapped.blockId; }, adopt,
      pickOf, refIn, said, namesCame, asleep, leaf, dropLeaf, parkLeaf, findIn, openChats, taskRef, focusField, pulled, entTile, guest, guestSlot,
      tileOf, showIn, openedIn, warm,
      // What the chat of that slot is asked for once it stands (wc-board-live.js tell).
      tell: (slot, place) => { if (L && L.tell) L.tell(slot, place); },
      openFound,
      // The words of the search lit in the chat of that slot changed; none — they are lit no more.
      light: (slot, words) => { if (L && L.light) L.light(slot, words); },
      // The next chat of this slot opens without taking the cursor (a chat docked into a unit, wc-board-unit.js dock).
      quiet: (slot) => { hush.add(slot); },
      get inside() { return null; },
    };
  }

  global.WcBoardChat = { NEW, AGENT_NEW, isNewRef, newAgentRef, create, entity, screenOf };
})(typeof window !== 'undefined' ? window : globalThis);
