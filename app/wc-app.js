// webchat/wc-app.js — the boot file and the only place that holds state.
//
// Every other module renders or asks; this one decides. The rule that keeps
// them honest: a UI module never calls WcBus directly for anything that
// changes state — it calls a hook here, and this file is the single place
// where "which conversation is open" is written down.
//
// ── Conversation identity ────────────────────────────────────────────────────
// A conversation's key is '__lex_standalone__<sessions.id>', minted on the
// FIRST message. That is the same formula the extension uses, and it is the
// entire reason a conversation started here shows up there. Two consequences
// that are easy to get wrong:
//   · a brand-new, unsent conversation has NO id — it is not a row anywhere
//     yet, and the sidebar must not invent one for it;
//   · reopening a past conversation PINS its old key. Minting a fresh billing
//     session for an existing thread splits it in two.
(function (global) {
  'use strict';

  const { toast } = WcUI;

  // The one place the sign-in module is named. lex-web-auth.js is shared with
  // lex-me.club — same localStorage key, so /app, /account and /checkout are
  // one login — and aliasing it here means a native shell that authenticates
  // differently replaces one line rather than every call site.
  const WcAuth = global.LexWebAuth;

  // ── A window of one chat (2026-11-23, lex-chat-window.js, STANDARD.md В7.79) ──────────────────────
  // ?window=chat&key=… — this page is a window of that chat alone: its head, the feed, the field, alive as
  // every chat of the page. No panel, no main page, no ☰, no arrow back (wc-app.css, html[data-lex-window]);
  // the chat opens by the path of a notification (openFromNotification) instead of the place the Mac app keeps,
  // and this window keeps no place of its own: the main window of the Mac app does.
  // Since 29.11.2026 the same window holds any block (docs/spec/20-chat.md, «Отдельное окно блока»): ?window=doc — a page of Docs,
  // chats — the list of the chats with the chat beside it, folder — a folder of chats, calendar — the Calendar. Every one
  // of them keeps nothing of its own place either: the main window does (soloWin — any of them, soloChat — a chat).
  const soloWin = global.LexChatWindow ? global.LexChatWindow.solo() : null;
  const soloChat = soloWin && soloWin.view === 'chat' ? soloWin : null;
  // The window of the list of the chats is the wide window's own Flow: the column of the list and the chat beside it.
  const soloList = !!soloWin && soloWin.view === 'chats';
  // The window of a space (29.11.2026, the designer's «Mac windows»: each window is one space with all its tiles): its
  // board, the thin bar with its name, no rail — the window stays on that space; the main window stays on its own.
  const soloSpace = soloWin && soloWin.view === 'space' ? soloWin.chatKey : null;
  if (soloWin) {
    document.documentElement.dataset.lexWindow = soloWin.view;
    // The solo view of the corner of the bar (В7.76): neither the three lines nor the arrow back.
    document.documentElement.dataset.lexSolo = '1';
  }
  // The window of one chat inside a tile of the board (wc-board-live.js, &embed=1): the page that holds it is its host —
  // the channel of signals, the pass, presence, the new version of the page are the host's; the head is the tile's.
  const embed = soloChat && global.LexBoardLive ? global.LexBoardLive.embedded() : null;
  // A window that holds a board: the main one and the window of a space (not a frame of a tile, not a window of one block).
  const boardWindow = !embed && (!soloWin || !!soloSpace);
  // A new chat of Lex in a tile (the pencil of «Chats»): no key until its first message (LexChatWindow needs one).
  const EMBED_NEW = '__lex_new_chat__';
  // A frame of the board started ahead with no chat in it (wc-board-live.js, the frame ready ahead): the first chat is asked
  // of it by a press (embedOpen, place.first).
  const EMBED_SPARE = '__lex_spare__';
  // Till its first chat it reads nothing that a chat alone needs: the settings, the default model, the catalog (the second
  // wave of the start, LexBusy.afterStart) — they are read, fresh, when that chat stands.
  let spareWaits = !!embed && soloChat.chatKey === EMBED_SPARE;
  if (spareWaits && global.LexBusy && global.LexBusy.holdStart) global.LexBusy.holdStart();
  function spareTaken() {
    if (!spareWaits) return;
    spareWaits = false;
    if (global.LexBusy && global.LexBusy.started) global.LexBusy.started();
  }
  // …and a new chat with an agent in a tile: its draft's key (agentDraftKey), the agent's after it.
  const EMBED_AGENT_NEW = '__lex_agent_new__';
  const isAgentNew = (key) => String(key || '').startsWith(EMBED_AGENT_NEW);
  let embedOn = false;          // the tile of this frame is on the screen (the host says so)
  let embedVisit = null;        // { key, since }: the chat whose visit waits for the tile to be on the screen and pressed
  let embedSaid = '';           // the chat last named to the host
  let embedLeaving = 0;         // the press whose old chat may be hidden (embedOpen)
  const LEAVE_MAX_MS = 3000;    // …and comes back if nothing took its place
  let embedLater = null;        // { wanted, open }: a chat that is made by its opening (an order with no chat) waits for the press
  let embedStood = false;       // the feed of this frame stood once: the host was told 'ready' (paintConversation)
  const FOUND_WATCH_MS = 8000;
  let foundSeq = 0;             // the last message asked for by the search of the board (embedFound)
  let embedAsks = 0;            // the requests of this frame on their way
  const embedMedia = new Set(); // what was played in this frame
  let embedAsked = false;       // the host asks this frame's field to take the cursor now (embedFocus, embedDraft)
  let embedQuiet = !!embed && /[?&]quiet=1(&|$)/.test(global.location.search);   // pulled out: the cursor stays put
  // ⌘K, the search of every chat (Ctrl+K off the Mac: on a Mac it cuts the rest of the line in a field).
  const isFindKey = (e) => !e.repeat && !e.altKey && !e.shiftKey && (e.code === 'KeyK' || String(e.key).toLowerCase() === 'k')
    && (e.metaKey || (e.ctrlKey && !/Mac|iP/.test(global.navigator.platform || '')));
  if (embed) {
    document.documentElement.dataset.lexEmbed = '1';
    const tell = (word, data) => { try { embed.said(global, word, data); } catch (_) { /* the host is going */ } };
    // What goes on in this frame (embedKeeps): the requests on their way and every sound and picture it plays, the ones
    // that stand in no place of the page too (a voice message is an Audio).
    const ownFetch = global.fetch;
    if (typeof ownFetch === 'function') {
      global.fetch = Object.assign(function (...a) {
        const p = ownFetch.apply(global, a);
        embedAsks += 1;
        const end = () => { embedAsks -= 1; };
        p.then(end, end);
        return p;
      }, ownFetch);
    }
    const ownPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...a) { embedMedia.add(this); return ownPlay.apply(this, a); };
    // The first action in a chat nobody pressed yet (wc-board-live.js, `held`) is its press: told before anything else of
    // that same event, so the visit and presence are right already when the event is taken. A wheel and a hover are none.
    const acted = (e) => {
      if (e.type === 'keydown' && ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn'].includes(e.key)) return;
      if (e.type === 'pointerdown') pointerHeld();
      tell('act', { key: sectionOn ? null : state.conversationId || null });
    };
    for (const name of ['pointerdown', 'contextmenu', 'keydown', 'beforeinput', 'drop']) document.addEventListener(name, acted, true);
    // A chat just pulled out onto the board (&quiet=1, wc-board-live.js): its field takes the cursor by itself only once
    // the person is in this frame (a press or a key in it, the host opening another chat in it) or the host asks
    // (embedFocus, embedDraft) — the keys stay on the board, ⌘Z undoes the pull there (wave 4, «Вытаскивание»). Any other
    // frame (a chat pressed) takes the cursor as before.
    // A frame hidden by the host (its tile taken off before this chat stood there; wc-board-live.js keeps it) takes no
    // cursor by itself: the keys stay the board's, ⌘Z brings the tile back (05.12.2026).
    const frameHidden = () => { try { const fe = global.frameElement; return !!(fe && fe.style.visibility === 'hidden'); } catch (_) { return false; } };
    if (global.WcComposer) {
      for (const name of ['focus', 'focusUntilCaret']) {
        const own = global.WcComposer[name];
        if (typeof own !== 'function') continue;
        global.WcComposer[name] = function (...a) { return embedAsked || ((!embedQuiet || document.hasFocus()) && !frameHidden()) ? own.apply(this, a) : null; };
      }
      const awake = () => { embedQuiet = false; };
      document.addEventListener('pointerdown', awake, true);
      document.addEventListener('keydown', awake, true);
    }
    // The tile in use (presence, its ring): a press or the focus anywhere in the frame.
    document.addEventListener('pointerdown', () => tell('focus'), true);
    document.addEventListener('focusin', () => tell('focus'), true);
    // Escape nothing in the frame took (a menu, the search, a quote): the tile's own Escape — back to the board.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      setTimeout(() => { if (!e.defaultPrevented) tell('escape'); }, 0);
    });
    // ⌘\ in the frame: the list of its unit hidden or shown (В7.120) — the keys of a frame do not reach the page.
    document.addEventListener('keydown', (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key !== '\\') return;
      e.preventDefault();
      tell('key', { k: 'hide' });
    }, true);
    // ⌘K in the frame — the search of every chat, the page's: the cursor stands in the field of a chat nearly always, and the
    // keys of a frame do not reach the page (the tester, 29.12.2026: the words of the search went into the draft of the chat).
    // The text of a document takes it first («Link»).
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || !isFindKey(e)) return;
      e.preventDefault();
      tell('key', { k: 'search' });
    });
    // The tile without ⋯ (05.12.2026, «Плитка без меню ⋯»): a press in this chat makes its tile the active one — not a press
    // in its field ({ field: true }: none is); Delete or Backspace nothing here took, out of any field, takes the tile off;
    // ⌘Z out of a field — the board's undo (the keys of a frame do not reach the page).
    // A press asks only what it hit: the field this chat holds in focus by itself (its composer) does not make a press
    // in the feed a press in a field; keys ask both — what they come from and what holds the focus.
    const isField = (n) => !!(n && n.closest && n.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'));
    const typing = (t) => isField(t) || isField(document.activeElement);
    document.addEventListener('pointerdown', (e) => { if (e.button === 0) tell('press', { field: isField(e.target) }); }, true);
    // The cursor came into a field of this chat (a row of a list opened a chat that put it there): its tile is no longer
    // the active one — the white frame stands only while Delete would take the tile.
    // Only a cursor the person put there (a key or a press just before): a chat that puts the cursor into its own field as
    // it loads does not pick its block (Gennady 19.12.2026: the block picked stayed on one chat, whatever block he worked
    // in — the last chat to load took it).
    let handAt = 0;
    for (const name of ['pointerdown', 'keydown']) document.addEventListener(name, () => { handAt = Date.now(); }, true);
    document.addEventListener('focusin', (e) => { if (isField(e.target) && Date.now() - handAt < 1500) tell('field', {}); }, true);
    // A scroll in the chat picks its block too (Gennady 19.12.2026: the block worked with last takes a press of All); said
    // once in a while, not at every turn of the wheel. It is no visit (no 'act'): «seen» stays the press's.
    let scrollSaid = 0;
    document.addEventListener('wheel', () => { const t = Date.now(); if (t - scrollSaid < 400) return; scrollSaid = t; tell('scroll', {}); }, { capture: true, passive: true });
    // A double click on an empty place of the chat — the feed itself, an empty chat or the empty side of a message's row, never a message,
    // its card, a button or the field (a word there is picked, as always) — is the double click of the head it no longer
    // has: its tile on the whole board, or back. The word the browser picked near it goes.
    document.addEventListener('dblclick', (e) => {
      const t = e.target && e.target.matches ? e.target : null;
      if (!t || !t.matches('#wc-thread, .wc-turns, .wc-turn, .wc-empty, #wc-waiting, .lex-wait, .lex-wait-list, .wc-main, .wc-app, body, html')) return;
      try { const sel = global.getSelection && global.getSelection(); if (sel) sel.removeAllRanges(); } catch (_) { /* nothing picked */ }
      tell('full', {});
    });
    // A right click on the same empty place (not a message, a link, the field or a word picked — those keep their own
    // menu): the menu of the tile's content, drawn by the page at that point (05.12.2026, the content of a tile by a right
    // click).
    document.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented || e.shiftKey) return;
      const t = e.target && e.target.matches ? e.target : null;
      if (!t || !t.matches('#wc-thread, .wc-turns, .wc-turn, .wc-turn-foot, .wc-empty, #wc-waiting, .lex-wait, .lex-wait-list, .wc-main, .wc-app, body, html')) return;
      try { const sel = global.getSelection && global.getSelection(); if (sel && !sel.isCollapsed && String(sel).trim()) return; } catch (_) { /* nothing picked */ }
      e.preventDefault();
      tell('menu', { x: e.clientX, y: e.clientY });
    });
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.isComposing || typing(e.target)) return;
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
      if (plain && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); if (!e.repeat) tell('key', { k: 'delete' }); return; }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === 'z') { e.preventDefault(); tell('key', { k: 'undo' }); }
    });
    // A message carried out of this chat onto a chat tile of the board (decision 13): by its bubble (out of its words,
    // which stay to select) or by its file. The page carries it (wc-board-chat.js carryFrom): the press, each move and
    // the release are told to it in this frame's coordinates — a press held in a frame keeps its moves here.
    document.addEventListener('dragstart', (e) => { if (e.target.closest && e.target.closest('#wc-thread .wc-turn.lex-profi-msg')) e.preventDefault(); }, true);
    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !profiChat || typeof profiChat.forwardOf !== 'function') return;
      const t = e.target && e.target.closest ? e.target : null;
      const turn = t && t.closest('#wc-thread .wc-turn.lex-profi-msg[data-uid]');
      if (!turn || t.closest('.lex-msg-foot, input, textarea, [contenteditable]:not([contenteditable="false"])')) return;
      const file = t.closest('.lex-file, .lex-photo, .lex-voice, .lex-video');
      if (!file && (t.closest('.lex-more-text') || !t.closest('.lex-bubble'))) return;
      const whole = profiChat.forwardOf(turn.dataset.uid);
      if (!whole) return;
      const payload = file ? { text: '', files: whole.files, from: whole.from } : whole;
      if (!payload.text && !(payload.files && payload.files.length)) return;
      // A carry starts past a few pixels: a click stays a click (the menu of the message, a photo opened).
      const x0 = e.clientX, y0 = e.clientY;
      let going = false;
      const move = (m) => {
        if (!going) {
          if (Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
          going = true;
          tell('carry', { phase: 'start', x: x0, y: y0, payload });
        }
        tell('carry', { phase: 'move', x: m.clientX, y: m.clientY });
      };
      const end = (u) => {
        global.removeEventListener('pointermove', move, true);
        global.removeEventListener('pointerup', end, true);
        global.removeEventListener('pointercancel', end, true);
        if (going) tell('carry', { phase: u.type === 'pointercancel' ? 'cancel' : 'up', x: u.clientX, y: u.clientY });
      };
      global.addEventListener('pointermove', move, true);
      global.addEventListener('pointerup', end, true);
      global.addEventListener('pointercancel', end, true);
    }, true);
  }

  const state = {
    conversationId: null,    // null = a new, not yet sent conversation
    conversations: [],
    // Курсор следующей порции списка. null со `convsDone: false` — «ещё не
    // читали»; null со `convsDone: true` — «список кончился».
    convsCursor: null,
    convsDone: false,
    convsLoading: false,
    // Список не прочитался. ОТДЕЛЬНОЕ состояние от пустого списка: пустой
    // список — это правда про аккаунт, а отказ сети — это «мы не знаем», и
    // рисовать по нему «бесед нет» значит врать человеку про его собственные
    // беседы.
    convsError: null,
    account: { signedIn: false },
    requestId: null,
  };

  let reqSeq = 0;
  const nextRequestId = () => 'wc-' + Date.now() + '-' + (++reqSeq);

  // ── Data ──────────────────────────────────────────────────────────────────

  // The balance: in the first frame as this device kept it (lex-reads.js), until the server has
  // answered once; after that every reading is the server's alone.
  let accountRead = false;
  async function refreshAccount(onFirst) {
    try {
      await readBus('WC_ACCOUNT_STATE', {}, (acc, fresh) => {
        if (!acc) return;
        // The server refused the pass of this device for good (the session is gone): the page
        // starts again and shows the form. Its first frame came from the copy and the pass held.
        if (fresh && acc.signedIn === false) { global.location.reload(); return; }
        if (fresh) accountRead = true;
        state.account = acc;
        WcHeader.setAccount(state.account);
        if (typeof onFirst === 'function') onFirst();
      }, () => !accountRead);
    } catch (err) {
      // A failure to READ the balance is not a failure to be signed in. Saying
      // "signed out" here would throw the person back to the login form over a
      // blinked wifi connection.
      console.warn('[wc] account state:', err && err.message);
      state.account = Object.assign({}, state.account, { error: String(err && err.message) });
      WcHeader.setAccount(state.account);
    }
  }

  // ── Список бесед: порциями, а не целиком ──────────────────────────────────
  //
  // `reset` (умолчание) — перечитать с первой порции: так открывается страница
  // и так же отвечаем на WC_CONVERSATIONS_CHANGED. Именно ПЕРЕЧИТАТЬ, а не
  // дописать: беседа, получившая новую реплику, прыгает наверх, и дописывание
  // оставило бы её на старом месте вторым экземпляром.
  //
  // Без `reset` — дозагрузка следующей порции по прокрутке.
  // onFirst — the list stands in the panel: from the copy, or from the answer (the start waits
  // for this, not for the answer).
  async function loadConversations(reset, onFirst) {
    // Один запрос за раз. Без этого быстрая прокрутка посылает пять
    // перекрывающихся запросов с одним и тем же курсором — и в списке
    // появляются повторы.
    // A reading from the start asked while another is on its way (a signal «chats» during the
    // reading of the start) comes after it: the reading on its way may predate the change.
    if (state.convsLoading) { if (reset) state.convsAgain = true; return; }
    if (!reset && (state.convsDone || !state.convsCursor)) return;
    state.convsLoading = true;
    const adopt = (r) => {
      const items = (r && r.ok && r.items) ? r.items : [];
      if (reset) {
        state.conversations = items;
      } else {
        // Сервер отдаёт строго убывающую пару (last_at, id), но беседа могла
        // прыгнуть наверх между двумя запросами — тогда она приедет дважды.
        // Ключ у беседы один, поэтому повтор виден и отбрасывается здесь.
        const have = new Set(state.conversations.map((c) => c.id));
        state.conversations = state.conversations.concat(items.filter((it) => !have.has(it.id)));
      }
      state.convsCursor = (r && r.cursor) || null;
      // Конец — это ЛИБО слово сервера, ЛИБО отсутствие курсора. Без второго
      // условия пустая порция оставила бы прокрутку дёргать сервер вечно.
      state.convsDone = !!(r && r.done) || !state.convsCursor;
      state.convsError = null;
    };
    try {
      if (reset) {
        // The first portion as this device kept it (lex-reads.js) while the panel holds nothing
        // yet — the page has just opened: the list stands before the server answers, and the
        // answer takes its place. Further portions wait for the answer.
        await readBus('WC_LIST_CONVERSATIONS', { cursor: null }, (r, fresh) => {
          adopt(r);
          if (fresh) return;
          state.convsDone = true;
          WcSidebar.setItems(state.conversations, state.conversationId, { error: null, done: true });
          syncTitle();
          if (typeof onFirst === 'function') onFirst();
        }, () => !state.conversations.length);
      } else {
        adopt(await WcBus.call('WC_LIST_CONVERSATIONS', { cursor: state.convsCursor }));
      }
    } catch (err) {
      console.warn('[wc] conversations:', err && err.message);
      // Порция не пришла. Уже показанное НЕ стираем: половина списка лучше,
      // чем пустая шторка. А вот сказать, что случилось, обязаны — иначе
      // человек видит молчаливо оборванный список.
      state.convsError = String((err && err.message) || err);
      // The first portion failed too: what is on the screen — kept from the last time or read
      // before — stays, with the words and «Retry» under it. These are the person's own chats,
      // and an empty panel would say there are none. Another person's list is never here: the
      // page reloads on a sign-out (signOut).
      // Прокрутка не должна долбить сервер после отказа; кнопка «Retry» в
      // шторке зовёт loadConversations заново.
      state.convsDone = true;
    } finally {
      state.convsLoading = false;
    }

    WcSidebar.setItems(state.conversations, state.conversationId, {
      error: state.convsError,
      done: state.convsDone,
    });
    syncTitle();
    // The archive of the panel (chat_archive.sql) is read with the first portion: its row and its list — while the panel
    // can be seen; else when it comes (readStale).
    if (reset) { if (panelUnseen()) archivedStale = true; else loadArchived(); }

    // Имена для безымянных доезжают ПОСЛЕ того, как список уже на экране —
    // см. врезку про два прохода в wc-backend.js. Не ждём их: шторка годна с
    // той секунды, как пришла порция, а ожидание имён убрало бы с экрана весь
    // список ради подписей к нему.
    WcBus.call('WC_FILL_TITLES', { items: state.conversations })
      .catch((err) => console.warn('[wc] titles:', err && err.message));
    if (state.convsAgain) { state.convsAgain = false; await loadConversations(true); }
  }

  // The panel of the chats of Lex (the drawer, WcSidebar) is off the screen: a wide window keeps it closed (the rail stands
  // in its place). A signal of a chat that is not open then only marks the list stale (`convsStale`); the drawer opened
  // or the window made narrow reads it.
  let convsStale = false;
  let archivedStale = false;
  // A frame of a tile has no panel at all: its list is never on the screen (04.12.2026: one `chats` signal read the list of
  // chats in every frame of the board, ten frames — ten list_chats and ten list_archived_chats at once).
  const panelUnseen = () => { if (embed) return true; try { return panelOn() && !WcSidebar.isOpen(); } catch (_) { return false; } };
  function readStale() {
    if (panelUnseen()) return;
    if (convsStale) { convsStale = false; archivedStale = false; refreshConversations(); return; }
    if (archivedStale) { archivedStale = false; loadArchived(); }
  }
  let archivedReading = null;
  function loadArchived() {
    if (archivedReading) return archivedReading;
    archivedReading = WcBus.call('WC_LIST_ARCHIVED', {})
      .then((r) => { if (r && r.ok && Array.isArray(r.items)) WcSidebar.setArchived(r.items); })
      .catch((err) => console.warn('[wc] archive:', err && err.message))
      .finally(() => { archivedReading = null; });
    return archivedReading;
  }
  // The list of the panel read anew. Flow is not read here (29.11.2026): it follows the signal «chats» itself, and a
  // second read of lex_flow on every change was half of the storm of reads on one message.
  const refreshConversations = (onFirst) => loadConversations(true, typeof onFirst === 'function' ? onFirst : null);
  // The last turns of a chat of a person, read only, nothing taken (the chat tiles of the board, the preview of a wide list).
  const turnsOfRead = (r) => (r && r.chat && r.chat.conversation && Array.isArray(r.chat.conversation.turns) ? r.chat.conversation.turns : null);
  // The item itself (boardItemOf, boardKeptItemOf): the still copy of a live tile draws the chat from it (wc-board-chat.js copyIn).
  const boardItemOf = (ref) => (ref.order
    ? newsRpc('profi_item', { p_order: Number(ref.order) })
    : newsRpc('folder_item', { p_chat_key: ref.chatKey, p_limit: 12 }));
  const boardTurnsOf = (ref) => boardItemOf(ref).then(turnsOfRead);
  // The same from this device's copy of the chat (no server): what a live tile shows while its chat starts.
  const boardKeptItemOf = (ref) => (ref.order ? kept('profi_item', { p_order: Number(ref.order) })
    : kept('folder_item', { p_chat_key: ref.chatKey })).catch(() => null);
  const boardKeptTurnsOf = (ref) => boardKeptItemOf(ref).then(turnsOfRead).catch(() => null);
  // ── A notification of a message opens its chat with that message in its first frame (14.12.2026, Gennady: the chat
  // stood from the copy read before the message came, then the server's reading put the bubble at the end and the feed rose
  // by its height; Telegram and Signal write the message into the device's database before the banner shows, so the chat
  // has it in its first frame — Telegram-iOS NotificationService.swift). The notification names the turn of its message
  // (`ref`, push-decide.ts). The copy that holds that turn opens at once, as before; one that lacks it is not drawn: the
  // chat is read first (the read is kept as the chat's copy by the call layer, lex-reads.js), while what stands on the
  // screen stays. A read that failed or took longer than FRESH_MAX_MS — the copy, as before; the server's answer comes
  // after it in place. A press is no notification: it opens from the copy at once. The iPhone keeps the same rule.
  const FRESH_MAX_MS = 3000;
  const wantOf = (lex) => (lex && !lex.press && typeof lex.ref === 'string' && lex.ref ? lex.ref : '');
  const holdsTurn = (item, uid) => {
    const turns = turnsOfRead(item);
    return !!turns && turns.some((t) => t && (t.turn_uid === uid || t.uid === uid));
  };
  // The server's answer, or null on a failure or past FRESH_MAX_MS (the read goes on and lands in the copy).
  const freshOrNull = (read) => Promise.race([Promise.resolve().then(read).catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), FRESH_MAX_MS))]);
  // The whole chat (the same read as its opening, so the copy its frame opens from holds it too).
  const chatItemRead = (ref) => (ref.order ? newsRpc('profi_item', { p_order: Number(ref.order) })
    : newsRpc('folder_item', { p_chat_key: ref.chatKey, p_limit: WcHistory.folderLimit(ref.chatKey) }));
  // The item a chat of the board asked by a notification draws from (wc-board-chat.js warm): the copy that holds the
  // message, else the server's, else the copy. The frame of the chat is a window of its own and opens from the copy: the server's
  // answer is in it before the chat is put on the screen (02.01.2027: written a moment later, the chat stood without the message it
  // was opened for, and the message came with the next reading, half a second after).
  const boardWantedItemOf = (ref, want) => boardKeptItemOf(ref).then((copy) => (holdsTurn(copy, want) ? copy
    : freshOrNull(() => chatItemRead(ref)).then((got) => (got && got.chat ? boardKeptItemOf(ref).then(() => got) : copy))));
  const loadMoreConversations = () => loadConversations(false);

  function currentItem() {
    return state.conversations.find((c) => c.id === state.conversationId) || null;
  }

  function syncTitle() {
    const it = currentItem();
    // No conversation open = genuinely a new chat. An OPEN one always has a
    // name to show, even when nobody gave it one — see conversationTitle.
    if (!it) { WcHeader.setTitle(''); return; }
    WcHeader.setTitle(WcUI.conversationTitle(it.title || it.first ? it : { ...it, first: WcThread.firstWords() }).text);
  }

  // ── Actions ───────────────────────────────────────────────────────────────

  // ── Опубликованный набор: перечитываем при открытии беседы ───────────────
  //
  // Владелец правит настройки в расширении и отправляет их кнопкой публикации
  // у полосы. `enterApp` забирает отправленное один раз, и другого повода
  // сходить за ним у страницы не было: окно, открытое раньше публикации,
  // работало прежними значениями до перезагрузки. У программы для Мака это же
  // окно живёт сутками, и «перезагрузить страницу» там означает перезапустить
  // программу.
  //
  // Повод — тот же, что у телефона (`ChatStore.openConversation` / `reset` в
  // `ios/Lex`): человек открыл беседу или начал новую. Одно правило на две
  // поверхности, и оттого их поведение сходится, а не расходится.
  //
  // Ответа не ждём: беседа открывается своим чередом, набор ложится в память
  // рядом. Перерисовывать нечего — всё, что приезжает набором (модель, слоты
  // промптов, ручки, распознавалка диктовки), читается в тот миг, когда
  // понадобилось: на отправке хода и на нажатии микрофона.
  // Not twice in a moment: a frame of a tile made for a chat reads the set at its start (settingsReady) and opened its
  // chat right after it — the same two questions again (05.12.2026).
  // chat — the key of the chat that opens: the server says its own model with the same answer (WcBackend.modelDefaults); a chat
  // this device knows nothing of is asked about by its row under the field, whatever this pause says.
  let publishedAt = 0;
  const PUBLISHED_FRESH_MS = 3000;
  function refreshPublished(chat) {
    if (Date.now() - publishedAt < PUBLISHED_FRESH_MS) return;
    publishedAt = Date.now();
    WcBackend.adoptPublished().catch((err) =>
      console.warn('[wc] published settings:', err && err.message));
    // Модель по умолчанию — отдельным вопросом к серверу: публикация её больше
    // не подменяет, решение «личная или рекомендуемая» принимает база.
    WcBackend.modelDefaults({ chat }).catch((err) =>
      console.warn('[wc] model defaults:', err && err.message));
  }

  // ── Chats where messages come without the person ───────────────────────
  // The feeds and questions of Extended Mind and the order chats of Profi.ru. The server
  // keeps when each was last open (lex_chat_seen): opening one takes that moment and sets
  // a new one, and the «Новые» line stands over the first message that came after it. The
  // moment stays for the whole visit — a repaint does not move the line — and leaving the
  // chat, or the page going to the background, marks what came meanwhile as read.
  // The kind by the key is the table of the profiles of chats (lex-chat-profile.js): a feed, the questions, a chat of
  // the folders, an order chat.
  const INCOMING_KINDS = ['feed', 'questions', 'person', 'order'];
  // The service chat of the Profi agent (docs/spec/21-chat-canvas.md, «Слова Агента Профи — ходы чата»): since 26.11.2026 an
  // ordinary chat of the one feed — the bot's words are turns of this chat (profi_bot_turns.sql), drawn by the one cell as
  // words of the system. Its kind is `service` of the table of profiles: no field, Copy and Select in the menu of a message.
  // It is a chat where messages come without the person: «Новые» and the day lines as in an order chat.
  const BOT_KEY = '__lex_profi_bot__';
  const isServiceKey = (key) => key === BOT_KEY;
  const isIncomingKey = (key) => !!key && (isServiceKey(key)
    || (!!global.LexChatProfile && INCOMING_KINDS.includes(global.LexChatProfile.kindOfKey(key))));
  // { key, since, clean, dirty }: clean — the opening's «seen» is written; dirty — something of the chat came after it
  // (a signal of the base about it that is not this window's echo, the channel back after a break). One «seen» a visit
  // (04.12.2026, «Нормы на действие»): leaving a clean chat, or the window going to the background, writes nothing —
  // everything up to the opening's write is read already. Before, every switch wrote two (the chat left and the chat
  // pressed), and Gennady's board — up to 13 a press.
  let visit = null;
  // The chat is looked at: a frame of a tile only while its tile is on the screen (wc-board-live.js) — a tile scrolled
  // away, a space not on the screen, a chat hidden behind the whole place mark nothing read.
  const seenHere = () => !embed || embedOn;
  // The person looks at this window: it is seen, in front (the focus) and a hand was in it in the last minute. A window that
  // only stands on the screen — beside another program, or in front of an empty chair — reads nothing and keeps nothing
  // quiet: a message that comes into its open chat notifies as any other (Gennady 28.12.2026: «не должно быть такого, что
  // мне пишут сообщение, и у меня не приходит оповещение»; Telegram Desktop: MainWindow::markingAsRead — isActive && !isIdle).
  // One clock for the window and the frames of its board (the top page keeps it): a hand in a frame is a hand in the window.
  const USE_IDLE_MS = 60000;
  const USE_FOCUS_MS = 1000;   // the look at what the window shows, after it came in front: a press right then picks another chat first
  const hands = (() => {
    try { const t = global.top; if (t && t.document) return t.__lexHands || (t.__lexHands = { at: Date.now(), back: new Set() }); } catch (_) { /* a page of another origin around it */ }
    return { at: Date.now(), back: new Set() };
  })();
  const inFront = () => { try { return global.top.document.hasFocus(); } catch (_) { return document.hasFocus(); } };
  const inUse = () => document.visibilityState === 'visible' && inFront() && Date.now() - hands.at < USE_IDLE_MS;
  // What waits for the person to come back to the window (the read of a chat that opened by itself meanwhile).
  const backWaits = new Set();
  const whenUsed = (fn) => { if (inUse()) fn(); else backWaits.add(fn); };
  const cameBack = () => {
    if (!inUse()) return;
    const all = [...backWaits];
    backWaits.clear();
    for (const fn of all) { try { fn(); } catch (e) { console.warn('[wc] back in the window:', e && e.message); } }
  };
  hands.back.add(cameBack);
  global.addEventListener('pagehide', () => hands.back.delete(cameBack));
  const handHere = () => {
    const away = Date.now() - hands.at >= USE_IDLE_MS;
    hands.at = Date.now();
    if (away) for (const fn of [...hands.back]) fn();
  };
  for (const name of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) document.addEventListener(name, handHere, { capture: true, passive: true });
  global.addEventListener('focus', () => { hands.at = Date.now(); for (const fn of [...hands.back]) fn(); });
  const onScreenNow = () => inUse() && seenHere();
  async function beginVisit(key, since) {
    // A frame of a tile: the chat is seen only while its tile is on the screen (embedShown).
    if (embed && !embedOn) { endVisit(); embedVisit = { key, since: null }; return; }
    if (visit && visit.key === key) return;
    // Every other chat (a chat of Lex, a task chat of an agent) is read by the same one write, after it stands painted
    // (04.12.2026: before, only the presence of the page read it, at its next tick of 3 s, and a chat on the screen of a
    // section, or in a frame no tick named, was never read).
    if (!isIncomingKey(key)) { beginVisitFrom(key, null); takeVisitSoon(key); return; }
    endVisit();
    const v = { key, since: since || null };
    visit = v;
    // Opened by itself in a window nobody looks at (the start of a page that came anew): the moment is only read, and the
    // chat is taken when the person is back.
    if (!inUse()) {
      whenUsed(() => { if (visit === v) seenWrite(key, true).then(() => { v.clean = true; }, (e) => console.warn('[wc] seen:', e && e.message)); });
      try { v.since = await newsRpc('lex_chat_seen', { p_chat_key: key, p_take: false }); } catch (err) { console.warn('[wc] seen:', err && err.message); }
      return;
    }
    try { v.since = await seenWrite(key, true); v.clean = true; } catch (err) {
      console.warn('[wc] seen:', err && err.message);
    }
  }
  // A chat of a section that came with its item: the moment it was last open came with it (the item is read only — a
  // press reads nothing that writes, 02.12.2026), and the chat is taken once it stands painted (takeVisitSoon).
  function beginVisitFrom(key, since) {
    if (embed && !embedOn) { endVisit(); embedVisit = { key, since: since || null }; return; }
    if (visit && visit.key === key) return;
    endVisit();
    visit = { key, since: since || null };
  }
  // «Seen» of a chat: the one write of an opening (open — the chat came on a screen now: Mark as unread goes too,
  // lex_chat_seen p_open) or of a leave. Its signals are the window's own echo (WcHistory ECHO). A server before
  // chat_open_fast.sql knows no p_open: the write goes as before.
  // The opening's write reads the chat here first, at once (readHere), and lets the server's numbers count it again once
  // it is done (readSettled).
  // The same chat opened in two places of one window at one moment (a tile and the messenger tile, two frames of the
  // board, the page and a frame): one write of the opening for all of them — the first; the others take its moment.
  const SEEN_ONCE_MS = 2000;
  const seenOnce = (() => { try { const t = global.top; return t && t.document ? (t.__lexSeenOnce || (t.__lexSeenOnce = new Map())) : new Map(); } catch (_) { return new Map(); } })();
  async function seenWrite(key, open) {
    if (open) readHere(key, true);
    if (open) {
      const was = seenOnce.get(key);
      if (was && Date.now() - was.at < SEEN_ONCE_MS) {
        // that one failed, or its frame went before its answer (a removed frame's call may never settle): this one writes
        const late = new Promise((_, no) => setTimeout(() => no(new Error('late')), SEEN_ONCE_MS));
        try { const r = await Promise.race([was.p, late]); readSettled(key, true); return r; } catch (_) { /* this one writes */ }
      }
    }
    const p = seenPut(key, open);
    if (open) seenOnce.set(key, { at: Date.now(), p });
    return p;
  }
  async function seenPut(key, open) {
    try {
      const r = await newsRpc('lex_chat_seen', open ? { p_chat_key: key, p_open: true } : { p_chat_key: key });
      if (open) readSettled(key, true);
      return r;
    } catch (err) {
      if (open && /p_open|PGRST202|404/.test(String(err && err.message))) {
        try { const r = await newsRpc('lex_chat_seen', { p_chat_key: key }); readSettled(key, true); return r; } catch (e) { readSettled(key, false); throw e; }
      }
      if (open) readSettled(key, false);
      throw err;
    }
  }
  // «New orders» read by its opening, as a chat (new_orders_read_on_open.sql; Gennady 15.12.2026: «он должен работать так
  // же, как все остальные»): its feed came on the screen — its line pressed, a notification, its tile, an order whose
  // reply waits there (lex-profi.js feedRead) — its number and its dot go here at once, and the write reads its orders'
  // notifications on the server. A window not on the screen reads nothing; the orders themselves are not touched.
  const NEW_ORDERS_KEY = '__lex_profi_orders__';
  function newOrdersRead() {
    if (!onScreenNow()) return;
    seenWrite(NEW_ORDERS_KEY, true).catch((e) => console.warn('[wc] new orders seen:', e && e.message));
  }
  // The opening's write of «seen», after the chat is painted (web.dev, «Optimize INP»: the paint first, the rest after):
  // before 02.12.2026 the press wrote it inside the read of the chat (profi_item, folder_item with p_take) and once more
  // beside it, the two waited for each other on one row, and the chat waited for both.
  function takeVisitSoon(key) {
    const v = visit;
    // once a visit: the opening and the tile coming on the screen at the same moment are one opening
    if (!v || v.key !== key || v.taken || v.taking) return;
    v.taking = true;
    const go = () => {
      v.taking = false;
      if (v.taken || visit !== v || state.conversationId !== key || !seenHere()) return;
      // nobody looks at the window: the read waits for him (inUse)
      if (!inUse()) { v.taking = true; whenUsed(go); return; }
      v.taken = true;
      seenWrite(key, true).then(() => { v.clean = true; }, (err) => console.warn('[wc] seen:', err && err.message));
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(go, 0)); else setTimeout(go, 0);
  }
  // A chat pressed on the board with no copy on this device: its place stands empty at once with the ladder of loading
  // (nothing for 150 ms, then the skeleton of the bubbles — lex-skeleton.js, В7.87), not the last chat standing on until
  // the answer comes (02.12.2026). Only a frame of a tile: the window's own screens keep their ways.
  function standPressed(wanted) {
    if (!embed || !global.LexSkeleton || (wanted && !wanted())) return;
    if (pressLadder) { pressLadder.stop(); pressLadder = null; }
    const turns = document.getElementById('wc-turns');
    if (!turns) return;
    embedVisit = null;
    if (state.conversationId) { leaveProfiChat(); takeField(null); state.conversationId = null; }
    modelAwaited = (greyOf && greyOf.chatKey) || '';
    refreshTextModelLabel();
    WcThread.clear();
    const empty = document.getElementById('wc-empty');
    if (empty) empty.hidden = true;
    const L = global.LexSkeleton;
    pressLadder = L.ladder(turns, { skeletonAt: L.LADDER.CHAT_SKELETON_MS, skeleton: () => chatSkeleton(true) });
  }
  // The skeleton stands for the chat it waits for (12.12.2026, Gennady: no stand-in of another look than what takes its
  // place; STANDARD.md В7.87): a chat of a person, a group or an order — the bubbles of its feed (their colours of the
  // theme, lex-skeleton.css); a chat of Lex has no bubbles — the lines of its answers (plain).
  function chatSkeleton(bubbles) {
    const L = global.LexSkeleton;
    return bubbles ? L.bubbles(L.MAX_BUBBLES) : L.list(L.plain, 3);
  }
  function pressFailed() { if (pressLadder) pressLadder.fail(); }
  // The grey bubbles of a chat pressed whose own drawing is late (a busy machine; the page that holds this frame asks:
  // wc-board-live.js ask, WARM_LATE_MS): they stand till it is drawn (paintConversation).
  let greyNow = null;
  let greyOf = null;     // the place asked for last (embedOpen)
  function greyGone() { if (greyNow) { greyNow.remove(); greyNow = null; } }
  function endVisit() {
    const v = visit;
    visit = null;
    if (!v) return;
    // Nothing came since the opening's write: everything of it is read already, nothing to write, nothing to read again.
    if (v.clean && !v.dirty) return;
    // What came while nobody looked at the window is not read by leaving the chat (inUse).
    if (v.unlooked) return;
    // Once the moment is written, the sections read the chat again for their next press.
    seenWrite(v.key, false)
      .then(() => { for (const s of Object.values(SECTIONS)) if (s.live && s.live.visited) s.live.visited(v.key); })
      .catch(() => {});
  }
  // The quiet place of a chat that waits for the press: one grey line, no field (there is no chat to write in yet).
  function embedWait(later) {
    embedLater = later;
    let line = document.querySelector('.wc-embed-wait');
    if (!later) { if (line) line.remove(); delete document.documentElement.dataset.lexEmbedWait; return; }
    document.documentElement.dataset.lexEmbedWait = '1';
    // Another chat stood here: it leaves (the press on this one is not a press on that one).
    if (state.conversationId) {
      embedVisit = null;
      leaveProfiChat();
      takeField(null);
      state.conversationId = null;
      WcThread.clear();
    }
    if (line) return;
    line = document.createElement('div');
    line.className = 'wc-embed-wait';
    line.textContent = 'Press to open the chat';
    (document.querySelector('.wc-main') || document.body).appendChild(line);
  }
  function incomingOpts() {
    // key — the chat of the visit: the thread keeps what was read and where it placed the chat for this visit alone.
    const v = visit || (embed && !embedOn && embedVisit && embedVisit.since ? embedVisit : null);
    // «Новые» and the days' lines — only the chats where messages come without the person (a chat of Lex has its visit too,
    // for its one «seen», but no such line)
    return v && v.key === state.conversationId && isIncomingKey(v.key) ? { since: v.since, key: v.key } : null;
  }
  document.addEventListener('visibilitychange', () => {
    const v = visit;
    if (document.visibilityState !== 'hidden' || !v || v.unlooked || (v.clean && !v.dirty)) return;
    v.dirty = false;
    newsRpc('lex_chat_seen', { p_chat_key: v.key }).then(() => { v.clean = true; }, () => { v.dirty = true; });
  });

  // The hand is down in this frame: what would draw its feed anew waits until it is up and its click is done.
  let handDown = false;
  function pointerHeld() {
    handDown = true;
    const up = () => {
      global.removeEventListener('pointerup', up, true);
      global.removeEventListener('pointercancel', up, true);
      setTimeout(() => { handDown = false; }, 0);
    };
    global.addEventListener('pointerup', up, true);
    global.addEventListener('pointercancel', up, true);
  }
  function afterPress(fn) {
    if (!handDown) { fn(); return; }
    let done = false;
    const go = () => { if (done) return; done = true; global.removeEventListener('pointerup', go, true); global.removeEventListener('pointercancel', go, true); setTimeout(fn, 0); };
    global.addEventListener('pointerup', go, true);
    global.addEventListener('pointercancel', go, true);
    setTimeout(go, 1500);
  }

  // Прочитанную беседу — на экран. Общий у открытия беседы и у сверки ленты
  // после голосового разговора.
  function paintConversation(r, opts) {
    greyGone();
    if (global.LexMotionWatch) global.LexMotionWatch.act('open-chat');
    resetMoney();
    // A news paints its source into the bar again as it is drawn (newsHead); any other chat has none.
    paintNewsBar(null);
    // The feed «Разбор» stands under its tabs from its first frame (syncIntakeTabs below).
    syncIntakeTabs(state.conversationId === INTAKE_KEY);
    // A chat read again gets the earlier page that came while it was on its way (WcHistory.earlierOf).
    WcThread.renderTurns(opts && opts.keepPlace ? WcHistory.earlierOf(state.conversationId, r.turns) : r.turns, {
      chat: state.conversationId, newsHead, keepPlace: !!(opts && opts.keepPlace), emEarlier: emEarlierOf(r), incoming: incomingOpts(),
      // A tapped notification of an entry of a feed: the chat stands on that entry.
      focusUid: (opts && !opts.keepPlace && opts.focusUid) || null,
      // An answer the server writes now stands as the stream — from the server's answer, not from
      // this device's copy (opts.kept).
      follow: !(opts && opts.kept),
    });
    // the speed of a press (lex-motion-watch.js): the feed of this chat is laid — from what the device held (a copy, a
    // chat the section read ahead) or by the answer of the server
    if (global.LexMotionWatch && global.LexMotionWatch.painted) global.LexMotionWatch.painted(state.conversationId, { held: !!(opts && (opts.kept || opts.loaded)), again: !!(opts && opts.keepPlace) });
    embedWhoTell();
    followRunning();
    // A development task running in this chat: the field's Stop is its Stop while nothing else answers.
    paintTaskStop();
    // The messages waiting behind the running answer, as the server keeps them (live.queue, chat_queue.sql): pale at
    // the end — from this device or another one.
    if (!(opts && opts.kept)) {
      const run = (r.turns || []).find((t) => t && t.live && t.opId);
      WcThread.paintWaiting(run && run.live && Array.isArray(run.live.queue) ? run.live.queue : []);
    }
    // Деньги беседы пришли тем же заходом — цены под ответами и итог.
    if (r.money && global.LexChatMoney) WcThread.paintMoney(global.LexChatMoney.normalize(r.money));
    // A message on its way: its state as the queue of the database has it now, once — when the marks are known (they
    // come with the money: without it here, the first money of the chat asks, moneyRefresher above).
    if (r.money) { brainAsked = state.conversationId; brainLook.now(); }
    // Messages Lex did not take stand at the end of the chat again.
    restoreUnsent(r).catch((err) => console.warn('[wc] unsent:', err && err.message));
    // A live chat of the board shows as soon as its feed stands (from the copy or the answer), not when the whole
    // opening is done: a big account's read of a people chat takes seconds, and the tile stood empty over a painted feed.
    if (embed && !embedStood) { embedStood = true; embedTell(); try { embed.said(global, 'ready', { key: state.conversationId || null }); } catch (_) { /* the host is going */ } spareTaken(); }
  }

  // The open chat got a message on another device (the signal «chats»): it is read, and painted
  // again only if the screen lacks a message the server has (LexVoiceFeedCheck.missingTurns) —
  // the page's own answer, already on the screen, paints nothing. Not while an answer or a voice
  // conversation is drawn: its own end reads the chat.
  let catchUpTimer = null;
  function catchUpOpenChat(id) {
    if (!id || !global.LexVoiceFeedCheck || !global.LexVoiceFeedCheck.missingTurns) return;
    clearTimeout(catchUpTimer);
    catchUpTimer = setTimeout(async () => {
      const moved = () => state.conversationId !== id || WcThread.isStreaming()
        || !!(global.WcVoice && (WcVoice.active || WcVoice.connecting)) || voiceWaiting();
      if (moved()) return;
      const r = await WcBus.call('WC_LOAD_CONVERSATION', { id }).catch(() => null);
      if (!r || !r.ok || moved()) return;
      const missing = global.LexVoiceFeedCheck.missingTurns(r.turns, (uid) => WcThread.shownTextOf(uid));
      if (!missing.length) return;
      WcThread.whenFree('catch-up', () => { if (!moved()) paintConversation(r, { keepPlace: true }); });
    }, 300);
  }

  // Разговор голосом кончился — лента сверяется с беседой на сервере
  // (2026-10-14). Реплики разговора пишет в беседу серверный слушатель, а на
  // экран они едут событиями по каналу разговора, и событие может не доехать:
  // канал переподключался, слушатель встал на звонок поздно, рассылка стояла.
  // Не хватает реплик — беседа рисуется заново, как при открытии; всё сошлось
  // — не трогаем ничего. Правило сравнения — общее с расширением
  // (voice/feed-check.js).
  function reconcileAfterVoice(id) {
    if (!id || !global.LexVoiceFeedCheck) return;
    // Лента уже не про этот разговор: другая беседа, новый разговор или ответ
    // учителя текстом — их пузыри перерисовка снесла бы.
    const moved = () => state.conversationId !== id || WcThread.isStreaming()
      || !!(global.WcVoice && (WcVoice.active || WcVoice.connecting)) || voiceWaiting();
    const check = async () => {
      if (moved()) return;
      const r = await WcBus.call('WC_LOAD_CONVERSATION', { id }).catch(() => null);
      if (!r || !r.ok || moved()) return;
      const missing = global.LexVoiceFeedCheck.missingVoiceTurns(r.turns, (uid) => WcThread.shownTextOf(uid));
      if (!missing.length) return;
      console.warn(`[wc-voice] the feed lacked ${missing.length} voice turn(s) the server wrote — repainting from the conversation`, missing);
      paintConversation(r);
    };
    for (const ms of global.LexVoiceFeedCheck.DELAYS_MS) setTimeout(() => { check().catch(() => {}); }, ms);
  }

  // The openings of chats in order: only the last one moves the screen. openWait — the chat on
  // the screen came from this device's copy, and whether the server's answer is in.
  let openSeq = 0;
  let openWait = null;   // { id, done: Promise of true once the answer is in }
  // A chat pressed on the board with no copy on this device (wc-board-live.js, a frame of a tile): its place stands empty
  // at once with the ladder of loading (lex-skeleton.js) while its item is read; the chat standing stops it (frame()).
  let pressLadder = null;
  // The settings of the start (enterApp): a turn waits for them, nothing on the screen does.
  let settingsReady = Promise.resolve();
  // The longest the first frames of the launch keep the screen of the start (enterApp): the shell with its field comes then
  // whatever the server does. 1 s — the limit of a person's flow of thought (NN/g); the copies of the device stand well
  // before it.
  const BOOT_CAP_MS = 1000;
  // The way back of the network says nothing in the head for this long (lex-busy.js GRACE_MS, the same rule).
  const NET_GRACE_MS = 1000;
  // settingsReady is in (send shows the bubble at once while it is not: sendEarly).
  let settingsIn = true;
  // ── Read ahead on a hover (the system of loading, 27.11.2026) ─────────────
  // The pointer of a mouse rests on the line of a chat with Lex or on the entry of a section longer than 200 ms: that
  // chat or section is read now, into the copy (lex-reads.js) — a press after it opens from the copy, with no ladder.
  // Once in 30 s per line; a finger reads nothing ahead (a touch is the press itself).
  const HOVER_MS = 200;
  const AHEAD_AGAIN_MS = 30000;
  const aheadAt = new Map();
  let hoverOn = null;
  let hoverTimer = 0;
  function readAhead(el) {
    const chat = el.dataset.chat || '';
    const sec = el.dataset.section || '';
    const key = chat ? `chat:${chat}` : `section:${sec}`;
    if (Date.now() - (aheadAt.get(key) || 0) < AHEAD_AGAIN_MS) return;
    aheadAt.set(key, Date.now());
    if (chat) {
      if (chat === state.conversationId) return;
      WcBus.call('WC_READ_AHEAD', { id: chat }).catch(() => {});
    } else if (sec && SECTIONS[sec] && SECTIONS[sec].build && sec !== sectionOn) {
      const live = ensureSection(sec);
      if (live && live.warm) live.warm().catch(() => {});
    }
  }
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    const el = e.target && e.target.closest ? e.target.closest('.wc-conv[data-chat], .lex-entry[data-section]') : null;
    if (el === hoverOn) return;
    clearTimeout(hoverTimer);
    hoverOn = el;
    if (el) hoverTimer = setTimeout(() => { if (hoverOn === el) readAhead(el); }, HOVER_MS);
  });

  // ── Read ahead the chats of the lists of the board (02.12.2026; docs/spec/20-chat.md, «Чаты на доске») ──
  // A press on a row of a list tile (Messengers, a folder, Pinned, Agent chats, Chats) opens its chat in a frame of the
  // board from this device's copy (lex-reads.js) — when there is one. So the first rows of every list on the screen and
  // the row under the mouse (HOVER_MS) are read ahead into the copy, read only: profi_item, folder_item, a chat of Lex by
  // WC_READ_AHEAD (GitHub Issues, 2026: «preheat» of the list and of the hover — the open from memory). The limits: two
  // reads at a time; a row again only when its line looks different (its time, its last words, its marks), a hover not
  // more often than once in AHEAD_AGAIN_MS; a chat standing in a frame of the board is read there, not here.
  const ROWS_AHEAD = 6;
  const ROWS_AT_ONCE = 2;
  const rowsAhead = { stamps: new Map(), queue: [], busy: 0, timer: 0 };
  const rowLine = (ref) => {
    const a = (lists && lists.answer) || (flow.feed && flow.feed.answer);
    const rows = a && Array.isArray(a.rows) ? a.rows : [];
    const k = String(ref.chatKey || '');
    const o = ref.order != null ? String(ref.order) : '';
    const r = rows.find((x) => x && x.line && ((o && String(x.line.order || '') === o) || (k && String(x.line.chatKey || x.key || '') === k)))
      || rows.find((x) => x && k && String(x.key || '') === k);
    return r ? (r.line || r) : null;
  };
  const rowStamp = (ref) => { const l = rowLine(ref); return l ? [l.at, l.last, l.unread, l.tick, l.status, l.closed].join('|') : '?'; };
  const rowId = (ref) => (ref.order ? `profi:${ref.order}` : String(ref.chatKey || ''));
  function rowLive(ref) {
    let live = false;
    // …or is on its way into one (f.key: asked of the frame, not standing yet): on a slow machine the row of the chat just
    // pressed was read here once more while its frame was still opening it (05.12.2026)
    const k = String(ref.chatKey || '');
    if (boardLive && k) boardLive.each((f) => { if ((f.stands === k || f.key === k) && !f.held) live = true; });
    return live;
  }
  // The same for the lines of the sections (lex-folders.js, lex-profi.js): the chat is open in a tile or in the window itself.
  const chatStands = (key) => !!key && (rowLive({ chatKey: key }) || (!sectionOn && state.conversationId === key));
  function rowRead(ref) {
    if (ref.order) return newsRpc('profi_item', { p_order: String(ref.order) });
    const key = String(ref.chatKey || '');
    if (WcHistory.isFolderKey(key)) return newsRpc('folder_item', { p_chat_key: key, p_limit: WcHistory.folderLimit(key) });
    return key ? WcBus.call('WC_READ_AHEAD', { id: key }) : Promise.resolve(null);
  }
  // The copy this device keeps of a row's chat (lex-reads.js), or null.
  function rowKept(ref) {
    if (ref.order) return kept('profi_item', { p_order: String(ref.order) });
    const key = String(ref.chatKey || '');
    if (WcHistory.isFolderKey(key)) return kept('folder_item', { p_chat_key: key });
    return key ? kept('list_turns', { p_chat_key: key }) : Promise.resolve(null);
  }
  function rowsPump() {
    while (rowsAhead.busy < ROWS_AT_ONCE && rowsAhead.queue.length) {
      const { ref, stamp } = rowsAhead.queue.shift();
      const id = rowId(ref);
      if (rowsAhead.stamps.get(id) === stamp && stamp !== 'hover') continue;
      // The first look at a row since the window opened: a chat this device keeps a copy of is not read (the press shows
      // the copy and reads it then) — a start of the page reads only what has no copy; a row changed since is read.
      const first = stamp !== 'hover' && !rowsAhead.stamps.has(id);
      rowsAhead.stamps.set(id, stamp === 'hover' ? rowStamp(ref) : stamp);
      aheadAt.set(`row:${id}`, Date.now());
      rowsAhead.busy += 1;
      Promise.resolve(first ? rowKept(ref) : null)
        .then((copy) => (copy ? null : rowRead(ref)))
        .catch((e) => console.warn('[wc] read ahead:', e && e.message))
        .finally(() => { rowsAhead.busy -= 1; rowsPump(); });
    }
  }
  function rowAhead(ref, hover) {
    if (!ref || !(ref.order || ref.chatKey)) return;
    // A chat standing in a frame of the board is read there, fresh at every signal: the row as it looks now is read. When
    // the frame takes another chat (a press in the messenger tile), the row it left is not read again here — before
    // 04.12.2026 the page read the chat just left once more after every switch.
    if (rowLive(ref)) { rowsAhead.stamps.set(rowId(ref), rowStamp(ref)); return; }
    const id = rowId(ref);
    const stamp = rowStamp(ref);
    if (hover) {
      if (Date.now() - (aheadAt.get(`row:${id}`) || 0) < AHEAD_AGAIN_MS && rowsAhead.stamps.get(id) === stamp) return;
      rowsAhead.queue = rowsAhead.queue.filter((x) => rowId(x.ref) !== id);
      rowsAhead.queue.unshift({ ref, stamp: 'hover' });
    } else {
      if (rowsAhead.stamps.get(id) === stamp || rowsAhead.queue.some((x) => rowId(x.ref) === id)) return;
      rowsAhead.queue.push({ ref, stamp });
    }
    rowsPump();
  }
  // The chat a row of a list opens. A row of «All» in the sidebar carries its own record (lex-flow.js): the chats of people
  // and of orders there are read ahead by their sections (lex-folders.js, lex-profi.js held.watch), those of agents, of Lex
  // and of the bot — here (29.12.2026: since the list went to the sidebar on 18.12 nobody read them, and the first press
  // waited for the server).
  const rowRef = (row) => row.__boardRef || (row.__flowRow && /^(agent|lex|bot)$/.test(row.__flowRow.kind) ? (flowSpecOf(row) || {}).ref || null : null);
  // The first rows of every list tile on the screen, once the board stands still for a moment.
  function rowsScan() {
    clearTimeout(rowsAhead.timer);
    rowsAhead.timer = setTimeout(() => {
      if (embed || document.visibilityState !== 'visible' || !boardOn()) return;
      for (const block of document.querySelectorAll('.lex-block, #wc-panel .wc-panel-all')) {
        let n = 0;
        for (const row of block.querySelectorAll('.lex-section-row')) {
          if (n >= ROWS_AHEAD) break;
          const ref = rowRef(row);
          if (!ref || !row.getClientRects().length) continue;
          const r = row.getBoundingClientRect();
          if (r.bottom < 0 || r.top > global.innerHeight) continue;
          n += 1;
          rowAhead(ref, false);
        }
      }
    }, 600);
  }
  document.addEventListener('pointerover', (e) => {
    if (embed || (e.pointerType && e.pointerType !== 'mouse')) return;
    // the board scrolled, another space shown: its lists are looked at once the hand rests
    rowsScan();
    const row = e.target && e.target.closest ? e.target.closest('.lex-block .lex-section-row, #wc-panel .lex-section-row') : null;
    const ref = row && row !== rowsAhead.hover ? rowRef(row) : null;
    if (!ref) return;
    rowsAhead.hover = row;
    clearTimeout(rowsAhead.hoverTimer);
    rowsAhead.hoverTimer = setTimeout(() => { if (rowsAhead.hover === row) rowAhead(ref, true); }, HOVER_MS);
  });

  // The first frame of a chat came (frame() of openConversation): the launch is waiting for it (placeFirstFrame).
  let onFramed = null;
  let openedOnce = false;   // a chat was opened in this page already (the recorder of speed)
  async function openConversation(id, opts) {
    // Leaving a conversation mid-answer does not cut the answer (Gennady, 2026-11-16: «нужно,
    // чтобы всегда отвечала»): the page stops showing it, the server writes it to its end, and
    // the chat shows it whole when opened again. No question asked: nothing is lost.
    if (WcThread.isStreaming()) leaveStream();
    refreshPublished(id);
    // Уход из беседы (решение владельца 2026-09-09, docs/spec/30-voice.md):
    // открыли ДРУГУЮ беседу — живой разговор кончился, микрофон закрыт. Именно
    // другую: повторный выбор той же строки уходом не считается. Дожидаемся ДО
    // загрузки: stop() дописывает последний обмен в память беседы, и лента
    // новой не должна рисоваться поверх ещё живого разговора.
    if (id !== state.conversationId) await endVoiceOnLeave('open-chat');
    if (!(opts && opts.wanted)) stopSectionOpening();
    // A chat of a section may come with everything already (opts.loaded: the item the section
    // holds or has just read, lex_chat_open): then nothing is asked of the server here.
    const loaded = opts && opts.loaded;
    // The recorder of speed (LexBusy.speed): the press → the messages of the chat on the screen → fresh from the server. The
    // press by the clock of the watcher of presses: it may have been made in another frame (the panel), and a chat of a person
    // or an order comes here after its reading. No press — the first chat of this page is its start, any other its own doing.
    const sp = (!(opts && opts.again) && id !== state.conversationId && global.LexBusy && global.LexBusy.speed)
      ? global.LexBusy.speed.act('open_chat', { at: global.LexMotionWatch ? global.LexMotionWatch.pressAt(id) : null, fromInput: true, by: openedOnce ? 'self' : 'start' }) : null;
    if (sp) openedOnce = true;
    const mine = ++openSeq;
    const current = () => openSeq === mine && !(opts && opts.wanted && !opts.wanted());
    // The chat stands on the screen: the first frame of it, from the copy or from the answer.
    let stood = false;
    // Read anew where it stands (a signal of its answers): the chat is on the screen already — its arrow back, its field
    // and the main page under it stay as they are (before 26.11.2026 a word that came cleared the arrow back).
    const reread = !!(opts && opts.again) && state.conversationId === id && !sectionOn;
    // The frame of the chat: the field, the arrow back, the head (the name of a person's chat) — known at the press.
    let framed = false;
    const frame = () => {
      if (framed) return;
      framed = true;
      if (pressLadder) { pressLadder.stop(); pressLadder = null; }
      if (!reread) {
        // The field is this chat's from now: the last chat's words go to its draft, this one's come.
        takeField(id);
        // The visit of THIS chat began a moment ago (beginVisitFrom ended the last one): leaving the last chat is not its
        // end. Before 02.12.2026 it was — the visit just begun was written as ended, on the same row as the press's own
        // taking, and the line «N new messages» went with it.
        const own = visit && visit.key === id ? visit : null;
        if (own) visit = null;
        leaveSection();
        if (own && !visit) visit = own;
        // Another chat stands: the screen «Ждёт тебя» over the reading of its feed goes with the old one (waitingSync).
        if (id !== EM_QUESTIONS_KEY) waitingLoad = false;
        modelAwaited = null;
        state.conversationId = id;
        refreshTextModelLabel();
        // The list of the panel kept stale on a wide window (convsStale) may lack this chat: its name in the head comes
        // from it, so it is read now.
        if (convsStale && !state.conversations.some((c) => c.id === id)) { convsStale = false; refreshConversations(); }
        paintHome();
        if (opts && opts.back) sectionBack.cameFrom(opts.back);
      }
      if (opts && opts.profi) enterProfiChat(opts.profi);
      // Pressed in a block of the board a moment ago: the chat stands inside that block (wc-board-chat.js took). Asked once
      // the chat is the window's own (its key, its order or agent: openPlace reads them) — asked before, as till 02.12.2026,
      // it found no place and the chat stayed in the whole window.
      if (!reread && boardChat) boardChat.took(id);
      WcSidebar.setActive(id);
      WcSidebar.close();
      // The launch waits for this frame (placeFirstFrame): the skeleton of the launch goes over the chat itself.
      if (onFramed) { const f = onFramed; onFramed = null; f(); }
    };
    const stand = (r, again, kept) => {
      frame();
      if (opts && opts.profi) opts.profi.words = monitorWords(r.turns);
      paintConversation(r, Object.assign({}, opts, again ? { keepPlace: true } : {}, kept ? { kept: true } : {}));
      if (sp) { if (kept) sp.visible(); else sp.fresh(true, copy ? 'copy, then server' : (loaded ? 'held' : 'server')); }
      syncTitle();
      syncAttachment();
      paintAddressee();
      // The chat stands on the screen by a press: its dot and number go now, on every list, not when the server answers
      // (its write follows the paint: takeVisitSoon). A frame whose tile is not on the screen, or a chat nobody pressed,
      // reads nothing (seenHere).
      if (!stood && !reread && !(opts && opts.again) && onScreenNow()) readHere(id, true);
      stood = true;
    };
    // No copy on this device: the frame of the new chat stands in the frame of the press, its feed is empty, and the
    // ladder of loading climbs over it (lex-skeleton.js, В7.87): nothing for 150 ms (the lane of a chat), then the skeleton of the bubbles,
    // the word of the head at 3 s, the empty state with Retry at 10 s or at an error. The old chat does not stand on.
    let wait = null;
    const climb = () => {
      if (wait || stood || answered || reread || loaded || (opts && opts.again) || !current() || !global.LexSkeleton) return;
      frame();
      WcThread.clear();
      const empty = document.getElementById('wc-empty');
      if (empty) empty.hidden = true;
      syncTitle();
      paintAddressee();
      const turns = document.getElementById('wc-turns');
      wait = global.LexSkeleton.ladder(turns, {
        skeletonAt: global.LexSkeleton.LADDER.CHAT_SKELETON_MS,
        skeleton: () => chatSkeleton(!!(opts && opts.profi)),
        retry: () => { if (wait) wait.stop(); openConversation(id, Object.assign({}, opts, { again: false })).catch(() => {}); },
      });
    };
    let answer;
    let answered = false;
    let copy = null;
    // the visit begun beside the copy (an incoming chat): the server's frame waits for the same one
    let visitAsk = null;
    // the opening is over (openWait.done): the server's chat painted, or no answer
    let settleOpen = () => {};
    if (loaded) {
      answer = WcBus.call('WC_ADOPT_CONVERSATION', { id, conversation: loaded.conversation, money: loaded.money, marks: loaded.marks });
    } else {
      // An ordinary chat: the copy this device kept goes on the screen at once (lex-reads.js),
      // and the server's answer takes its place. The person's next turn waits for the answer
      // (openWait in send): its context is the server's, not the copy's.
      answer = WcBus.call('WC_LOAD_CONVERSATION', { id });
      answer.then(() => { answered = true; }, () => { answered = true; });
      // done — the server's chat is PAINTED (12.12.2026), not only come: a turn sent the moment it came went before the
      // paint of the opening, and the paint drew the server's chat without it — the bubble went from the screen.
      const ow = { id, in: false, done: null };
      ow.done = new Promise((res) => { settleOpen = (ok) => { settleOpen = () => {}; ow.in = true; res(!!ok); }; });
      answer.then(() => setTimeout(() => settleOpen(true), 4000), () => settleOpen(false));
      openWait = ow;
      // The chat read anew where it stands (opts.again: a signal of its answers): the screen is newer
      // than any copy — an answer just ended stands whole on it, its copy still holds it cut — so the
      // copy is not drawn over it; the server's answer repaints it in its place.
      // A service chat or a feed (the bot's, a feed of Extended Mind — messages come there without him; a chat of a person
      // or an order comes with its item and its moment, loaded): its visit — the moment it was last
      // open, from the opening's one «seen» — is asked beside the copy and waited for at most 0.3 s, so the copy's frame
      // stands with its days and «N new messages» under the head (14.12.2026; before, the copy drew it at its end with no
      // line and the server's frame moved it up to the line). The same one write, only earlier; a slower one — as before.
      const feedish = isServiceKey(id) || (!!global.LexChatProfile && ['feed', 'questions'].includes(global.LexChatProfile.kindOfKey(id)));
      if (!(opts && opts.again) && feedish) visitAsk = beginVisit(id);
      const visitFirst = visitAsk ? Promise.race([visitAsk.catch(() => {}), new Promise((res) => setTimeout(res, 300))]) : null;
      if (!(opts && opts.again)) copy = await Promise.race([
        // The copy with its steps (14.12.2026): the first frame stands whole — words, price, sources, «N шагов».
        Promise.all([WcBus.call('WC_LOAD_CONVERSATION', { id, kept: true }).catch(() => null), WcHistory.stepsKept(id), visitFirst])
          .then(([c, steps]) => { if (c && steps) WcThread.seedSteps(steps); return c; }),
        answer.then(() => null, () => null),
      ]);
      if (copy && copy.ok && current()) {
        stand(copy, false, true);
        // The chat stood from the copy: the update behind it is no wait of the press (lex-busy.js, В7.74).
        if (global.LexBusy) global.LexBusy.settle();
      } else {
        copy = null;
        climb();
      }
    }
    const again = reread || (!!(opts && opts.again) && state.conversationId === id);
    let r;
    // The ladder's end: a failed answer shows the empty state where the feed is missing (no red line); a chat left
    // meanwhile takes the ladder away.
    const gone = () => { if (wait) wait.stop(); };
    let deferred = false;
    try {
    try {
      r = await answer;
    } catch (err) {
      if (sp) sp.fail('error');
      if (wait && current()) { wait.fail(); return; }
      gone();
      if (current()) toast((copy ? 'The chat is shown as it was the last time: ' : 'Could not open the chat: ') + (err && err.message), { error: true });
      return;
    }
    if (!r || !r.ok) {
      if (sp) sp.fail('not ok');
      if (wait && current()) { wait.fail(); return; }
      gone();
      if (current() && !copy) toast('The chat did not open', { error: true });
      return;
    }
    if (isServiceKey(id) && !(r.turns || []).length) r.turns = await botTurnsBefore();
    if (!current()) { if (sp) sp.fail('left'); gone(); return; }
    // The server's frame stands with the steps of its answers (14.12.2026): a chat of a section from the copy of its
    // steps; a chat of Lex reads the ones neither the screen nor the copy knows beside its visit, at most 0.6 s.
    const steps = loaded ? WcHistory.stepsKept(id).then((m) => WcThread.seedSteps(m)) : stepsFirst(id, r.turns, 600);
    if (loaded) beginVisitFrom(id, loaded.since);
    else await (visitAsk || beginVisit(id));
    await steps;
    if (!current()) { gone(); return; }
    // A chat that came with its item (read only) is taken once it stands painted: one write.
    const taken = () => { if (loaded && !reread) takeVisitSoon(id); };
    // The answer is the copy, unchanged: what stands is right as it is — unless it has an answer the
    // server writes now, which the copy never draws as the stream, or a development task still running,
    // whose Stop the copy never draws either (LexMessage.devTaskRunning).
    if (copy && JSON.stringify(copy.turns) === JSON.stringify(r.turns) && !incomingOpts()
      && !r.turns.some((t) => t && t.live && t.opId)
      && !(global.LexMessage && LexMessage.devTaskRunning && LexMessage.devTaskRunning(r.turns))) {
      if (r.money && global.LexChatMoney) WcThread.paintMoney(global.LexChatMoney.normalize(r.money));
      if (sp) sp.fresh(true, 'copy was fresh');
      return;
    }
    if (wait) { deferred = true; wait.done(() => { if (current()) { stand(r, false); taken(); } settleOpen(true); }); return; }
    stand(r, !!copy || again);
    taken();
    } finally { if (!deferred) settleOpen(!!(r && r.ok)); }
  }

  // The steps of the answers of a chat of Lex that neither the screen nor the copy knows, read before its server's frame
  // (14.12.2026, «без догрузки»): one call, kept into the chat's copy, at most `ms` — a slower answer is drawn as before.
  function stepsFirst(id, turns, ms) {
    const kind = global.LexChatProfile ? global.LexChatProfile.kindOfKey(id) : 'main';
    if (kind !== 'main' || isServiceKey(id) || WcHistory.isEmFeedKey(id)) return null;
    const uids = (turns || []).filter((t) => t && t.role === 'assistant' && t.uid && !(t.live && t.opId)
      && t.origin !== 'voice' && t.origin !== 'news' && !WcThread.stepsKnown(t.uid)).map((t) => t.uid).slice(0, 200);
    if (!uids.length) return null;
    const read = WcHistory.turnStepsOf(id, uids).then((got) => {
      if (!got || typeof got !== 'object') return;
      WcHistory.keepSteps(id, uids, got);
      WcThread.seedSteps(Object.fromEntries(uids.map((u) => [u, Array.isArray(got[u]) ? got[u] : []])));
    }).catch(() => {});
    return Promise.race([read, new Promise((res) => setTimeout(res, ms))]);
  }

  // The bot's words on a server before profi_bot_turns.sql (its chat has no turns there): read from its table
  // (profi_bot_chat, the same answer before and after) and drawn as the turns of the chat would be — one cell, one feed.
  async function botTurnsBefore() {
    try {
      const b = await newsRpc('profi_bot_chat', { p_limit: 200 });
      return ((b && b.messages) || []).map((m) => ({ role: 'assistant', origin: 'profi_bot', uid: `bot:${m.id}`,
        text: String(m.text || ''), authoredAt: m.at || null }));
    } catch (err) {
      console.warn('[wc] bot chat:', err && err.message);
      return [];
    }
  }
  // The bot's chat opens as any chat, over the main page (its line under New orders, a notification of «Alerts», the place
  // the Mac app kept): the arrow leads back to the main page.
  async function openBotChat(wanted) {
    await openConversation(BOT_KEY, { wanted, back: flow.hasPeople ? mainTarget() : undefined });
  }

  // ── The database's signals (2026-11-13) ─────────────────────────────────
  // One channel for the page (lex-account-events.js): the database tells it at once that
  // something of the account changed (supabase/migrations/account_signals.sql). The sections,
  // an open feed of Extended Mind, an order chat, the marks under an answer, the price under
  // an answer, the balance and a top-up read again at its signals and once when it opens
  // again after a break; nothing on this page asks the server on a timer whether there is
  // something new (Gennady, 2026-11-13). The channel opens with the app (enterApp).
  // A frame of a tile follows the page's one channel (wc-board-live.js): one socket for the whole board.
  // Every signal heard moves the epoch of the readings in flight (newsRpc): a reading after it is never joined to one before.
  let signalEpoch = 0;
  const signals = embed && global.LexAccountEvents.createRelay ? global.LexAccountEvents.createRelay({
    connect: (onMessage, onGone) => embed.channel(global)((m) => { if (m && m.type === 'signal') signalEpoch += 1; onMessage(m); }, onGone),
    log: (...a) => console.log('[wc] signals (tile):', ...a),
  }) : global.LexAccountEvents.create({
    url: WcAuth.supabaseUrl(),
    key: WcAuth.anonKey(),
    token: () => WcAuth.validToken(),
    log: (...a) => console.log('[wc] signals:', ...a),
  });
  global.WcSignals = signals;
  if (typeof signals.onAny === 'function') signals.onAny(() => { signalEpoch += 1; });
  signals.onLive(() => { signalEpoch += 1; });
  // The heavy readers of the lists (Flow and its one read of lex_flow, the board «Today», the lists of the board) hear the
  // channel through this: the signals of 400 ms make one read (29.11.2026 — one new message gave chats, unread and folders,
  // and each read everything on its own). The followers of a chat, the money and the drafts hear it at once.
  const SETTLE_MS = 400;
  // ── The window's own echo (02.12.2026, docs/spec/20-chat.md «Чаты на доске», «Своё эхо») ──
  // A write of this window that the base names in its signals (WcHistory.echoId: «seen», a text sent to a client) is shown
  // by the window itself: the frame that wrote reads its own chat, the page marks the line read or puts the text sent into
  // it. Its echo wakes no list and no section here — only what came from elsewhere does. After such a write the server's
  // own steps follow it for a few seconds (the monitor took the text, sent it, the message landed — 02.12.2026: four
  // waves 1.2 s apart): the heavy readers wait then until the signals stop for OWN_QUIET_MS (never longer than
  // OWN_MAX_MS) and read once.
  const OWN_MS = 6000;
  const OWN_QUIET_MS = 1500;
  const OWN_MAX_MS = 4000;
  let ownUntil = 0;
  let sentUntil = 0;
  const ownEcho = (sig) => !!(sig && sig.payload && sig.payload.echo && sig.payload.echo === WcHistory.echoId());
  // The chat of the visit changed after its opening's write: its leave writes «seen» again (endVisit). A signal about
  // another chat, or this window's own echo, changes nothing of it; a signal that names no chat may be about it.
  // unlooked — it changed while nobody looked at the window (inUse): the leave of the chat reads nothing of it until the
  // person is back and the report of the screen took it (reportPresence).
  const visitTouched = (event, payload) => {
    const v = visit;
    if (!v || (v.dirty && v.unlooked) || ownEcho({ payload })) return;
    const p = payload || {};
    const named = String(p.chat || p.chatKey || p.from || '');
    if (!(event === 'profi' ? v.key.startsWith('__lex_profi__') || isServiceKey(v.key) : (!named || named === v.key))) return;
    if (!inUse()) { v.unlooked = true; whenUsed(() => { v.unlooked = false; }); }
    if (v.clean) v.dirty = true;
  };
  for (const ev of ['chats', 'chat', 'folders', 'profi', 'em']) signals.on(ev, (payload) => visitTouched(ev, payload));
  // The status dots of the lines (В7.136): where Lex writes an answer now, from the signal «chat» every window hears
  // already; a chat silent past the server's own deadline has its fate read once (lex_op_state).
  if (global.LexSection && global.LexSection.hearChat) {
    signals.on('chat', (payload) => global.LexSection.hearChat(payload));
    if (global.LexSection.setLiveFate) global.LexSection.setLiveFate((op) => WcHistory.opState(op));
  }
  signals.onLive((on, info) => { if (on && !(info && info.caughtUp) && visit) visit.dirty = true; });
  // (the relay of a frame of a tile has no onAny: a frame reads no list of the page)
  if (typeof signals.onAny === 'function') signals.onAny((event, payload) => {
    if (!ownEcho({ payload })) return;
    ownUntil = Date.now() + OWN_MS;
    // The line of a chat read here: not bold, no number — at once, on every list of the page.
    if (!embed && event === 'chats' && payload && payload.chat) readHere(String(payload.chat));
  });
  // The entry of the section a chat's unread counts under (lex_unread_section of the server, unread_counts.sql); null —
  // not known here (the next answer of the numbers says it).
  function unreadSectionOf(key, line) {
    const k = String(key || '');
    if (k === '__lex_profi_orders__' || k === BOT_KEY || k.startsWith('__lex_profi__') || k.startsWith('__lex_profi_order_')) return 'profi';
    if (k === '__lex_em_intake__' || k === '__lex_em_request__') return 'em';
    // the kind of a key is the table's (composer-box.json, LexChatProfile), not a pattern of its own
    if (global.LexChatProfile && global.LexChatProfile.kindOfKey(k) === 'questions') return 'questions';
    if (k === '__lex_calendar__') return 'calendar';
    if (k.startsWith('__lex_news')) return null;
    if (k.startsWith('__lex_folder__')) {
      if (line && (line.kind === 'agent' || line.agent)) return 'agents';
      if (line && (line.source === 'profi' || line.order)) return 'profi';
      return line && line.folder ? `folder:${line.folder}` : null;
    }
    return 'chats';
  }
  // The chat is read HERE, at once, on every list of the page (docs/spec/21-chat-canvas.md, «Одно «прочитано»»): its
  // number and dot, its share of its section's entry and of the icon in the Dock; the answers of the server that left
  // before its «seen» was written do not put it back (LexSection.holdRead). again — a new opening (its write is to come);
  // without — the echo of a write done already. A frame tells the page (the lists are the page's).
  function readHere(key, again) {
    if (!key) return;
    if (embed) { try { embed.said(global, 'read', { key, phase: again ? 'open' : 'echo' }); } catch (_) { /* the host is going */ } return; }
    try {
      const S = global.LexSection;
      const l = rowLine({ chatKey: key });
      const section = unreadSectionOf(key, l);
      const took = S.holdRead ? S.holdRead(key, { order: l && l.order != null ? l.order : null, section, byMessage: section === 'questions' || section === 'calendar', again: !!again }) : { n: 0 };
      // A dot is news (Gennady 15.12.2026, 17:45): the opening takes the dot of the model's word too, the yellow as the blue —
      // the server reads it with the opening (server_config.answer_read_by_scroll off, answer_read_on_open.sql).
      if (again && S.readAnswer) S.readAnswer(key);
      // the Dock loses the chat's share of the icon (badge_chats): a chat whose notifications did not come takes nothing
      if (took.badge > 0 && shellBadgeSaid != null) shellBadge(Math.max(0, shellBadgeSaid - took.badge));
      flow.markLocal(key, { read: true });
      flow.repaintChips();
      paintFlowDot();
      if (lists) lists.numbers();
      cards.markRead(key);
      const c = state.conversations.find((x) => x && x.id === key);
      if (c && c.unread) { c.unread = false; WcSidebar.setItems(state.conversations, state.conversationId, { error: state.convsError, done: state.convsDone }); }
      // The server hears where the device is once the chat's own «seen» is written (readSettled), not at the next tick (3 s):
      // its notifications of this chat go too. Not before it (10.12.2026, notice-open): a presence that reached the base first
      // read the chat itself and its `unread` (no echo) made the window read the numbers a second time.
    } catch (e) { console.warn('[wc] read here:', e && e.message); }
  }
  // The answer of the model read by Gennady's first action in the chat after it, «down» or his own word (answer_read_by_scroll.sql,
  // Gennady 08.12.2026): the opening and the presence never read it. The blue dot goes here at once, on every list of the
  // page (a frame tells the page); the one write tells the server and, by its signal, the other devices.
  function answerRead(key) {
    if (!key) return;
    // a task chat of an agent: the base hears the read at the same moment (its read_at, brain.agent_chat_read; Gennady
    // 08.12.2026 — the opening and a tile on the screen no longer read it)
    if (profiChat && isAgentChat(profiChat) && profiChat.data && profiChat.data.chatKey === key) agentRead(key);
    answerSaid(key, 'answer');
    newsRpc('lex_chat_read_answer', { p_chat_key: key })
      .then(() => answerSaid(key, 'answer-done'), (err) => { console.warn('[wc] answer read:', err && err.message); answerSaid(key, 'answer-failed'); });
  }
  function answerSaid(key, phase) {
    if (embed) { try { embed.said(global, 'read', { key, phase }); } catch (_) { /* the host is going */ } return; }
    const S = global.LexSection;
    if (!S || !S.readAnswer) return;
    if (phase === 'answer') S.readAnswer(key); else S.answerDone(key, phase === 'answer-done');
  }
  // The chat on the screen waits for his action to read an answer of the model (wc-thread.js answerCheck): every chat where
  // the model answers — a chat of Lex, of a person, of a group, of an order, of an agent; not a feed, the questions, the news or the
  // service chat of Profi.ru. unread — its last answer was not read when it opened (the server's lex_unread.lex). A frame
  // of a tile reads no numbers (readUnread): it asks the page's (07.12.2026: a tile opened with an unread answer showed its
  // end, the frame's own LexSection knew nothing), and the page tells its tiles when the numbers come (answersAgain).
  function answerChat() {
    const key = state.conversationId;
    if (!key || isServiceKey(key)) return null;
    const kind = global.LexChatProfile ? global.LexChatProfile.kindOfKey(key) : null;
    if (kind === 'feed' || kind === 'questions' || kind === 'news') return null;
    let S = global.LexSection;
    if (embed) { try { if (global.parent !== global && global.parent.LexSection) S = global.parent.LexSection; } catch (_) { /* another origin */ } }
    // a task chat of an agent: the words of its agent are read the same way
    const agent = !!(profiChat && isAgentChat(profiChat) && profiChat.data && profiChat.data.chatKey === key);
    return { key: String(key), unread: !!(S && S.lexLast && S.lexLast(key)), agent };
  }
  // The write of «seen» of a chat read here is done (or failed): the next answer of the numbers is the server's again; it is
  // asked now, so the entries of the sections and the icon stand as the server counts them.
  function readSettled(key, ok) {
    if (embed) { try { embed.said(global, 'read', { key, phase: ok ? 'done' : 'failed' }); } catch (_) { /* the host is going */ } return; }
    const S = global.LexSection;
    if (S && S.readDone) { if (ok) S.readDone(key); else S.readFailed(key); }
    readUnread();
    setTimeout(reportPresence, 0);
  }
  // A text sent from this window to a person (an order chat, a chat of the folders): its line in the lists at once; the other
  // tiles of the same chat read it (the frame that sent reads its own).
  function tellSent(key, text, from) {
    if (!key) return;
    // The window sent (or a frame of it did): the server's waves of this text follow for a few seconds (sentWaves).
    sentUntil = Date.now() + OWN_MS;
    if (embed) { try { embed.said(global, 'sent', { key, text: text ? String(text) : null }); } catch (_) { /* the page is going */ } return; }
    // text null — a text at a time: no line yet, the tiles of the chat read their boxes
    if (text) { try { flow.markLocal(key, { sent: text }); } catch (_) { /* no lists */ } }
    if (boardLive) boardLive.each((f) => {
      if (f.slot === from || f.stands !== key || !f.ready) return;
      const app = boardLive.appOf(f);
      try { if (app && app.embedChanged) app.embedChanged(key); } catch (_) { /* the frame is going */ }
    });
  }
  const owning = () => Date.now() < ownUntil;
  // A text sent from this window (a frame of the board tells the page, tellSent): the base answers it in waves with no
  // echo — `folders` at once, at 0.2 s and when the relay takes it (0.5–0.8 s), the message itself at ~1 s, «delivered» at
  // 2–3.6 s (the live journal of 04.12.2026). Every wave read the chat, the board and Flow again: one send — seven reads of
  // the chat, two of `today`. While they come, the heavy readers wait for their end as after an echo (OWN_QUIET_MS), and
  // the chat sent from reads once when the message has landed and once at «delivered» (SENT_QUIET_MS).
  const sending = () => Date.now() < sentUntil;
  const SENT_QUIET_MS = 1000;
  // Nobody sees this window (hidden: the Mac app behind another app, a window of a space under the main one) or this
  // frame (its tile is off the screen): the lists and the sections read nothing then — their signals wait, and one
  // reading follows when the window or the tile is seen again (lex-account-events.js, opts.away). The numbers of the
  // unread (the icon of the app), the money, the drafts and the dictation hear the channel as before.
  const unseen = () => document.visibilityState === 'hidden' || (embed && !embedOn);
  const seenAgain = () => { if (!unseen() && global.LexAccountEvents.back) global.LexAccountEvents.back(); };
  document.addEventListener('visibilitychange', seenAgain);
  const quietSignals = Object.assign(Object.create(signals), {
    follow: (events, run, opts) => signals.follow(events, run, Object.assign({
      away: unseen,
      // trail: a signal that comes while the reading waits moves it to SETTLE_MS after that signal (never later than
      // OWN_MAX_MS after the first): a run of signals 0.1–0.4 s apart is one reading, not one each 400 ms
      settle: () => (owning() || sending() ? OWN_QUIET_MS : SETTLE_MS), trail: true, maxWait: OWN_MAX_MS, drop: ownEcho,
    }, opts || {})),
  });
  // The sections hear every signal at once, as before, but not the echo. After the window's own write, a window with no
  // order chat of its own open (the board: the chats stand in frames) reads the lists of its sections once, as the heavy
  // readers do; the chat open in a window reads its boxes at once (the frames never own a write: their echo is the page's).
  const echoFree = Object.assign(Object.create(signals), {
    follow: (events, run, opts) => signals.follow(events, run, Object.assign({
      away: unseen,
      drop: ownEcho, settle: () => (sending() ? SENT_QUIET_MS : owning() && !profiChat ? OWN_QUIET_MS : 0), trail: () => owning() || sending(), maxWait: OWN_MAX_MS,
    }, opts || {})),
  });

  // ── Деньги беседы ───────────────────────────────────────────────────────
  // Всё, что лента знает о деньгах, приходит с сервера (list_chat_money):
  // цена под репликой по готовому уиду и итог беседы. После платного события
  // деньги перечитываются (lex-chat-money.js) по сигналам базы, пока строка
  // расхода не доехала. Смена беседы начинает новую эпоху: ответ для прежней
  // беседы на экран не попадёт.
  const turnUids = new Map();
  let moneyEpoch = 0;
  // Беседа, о сообщениях в пути которой база уже спрошена при открытии.
  let brainAsked = null;
  const moneyRefresher = global.LexChatMoney ? global.LexChatMoney.createRefresher({
    load: async () => {
      const ep = moneyEpoch;
      const r = await WcBus.call('WC_CHAT_MONEY', {}).catch(() => null);
      return (ep === moneyEpoch && r && r.ok) ? r.body : null;
    },
    apply: (_key, money) => {
      WcThread.paintMoney(money);
      // Once per open chat the queue of the database itself is asked about a message on its
      // way; after that its state comes with the signal «marks» (brainLook below), never by a timer.
      if (brainAsked !== state.conversationId) { brainAsked = state.conversationId; brainLook.now(); }
    },
    currentKey: () => 'open:' + moneyEpoch,
    signals,
    chatKey: () => state.conversationId,
  }) : null;
  function requestMoney(r) {
    if (moneyRefresher) moneyRefresher.request(Object.assign({ key: 'open:' + moneyEpoch }, r || {}));
  }
  // ── Согласие Геннадия в чатах с базой (supabase/migrations/brain_consent.sql) ──
  // «Да» под ответом отправляет «Да» следующим сообщением — то же «да» словами, что
  // просит база. «Отменить» отменяет сообщение в очереди базы (llm-proxy, brain-action).
  // Ушло ли сообщение, говорит сама база: каждая смена задачи в её очереди приходит лентой
  // Extended Mind, сервер ставит состояние пометки, и база шлёт сигнал «marks» — страница
  // перечитывает пометки беседы (lex_chat_marks).
  // С 20.11.2026 сообщение человеку, которое подготовила модель, стоит под ответом окошком
  // (lex-draft-box.js, В7.51): долгое нажатие отправляет, Edit меняет текст, Cancel снимает
  // ждущее. Каждое действие — один вызов brain-action с видом пометки окошка; ответ несёт список
  // пометок беседы целиком и ложится на экран сразу. Пока окошко в пути (отправляется, ждёт, идёт;
  // и старая пометка send в ждёт и идёт), каждая смена его задачи приходит сигналом «marks»; по
  // таймеру очередь базы не спрашивается (решение Геннадия 21.11.2026). Сама очередь — один раз при
  // открытии беседы и после обрыва канала (LexDraftBox.look); неудавшееся чтение повторяется по
  // лесенке разделов (LexSection.AGAIN_MS). Черновик, который ждёт долгого нажатия, не спрашивается.
  function applyBrainMarks(list) {
    if (!Array.isArray(list)) return;
    if (global.LexDraftBox && global.LexDraftBox.sameMarks(WcThread.brainMarks(), list)) return;
    WcThread.setBrainMarks(list);
  }
  const brainLook = global.LexDraftBox ? global.LexDraftBox.look({
    open: () => !!state.conversationId,
    alive: () => global.LexDraftBox.aliveIn(WcThread.brainMarks()),
    ask: async () => {
      const key = state.conversationId;
      if (!key) return;
      const r = await newsPost('brain-action', { op: 'status', chatKey: key });
      if (state.conversationId === key && r) applyBrainMarks(r.marks);
    },
  }) : { now() {}, stop() {} };
  // The marks of the open chat, read when the signal «marks» names it.
  async function readBrainMarks() {
    const key = state.conversationId;
    if (!key) return;
    const marks = await newsRpc('lex_chat_marks', { p_chat_key: key });
    if (state.conversationId === key) applyBrainMarks(marks);
  }
  signals.follow(['marks'], (signal) => {
    const key = state.conversationId;
    if (!key) return;
    if (!signal) { brainLook.now(); return; }
    if (!signal.payload || signal.payload.chat !== key) return;
    brainLook.now(readBrainMarks);
  });
  // Один вызов окошка: тот же brain-action, что у «Отменить», с видом пометки окошка. Ответ сервера —
  // как есть ({ ok, state, text, busy, marks }); не дошли до сервера — Error с причиной. Список пометок
  // ответа чужой беседы на экран не попадает.
  async function draftCall(body) {
    const key = state.conversationId;
    const r = await newsPost('brain-action', Object.assign({ chatKey: key }, body));
    if (!r) throw new Error('No answer.');
    return state.conversationId === key ? r : Object.assign({}, r, { marks: null });
  }
  // The windows of the base go by the one door of a message to a person (LexDraftBox.door, its kind 'brain'): the
  // same answer, errors and repeat on no answer as a box of an order chat or of a chat of the folders.
  const brainDoor = global.LexDraftBox && global.LexChatProfile
    ? global.LexDraftBox.door({ profile: global.LexChatProfile.profileOfKind('main'), brain: draftCall }) : null;
  const draftBoxes = brainDoor ? global.LexDraftBox.create({
    send: (m) => brainDoor.send(m),
    text: (m, text) => brainDoor.text(m, text),
    cancel: (m) => brainDoor.cancel(m),
    at: (m, when) => brainDoor.at(m, when),
    now: (m) => brainDoor.now(m),
    quote: (m, q) => brainDoor.quote(m, q),
    pickQuote: (m) => pickCardQuote(m),
    openQuote: (m) => {
      const d = m.data;
      openLexLink(d.order ? `order/${d.order}` : `chat/${d.ref}`, d.quote.uid).catch((e) => console.warn('[wc] the quote of a card:', e && e.message));
    },
    io: global.LexFileAttach && global.LexFileAttach.webIo,
    apply: applyBrainMarks,
    copy: (text) => copyText(text),
  }) : null;
  // «Reply to…» and «Edit quote» of a card of the main chat or of an agent (В7.172, 30.12.2026): the messages are of the chat the
  // card is FOR (data.chat, data.order — lex_card_data), never of the one on the screen. The press only reads: folder_item and
  // profi_item without the moment of a visit — nothing becomes read there. A card that waits for its time stays in its messenger.
  const CARD_MESSAGES = 60;
  function pickCardQuote(m) {
    const d = m.data || {};
    const chat = global.LexProfi.createChat({ folder: !d.order, order: d.order || null, rpc: newsRpc, copy: copyText,
      sheet: (o) => WcUI.sheet('wc-msg-sheet', o.title, [o.body], o.onClose) });
    const read = (d.order ? newsRpc('profi_item', { p_order: d.order }) : newsRpc('folder_item', { p_chat_key: d.chat, p_limit: CARD_MESSAGES }))
      .then((data) => {
        const rows = data && data.chat && data.chat.conversation && data.chat.conversation.turns;
        if (!Array.isArray(rows)) throw new Error('no messages in the answer');
        return { data, turns: rows.map((r) => WcHistory.turnOf(r)) };
      });
    return chat.pickQuote({ quote: d.quote || null }, { read, only: m.state === 'ждёт' ? [d.channel] : ['telegram', 'whatsapp', 'max'] });
  }
  // The cards of the tasks the model gave an agent (marks task:<n>, LexTurnWork.taskCards, В7.104): the state of each task
  // is the line of its chat in the folder of its agent — the same read as the section «Agents» (lex_agent_chats, with its
  // archive) — and it follows the same signal «folders»; the channel back reads the working ones once. No timer.
  const taskCards = global.LexTurnWork && global.LexTurnWork.taskCards ? global.LexTurnWork.taskCards({
    read: async (agent) => {
      const [chats, arch] = await Promise.all([newsRpc('lex_agent_chats', { p_agent: agent }),
        newsRpc('lex_agent_archived', { p_agent: agent }).catch(() => null)]);
      return [...(Array.isArray(chats) ? chats : []), ...(Array.isArray(arch) ? arch : [])];
    },
    open: (ref) => openLexLink(`chat/${ref}`),
  }) : null;
  if (taskCards) signals.follow(['folders'], (signal) => (state.conversationId ? taskCards.refresh(signal) : null));
  // The cards of what Lex did itself (marks cal:<id>, asg:<n>, LexTurnWork.deedCards, В7.106): «Отменить» is one call of
  // brain-action op «undo»; its answer carries the chat's marks, which go on the screen at once. Another device hears the
  // change by the signal «marks».
  const deedCards = global.LexTurnWork && global.LexTurnWork.deedCards ? global.LexTurnWork.deedCards({
    undo: (m) => draftCall({ op: 'undo', turnUid: m.uid, kind: m.kind }),
    apply: applyBrainMarks,
  }) : null;
  // The sources of the answers (mark sources, LexTurnWork.sources, В7.105): the row «N sources» under an answer and the
  // numbers in its words, whose press opens the list — heard on the feed.
  const answerSources = global.LexTurnWork && global.LexTurnWork.sources
    ? global.LexTurnWork.sources({ root: document }) : null;
  let draftChat = null;
  WcThread.setBrainHooks({
    onYes: () => { send('Да'); },
    onCancel: async (uid) => {
      const key = state.conversationId;
      const r = await newsPost('brain-action', { op: 'cancel', chatKey: key, turnUid: uid });
      if (state.conversationId === key && r) applyBrainMarks(r.marks);
      return r;
    },
    boxes: draftBoxes,
    tasks: taskCards,
    deeds: deedCards,
    sources: answerSources,
  });

  function resetMoney() {
    brainAsked = null;
    moneyEpoch++;
    brainLook.stop();
    // Слова, набранные в окошке, и его строки живут, пока открыта та же беседа: перерисовка ленты их не трогает.
    if (draftBoxes && draftChat !== state.conversationId) {
      draftBoxes.reset();
      if (taskCards) taskCards.reset();
      if (deedCards) deedCards.reset();
      if (answerSources) answerSources.reset();
      draftChat = state.conversationId;
    }
    if (moneyRefresher) moneyRefresher.cancel();
    WcThread.paintMoney(null);
  }

  // ── Sections ─────────────────────────────────────────────────────────────
  // A section is a frame of lex-section.js. Here is only where it stands on this page: it
  // takes the place of the thread and the composer, an item opens as an ordinary chat, and
  // the arrow in the top bar comes back. A section stays alive under the chat, so it comes
  // back at the same place. A new section is one more line in SECTIONS.
  // One reading in flight for the same question (04.12.2026, «Нормы на действие»): a reading asked again with the same
  // words while the first is on its way gets the first one's answer (a copy of it) — never across a signal of the base:
  // a reading asked after a signal asks anew, the one before it may not have what the signal is about (signalEpoch).
  // Writes, and readings that write (p_take, p_on_screen), always go.
  const READS_ONCE = new Set(['folder_item', 'profi_item', 'lex_missed_summary', 'lex_folder_turns', 'profi_feed', 'profi_home',
    'lex_flow', 'list_chat_money', 'lex_chat_marks', 'person_card', 'lex_em_feed_item', 'profi_bot_chat', 'list_news']);
  const readsInFlight = new Map();
  const readOnce = (name, args) => READS_ONCE.has(name) && !(args && (args.p_take === true || args.p_on_screen === true));
  // A write of this window moves the epoch too, when it goes and when it is settled (WcBus.watch): a reading asked after a
  // write began never takes the answer of one asked before it, nor one asked while it went (TanStack Query cancels and
  // invalidates its queries in flight at a mutation for the same reason). Only the calls known to read nothing move nothing.
  const BUS_READS = new Set(['WC_KEPT', 'WC_KEEP', 'WC_READ_AHEAD', 'WC_LOAD_CONVERSATION', 'WC_LIST_CONVERSATIONS',
    'WC_LIST_ARCHIVED', 'WC_HOME_LAYOUT', 'WC_TODAY', 'WC_LOOKED', 'WC_TEXT_MODEL']);
  if (typeof WcBus.watch === 'function') WcBus.watch((type, m) => {
    if (BUS_READS.has(type) || (type === 'WC_NEWS_RPC' && readOnce(m.name, m.args))) return;
    signalEpoch += 1;
  });
  const newsRpc = (name, args) => {
    if (!readOnce(name, args)) return WcBus.call('WC_NEWS_RPC', { name, args });
    let words;
    try { words = `${name}|${signalEpoch}|${JSON.stringify(args || {})}`; } catch (_) { return WcBus.call('WC_NEWS_RPC', { name, args }); }
    // a reading begun ahead for the screen that asks it now (readAhead): that screen takes it, once
    const pre = takeAhead(name, args);
    if (pre) return pre;
    const was = readsInFlight.get(words);
    // the one who joins gets its own copy, taken when the answer came — before the first asker could change it
    if (was) return was.copy.then((raw) => (raw === undefined ? was.p : JSON.parse(raw)));
    const p = WcBus.call('WC_NEWS_RPC', { name, args });
    const copy = p.then((v) => (v && typeof v === 'object' ? JSON.stringify(v) : undefined), () => undefined);
    handFresh(name, args, copy);
    readsInFlight.set(words, { p, copy });
    const done = () => { if (readsInFlight.get(words) && readsInFlight.get(words).p === p) readsInFlight.delete(words); };
    p.then(done, done);
    return p;
  };
  // A chat this window read ahead because its row changed (a message came) goes to its own frame too, when it stands in one
  // nobody sees (29.12.2026): pressed again, the chat is there with what came, not with what it showed when it was left —
  // before it read itself only once it was on the screen, and the message came 0.4 s after the chat.
  // Its row not on the screen (the list scrolled, folded) reads nothing: the window reads the chat itself then, once, a
  // moment after the signal about it. Not when the same chat is on the screen in another block: it reads itself there, and
  // the one nobody sees reads when it comes on the screen.
  const FRESH_WAIT_MS = 1500;
  const freshAt = new Map();   // chat → when a reading of it was handed over last
  const hiddenChat = (f) => f.ready && !f.shown && !f.held;
  if (!embed) signals.follow(['folders', 'profi'], (signal) => {
    if (!boardLive || !signal) return;
    const named = new Set((signal.all || [signal]).map((x) => String((x && x.payload && (x.payload.chatKey || x.payload.chat)) || '')).filter(Boolean));
    if (!named.size) return;
    const late = [];
    boardLive.each((f) => { if (f.ready && f.shown && f.stands) named.delete(f.stands); });
    boardLive.each((f) => { if (hiddenChat(f) && f.ref && named.has(f.stands) && Date.now() - (freshAt.get(f.stands) || 0) > FRESH_WAIT_MS) late.push(f.ref); });
    for (const ref of late) rowRead(ref).catch((e) => console.warn('[wc] a chat off the screen:', e && e.message));
  }, { away: unseen, settle: FRESH_WAIT_MS, drop: ownEcho });
  const CHAT_WHOLE = 40;   // a reading of fewer messages is the end of a chat for its tile, not the chat (lex-reads.js SHORT)
  function handFresh(name, args, copy) {
    if (embed || !boardLive || (name !== 'folder_item' && name !== 'profi_item')) return;
    const a = args || {};
    if (name === 'folder_item' && Number(a.p_limit) < CHAT_WHOLE) return;
    const mine = (f) => hiddenChat(f) && (name === 'folder_item' ? f.stands === String(a.p_chat_key || '')
      : !!(f.ref && f.ref.order != null && String(f.ref.order) === String(a.p_order)));
    let any = false;
    boardLive.each((f) => { if (mine(f)) any = true; });
    if (!any) return;
    copy.then((raw) => {
      if (raw === undefined) return;
      boardLive.each((f) => {
        const app = mine(f) ? boardLive.appOf(f) : null;
        if (!app || !app.embedFresh) return;
        freshAt.set(f.stands, Date.now());
        try { app.embedFresh(raw); } catch (_) { /* the frame is going */ }
      });
    });
  }
  // A reading begun ahead of the screen that will ask it (a click on a notification: New orders read while the window comes
  // up and the board is made ready, 09.12.2026): the readings of that screen with the same words take its answer — while
  // it is on its way or for AHEAD_KEEP_MS after it, and only in the epoch of the first of them (a reading after a signal or
  // a write asks the server anew).
  const AHEAD_KEEP_MS = 4000;
  const readsAhead = new Map();   // name|args → { p, copy, until }
  function readAhead(name, args) {
    let k;
    try { k = `${name}|${JSON.stringify(args || {})}`; } catch (_) { return newsRpc(name, args); }
    const was = readsAhead.get(k);
    if (was && Date.now() < was.until) return was.p;
    const p = newsRpc(name, args);
    const copy = p.then((v) => (v && typeof v === 'object' ? JSON.stringify(v) : undefined), () => undefined);
    const e = { p, copy, until: Date.now() + 60000 };
    readsAhead.set(k, e);
    const done = () => { e.until = Date.now() + AHEAD_KEEP_MS; setTimeout(() => { if (readsAhead.get(k) === e) readsAhead.delete(k); }, AHEAD_KEEP_MS); };
    p.then(done, () => { if (readsAhead.get(k) === e) readsAhead.delete(k); });
    return p;
  }
  function takeAhead(name, args) {
    if (!readsAhead.size) return null;
    let k;
    try { k = `${name}|${JSON.stringify(args || {})}`; } catch (_) { return null; }
    const e = readsAhead.get(k);
    if (!e) return null;
    // taken: the readings of that screen in the same epoch join it (as a reading in flight); a signal or a write after it —
    // the server is asked anew
    if (e.epoch == null) e.epoch = signalEpoch;
    if (Date.now() >= e.until || e.epoch !== signalEpoch) { readsAhead.delete(k); return null; }
    return e.copy.then((raw) => (raw === undefined ? e.p : JSON.parse(raw)));
  }
  const newsPost = (kind, body) => WcBus.call('WC_NEWS_POST', { kind, body });
  const copyText = (text) => navigator.clipboard.writeText(text).then(() => true, () => false);
  // ── What a screen shows: the copy on this device first (lex-reads.js) ──────
  // Every screen of this page shows the server's answers through read(): the copy this device
  // kept draws its first frame, after a restart too, and the server's answer takes its place.
  // The copies are written where the page calls the server (wc-history.js), for every name in
  // LexReads.KEPT, and nowhere else. readBus — the same for a read with a message of its own
  // (a chat, the list of chats, the balance): the message with «kept» answers from the copy.
  const kept = (name, args) => WcBus.call('WC_KEPT', { name, args }).catch(() => null);
  const keep = (name, args, value) => WcBus.call('WC_KEEP', { name, args, value }).catch(() => false);
  const read = (name, args, show, empty) => global.LexReads.twice(
    () => kept(name, args), () => newsRpc(name, args), show, empty);
  const readBus = (type, msg, show, empty) => global.LexReads.twice(
    () => WcBus.call(type, Object.assign({}, msg, { kept: true })).catch(() => null),
    () => WcBus.call(type, msg), show, empty);
  // The arrow in the top bar: one rule for every section, see lex-back.js.
  // Its floor: the board of the window, while something stands over it in the whole place (boardFloor).
  const sectionBack = global.LexBack.createBack(() => document.getElementById('wc-news-back'), () => boardFloor());
  // The corner of the bar (В7.76): the three lines, the arrow right of them.
  global.LexBack.corner(document.getElementById('wc-sidebar-open'), document.getElementById('wc-news-back'));
  // The pill of the connection (lex-busy.js, В7.74, 14.12.2026): one place for the whole window, under its bar.
  if (global.LexBusy && global.LexBusy.wordPlace) global.LexBusy.wordPlace(document.getElementById('wc-wait'));
  // The factory of the sections (wc-section-make.js): what a section needs of the window wherever it stands. Here is only the
  // page's own place: `build` below gives the arrow, the head in the bar of the window and where a chat opens on the page.
  const calendarCall = (sub, query, body) => WcBus.call('WC_CALENDAR', { sub, query: query || null, body: body || null });
  const sectionMake = global.WcSectionMake.create({
    signals: echoFree, rpc: newsRpc, post: newsPost, read, kept, keep,
    call: {
      agents: (body) => agentsCall(body),
      calendar: calendarCall,
      shopping: (body) => WcBus.call('WC_SHOPPING', { body: body || null }),
      docs: (sub, query, body) => WcBus.call('WC_DOCS', { sub, query, body }),
    },
    docs: {
      beacon: (body) => { WcBus.call('WC_DOCS_BEACON', { body }).catch(() => {}); return true; },
      upload: (file, opts) => WcBus.call('WC_DOCS_UPLOAD', { file, opts }),
      picture: (path) => global.WcAttach.url(null, path),
      // A window of a page (?window=doc) keeps its copies under keys of its own: the main window's last page, its open
      // branches and its unsaved page are not this window's to write.
      account: () => { try { const x = WcAuth.session(); const id = (x && x.user && x.user.id) || ''; return soloWin ? `${id}:window` : id; } catch (_) { return ''; } },
    },
    em: { get held() { return emHeld; }, idOf: (chatKey) => emIdOfKey.get(chatKey) },
    // The entry of Lex on a card of the calendar (В7.166): the word about the thing.
    askLex: (screen, mode) => askAboutScreen(screen, mode),
    // New orders on the screen, in the window or in a tile, reads its line (lex-profi.js feedRead)
    feedRead: () => newOrdersRead(),
    stands: (key) => chatStands(key),
    has: (id) => hasSection(id),
    settings: () => settingsCtx(),
    lists: () => lists,
    ui: {
      tabs: (o) => WcUI.tabs(o),
      menu: (anchor, items) => WcUI.menu(anchor, items),
      toast: (text, error) => toast(text, error ? { error: true } : undefined),
      confirm: (title, text, o) => WcUI.confirm(title, text, o),
      prompt: (title, value, o) => WcUI.prompt(title, value, o),
      money: (usd) => WcUI.fmtMoney(usd),
      copy: copyText,
      modelLabel: (id) => global.LexAnswerRow.modelLabel(id),
      pickModel: (anchor, id, onPick) => openModelMenu(anchor, id, null, onPick),
      // o (the screen of a job of an agent, 02.12.2026): { levels: false — the models alone, lead: { label, selected,
      // onPick() } — the row «Same as the agent» over them, extra: [model id] — the job's own models that are not
      // Anthropic's (its extra_models, 03.12.2026), rows past a line under the Claude models }.
      pickAgentModel: (anchor, id, onPick, o) => openModelMenu(anchor, id, {}, onPick, null, 'anthropic', o),
      markdown: (host, text) => {
        if (global.WcMarkdown && typeof global.WcMarkdown.into === 'function') global.WcMarkdown.into(host, text);
        else host.textContent = text;
      },
    },
  });
  const SECTIONS = {
    em: { title: 'Extended Mind', build: buildEm, leave: leaveEmFeed },
    news: { title: 'News', build: buildNews },
    profi: { title: 'Clients', build: buildProfi, dropsStream: true, leave: leaveProfiChat },
    // Questions: a button of its own (2026-11-17), it opens the feed of questions of the database
    // itself, the one Extended Mind held before; no list of its own.
    questions: { title: 'Questions', opens: () => openQuestions() },
    // Agents (21.11.2026): the agents of the base, a folder of task chats for each (wc-agents.js). A task chat of it
    // follows the signals through this section while it is open; left, it stops.
    agents: { title: 'Agents', build: buildAgents, leave: () => { if (SECTIONS.agents.live) SECTIONS.agents.live.unwatch(); } },
    // Calendar (22.11.2026): the calendar of the base, as the iPhone has it (wc-calendar.js); the server names it for 'web'
    // (lex_home_sections, calendar_on_page.sql). Its head stands in the bar of the window, as the head of News
    // (paintCalendarHead).
    calendar: { title: 'Calendar', build: buildCalendar },
    // Shopping list (22.11.2026): one list of the base, a checklist (wc-shopping.js).
    shopping: { title: 'Shopping list', build: buildShopping },
    // Docs (28.11.2026): the pages of the base, the tree and the editor (wc-docs.js, docs/spec/22-documents.md).
    docs: { title: 'Docs', build: buildDocs },
  };
  // A folder of chats (Kolya, Other; lex-folders.js) is a section the server names 'folder:<id>' with
  // its title (lex_home_sections): its entry here is made when the server names it. It has no screen of its own: its
  // chats stand on the main page, and the section is what keeps their lines and the open chat of the folder alive.
  function folderSection(id, title) {
    if (!/^folder:[a-z][a-z0-9_]{0,30}$/.test(String(id || ''))) return null;
    if (!SECTIONS[id]) {
      SECTIONS[id] = { title: title || id.slice(7), build: () => buildFolder(id), leave: leaveFolderChat, folder: id.slice(7) };
    } else if (title) SECTIONS[id].title = title;
    return SECTIONS[id];
  }
  const sectionTarget = (id) => ({ title: SECTIONS[id].title, go: () => showSection(id, { back: true }) });
  // The main page of an account with chats of people is «Today» (28.11.2026, iteration 3 of docs/archive/PLAN-HOME-TODAY-FLOW.md):
  // the board on a wide window, the blocks on a narrow one. A line pressed on it opens its chat with the arrow «Back to
  // Today» (the rule of 24.11.2026: back goes where the person stood); a line pressed in «Flow» opens its chat with no arrow
  // (the rule «Открыл чат из списка чатов»: the list stands beside the chat, or in the drawer by ≡). Where the press came
  // from is taken at the press itself (`pressFrom`, the listener of clicks below), so every opener of a chat — the line of a
  // section, the feed of orders, the bot's chat — gets the same way back without being told.
  let pressFrom = null;   // 'flow' | 'today' | null — the list the last press was in
  let boardPress = '';    // where the hand was last on the board: 'tile' — the page's own node, 'chat' — a live chat
  let boardChat = null;   // the chats of the board (wc-board-chat.js): made right after the board (today)
  let boardLive = null;   // the layer of the chats live in tiles (wc-board-live.js): made with boardChat
  let boardDoc = null;    // the blocks of Docs (wc-board-doc.js): made after the blocks
  const newsOpened = new Map();   // a letter opened from the small block News: its card → { chatKey, title }
  let boardSection = null;   // the sections inside tiles (wc-board-section.js)
  // What stands open in the tiles, kept on this device over a reload (wc-board-kept.js): the page and a window of a space.
  const boardKept = global.WcBoardKept && !embed && (!soloWin || soloSpace)
    ? global.WcBoardKept.create({ account: () => { try { return placeAccount(); } catch (_) { return ''; } }, ready: (sp) => today.knows(sp) }) : null;
  let boardUnit = null;   // the units «list + open» of the board (wc-board-unit.js): made after boardDoc
  let chatsOpen = false;  // the column of chats of the window of a folder
  let chatsPanel = null;
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    pressFrom = !t ? null : t.closest('.lex-flow') ? 'flow' : t.closest('#wc-today, #wc-blocks') ? 'today' : null;
    // A press in «Flow» leaves a section opened from the rail: what it opens stands beside the list.
    if (pressFrom === 'flow') railRoom = null;
    // A chat line pressed in a block of the board opens inside that block (wc-board-chat.js, zahod 3).
    if (boardChat) boardChat.noteClick(e);
    if (pressFrom === 'today') boardPress = 'tile';
  }, true);
  // Back to the board the chat was opened from: the space on the screen (zahod 4), the main one by default.
  // On a narrow window there are no spaces: the main page is «Today» (its blocks).
  // The window of a space is that space at any width (narrow, its page of blocks; wide again, its board): its name.
  const boardTitle = () => { try { return panelOn() ? today.spaceName : soloSpace ? spaceNameOf(soloSpace) : 'Today'; } catch (_) { return 'Today'; } };
  const todayTarget = () => ({ title: boardTitle(), go: () => goMode('today') });
  // «Flow» with no chat open beside it (the arrow after a notification that came while the person stood there).
  const flowTarget = () => ({ title: 'Flow', go: () => { mode = 'flow'; railRoom = null; return newConversation(); } });
  const mainTarget = () => (pressFrom === 'flow' ? null : todayTarget());
  // The way back from an order chat: opened from the main page (opts.from) — to the main page; opened from the chat of new
  // orders or from a report — to that screen of Profi.ru, where it stands as it was left.
  const profiBack = (opts) => (opts && opts.from === 'flow' ? undefined
    : opts && opts.from === 'people' ? (mainTarget() || undefined) : sectionTarget('profi'));
  let sectionOn = null;
  // The entries of the sections in the menu of chats (LexSection.entries): the open section's line stands chosen.
  let entries = { setActive() {} };
  // ── The wide window: the sidebar and the blocks of a place (18.12.2026, docs/spec/20-chat.md, «Главная на компьютере:
  // боковая панель и блоки»; ios/Lex/STANDARD.md «Боковая панель», «Блоки рядом и снизу») ───────────────────────────────
  // From 1100 (not in the window of one chat, and only for an account with chats of people — the main page is theirs) the
  // sidebar stands on the left (wc-panel.js): the places, All — every chat — and Settings; right of it the blocks of the place
  // on the screen (wc-places.js, lex-blocks.js), under the bar 52 with the button of the sidebar and the name of the place.
  // Narrower than 1100 — no sidebar: the blocks «Today» over the list, the drawer by ≡, as before.
  const PANEL_WIDE = '(min-width: 1100px)';
  const panelMq = global.matchMedia && (!soloWin || soloList || soloSpace) ? global.matchMedia(PANEL_WIDE) : { matches: false, addEventListener() {} };
  panelMq.addEventListener('change', () => {
    // the drawer of the narrow window open when it widens: it closes — the sidebar is the list now (the tester 19.12.2026: its
    // ≡ and «Lex» lay over the button of the sidebar and the field of the bar)
    if (panelMq.matches && hasPeople()) { try { if (WcSidebar.isOpen()) WcSidebar.toggle(false); } catch (_) { /* no drawer */ } }
    // The window widened past 1100 with a chat or a section on its whole place (opened while it was narrow): the blocks come
    // back, and the thing goes by the rule of what comes from outside — its block lit, else a block on the right.
    const over = panelMq.matches && boardWindow && !quick && hasPeople() && !homeOn();
    const sec = over && sectionOn && boardSection && boardSection.NAMES[sectionOn] ? { section: sectionOn } : null;
    const place = over && !sec ? openPlace() : null;
    paintHome();
    readStale();
    if (sec) boardFirst(sec, () => null);
    else if (place) openFromNotification(place).catch((e) => console.warn('[wc] widened:', e && e.message));
    else if (over) ontoBoard(() => true).catch((e) => console.warn('[wc] widened:', e && e.message));
  });
  const MODE_KEY = 'lexModeKept';
  let mode = 'today';
  // Every section the server named to this account (the people's too): the passport of Агент Профи, the blocks of sections.
  let sectionIds = new Set();
  let panelSections = [];
  const hasSection = (id) => sectionIds.has(id);
  // The places of a wide window (wc-spaces.js): made with the blocks, below.
  let spacesReg = null;
  // The account has chats of people (the main page, the sidebar and the blocks are its): what the sections of this start
  // say, and until they came — what this device saw the last time for this account (PEOPLE_KEY), so that the first frame of
  // a wide window has the sidebar and the blocks in their final place.
  const PEOPLE_KEY = 'lexHasPeople';
  let peopleKnown = false;
  let peopleKept = null;
  function hasPeople() {
    if (flow.hasPeople) return true;
    if (peopleKnown) return false;
    let who = '';
    try { who = placeAccount(); } catch (_) { return false; }
    if (!who) return false;
    if (!peopleKept || peopleKept.account !== who) {
      try {
        const k = JSON.parse(global.localStorage.getItem(PEOPLE_KEY) || 'null');
        peopleKept = { account: who, on: !!(k && k.account === who && k.on) };
      } catch (_) { peopleKept = { account: who, on: false }; }
    }
    return peopleKept.on;
  }
  function keepPeople() {
    peopleKnown = true;
    const who = placeAccount();
    if (!who) return;
    peopleKept = { account: who, on: flow.hasPeople };
    try { global.localStorage.setItem(PEOPLE_KEY, JSON.stringify(peopleKept)); } catch (_) { /* this start only */ }
  }
  const panelOn = () => !!panelMq.matches && (!soloWin || soloList || soloSpace) && hasPeople();
  // A section on the whole place of a wide window (a window of a section of its own): no blocks there.
  let railRoom = null;
  // The column «Flow» of before stands only in the window of the list of the chats (?window=chats).
  const flowColOn = () => panelOn() && soloList && !homeOn() && !splitOn && !(boardChat && boardChat.on());
  // The blocks stand: the main page of a wide window — or a chat open inside a block of it.
  const boardOn = () => panelOn() && mode === 'today' && (homeOn() || !!(boardChat && boardChat.on())) && !flowColOn();
  // Today: the blocks of the place on the screen; from a chat or a section on the whole place — back to them.
  function goMode(m) {
    if (boardChat && m === 'flow') boardChat.leave();
    mode = 'today';
    railRoom = null;
    if (splitWanted && splitOn) sectionBack.clear();
    splitWanted = false;
    WcSidebar.close();
    if (homeOn() && !sectionOn) { paintHome(); return; }
    newConversation().catch((e) => console.warn('[wc] mode:', e && e.message))
      .finally(() => { paintHome(); });
  }
  // An entry of a section, in the drawer of a narrow window: on a wide window the section stands as a block (showThing).
  function pickSection(id) {
    const folder = /^folder:/.test(id) ? { folder: `tab:${id}`, title: (SECTIONS[id] && SECTIONS[id].title) || id.slice(7) } : null;
    boardFirst(id === 'questions' ? { ref: QUESTIONS_REF() } : folder || { section: id }, () => pickSectionFull(id));
  }
  function pickSectionFull(id) {
    railRoom = id;
    if (SECTIONS[id] && SECTIONS[id].opens) SECTIONS[id].opens();
    else if (SECTIONS[id]) showSection(id).catch((e) => console.warn('[wc] section:', e && e.message));
  }
  // Top up balance (WcTopup.open, LexBillingGate): set by boot(); Settings and the bubble of a message not sent press it.
  let topUpAction = null;

  // ── The sidebar (wc-panel.js) ──
  // The screens in their order: Main, the built-in places he keeps (Docs, the calendar; «Ждёт тебя», People, Agents, News are off the top
  // until he takes them from the «+», wc-spaces.js AWAY), then his own (wc-screens.js). Their marks: the section's, the faces of whom an own
  // screen holds, or the mark he picked. The yellow dot: something waits there (the numbers of its section, of its chats).
  // What this device saw last at the top, for the first frames of a start: its rows stand at once, and the line and the list under them
  // do not go down when the list of the screens, the sections and the chats are read.
  const TOP_KEY = 'lexScreens';
  function topSeen() {
    try { const v = JSON.parse(global.localStorage.getItem(TOP_KEY) || 'null'); return v && v.account && v.account === placeAccount() ? v : null; } catch (_) { return null; }
  }
  let topKept = '';
  function keepTop(rows) {
    if (!spacesReg || !spacesReg.sure || !sectionIds.size || !(flow.feed && flow.feed.answer)) return;
    const v = JSON.stringify({ account: placeAccount(), list: spacesReg.kept, rows: rows.map((r) => ({ key: r.key, faces: r.faces || undefined })) });
    if (v === topKept) return;
    topKept = v;
    try { global.localStorage.setItem(TOP_KEY, v); } catch (_) { /* this start only */ }
  }
  const PLACE_MARK = { today: ['M4 11l8-7 8 7v9h-5v-6h-6v6H4z'], wait: ['M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M9.6 9.2a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.4v.6', 'M12 16.8h.01'] };
  function placesNow() {
    const S = global.LexSection;
    const u = (S.unread() || {}).sections || {};
    const peopleDot = Object.keys(u).some((id) => flow.isPeople(id) && Number(u[id]) > 0);
    const list = spacesReg ? spacesReg.list : [{ id: 'today', name: 'Main' }];
    const before = sectionIds.size && flow.feed && flow.feed.answer ? null : topSeen();
    const was = (id) => ((before && Array.isArray(before.rows) && before.rows.find((r) => r && r.key === id)) || null);
    const has = (id) => hasSection(id) || (!sectionIds.size && !!was(id));
    const rows = list.filter((s) => s && s.id && ((s.id !== 'news' && s.id !== 'calendar') || has(s.id))).map((s) => {
      const f = s.own && screens ? screens.facesOf(s) || (was(s.id) && was(s.id).faces ? { people: was(s.id).faces } : null) : null;
      return {
        key: s.id, name: s.id === 'today' ? 'Main' : s.name, own: !!s.own, closable: !global.WcSpaces.FIXED.includes(s.id), faces: (f && f.people) || null,
        mark: (f && f.mark) || PLACE_MARK[s.id] || (s.id === 'people' ? S.PAGE_MARKS.people : s.id === 'agents' || s.id === 'docs' || s.id === 'news' || s.id === 'calendar' ? S.MARKS.section[s.id] : S.spaceMark(s.icon)),
        dot: s.own ? !!screens && screens.waits(s) : s.id === 'people' ? peopleDot : s.id === 'wait' ? S.waitingOf('questions') > 0 : s.id === 'agents' || s.id === 'news' ? Number(u[s.id]) > 0 : false,
      };
    });
    keepTop(rows);
    return rows;
  }
  let panel = null;
  function ensurePanel() {
    if (panel || !global.WcPanel) return panel;
    panel = global.WcPanel.create({
      root: document.getElementById('wc-panel'),
      toggle: document.getElementById('wc-panel-toggle'),
      edge: document.getElementById('wc-panel-edge'),
      search: document.getElementById('wc-bar-search'),
      find: document.getElementById('wc-bar-find'),
      gear: document.getElementById('wc-bar-gear'),
      searchFocus: () => flow.searchFocus(),
      holding: () => flow.searching,
      on: () => panelOn(),
      places: () => placesNow(),
      current: () => (boardOn() ? today.space : null),
      onPlace: (key) => { WcUI.closeMenu(); goSpace(key); },
      onSettings: () => { WcSidebar.close(); openSettings(); },
      onNew: screens && !soloSpace ? (anchor) => screens.newMenu(anchor) : null,
      onRemove: screens ? (key) => screens.remove(key) : null,
      placeMenu: (key, anchor, done) => placeMenu(key, anchor, done),
      press: (e, spec, src) => (boardOn() ? today.press(e, spec, src) : false),
      specOf: (row) => flowSpecOf(row),
      // A chat of the list opens alone and changes no screen of his (wc-screens.js); the row «Calendar» — on the screen of the calendar;
      // the window of one place keeps to its place.
      openRow: (spec) => {
        if (!boardOn()) return false;
        if (soloSpace || !screens) return !!today.openHere(spec);
        if (spec.tile && spec.tile.ref && spec.tile.ref.section === 'calendar') { calendarScreen().then((id) => { if (id) today.openHere(spec); }); return true; }
        return !!screens.open(spec);
      },
      menuOpen: () => menuOpen(),
      carrying: () => !!today.busy,
      onState: (st) => paintPanelRoom(st),
    });
    flow.mount(panel.allHost, 'drawer', true);
    flow.searchIn(document.getElementById('wc-bar-search'));
    flow.onSearch = (st) => { if (!st.open) panel.searchDone(); };
    if (spacesReg) { spacesReg.watch(); spacesReg.load(); }
    return panel;
  }
  // What a row of All carries onto a block: a chat of a person, a task chat of an agent, a chat of Lex, the feed of the
  // questions; the rows of New orders and the bot open their own way (null).
  // What a row of All carries and opens in the block picked — every kind of row (18.12.2026, after the first release: an
  // agent and a chat of Lex threw here, `oneLine` was not of this file, and New orders and Агент Профи had no spec — their
  // press fell through to the row's own open, which put a new block on the right, and they could not be carried).
  const oneLine = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  function flowSpecOf(row) {
    const r = row && row.__flowRow;
    const B = global.LexBlocks;
    if (!r || !B) return null;
    if (r.kind === 'orders') return { tile: { kind: 'section', ref: { section: 'profi', at: 'feed' } } };
    if (r.kind === 'bot') return { ref: listedRef(BOT_REF()) };
    if (r.kind === 'person' && r.line) { const ref = B.chatRef(r.line); return ref ? { ref } : null; }
    if (r.kind === 'agent') {
      const a = r.agent || {};
      const key = a.key || (r.face && r.face.agent) || '';
      return key ? { ref: { kind: 'folder_message', chatKey: r.key, agent: key, title: oneLine(r.sub) || a.name || 'Agent' } } : null;
    }
    if (r.kind === 'lex') return { ref: { kind: 'lex', chatKey: String(r.key), title: oneLine((r.chat && r.chat.title) || r.title) || 'Chat' } };
    if (r.kind === 'questions') return { ref: QUESTIONS_REF() };
    // the calendar at its last event — its day and its card, as a press on that event's banner (30.12.2026: the spec named the
    // section alone, and every press on the row showed the day with no card)
    if (r.kind === 'calendar') return { tile: { kind: 'section', ref: { section: 'calendar' } }, reveal: calendarAt(r.open) };
    return null;
  }
  // what a row carries, for the check that presses and carries every kind of row (dev-tools/check-blocks-clicks.mjs)
  global.__lexFlowSpecOf = (row) => flowSpecOf(row);
  // The sidebar open, folded or slid out: the blocks stand right of it (open), or from the left edge (folded); the name of
  // the place stands over the first block.
  function paintPanelRoom(st) {
    const root = document.getElementById('wc-root');
    if (!root) return;
    const on = panelOn();
    root.classList.toggle('has-panel', on);
    root.classList.toggle('is-panel-open', on && !!st.open);
    root.classList.toggle('is-panel-peek', on && !!st.peek);
    root.classList.toggle('is-panel-finding', on && !!st.finding);
    root.style.setProperty('--panel-w', `${st.width}px`);
    // the field of the bar needs 96 right of the button and left of the gear; the lights of the Mac app take the left
    const inset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lex-titlebar-inset')) || 0;
    // (only while the field stands: open or slid out by the loupe — folded, the bar has its loupe and gear, the tester)
    root.classList.toggle('is-bar-tight', on && (!!st.open || !!st.finding) && st.width - Math.max(2, inset + 4) - 100 < 96);
    tellShell({ word: 'sidebar', open: on && !!st.open });
  }
  // The Mac app's menu «View → Show/Hide Sidebar» (⌘B): the button of the sidebar, as pressed.
  // «Lex → Settings…» (⌘,, 19.12.2026): the sheet of the settings, as the gear of the bar.
  global.__lexShellMenu = (what) => {
    if (what === 'sidebar' && panel && panelOn()) panel.toggle();
    if (what === 'settings') { WcSidebar.close(); openSettings(); }
  };
  function paintPanel() {
    if (!panelOn() && !embed) paintDrawerPlaces();
    // The frame of a block (embed) and a window of one chat have no sidebar: nothing of it is made or read there (the list
    // of the places is the main window's — a frame read `spaces` at its start, 18.12.2026).
    if (embed || (!panelOn() && !panel)) { paintPlaceBar(); return; }
    const p = ensurePanel();
    if (!p) return;
    p.paint();
    paintPlaceBar();
  }
  const paintFlowDot = () => { if (panel && panelOn()) panel.paint(); };
  // ── The bar 52 over the blocks: the button of the sidebar and the name of the place (Main for the main one) ──
  function paintPlaceBar() {
    const bar = document.getElementById('wc-placebar');
    const name = document.getElementById('wc-place-name');
    const main = document.querySelector('.wc-main');
    const on = panelOn();
    if (main) main.classList.toggle('is-blocks', on && boardOn());
    if (!bar || !name) return;
    bar.hidden = !on;
    // (the plain screen has no name here: the head of its one block says it)
    const here = on && boardOn();
    const n = here && !(screens && screens.isPlain(today.space)) ? (today.space === 'today' ? 'Main' : today.spaceName) : '';
    if (name.textContent !== n) name.textContent = n;
    const add = document.getElementById('wc-place-add');
    if (!add) return;
    add.hidden = !here || !screens || !!soloSpace;
    if (!add.dataset.wired) { add.dataset.wired = '1'; add.addEventListener('click', () => screens.addMenu(add)); }
  }
  // A menu, a dialog or a sheet stands on the screen: the first Escape is its own.
  function menuOpen() {
    const seen = (n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden';
    return [...document.querySelectorAll('#wc-menu, #wc-modal, [role="menu"], [role="listbox"], [role="dialog"], .wc-sheet')].some((n) => !n.hidden && seen(n));
  }
  // Escape folds the window of Lex first; then a screen open in the block in use gives its last level back.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (e.defaultPrevented || menuOpen()) return;
    const t = e.target;
    const typing = !!(t && t.closest && t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'));
    if (boardOn() && today.lexUp && !today.busy && !quick && !typing && !overBoard()) { e.preventDefault(); today.unfocus(); return; }
    if (boardOn() && !today.busy && !quick && !typing) {
      const id = today.active || (boardChat && boardChat.tapped);
      if (id && ((boardSection && boardSection.escape(id)) || (boardUnit && boardUnit.escape(id)) || (boardChat && boardChat.escape(id)))) e.preventDefault();
    }
  }, true);
  // ⌘1…⌘9 — the screens at the top of the sidebar in their order (⌘1 — Main): only in the Mac app and only with the sidebar (in
  // Chrome these keys switch the tabs).
  document.addEventListener('keydown', (e) => {
    if (!global.__lexShell || !panelOn() || soloSpace || e.repeat || !e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
    const n = /^Digit([1-9])$/.exec(e.code) || /^([1-9])$/.exec(e.key);
    const p = n && placesNow()[n[1] - 1];
    if (!p) return;
    e.preventDefault();
    e.stopPropagation();
    goSpace(p.key);
  }, true);
  // ⌘K — the search of every chat (19.12.2026, variant C): the field in the bar 52 takes the keys, a folded sidebar slides
  // out (not pinned); a narrow window opens its drawer with the field over the list. In the text of a document ⌘K stays its
  // «Link» (the editor takes it first and marks it done), in another frame (a chat in a block) the frame's.
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !isFindKey(e)) return;
    if (embed || soloSpace || (soloWin && !soloList)) return;
    if (panelOn() && panel) { if (panel.findNow()) e.preventDefault(); return; }
    if (flow.place !== 'drawer') return;
    e.preventDefault();
    if (!WcSidebar.isOpen()) WcSidebar.toggle(true);
    setTimeout(() => flow.searchFocus(), 0);
  });
  // The drawer of a narrow window shows the places of the sidebar — the same ones, by the same names, in the same order, the
  // hidden ones hidden (QA 19.12.2026, 24/25; the hub: «Своё место открывает свой первый блок на весь экран»). A place opens
  // what its block shows, on the whole screen: Main — the main page, «Ждёт тебя» — its screen, People — the chats, Agents,
  // Docs, News — their sections, an own space — its first block.
  let drawerSig = '';
  function paintDrawerPlaces() {
    const host = document.getElementById('wc-sections');
    const S = global.LexSection;
    // The frame of a block has no drawer: nothing of it is made or read there, whoever asks (from 19.12 to 29.12.2026 the names
    // of the sections asked, and every frame read the list of the places at its start — a request more for each chat opened).
    if (embed || !host || !S || !S.entries || !spacesReg) return null;
    // the list of the places is read on a narrow window too (the sidebar reads it on a wide one)
    if (!spacesReg.ready && spacesReg.load && !paintDrawerPlaces.asked) { paintDrawerPlaces.asked = true; Promise.resolve(spacesReg.load()).then(() => paintDrawerPlaces(), () => null); }
    const list = placesNow().filter((p) => !spacesReg.shown || spacesReg.shown(p.key));
    const sig = JSON.stringify(list.map((p) => [p.key, p.name, !!p.dot]));
    if (sig === drawerSig && host._entries) return host._entries;
    drawerSig = sig;
    // Each place's dot follows the same rule as its row in the sidebar (placesNow), asked again at every repaint of the
    // numbers: «Ждёт тебя» — a question waits (LexSection.waitingOf), the rest — their unread. A slot of the section
    // `place:<key>` counted nothing, and the first answer of the numbers put every dot out (QA of train 84, F1).
    const dotOf = (key) => () => !!(placesNow().find((x) => x.key === key) || {}).dot;
    const api = S.entries(host, list.map((p) => ({ id: `place:${p.key}`, title: p.name, mark: Array.isArray(p.mark) ? p.mark : undefined,
      slot: p.key === 'wait' ? { waits: 'questions' } : { dot: dotOf(p.key) } })),
      (id) => openPlaceNarrow(String(id).slice(6)));
    if (typeof paintDock === 'function') paintDock();
    return api;
  }
  async function openPlaceNarrow(key) {
    WcSidebar.close();
    if (key === 'today') { goMode('today'); return; }
    if (key === 'wait') { pickSection('questions'); return; }
    if (key === 'people') { showMessengers(); return; }
    if (key === 'agents' || key === 'docs' || key === 'news') { pickSection(key); return; }
    const b = today && today.placeBlock ? await today.placeBlock(key).catch(() => null) : null;
    if (!b) { toast('This place has no blocks yet.'); return; }
    const LB = global.LexBlocks;
    const kind = b.kind || LB.kindOf(b.id);
    const ref = b.ref || {};
    if (LB.isChat(b)) {
      // by the way of a notification: a chat of a person, of an order, of an agent opens as what it is (till 01.01.2027 as a chat of Lex)
      const c = b.chats[0] || {};
      const to = c.kind && c.kind !== 'lex' ? Object.assign({}, c, { title: undefined }) : { chatKey: c.chatKey };
      if (c.chatKey) openFromNotification(to).catch((e) => console.warn('[wc] place chat:', e && e.message));
      return;
    }
    if (kind === 'folder' && ref.agent) { showSection('agents', { enter: (live) => { live.enter(String(ref.agent)); }, back: true }).catch(() => {}); return; }
    if (kind === 'section' && ref.section && SECTIONS[ref.section]) { pickSectionFull(ref.section); return; }
    if (kind === 'pages' || kind === 'doc') { pickSectionFull('docs'); return; }
    if (SECTIONS[kind]) { pickSectionFull(kind); return; }
    toast('This place opens on a wide window.');
  }
  function showMessengers() {
    if (!boardMay()) { goMode('flow'); return; }
    if (boardOn() && today.block('messenger')) { today.light('messenger'); return; }
    if (spaceLives('people')) goSpace('people'); else if (screens) screens.open({ block: { id: 'messenger', kind: 'messenger' } });
  }
  function sectionEls() {
    return {
      main: document.querySelector('.wc-main'),
      host: document.getElementById('wc-section-host'),
    };
  }
  function stopSectionOpening() {
    for (const s of Object.values(SECTIONS)) if (s.live) s.live.stopOpening();
  }
  function leaveSection() {
    const { main, host } = sectionEls();
    if (sectionOn) SECTIONS[sectionOn].live.hide();
    sectionOn = null;
    entries.setActive(null);
    host.hidden = true;
    sectionBack.clear();
    main.classList.remove('is-section', 'is-news-opening');
    paintNewsBar(null);
    for (const s of Object.values(SECTIONS)) if (s.leave) s.leave();
    paintHome();
  }
  // A section is built once and stays: built ahead of its first showing it already holds its
  // list, and «Profi.ru» shows it with nothing to wait for.
  function ensureSection(id) {
    const section = SECTIONS[id];
    if (!section.live) {
      section.live = section.build();
      section.live.el.hidden = true;
      sectionEls().host.appendChild(section.live.el);
    }
    return section.live;
  }
  // opts.back — the way back from a chat of the section: it stands where it was left. Without
  // it the section is entered (its line, a notification), and News reads its feed anew.
  // opts.enter(live) — the screen the section is entered on (Profi.ru: its feed, its bot's chat, its settings): it is
  // said before the section is on the screen, so that the first screen of the section is never seen on the way.
  // opts.wanted() — turns false when the person went elsewhere meanwhile, and then nothing moves.
  async function showSection(id, opts) {
    const { main, host } = sectionEls();
    const section = SECTIONS[id];
    await endVoiceOnLeave('news');
    if (opts && opts.wanted && !opts.wanted()) return;
    if (section.dropsStream && WcThread.isStreaming()) leaveStream();
    // A section has no field: the words of the chat left go to its draft.
    takeField(null);
    leaveSection();
    // A section built before holds its screen: it stands at once, and what it reads behind it is no wait of the press
    // (lex-busy.js, В7.74) — the stripes over a section that stood from the copy were exactly this wait.
    const held = !!section.live;
    ensureSection(id);
    if (held && global.LexBusy) global.LexBusy.settle();
    if (opts && opts.enter) opts.enter(section.live);
    for (const el of host.children) el.hidden = el !== section.live.el;
    sectionOn = id;
    entries.setActive(id);
    host.hidden = false;
    main.classList.add('is-section');
    paintHome();
    WcSidebar.close();
    const showing = section.live.show({ back: !!(opts && opts.back) });
    // opts.from — the arrow of the window leads there (a block «Today» of the main page opened the section): put after the
    // section came on the screen, which clears the arrow, and before its read is answered.
    if (opts && opts.from) sectionBack.cameFrom(opts.from);
    await showing;
  }
  // A screen of Profi.ru over the main page: 'feed' (at `order`, or at its top) or 'settings'. The arrow leads back to
  // the main page (lex-profi.js, enter). wanted — see showSection.
  // The arrow of its first screens is the press's, taken here (`profiOut`): none from Flow, «Today» from the board.
  let profiOut = null;
  const showProfi = (screen, order, wanted) => {
    profiOut = mainTarget();
    return showSection('profi', { enter: (live) => live.enter(screen, order), wanted });
  };
  // ── «Flow»: the one list of the chats (lex-flow.js; docs/archive/PLAN-HOME-TODAY-FLOW.md, iteration 3) ─────────────────
  // An account that has chats with people has «Today» and «Flow». Flow is one list of every chat — the people (Profi.ru
  // and the folders), New orders, the bot's chat, Questions, the task chats of the agents and the chats of Lex — with the
  // chips All · Waiting · the sections of the people · Lex (the function lex_flow of the server). A wide window shows it
  // as the column right of the rail (#wc-flow), a narrow one in the drawer of ≡ (#wc-flow-drawer). Each line is the line
  // of its own section (the folder's, the order's, the agent's, the panel's of the chats of Lex) and opens its chat the way
  // that section does, with no arrow: the list stands beside the chat. The sections of the people have no button.
  // The row of «Messengers» and the folders he made (wc-folders.js): the account's; a frame of a tile has no list of chats.
  const foldersAt = (id) => (t) => global.LexBlocks.kindOf(t.id) === 'folder' && !!t.ref && t.ref.folder === id;
  const folders = global.WcFolders && !embed ? global.WcFolders.create({
    rpc: newsRpc,
    follow: (run) => { const f = signals.follow(['messengers'], run, {}); return () => f.stop(); },
    opId: () => global.LexSection.newOpId(),
    remember: () => () => {},
    blocks: (id) => today.dropTiles(foldersAt(id)),
    say: (text) => toast(text, { error: true }),
    onChange: () => { if (lists) lists.foldersChanged(); today.sweep(); renameChips(); tabsToFlow(); },
  }) : null;
  // The chips of Flow name a section with a tab as the row names its tab (the owner's name, lex_messengers_tab_name): the
  // server's next lex_home_sections says the same; till then a rename in this or another window shows here at once.
  let chipsFrom = null;      // the sections as the server named them
  let chipsText = '';
  const chipsNamed = (list) => (Array.isArray(list) ? list : []).map((x) => {
    const t = x && folders && x.id ? folders.titleOf(`tab:${x.id}`) : '';
    return t && t !== x.title ? Object.assign({}, x, { title: t }) : x;
  });
  // The chips of Flow are the row of tabs of the account (lex-flow.js setTabs, 15.12.2026): what the row shows now, a
  // command of this window laid over the server's state; not known (a server before it) — the sections, as before.
  let flowMade = false;
  function tabsToFlow() {
    if (!flowMade) return;
    flow.setTabs(folders && folders.known ? { row: folders.row, keysOf: (id) => folders.keysOf(id) } : null);
  }
  // A tab picked from the menu of a word; a folder just made has its number when the server answers.
  function pickWord(id) {
    if (folders && folders.isNew(id)) folders.whenReal(id, (real) => { if (real) flow.pickTab(real); });
    else flow.pickTab(id);
  }
  function renameChips() {
    if (!chipsFrom) return;
    const named = chipsNamed(chipsFrom);
    const text = JSON.stringify(named.map((x) => x && x.title));
    if (text === chipsText) return;
    chipsText = text;
    flow.setSections(named);
  }
  const flow = global.LexFlow.create({
    read,
    rpc: newsRpc,
    messengers: (v, fresh) => { if (folders) folders.take(v, fresh); },
    signals: quietSignals,
    tabs: (o) => WcUI.tabs(o),
    // The words over the chats of the sidebar (Gennady 01.01.2027, as on the iPhone): the common row of tabs, its menus and its
    // hand — those of the row of «Messengers».
    wordRow: global.WcTabRow ? (o) => global.WcTabRow.create(Object.assign({ tabs: (x) => WcUI.tabs(x), look: 'words', fixed: ['all', 'people'] }, o)) : null,
    tabMenu: (id, at) => { if (folderUi) folderUi.tabMenu(id === 'people' ? 'all' : id, at, pickWord, id === 'all'); },
    moveTab: (id, after) => { if (folders) folders.move(id, after); },
    live: (id) => (SECTIONS[id] && SECTIONS[id].build ? ensureSection(id) : null),
    // The chats of Lex in the list: the rows of the panel (wc-sidebar.js), with the menu, the draft, the pin and F2.
    lexRows: (ctx) => WcSidebar.createRows(ctx),
    lexHooks: {
      // Pressed in Flow: no arrow (the list stands beside it); pressed elsewhere (the list «Chats», a list of the board) —
      // the arrow back to the board, the chat standing in the whole place on a wide window.
      // The window with the board: on the board — its block, else the window of Lex (boardFirst).
      onOpen: (id) => {
        const full = () => { openConversation(id, { back: mainTarget() || undefined }).catch((e) => console.warn('[wc] flow open:', e && e.message)); };
        boardFirst({ ref: listedRef({ kind: 'lex', chatKey: id, title: 'Chat' }) }, full);
      },
      onAct: (id, act) => actConversation(id, act),
      onDelete: (id) => deleteConversation(id),
      onRename: (id, title) => renameConversation(id, title),
    },
    itemOf: (chat, archived) => WcHistory.itemOf(chat, archived),
    // A task chat of an agent: the line of the section Agents (wc-agents.js chatLine), opened beside the list.
    agentLine: (c, o) => (SECTIONS.agents && SECTIONS.agents.build ? ensureSection('agents').line(c, o) : null),
    // New orders, the bot's chat and the settings are screens of Profi.ru: they stand beside the list.
    showFeed: (order) => boardFirst({ section: 'profi', at: 'feed', order: order || null },
      () => showProfi('feed', order || null).catch((e) => console.warn('[wc] flow feed:', e && e.message))),
    showBot: () => boardFirst({ ref: BOT_REF() }, () => openBotChat().catch((e) => console.warn('[wc] flow bot:', e && e.message))),
    openQuestions: () => boardFirst({ ref: QUESTIONS_REF() }, () => openQuestions()),
    // The row «Calendar» (contract §3, notification_levels.sql): the calendar on the day of its last event — the section at
    // live.reveal(lex), the way a press on that event's banner opens it (openFromNotificationTo) — and the row read at once.
    // A press in Flow: no arrow back (as every row of the feed), the board first where the window has one.
    openCalendar: (open) => {
      calendarRead();
      const lex = calendarAt(open);
      boardFirst({ section: 'calendar', reveal: lex }, () => showSection('calendar', { enter: (live) => live.reveal(lex) })
        .catch((e) => console.warn('[wc] flow calendar:', e && e.message)));
    },
    markRead: (key, act) => markRowRead(key, act),
    openAgent: (agent, chatKey) => {
      boardFirst({ ref: { kind: 'folder_message', chatKey, agent: String(agent && agent.key ? agent.key : agent), title: 'Agent' } },
        () => openAgentBeside(agent, chatKey).catch((e) => toast('The chat did not open. ' + ((e && e.message) || ''), { error: true })));
    },
    onNew: () => { WcSidebar.close(); newConversation({ typing: true }).catch((e) => console.warn('[wc] new:', e && e.message)); },
    onToday: () => goMode('today'),
    // The settings of Profi.ru are the screen of Агент Профи (variant A, 02.12.2026).
    gear: () => boardFirst({ section: 'agents', agent: 'profi-marketer', at: 'passport' }, () => openAgentPassport('profi-marketer')),
    // The column's head is the thin bar: ⋯ with «New chat», the settings of Profi.ru and the pin of the sidebar.
    // An item of this menu is a press in Flow (the menu itself stands outside .lex-flow): what it opens has no arrow.
    more: (anchor, items) => WcUI.menu(anchor, items.map((it) => (it.onSelect
      ? { ...it, onSelect: () => { pressFrom = 'flow'; railRoom = null; it.onSelect(); } } : it))),
    fillTitles: (items) => { WcBus.call('WC_FILL_TITLES', { items }).catch(() => {}); },
    notify: (text) => toast(text, { error: true }),
  });
  flowMade = true;
  tabsToFlow();
  // The base hears that a task chat was read: when he read it (answerRead: his first action in it after the word, «down»,
  // his word) or made it with his first word — never by the opening or a tile coming
  // on the screen (Gennady 08.12.2026). Only the chat looked at (a tile of the board not on the screen reads nothing).
  function agentRead(chatKey) {
    if (!seenHere()) return;
    agentsCall({ op: 'read', chatKey }).catch((e) => console.warn('[wc] agent read:', e && e.message));
  }
  // A row of the block «Notifications» of Today: the row of the drawer, naming its chat for the board as the lists of the
  // board name theirs (wc-messenger.js lineOf) — a press opens that chat in this tile and only there (wc-board-chat.js),
  // not in the window and then again in the tile. «Calendar», «New orders», «Questions» open as in the feed.
  function noticeLine(r) {
    const n = flow.feed.line ? flow.feed.line(r) : null;
    if (!n || !r) return n;
    const title = String(r.title || '').replace(/\s+/g, ' ').trim();
    let ref = null;
    if (r.kind === 'lex') ref = { chatKey: String(r.key), title: title || 'Chat', kind: 'lex' };
    else if (r.kind === 'agent') {
      const agent = String((r.agent && r.agent.key) || (r.face && r.face.agent) || '');
      if (agent) ref = { kind: 'folder_message', chatKey: String(r.key), agent, title: String(r.sub || '').replace(/\s+/g, ' ').trim() || title || 'Chat' };
    } else if (r.kind === 'person' && r.line && global.LexBlocks) ref = global.LexBlocks.chatRef(r.line);
    if (ref) { n.dataset.boardOpen = '1'; n.__boardRef = ref; }
    return n;
  }
  // The row «Calendar» read by its opening (lex_chat_seen with p_open, contract §3): its yellow number and its dot go here at
  // once — the Dock and the chips with them (readHere, readAnswer) — and the write confirms it.
  const CALENDAR_KEY = '__lex_calendar__';
  // What the calendar is asked to show by its row: the record of its last event (`open` of lex_flow), else the day of today.
  const calendarAt = (open) => Object.assign({ kind: 'calendar', chatKey: CALENDAR_KEY }, open && typeof open === 'object' ? open : { start: Date.now() });
  function calendarRead() {
    const S = global.LexSection;
    if (S && S.readAnswer) S.readAnswer(CALENDAR_KEY);
    seenWrite(CALENDAR_KEY, true).then(() => { if (S && S.answerDone) S.answerDone(CALENDAR_KEY, true); },
      (e) => { if (S && S.answerDone) S.answerDone(CALENDAR_KEY, false); console.warn('[wc] calendar seen:', e && e.message); });
  }
  // Mark as read or Mark as unread of the rows «Calendar» and «New orders» (their ⋯, contract §3): chat_act with the row's
  // key; read — the number and the dot go here at once, as an opening takes them.
  async function markRowRead(key, act) {
    if (!key || (act !== 'read' && act !== 'unread')) return;
    const S = global.LexSection;
    if (act === 'read') { readHere(key, true); if (S && S.readAnswer) S.readAnswer(key); }
    try {
      // the base says `unread` after it (chat_act is no echo write): the numbers are read by that signal, not twice
      await newsRpc('chat_act', { p_op_id: S.newOpId(), p_chat_key: key, p_act: act });
      if (act === 'read') { if (S && S.answerDone) S.answerDone(key, true); if (S && S.readDone) S.readDone(key); }
    } catch (e) {
      if (act === 'read') { if (S && S.answerDone) S.answerDone(key, false); readSettled(key, false); }
      toast('It did not work. Try again.', { error: true });
    }
  }
  // The task chat of an agent opened from Flow or from the board: it stands beside the list, no folder beside it (the
  // folder is the section's: the rail's Agents). The arrow is the press's (none from Flow, «Today» from the board).
  async function openAgentBeside(agent, chatKey) {
    const key = agent && typeof agent === 'object' ? agent.key : agent;
    splitWanted = false;
    railRoom = null;
    const live = ensureSection('agents');
    if (live.closeAside) live.closeAside();
    await openFolderChat('agents', chatKey, () => true, null, null, null);
    return key;
  }
  // The folder of the agent stands beside its chat only when the chat was opened in the section Agents.
  let splitWanted = false;
  // The row of what stands beside the list: its key in Flow.
  function flowKey() {
    if (sectionOn === 'profi') {
      const live = SECTIONS.profi.live;
      return live && live.screen === 'settings' ? null : '__lex_profi_orders__';
    }
    if (sectionOn) return null;
    const id = state.conversationId;
    if (!id) return boardRow();
    if (profiChat && profiChat.order) return `profi:${profiChat.order}`;
    if (profiChat && profiChat.data && profiChat.data.chatKey) return profiChat.data.chatKey;
    return feedRow(id);
  }
  const feedRow = (id) => (!WcHistory.isEmFeedKey(id) ? id
    : global.LexChatProfile && global.LexChatProfile.kindOfKey(id) === 'questions' ? 'questions' : null);
  // On the board the chat open beside the list is the one of the block picked (29.12.2026): its row stands picked, and stays in
  // its place while the chat is open there (lex-flow.js `rolling`).
  function boardRow() {
    const ref = boardOn() && boardChat && boardChat.refIn ? boardChat.refIn(today.active) : null;
    if (!ref) {
      // New orders and the calendar have a row of the list as a chat has (01.01.2027)
      const b = boardOn() ? today.block(today.active) : null;
      const section = b && b.ref && b.ref.section;
      return section === 'profi' && b.ref.at === 'feed' ? '__lex_profi_orders__' : section === 'calendar' ? CALENDAR_KEY : null;
    }
    return ref.order ? `profi:${ref.order}` : ref.chatKey ? feedRow(String(ref.chatKey)) : null;
  }
  // ── The blocks «Today» over the main page (lex-today.js; docs/archive/PLAN-HOME-TODAY-FLOW.md, iteration 1) ──────────────
  // «Waiting for you» and «Day» stand first in the column, under the bar with the tabs (#wc-today, out of the list of
  // the people: the tabs of the page lie in the bar of the window, and the list keeps its own scroll under the blocks).
  // Only on the main page, so only for an account with chats of people: an account without them never asks the service.
  // A line opens what it opens at its own place; the arrow back leads to the main page, as after a notification.
  let todayPress = 0;
  const todayWanted = () => { const mine = ++todayPress; return () => mine === todayPress; };
  // ── The spaces of the main page (zahod 4 of docs/archive/PLAN-HOME-BLOCKS.md; wc-spaces.js, wc-messenger.js) ────────────────
  // Lex (the main board, the mark of Lex), People, Agents, Docs, News and Gennady's own, each a board of its own in the same
  // place (#wc-today), listed on the rail. The list of the own spaces and of what was taken off the rail lives in the account by the door of the layouts (homeLayout.spaces); a change
  // of it from another window comes by the signal «home_layout». The blocks of lists of chats — «Messengers», «Pinned»,
  // «Agent chats» — read the list of Flow on their own while one of them stands on the screen.
  spacesReg = global.WcSpaces ? global.WcSpaces.store({
    read: (show) => global.LexReads.twice(() => kept('lex_home_layout', { p_space: 'spaces' }),
      () => WcBus.call('WC_HOME_LAYOUT', { space: 'spaces' }), show),
    put: (body) => WcBus.call('WC_HOME_LAYOUT_PUT', { body }),
    signals,
    last: () => (topSeen() || {}).list || null,
    onList: () => {
      if (panel) panel.paint();
      paintPlaceBar();
      paintDrawerPlaces();
      if (screens) screens.listCame();
      // The space on the screen is gone (deleted or taken off the rail here or in another window, or its making undone):
      // the main board. A section opened from the rail or «Sections» over it stays: only the board under it changes.
      if (spaceLives(today.space)) paintHome();
      else if (railRoom && sectionOn && !sectionBack.target) { today.setSpace('today'); paintHome(); boardSaid(); }
      else goSpace('today');
    },
  }) : null;
  // The chats opened last from «Messengers» on this device, newest first: «Recent» of its search.
  const OPENED_MAX = 12;
  const openedKey = () => { try { const x = WcAuth.session(); return x && x.user && x.user.id ? `lexChatsOpened:${x.user.id}` : ''; } catch (_) { return ''; } };
  function openedChats() {
    try { const v = JSON.parse(global.localStorage.getItem(openedKey()) || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch (_) { return []; }
  }
  function chatOpened(key) {
    const k = openedKey();
    if (!k || !key) return;
    try { global.localStorage.setItem(k, JSON.stringify([String(key)].concat(openedChats().filter((x) => x !== String(key))).slice(0, OPENED_MAX))); } catch (_) { /* not kept */ }
  }
  // The windows and the menus of the folders: the chats they take are the lists', archived ones too.
  const chatMark = (id) => {
    const M = global.LexMessage;
    const n = M && M.avatarMark && M.CHANNELS && M.CHANNELS[id] ? M.avatarMark(id, 48).querySelector('svg') : null;
    return n ? n.cloneNode(true) : global.LexSection.markSvg(global.LexSection.PAGE_MARKS.people, 16, 2);
  };
  const CHANNEL_WORD = { telegram: 'Telegram', whatsapp: 'WhatsApp', max: 'Max', gmail: 'Gmail', profi: 'Profi.ru' };
  const folderUi = folders ? global.WcFolders.ui({
    folders,
    chats: () => (lists ? lists.members() : []).map((c) => ({
      key: c.key, title: c.title, sub: `${CHANNEL_WORD[c.channel] || 'Chat'}${c.archived ? ' · Archived' : ''}`,
      face: { person: (c.row.line && c.row.line.client) || c.title || '?', photo: (c.row.line && c.row.line.photo) || (c.row.face && c.row.face.photo) || null, io: global.LexFileAttach && global.LexFileAttach.webIo },
    })),
    ready: () => { if (lists) lists.readArchive(); },
    unreadIn: (tab) => (lists ? lists.unreadRows(tab).length : 0),
    markRead: (tab) => markTabRead(tab),
    mark: chatMark,
  }) : null;
  // «Mark as read» of a tab: each of its chats by the one door of every list (chat_act); the numbers go at once.
  async function markTabRead(tab) {
    const keys = lists.unreadRows(tab).map((r) => r.line && r.line.chatKey).filter(Boolean);
    const orders = lists.unreadRows(tab).map((r) => r.line && r.line.order).filter(Boolean);
    const u = global.LexSection.unread();
    const without = (m, list) => { const out = Object.assign({}, m); for (const k of list) delete out[k]; return out; };
    global.LexSection.setUnread(Object.assign({}, u, { chats: without(u.chats, keys), orders: without(u.orders, orders) }));
    flow.repaintChips();
    lists.numbers();
    let bad = false;
    for (const k of keys) {
      try { await newsRpc('chat_act', { p_op_id: global.LexSection.newOpId(), p_chat_key: k, p_act: 'read' }); } catch (e) { bad = true; console.warn('[wc] mark a tab read:', e && e.message); }
    }
    readUnread();
    if (bad) toast('Not all chats were marked.', { error: true });
  }
  const lists = global.WcMessenger ? global.WcMessenger.create({
    read,
    folders,
    ui: folderUi,
    signals: quietSignals,
    // The one read of lex_flow on the page is Flow's (lex-flow.js feed): the lists take its answer.
    feed: flow.feed || null,
    rev: () => flow.titlesRev || 0,
    turnsOf: (ref) => boardTurnsOf(ref),
    line: (c) => flow.line(c),
    kept: { take: (id) => (boardKept ? boardKept.take(`${today.space}|${id}`, 'list') : null), write: (id, v) => { if (boardKept) boardKept.write(`${today.space}|${id}`, 'list', v); } },
    agentLine: (r) => (flow.agentLine ? flow.agentLine(r) : null),
    space: () => today.space,
    // The search in the head of «Messengers» (lex-search.js; lex_search of the server).
    search: {
      ask: (q, cursor, signal) => WcBus.call('WC_NEWS_RPC', { name: 'lex_search', signal, args: Object.assign({ p_query: q, p_scope: 'people' }, cursor ? { p_cursor_at: cursor.at, p_cursor_id: cursor.id } : {}) }),
      recent: () => openedChats(),
      opened: (key) => chatOpened(key),
      pick: (id, ref, found) => !!(boardChat && boardChat.openFound(id, ref, found)),
      changed: (slot, words) => { if (boardChat) boardChat.light(slot, words); },
      keep: { take: (slot) => (boardKept ? boardKept.take(slot, 'search') : null), write: (slot, v) => { if (boardKept) boardKept.write(slot, 'search', v); } },
    },
    tabs: (o) => WcUI.tabs(o),
    onChange: () => { today.refresh(); paintChatsPanel(); },
    // The grid of tiles (29.11.2026): the line of a chat of Lex as Flow draws it, the archive, the chips of the people's
    // sections (the folders), «New chat» in «Chats».
    rowOf: (r) => (flow.rowOf ? flow.rowOf(r) : null),
    rpc: newsRpc,
    chips: () => (flow.chips || []),
    onNew: () => { newChatOnBoard().catch((e) => console.warn('[wc] new chat:', e && e.message)); },
  }) : null;
  // The list follows the server while a tile of it stands on the board or the column of the window of a folder is open.
  let listsOnBoard = false;
  const listsFor = lists ? Object.assign(Object.create(lists), {
    setActive: (on) => { listsOnBoard = !!on; lists.setActive(listsOnBoard || chatsOpen); },
    block: (...a) => lists.block(...a), pane: (...a) => lists.pane(...a), wide: (...a) => lists.wide(...a),
  }) : null;
  // «New chat» of a list (its pencil, in a tile or in the window of a folder): on the board — a new chat of
  // Lex in the tile «Chats» of the space, on the whole board when the tile has no room, with the cursor in its field
  // (wc-board-chat.js openNew); no such tile — the one field rises over the dimmed screen, as from the capsule (В7.64).
  // Before 29.11.2026 the pencil made an empty chat nobody could see: the board stayed as it was (the live pass, 16).
  async function newChatOnBoard() {
    // The tile holds a chat of its own: the caret goes into its field when it is up (wc-board-chat.js openNew).
    if (boardChat && boardChat.openNew()) return;
    await newConversation();
    if (flow.hasPeople) await openQuick('type');
    else WcComposer.focus({ raiseKeyboard: true });
  }
  // The tiles off the board let go of what stood in them: chats, screens, sections, units.
  function syncTiles() {
    if (boardChat) boardChat.sync();
    if (boardSection) boardSection.sync();
    if (boardUnit) boardUnit.sync((id) => !!today.block(id));
    boardSaid();
  }
  // Where a press inside a tile of the board opens: in that tile, and only there, at any size (wc-board-open.js; Gennady
  // 04.12.2026). No press adds a tile beside or puts a tile on the whole board. What comes from outside the board (a
  // notification, a link, «Forward to…», «Sections ▸», ⌘2) is decided there too (outside): lit where it stands, else on the
  // board on the screen, in this window or another; no block for it on any screen — the window of Lex in the corner of
  // this window (showThing). The board itself never changes for it: no space switched to, no tile added.
  const boardOpen = global.WcBoardOpen.create({
    board: () => boardOn(),
    unitPress: (id, row, ref) => !!(boardUnit && boardUnit.press(id, row, ref)),
    chatIn: (id, ref) => !!(boardChat && boardChat.openIn(id, ref)),
    section: (id, spec) => !!(boardSection && boardSection.open(id, spec)),
    page: (id, pid) => !!((boardUnit && boardUnit.pickPage(id, pid)) || (boardSection && boardSection.open(id, { section: 'docs', page: pid, back: tileName(id) }))),
    // What comes from outside the board (showThing; Gennady 09.12.2026): a block of it open on the screen of this window —
    // lit there; else on the screen of another window — that window; else the window of Lex in the corner of this one.
    lit: (thing, wanted) => { const ok = lightThing(thing, wanted); if (ok) shellHere(); return ok; },
    elsewhere: (thing) => elsewhere(thing),
    // No block for it: a block of it on the right of the place on the screen (18.12.2026), lit.
    one: () => !!soloSpace,
    alone: (thing, wanted) => { if (!wanted()) return false; shellHere(); return openThingAlone(thing, wanted); },
  });
  // What a tile of the board opens stands in that tile (wc-board-section.js): the section in its own frame, «‹» back to
  // what the tile showed. from — the tile pressed; none (the blocks of a narrow window) — false.
  const inTile = (from, spec) => boardOpen.press(from, Object.assign({ back: tileName(from) }, spec));
  const TILE_NAMES = { day: 'Day', meeting: 'Next meeting', shopping: 'Shopping list', waiting: 'Your move', agents: 'Agents', news: 'News', notifications: 'Notifications' };
  const tileName = (id) => TILE_NAMES[id] || ({ doc: 'the page', pages: 'Docs' })[global.LexBlocks.kindOf(id)] || 'the block';
  // What waits for the board (until, below): declared before the board, which says each drawing of its own (onPaint).
  const boardWaiters = new Set();
  // The blocks «Today» of a narrow window (lex-today.js): «Waiting for you» and «Day» over the list of the people.
  const cards = global.LexToday.create({
    host: document.getElementById('wc-today'),
    read: (show) => global.LexReads.twice(() => kept('today', {}), () => WcBus.call('WC_TODAY'), show),
    signals: quietSignals,
    line: (c) => flow.line(c),
    openAgent: (key, chatKey, from) => {
      // A row of an agent in a tile of the board («Agents», «Your move»): in that tile and only there — its task chat, an
      // agent with none — the section Agents at that agent (wc-board-open.js).
      if (chatKey && boardOpen.press(from, { ref: { kind: 'folder_message', chatKey, agent: key, title: 'Agent' } })) return;
      if (!chatKey && inTile(from, { section: 'agents', agent: key })) return;
      const wanted = todayWanted();
      // No tile pressed: on the board — its block, else the window of Lex; a window without the board — the task chat in
      // Flow, beside the list, its arrow back to Today; an agent with no chat — its folder.
      boardFirst(chatKey ? { ref: { kind: 'folder_message', chatKey, agent: key, title: 'Agent' } } : { section: 'agents', agent: key },
        () => (chatKey ? openAgentBeside(key, chatKey)
          : showSection('agents', { enter: (live) => { live.enter(key); }, back: true, wanted }))
          .catch((e) => toast('The chat did not open. ' + ((e && e.message) || ''), { error: true })));
    },
    agentMenu: (key, name) => { const live = unitAgents(); return live && live.menuOf ? live.menuOf({ key, name: name || key }) : null; },
    showFeed: (from) => {
      if (inTile(from, { section: 'profi' })) return;
      boardFirst({ section: 'profi', at: 'feed' }, () => showProfi('feed', null, todayWanted()).catch((e) => console.warn('[wc] today feed:', e && e.message)));
    },
    openQuestions: (from) => {
      // The feed of questions is a chat: it stands in the tile as any chat a row of it names.
      if (from && boardOn() && boardChat && boardChat.openHere(from, { kind: 'lex', chatKey: '__lex_em_question__', title: 'Questions' })) return;
      const wanted = todayWanted();
      boardFirst({ ref: QUESTIONS_REF() }, () => openEmFeed('question', wanted, null, mainTarget())
        .catch((e) => toast('The feed did not open. ' + ((e && e.message) || ''), { error: true })));
    },
    // rec — the record pressed ({ item, occurrence }, the widget of the calendar): its sheet opens on its day.
    openCalendar: (at, from, rec) => {
      const reveal = at != null ? Object.assign({ start: at }, rec && rec.item ? { item: rec.item, occurrence: rec.occurrence || null } : {}) : null;
      if (inTile(from, { section: 'calendar', reveal })) return;
      const wanted = todayWanted();
      boardFirst(Object.assign({ section: 'calendar' }, reveal ? { reveal } : null), () => showSection('calendar', {
        enter: (live) => { if (reveal && live.reveal) live.reveal(reveal); }, wanted, from: mainTarget(),
      }).catch((e) => console.warn('[wc] today calendar:', e && e.message)));
    },
    openShopping: (from) => {
      if (inTile(from, { section: 'shopping' })) return;
      boardFirst({ section: 'shopping' }, () => showSection('shopping', { wanted: todayWanted(), from: mainTarget() })
        .catch((e) => console.warn('[wc] today shopping:', e && e.message)));
    },
    onShown: (on) => {
      const main = document.querySelector('.wc-main');
      if (main) main.classList.toggle('has-today', on);
    },
    newsPull: () => null,
    openAgents: (from) => {
      if (inTile(from, { section: 'agents' })) return;
      boardFirst({ section: 'agents' }, () => showSection('agents', { wanted: todayWanted(), from: mainTarget() })
        .catch((e) => console.warn('[wc] today agents:', e && e.message)));
    },
    openNews: (row, from) => {
      if (!(row && row.card) && inTile(from, { section: 'news' })) return;
      // A letter of a tile «News» on the board: its chat in that tile and only there (wc-board-open.js).
      if (row && row.card && from && boardOn()) {
        newsRpc('open_news_item', { p_op_id: global.LexSection.newOpId(), p_item_id: String(row.card) })
          .then((r) => { if (r && r.chatKey) newsOpened.set(String(row.card), { chatKey: r.chatKey, title: r.title || row.title || 'News' });
            if (r && r.chatKey) boardOpen.press(from, { ref: { kind: 'lex', chatKey: r.chatKey, title: r.title || row.title || 'News' } }); })
          .catch((e) => toast('The news did not open. ' + ((e && e.message) || ''), { error: true }));
        return;
      }
      const wanted = todayWanted();
      const full = () => openNewsLetter(row, wanted).catch((e) => toast('The news did not open. ' + ((e && e.message) || ''), { error: true }));
      // The window with the board, no tile pressed: News, or the chat of the letter — its block, else the window of Lex.
      if (boardMay() && !(row && row.card)) { boardFirst({ section: 'news' }, full); return; }
      if (boardMay()) {
        newsRpc('open_news_item', { p_op_id: global.LexSection.newOpId(), p_item_id: String(row.card) })
          .then((r) => { if (r && r.chatKey) boardFirst({ ref: { kind: 'lex', chatKey: r.chatKey, title: r.title || row.title || 'News' } }, full); })
          .catch((e) => toast('The news did not open. ' + ((e && e.message) || ''), { error: true }));
        return;
      }
      full();
    },
    checkShopping: (id, done) => ensureSection('shopping').check(id, done),
    // The circle of a reminder of the day (2026-12-09, one way with the lists of the calendar, wc-calendar.js pressCircle):
    // «seen» to the base at once, «Done» with Undo for 4 s (В7.17); Undo — the reverse, back() brings the row back.
    // «New reminder» of the widget of the reminders (Rem24, Rem43): a reminder of today at the next whole hour.
    addReminder: (title) => {
      const now = new Date();
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Math.min(now.getHours() + 1, 23), 0);
      return calendarCall('', null, { op: 'create', kind: 'reminder', title, start: at.toISOString(), loud: false, lex: { command: global.LexSection.newOpId() } })
        .catch((e) => toast((e && e.status && e.message) || 'No connection to the Lex server.', { error: true }));
    },
    seenReminder: (item, back) => {
      let undone = false;
      toast('Done', { action: { label: 'Undo', onClick: () => {
        undone = true;
        back();
        calendarCall('', null, { op: 'seen', item, undo: true, note: 'Геннадий нажал Undo в Lex', lex: { command: global.LexSection.newOpId() } })
          .catch((e) => toast((e && e.status && e.message) || 'No connection to the Lex server.', { error: true }));
      } } });
      calendarCall('', null, { op: 'seen', item, note: 'Геннадий в «Сегодня» Lex', lex: { command: global.LexSection.newOpId() } })
        .catch((e) => { if (undone) return; back(); toast((e && e.status && e.message) || 'No connection to the Lex server.', { error: true }); });
    },
  });
  // The places of a wide window and their blocks (wc-places.js, lex-blocks.js; 18.12.2026): `today` — the place on the
  // screen, its blocks, its window of Lex. The modules of the blocks (wc-board-*.js) know it by that name.
  const PLACE_MAIN = {
    people: { id: 'messenger', kind: 'messenger' },
    agents: { id: 'agents', kind: 'agents' },
    docs: { id: 'pages', kind: 'pages' },
    news: { id: 'news', kind: 'news' },
    wait: { id: 'waiting', kind: 'wait' },
    calendar: global.LexBlocks.pullBlock({ tile: { kind: 'section', ref: { section: 'calendar' } } }),
  };
  // The screens of the sidebar (webchat/wc-screens.js): the plain one — a chat pressed in the list, alone —, the ones he pinned, the
  // two «+».
  let placesApi = null;
  const LIST_MARK = { messenger: 'people', pinned: 'pin', agentchats: 'agents', lexchats: 'chats' };
  function sectionOfScreen(id) {
    const S = global.LexSection;
    if (id === 'wait' || id === 'waiting' || id === 'questions') return { title: S.ENTRY_TITLES.questions, mark: PLACE_MARK.wait, has: true };
    if (LIST_MARK[id]) return { title: id === 'messenger' ? 'People' : BLOCK_NAMES[id], mark: S.PAGE_MARKS[LIST_MARK[id]] || S.MARKS.section[LIST_MARK[id]], has: true };
    if (id === 'orders') return { title: 'New orders', mark: S.MARKS.section.orders, has: true };
    return { title: S.ENTRY_TITLES[id] || (boardSection && boardSection.NAMES && boardSection.NAMES[id]) || '', mark: S.MARKS.section[id] || S.PAGE_MARKS.space, has: hasSection(id) };
  }
  // The rows of the list by their chat and by their order, made once per answer.
  const rowsBy = { answer: null, map: new Map() };
  function rowOfWord(w) {
    const a = flow.feed && flow.feed.answer;
    if (a !== rowsBy.answer) {
      rowsBy.answer = a;
      rowsBy.map = new Map();
      for (const r of (a && a.rows) || []) {
        if (r.line && r.line.order) rowsBy.map.set(`o:${r.line.order}`, r);
        rowsBy.map.set(`c:${(r.line && r.line.chatKey) || r.key}`, r);
      }
    }
    return rowsBy.map.get(w) || null;
  }
  const screens = global.WcScreens && boardWindow && spacesReg ? global.WcScreens.create({
    places: () => placesApi, reg: spacesReg, on: () => !soloSpace,
    account: () => placeAccount(),
    rowOf: rowOfWord, section: sectionOfScreen,
    waiting: (r) => global.LexFlow.allMark(r, global.LexSection.iconShares ? global.LexSection.iconShares() : null) === 'number',
    newChat: () => ({ kind: 'lex', chatKey: newChatKey(), title: 'Lex' }),
    show: (run) => { if (boardChat) boardChat.leave(); const out = run(); goMode('today'); boardSaid(); return out; },
    go: (id) => goSpace(id),
    menu: (anchor, items) => WcUI.menu(anchor, items), say: (text) => toast(text),
    svg: (paths) => global.LexSection.markSvg(paths, 16, 2),
    marks: Object.assign({ wait: PLACE_MARK.wait, home: PLACE_MARK.today }, global.LexSection.PAGE_MARKS),
  }) : null;
  const today = global.WcPlaces.create({
    host: document.getElementById('wc-blocks'),
    on: () => boardOn(),
    first: () => (screens ? screens.first() : 'today'),
    isLocal: (id) => !!screens && screens.isPlain(id),
    localLayout: (id) => (screens ? screens.layout(id) : null),
    changed: (sp, l) => { if (screens) screens.changed(sp, l); },
    closed: (sp, l) => { if (screens) screens.closed(sp, l); },
    signals: quietSignals,
    layout: {
      read: (show, key) => global.LexReads.twice(() => kept('lex_home_layout', { p_space: key }),
        () => WcBus.call('WC_HOME_LAYOUT', { space: key }), show),
      peek: (key) => kept('lex_home_layout', { p_space: key }),
      put: (body) => WcBus.call('WC_HOME_LAYOUT_PUT', { body }),
    },
    // The carry of the layouts of before is shown, not written: ?blocksDry=1 (the eye on the owner's account).
    dry: () => /[?&]blocksDry=1\b/.test(String(global.location && global.location.search)) || !!global.__lexBlocksDry,
    refused: (sp, why) => toast(`The blocks of ${spaceNameOf(sp)} were not moved from the old board: ${why}`, { error: true }),
    nameOf: (id) => (screens && screens.isPlain(id) ? screens.plainName() || 'Chat'
      : spacesReg ? spacesReg.nameOf(id) || (spacesReg.ready || !screens ? '' : screens.nameAtStart(id)) : (id === 'today' ? 'Main' : '')),
    // Main with no blocks: the main chat with Lex, as the item «Lex» of before (Gennady 19.12.2026: «вместо Lex поставить
    // Main») — the chat of Main's window of Lex in one block (the window then is a new chat of its own, LexBlocks.blockOf),
    // or a new chat of Lex that takes its key when its first word is sent (rekeyChat).
    mainOf: (sp, l) => {
      if (PLACE_MAIN[sp]) return Object.assign({}, PLACE_MAIN[sp]);
      if (sp !== 'today') return null;
      const c = l && l.lex && l.lex.chat && l.lex.chat.chatKey ? l.lex.chat : null;
      return { id: 'lexhome', kind: 'chat', chats: [c ? Object.assign({ kind: 'lex', title: 'Lex' }, c) : { kind: 'lex', chatKey: newChatKey(), title: 'Lex' }] };
    },
    stays: (sp) => sp === 'docs' || sp === 'calendar',
    waitRef: () => QUESTIONS_REF(),
    unit: (id, dims, block) => (boardUnit && boardOn() ? boardUnit.tile(id, dims, block) : null),
    over: (id, dims) => (boardSection && boardOn() ? boardSection.over(id, dims) : null),
    whole: (id, dims) => (boardSection && boardOn() ? boardSection.whole(id, dims) : null),
    live: (id, dims, block) => (boardChat ? boardChat.live(id, dims, block) : null),
    chatBlock: (block, dims) => (boardChat ? boardChat.chatBlock(block, dims) : null),
    tileOf: (kind, id, dims, tile) => (kind === 'section' ? (boardSection && boardOn() ? boardSection.sectionTile(id, dims, tile) : null) : kind === 'entity' ? (boardChat ? boardChat.entTile(id, dims, tile) : null)
      : boardDoc ? boardDoc.tile(kind, id, dims, tile) : null),
    lists: listsFor,
    pickOf: (id) => (boardChat ? boardChat.pickOf(id) : null),
    unitDock: (id, ref) => (boardUnit ? boardUnit.dock(id, ref) : null),
    pulled: (sp, id, on, pull) => { WcUI.closeMenu(); if (boardChat) boardChat.pulled(sp, id, on, !!(pull && pull.loud)); },
    // A section pressed or carried at a thing inside it (the row «Calendar»: the record of its last event): shown there; the row is read.
    asked: (id, spec) => {
      const section = spec.tile && spec.tile.ref && spec.tile.ref.section;
      if (!section || !boardSection) return;
      if (section === 'calendar') calendarRead();
      boardSection.show(id, { section, reveal: spec.reveal });
    },
    headOf: (id, block) => blockHead(id, block),
    menu: (id, anchor) => blockMenu(id, anchor),
    hasMenu: (id, sp) => blockHasMenu(id, sp),
    ghostOf: (spec, node) => ghostOf(spec, node),
    carrying: (on) => { if (!on && panel) panel.apply(); },
    // The window of Lex raised: the keys to its field.
    raised: (sp, on) => { if (on && boardChat && boardChat.focusField) boardChat.focusField(`${sp}|${global.LexBlocks.CORNER}`); },
    onShown: () => boardSaid(),
    onLayout: () => { Promise.resolve().then(() => { if (!today.busy) syncTiles(); boardMoved(); paintPlaceBar(); pickOpen(); }); },
    // (a place back on the screen keeps the heads it had: the names that came meanwhile are looked at now)
    onPaint: () => { boardMoved(); pickOpen(); if (boardChat) boardChat.namesCame(); },
  });
  placesApi = today;
  // The place of a window of its own for a block of the board (docs/spec/20-chat.md, «Отдельное окно блока»): a chat block or a row of a
  // list — that chat; «Day» — the Calendar; a folder tile — that folder; a document tile — that page; a list of chats — the
  // list of the chats; the others have no window yet.
  function blockWindowPlace(spec, block) {
    const chatOf = (ref) => {
      if (!ref) return null;
      if (ref.order) return { view: 'chat', kind: 'profi_message', chatKey: ref.chatKey || `__lex_profi__${ref.order}`, order: ref.order };
      if (!ref.chatKey) return null;
      if (ref.folder) return { view: 'chat', kind: 'folder_message', chatKey: ref.chatKey, folder: ref.folder };
      return { view: 'chat', chatKey: ref.chatKey };
    };
    if (spec && spec.kind === 'row') return chatOf(spec.ref);
    const b = block || (spec && spec.block);
    if (global.LexBlocks && global.LexBlocks.isChat(b)) return chatOf(b.chats[0]);
    const id = (b && b.id) || (spec && spec.id) || '';
    if (id === 'day' || id === 'month') return { view: 'calendar' };
    const kind = global.LexBlocks ? global.LexBlocks.kindOf(id) : '';
    const ref = (b && b.ref) || {};
    if (kind === 'folder' && ref.folder) return { view: 'folder', key: String(ref.folder).replace(/^folder:/, '') };
    if (kind === 'doc' && ref.page) return { view: 'doc', key: ref.page };
    // a block of the calendar and of a page of Docs open in its list have windows of their own (QA 19.12.2026, 17)
    if (kind === 'section' && ref.section === 'calendar') return { view: 'calendar' };
    if (kind === 'pages' && (ref.page || (Array.isArray(b && b.path) && b.path[0]))) return { view: 'doc', key: ref.page || b.path[0] };
    if (id === 'messenger' || id === 'pinned' || id === 'agentchats' || id === 'waiting') return { view: 'chats' };
    return null;
  }
  // A space that can stand on the screen: at the top, the plain screen of this window — or the built in one off the top that this very
  // window holds (soloSpace) or an address asked for (`?go=place/people`): it is whole.
  let askedPlace = '';
  const spaceLives = (id) => !!spacesReg && (spacesReg.has(id) || (!!screens && screens.isPlain(id)) || ((id === soloSpace || id === askedPlace) && spacesReg.isBuiltin(id)));
  // A space on the screen: its board in the mode Today (a chat open inside a block of another space is left).
  function goSpace(id) {
    if (!spaceLives(id)) id = 'today';
    // A chat open over the board of the space left goes with it (a new chat not yet sent has no conversation to clear).
    if (boardChat) boardChat.leave();
    // The menu «Add block» belongs to the board it opened over.
    today.setSpace(id);
    goMode('today');
    // Another space on the screen: the main process of the Mac app learns what this window holds now (a space already
    // read draws without a new layout, so onLayout does not say it).
    boardSaid();
    if (screens) screens.went();
  }
  // Rename: the name asked in a dialog (empty or taken asks again).
  async function renameSpace(id) {
    let name = spaceNameOf(id);
    let body = null;
    for (;;) {
      const v = await WcUI.prompt('Rename', name, { body, okText: 'Rename', maxlength: 40 });
      if (v == null) return;
      name = String(v).trim();
      if (!name) { body = 'Enter a name.'; continue; }
      if (spacesReg.taken(name, id)) { body = 'Another place has this name.'; continue; }
      break;
    }
    spacesReg.rename(id, name);
  }
  // The menu of a screen in the sidebar (⋯ under the mouse, the right click): Rename; Delete for his own, Hide for a built in one
  // (the «+» brings it back). No question: what stood in a screen stays in the list (Gennady 01.01.2027). done() — the menu closed.
  function placeMenu(key, anchor, done) {
    if (!spacesReg) { if (done) done(); return; }
    const own = spacesReg.isOwn(key);
    WcUI.menu(anchor, [{ label: 'Rename', icon: 'pencil', onSelect: () => renameSpace(key) },
      screens ? { label: own ? 'Delete' : 'Hide', icon: own ? 'trash' : 'archive', onSelect: () => screens.remove(key) } : null].filter(Boolean), { onClose: done });
  }
  const spaceNameOf = (id) => (id === 'today' ? 'Main' : (spacesReg && spacesReg.nameOf(id)) || 'space');
  // The name of the window of a space (its title: Mission Control, ⌘`, the Window menu) — «People — Lex», as a chat's.
  function paintSpaceTitle() {
    if (soloSpace) document.title = soloSpace === 'today' ? 'Lex' : `${spaceNameOf(soloSpace)} — Lex`;
  }
  // ── The head of a block, its menu, the card under the hand ──
  // The pill of a block whose content has no head of its own (a list, a section, «Ждёт тебя»): its mark and its name.
  // A chat, a page and the screen of whom a chat is with draw their own (wc-board-chat.js, wc-board-doc.js).
  const BLOCK_NAMES = { messenger: 'Messengers', agents: 'Agents', pages: 'Docs', news: 'News', pinned: 'Pinned', agentchats: 'Agent chats', lexchats: 'Chats' };
  function blockHead(id, block) {
    // A section has its own pill in its bar (its title): only the lists of chats, agents and pages get the engine's pill.
    // Every block's content draws its own head (a chat's pill, a section's bar, a unit's title): none from the engine.
    if (block) return null;
    const S = global.LexSection;
    const r = block.ref || {};
    let name = BLOCK_NAMES[block.kind] || BLOCK_NAMES[id] || '';
    let face = null;
    if (block.kind === 'folder' && r.agent) {
      const live = hasSection('agents') ? unitAgents() : null;
      const a = live && live.agents ? live.agents().find((x) => x && x.key === r.agent) : null;
      name = (a && a.name) || r.title || 'Agent';
      try { face = S.agentFace(r.agent, { size: 28 }); } catch (_) { face = null; }
    } else if (block.kind === 'folder') {
      name = (folders && r.folder ? folders.titleOf(String(r.folder).replace(/^tab:/, '')) : '') || r.title || 'Folder';
      face = S.markSvg(S.PAGE_MARKS.folder, 16, 2);
    } else if (block.kind === 'section') {
      name = (boardSection && boardSection.NAMES && boardSection.NAMES[r.section]) || (SECTIONS[r.section] && SECTIONS[r.section].title) || r.section || 'Section';
      face = S.markSvg(S.MARKS.section[r.section] || S.MARKS.section.agents, 16, 2);
    } else {
      face = S.markSvg(block.kind === 'messenger' ? S.PAGE_MARKS.people : S.MARKS.section[block.kind === 'pages' ? 'docs' : block.kind] || S.PAGE_MARKS.chat, 16, 2);
    }
    return name ? { name, face } : null;
  }
  // ⋯ of a block: what its content can do (its section, its chat), «Open in new window», «Close the block».
  function blockMenuItems(id) {
    const t = today.block(id);
    if (!t) return [];
    const items = tileContentItems(id).filter((x) => !/new window/i.test(String(x.label || '')));
    const win = global.LexChatWindow && !soloWin ? global.LexChatWindow.item(blockWindowPlace({ kind: 'block', id }, t)) : null;
    if (items.length) items.push({ separator: true });
    if (win) items.push({ label: 'Open in new window', icon: win.icon, onSelect: win.run });
    if (!today.canClose || today.canClose(id)) items.push({ label: 'Close the block', icon: 'x', onSelect: () => today.removeBlock(id) });
    // no line first, last or twice in a row (the tester 19.12.2026: two lines in a row in the menus of People and Calendar)
    const out = [];
    for (const x of items) if (!x.separator || (out.length && !out[out.length - 1].separator)) out.push(x);
    while (out.length && out[out.length - 1].separator) out.pop();
    return out;
  }
  function blockMenu(id, anchor) {
    const items = blockMenuItems(id);
    if (items.length) WcUI.menu(anchor, items);
  }
  // A block with nothing in its ⋯ draws none (lex-blocks.js hasMenu): asked only on the place on the screen — the items
  // read today's blocks.
  function blockHasMenu(id, sp) {
    // the first draws come before `today` is made (WcPlaces.create draws as it starts): ⋯ stays as it was
    try { return sp !== today.space || blockMenuItems(id).length > 0; } catch (_) { return true; }
  }
  // The card under the hand: the face 28 and the name of what is carried (a chat, a place, a row of a list).
  function ghostOf(spec, node) {
    const S = global.LexSection;
    const M = global.LexMessage;
    if (spec && spec.place) {
      const p = placesNow().find((x) => x.key === spec.place);
      return { name: p ? p.name : spaceNameOf(spec.place), face: S.markSvg(p ? p.mark : S.PAGE_MARKS.space, 16, 2) };
    }
    const ref = spec && spec.ref;
    if (ref) {
      const name = String(ref.client || ref.title || 'Chat').split(/\s[|·]\s/)[0].trim();
      let face = null;
      try {
        if (ref.agent && ref.kind === 'folder_message') face = S.agentFace(ref.agent, { size: 28 });
        else if (ref.kind === 'lex' && global.LexBrandMark) { face = document.createElement('span'); face.innerHTML = global.LexBrandMark.svgMarkup(16); }
        else if (M) face = M.avatar(name, { size: 28 });
      } catch (_) { face = null; }
      return { name, face };
    }
    const title = node && node.querySelector ? node.querySelector('.lex-section-row-title, .lex-today-title') : null;
    return { name: (title && title.textContent.trim()) || 'Block', face: null };
  }
  // A thing from outside that stands nowhere here (wc-board-open.js alone): alone on the plain screen, no screen of his changes
  // (Gennady 01.01.2027; 18–31.12.2026 a block on the right of the place on the screen), then shown in it as a press would (its
  // message, its day, its agent's screen) and lit. The window of one place has no other screen: on its right.
  function specOfThing(thing) {
    if (thing.ref) return { ref: listedRef(thing.ref) };
    if (thing.block) return { block: thing.block };
    if (thing.folder) return { tile: { kind: 'folder', ref: { folder: thing.folder, title: thing.title || '' } } };
    if (thing.agent && thing.screen) return { tile: { kind: 'folder', ref: { agent: thing.agent } } };
    if (thing.section && UNIT_OF[thing.section] && Object.keys(thing).every((k) => k === 'section' || !thing[k])) {
      const kind = UNIT_OF[thing.section];
      return { block: { id: kind, kind } };
    }
    // (New orders as its row of the list carries it: one block for both, flowSpecOf)
    if (thing.section) return { tile: { kind: 'section', ref: Object.assign({ section: thing.section }, thing.section === 'profi' && thing.at === 'feed' ? { at: 'feed' } : null) } };
    return null;
  }
  // The calendar has a screen of its own at the top: what comes of it — a notification, a link, its row of the list — opens there
  // (Gennady 01.01.2027: «календарь будет открываться у себя»), taken off the top or not. → its block, or null.
  async function calendarScreen(wanted) {
    const block = () => today.tiles().find((x) => x.ref && x.ref.section === 'calendar');
    askedPlace = 'calendar';
    if (today.space !== 'calendar' || !boardOn()) goSpace('calendar');
    await until(() => today.space !== 'calendar' || (today.ready && !!block()), 8000, wanted || (() => true));
    return today.space === 'calendar' && block() ? block().id : null;
  }
  async function openThingAlone(thing, wanted) {
    const spec = specOfThing(thing);
    if (!spec || !boardOn()) return false;
    const id = !screens || soloSpace ? today.placeNew(spec) : thing.section === 'calendar' ? await calendarScreen(wanted) : screens.open(spec);
    if (!id) return false;
    await until(() => !today.busy, 2000, wanted);
    if (!wanted()) return true;
    if (lightThing(thing, wanted)) return true;
    if (thing.section) boardOpen.press(id, thing);
    return true;
  }
  // The chats of the board (zahod 3 of docs/archive/PLAN-HOME-BLOCKS.md): a chat pressed in a block opens inside it with the one
  // thread and the one field; a chat block not open shows its line and its last messages (read only); a message carried
  // onto a chat block, or «Forward to…», goes into the draft of that chat — nothing is sent (wc-board-chat.js).
  // The place of a chat of the board for its window (lex-chat-window.js): the same as «Open in new window» names.
  const placeOfRef = (ref) => {
    if (!ref) return null;
    if (ref.kind === 'folder_message' || ref.kind === 'profi_message') return Object.assign({ view: 'chat' }, ref, { title: undefined });
    if (ref.chatKey === EMBED_NEW) return { view: 'chat', chatKey: EMBED_NEW };
    if (isAgentNew(ref.chatKey)) return { view: 'chat', chatKey: ref.chatKey, agent: ref.agent };
    return blockWindowPlace({ kind: 'row', ref });
  };
  // The screen of whom a chat is with — of a tile of the board and of the window's own chat (wc-board-chat.js entity): the
  // card of a person, of an order's client or of a group (lex-person.js mount; person-card), the passport of an agent
  // (wc-agents.js passportCard; Instruction and Memory open the section Agents at them).
  // The card of a person changed in the database of Gennady (the signal `person_card`, its `id` — the number of the
  // person there): an open Contact or page of his card reads it again (lex-person.js `changed`): run(ids) — the people
  // whose cards changed; null — the channel came back and could not say what was missed: read anyway.
  const personChanged = (run) => {
    const f = signals.follow(['person_card'], (signal) => run(signal
      ? (signal.all || [signal]).map((x) => x && x.payload && x.payload.id).filter(Boolean) : null));
    return () => f.stop();
  };
  const whoDeps = {
    person: (body) => WcBus.call('WC_PERSON', { body }),
    personKept: (key) => kept('person_card', { p_chat_key: key }),
    personChanged,
    fileIo: () => (global.LexFileAttach ? global.LexFileAttach.webIo : null),
    agentCard: (key) => {
      const live = ensureSection('agents');
      return live && live.passportCard ? live.passportCard(key, (what) => openAgentGo(key, what)) : null;
    },
  };
  // …in a tile of the board the screens of an agent are the section Agents itself, entered at that agent.
  const boardWho = Object.assign({}, whoDeps, {
    agentPlace: (who, o) => boardSection.screen({ section: 'agents', agent: who.agent.key, at: who.at || 'passport' }, o),
  });
  // Every chat of the board live in its own tile at once: the window of that chat embedded there (wc-board-live.js).
  // The window of a space (?window=space) holds the board too, so it holds the layer as the main window does: without it a
  // chat tile there was a still copy and a chat pressed in a unit «list + open» never opened on its right (30.11.2026).
  // No other window draws the board; a frame of a tile (embed) never makes a layer of its own.
  // The first rows of the lists of the board are read ahead whenever the lists change (rowsScan above).
  if (!embed && flow.feed && typeof flow.feed.onAnswer === 'function') flow.feed.onAnswer(() => rowsScan());
  boardLive = global.LexBoardLive && global.LexChatWindow && !embed && (!soloWin || soloSpace) ? global.LexBoardLive.create({
    layerParent: document.querySelector('.wc-main'),
    urlOf: (ref) => { const p = placeOfRef(ref); return p ? global.LexChatWindow.urlFor(p) : null; },
    placeOf: placeOfRef,
    // A chat pressed on the board: whether the reply of its order waits in New orders, as its line says.
    pressOf: (ref) => { const feed = ref && ref.order ? listedFeed(ref.order) : undefined; return typeof feed === 'boolean' ? { feed } : {}; },
    on: () => boardOn(),
    stands: (slot) => boardOn() && slot.startsWith(`${today.space}|`) && !!today.block(slot.slice(slot.indexOf('|') + 1)),
    wake: () => today.refresh(),
    slept: (ref) => { if (boardChat) boardChat.asleep(ref); },
    spareUrl: () => { const u = global.LexChatWindow.urlFor({ view: 'chat', chatKey: EMBED_SPARE }); return u ? `${u}${u.includes('?') ? '&' : '?'}embed=1&quiet=1` : null; },
    handAt: () => hands.at,
    // Always this window's (08.12.2026): a frame that opened it itself put a section inside the tile.
    link: (place, msg) => {
      openLexLink(place, msg).catch((e) => console.warn('[wc] link of Lex:', e && e.message));
      return true;
    },
    // «Send to new chat» in a tile: the new chat is this window's (sendToNewChat), the tile keeps its chat.
    newChat: (text, take) => {
      sendToNewChat(text, take).catch((e) => console.warn('[wc] new chat of a tile:', e && e.message));
      return true;
    },
    said: (slot, word, data) => {
      if (word === 'focus' || word === 'act') boardPress = 'chat';
      if (word === 'key' && data && data.k === 'hide') { if (boardUnit) boardUnit.hideKey(slot); return; }
      if (word === 'key' && data && data.k === 'search') { if (panelOn() && panel) panel.findNow(); return; }
      // A right click on an empty place of a live chat: the menu of its tile's content at that point of the page.
      if (word === 'menu' && data) {
        const sp = slot.slice(0, slot.indexOf('|'));
        const id = slot.slice(slot.indexOf('|') + 1).split('~')[0];
        const f = boardLive && boardLive.frameOf(slot);
        if (sp !== today.space || !boardOn() || today.busy || !f) return;
        const items = tileContentItems(id);
        if (!items.length) return;
        const r = f.el.getBoundingClientRect();
        const x = r.left + Number(data.x || 0);
        const y = r.top + Number(data.y || 0);
        WcUI.menu({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 }, items);
        return;
      }
      // A press in a live chat, its field too: its block is the one picked (its name brighter). No key of a chat takes a block
      // off (Gennady 18.12.2026: a block is closed by its ×).
      if (word === 'press' || word === 'field' || word === 'scroll') {
        const sp = slot.slice(0, slot.indexOf('|'));
        const id = slot.slice(slot.indexOf('|') + 1).split('~')[0];
        if (sp !== today.space || !boardOn() || today.busy) return;
        today.activate(id);
        return;
      }
      if (word === 'full' || (word === 'key' && data && (data.k === 'delete' || data.k === 'undo'))) return;
      if (word === 'sent' && data && data.key) tellSent(String(data.key), data.text, slot);
      // A frame read its chat (its opening, the echo of its write) or its write of «seen» ended: the lists are the page's.
      if (word === 'read' && data && data.key) {
        const k = String(data.key);
        // A write of a frame is a write of this window (newsRpc): the numbers asked after it are asked anew. Joined to the ones
        // on their way since before the press, the old count came as the server's word after the read — the dot of a chat of Lex
        // went at 0.1 s and stood again at 0.7 s for good (30.12.2026, check-open-read.mjs «race»).
        if (data.phase !== 'echo') signalEpoch += 1;
        if (data.phase === 'open' || data.phase === 'echo') readHere(k, data.phase === 'open');
        else if (String(data.phase).startsWith('answer')) answerSaid(k, data.phase);
        else readSettled(k, data.phase === 'done');
      }
      if (boardChat) boardChat.said(slot, word, data);
    },
  }) : null;
  boardChat = global.WcBoardChat ? global.WcBoardChat.create({
    today,
    live: boardLive,
    placeOf: placeOfRef,
    placeOpen: () => openPlace(),
    boardMode: () => panelOn() && mode === 'today',
    openKey: () => (sectionOn ? null : state.conversationId || null),
    stands: () => pickOpen(),
    line: (ref) => flow.line(Object.assign({}, ref, { photo: listedPhoto(ref) })),
    photo: (ref) => listedPhoto(ref),
    // The name of an agent by its key, as the row of All and the list of Agents say it («Engineer», not «engineer»): its
    // chat's row of the flow, else the list of Agents if it is built (the head of a tile before its frame names it).
    agentName: (key, chatKey) => {
      const a = (lists && lists.answer) || (flow.feed && flow.feed.answer);
      const rows = a && Array.isArray(a.rows) ? a.rows : [];
      const r = rows.find((x) => x && chatKey && String(x.key || (x.line && x.line.chatKey) || '') === String(chatKey));
      if (r && r.title && r.title !== key) return String(r.title);
      try {
        const live = hasSection('agents') ? unitAgents() : null;
        const it = live && live.agents ? live.agents().find((x) => x && x.key === key) : null;
        return it && it.name ? String(it.name) : '';
      } catch (_) { return ''; }
    },
    // The line of a person's chat as the lists hold it (the device's copy, then the server's): the head of its tile says
    // from its first frame what the frame will say (its messenger under the name), not less (12.12.2026).
    listed: (ref) => listedLine(ref),
    keptTurnsOf: (ref) => boardKeptTurnsOf(ref),
    turnsOf: (ref) => boardTurnsOf(ref),
    keptItemOf: (ref) => boardKeptItemOf(ref),
    wantedItemOf: (ref, want) => boardWantedItemOf(ref, want),
    itemOf: (ref) => boardItemOf(ref),
    wholeItemOf: (ref) => chatItemRead(ref),
    forwardOf: (uid) => (profiChat && typeof profiChat.forwardOf === 'function' ? profiChat.forwardOf(uid) : null),
    copyFile: (path, key, name) => global.LexFileAttach.webCopy(path, key, name).then((r) => (r && r.ok ? r : null)),
    back: () => goMode('today'),
    paint: () => paintHome(),
    menu: (anchor, items) => WcUI.menu(anchor, items),
    windowOf: (ref) => (global.LexChatWindow && !soloWin ? global.LexChatWindow.item(blockWindowPlace({ kind: 'row', ref })) : null),
    // A wide «Messengers» or «Agent chats» (zahod 4): the chat open stands right of its list.
    paneOf: (id, dims, block) => today.paneOf(id, dims, block),
    isList: (id) => !!(today.isList && today.isList(id)),
    // A chat of Lex on the board (29.11.2026): its line as Flow draws it; a press opens it as a chat of Lex. lexName — what
    // that line is called now. Both from the rows of Flow itself: the lists of the board (`lists`) hear the server only while a
    // block of them stands in the place, and Main with chats alone had no name for its chats of Lex (29.12.2026).
    lexLine: (ref) => { const r = flow.rowFor(ref.chatKey); return r ? flow.rowOf(r) : null; },
    lexName: (ref) => flow.nameOf(ref.chatKey),
    // …on the board of the space on the screen it is a thing from outside: lit where it stands, else its block, else the
    // window of Lex (showThing).
    openLex: (key) => {
      const full = () => { openConversation(key, { back: boardWindow ? todayTarget() : undefined }).catch((e) => console.warn('[wc] board lex:', e && e.message)); };
      if (boardMay()) boardFirst({ ref: listedRef({ kind: 'lex', chatKey: key, title: 'Chat' }) }, full).catch((e) => console.warn('[wc] board lex:', e && e.message));
      else full();
    },
    // A chat with no tile to stand in: as a notification (showThing) — lit where it stands, else its block, else the window
    // of Lex; `full` — the window's own way, only in a window without the board.
    onBoard: (ref, full) => {
      if (!boardMay()) return false;
      boardFirst({ ref }, () => { full(); }).catch((e) => console.warn('[wc] board ref:', e && e.message));
      return true;
    },
    // The new chat of Lex is open: no conversation yet, no section, no chat of a folder.
    newOpen: () => !sectionOn && !state.conversationId && !profiChat,
    // The screen of whom a chat of the board is with («Экран сущности из шапки»): boardWho.
    ...boardWho,
    // A row of a unit «list + open» (wc-board-unit.js) pressed; where a press opens — wc-board-open.js.
    open: boardOpen,
    unitFound: (blockId, ref) => !!(boardUnit && boardUnit.found(blockId, ref)),
    unitBack: (blockId) => !!(boardUnit && boardUnit.searchBack(blockId)),
    unitPress: (blockId, row, ref) => !!(boardUnit && boardUnit.press(blockId, row, ref)),
    unitOpen: (blockId, ref, block) => (boardUnit ? boardUnit.openIn(blockId, ref, block) : null),
    unitNamed: (blockId, ref) => { if (boardUnit) boardUnit.named(blockId, ref); },
    kept: boardKept,
    // A letter pulled out of News opens (and is marked read) once its tile stands in view (wc-board-chat.js letterTile).
    // The unit of News knows its letter by the chat the tile holds from now on (newsPull).
    openLetter: (id) => newsRpc('open_news_item', { p_op_id: global.LexSection.newOpId(), p_item_id: String(id) }).then((r) => {
      if (r && r.chatKey) newsOpened.set(String(id), { chatKey: String(r.chatKey), title: r.title || '' });
      return r;
    }),
  }) : null;
  // The list named a chat of Lex, or it was renamed anywhere: the head of its block says it with the row.
  if (boardChat && !embed) flow.onRows(() => boardChat.namesCame());
  // The sections of the page inside tiles: over a tile, a tile of its own, the screens of an agent (wc-board-section.js).
  boardSection = global.WcBoardSection && boardChat ? global.WcBoardSection.create({
    make: sectionMake,
    chat: () => boardChat,
    space: () => today.space,
    refresh: () => today.refresh(),
    block: (id) => today.block(id),
    focused: () => today.focused,
    unfocus: () => today.unfocus(),
    spaceName: () => today.spaceName,
    tiles: () => today.tiles(),
    kept: boardKept || { take: () => null, write: () => {}, prune: () => {} },
    has: (id) => hasSection(id),
    menu: (anchor, items) => WcUI.menu(anchor, items),
  }) : null;
  // ── The tiles of Docs, «Add block» and the list «Chats» (29.11.2026, «Сетка плиток» of docs/archive/PLAN-HOME-BLOCKS.md) ──
  const docsAccount = () => { try { const x = WcAuth.session(); return (x && x.user && x.user.id) || ''; } catch (_) { return ''; } };
  boardDoc = global.WcBoardDoc ? global.WcBoardDoc.create({
    call: (sub, query, body) => WcBus.call('WC_DOCS', { sub, query, body }),
    beacon: (body) => { WcBus.call('WC_DOCS_BEACON', { body }).catch(() => {}); return true; },
    upload: (file, opts) => WcBus.call('WC_DOCS_UPLOAD', { file, opts }),
    picture: (path) => global.WcAttach.url(null, path),
    account: docsAccount,
    signals,
    menu: (anchor, items) => WcUI.menu(anchor, items),
    setRef: (id, ref) => today.setTileRef(id, ref),
    open: boardOpen,
    openDocs: (pageId, from) => {
      if (inTile(from, { section: 'docs', page: pageId || undefined })) return;
      boardFirst(Object.assign({ section: 'docs' }, pageId ? { page: String(pageId) } : null), () => showSection('docs', { from: mainTarget(), enter: (live) => { if (pageId && live._open) live._open(pageId); } })
        .catch((e) => console.warn('[wc] board docs:', e && e.message)));
    },
    onChange: () => { today.refresh(); },
  }) : null;
  // The units «list + open» of the board (wc-board-unit.js): the lists of chats, Agents, Docs and News as columns of levels.
  // The news of a unit: list_news read while one is drawn (again after half a minute), flat — a row per news.
  let newsCardsNow = null;
  let newsCardsAt = 0;
  let newsCardsReading = null;
  function boardNewsCards() {
    if (!newsCardsReading && Date.now() - newsCardsAt > 30000) {
      // A page of each kind of the big words, side by side (p_kind, news_kind_pages.sql): one page of every kind together was
      // Point.md's alone — about 90 articles a day — and AI had one letter in it (15.12.2026).
      newsCardsReading = Promise.all(global.LexMessage.NEWS_KIND_ORDER.map((k) => newsRpc('list_news', { p_limit: 30, p_kind: k }))).then((pages) => {
        const cards = [];
        for (const b of pages.flatMap((r) => (r && Array.isArray(r.blocks) ? r.blocks : []))) {
          for (const c of (b && Array.isArray(b.cards) ? b.cards : [])) {
            if (!c || c.id == null) continue;
            cards.push({ id: String(c.id), title: c.title || '', description: c.description || '', body: c.body || '', read: !!c.read, link: c.sourceUrl || null,
              source: b.sourceLabel || b.title || '', at: b.at || null, letter: b.id, kind: b.kind || 'email', thumbUrl: c.thumbUrl || null,
              author: c.author || null, minutes: c.minutes || null, badge: c.badge || null });
          }
        }
        const before = JSON.stringify(newsCardsNow);
        newsCardsNow = cards;
        newsCardsAt = Date.now();
        if (JSON.stringify(cards) !== before) today.refresh();
      }).catch((e) => { newsCardsAt = Date.now(); console.warn('[wc] unit news:', e && e.message); })
        .finally(() => { newsCardsReading = null; });
    }
    return newsCardsNow;
  }
  let unitAgentsWatched = false;
  const PATHS_IDLE_MS = 15000;   // a unit's path waits this long after the last press (setPath below)
  let pathsTimer = null;
  const unitAgents = () => {
    if (!(SECTIONS.agents && SECTIONS.agents.build)) return null;
    const live = ensureSection('agents');
    if (!live || !live.agents) return null;
    if (!unitAgentsWatched) { unitAgentsWatched = true; live.onList(() => { today.refresh(); }); }
    return live;
  };
  boardUnit = global.WcBoardUnit && boardChat ? global.WcBoardUnit.create({
    space: () => today.space,
    kindOf: (id) => global.LexBlocks.kindOf(id),
    lists,
    chat: boardChat,
    doc: boardDoc,
    agents: unitAgents,
    entity: (who, o) => global.WcBoardChat.entity(boardWho, who, o),
    news: {
      cards: () => boardNewsCards(),
      open: (card) => newsRpc('open_news_item', { p_op_id: global.LexSection.newOpId(), p_item_id: String(card.id) }),
      opened: (id) => newsOpened.get(String(id)) || null,
    },
    kept: boardKept,
    // The path of a unit goes to the layout when the window is hidden or goes, at another space, and after PATHS_IDLE_MS
    // with no press (lex-today.js pathsLater): a run of switches is one write, a window never hidden keeps its paths too.
    setPath: (id, path) => {
      const ok = today.setTilePath(id, path);
      if (pathsTimer) clearTimeout(pathsTimer);
      pathsTimer = setTimeout(() => { pathsTimer = null; if (today.writePaths) today.writePaths(); }, PATHS_IDLE_MS);
      return ok;
    },
    setSplit: (id, split) => today.setTileSplit(id, split),
    // The list of a tile hidden or shown (В7.120): kept in the tile, a step of undo, no version of the layout.
    setHide: (id, on) => today.setTileHide(id, on),
    // The tree of «Pages» (В7.96 in a unit): the menu of a row, a new page (inside one, or at the top), Trash in the tile.
    pageMenu: (id, page) => pageRowItems(id, page),
    newPage: boardDoc ? (id, parent) => said(boardDoc.newPage('', parent), 'The page was not made.') : null,
    openTrash: (id) => tileOpen(id, { section: 'docs', act: 'trash' }),
    refresh: () => today.refresh(),
    menu: (anchor, items) => WcUI.menu(anchor, items),
    tabs: (o) => WcUI.tabs(o),
    removeBlock: (id) => today.removeBlock(id),
    // Wave 4: what stands on the board as a tile of its own («on board» of a row), «Open as a block».
    onBoard: () => new Set(today.tiles().flatMap((t) => global.LexBlocks.descOf(t))),
    openAsBlock: (id, spec) => today.openAsBlock(id, spec),
  }) : null;
  // The screen of a section opened in that tile (wc-board-section.js open): Trash of the tree of «Pages», a page's acts.
  const tileOpen = (id, spec) => { if (!inTile(id, spec)) console.warn('[wc] the tile did not take', spec && spec.section); };
  const said = (p, words) => Promise.resolve(p).catch((e) => toast(`${words} ${(e && e.message) || ''}`.trim(), { error: true }));
  // The menu of a page of Docs: the one menu of a page (WcDocs.pageMenu, the same as the tree of the section has), with the acts of a
  // tile — Version history and a page inside open the section in this tile over what it shows, «‹» back (wc-docs.js
  // screenAt); go(pageId) — where a new page opens. «Full width» first, when the tile shows the page (key — its session:
  // the tile's id, or `<id>~unit` of the page column of «Pages»).
  const docActs = (id) => ({
    inside: (page) => tileOpen(id, { section: 'docs', page, act: 'inside' }),
    versions: (page) => tileOpen(id, { section: 'docs', page, act: 'versions' }),
    copy: (page) => said(global.WcDocs.copyPage((sub, query, body) => WcBus.call('WC_DOCS', { sub, query, body }), page, () => boardDoc.flush()), 'Not copied.'),
    trash: (page) => said(boardDoc.trash(page), 'Not moved to Trash.'),
  });
  // The menu of a row of the tree of «Pages» (wc-board-unit.js treeCol): the same menu of a page, its window on top.
  const pageRowItems = (id, page) => (hasSection('docs') && boardDoc && global.WcDocs ? global.WcDocs.pageMenu(page, docActs(id), { window: true }) : []);
  // The menu of a tile's content (05.12.2026, the coordinator for Gennady: ⋯ of a tile went with its own items — size, full
  // screen, the space, removal — the items of what stands in it come back by a right click on it, as a list in Telegram for
  // the Mac): what its section has and the unit, the block or the chat drawn there has not — each opens the screen of the
  // section in that tile (wc-board-section.js open) or does what it says.
  // …of a page of Docs: «Full width» when the tile shows the page, «New page», the page's own menu, «Trash».
  function docItems(id, page, go, key) {
    if (!hasSection('docs') || !boardDoc || !global.WcDocs) return [];
    const items = [];
    const s = page && boardDoc.sessionOf ? boardDoc.sessionOf(key || id) : null;
    if (s) items.push(global.WcDocs.widthItem(s), { separator: true });
    items.push({ label: 'New page', icon: 'pencil', onSelect: () => said(boardDoc.newPage('').then((pid) => { if (pid) go(pid); }), 'The page was not made.') });
    if (page) items.push(...global.WcDocs.pageMenu(page, docActs(id), { window: true }));
    items.push({ label: 'Trash', icon: 'archive', onSelect: () => tileOpen(id, { section: 'docs', act: 'trash' }) });
    return items;
  }
  function newsItems(id, letter) {
    const items = [
      { label: 'Refresh', icon: 'refresh', onSelect: () => tileOpen(id, { section: 'news', act: 'refresh' }) },
      { label: 'All news', icon: 'open', onSelect: () => tileOpen(id, { section: 'news' }) },
      { label: 'News settings', icon: 'gear', onSelect: () => tileOpen(id, { section: 'news', act: 'settings' }) },
    ];
    const card = letter ? (newsCardsNow || []).find((c) => c.id === letter) : null;
    if (card && card.letter && (card.kind || 'email') === 'email') {
      items.push({ label: 'Process again', icon: 'retry', onSelect: () => said(global.LexNews.processLetter(newsPost, card.letter).then(({ said: words }) => {
        newsCardsAt = 0;
        boardNewsCards();
        if (words[0]) toast(words[0], words[1] ? { error: true } : undefined);
      }), 'Process again failed.') });
    }
    return items;
  }
  // …of a list of chats: what waits and what is archived in it, and what Flow has by its chip Profi.ru.
  function chatsItems(id, kind, ref) {
    const folder = String((ref && ref.folder) || '');
    if (!lists || /^(archive|waiting)$/.test(folder)) return [];
    const open = (what, title) => ({ label: title, ...(what === 'archived' ? { icon: 'archive' } : { svg: global.LexSection.markSvg(global.LexSection.MARKS.section.questions, 18, 2) }), onSelect: () => tileOpen(id, { section: 'chats', title, chats: { what, kind, ref: ref || null } }) });
    const items = kind === 'lexchats' || folder === 'lex' ? [] : [open('waiting', 'Waiting')];
    items.push(open('archived', 'Archived'));
    if (/^(tab:)?profi$/.test(folder) && hasSection('profi')) {
      items.push({ label: 'New orders', icon: 'open', onSelect: () => tileOpen(id, { section: 'profi', at: 'feed' }) },
        { label: 'Profi.ru settings', icon: 'gear', onSelect: () => tileOpen(id, { section: 'agents', agent: 'profi-marketer', at: 'passport' }) });
    }
    return items;
  }
  function tileSectionItems(id) {
    const t = today.block(id);
    const LB = global.LexBlocks;
    if (!t || !boardSection || !boardChat || !boardUnit) return [];
    const own = boardSection.menuItems(id);
    if (own.length || boardSection.isOpen(id)) return own;
    const kind = LB.kindOf(id);
    if (LB.isChat(t)) return boardChat.menuItems(t);
    if (id === 'day' || id === 'meeting' || id === 'month') return hasSection('calendar') ? [{ label: 'New event', icon: 'plus', onSelect: () => tileOpen(id, { section: 'calendar', act: 'add' }) }] : [];
    if (kind === 'doc') return docItems(id, boardDoc && boardDoc.shownPage(id), (pid) => boardDoc.setPage(id, pid));
    const u = boardUnit.shown(id);
    const items = [];
    if (kind === 'pages') items.push(...docItems(id, u && u.page, (pid) => { if (!u || !boardUnit.pickPage(id, pid)) tileOpen(id, { section: 'docs', page: pid }); }, `${id}~unit`));
    else if (id === 'news') items.push(...newsItems(id, u && u.letter));
    else if (id === 'agents' || (kind === 'folder' && t.ref && t.ref.agent)) {
      const live = unitAgents();
      const key = (u && u.agent) || (t.ref && t.ref.agent);
      if (live && live.items && key) items.push(...live.items(String(key)));
    } else if (lists && lists.KINDS[kind]) items.push(...chatsItems(id, kind, t.ref));
    const chat = boardChat.menuItems(t);
    return items.concat(chat.filter((x) => !items.some((y) => y.label === x.label)));
  }
  // …and what the tile itself opens: a chat tile — its chat on the whole place, Unmerge of a merged one, its own window
  // (boardChat.itemsOf); a unit — its «Activity» when its head has no room; any other tile — its own window.
  function tileOwnItems(t) {
    if (global.LexBlocks.isChat(t)) return boardChat && boardChat.itemsOf ? boardChat.itemsOf(t) : [];
    const pull = boardUnit ? boardUnit.blockItems(t.id) : [];
    const win = global.LexChatWindow && !soloWin ? global.LexChatWindow.item(blockWindowPlace({ kind: 'block', id: t.id }, t)) : null;
    return pull.concat(win ? [{ label: win.label, icon: win.icon, onSelect: win.run }] : []);
  }
  function tileContentItems(id) {
    const t = today.block(id);
    if (!t) return [];
    let own = [];
    let mine = [];
    try { own = tileSectionItems(id); } catch (e) { console.warn('[wc] the menu of a tile:', e && e.message); }
    try { mine = tileOwnItems(t); } catch (e) { console.warn('[wc] the menu of a tile:', e && e.message); }
    const items = own.concat(own.length && mine.length ? [{ separator: true }] : [], mine.filter((x) => !own.some((y) => y.label === x.label)));
    while (items.length && items[items.length - 1].separator) items.pop();
    return items;
  }
  // A tile of «Add block» that is a section, an agent or a screen of one: drawn by the section itself, one at a time (the
  // menu offers only what the board would draw).
  function previewTile(t, dims) {
    if (!boardSection || !t) return undefined;
    const kind = global.LexBlocks.kindOf(t.id);
    const r = t.ref || {};
    if (kind === 'section') return boardSection.preview(r);
    if (kind === 'folder' && r.agent) return boardSection.preview({ section: 'agents', agent: r.agent, at: 'folder' });
    if (kind === 'entity' && r.agent) return boardSection.preview({ section: 'agents', agent: r.agent, at: r.at || 'passport' });
    if (t.id === 'shopping' && hasSection('shopping') && dims.h >= 4 && dims.width >= global.LexBlocks.LIST_MIN) return boardSection.preview({ section: 'shopping' });
    return undefined;
  }
  // «Add to folder ›» of the menu of a chat: a folder made there is picked in the tile of the row of tabs the line stands in.
  if (global.LexChatMenu && folderUi) global.LexChatMenu.folders = (key, row) => folderUi.chatItem(key, lists.tabOf(row) || (() => {}));
  // The window of a folder (docs/spec/20-chat.md, «Отдельное окно блока»): the chats of that folder in a column on the left, a
  // chat pressed stands on its right. Its rows are patched in place (wc-messenger.js patch): a new message changes its row,
  // not the list.
  let panelList = null;   // { kind, id, ref } of the window of a folder
  let panelSig = '';
  function paintChatsPanel() {
    if (!chatsOpen || !chatsPanel || !lists) return;
    const body = chatsPanel.querySelector('.lex-chats-panel-body');
    const h = body.clientHeight || 600;
    const { kind, id, ref } = panelList;
    const dims = { size: 'L', w: 4, h: 8, width: 300, height: h, full: false };
    const o = { picked: sectionOn ? null : state.conversationId || null, ref };
    if (lists.patch) {
      const sig = lists.sig ? lists.sig(kind, id, o) : '';
      if (sig && sig === panelSig && body.firstChild) return;
      panelSig = sig;
      lists.patch(body, kind, id, dims, o);
      return;
    }
    const node = lists.block(kind, id, dims, o);
    body.replaceChildren(node || document.createTextNode(''));
  }
  // «Forward to…» of a message: the board's menu of chats (wc-board-chat.js forwardMenu); in a frame of a tile, the page
  // that holds it shows it, where the message stands.
  function forwardOut(p, at) {
    if (embed) {
      const r = at && typeof at.getBoundingClientRect === 'function' ? at.getBoundingClientRect() : (at || {});
      try { embed.said(global, 'forward', { payload: p, rect: { left: r.left || r.x || 0, top: r.top || r.y || 0, width: r.width || 0, height: r.height || 0 } }); } catch (_) { /* the host is going */ }
      return;
    }
    if (boardChat) boardChat.forwardMenu(p, at);
  }
  function openChatsPanel(list) {
    if (!lists) return;
    panelList = list;
    if (!chatsPanel) {
      chatsPanel = document.createElement('aside');
      chatsPanel.className = 'lex-section lex-chats-panel';
      chatsPanel.setAttribute('aria-label', 'Chats');
      const body = document.createElement('div');
      body.className = 'lex-chats-panel-body';
      chatsPanel.append(body);
    }
    const root = document.getElementById('wc-root');
    if (root && chatsPanel.parentNode !== root) root.appendChild(chatsPanel);
    chatsOpen = true;
    if (root) root.classList.add('has-chats-list');
    lists.setActive(true);
    panelSig = '';
    paintChatsPanel();
  }
  // A line of a chat dragged and dropped inside the window, away from its list (lex-chat-window.js onDrop; the live
  // review, §0б): the board on the screen pulls it out as a tile at that point (lex-today.js dropChat); no window opens.
  if (global.LexChatWindow && global.LexChatWindow.onDrop && !soloWin) {
    global.LexChatWindow.onDrop(({ place, row, x, y }) => {
      if (!panelOn() || typeof today.dropChat !== 'function') return false;
      let ref = row && row.__boardRef ? row.__boardRef : null;
      if (!ref && place && !place.agent && (place.chatKey || place.key) && global.LexBlocks) {
        const key = String(place.chatKey || place.key);
        const title = global.LexSection.rowName(row) || 'Chat';
        ref = place.order ? global.LexBlocks.chatRef({ chatKey: key, order: place.order, source: 'profi', tab: 'profi', title })
          : place.folder ? global.LexBlocks.chatRef({ chatKey: key, folder: place.folder, source: 'folder', title })
            : WcHistory.isFolderKey(key) ? null : { chatKey: key, title, kind: 'lex' };
      }
      if (!ref) return false;
      try { return !!today.dropChat(ref, x, y); } catch (e) { console.warn('[wc] drop a chat:', e && e.message); }
      return false;
    });
  }
  // A letter of News from the board: its first unread card opens its chat, as a press on the card in the feed does
  // (open_news_item marks it read); the arrow leads back to the main page. A row without a card — the section News.
  async function openNewsLetter(row, wanted) {
    if (!row || !row.card) { await showSection('news', { wanted, from: mainTarget() }); return; }
    const r = await newsRpc('open_news_item', { p_op_id: global.LexSection.newOpId(), p_item_id: String(row.card) });
    if (!wanted() || !r || !r.chatKey) return;
    await openConversation(r.chatKey, { wanted, back: mainTarget() });
    if (wanted() && state.conversationId === r.chatKey && r.title) WcHeader.setTitle(r.title);
  }
  // The head of the board in the bar, by the three lines (В7.89; the slot of the heads of News and Calendar): it is taken
  // away only while it is still the board's — a section that came puts its own head there first.
  let boardHeadNode = null;
  function paintBoardHead(node) {
    const main = document.querySelector('.wc-main');
    const slot = document.getElementById('wc-section-head');
    if (!main || !slot) return;
    if (!node) {
      if (!boardHeadNode) return;
      const mine = slot.contains(boardHeadNode);
      boardHeadNode = null;
      main.classList.remove('is-board-head');
      if (mine) { slot.replaceChildren(); slot.hidden = true; }
      return;
    }
    boardHeadNode = node;
    main.classList.add('is-board-head');
    slot.replaceChildren(node);
    slot.hidden = false;
  }
  // The main page is on the screen: an account that has chats with people, a new empty chat of Lex, no section, no chat of
  // a person. The first message sent takes the page away (the thread is not empty then, WcThread.onEmpty).
  function homeOn() {
    // The frame of a tile has no main page under it: its new chat is an empty chat with its field.
    if (embed) return false;
    // The field over a dimmed screen (В7.64) holds the screen it was opened on: a voice or a dictation that made the new
    // chat on the server before a word was sent does not take the main page away from under the dimming.
    if (quick) return quick.home;
    // «Ждёт тебя» over the first reading of the feed of questions stands in the place of a chat (waitingLoading).
    return hasPeople() && !sectionOn && !state.conversationId && !profiChat && WcThread.isEmpty() && !waitingLoad;
  }
  // What the main page changes on the screen: its list and its tabs show or hide, the list follows the server only while
  // it is on the screen, and it stands where it was left. Asked from every place that changes what the screen holds; the
  // asks of one turn of the page make one painting, after it.
  let homeAsked = false;
  // «New chat» and a notification: Flow is «All», at the top of its list (lex-flow.js, toAll).
  function homeToAll() {
    flow.toAll();
  }
  function paintHome() {
    if (homeAsked) return;
    homeAsked = true;
    Promise.resolve().then(() => { if (!homeAsked) return; homeAsked = false; applyHome(); });
  }
  // What paintHome asked, drawn now (a thing from outside is laid on the board in the same task: ontoBoard).
  function applyHomeNow() {
    if (!homeAsked) return;
    homeAsked = false;
    applyHome();
  }
  // A frame of a tile says whom its chat is with once that is known or changed (the name, the line under it, the photo —
  // whoOfWindow): the head of its tile says it at once (12.12.2026; before, the board drew itself again every 700 ms, up
  // to six times, waiting for it).
  let embedWhoSaid = '';
  function embedWhoTell() {
    if (!embed) return;
    let w = null;
    try { w = whoOfWindow(); } catch (_) { w = null; }
    const said = w ? JSON.stringify(w) : '';
    if (!said || said === embedWhoSaid) return;
    embedWhoSaid = said;
    try { embed.said(global, 'who', { key: w.chatKey }); } catch (_) { /* the host is going */ }
  }
  // A frame of a tile says the key of its chat to the host when it changes (a new chat got its key, another chat opened in it).
  // The key alone: the server names a new chat after its first answer, and the host has the name from its list (flow.nameOf).
  function embedTell() {
    if (!embed) return;
    const key = sectionOn ? '' : String(state.conversationId || '');
    if (key === embedSaid) return;
    embedSaid = key;
    try { embed.said(global, 'chat', { key: key || null }); } catch (_) { /* the host is going */ }
  }
  // The pocket at the bottom of the drawer (09.12.2026, Gennady; board Live-Final; STANDARD.md В7.147): its outline is
  // LexBlocks.pocketPath — the whole width, the sides rising 18, the cutout open to the right round the gear, level with the
  // last entry — drawn on its size and again when the size changes (the entries come, the window is turned). The gear
  // stands level with the last entry (--wc-dock-gear); the feed ends 14 over the pocket (--lex-drawer-bottom on the drawer).
  let dockSeen = null;
  let dockSize = '';
  function paintDock() {
    const dock = document.getElementById('wc-dock');
    const ground = dock && dock.querySelector('.wc-dock-ground');
    const path = ground && ground.querySelector('path');
    if (!dock || !path || !global.LexBlocks || !global.LexBlocks.pocketPath) return;
    const fit = () => {
      const w = dock.clientWidth;
      const h = dock.clientHeight;
      const secs = document.getElementById('wc-sections');
      const rows = secs && !secs.hidden ? secs.querySelectorAll('.lex-entry') : [];
      const last = rows.length ? rows[rows.length - 1] : null;
      const rowTop = last ? secs.offsetTop + last.offsetTop : 8;
      const k = `${w}x${h}x${rowTop}`;
      if (!w || !h || k === dockSize) return;
      dockSize = k;
      ground.setAttribute('viewBox', `0 -18 ${w} ${h + 18}`);
      path.setAttribute('d', global.LexBlocks.pocketPath(w, h, { rise: 18, rowTop, button: 44, gap: 6, edge: 6, notchRadius: 10 }));
      dock.style.setProperty('--wc-dock-gear', `${rowTop}px`);
      const side = document.getElementById('wc-sidebar');
      if (side) side.style.setProperty('--lex-drawer-bottom', `${h}px`);
    };
    if (!dockSeen && typeof ResizeObserver === 'function') {
      dockSeen = new ResizeObserver(fit);
      dockSeen.observe(dock);
      const secs = document.getElementById('wc-sections');
      if (secs) dockSeen.observe(secs);
    }
    fit();
  }
  function applyHome() {
    embedTell();
    waitingSync();
    // The arrow back: its floor (the board) comes and goes with what the screen holds.
    sectionBack.paint();
    paintSplit();
    const root = document.getElementById('wc-root');
    const main = document.querySelector('.wc-main');
    const bar = document.querySelector('.wc-topbar');
    const col = document.getElementById('wc-flow');
    const drawer = document.getElementById('wc-flow-drawer');
    const side = document.getElementById('wc-sidebar');
    const blank = document.getElementById('wc-flow-blank');
    if (!main || !bar || !col || !drawer || !side || !blank) return;
    const on = homeOn();
    const ins = !!(boardChat && boardChat.on());
    // A wide window (the rail): the mode Today is the board in the whole place, Flow — the column «Flow» right of the rail
    // and, right of it, the chat open or the empty state. Narrower: the blocks «Today» on the main page, Flow in the drawer.
    const wide = panelOn();
    const column = flowColOn();
    const board = (on || ins) && wide && mode === 'today' && !column;
    if (root) root.classList.toggle('has-flow', column);
    col.hidden = !column;
    // The drawer of a window without the rail (09.12.2026, Gennady; board Live-Final): the feed of every chat of the account
    // (Flow on «All»; an account with no people — its chats of Lex), its search fixed over the list, and over its bottom the
    // pocket — the entries of the sections one under another and the gear of Settings in its cutout (paintDock). No head, no
    // «New chat», no foot.
    const feed = !wide && !embed && (!soloWin || soloList);
    side.classList.toggle('has-flow', feed);
    side.classList.toggle('is-feed', feed);
    // The field of the search: in the bar 52 over the sidebar of a wide window, fixed over the list of the drawer of a narrow
    // one (19.12.2026, variant C).
    if (column) { flow.searchIn(null); flow.mount(col, 'column'); }
    else if (feed) { flow.searchIn(null); flow.mount(drawer, 'drawer'); }
    else if (wide && panel) { flow.mount(panel.allHost, 'drawer', true); flow.searchIn(document.getElementById('wc-bar-search')); }
    const secs = document.getElementById('wc-sections');
    if (secs) secs.classList.toggle('is-dock', feed);
    if (feed) paintDock();
    // Flow with no chat beside it: the empty state of the part (В7.61) in the place of the chat.
    const empty = column && on;
    if (empty && !blank.firstChild) {
      blank.appendChild(global.LexSection.emptyState({ section: 'flow', title: 'Flow', line: 'Pick a chat in the list.' }));
    }
    blank.hidden = !empty;
    main.classList.toggle('is-flow-blank', empty);
    main.classList.toggle('is-home', on);
    main.classList.toggle('is-board', board);
    // The bar has a line of tabs of its own under its buttons only for the feed «Разбор».
    bar.classList.toggle('has-tabs', !document.getElementById('wc-em-tabs').hidden);
    // The list follows the server while it is on the screen: the column, or the drawer open.
    // …and the feed All of the sidebar while it stands (open, or slid out: its rows are read meanwhile too).
    flow.setActive(column || (feed && WcSidebar.isOpen()) || (wide && !!panel && !soloSpace));
    pickOpen();
    // The blocks «Today» stand on the main page of a narrow window; the blocks of the place on a wide one.
    cards.setActive(on && !wide);
    today.setActive((on || ins) && board);
    // The blocks of Docs follow the signal «docs» while a place with one of them stands.
    if (boardDoc) boardDoc.watch(board && today.tiles().some((t) => /^(doc|pages)$/.test(t.kind || global.LexBlocks.kindOf(t.id) || '')));
    // The thread and the field inside the block of the open chat, or back in their place.
    syncTiles();
    // The bot's service chat: its kind (no field, the profile `service`) and its head in the bar.
    const bot = !sectionOn && isServiceKey(state.conversationId);
    if (main.classList.contains('is-service-chat') !== bot) {
      main.classList.toggle('is-service-chat', bot);
      paintBotHead(bot);
    }
    paintPanel();
    paintCapsule();
  }

  // ── The capsule of a new chat and the field over a dimmed screen (В7.64; Gennady 22.11.2026, boards Comp2*) ──────
  // Out of a chat — the main page, a screen of a section — the capsule stands at the bottom right: the microphone, the
  // live voice, «New chat». A press dims the screen and lifts the one field of the page over it (wc-quick.js); a new chat
  // is made only when the words are sent (send → quickCommit), by the voice — when its first words went to the model
  // (quickLanded). A press on the dimming or Escape closes the field, and no chat is made (closeQuick). On every screen of
  // an agent — its folder, its journal, its passport (boards Comp2Agent, Comp2AgentOpen) — «New chat» and the microphone
  // start a chat with that agent; the voice — with Lex (no live voice with an agent). What the screen shows goes with the
  // first word (Gennady 18.12.2026, «чат Lex на любом экране»; docs/spec/20-chat.md, «Экран при слове»): the open card of
  // the calendar, else its day (screenNow) — a pill over the field names it, × takes it off (wc-quick.js, В7.166), the
  // first word carries it as `meta.screen` (send); a thing an agent placed takes the word to that agent, in the chat of the
  // thing (openThingChat). In an open chat there is no capsule: its own field stands.
  let quick = null;   // { home, agent, section, before, screen } while the field stands over a dimmed screen
  // A chat with no field (the bot's service chat) is out of a chat for the capsule too: it has nothing to write in.
  const outOfChat = () => !!(hasPeople() && homeOnNow()) || (!!sectionOn && !profiChat)
    || (!sectionOn && isServiceKey(state.conversationId));
  // The field over the dimming begins a chat with an agent: what the field offers is that agent's (profileOfAgent).
  const quickAgentOn = () => (quick && quick.agent) || null;

  // ── The profile of what is open (lex-chat-profile.js; docs/spec/21-chat-canvas.md, «Профиль чата») ───────────────
  // The field over a screen of an agent and a task chat of an agent — the agent's; an order chat and a chat of the
  // folders — the one the server brought with the chat (`profile` of profi_item, folder_item; the table by its key and
  // its folder's kind for an older server); a feed of the base, a news — their rows; everything else is the main chat.
  // What the profile does not give is not drawn: the field takes the profile (WcComposer.setProfile → LexComposer.paint:
  // the presets, the microphone, the voice button, «new chat», the items of «+», the held arrow).
  function openProfile() {
    const P = global.LexChatProfile;
    if (!P) return null;
    const main = document.querySelector('.wc-main');
    const has = (cls) => !!(main && main.classList.contains(cls));
    if (quickAgentOn()) return P.profileOfAgent(quickAgentOn());
    if (profiChat && profiChat.data) return P.profileOf(profiChat.data.chatKey, profiChat.data);
    if (has('is-em-feed')) return P.profileOfKind(P.kindOfKey(state.conversationId) === 'questions' ? 'questions' : 'feed');
    if (has('is-service-chat') && !quick) return P.profileOfKind('service');
    if (has('is-news-chat')) return P.profileOfKind('news');
    return P.profileOfKind('main');
  }
  function paintFieldProfile() {
    const p = openProfile();
    if (p) WcComposer.setProfile(p);
  }
  // Every way into and out of a chat changes a class of the main column (is-profi-chat, is-agent-chat, is-em-feed,
  // is-news-chat, is-quick-agent): the profile is painted again after each. Started by boot().
  function watchFieldProfile() {
    const main = document.querySelector('.wc-main');
    if (!main || !global.MutationObserver) return;
    new MutationObserver(paintFieldProfile).observe(main, { attributes: true, attributeFilter: ['class'] });
    paintFieldProfile();
  }
  function homeOnNow() {
    return !embed && hasPeople() && !sectionOn && !state.conversationId && !profiChat && WcThread.isEmpty() && !waitingLoad;
  }
  function quickAgent() {
    // The agent whose screens are open — `currentAgent()` of the section Agents ({ key, name } | null on the list).
    const live = sectionOn === 'agents' && SECTIONS.agents.live;
    return (live && typeof live.currentAgent === 'function' && live.currentAgent()) || null;
  }
  function paintCapsule() {
    // The wide window with the rail has no capsule — on the board and on a section opened from the rail or «Sections ▸»
    // (Calendar kept it: the live pass of 29.11.2026): a new chat is «New chat» of the list «Chats» on the rail.
    if (global.WcQuick) WcQuick.capsule(!quick && outOfChat() && !boardOn() && !panelOn());
  }
  async function openQuick(mode, given) {
    if (quick) return;
    // What the screen shows goes with the word (the live voice has no field and no pill); a thing an agent placed — to it.
    // Given by the press over the screen only — the capsule (screenNow) and the entry of a card; the pencil of a list and
    // «New chat» of the menu start a chat of their own with nothing attached.
    const screen = mode === 'voice' ? null : (given || null);
    if (screen && screen.agent && screen.id) { await openThingChat(screen, mode); return; }
    if (!outOfChat()) return;
    const agent = mode === 'voice' ? null : quickAgent();
    // What did not go from «New chat» of this agent stands in it: its screen opens, not the field over the dimming.
    if (agent && mode !== 'dictate' && hasUnsent(agentDraftKey(agent.key))) { await newAgentChat(agent); return; }
    quick = { home: homeOnNow(), agent, section: sectionOn, before: null, screen: agent ? null : screen };
    if (agent) {
      takeField(agentDraftKey(agent.key));
    } else {
      // Under a section the page may still hold the chat left last: the new chat is made ready, the screen stays.
      if (state.conversationId || profiChat || !WcThread.isEmpty()) await newConversation({ stay: true });
      takeField(newChatKey());
    }
    if (!quick) return;
    // The field may have taken this key before the drafts were read (the page starts on the main page, whose field is
    // hidden): an empty field takes the draft now, so a draft kept over a reload is there.
    const kept = fieldKey && global.LexDrafts ? global.LexDrafts.get(fieldKey) : null;
    if (kept && (kept.text || kept.reply) && !WcComposer.text().trim()) fillField(kept);
    WcQuick.open({ to: agent ? (agent.name || agent.key) : 'Lex', agent: !!agent, screen: quick.screen,
      onDrop: () => { if (quick) quick.screen = null; console.debug('[Lex] screen: taken off the word'); } });
    if (quick.screen) console.debug(`[Lex] screen: the field over the ${quick.screen.kind} (${quick.screen.text.length} chars)`);
    WcComposer.refresh();   // an agent's field: no live voice, the slot folds (LexComposer.paint)
    paintCapsule();
    if (mode === 'voice') { await toggleVoice(); return; }
    if (mode === 'dictate') { quick.before = WcComposer.text(); WcComposer.dictate(); return; }
    WcComposer.focus({ raiseKeyboard: true });
  }
  // The words are sent (or the voice's first words went): the screen becomes the new chat. Called before send() reads
  // whose words these are, so they go to the new chat, not to the one left. An agent's: its empty chat (newAgentChat) —
  // the same field, the same draft.
  async function quickCommit() {
    const q = quick;
    if (!q) return;
    quick = null;
    WcQuick.close();
    WcComposer.refresh();
    if (q.agent) { await newAgentChat(q.agent); return; }
    railRoom = null;
    if (sectionOn) leaveSection();
    paintHome();
  }
  function quickLanded() { if (quick && !quick.agent) quickCommit().catch(() => {}); }
  // Closed without sending: a dictation going on is dropped with its words, a voice not yet heard ends, an empty chat a
  // voice or a dictation made on the server does not take the screen. The words typed stay the new chat's draft.
  async function closeQuick() {
    const q = quick;
    if (!q) return;
    if (WcComposer.isDictating()) {
      WcComposer.cancelDictation();
      if (q.before !== null) WcComposer.setText(q.before);
    }
    await endVoiceOnLeave('quick-closed');
    WcComposer.blur();
    quick = null;
    WcQuick.close();
    WcComposer.refresh();
    if (!q.agent && !profiChat && state.conversationId && WcThread.isEmpty()) {
      // A live dictation or the voice made its conversation at the press, and the field's draft went over to it
      // (`adoptFieldKey`). No chat was made: the words go back to the draft of the new chat, so the next «New chat» has
      // them — not to a conversation nobody can open (found by a live run on the Second Mac, 22.11.2026).
      if (fieldKey && String(fieldKey) === String(state.conversationId)) {
        saveField();
        if (global.LexDrafts) global.LexDrafts.rename(fieldKey, newChatKey());
        WcAttach.rehome(fieldKey, newChatKey());
        WcComposer.fieldRenamed(fieldKey, newChatKey());   // the words of a dictation still on their way go there too
        fieldKey = newChatKey();
      }
      await newConversation({ stay: true });
    }
    if (!q.home) takeField(null);
    paintHome();
  }
  // ── The screen a word is said on (Gennady 18.12.2026, «чат Lex на любом экране»; docs/spec/20-chat.md, «Экран при слове»;
  // the iPhone's ChatRoot+Screen.swift) ──────────────────────────────────────────────────────────────────────────────
  // What the screen shows when the field over it opens: the card of a meeting or a reminder open in any calendar of the
  // window (a tile of the board, the section), else the day of the calendar standing as the section. null — nothing to
  // attach: the word is to Lex about anything.
  function screenNow() {
    const C = global.WcCalendar;
    const open = C && C.screenOpen ? C.screenOpen() : null;
    if (open) return open;
    const live = sectionOn === 'calendar' && SECTIONS.calendar ? SECTIONS.calendar.live : null;
    return live && typeof live.screen === 'function' ? live.screen() : null;
  }
  // The entry of Lex on a card (wc-calendar.js lexEntry): the field over the card with its pill, or the thing's chat.
  function askAboutScreen(screen, mode) {
    if (!screen) return;
    const go = screen.agent && screen.id ? openThingChat(screen, mode) : openQuick(mode === 'dictate' ? 'dictate' : 'type', screen);
    Promise.resolve(go).catch((e) => console.warn('[wc] screen:', e && e.message));
  }
  // The chats of things an agent placed, this tab's (frames of the board share it): their head names the agent and the
  // thing, a press opens the thing's card. sessionStorage — one for the window and its frames.
  const THINGS_KEY = 'lex.thingChats';
  function thingsKept() { try { return JSON.parse(global.sessionStorage.getItem(THINGS_KEY) || '{}') || {}; } catch (_) { return {}; } }
  function thingKeep(chatKey, t) {
    const all = thingsKept();
    all[chatKey] = t;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 30))) delete all[k];
    try { global.sessionStorage.setItem(THINGS_KEY, JSON.stringify(all)); } catch (_) { /* memory only */ }
  }
  // The head of a chat of a thing (as the iPhone's AgentChatHead, board A3): «Календарь · Позвонить в банк»; a press — the
  // card of the thing (known when it was opened from it in this tab). A chat of «Календарь» opened from a list — the same
  // words by its title, the press its own. null — no such chat.
  function thingHead(data) {
    if (!data || !data.chatKey || !data.agent || !data.agent.key) return null;
    const t = thingsKept()[String(data.chatKey)];
    if (t && t.title) return { words: `${t.agentName || data.agent.name || t.agent} · ${t.title}`, open: embed ? null : () => openThingCard(t) };
    if (data.agent.key === 'calendar' && data.title && data.title !== 'New chat') return { words: `${data.agent.name || 'Календарь'} · ${data.title}`, open: null };
    return null;
  }
  // The card of a thing of the calendar, from the head of its chat: the calendar on it (the board first), its card open.
  function openThingCard(t) {
    const lex = { kind: 'calendar', chatKey: CALENDAR_KEY, item: String(t.id) };
    boardFirst({ section: 'calendar', reveal: lex }, () => showSection('calendar', { enter: (live) => live.reveal(lex) })
      .catch((e) => console.warn('[wc] thing card:', e && e.message)));
  }
  // The live frame of the board holding that chat (its field takes the cursor, its draft the words), or null.
  function liveAppOf(key) {
    for (const f of document.querySelectorAll('iframe')) {
      try { const a = f.contentWindow && f.contentWindow.WcApp; if (a && a.embedKey && a.embedKey() === key) return { app: a, el: f }; } catch (_) { /* another origin */ }
    }
    return null;
  }
  // The chat of a thing an agent placed (a reminder of «Календарь»): the base finds it or makes it with no word
  // (folder-agents op item), it opens as a row of «All» opens a chat of an agent, and its field takes the cursor (or the
  // dictation). There the agent changes the thing by Gennady's word and keeps his rule. One press at a time.
  let thingPress = 0;
  async function openThingChat(s, mode) {
    const press = ++thingPress;
    if (quick) await closeQuick();
    let out = null;
    try {
      out = await agentsCall({ op: 'item', agent: s.agent, item: String(s.id), title: String(s.title || '').slice(0, 120) });
    } catch (e) {
      console.warn('[wc] thing chat:', e && e.message);
    }
    if (press !== thingPress) return;
    const key = out && typeof out.chatKey === 'string' ? out.chatKey : '';
    if (!key) { toast(`The chat of «${s.title}» did not open.`, { error: true }); return; }
    const name = (out && typeof out.name === 'string' && out.name) || s.agent;
    console.debug(`[Lex] screen: the chat of the ${s.kind} of ${s.agent} — ${out.made ? 'made' : 'found'}`);
    thingKeep(key, { kind: s.kind, id: String(s.id), title: s.title, agent: s.agent, agentName: name });
    const agent = { key: s.agent, name };
    const focus = async () => {
      // The chat's field once the chat stands: here, or in its frame on the board.
      for (let i = 0; i < 30 && press === thingPress; i += 1) {
        if (!embed && profiChat && profiChat.data && profiChat.data.chatKey === key) {
          if (mode === 'dictate') WcComposer.dictate(); else WcComposer.focus({ raiseKeyboard: true });
          return;
        }
        const live = liveAppOf(key);
        if (live && live.app.embedFocus) { try { live.el.focus(); live.app.embedFocus(); } catch (_) { /* the frame is going */ } return; }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    };
    // On the board its tile's head is the pill of a chat of an agent (В7.132): the agent, the thing after it under the mouse.
    await boardFirst({ ref: { kind: 'folder_message', chatKey: key, agent: s.agent, title: s.title } },
      () => openAgentBeside(agent, key).catch((e) => toast('The chat did not open. ' + ((e && e.message) || ''), { error: true })));
    await focus();
  }
  // The buttons of the sections: from what this device kept, then as the server names them.
  // Every section the server names is then built and its list read (warm), so its first
  // showing waits for nothing. News reads its own feed when shown (it keeps it itself).
  // Settled when the sections are known (kept copy or the server's answer, or a failed read): a notification that
  // launched the page waits for it (`openFromNotification`), so it opens over the main page, on «All», in its section.
  let todayWarmed = false;   // the board read its blocks at the start already (the device said the account has people)
  let sectionsKnown = null;
  const sectionsKnownPromise = new Promise((resolve) => { sectionsKnown = resolve; });
  async function loadSections() {
    try { await loadSectionsNow(); } finally { sectionsKnown(); }
  }
  async function loadSectionsNow() {
    const draw = (list) => {
      for (const s of Array.isArray(list) ? list : []) if (s && String(s.id || '').startsWith('folder:')) folderSection(s.id, s.title);
      chipsFrom = list;
      const named = chipsNamed(list);
      chipsText = JSON.stringify(named.map((x) => x && x.title));
      flow.setSections(named);
      paintHome();
      // An entry only for a section this page opens: a section the server names before its screen is built here has none.
      const buttons = (Array.isArray(list) ? list : []).filter((s) => s && !flow.isPeople(s.id) && SECTIONS[s.id]);
      entries = paintDrawerPlaces() || global.LexNews.renderEntries(document.getElementById('wc-sections'), buttons, (id) => pickSection(id));
      entries.setActive(sectionOn);
      // The same entries on the rail of a wide window.
      panelSections = buttons;
      sectionIds = new Set((Array.isArray(list) ? list : []).filter(Boolean).map((s) => String(s.id)));
      paintFlowDot();
      if (boardSection && today.shown) today.refresh();
     
    };
    let drawn = null;
    let sections = null;
    // The sections this page knows: the server names no other. The copy this device kept in the
    // first frame, the server's answer after it (lex-reads.js).
    try {
      sections = await read('lex_home_sections', { p_surface: 'web', p_known: ['em', 'profi', 'news', 'folders', 'questions', 'agents', 'calendar', 'shopping', 'docs'] }, (list, fresh, same) => {
        if (!Array.isArray(list) || same) return;
        drawn = list;
        draw(list);
        // The frame of a tile opens one chat, and the sections this device kept are enough for it: it waits for no answer
        // of the server before its first messages (29.12.2026: a server 1.2 s late kept a chat that lies on the device
        // unseen for as long). A chat of a folder this device does not know yet, and the window itself, wait for the answer.
        if (embed && soloWin && (!soloWin.folder || SECTIONS[`folder:${soloWin.folder}`])) sectionsKnown();
        // Known now: what this device says at the next start until its sections come (a failed read changes nothing).
        keepPeople();
      });
    } catch (err) {
      console.warn('[wc] sections:', err && err.message);
    }
    if (!drawn) draw([]);
    for (const s of (Array.isArray(sections) ? sections : (drawn || []))) {
      if (String(s.id || '').startsWith('folder:')) folderSection(s.id, s.title);
      if (!SECTIONS[s.id] || s.id === 'news' || !SECTIONS[s.id].build) continue;
      const live = ensureSection(s.id);
      // A frame of a tile (embed) shows one chat: the screens of the sections, Flow and «Today» are never on its screen,
      // and what its chat needs of the lists (the line's `feed`, the photo) its host says (embed.pressOf). Their reads at the
      // start were the frame's own copy of the window's: 6–7 frames read lex_flow, today, profi_home and the lists of
      // the sections again at every start of a window (03.12.2026: 226 requests in its first 18 s on the stand).
      if (live.warm && !embed) live.warm().catch((err) => console.warn('[wc] warm:', err && err.message));
    }
    // The one list of the people is read too, so that the first opening of the panel has it; and the blocks «Today» over it.
    if (flow.hasPeople && !embed) { flow.warm(); if (!todayWarmed) cards.warm(); }
  }

  // ── What is on the screen, for the iPhone's notifications (2026-11-11) ────
  // The server sends no notification about a chat that is open on some screen of the
  // account. This page (the browser and the Mac app) says which chat it shows while the
  // tab is visible: at once on a change, and every 30 s while it stays. The chat key of
  // an order chat is its conversation key; a section's own screen is no chat.
  const presenceDevice = (() => {
    try {
      let v = localStorage.getItem('lexDeviceId');
      if (!v) { v = 'web-' + (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())); localStorage.setItem('lexDeviceId', v); }
      return v;
    } catch (_) { return 'web-' + String(Date.now()); }
  })();
  let presenceSent;
  let presenceAt = 0;
  let presenceWas = null;    // the chat this window named last
  let presenceBack = false;
  const PRESENCE_WINDOW = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  // presenceHold(true) — this window speaks for the device now; (false) — does it still?
  function presenceHold(take) {
    try {
      if (take) { localStorage.setItem('lexPresenceWindow', PRESENCE_WINDOW); return true; }
      const who = localStorage.getItem('lexPresenceWindow');
      return !who || who === PRESENCE_WINDOW;
    } catch (_) { return true; }
  }
  // A section of a tile in use (the tile pressed last, on the screen): New orders and the Calendar take their
  // notifications there as on their own screens.
  function tileKey() {
    const id = boardPress === 'tile' && boardChat && boardSection ? boardChat.tapped : null;
    const x = id ? boardSection.shows(id) : null;
    if (!x) return null;
    return x.section === 'calendar' ? '__lex_calendar__' : x.section === 'profi' && x.screen === 'feed' ? '__lex_profi_orders__' : null;
  }
  function presenceKey() {
    // Seen, in front, and a hand in it lately (inUse): else the open chat is on no screen — its messages notify.
    if (!inUse()) return null;
    // The board on the screen: the chat of the tile in use (pressed last, on the screen) — wc-board-live.js.
    if (boardLive && !sectionOn && !state.conversationId && boardOn()) return tileKey() || boardLive.focusedKey();
    // The list of new orders is a screen of its own for the server: open, it takes the
    // notifications about orders off every device (2026-11-13).
    if (sectionOn === 'profi' && SECTIONS.profi.live && SECTIONS.profi.live.screen === 'feed') return '__lex_profi_orders__';
    // The calendar on the screen takes its notifications as read on every device (unread_counts.sql: the key of the
    // calendar is the section «calendar»).
    if (sectionOn === 'calendar') return '__lex_calendar__';
    if (sectionOn) return null;
    return state.conversationId || null;
  }
  function reportPresence() {
    // A frame of a tile never says where the device is: the page that holds it does (one device, one key).
    if (embed) return;
    const key = presenceKey();
    const asked = Date.now();
    // The screen is looked at here anyway: the place the Mac app opens at next time (keepScreenPlace). A hidden
    // window keeps the place it was hidden at.
    if (document.visibilityState === 'visible') keepScreenPlace();
    const due = key && Date.now() - presenceAt > 30000;
    if (key === presenceSent && !due) return;
    // The windows of one device are one row on the server: a window that goes out of use says «nothing on the screen» only
    // while no other window of it said its chat since.
    const last = presenceSent;
    presenceSent = key;
    presenceAt = Date.now();
    if (key) { presenceBack = key === presenceWas; presenceWas = key; presenceHold(true); } else if (!presenceHold(false)) return;
    // The answer brings the numbers of the unread after the chat on the screen took its own (В7.48).
    // lex_chat_back — the same chat again after the window was out of use: no opening, so «Mark as unread» stays.
    newsRpc(key && last == null && presenceBack ? 'lex_chat_back' : 'lex_chat_presence', { p_device: presenceDevice, p_chat_key: key, p_surface: 'web' })
      .then((r) => { if (r && r.unread) takeUnread(r.unread, asked); })
      .catch(() => {});
  }
  // The numbers of the unread from the server: the rows and the section buttons, and the number on the icon of the
  // Mac app in the Dock — the same number as the iPhone's (`badge`, the calendar counted too: the page has the section
  // «Calendar» since 22.11.2026, calendar_on_page.sql; lex_push_badge_mac answers that number as well).
  const macBadgeOf = (u) => (u && u.badge != null ? u.badge : null);
  // asked — when the answer was asked for: an answer that left before a chat read here was written does not put it back
  // (LexSection.holdRead, the read horizon); the number in the Dock is the one taken.
  function takeUnread(u, asked) {
    if (global.LexSection) u = global.LexSection.setUnread(u, asked) || u;
    // A chat that opened before the numbers came (the page loaded with chats on the board): its unread answer is held now.
    if (global.WcThread && global.WcThread.answersAgain) global.WcThread.answersAgain();
    if (boardLive) boardLive.each((f) => {
      if (!f.ready) return;
      const app = boardLive.appOf(f);
      try { if (app && app.embedUnread) app.embedUnread(); } catch (_) { /* the frame is going */ }
    });
    flow.repaintChips();
    paintFlowDot();
    if (lists) lists.numbers();
    const n = macBadgeOf(u);
    if (n != null) shellBadge(Number(n) || 0);
  }
  // The numbers of the unread (supabase/migrations/unread_counts.sql): at the start, at every signal
  // «unread» of the account (a message came or was seen on any device) and after the channel opens again.
  async function readUnread() {
    // A frame of a tile shows no numbers of the unread (no list, no section, no icon): the page reads them, once for the
    // whole board (04.12.2026: one signal «unread» read lex_missed_summary in the page and in every frame — ×8).
    if (embed) return;
    try {
      const asked = Date.now();
      const r = await newsRpc('lex_missed_summary', {});
      if (r && r.unread) takeUnread(r.unread, asked);
    } catch (err) {
      console.warn('[wc] unread:', err && err.message);
    }
  }
  setInterval(reportPresence, 3000);
  document.addEventListener('visibilitychange', reportPresence);
  // Out of use and back in use are told at once, not at the next tick: a message of the next second notifies. The other
  // window of the device that came in front says its chat first (400 ms; presenceHold).
  if (!embed) {
    global.addEventListener('blur', () => setTimeout(() => { if (!inFront()) reportPresence(); }, 400));
    hands.back.add(() => setTimeout(reportPresence, USE_FOCUS_MS));
  }

  // ── Notifications of the Mac app (2026-11-13) ────────────────────────────
  // The Mac app (macos/Sources/LexShell/PushNotifications.swift) gets an address from
  // Apple; this page gives it to the server with its own sign-in (lex_push_register), and
  // the server sends the Mac the same notifications as the iPhone. A click on one comes
  // back here and opens what it is about, as a tap does on the iPhone. In a browser there
  // is no Mac app and nothing of this runs.
  let shellPushToken = null;
  let shellPushSaid = null;
  let notificationOpens = 0;
  function tellShell(word) {
    try {
      const h = global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.lexshell;
      if (h && typeof h.postMessage === 'function') { h.postMessage(word); return true; }
    } catch (_) { /* no Mac app */ }
    return false;
  }
  // A Mac app of 2026-11-17 on (part 5 of «Уведомления и непрочитанное») shows the number of the unread on its icon in
  // the Dock and does the buttons of its notifications through this page (__lexShellAction): its mark says `badge`.
  const shellShowsBadge = () => !!(global.__lexShell && global.__lexShell.badge);
  let shellBadgeSaid = null;
  function shellBadge(n) {
    if (!shellShowsBadge() || n === shellBadgeSaid) return;
    if (tellShell({ word: 'badge', n })) shellBadgeSaid = n;
  }
  function shellPush(p) {
    if (!p || !p.token || !p.env) return;
    const said = `${p.token}|${p.env}|${p.bundle || ''}`;
    if (said === shellPushSaid) return;
    newsRpc('lex_push_register', { p_token: p.token, p_env: p.env, p_bundle: p.bundle || '' }).then(() => {
      shellPushToken = p.token;
      shellPushSaid = said;
      // This build shows the number: the notifications to its address carry it from now on, and a chat read on any
      // screen sends it the number alone (lex_push_badge_on, as the iPhone). The answer is the number now.
      if (!p.badge) return null;
      return newsRpc('lex_push_badge_on', { p_token: p.token }).then((r) => {
        const n = macBadgeOf(r);
        if (n != null) shellBadge(Number(n) || 0);
      });
    }).catch((e) => console.warn('[wc] push address:', e && e.message));
  }
  // ── The calendar's widget of the Mac app (29.12.2026, macos/Sources/LexWidget) ──
  // It reads the calendar from the server itself, by a key of that Mac. The shell has no sign-in, so this page gives the
  // server the hash of the key with its own, as the iPhone app does for its widgets, and says when the calendar of the
  // account changed: macOS reads the widget again (macos/Sources/LexNative/CalendarWidgetHost.swift; with Lex closed the
  // server wakes the widget itself). The main window of an app that has the widget (`__lexShell.widget`) and nobody else.
  const shellHasWidget = !embed && !!(global.__lexShell && global.__lexShell.widget);
  let widgetAsked = null;       // what the app gave: { key_hash, token, env, bundle }
  let widgetKnown = null;       // the hash the server holds under this account
  let widgetAt = 0;             // since when: the channel that comes up right after it has missed nothing of it
  const tellWidget = (act, more) => tellShell(Object.assign({ word: 'widget', act }, more || {}));
  function shellWidget(w) {
    if (!w || !w.key_hash || !w.env) return;
    widgetAsked = w;
    WcHistory.calendarWidget({ key_hash: w.key_hash, token: w.token || null, env: w.env, bundle: w.bundle || '' }).then(() => {
      if (widgetAsked !== w) return;   // signed out meanwhile
      widgetKnown = w.key_hash;
      widgetAt = Date.now();
      tellWidget('on');
    }).catch((e) => {
      console.warn('[wc] calendar widget:', e && e.message);
      // An account with no calendar: the widget shows nobody's.
      if (e && e.status === 403) { widgetAsked = null; tellWidget('off'); }
    });
  }
  // The calendar changed: is it on the widget? macOS rations the readings of a widget (40–70 a day, Apple), and his calendar
  // changes about 60 times a day (28.12.2026), mostly in its reminders, which the widget does not show. So the page looks at
  // the days of the widget (two, and the one after them for the evening) and says «changed» only when they did.
  let widgetWords = null;       // what they were at the last look
  let widgetLook = 0;
  async function lookForWidget(version) {
    const mine = (widgetLook += 1);
    await new Promise((r) => setTimeout(r, 400));   // a row of changes is one look
    if (mine !== widgetLook || !widgetKnown) return;
    const day = new Date();
    const at = (n) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + n);
    const words = await WcHistory.calendarDays(at(0), at(3)).then((a) => global.WcCalendar.widgetWord(a)).catch(() => null);
    if (mine !== widgetLook || !widgetKnown) return;
    if (words && words === widgetWords) return;
    widgetWords = words;
    tellWidget('changed', version ? { version } : null);
  }
  if (shellHasWidget) {
    signals.on('calendar', (p) => { if (widgetKnown) lookForWidget(p && p.version != null ? String(p.version) : null); });
    signals.onLive((on, info) => {
      if (!on) return;
      // The server did not take the key at the start (no network then): again now.
      if (widgetAsked && !widgetKnown) shellWidget(widgetAsked);
      // Signals were missed and not handed over: the calendar may have changed in them.
      else if (widgetKnown && Date.now() - widgetAt > 10000 && !(info && info.caughtUp)) lookForWidget(null);
    });
  }
  async function forgetShellWidget() {
    if (!shellHasWidget) return;
    const hash = widgetKnown || (widgetAsked && widgetAsked.key_hash);
    widgetAsked = widgetKnown = widgetWords = null;
    if (hash) { try { await WcHistory.calendarWidget({ key_hash: hash }, 'DELETE'); } catch (_) { /* the key goes here all the same */ } }
    tellWidget('off');
  }
  // The words of a refusal for a notification of the Mac: the server's own message, not its code.
  function refusalWords(err) {
    // The one reading of a refused send (lex-error-text.js, sendRefusal); the lines below — a page without it.
    if (global.LexErrorText && typeof global.LexErrorText.sendRefusal === 'function') return global.LexErrorText.sendRefusal(err).slice(0, 200);
    const raw = String((err && err.message) || '');
    const m = raw.match(/\{[\s\S]*\}\s*$/);
    if (m) {
      try {
        const o = JSON.parse(m[0]);
        const words = o && (o.message || o.error);
        if (words) return String(words).slice(0, 200);
      } catch (_) { /* below */ }
    }
    return /^HTTP \d/.test(raw) ? 'The server of Lex did not take it.' : raw.slice(0, 200);
  }
  // A button on a notification of the Mac app (PushNotifications.swift): the same calls as the same buttons of this
  // page, with its sign-in — Cancel and Send of a new order (profi_command, as New orders), Cancel of the bot's short
  // message while he is busy (profi_busy_command, as the card in the order chat), «Don't send» of a message of the calendar
  // (calendar/unsend, as the sheet of the meeting), «Send to <name>» of a
  // draft after a call (profi_send, as holding the button under the draft), and the words typed into the field of a
  // message a person wrote (profi_send_text in an order chat, folder-send in a chat of a folder, as Send of the chat).
  // Pressing Send there is Gennady's «yes» to that text, as in the chat; the text goes through the queue of actions of
  // the server. The answer is { ok, why }: a press that did not reach the server comes back to the person as a
  // notification of its own.
  async function shellAction(a) {
    const what = String((a && a.do) || '');
    try {
      if (what === 'cancel' || what === 'send_draft') {
        if (!a.order) return { ok: false };
        await newsRpc('profi_command', {
          p_op_id: global.LexProfi.newOpId(), p_kind: what, p_order: String(a.order),
          p_args: what === 'cancel' ? { pressed_at: Date.now() / 1000 } : {},
        });
        return { ok: true };
      }
      if (what === 'busy_cancel') {
        // Cancel on «While you're busy» (the bot's short message to a client): the bot is told with the job the
        // button was made for and its word is waited for — a text that has gone meanwhile is not «cancelled».
        if (!a.order) return { ok: false };
        const r = await global.LexProfi.busyCommand(newsRpc, a.order, 'cancel', String(a.job || ''));
        return r.ok ? { ok: true } : { ok: false, why: String(r.error || '').slice(0, 200) };
      }
      if (what === 'calendar_unsend') {
        // «Don't send» of a message the calendar is about to send to a person: the base takes it off its queue, or says it
        // is too late (calendar/unsend).
        if (!a.action) return { ok: false };
        const r = await WcBus.call('WC_CALENDAR', { sub: '/unsend', query: null, body: { action: String(a.action), item: a.item ? String(a.item) : undefined } });
        return r && r.state === 'cancelled' ? { ok: true } : { ok: false, late: !!r && r.state === 'late', why: String((r && r.text) || '').slice(0, 200) };
      }
      if (what === 'shown') {
        // What hangs in Notification Center of this Mac: the server says which of it is over (lex_push_shown,
        // push_gone.sql), the shell takes those off. The list of a visible notification the Mac does not lean on:
        // the running app gets every silent push.
        const r = await newsRpc('lex_push_shown', {
          p_shown: (Array.isArray(a.ids) ? a.ids : []).slice(0, 300).map(String), p_cards: [], p_token: String(a.token || '') || null,
          p_device: null, p_why: 'mac ' + String(a.why || ''), p_takes: false,
        });
        return { ok: true, dead: Array.isArray(r && r.dead) ? r.dead : [], at: r && r.at };
      }
      // A box sent and a reply written from a notification go by the one door of a message to a person
      // (LexDraftBox.door) of the chat they belong to: an order chat — profi_*, a chat of the folders — folder-send.
      const doorFor = (kind, key, order) => global.LexDraftBox.door({
        profile: global.LexChatProfile.profileOfKind(kind), rpc: newsRpc,
        folderSend: (body) => WcBus.call('WC_FOLDER_SEND', { body }),
        chatKey: () => key || null, order: () => (order != null ? String(order) : null),
      });
      const done = (r) => (r && r.ok === false ? { ok: false, why: String(r.text || '').slice(0, 200) } : null);
      if (what === 'call_send') {
        if (!a.window) return { ok: false };
        const no = done(await doorFor('order', null, a.order).send({ id: String(a.window) }));
        return no || { ok: true };
      }
      if (what === 'reply') {
        const text = String(a.text || '').trim();
        const key = String(a.chatKey || '');
        if (!text) return { ok: false };
        let no = null;
        if (key.startsWith('__lex_profi__') && a.order) {
          no = done(await doorFor('order', key, a.order).direct(text, {}));
        } else if (WcHistory.isFolderKey(key)) {
          no = done(await doorFor('person', key, null).direct(text, {}));
        } else {
          return { ok: false, why: 'This chat takes no reply from a notification.' };
        }
        if (no) return no;
        // The chat on the screen shows its new message at once.
        if (key === state.conversationId) {
          if (key.startsWith('__lex_profi__')) refreshProfiChat().catch(() => {});
          else refreshFolderChat().catch(() => {});
        }
        return { ok: true };
      }
      return { ok: false, why: 'Lex does not know this button.' };
    } catch (err) {
      console.warn('[wc] notification button:', what, err && err.message);
      return { ok: false, why: refusalWords(err) };
    }
  }
  // What a notification is about (the `lex` part push-send puts in it) → the screen. ANY tap (Gennady, 20.11.2026) first puts
  // the main page on «All», at the top of its list (`homeToAll`; the tab pressed is not kept), then opens what the notification
  // is about over the main page, the way a row of «All» opens it, and the arrow back leads to the main page. No notification
  // leads to the list of a section (Profi.ru, a folder, Extended Mind): the screens of Profi.ru it opens come straight over the
  // main page, and a chat opens without any section on the way. An account without chats of people has no main page: there the
  // feeds and the conversations open as they did before it.
  // The arrow after a notification (Gennady, 24.11.2026: «стрелочка назад … возвращала меня на ту страницу, где я был до
  // этого»): whatever the notification opens, back leads to the screen the person stood on at the click — a section, a chat
  // (with its own arrow kept), or the main page. A chat of Profi.ru can't be stood on again from here: then the main page.
  function hereTarget() {
    if (sectionOn && SECTIONS[sectionOn]) return sectionTarget(sectionOn);
    const id = state.conversationId;
    // A task chat of an agent stands again over the folder of its agent, with its own arrow to that folder.
    const agentKey = agentKeyOf(profiChat);
    const agentChat = agentKey && profiChat.data.chatKey;
    const beside = !splitWanted && flow.hasPeople;
    if (agentChat) {
      return { title: profiChat.data.title || 'Chat',
        go: () => (beside ? openAgentBeside(agentKey, agentChat) : openAgentFrom(agentKey, agentChat)) };
    }
    if (id && !profiChat && !homeOn()) {
      const titleEl = document.querySelector('#wc-chat-title .wc-chat-title-main') || document.getElementById('wc-chat-title');
      const title = (titleEl && titleEl.textContent.trim()) || 'Chat';
      const before = sectionBack.target;
      const folder = folderOfChat && folderOfChat.key === id ? folderOfChat.sectionId : null;
      return {
        title,
        go: () => (folder && SECTIONS[folder]
          ? openFolderChat(folder, id, () => true, null, null, before || undefined)
          : openConversation(id, { back: before || undefined })),
      };
    }
    // The main page: Flow with no chat beside it (a wide window, the mode Flow), or Today.
    if (!flow.hasPeople) return null;
    return mode === 'flow' && panelOn() ? flowTarget() : todayTarget();
  }
  // ── Everything that comes from outside the board opens by one rule (Gennady 07.12.2026; docs/spec/20-chat.md, «Что
  // приходит снаружи»; wc-board-open.js outside) ──
  // A wide window with the board: a notification, a link lex://, the place the window was left at, Cmd+H of Scribe, ⌘2,
  // «Sections» and an entry of the rail, «Forward to…» a person with no tile, the chat of Lex the board cannot name, open
  // no full screen and no panel: it stands open in a tile of the board on the screen (or of another window of the Mac app)
  // — that tile blinks; else the space of its unit (People, Agents, Docs) comes on the screen, or the window that shows it
  // comes up: a list there that names it — that tile; an empty cell — a new Small tile; no cell — the main block on the left
  // of that space. The board keeps its four columns and moves nothing else. A thing with no space of its own (Calendar) and a
  // section the board cannot draw go the way of before. A narrow window and a window of one block (?window=doc, chat,
  // chats, folder, calendar) go by openFromNotificationTo, as before. The window of a space (?window=space) holds the board
  // as the main window does and goes the same way, but never leaves its space (08.12.2026): a thing of another space goes
  // to the main window (elsewhere, toMain).
  const boardMay = () => boardWindow && panelOn();
  // Neither a block nor the window of Lex could show it (the board did not come in time, a thing the window of Lex has no
  // painter for): said, never put on the whole window.
  function cannotShow(what) {
    console.warn('[wc] the board could not show it:', JSON.stringify(what || null).slice(0, 160));
    toast('Lex could not open this on the board.', { error: true });
  }
  // ── The way back to the board where a thing may still take the whole place (Gennady 02.12.2026: «Если такое всё же
  // случилось, сразу должно быть видно, как вернуться на доску»; docs/spec/20-chat.md, «Чаты на доске») ──
  // The window with the board on the screen (wide) never shows a thing on its whole place since 09.12.2026: what has no
  // block opens on the right of the place (wc-board-open.js right). Left only the window of a space narrower than 1100 (no rail, no ☰):
  // a chat, a section, a screen there has «‹ Back to <the space>» in its bar when nothing named another way back, and
  // Escape that nothing in it took brings the board back.
  function overBoard() {
    if (!boardWindow || quick || !soloSpace) return false;
    try {
      if (!hasPeople() || homeOn()) return false;
      return !panelOn();
    } catch (_) { return false; }
  }
  function boardFloor() {
    if (!overBoard()) return null;
    let title = 'Lex';
    try { title = today.spaceName || (soloSpace ? spaceNameOf(soloSpace) : 'Lex'); } catch (_) { /* the board is not made yet */ }
    return { title, go: () => backToBoard() };
  }
  function backToBoard() {
    WcSidebar.close();
    goMode('today');
  }
  // Escape nothing took (a menu, a dialog, the search in the chat, the bar over a selection take theirs first — they stop it
  // or mark it done): over the board — the board.
  global.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || menuOpen()) return;
    if (!overBoard()) return;
    // A live conversation or a dictation in this chat is not ended by a key: «‹» does it, pressed on purpose.
    if ((global.WcVoice && (WcVoice.active || WcVoice.connecting)) || (WcComposer.isDictating && WcComposer.isDictating())) return;
    e.preventDefault();
    backToBoard();
  });
  const QUESTIONS_REF = () => ({ kind: 'lex', chatKey: EM_QUESTIONS_KEY, title: 'Questions' });
  // The service chat of the Profi.ru program is the chat of Агент Профи, the agent `profi-marketer` (profi_agent_name.sql:
  // «the Profi bot and the Profi marketer are one «Агент Профи»»): a block of that agent on the screen takes its alerts
  // (07.12.2026 — before it the block «Агент Профи» stood on the board and an alert opened the panel all the same: the
  // block lists the agent's task chats, the alert named the service chat with no agent, and no tile was found).
  const PROFI_AGENT = 'profi-marketer';
  const BOT_REF = () => ({ kind: 'lex', chatKey: BOT_KEY, title: 'Агент Профи', agent: PROFI_AGENT });
  // The same chat: an order by its number (its key may be another: the session's), else by the key.
  const sameChat = (a) => (b) => !!a && !!b && ((!!a.order && !!b.order && String(a.order) === String(b.order))
    || (!!a.chatKey && String(a.chatKey) === String(b.chatKey || '')));
  // A thing on the board — in its block, else in the window of Lex (wc-board-open.js outside); a window without the board —
  // its own way (full). The window with the board never shows it on its whole place (Gennady 09.12.2026). Two in a row: the
  // second wins (the count of the notifications).
  function boardFirst(thing, full, here) {
    if (!boardMay()) return full();
    shellAsk = { thing, said: true, here: !!here };
    const mine = ++notificationOpens;
    return showThing(thing, () => mine === notificationOpens)
      .catch((e) => { console.warn('[wc] on the board:', e && e.message); return false; })
      .then((ok) => { if (!ok && mine === notificationOpens) cannotShow(thing); return null; });
  }
  // The board of the space on the screen again, whatever stood over it, drawn and known. → false: it is not. Nothing in it
  // waits for a frame or a timer when the board is known: what stood over the board goes and the board comes in the same
  // task as what follows it (showThing), so the screen changes once.
  async function ontoBoard(wanted) {
    if (quick) await closeQuick();
    if (!wanted()) return false;
    WcSidebar.close();
    if (sectionOn || mode !== 'today' || !homeOn() || splitWanted || railRoom) {
      mode = 'today';
      railRoom = null;
      if (splitWanted && splitOn) sectionBack.clear();
      splitWanted = false;
      if (sectionOn || !homeOn()) await newConversation();
      paintHome();
      // the board drawn now, not at the end of the turn (paintHome draws in a microtask): what follows lays the thing on it
      applyHomeNow();
    }
    return boardReady(8000, wanted);
  }
  // ── What the board waits for comes as events, not by a timer (09.12.2026): every drawing of the board (its layout read,
  // a gesture over, the lists of chats or the agents read — each draws it) calls boardMoved(), and a wait checks its
  // condition again then; ms — its cap. → true: it holds; false — the cap, or another press came. ──
  function boardMoved() { for (const f of [...boardWaiters]) f(); }
  function until(cond, ms, wanted) {
    if (!wanted()) return Promise.resolve(false);
    if (cond()) return Promise.resolve(true);
    return new Promise((resolve) => {
      let t = 0;
      const end = (v) => { boardWaiters.delete(check); clearTimeout(t); resolve(v); };
      const check = () => { if (!wanted()) end(false); else if (cond()) end(true); };
      t = setTimeout(() => end(!!(wanted() && cond())), ms);
      boardWaiters.add(check);
    });
  }
  // Drawn, its layout known, no hand on a tile (lex-today.js ready): waited for at most ms.
  const boardReady = (ms, wanted) => until(() => today.ready, ms, wanted);
  // thing — what is asked for:
  //   { section, agent?, at?, page?, order?, reveal?, feed?, place? }   a section (wc-board-section.js), at what is named
  //   { ref, place? }                  a chat (LexBlocks.chatRef); place — what it is asked for once it stands
  //   { agent, name, screen }          a screen of an agent («screen» — its own main one)
  //   { block: { id, w, h } }          a block that stands once (Messengers)
  // → true: it stands on a board, or another press came meanwhile; false — the board cannot take it.
  // Everything it needs is read first, while the screen stays as it stood (09.12.2026, Gennady: «целые слои открываются
  // и закрываются»): the layouts of the space on the screen and of the thing's own, and the thing itself — the last messages
  // of its chat, New orders with its order (ahead); then, in one task, what stood over the board goes, the space of the
  // thing comes and the thing stands lit in it: one change on the screen, the thing already drawn in it.
  // notified — a notification pressed: a press on the row of its chat in the list (wc-board-open.js outside).
  async function showThing(thing, wanted, notified) {
    if (!boardMay() || !boardChat || !boardSection || !boardUnit) return false;
    if (thing.section && !boardSection.NAMES[thing.section]) return false;
    if (quick) await closeQuick();
    if (!wanted()) return true;
    // Standing on this board already: it is lit at once — its reading goes on in its own place, nothing waits for it.
    const words = thingHolds(thing);
    const stands = words.length > 0 && (!notified || !!soloSpace || (!!screens && screens.isPlain(today.space))) && boardHolds().some((x) => words.includes(x));
    // (a chat asked for a message its copy lacks waits for the server's reading of it: FRESH_MAX_MS)
    const capped = (p) => Promise.race([Promise.resolve(p).catch(() => null), new Promise((resolve) => setTimeout(resolve, thing.want ? FRESH_MAX_MS + 100 : AHEAD_MS))]);
    const read = ahead(thing);
    await Promise.all([today.knowSpace(today.space), stands ? null : read].map(capped));
    if (!wanted()) return true;
    if (!await until(() => !today.busy, 8000, wanted)) return !wanted();
    if (!await ontoBoard(wanted)) return !wanted();
    if (!await unitsRead(thing, wanted)) return true;
    if (!boardOn() || !await boardReady(2000, wanted)) return !wanted();
    // Where it opens — one place (wc-board-open.js outside).
    return boardOpen.outside(thing, wanted, notified);
  }
  // The lists and the agents of the tiles on the screen, when they are still being read (a start, a space just shown): not
  // longer than 4 s. → false: another press came meanwhile.
  async function unitsRead(thing, wanted) {
    await until(() => !unitsWait(thing), 4000, wanted);
    return wanted();
  }
  // How long the content of a thing asked from outside is waited for before the one change (its last messages, the feed
  // with its order): past it the thing comes with what the device holds, the rest after it in place.
  const AHEAD_MS = 1200;
  // The reading a thing from outside needs to stand drawn at once, begun at the click (the window comes up meanwhile): the
  // last messages of a chat for its tile, New orders for the feed at its order. The screen that asks it next joins it
  // (newsRpc, readsAhead). → a promise of it, or null.
  function ahead(thing) {
    if (!thing) return null;
    try {
      if (thing.ref && boardChat && boardChat.warm) return boardChat.warm(listedRef(thing.ref), thing.want || '');
      if (thing.section === 'profi' && thing.at === 'feed') return readAhead('profi_feed', { p_limit: 60 });
    } catch (e) { console.warn('[wc] ahead:', e && e.message); }
    return null;
  }
  // A thing from outside that stands open in a block of the board on the screen: shown there and lit — a chat tile, a unit
  // with it open, a block of its own agent, a section (Gennady 09.12.2026: a list that only holds it does not take it, as on
  // a space of another before). → false: it stands nowhere.
  function lightThing(thing, wanted) {
    if (thing.ref) return showChatTile(thing, wanted, false);
    if (thing.agent && thing.screen) return showAgentTile(thing, false);
    if (thing.folder) {
      const t = today.tiles().find((x) => x.ref && x.ref.folder === thing.folder && global.LexBlocks.kindOf(x.id) === 'folder');
      return !!t && today.light(t.id);
    }
    if (thing.block) {
      const t = today.block(thing.block.id);
      return !!t && today.light(t.id);
    }
    return showSectionTile(thing);
  }
  // ── The windows of the Mac app (several, on different desktops): each says what its board holds, and a thing another
  // window holds — or whose space it shows — opens there (main.js keeps the list, preload.js __lexShellBoards) ──
  // What a board holds, as words: c:<key of a chat>, o:<order>, a:<agent> (a block of that agent), s:<section>, b:<block>.
  function boardHolds() {
    const LB = global.LexBlocks;
    const out = new Set();
    const chat = (r) => { if (!r) return; if (r.chatKey) out.add(`c:${r.chatKey}`); if (r.order) out.add(`o:${r.order}`); };
    for (const t of today.tiles()) {
      if (LB.isChat(t)) { t.chats.forEach(chat); continue; }
      out.add(`b:${t.id}`);
      if (t.ref && t.ref.agent) out.add(`a:${t.ref.agent}`);
      if (t.ref && t.ref.section) out.add(`s:${t.ref.section}`);
      const unit = Object.keys(UNIT_OF).find((sec) => UNIT_OF[sec] === LB.kindOf(t.id));
      if (unit) out.add(`u:${unit}`);
      const last = Array.isArray(t.path) && t.path.length ? String(t.path[t.path.length - 1]) : '';
      const key = last.includes('|') ? last.split('|').pop() : last;
      if (key && /^__lex_/.test(key)) out.add(`c:${key}`);
      const m = key.match(/^__lex_profi__(\d+)$/);
      if (m) out.add(`o:${m[1]}`);
    }
    const c = today.block(LB.CORNER);
    if (c && c.chat) chat(c.chat);
    if (soloSpace || today.tiles().length === 1) out.add(ALONE);
    return [...out];
  }
  const ALONE = 'alone';   // …among the words: the window shows that one thing
  // The units that are a section themselves (showSectionTile): the section → the kind of its tile.
  const UNIT_OF = { agents: 'agents', news: 'news', docs: 'pages' };
  // The same words for the thing asked: where it would stand open.
  function thingHolds(thing) {
    if (thing.ref) {
      const r = thing.ref;
      return [r.chatKey && `c:${r.chatKey}`, r.order && `o:${r.order}`, r.agent && `a:${r.agent}`].filter(Boolean);
    }
    if (thing.agent) return [`a:${thing.agent}`];
    if (thing.block) return [`b:${thing.block.id}`];
    if (thing.folder) return [];
    if (!thing.section) return [];
    // A section asked for nothing inside it: the unit that is that section (Agents, News, the pages) holds it too.
    const plain = Object.keys(thing).every((k) => k === 'section' || !thing[k]);
    return [`s:${thing.section}`].concat(plain && UNIT_OF[thing.section] ? [`u:${thing.section}`] : []);
  }
  // Said once per change: the space on the screen and what its board holds (an event of the board, never a timer).
  let boardWords = '';
  function boardSaid() {
    if (!boardWindow || typeof global.__lexShellBoards !== 'function') return;
    // After the turn: the board is drawn by then (and the start of the page is over).
    Promise.resolve().then(() => {
      let word = null;
      try { word = { word: 'blocks', place: boardOn() ? today.space : null, open: boardOn() ? boardHolds() : [] }; } catch (_) { return; }
      const text = JSON.stringify(word);
      if (text === boardWords) return;
      boardWords = text;
      tellShell(word);
    });
  }
  const shellSays = () => typeof global.__lexShellBoards === 'function';
  // The open in progress came from the shell (a click on a notification): the shell waits for the window that takes it.
  // { lex | thing, said — the shell was told (or waits for nothing), here — opened here by another window: never sent on }
  let shellAsk = null;
  // A link of Lex sent to another window (sendTo): opened there by openLexLink, as if pressed there.
  const LINK_KIND = 'lex_link';
  function shellHere() {
    if (!shellAsk || shellAsk.said) return;
    shellAsk.said = true;
    tellShell({ word: 'raise' });
  }
  // A block of the thing stands on the screen of another window of the Mac app (this one has none): it opens there, that
  // window comes up (Gennady 09.12.2026: by what the windows show, never by the space). → true.
  function elsewhere(thing) {
    if (!shellSays() || !shellAsk || shellAsk.here) return false;
    const to = holderOf(thing);
    if (!to) return false;
    sendTo(to.win);
    return true;
  }
  // The other window whose board on the screen holds the thing (main.js boards: what each window's board says), or null. notified — shows
  // it alone: a notification opens its chat alone, and no screen of his in another window gives way to it.
  function holderOf(thing, notified) {
    let all = [];
    try { all = global.__lexShellBoards() || []; } catch (_) { return null; }
    const words = thingHolds(thing);
    if (!words.length) return null;
    const held = (w) => (Array.isArray(w.open) ? w.open : Array.isArray(w.holds) ? w.holds : []);
    return all.find((w) => w && !w.self && (w.place || w.space) && words.some((x) => held(w).includes(x)) && (!notified || held(w).includes(ALONE))) || null;
  }
  // What is asked goes to that window (main.js openIn: it comes up and opens it there, never sending it on): a link goes as
  // the link itself, so that its message is found there too.
  function sendTo(win) {
    const ask = shellAsk;
    ask.said = true;
    ask.away = true;
    if (ask.link) tellShell({ word: 'openIn', win, open: { kind: LINK_KIND, place: ask.link.place, msg: ask.link.msg || null } });
    else tellShell(ask.lex ? { word: 'openIn', win, open: ask.lex } : { word: 'openIn', win, thing: ask.thing });
  }
  // The window of the Mac app a click on a notification goes to, decided at once (__lexShellWhere): the window whose board
  // on the screen holds a block of the thing (this one first), else the window in front (its window of Lex takes it); null —
  // this window. The same rule as the open itself (wc-board-open.js outside), on what the windows say at the click; the
  // open after it does not send it on ({ here }).
  function whereNow(lex) {
    if (!lex || lex.kind === LINK_KIND || !shellSays()) return null;
    let all = [];
    try { all = global.__lexShellBoards() || []; } catch (_) { return null; }
    // No block for it on any screen: the window in front (main.js: the one focused last) — its window of Lex.
    const front = all.find((w) => w && w.front && !w.self) || null;
    if (!(boardWindow && panelMq.matches && boardMay())) return front;
    const thing = thingNow(lex);
    if (!thing) return front;
    // what has to be read starts now, in parallel with the window coming up
    ahead(thing);
    const words = thingHolds(thing);
    if (words.length && boardHolds().some((x) => words.includes(x))) return null;
    return holderOf(thing, true) || front;
  }
  // The live watcher's record of a click on a notification (lex-motion-watch.js, «open-notification»): from the click (the
  // Mac app's `at`) to the thing on the screen — a chat by its frame with its messages, anything else when the page has drawn
  // it (notifyShown); the window up (`up` − `at`); what the screen showed on the way, frame by frame.
  let notifyKey = '';
  function notifyWatch(lex, o) {
    const W = global.LexMotionWatch;
    if (!W || !W.speedStart) return;
    const at = Number(lex.at) || Date.now();
    const up = Number(lex.up) || 0;
    let thing = null;
    try { thing = boardWindow && panelMq.matches && boardMay() ? thingNow(lex) : null; } catch (_) { thing = null; }
    const key = thing && thing.ref && thing.ref.chatKey ? String(thing.ref.chatKey) : `notify:${Date.now()}`;
    notifyKey = key;
    const kind = String(lex.kind || 'chat').replace(/_/g, '-').replace(/[^a-z:-]/g, '').slice(0, 24) || 'other';
    W.speedStart(at, key, { action: 'open-notification', chat: kind, up: up ? Math.max(0, up - at) : null, find: !!(thing && thing.ref),
      word: () => (boardOn() ? `board:${today.space}:${today.tiles().length}` : `over:${sectionOn ? 'section' : mode}`) });
    if (!(thing && thing.ref)) notifyShown(thing, key);
  }
  // The thing of a click that is no chat stands drawn: the order in New orders on the screen, else the board lit with it.
  function notifyShown(thing, key) {
    const W = global.LexMotionWatch;
    const t0 = performance.now();
    const order = thing && thing.section === 'profi' && thing.order ? String(thing.order) : '';
    const seen = (n) => !!n && n.getClientRects().length > 0;
    const look = () => {
      if (notifyKey !== key || performance.now() - t0 > 8000) return;
      const ok = order ? seen(document.querySelector(`.lex-profi-lane [data-order="${CSS.escape(order)}"]`))
        : boardOn() ? !!document.querySelector('#wc-blocks .lex-block.is-found') : !homeOn();
      if (ok) { requestAnimationFrame(() => setTimeout(() => { if (W && W.speedTake) W.speedTake('shown', { t: performance.timeOrigin + performance.now(), key }); }, 0)); return; }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }
  // From a window of one space: the main window of the Mac app takes what this one may not show. → true: sent.
  function toMain() {
    if (!soloSpace || !shellSays() || !shellAsk || shellAsk.here) return false;
    let all = [];
    try { all = global.__lexShellBoards() || []; } catch (_) { return false; }
    const main = all.find((w) => w && w.main && !w.self);
    if (!main) return false;
    sendTo(main.win);
    return true;
  }

  const unitIds = () => today.tiles().filter((t) => !global.LexBlocks.isChat(t)).map((t) => t.id);
  const unitsWait = (thing) => (thing.ref ? unitIds().some((id) => boardUnit.holds(id, thing.ref) === 'wait')
    : thing.screen ? unitIds().some((id) => boardUnit.holdsScreen(id, thing.agent, thing.screen) === 'wait') : false);
  // A unit that holds the thing: the one it stands open in, else by what it is — the agent's own, a folder, Agents,
  // Messengers, the other lists.
  // may(t) — a list that holds it but does not show it open may take it (else only the one it stands open in).
  function unitOf(state, may) {
    const LB = global.LexBlocks;
    const rank = (t) => (t.ref && t.ref.agent ? 0 : t.id === 'agents' ? 1 : LB.kindOf(t.id) === 'folder' && !/^(all|waiting|archive)$/.test((t.ref && t.ref.folder) || '') ? 2
      : t.id === 'messenger' || t.id === 'lexchats' || t.id === 'news' ? 3 : t.id === 'agentchats' ? 4 : 5);
    const all = today.tiles().filter((t) => !LB.isChat(t)).map((t) => ({ t, s: state(t.id) }));
    const open = all.find((x) => x.s === 'open');
    const has = all.filter((x) => x.s === 'has' && (!may || may(x.t))).sort((a, b) => rank(a.t) - rank(b.t))[0];
    return open ? open.t.id : has ? has.t.id : null;
  }
  // The photo of the person of a chat as the list of chats holds it (lex_flow: the path of its stored file), or null: what a
  // tile of the board keeps of a chat (LexBlocks.chatRef) has none.
  function listedPhoto(ref) {
    const a = (lists && lists.answer) || (flow.feed && flow.feed.answer);
    const is = sameChat(ref);
    const r = (a && Array.isArray(a.rows) ? a.rows : []).find((x) => x && x.kind === 'person' && x.line && is(x.line));
    return (r && ((r.face && r.face.photo) || r.line.photo)) || null;
  }
  function listedLine(ref) {
    const a = (lists && lists.answer) || (flow.feed && flow.feed.answer);
    const is = sameChat(ref);
    const r = (a && Array.isArray(a.rows) ? a.rows : []).find((x) => x && (x.kind === 'person' || x.kind === 'group') && x.line && is(x.line));
    return r ? r.line : null;
  }
  // Whether the reply of an order waits in New orders, as the line of lex_flow says (`feed`); undefined — no line.
  function listedFeed(order) {
    const a = (lists && lists.answer) || (flow.feed && flow.feed.answer);
    const r = (a && Array.isArray(a.rows) ? a.rows : []).find((x) => x && x.line && x.line.order != null && String(x.line.order) === String(order));
    return r && typeof r.line.feed === 'boolean' ? r.line.feed : undefined;
  }
  // The chat as the lists of the board name it (its title, its real key), else as it came.
  function listedRef(ref) {
    const rows = lists && lists.answer && Array.isArray(lists.answer.rows) ? lists.answer.rows : [];
    const is = sameChat(ref);
    for (const r of rows) { const x = lists.refOf(r); if (x && is(x)) return Object.assign({}, boardChat.taskRef(x) || x, ref.agent ? { agent: ref.agent } : null); }
    if (ref.kind === 'lex') { const c = state.conversations.find((x) => x.id === ref.chatKey); if (c && c.title) return Object.assign({}, ref, { title: c.title }); }
    return ref;
  }
  // A block of that agent (its folder pulled out: ref { agent }) — it takes the agent's chats on any space.
  const ownAgent = (agent) => (t) => !!agent && !!t.ref && String(t.ref.agent || '') === String(agent);
  function showChatTile(thing, wanted, home) {
    const ref = listedRef(thing.ref);
    const is = sameChat(ref);
    // The main chat of Lex the corner holds (the button L, its window): the corner blinks (lex-board.js light).
    const corner = today.block(global.LexBlocks.CORNER);
    if (corner && corner.chat && is(corner.chat)) return today.light(global.LexBlocks.CORNER);
    let slot = null;
    let id = boardChat.tileOf(is);
    const slotOf = (x) => `${today.space}|${x}`;
    if (id) {
      boardSection.close(id);
      slot = boardChat.showIn(id, is);
    } else {
      const unit = unitOf((x) => boardUnit.holds(x, ref), home ? null : ownAgent(ref.agent));
      const opened = unit && boardUnit.holds(unit, ref) === 'open' ? null : boardChat.openedIn(is) || boardSection.chatIn(is);
      if (opened) { id = opened.id; slot = opened.slot; } else if (unit) {
        boardSection.close(unit);
        if (boardUnit.openIn(unit, ref)) { id = unit; slot = slotOf(unit); }
      }
    }
    if (!id) return false;
    today.light(id);
    if (thing.place) boardChat.tell(slot, thing.place);
    boardChat.focusField(slot, wanted);
    return true;
  }
  function showAgentTile({ agent, screen }, home) {
    // An agent with no screen of its own — its folder.
    const desc = screen === 'folder' ? `agent:${agent}` : `ent:agent:${agent}:${screen}`;
    const t = today.tiles().find((x) => global.LexBlocks.descOf(x).includes(desc));
    const unit = t ? null : unitOf((x) => boardUnit.holdsScreen(x, agent, screen), home ? null : ownAgent(agent));
    if (t) return today.light(t.id);
    if (unit) { boardSection.close(unit); if (boardUnit.openScreen(unit, agent, screen)) return today.light(unit); }
    return false;
  }
  function showSectionTile(thing) {
    // News, Agents and Docs of the board are these sections themselves; asked for something inside, the section opens it.
    const plain = Object.keys(thing).every((k) => k === 'section' || !thing[k]);
    const same = { agents: 'agents', docs: 'pages', news: 'news' }[thing.section];
    const found = boardSection.find(thing);
    const unit = !found || found === same ? today.tiles().find((t) => plain && same && global.LexBlocks.kindOf(t.id) === same && boardUnit.stands(t.id)) : null;
    if (unit) return today.light(unit.id);
    if (found) { today.light(found); return boardSection.show(found, thing); }
    return false;
  }
  // What a notification (a link, a kept place) is about, as a thing of the board; null — nothing to show. The words of
  // the notification and what this window holds decide it (thingNow); only the chat of a person not recognized yet asks
  // the server where it lies now, and a screen of an agent this window has not read yet reads the agents.
  async function thingOf(lex, wanted) {
    const key = typeof lex.chatKey === 'string' ? lex.chatKey : '';
    if (lex.kind === 'agent_screen' && lex.agent) {
      const live = ensureSection('agents');
      if (!live.agent(String(lex.agent))) await live.readList().catch((e) => console.warn('[wc] agents:', e && e.message));
    }
    if (!lex.agent && lex.whois === true) {
      const place = await whoisPlace(lex, key, wanted);
      if (place) return thingNow(wantOf(lex) ? Object.assign(place, { ref: lex.ref }) : place);
    }
    return thingNow(lex);
  }
  // The same, at once: no server, no wait (the Mac app asks it at the click, __lexShellWhere). An order chat goes to New
  // orders while its reply waits there as its line says (listedFeed — the line of the people's lists, 09.12.2026: before,
  // the feed itself was read before anything moved); a line that says nothing — its chat, and the feed is asked after it
  // stands (orderLater).
  function thingNow(lex) {
    const kind = String(lex.kind || '');
    const key = typeof lex.chatKey === 'string' ? lex.chatKey : '';
    const order = lex.order ? String(lex.order) : '';
    if (key === '__lex_calendar__' || kind.startsWith('calendar')) return { section: 'calendar', reveal: lex };
    if (kind === 'profi_order') return { section: 'profi', at: 'feed', order: order || null };
    // A screen a link names (openLexLink LINK_SCREENS).
    if (kind === 'screen' && SECTIONS[lex.section]) return Object.assign({ section: String(lex.section) }, lex.at ? { at: String(lex.at) } : null);
    if (key.startsWith('__lex_profi__') && order) {
      // Its reply waits in New orders — there, at that order.
      const feed = kind === 'profi_call_draft' ? false : listedFeed(order);
      if (feed === true) return { section: 'profi', at: 'feed', order };
      const ref = Object.assign(key === `__lex_profi__${order}` ? {} : { chatKey: key }, { order, source: 'profi', tab: 'profi', title: 'Chat' });
      // A draft after a call (В7.42): the discussion shown, on the draft.
      return { ref, place: kind === 'profi_call_draft' ? { view: 'chat', kind, chatKey: key, order } : null, orderLater: feed === undefined ? order : null, want: wantOf(lex) };
    }
    if (kind === 'profi_alert' || key === BOT_KEY) return { ref: BOT_REF() };
    if (WcHistory.isEmFeedKey(key)) {
      const item = (key.match(/^__lex_em_question_(-?\d+)__$/) || [])[1];
      const at = typeof lex.ref === 'string' && lex.ref ? lex.ref : item ? `em:${item}` : null;
      const feed = item ? 'question' : key.replace(/^__lex_em_|__$/g, '');
      const place = at ? { view: 'chat', chatKey: `__lex_em_${feed}__`, ref: at } : null;
      return feed === 'question' ? { ref: QUESTIONS_REF(), place } : { section: 'em', feed, place };
    }
    // A page of Docs and a folder of chats (a link, «?go=doc/…», «?go=folder/…»): the section at it.
    if (kind === 'doc_page' && lex.page) return { section: 'docs', page: String(lex.page) };
    // A folder on the board is a tile of its own (a tile «folder» of the people's section, `tab:<section>` — wc-messenger.js).
    if (kind === 'folder_list' && lex.folder) {
      const chip = (flow.chips || []).find((c) => c && c.id === `folder:${lex.folder}`);
      return { folder: `tab:folder:${lex.folder}`, title: (chip && chip.title) || String(lex.folder) };
    }
    if (kind === 'agent_screen' && lex.agent) {
      const agent = String(lex.agent);
      const a = ensureSection('agents').agent(agent);
      return { agent, name: (a && a.name) || agent, screen: a && a.screen && global.LexAgentScreen ? 'screen' : 'folder' };
    }
    if (lex.agent && WcHistory.isFolderKey(key)) {
      const a = ensureSection('agents').agent(String(lex.agent));
      return { ref: { kind: 'folder_message', chatKey: key, agent: String(lex.agent), title: (a && a.name) || 'Agent' } };
    }
    if (WcHistory.isFolderKey(key) && lex.folder) return { ref: { chatKey: key, folder: String(lex.folder), source: 'folder', title: 'Chat' }, want: wantOf(lex) };
    return key ? { ref: { kind: 'lex', chatKey: key, title: 'Chat' } } : null;
  }
  // An order chat whose line said nothing of its reply: once the chat stands, the feed is asked; its reply waits there — New
  // orders at it (the one case where the screen changes twice, and only when the feed says what the line could not).
  function orderLater(order, wanted) {
    ensureSection('profi').orderWaits(order).then((waits) => {
      if (waits && wanted()) boardFirst({ section: 'profi', at: 'feed', order }, () => null, true);
    }).catch(() => {});
  }
  // The chat of a person not recognized yet (`whois`, push-decide.ts) may have gone out of the folders since: the person
  // was confirmed, and his messages go on in his own chat. The server says where the chat lies now, and the click goes
  // there. No answer within a moment, or nowhere to go — the chat as the notification had it.
  async function whoisPlace(lex, key, wanted) {
    if (lex.whois !== true || !WcHistory.isFolderKey(key)) return null;
    const live = await Promise.race([newsRpc('folder_chat_live', { p_chat_key: key }).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 2500))]);
    return wanted() ? placeOfMoved(live) : null;
  }
  // Where a chat of a person not recognized yet is now (lex_chat_home of the server): the chat of the person or of the order.
  function placeOfMoved(at) {
    if (!at || !at.chatKey) return null;
    if (at.order) return { kind: 'profi_message', chatKey: at.chatKey, order: String(at.order) };
    return at.folder ? { kind: 'folder_message', chatKey: at.chatKey, folder: at.folder } : null;
  }
  // The chat on the screen was one of a person not recognized, and he is recognized (chat_moves.sql): the screen goes to his
  // chat with the field. An answer being written or a conversation by voice ends here first (the server moves that turn at its end and
  // signals again). false — nothing moved, or not now.
  function followMoved(chat) {
    const to = placeOfMoved(chat.data && chat.data.movedTo);
    if (!to || chat.followed || profiChat !== chat) return false;
    if (WcThread.isStreaming() || (global.WcVoice && (WcVoice.active || WcVoice.connecting))) return false;
    chat.followed = true;
    const from = chat.data.chatKey;
    const D = global.LexDrafts;
    saveField();
    // The words of the old field go to the server under the old key, and it puts them into the new chat (lex_draft_put): one
    // place joins two drafts. What this device alone has (a picture, a file) goes with the field.
    (async () => {
      if (D) {
        const mine = D.get(from);
        await Promise.resolve(D.flush()).catch(() => {});
        await Promise.resolve(D.pull()).catch(() => {});
        const there = D.get(to.chatKey);
        if (mine && mine.attach && !(there && there.attach)) {
          D.put(to.chatKey, { text: (there && there.text) || '', reply: (there && there.reply) || null, attach: mine.attach });
          WcAttach.rehome(from, to.chatKey);
        }
      }
      await openFromNotificationTo(to);
    })().catch((e) => console.warn('[wc] the chat moved:', e && e.message));
    return true;
  }
  // → true: the board took it, or another press came meanwhile.
  async function openOnBoard(lex) {
    const mine = ++notificationOpens;
    const wanted = () => mine === notificationOpens;
    const notified = !(shellAsk && shellAsk.link);
    // A click that launched the page comes before the sections are known (and before the window knows it has a board).
    await Promise.race([sectionsKnownPromise, new Promise((resolve) => setTimeout(resolve, 6000))]);
    if (!wanted()) return true;
    if (!boardMay()) return false;
    const thing = await thingOf(lex, wanted);
    if (!wanted()) return true;
    if (!thing) return false;
    const ok = await showThing(thing, wanted, notified);
    if (ok && thing.orderLater && wanted()) orderLater(thing.orderLater, wanted);
    return ok;
  }
  let opening = null;   // the opening of a chat on its way (a message found waits for its readings, embedFound)
  // o: { shell } — a click on a notification the shell asks where to open (it waits for «raise» or «openIn»); { here } —
  // another window sent it here.
  // o.link — the link of Lex this is (openLexLink): another window gets the link itself. → true: it went to another window.
  async function openFromNotification(lex, o) {
    if (!lex) return false;
    if (lex.kind === LINK_KIND) { await openLexLink(String(lex.place || ''), lex.msg || null, o); return false; }
    // A word of an agent in the chat where it happened (agent_in_chat, push-decide.ts). A banner of before (it carries `go`,
    // the task chat of the agent about the thing): that thread by its link of Lex, as before.
    if (lex.kind === 'agent_in_chat' && typeof lex.go === 'string' && /^chat\/a:[a-z0-9_-]{1,40}-[0-9]{1,18}$/.test(lex.go)) {
      await openLexLink(lex.go, null, o);
      return false;
    }
    // Since notification_levels.sql (contract §4, 10.12.2026): the chat of the person (or of the order) where the agent said
    // it, standing on that word (`ref`, the uid of its turn) — as a link of Lex with its message opens (openLexLink,
    // revealMessage: the chat's own way to a message, no scroll of its own). A press on the word itself opens the task chat.
    if (lex.kind === 'agent_in_chat' && typeof lex.chatKey === 'string' && lex.chatKey) {
      const order = lex.order != null && lex.order !== '' ? String(lex.order) : '';
      // (its `ref` goes with it: the chat opens with that word in its first frame — wantOf)
      const to = order ? { kind: 'profi_message', chatKey: lex.chatKey, order }
        : { kind: 'folder_message', chatKey: lex.chatKey, ...(lex.folder ? { folder: String(lex.folder) } : {}) };
      if (wantOf(lex)) to.ref = lex.ref;
      if (await openFromNotification(to, o)) return true;
      const ref = typeof lex.ref === 'string' && lex.ref ? lex.ref : '';
      if (!ref) return false;
      const key = order && String(state.conversationId || '').startsWith('__lex_profi__') ? String(state.conversationId) : lex.chatKey;
      await revealMessage(key, ref);
      return false;
    }
    shellAsk = { lex, said: !(o && o.shell), here: !!(o && o.here), link: (o && o.link) || null };
    const ask = shellAsk;
    // A click (the Mac app): its speed is watched from the click to the thing on the screen, and what the thing needs is
    // read from now on, while the window comes up (ahead).
    if (o && (o.shell || o.click)) notifyWatch(lex, o);
    // A Mac app of before (it asks __lexShellRoute and waits for the word): the window is said at once, by the same rule as
    // __lexShellWhere, not when the board has laid the thing.
    if (o && o.shell && !o.here) {
      let to = null;
      try { to = whereNow(lex); } catch (_) { to = null; }
      if (to) { sendTo(to.win); return true; }
      shellHere();
    }
    if (boardWindow && panelMq.matches && boardMay()) { try { ahead(thingNow(lex)); } catch (_) { /* thingOf decides */ } }
    try {
      if (boardWindow && panelMq.matches
        && await openOnBoard(lex).catch((e) => { console.warn('[wc] on the board:', e && e.message); return false; })) return !!ask.away;
      // A window of one space below 1100 (no board): the main window does, never a section over the blocks of this space.
      if (shellAsk === ask && !boardMay() && toMain()) return true;
      // The window with the board on the screen never shows it on its whole place (Gennady 09.12.2026): its block or the
      // window of Lex took it, or there is nothing to show.
      if (boardMay()) { if (shellAsk === ask && !ask.away) cannotShow(lex); return !!ask.away; }
    } finally {
      if (shellAsk === ask) shellHere();
    }
    const was = hereTarget();
    const wasKey = state.conversationId;
    const wasSection = sectionOn;
    const going = openFromNotificationTo(lex);
    opening = going;
    await going;
    // Opened something else than what stood: the arrow leads back there.
    if (was && (state.conversationId !== wasKey || sectionOn !== wasSection)) sectionBack.cameFrom(was);
    return false;
  }
  async function openFromNotificationTo(lex) {
    const mine = ++notificationOpens;
    const wanted = () => mine === notificationOpens;
    const kind = String(lex.kind || '');
    const key = typeof lex.chatKey === 'string' ? lex.chatKey : '';
    // No press made this: the chat stands in Flow on «All» (not in a section of the rail, no folder beside it).
    pressFrom = null;
    railRoom = null;
    splitWanted = false;
    homeToAll();
    const order = lex.order ? String(lex.order) : '';
    // A click that launched the page comes before the sections are known: the chat opens in its section, when they are (not
    // longer than a few seconds).
    await Promise.race([sectionsKnownPromise, new Promise((resolve) => setTimeout(resolve, 6000))]);
    if (!wanted()) return;
    // The calendar (calendar_placed, calendar_reminder, calendar_note, calendar_sent, calendar_failed): the section
    // «Calendar» on the day of the record, its sheet open (wc-calendar.js reveal), as a tap on the iPhone — never a chat of
    // its key.
    if (key === '__lex_calendar__' || kind.startsWith('calendar')) {
      await showSection('calendar', { enter: (live) => live.reveal(lex), wanted });
      return;
    }
    if (flow.hasPeople) flow.toAll();   // the sections are known now: «All» again, if a tab was pressed while they came
    const back = flow.hasPeople ? mainTarget() : undefined;
    // About an order (new, reply sent, not sent): New orders at it, as on the iPhone; without the number — at its top.
    if (kind === 'profi_order') {
      await showProfi('feed', order || null, wanted);
      return;
    }
    if (kind === 'screen' && SECTIONS[lex.section]) {
      if (lex.section === 'profi') await showProfi(String(lex.at || 'feed'), null, wanted);
      else await showSection(String(lex.section), { wanted });
      return;
    }
    // A message of an order chat, a draft after a call (В7.42: the chat opens with the discussion shown, on the draft): the
    // chat as a row of «All» opens it, or New orders at that order while its reply waits there. The section Profi.ru is
    // not shown for it: only what that opens is.
    // A press on the board (lex.press, wc-board-live.js pressOf) is no notification: the chat opens from its copy at once,
    // and New orders only when its line says the reply waits there (lex.feed) — not by asking the feed first (02.12.2026:
    // every press of an order chat on the board waited for profi_feed before it showed anything).
    if (key.startsWith('__lex_profi__') && order) {
      // A notification: its line says whether the reply waits in New orders (listedFeed, as a press takes it); a line that
      // says nothing — the feed is asked first, as before.
      const said = lex.press ? lex.feed : listedFeed(order);
      const how = lex.press || said === false ? { from: 'people', press: true, feed: said } : { from: 'people', fresh: true };
      if (wantOf(lex)) how.want = wantOf(lex);
      await ensureSection('profi').openOrder(order, kind === 'profi_call_draft' ? Object.assign(how, { showLex: true }) : how,
        (text) => toast(text, { error: true }));
      return;
    }
    // An alert of the Profi agent: its service chat, over the main page.
    if (kind === 'profi_alert' || key === BOT_KEY) {
      await openBotChat(wanted);
      return;
    }
    if (WcHistory.isEmFeedKey(key)) {
      // A question — the feed of questions on it (the chat of one question of a notification from
      // before the one feed is that question there too).
      const item = (key.match(/^__lex_em_question_(-?\d+)__$/) || [])[1];
      const ref = typeof lex.ref === 'string' && lex.ref ? lex.ref : null;
      const feed = item ? 'question' : key.replace(/^__lex_em_|__$/g, '');
      // Over the main page the feed opens by itself and the arrow leads to that page. Without it: Extended Mind first and
      // the arrow to it; Questions have a button of their own, their feed opens straight.
      if (!back && feed !== 'question') await showSection('em', { wanted });
      if (!wanted()) return;
      if (item) await openEmFeed('question', wanted, ref || `em:${item}`, back);
      else await openEmFeed(feed, wanted, ref, back);
      return;
    }
    // A page of Docs (a link «?go=doc/<page>»): the section Docs at that page.
    if (kind === 'doc_page' && lex.page) {
      const page = String(lex.page);
      await showSection('docs', { enter: (live) => { if (live && live._open) live._open(page); }, wanted });
      return;
    }
    // A folder of chats (a link «?go=folder/<id>»): its list.
    if (kind === 'folder_list' && lex.folder && SECTIONS[`folder:${lex.folder}`]) {
      await showSection(`folder:${lex.folder}`, { wanted });
      return;
    }
    // An agent's own main screen (right Cmd+H of Scribe on the Mac: {kind: 'agent_screen', agent}): the section «Agents»
    // on that agent's screen (its folder, when it has none).
    if (kind === 'agent_screen' && lex.agent) {
      // back: the section stands on the screen enterScreen put up, not on its list.
      await showSection('agents', { enter: (live) => { live.enterScreen(String(lex.agent)); }, back: true, wanted });
      return;
    }
    // A word of an agent (lex.agent, a task chat of the section «Agents»): the folder of that agent, the chat over it.
    if (lex.agent && WcHistory.isFolderKey(key)) {
      // With Flow, the chat stands in it, beside the list; without — over the folder of its agent.
      if (flow.hasPeople) await openAgentBeside(String(lex.agent), key);
      else await openAgentFrom(String(lex.agent), key, wanted);
      return;
    }
    const now = await whoisPlace(lex, key, wanted);
    if (!wanted()) return;
    if (now) { await openFromNotificationTo(wantOf(lex) ? Object.assign(now, { ref: lex.ref }) : now); return; }
    // A message of a folder (folder_message): its chat, as a press on its line on the main page opens it.
    const folderId = lex.folder ? `folder:${lex.folder}` : '';
    if (WcHistory.isFolderKey(key) && SECTIONS[folderId]) {
      ensureSection(folderId);
      await openFolderChat(folderId, key, wanted, null, null, undefined, wantOf(lex));
      return;
    }
    // Any other chat: a conversation with the model, with the arrow to the main page when there is one.
    if (key) await openConversation(key, { wanted, back });
  }
  global.__lexShellPush = shellPush;
  global.__lexShellWidget = shellWidget;
  global.__lexShellAction = shellAction;
  global.__lexShellOpen = (lex, o) => { openFromNotification(lex, o).catch((e) => console.warn('[wc] notification:', e && e.message)); };
  // The Mac app (main.js) asks the main window first where a click on a notification opens: this window says «raise», or
  // «openIn» another window (elsewhere). → true: it will say.
  global.__lexShellRoute = (lex) => { global.__lexShellOpen(lex, { shell: true }); return true; };
  // The Mac app of 09.12.2026 on asks first, at the click, where it opens — at once, from the words of the notification and
  // what the windows hold (no server, no wait for the board): { win } — that window; { here: true } — this one. It raises
  // that window right then and tells it the click (__lexShellOpen with { here, click }); the board makes its one change
  // after it (Gennady 08.12.2026: «долго, и целые слои открываются и закрываются»; Signal and Telegram raise the window
  // at the click and route in it). → { here } or { win }.
  global.__lexShellWhere = (lex) => {
    try {
      const to = whereNow(lex);
      return to ? { win: to.win } : { here: true };
    } catch (e) { console.warn('[wc] where:', e && e.message); return { here: true }; }
  };
  // A thing another window sent here (elsewhere): the same rule, never sent on.
  global.__lexShellThing = (thing) => { if (thing && typeof thing === 'object') boardFirst(thing, () => null, true); };
  // Signed in: ask the Mac app for its address and for a click that came before the page.
  function askShellForPush() { tellShell('push'); }
  async function forgetShellPush() {
    // Signed out: nothing of the account stays on the icon in the Dock.
    if (shellShowsBadge()) { tellShell({ word: 'signedOut' }); shellBadgeSaid = null; }
    await forgetShellWidget();
    if (!shellPushToken) return;
    try { await newsRpc('lex_push_unregister', { p_token: shellPushToken }); } catch (_) { /* the server forgets dead ones itself */ }
    shellPushToken = null;
    shellPushSaid = null;
  }

  // ── News ─────────────────────────────────────────────────────────────────
  function buildNews() {
    return sectionMake.build('news', {
      page: true,
      back: sectionBack,
      showCard: showNewsCard,
      openChat: async ({ chatKey, title, shown, wanted }) => {
        await openConversation(chatKey, { keepPlace: shown, wanted, back: sectionTarget('news') });
        if (wanted() && state.conversationId === chatKey) WcHeader.setTitle(title);
      },
      // The head of the feed stands in this bar, by the three stripes.
      head: paintNewsHead,
    });
  }
  // The head of the feed of News in the bar (15.12.2026, the board A2; В7.152): the big words of the kinds of source
  // «AI · 3DNews · Point.md» by the three stripes where the title of a section stands, at its size 18/650
  // (LexSection.bigWords) — no «News» over them; Refresh (the page has no pull of the feed) and the gear on the right as
  // buttons with an icon of 44. null — the bar as it was.
  let newsHeadNow = null;   // the head of the feed now: its Refresh and its gear are also items of ⋯ of the thin bar
  let newsHeadNodes = null; // its nodes in the bar: { words, refresh, title }
  function paintNewsHead(spec) {
    const main = document.querySelector('.wc-main');
    const slot = document.getElementById('wc-section-head');
    if (!main || !slot) return;
    // The slot is shared with the head of the calendar: a «no head» of News leaves a slot it does not hold as it is.
    if (!spec && !main.classList.contains('is-news-feed')) return;
    main.classList.toggle('is-news-feed', !!spec);
    newsHeadNow = spec || null;
    if (!spec) { slot.replaceChildren(); slot.hidden = true; return; }
    // The nodes stay while the head is News's: a press on a word, a round of Refresh change them in place (nothing is drawn
    // anew in the bar, the scene news-kind-narrow of the motion check).
    const has = newsHeadNodes && newsHeadNodes.words.parentNode === slot;
    if (!has) {
      const words = global.LexSection.bigWords({ label: 'Kind of source', items: [], selected: null, onSelect: (id) => { if (newsHeadNow) newsHeadNow.onKind(id); } });
      const refresh = WcUI.iconBtn('refresh', 'Refresh', () => { if (newsHeadNow) newsHeadNow.refresh(); }, 'is-44');
      const title = WcUI.el('.wc-section-head-title', {}, ['']);
      newsHeadNodes = { words, refresh, title };
      slot.replaceChildren(words, title, refresh, WcUI.iconBtn('gear', 'News settings', () => { if (newsHeadNow) newsHeadNow.settings(); }, 'is-44'));
    }
    const n = newsHeadNodes;
    const withWords = !!(spec.kinds && spec.kinds.length);
    n.words.update(spec.kinds || [], spec.kind);
    n.words.hidden = !withWords;
    n.title.textContent = spec.title || '';
    n.title.hidden = withWords;
    n.refresh.disabled = !!spec.busy;
    slot.hidden = false;
  }
  // ── Calendar ─────────────────────────────────────────────────────────────
  function buildCalendar() { return sectionMake.build('calendar', { page: true, back: sectionBack, head: paintCalendarHead }); }
  // The head of the calendar in the bar of the window, by the three stripes (В7.18, the way of News): «Calendar» 18/650 and
  // the section's own nodes — «+» on a narrow window; the words of the period, the views, the arrows, Today and New on the
  // Mac's (CalV27). null — the bar as it was. The section's own bar steps aside meanwhile (wc-calendar.css).
  let calendarHead = false;
  function paintCalendarHead(spec) {
    const main = document.querySelector('.wc-main');
    const slot = document.getElementById('wc-section-head');
    if (!main || !slot) return;
    if (!spec) {
      if (!calendarHead) return;
      calendarHead = false;
      main.classList.remove('is-cal-head');
      slot.classList.remove('is-cal');
      slot.replaceChildren();
      slot.hidden = true;
      return;
    }
    calendarHead = true;
    main.classList.add('is-cal-head');
    slot.classList.add('is-cal');
    // No title: the pill of the month and «+» of the calendar stand in its place (В7.159, 15.12.2026).
    slot.replaceChildren(...(spec.title ? [WcUI.el('.wc-section-head-title', {}, [spec.title])] : []), ...(spec.nodes || []));
    slot.hidden = false;
  }
  // The head of an article in the bar (В7.32, the board A, 15.12.2026): the source — the face 32 with the site's icon (a
  // letter of a newsletter: the envelope) and its name (LexMessage.newsSourcePill) — in place of the title of a chat; on
  // the right the switch EN/RU of a translated card only: «EN» while the Russian words stand, «RU» in the original, pale
  // while the translation is on its way. No «Open in the browser», no three dots: the link to the original is the last
  // line of the text, «Process again» of a letter is in the hold menu of its row in the feed. null — the bar as it was.
  let newsBar = null;
  const newsBarAway = () => !!embed || boardOn();
  function paintNewsBar(x) {
    const main = document.querySelector('.wc-main');
    const box = document.getElementById('wc-chat-title');
    const tools = document.getElementById('wc-news-tools');
    if (!main || !box || !tools) return;
    if (!x) {
      if (!newsBar) return;
      newsBar = null;
      main.classList.remove('is-news-chat');
      box.replaceChildren();
      box.hidden = true;
      tools.replaceChildren();
      return;
    }
    const h = x.head;
    newsBar = { letterId: h.letterId, x };
    main.classList.add('is-news-chat');
    const M = global.LexMessage;
    box.replaceChildren(M.newsSourcePill({
      kind: h.kind || 'email', name: h.sourceLabel || h.newsletter || 'News',
      icon: M.newsFavicon(h.kind || 'email', [h.sourceUrl, h.webUrl]),
    }));
    box.hidden = false;
    const btns = [];
    const lang = x.lang;
    if (lang) {
      const b = WcUI.el('button.wc-icon-btn.is-44.wc-news-lang', {
        type: 'button', title: lang.on ? 'Show in Russian' : 'Show the original',
        'aria-label': lang.on ? 'Show in Russian' : 'Show the original', 'aria-pressed': String(!!lang.on),
      }, [lang.on ? 'RU' : 'EN']);
      b.classList.toggle('is-pale', !!lang.pale);
      b.disabled = !lang.can;
      b.addEventListener('click', () => lang.toggle());
      btns.push(b);
    }
    tools.replaceChildren(...btns);
  }
  // What stands over the first message of a news chat. Reading the chat again leaves
  // the arrow back to the feed as it was.
  function newsHead(text, head) {
    const chatKey = state.conversationId;
    return global.LexNews.createChatHead({
      chatKey, head, text: text || '', rpc: newsRpc, post: newsPost, read, signals: echoFree,
      // The words of the article changed (EN/RU, a translation that came): word picking counts them again.
      onText: (node, words) => { if (global.WcWordPick && words) WcWordPick.ready(node, words, 'news'); },
      // The source of the news and its two buttons stand in this bar, while this chat is on the screen.
      onHead: (x) => { if (state.conversationId === chatKey) paintNewsBar(newsBarAway() ? null : x); },
      // A block of the board (a chat in its frame) has no window bar of its own: the source and EN/RU stand over the
      // article (lex-news.js paintBar).
      inlineBar: () => newsBarAway(),
      onPaint: () => WcThread.keepAtBottom(),
      reload: async (title) => {
        if (state.conversationId !== chatKey || !sectionEls().host.hidden || WcThread.isStreaming()) return;
        await openConversation(chatKey, { back: sectionBack.target });
        WcHeader.setTitle(title);
      },
    });
  }
  // The text of a card is here already: it goes on screen in the moment of the press,
  // and the chat behind it comes after. Without a chat there is nowhere to send to, so
  // the field waits for it.
  function showNewsCard({ text, head, title }) {
    if (WcThread.isStreaming()) return false;
    leaveSection();
    resetMoney();
    WcThread.renderTurns([{ role: 'assistant', origin: 'news', text }], { newsHead: (words) => newsHead(words, head) });
    sectionEls().main.classList.add('is-news-opening');
    sectionBack.cameFrom(sectionTarget('news'));
    WcHeader.setTitle(title);
    return true;
  }

  // ── Extended Mind ────────────────────────────────────────────────────────
  // The feeds of the owner's database: what it did with every new incoming message, what
  // it did for every request, its questions to the owner. A feed is an ordinary
  // conversation the database writes its entries into (supabase/migrations/em_feeds.sql):
  // it opens here like any chat, and while it is open the page follows the server — a new
  // entry comes at the bottom, an extended one changes in place, at the database's signal
  // «em» (account_signals.sql), not on a timer.
  let emOpen = null;      // { key, rev }
  let emFollower = null;
  // ── The tabs of «Разбор» (2026-11-14, ios/Lex/STANDARD.md В7.27) ──
  // «Люди · N», «Работа · N», «Всё» over the feed: the work is Claude Code and Notion, the people
  // everything else (the server names the tab of every record, lex_em_intake_look). N — the
  // records of today, the device's day, as the server counts them (lex_em_intake_today); the
  // numbers this device saw last come first. The tab chosen stays on this device.
  const INTAKE_KEY = '__lex_em_intake__';
  const LANE_KEPT = 'lex.emIntakeLane';
  const COUNTS_KEPT = 'lex.emIntakeCounts';
  let intakeTabs = null;
  const localDay = () => {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  };
  function intakeLane() {
    try {
      const v = localStorage.getItem(LANE_KEPT);
      if (v === 'people' || v === 'work' || v === 'all') return v;
    } catch (_) { /* no storage: the first tab */ }
    return 'people';
  }
  function keptCounts() {
    try {
      const c = JSON.parse(localStorage.getItem(COUNTS_KEPT) || 'null');
      if (c && c.day === localDay()) return c;
    } catch (_) { /* nothing kept */ }
    return null;
  }
  function intakeItems(c) {
    return [
      { id: 'people', label: c ? `Люди · ${c.people}` : 'Люди' },
      { id: 'work', label: c ? `Работа · ${c.work}` : 'Работа' },
      { id: 'all', label: 'Всё' },
    ];
  }
  // The tabs are there while «Разбор» is the chat on the screen, and nowhere else.
  function syncIntakeTabs(on) {
    const host = document.getElementById('wc-em-tabs');
    const bar = document.querySelector('.wc-topbar');
    WcThread.setEmLane(on ? intakeLane() : null);
    WcThread.setEmQuestion(on ? (asked) => { openIntakeQuestion(asked).catch((e) => console.warn('[wc] question:', e && e.message)); } : null);
    if (!host || !bar) return;
    if (!on) {
      host.hidden = true;
      bar.classList.remove('has-tabs');
      return;
    }
    if (!intakeTabs) {
      intakeTabs = WcUI.tabs({
        label: 'Whose records',
        items: intakeItems(keptCounts()),
        selected: intakeLane(),
        onSelect: (id) => {
          try { localStorage.setItem(LANE_KEPT, id); } catch (_) { /* this time only */ }
          WcThread.setEmLane(id);
        },
      });
      host.replaceChildren(intakeTabs);
    } else intakeTabs.update(intakeItems(keptCounts()), intakeLane());
    host.hidden = false;
    bar.classList.add('has-tabs');
    countIntake().catch((e) => console.warn('[wc] tabs:', e && e.message));
  }
  async function countIntake() {
    const day = localDay();
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    const c = await newsRpc('lex_em_intake_today', { p_since: since.toISOString() });
    if (!c || !intakeTabs || state.conversationId !== INTAKE_KEY) return;
    const counts = { day, people: Number(c.people) || 0, work: Number(c.work) || 0 };
    try { localStorage.setItem(COUNTS_KEPT, JSON.stringify(counts)); } catch (_) { /* this time only */ }
    intakeTabs.update(intakeItems(counts));
  }
  // «База задала тебе вопрос»: the feed «Questions» on the question the record asked, found by its
  // words (lex_em_intake_question) — as a notification of that question opens it. Not in Lex yet
  // (it comes a second or two after the record): the feed of questions at its end.
  let questionPress = 0;
  async function openIntakeQuestion(asked) {
    const mine = ++questionPress;
    const wanted = () => mine === questionPress;
    const text = Array.isArray(asked) ? asked.find((x) => typeof x === 'string' && x.trim()) : null;
    let found = null;
    try {
      found = text ? await newsRpc('lex_em_intake_question', { p_text: text }) : null;
    } catch (e) {
      console.warn('[wc] question:', e && e.message);
    }
    if (!wanted()) return;
    const focus = found && found.item != null ? (found.turnUid || `em:${found.item}`) : null;
    await openEmFeed('question', wanted, focus);
  }
  // The button Questions: the feed of questions, the copy first as every feed.
  let questionsPress = 0;
  function openQuestions() {
    const mine = ++questionsPress;
    const wanted = () => mine === questionsPress;
    openEmFeed('question', wanted).catch((e) => toast('The feed did not open. ' + ((e && e.message) || ''), { error: true }));
  }
  // A look skipped while the page was hidden or an answer was written: it goes when that ends.
  let emLookDue = false;
  function buildEm() {
    return sectionMake.build('em', {
      page: true, back: sectionBack, openChat: ({ feed, wanted }) => openEmFeed(feed, wanted),
    });
  }
  // The feeds and the questions the window holds (the frame's keep, lex-section.js): read ahead
  // while their lines are on the screen, one answer each (lex_em_feed_item, lex_em_question_item;
  // nothing written by them). A feed held already is brought up to date with only what changed
  // in it since (lex_em_feed_changes): a feed is up to a megabyte, and reading it whole on every
  // new entry would be that again and again. A press shows what is held at once.
  const emKeyOf = (kind) => `__lex_em_${kind}__`;
  const emIdOfKey = new Map();
  const emRemember = (id, item) => {
    if (item && item.chatKey) emIdOfKey.set(item.chatKey, id);
    return item;
  };
  const emTime = (r) => {
    const t = Date.parse((r && r.authored_at) || '');
    return Number.isFinite(t) ? t : 0;
  };
  // A held feed with what changed since it was read: an extended entry in place of the old,
  // a new one at its time, a line the server took back gone.
  function emMerged(held, ch, since) {
    const conv = held.chat.conversation || {};
    const rows = (ch && Array.isArray(ch.turns)) ? ch.turns : [];
    const rev = Math.max((ch && ch.rev) || 0, conv.rev || 0);
    const byUid = new Map((conv.turns || []).map((r) => [r.turn_uid, r]));
    for (const r of rows) {
      if (!r || !r.turn_uid) continue;
      if (r.deleted) byUid.delete(r.turn_uid);
      else byUid.set(r.turn_uid, r);
    }
    const turns = [...byUid.values()].sort((a, b) => (emTime(a) - emTime(b)) || String(a.turn_uid).localeCompare(String(b.turn_uid)));
    return Object.assign({}, held, {
      rev,
      // The feed of questions: how many wait for an answer now.
      ...(ch && ch.waiting != null ? { waiting: ch.waiting } : {}),
      chat: Object.assign({}, held.chat, { since: since == null ? null : since, conversation: Object.assign({}, conv, { turns, rev }) }),
    });
  }
  async function loadEmItem(id, held) {
    const at = id.indexOf(':');
    const what = id.slice(0, at);
    const arg = id.slice(at + 1);
    if (held && held.chat && held.chat.conversation) {
      const key = held.chatKey;
      const [ch, since] = await Promise.all([
        newsRpc('lex_em_feed_changes', { p_chat_key: key, p_after: held.chat.conversation.rev || 0 }),
        newsRpc('lex_chat_seen', { p_chat_key: key, p_take: false }),
      ]);
      // The feed brought up to date is the newest state of its answer: the device keeps it so.
      const merged = emMerged(held, ch, since);
      keep('lex_em_feed_item', { p_kind: arg }, merged);
      return emRemember(id, merged);
    }
    return emRemember(id, await newsRpc('lex_em_feed_item', { p_kind: arg, p_limit: WcHistory.emLimit(emKeyOf(arg)) }));
  }
  const emHeld = global.LexSection.keep({ load: loadEmItem });

  // A press on a feed or a question. What the window holds is on screen at once; otherwise one
  // answer brings everything, and the press takes the visit's moment with it.
  // Nothing held — after a restart: the copy this device kept is held and shown the same way
  // (lex-reads.js), and the press brings it up to date as it does what was held.
  async function heldOrKept(id, name, args) {
    const held = emHeld.get(id);
    if (held && held.chat) return held;
    const copy = await kept(name, args);
    if (!copy || !copy.chat || !copy.chatKey || emHeld.get(id)) return emHeld.get(id);
    emHeld.put(id, emRemember(id, copy));
    return copy;
  }
  // back — the way back from the feed when it is not the section's own (a notification over the main page leads back to it).
  async function openEmFeed(kind, wanted, focusUid, back) {
    const id = `feed:${kind}`;
    const held = await heldOrKept(id, 'lex_em_feed_item', { p_kind: kind });
    if (!wanted()) return;
    if (held && held.chat) { await openEmChat(held, wanted, true, focusUid, back); return; }
    // No copy of the feed of questions: «Ждёт тебя» stands at once over its reading — the one ladder of loading (500 ms of
    // nothing, the skeletons of the cards, the word of the head at 3 s, the empty state with Retry at 10 s or an error).
    const ladder = kind === 'question' ? waitingLoading(wanted, () => openEmFeed(kind, wanted, focusUid, back)) : null;
    let info = null;
    try {
      info = await newsRpc('lex_em_feed_item', { p_kind: kind, p_take: seenHere(), p_limit: WcHistory.emLimit(emKeyOf(kind)) });
    } catch (e) {
      if (!ladder) throw e;
      if (wanted() && waitingLoad) ladder.fail(e);
      return;
    }
    if (ladder && wanted() && waitingLoad && !(info && info.chatKey)) { ladder.fail(new Error('no feed')); return; }
    if (!wanted() || !info || !info.chatKey) return;
    emHeld.put(id, emRemember(id, info));
    await openEmChat(info, wanted, false, focusUid, back);
  }
  async function openEmChat(info, wanted, fromHeld, focusUid, back) {
    if (global.LexMotionWatch) global.LexMotionWatch.act('open-chat');
    const key = info.chatKey;
    // The feed that was open is left here, before the hooks of this one are set: leaving the section
    // on the way (leaveSection) would otherwise take them off after they are set.
    leaveEmFeed();
    // The feed of questions: the screen «Ждёт тебя» stands in its place (lex-waiting.js) — the thread hands it the
    // questions as they come and draws none of them, the field is hidden (waitingSync).
    const questions = key === EM_QUESTIONS_KEY;
    const screen = questions ? waitingScreen() : null;
    if (screen && !waitingLoad) screen.reset();
    waitingAsked = !!screen;
    WcThread.setQuestionsFeed(questions ? {
      onAnswer: (uid, choice) => newsPost('em-answer', { chatKey: key, choice, turnUid: uid }),
      onReply: (r) => setReply(r),
      screen,
    } : null);
    // The feed of requests: its records stand as tasks, one message a task (LexMessage.task, В7.30).
    const requests = key === EM_REQUESTS_KEY;
    WcThread.setRequestsFeed(requests);
    // The title stands before the chat is drawn: drawn after, it would push the end of the chat
    // under the message box.
    paintChatTitle(questions ? WAITING_TITLE
      : requests ? { title: 'Обращения к базе', sub: daySub(emRequestsDay) } : null);
    sectionEls().main.classList.add('is-em-feed');
    await WcBus.call('WC_EM_FEED', { key, sessionId: info.sessionId });
    await openConversation(key, { back: back || (questions ? null : sectionTarget('em')), wanted, loaded: info.chat || null, focusUid });
    // the screen over the reading stood until the feed itself stood under it (not a frame of the main page between)
    if (screen) waitingLoad = false;
    if (state.conversationId !== key) {
      if (!emOpen) { paintChatTitle(null); sectionEls().main.classList.remove('is-em-feed'); }
      if (screen && !emOpen) { waitingAsked = false; waitingSync(); }
      return;
    }
    if (screen && focusUid) screen.focus(String(focusUid));
    // Leaving the feed before forgot its session on the way: say it again.
    await WcBus.call('WC_EM_FEED', { key, sessionId: info.sessionId });
    const conv = info.chat && info.chat.conversation;
    emOpen = { key, rev: (conv && conv.rev) || info.rev || 0 };
    sectionEls().main.classList.add('is-em-feed');
    WcHeader.setTitle(info.title || 'Extended Mind');
    if (emFollower) emFollower.stop();
    emFollower = signals.follow(['em'], async (signal) => {
      const p = signal && signal.payload;
      // A signal of another feed is not this one's; a look to catch up reads it anyway.
      if (p && emOpen && p.chat !== emOpen.key && p.from !== emOpen.key) return;
      await lookEmFeed(p && p.chat === (emOpen && emOpen.key) ? p.rev : null);
    });
    if (requests) countRequests().catch((e) => console.warn('[wc] requests:', e && e.message));
    // Shown from what was held: the press takes the visit's moment on the server now, and
    // what came after the reading ahead comes at once, not in two seconds.
    if (fromHeld) {
      // (the opening's own write — takeVisitSoon — takes it; a write here too was the second «seen» of one press)
      const v = visit && visit.key === key ? visit : null;
      if (seenHere() && !(v && (v.clean || v.taken || v.taking))) newsRpc('lex_chat_seen', { p_chat_key: key }).catch(() => {});
      lookEmFeed().catch((e) => console.warn('[wc] feed:', e && e.message));
    }
  }
  function leaveEmFeed() {
    if (!emOpen) return;
    emOpen = null;
    waitingAsked = false;
    waitingSync();
    endVisit();
    WcThread.setQuestionsFeed(null);
    WcThread.setRequestsFeed(false);
    // The line of a Reply stays the draft of the feed (takeField puts it away with the field).
    paintChatTitle(null);
    if (emFollower) emFollower.stop();
    emFollower = null;
    emLookDue = false;
    sectionEls().main.classList.remove('is-em-feed');
    WcBus.call('WC_EM_FEED', {}).catch(() => {});
    syncIntakeTabs(false);
  }
  // At the signal of this feed only the new and extended entries come (lex_em_feed_changes)
  // and take their place; the signal carries the number of the change, so no question about
  // it goes first. A look to catch up asks the number. The conversation is not read again: an
  // answer just written reaches the server a moment after the screen, and reading it back
  // would cut it. Not while an answer is written, and not while the page is hidden: the look
  // goes when that ends (emLookDue).
  async function lookEmFeed(told) {
    const f = emOpen;
    if (!f || state.conversationId !== f.key) return;
    if (document.visibilityState !== 'visible' || WcThread.isStreaming()) { emLookDue = true; return; }
    emLookDue = false;
    const rev = told != null ? Number(told) : await newsRpc('lex_em_feed_rev', { p_chat_key: f.key });
    if (emOpen !== f || rev <= f.rev) return;
    const ch = await newsRpc('lex_em_feed_changes', { p_chat_key: f.key, p_after: f.rev });
    if (emOpen !== f || state.conversationId !== f.key) return;
    if (WcThread.isStreaming()) { emLookDue = true; return; }
    WcHistory.touchPages(f.key, ch && Array.isArray(ch.turns) ? ch.turns : []);
    for (const row of (ch && Array.isArray(ch.turns)) ? ch.turns : []) WcThread.upsertEmEntry(WcHistory.turnOf(row));
    f.rev = Math.max(rev, (ch && ch.rev) || 0);
    // A new record of «Разбор» changes the numbers of its tabs.
    if (f.key === INTAKE_KEY) countIntake().catch((e) => console.warn('[wc] tabs:', e && e.message));
    // (the screen «Ждёт тебя» says its numbers in the labels of its groups: the title has none)
    // A new request changes the number under the title of the feed of requests.
    if (f.key === EM_REQUESTS_KEY) countRequests().catch((e) => console.warn('[wc] requests:', e && e.message));
  }
  function lookEmFeedIfDue() {
    if (emLookDue && emOpen) lookEmFeed().catch((e) => console.warn('[wc] feed:', e && e.message));
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') lookEmFeedIfDue(); });
  // ── The feeds of questions and requests: their title and the line of a reply ──
  const EM_QUESTIONS_KEY = '__lex_em_question__';
  const EM_REQUESTS_KEY = '__lex_em_request__';
  // ── «Ждёт тебя» (lex-waiting.js, 18.12.2026): the feed of questions as cards ──
  // The fork is one: the chat __lex_em_question__ opened by any way (the button Questions, a row of «Your move», a
  // notification, ?go=chat/…, its tile on the board — the frame of a tile opens it the same way, the window of Lex in the
  // corner too) opens as it did — its visit, its «seen», its signals «em» — and the screen stands over it in the place of
  // its feed and its field (#wc-waiting, .wc-main.is-waiting). The thread hands it the questions (WcThread
  // setQuestionsFeed { screen }). waitingLoad — the screen stands over the first reading of the feed (no copy); waitingAsked
  // — over the open feed.
  const WAITING_TITLE = { title: 'Ждёт тебя', face: 'questions' };
  let waiting = null;
  let waitingLoad = false;
  let waitingAsked = false;
  function waitingScreen() {
    if (waiting || !global.LexWaiting) return waiting;
    const host = document.getElementById('wc-waiting');
    if (!host) return null;
    waiting = global.LexWaiting.create({
      answer: (it, body) => newsPost('em-answer', Object.assign({ chatKey: EM_QUESTIONS_KEY, turnUid: it.uid }, body)),
      // The chat of the thing (its tile on the board, else the window's own way — openLexLink, as a link of Lex).
      openChat: (chat) => { openLexLink(`chat/${chat}`).catch((e) => toast('The chat did not open. ' + ((e && e.message) || ''), { error: true })); },
      openDone: () => { openDoneByLex().catch((e) => toast('The chat did not open. ' + ((e && e.message) || ''), { error: true })); },
    });
    host.appendChild(waiting.el);
    return waiting;
  }
  // The screen over what is open: the feed of questions (or its reading), never another chat, a section or the main page.
  function waitingSync() {
    const host = document.getElementById('wc-waiting');
    const on = !!waiting && (waitingLoad || (waitingAsked && state.conversationId === EM_QUESTIONS_KEY));
    if (host) host.hidden = !on;
    sectionEls().main.classList.toggle('is-waiting', on);
  }
  // The screen at once, before the first reading of the feed comes: its ladder of loading (lex-skeleton.js).
  function waitingLoading(wanted, retry) {
    const screen = waitingScreen();
    if (!screen) return null;
    screen.reset();
    waitingLoad = true;
    paintChatTitle(WAITING_TITLE);
    paintHome();
    applyHomeNow();
    return screen.loading({ retry: () => { if (waitingLoad) retry(); }, shown: () => wanted() && waitingLoad });
  }
  // «↩ Ответить» under a row of the chat «Сделал Lex» (Gennady 18.12.2026, rule 4; LexWaiting.replyLine): the words go to the
  // server as an answer of that row (em-answer, op reply) — it puts them into the chat of the thing, or says send: the page
  // sends them itself as a word to Lex about this row, in this chat (the way of «Ask Lex»: the row's words go under the
  // question, the line over the field is the row's).
  function doneReplyLine(t) {
    const key = state.conversationId;
    if (!key || !t || !t.uid || !global.LexWaiting) return null;
    const uid = String(t.uid);
    const row = String(t.text || '').replace(/\s+/g, ' ').trim();
    return global.LexWaiting.replyLine({
      key: `${key}|${uid}`,
      placeholder: 'Твой ответ',
      send: (text) => newsPost('em-answer', { chatKey: key, turnUid: uid, op: 'reply', text, opId: global.LexSection.newOpId() }),
      // → true once the word went (a word of the answer came, its end, a queue behind another answer; or 30 s with the
      // request on its way and no refusal); false — it did not (the bubble stands «Not sent» with Retry: its error), or no
      // request began. The head of the turn (STREAM_SERVER_TURN) is no proof: the page says it before the model answers.
      asReply: (text) => new Promise((resolve) => {
        if (state.conversationId !== key) { resolve(false); return; }
        let rid = null;
        let over = false;
        let off = () => {};
        let cap = 0;
        const end = (ok) => { if (over) return; over = true; off(); clearTimeout(cap); resolve(ok); };
        off = WcBus.subscribe((m) => {
          if (!m || !m.requestId) return;
          // the send of this press is the request it puts on the chat (state.requestId), the first one heard after it
          if (!rid && m.requestId === state.requestId) rid = m.requestId;
          if (m.requestId !== rid) return;
          if (/^STREAM_(CHUNK|DONE|QUEUED|TOOK|BUSY)$/.test(String(m.type))) end(true);
          else if (m.type === 'STREAM_ERROR') end(false);
        });
        cap = setTimeout(() => end(!!rid), 30000);
        setReply({ quoteUid: uid, head: 'Reply to Lex', text: row, ask: { n: 1, lines: [`Lex: ${row.slice(0, 600)}`] } }, { quiet: true });
        // a send that never began a request (another chat opened meanwhile, its words back in the draft) went nowhere
        send(text).then(() => { if (!rid && state.requestId) rid = state.requestId; setTimeout(() => { if (!rid) end(false); }, 1500); }, () => end(false));
      }),
      openChat: (chat) => { openLexLink(`chat/${chat}`).catch((e) => toast('The chat did not open. ' + ((e && e.message) || ''), { error: true })); },
    });
  }
  // «Сделал Lex ›»: the account's chat of what Lex did itself (lex_done_by_lex — asked at the press only), opened as a link.
  async function openDoneByLex() {
    const r = await newsRpc('lex_done_by_lex', {});
    const key = r && typeof r.chat_key === 'string' ? r.chat_key : '';
    if (!key) { toast('«Сделал Lex» ещё пуст.', { error: false }); return; }
    await openLexLink(`chat/${key}`);
  }
  // The title of the chat in the bar: «Ждёт тебя» with the face of Questions in one line (WAITING_TITLE); «Обращения к
  // базе» and under it «Extended Mind · N за сутки» — the requests of the last 24 hours (lex_em_requests_day). null — no
  // title (any other chat).
  const daySub = (n) => (Number(n) > 0 ? `Extended Mind · ${Number(n)} за сутки` : 'Extended Mind');
  let emRequestsDay = null;
  async function countRequests() {
    const r = await newsRpc('lex_em_requests_day', {});
    if (!r || r.day == null) return;
    emRequestsDay = Number(r.day) || 0;
    if (emOpen && emOpen.key === EM_REQUESTS_KEY) paintChatTitle({ title: 'Обращения к базе', sub: daySub(emRequestsDay) });
  }
  function paintChatTitle(t) {
    const box = document.getElementById('wc-chat-title');
    if (!box) return;
    box.hidden = !t;
    if (!t) { box.replaceChildren(); return; }
    // «Ждёт тебя»: the face of the section and the name in one line, as the pill of a block (В7.132).
    if (t.face && global.LexSection) {
      box.replaceChildren(global.LexSection.sectionFace(t.face, { size: 28 }), WcUI.el('.wc-chat-title-main', {}, [t.title]));
      box.classList.add('has-face');
      return;
    }
    box.classList.remove('has-face');
    box.replaceChildren(
      WcUI.el('.wc-chat-title-main', {}, [t.title]),
      WcUI.el('.wc-chat-title-sub', {}, [t.sub || 'Extended Mind']),
    );
  }
  // Reply on a question or a pack: the line over the message box; the next message carries their
  // turns (emReply) and the model is told which questions it is about. Reply on a message of an order
  // chat (В7.26, 2026-11-16): the same line, «Reply to Dmitry»; the next word to Lex carries the message
  // (quoteUid), and so does one's own text to the client (profi_send_text). null — no line.
  // The line is the draft of the chat too (lex-drafts.js): it comes back with the chat. opts.quiet — the
  // window fills the field of a chat it opens: the draft is not told, the field gets no focus.
  let reply = null;
  function setReply(r, opts) {
    const quiet = !!(opts && opts.quiet);
    const uids = r && Array.isArray(r.uids) ? r.uids.slice(0, 30) : [];
    const quoteUid = r && typeof r.quoteUid === 'string' && r.quoteUid ? r.quoteUid : null;
    // The piece of that message the answer is to (the words selected before Reply, 01.12.2026), raw: it goes with the text
    // and the word to Lex as it is; `text` — what the line shows — is never sent.
    const quoteText = quoteUid && typeof r.quoteText === 'string' && r.quoteText ? r.quoteText : null;
    const quoteOffset = quoteText && Number.isInteger(r.quoteOffset) && r.quoteOffset >= 0 ? r.quoteOffset : null;
    // Edit of a message that went to a person (19.11.2026): the same line over the field, with the pencil; it is no draft.
    const editUid = r && typeof r.editUid === 'string' && r.editUid ? r.editUid : null;
    // Edit in place of one's own word to Lex (23.11.2026): the same line; the arrow sends a new version of that message.
    const editTurn = !!(editUid && r.editTurn);
    // A question about a line of the journal of an agent (22.11.2026, board AgAskRun): «Log · HH:MM» and the line; the
    // chat the first word opens is told the id of the line (openAgentTask, op open with run).
    const run = r && typeof r.run === 'string' && r.run ? r.run : null;
    // Ask Lex (29.11.2026, a chat of a person): the line is a question to the model about one message (quoteUid) or several
    // chosen ones (no quote: their words ride in the word itself, `lines`); the arrow sends a word to Lex, an empty field
    // too, never to the person. It is no draft (replyOfField) and the held arrow has no ways under it (sendMenu below).
    const ask = !editUid && r && r.ask && typeof r.ask === 'object'
      ? { n: Math.max(1, Number(r.ask.n) || 1), lines: Array.isArray(r.ask.lines) ? r.ask.lines.map(String).slice(0, 30) : [] } : null;
    reply = uids.length || quoteUid || editUid || run || ask
      ? { uids, quoteUid, quoteText, quoteOffset, quoteWhole: quoteText && typeof r.quoteWhole === 'string' ? r.quoteWhole.slice(0, 200) : null, editUid, editTurn, run, ask, text: r.text || '', head: r.head || 'Reply to Extended Mind' } : null;
    const slot = document.getElementById('wc-reply');
    if (slot) {
      paintReply();
      if (reply && !quiet) WcComposer.focus();
    }
    // The arrow may send an empty field under the line of Ask Lex (WcComposer canSend → emptySend).
    if (typeof WcComposer.refresh === 'function') WcComposer.refresh();
    if (!quiet) saveField();
    // A Reply in a chat of a folder goes to the messenger of the message it answers: the hint says it.
    paintAddressee();
  }

  // The line itself. A piece of a message whose messenger quotes the whole message only (Telegram alone quotes a piece): the
  // start of the message, as an ordinary Reply, and a note under it; drawn again when the chat says another messenger.
  let replyNote = null;
  function paintReply() {
    const slot = document.getElementById('wc-reply');
    if (!slot) return;
    replyNote = noteOfReply();
    slot.hidden = !reply;
    slot.replaceChildren(...(reply ? [global.LexMessage.replyBar({
      head: reply.head, text: replyNote && reply.quoteWhole ? reply.quoteWhole : reply.text, note: replyNote, edit: !!reply.editUid, ask: !!reply.ask,
      onClose: () => (reply && reply.editUid ? endEdit() : setReply(null)),
    })] : []));
  }
  function noteOfReply() {
    if (!reply || !reply.quoteText || reply.editUid || reply.ask || !profiChat || typeof profiChat.quotesWhole !== 'function') return null;
    try { return profiChat.quotesWhole(reply.quoteUid); } catch (e) { console.warn('[wc] quotesWhole:', e && e.message); return null; }
  }

  // The piece of the message the line over the field answers: { text, offset } or null — the whole message, or no line.
  const pieceOf = (r) => (r && r.quoteUid && r.quoteText
    ? { text: r.quoteText, offset: Number.isInteger(r.quoteOffset) ? r.quoteOffset : null } : null);

  // Ask Lex (29.11.2026): an edit that stands ends first (its field comes back), then the line of the question goes over the
  // field. r: { quoteUid, n, head, text, lines } from lex-profi.js (askLex, askLexMany).
  function askLexLine(r) {
    if (!r) return;
    if (reply && reply.editUid) endEdit();
    setReply({ quoteUid: r.quoteUid || null, head: r.head, text: r.text || '', ask: { n: r.n, lines: r.lines } });
  }

  // ── Edit of a message that went to a person (Gennady, 2026-11-19) ──────────
  // «Edit» in the menu of one's own message in a chat of a person: its words go into the field, the line over the field
  // says what is edited, and the arrow edits the message at the person (the edge function message-edit → the database →
  // the messenger) — the model is not asked, no new message goes. What stood in the field comes back when the edit ends or
  // is cancelled. The result comes into the chat as every edit does: «edited» with the earlier text.
  let editStash = null;
  function startEdit(e) {
    if (!e || !e.uid) return;
    // What stood in the field, with its Reply line, comes back when the edit ends: the edit is no draft.
    if (!(reply && reply.editUid)) editStash = { text: WcComposer.text(), reply: replyOfField() };
    setReply({ editUid: e.uid, editTurn: !!e.turn, head: e.head || 'Edit message', text: e.text || '' });
    WcComposer.setText(e.text || '');
    WcComposer.focus();
  }
  function endEdit() {
    const was = editStash;
    editStash = null;
    setReply((was && was.reply) || null, { quiet: true });
    WcComposer.setText((was && was.text) || '');
  }
  async function editSentText(uid, text, opId) {
    const out = await WcBus.call('WC_MESSAGE_EDIT', { body: { uid, text, opId: opId || global.LexFolders.newOpId() } });
    return (out && out.edit) || null;
  }
  // A reaction on a message at a person (Gennady, 2026-11-24): the press on an emoji of the bar in the menu of a message is his
  // «yes» to it; the edge function message-react puts it on the message in the messenger of the person ('' takes it off).
  // → { status: 'reacted' | 'removed' | 'waiting' | 'stand' }; a refusal (422, 502) is the error with the words of the server.
  async function reactSent(uid, emoji) {
    const out = await WcBus.call('WC_MESSAGE_REACT', { body: { uid, emoji: emoji || '', opId: global.LexFolders.newOpId() } });
    return (out && out.react) || out;
  }
  // Delete of one's own message that went (Gennady, 15.12.2026): «Delete for everyone» of the question in the menu of the
  // message is his «yes»; the edge function message-delete deletes it for everyone in the messenger by the executor that
  // sends. → { state: 'deleted' | 'waiting' | 'stand' }; a refusal (422, 502) is the error with the words of the server.
  async function deleteSentMessage(uid, chatKey) {
    const out = await WcBus.call('WC_MESSAGE_DELETE', { body: { uid, chatKey, opId: global.LexFolders.newOpId() } });
    return (out && out.delete) || out;
  }
  // ── Edit in place of one's own word to Lex (Gennady, 2026-11-23: «как это обычно принято») ─────────
  // The arrow under the line «Edit message» of a word to Lex: the message and what came after it leave the screen, the
  // new words stand in their place with the answer written anew under them, and the model reads the chat up to that
  // place (the server's chain, wc-backend.js isEdit). The old version stays on the server: ‹ 1 / 2 › under the message
  // goes back to it. Not a word came — the old message and its answer are back, the reason in a line (onEditBack).
  async function sendEdit(text) {
    const e = reply && reply.editUid && reply.editTurn ? reply : null;
    const words = String(text || '').trim();
    if (!e) return;
    const refuse = (why) => {
      if (words && !WcComposer.text().trim()) WcComposer.setText(words);
      toast(why, { error: true });
    };
    if (!words) { refuse('Write the new words, or cancel the edit.'); return; }
    if (global.WcAttach && WcAttach.count() > 0) { refuse('An edit takes words only. Take the file off the field first.'); return; }
    if (WcThread.isStreaming()) { refuse('Wait for the answer, or stop it, then edit.'); return; }
    const convId = state.conversationId;
    if (!convId) { refuse('This chat is not on the server yet.'); return; }
    const cut = WcThread.cutForEdit(e.editUid);
    if (!cut) { refuse('This message is not in the chat any more.'); return; }
    endEdit();
    if (profiChat && profiChat.clean) { profiChat.setClean(false); paintProfiBar(); }
    WcThread.appendUser(words, [], {});
    const requestId = nextRequestId();
    state.requestId = requestId;
    const opId = global.LexTurnId.newOpId();
    ownOps.add(opId);
    opOfRequest.set(requestId, opId);
    editRequests.set(requestId, convId);
    WcThread.beginAssistant(requestId);
    WcThread.markEdit(requestId, cut);
    WcComposer.setStreaming(true, requestId);
    try {
      await WcBus.call('WC_SEND', {
        requestId, opId, pressedAt: Date.now(), conversationId: convId,
        text: words, picks: null, images: [], files: [], mode: null, slotId: null, modelId: '',
        act: 'edit', replacesUid: e.editUid,
      });
    } catch (err) {
      WcBus.broadcast({ type: 'STREAM_ERROR', requestId, error: String((err && err.message) || err) });
    }
  }
  // requestId → the chat of an edit in place: its end reads the chat again (the counter of the versions comes with it).
  const editRequests = new Map();
  // ‹ 1 / 2 › under one's own message: the server selects that version (select_turn) and the chat is read again.
  async function switchVersion(uid) {
    const key = state.conversationId;
    if (!key || WcThread.isStreaming()) return;
    let r = null;
    try { r = await WcHistory.selectTurn(key, uid); } catch (err) {
      toast('Could not switch the version — the server did not answer. The previous one is back.', { error: true });
      return;
    }
    if (r && r.status === 'fixed') toast('This version stays: the chat went on with the person after it.', { error: true });
    if (r && r.status === 'gone') toast('That version is not in the chat any more.', { error: true });
    await reloadOpenChat(key, { force: true });
  }
  async function reloadOpenChat(key, opts) {
    if (!key || state.conversationId !== key) return;
    // A chat with a person draws itself again even when the same messages are on the screen: the counter of the
    // versions and the list of what is edited in place change with no new message.
    if (profiChat) { await refreshProfiChat({ force: true, ...(opts || {}) }).catch(() => {}); return; }
    try {
      const again = await WcBus.call('WC_LOAD_CONVERSATION', { id: key });
      if (again && again.ok && state.conversationId === key && !WcThread.isStreaming()) paintConversation(again, { keepPlace: true });
    } catch (err) { console.warn('[wc] chat again:', err && err.message); }
  }

  // The arrow under the line «Edit message» of a message that went to a person (03.12.2026, Gennady: «всё сразу по нажатию»;
  // as Stream Chat applies an edit in the list before the server answers). At the press, all at once: the line leaves the
  // field and what stood in it comes back (endEdit), the bubble has the new words with «edited» and the clock of «on its
  // way» (editNow — the same mark of the press as a reaction, lex-profi.js pressMine), and the edit goes to the server in
  // the background with the number of the press. A reading that comes first never draws the old words (the mark holds
  // until a reading brings the edit). The server took it — the chat is read again; «waiting» — the clock stays until the
  // messenger's edit comes into the chat. Refused (too late, not a text, the server did not answer) or a stand — the
  // bubble has its old words again and the reason is said; if the same chat is open and its field is empty with no line
  // over it, the line «Edit message» and the words come back to be changed or sent again — words typed since are never
  // touched. One edit of a message at a time (the iPhone's editsGoing): a second arrow of the same message waits.
  const editsGoing = new Set();
  async function submitEdit(text) {
    const e = reply && reply.editUid ? reply : null;
    const chat = profiChat;
    const words = String(text || '').trim();
    if (!e || !chat) return;
    // What is wrong with the edit before it goes is said, and the words stay under the line.
    const refuse = (why) => {
      if (words && !WcComposer.text().trim()) WcComposer.setText(words);
      toast(why, { error: true });
    };
    if (!words) { refuse('Write the new words, or cancel the edit.'); return; }
    if (global.WcAttach && WcAttach.count() > 0) { refuse('An edit takes words only. Take the file off the field first.'); return; }
    const uid = e.editUid;
    if (editsGoing.has(uid)) { refuse('The last edit of this message is still on its way. Send this one in a moment.'); return; }
    const key = state.conversationId;
    const op = global.LexFolders.newOpId();
    editsGoing.add(uid);
    const shown = typeof chat.editNow === 'function' ? chat.editNow(uid, words) : null;
    endEdit();
    let out = null;
    try {
      out = await chat.editText(uid, words, op);
    } catch (err) {
      if (shown) shown.back();
      if (profiChat === chat && state.conversationId === key && !reply && !WcComposer.text().trim()) startEdit({ uid, text: words });
      toast('Not edited. ' + ((err && err.message) || ''), { error: true });
      return;
    } finally {
      editsGoing.delete(uid);
    }
    if (out && out.state === 'stand') {
      if (shown) shown.back();
      toast('This is a stand: nothing was edited.');
    }
    if (typeof chat.reload === 'function') chat.reload();
  }

  // ── The draft of every chat (lex-drafts.js, 2026-11-17) ────────────────
  // The field belongs to one chat at a time — fieldKey: the key of the chat on the screen,
  // LexDrafts.NEW_CHAT for a new one, null over a section (it has no field). Every change of the
  // field — a key, a dictation, a picture or a file, a Reply — is that chat's draft at once
  // (saveField); a chat opened puts the field of the last one away and fills it with its own draft
  // (takeField). Before, the field was one for every chat: words typed for Dmitry stood in Eduard's
  // chat, one tap from Eduard (Gennady's task 17.11.2026).
  const DRAFTS_KEY = 'lex_chat_drafts';
  let fieldKey = null;
  let restoring = 0;
  const newChatKey = () => (global.LexDrafts && global.LexDrafts.NEW_CHAT) || '__lex_new_chat__';
  function replyOfField() {
    return reply && !reply.editUid && !reply.ask ? { uids: reply.uids, quoteUid: reply.quoteUid, text: reply.text, head: reply.head,
      ...(reply.quoteText ? { quoteText: reply.quoteText, ...(reply.quoteOffset !== null ? { quoteOffset: reply.quoteOffset } : {}),
        ...(reply.quoteWhole ? { quoteWhole: reply.quoteWhole } : {}) } : {}),
      ...(reply.run ? { run: reply.run } : {}),
      // Gennady put «Reply to Lex» himself: only such a line of the agent comes back with the draft (lex-drafts.js cleanReply).
      ...(reply.quoteUid && WHOIS_TURN.test(reply.quoteUid) ? { own: true } : {}) } : null;
  }
  // began — the words of a dictation landed: when its microphone was pressed (LexDrafts.began).
  function saveField(began) {
    const D = global.LexDrafts;
    if (restoring || !fieldKey || !D) return;
    if (reply && reply.editUid) return;
    D.put(fieldKey, { text: WcComposer.text(), reply: replyOfField(), attach: WcAttach.snapshot(), began });
  }
  function fillField(d) {
    restoring += 1;
    try {
      WcComposer.setText((d && d.text) || '', { quiet: true });
      setReply((d && d.reply) || null, { quiet: true });
    } finally { restoring -= 1; }
  }
  // A send pressed before the page gave the field to any chat (a tile's frame opening its chat) waits for that chat:
  // fieldGiven resolves when takeField gives the field to one (at most `ms`).
  const fieldWaiters = new Set();
  function fieldGiven(ms) {
    if (fieldKey !== null) return Promise.resolve(true);
    return new Promise((res) => {
      const t = setTimeout(() => { fieldWaiters.delete(done); res(false); }, ms);
      const done = () => { clearTimeout(t); res(true); };
      fieldWaiters.add(done);
    });
  }
  function takeField(next) {
    const D = global.LexDrafts;
    const key = next || null;
    if (key === fieldKey) return;
    // The chat left: its draft goes to the server now, not in a moment.
    if (fieldKey && D) D.flush();
    // The field takes words before the page has given it to any chat (12.12.2026, «ready first», as Claude.ai's field
    // before its app boots): a tile's frame opening its chat, the start of the page. Words typed then are the first
    // chat's — they stay in the field and become its draft, after the words of a draft that chat has already (until
    // 30.12.2026 such a draft took their place; the iPhone — ChatScreen.switchDraft).
    const early = fieldKey === null && !restoring ? String(WcComposer.text() || '') : '';
    restoring += 1;
    try {
      WcAttach.detach();
      fieldKey = key;
      const d0 = key && D ? D.get(key) : null;
      const own = (d0 && d0.text && d0.text.trim()) ? d0.text : '';
      // The same words once: a tab the browser opens again may have them in the field by itself.
      const d = early.trim() && early.trim() !== own.trim() ? Object.assign({}, d0 || {}, { text: own + (!own || /\s$/.test(own) || /^\s/.test(early) ? '' : ' ') + early }) : d0;
      fillField(d);
      if (d !== d0 && key && D) D.put(key, { text: d.text, reply: (d0 && d0.reply) || null });
      if (key !== null && fieldWaiters.size) { const ws = [...fieldWaiters]; fieldWaiters.clear(); for (const w of ws) w(); }
      WcAttach.arrive();
      if (d && d.attach) WcAttach.restore(d.attach);
    } finally { restoring -= 1; }
    paintAddressee();
    if (typeof WcComposer.fieldMoved === 'function') WcComposer.fieldMoved();
  }
  // A new chat got its key from the server (its first message, the voice, the dictation): the draft
  // typed meanwhile is that chat's.
  // from — the draft of that new chat: the main chat's, or of «New chat» of an agent (agentDraftKey).
  // over — a section stands over that chat: there is no field now, its draft waits under the old key.
  function adoptFieldKey(id, from = newChatKey(), over = false) {
    const D = global.LexDrafts;
    if (!id || (fieldKey !== from && !over)) return;
    if (D) D.rename(from, id);
    WcAttach.rehome(from, id);
    if (typeof WcComposer.fieldRenamed === 'function') WcComposer.fieldRenamed(from, id);
    if (!over) fieldKey = id;
  }
  // A chat that stands open says a draft begun there in its line only once he leaves it, as Telegram does (01.01.2027, В7.34): the
  // words are in its field, before his eyes, and the line with a second line for them grew at the first letter and shrank at every
  // Send — the list beside the chat moved with each message. A draft the line had when the chat was opened stays in it.
  const typedOpen = new Set();   // the open chats whose lines have no draft
  let stoodOpen = new Set();
  const draftSaid = (key) => (global.LexDrafts && global.LexDrafts.line ? global.LexDrafts.line(key) : null);
  // The open chat is marked in «All», and the chats that came to stand open or were left tell their lines.
  function pickOpen() {
    flow.pick(flowKey());
    const now = new Set(!sectionOn && state.conversationId ? [String(state.conversationId)] : []);
    if (boardLive) boardLive.each((f) => { if (!f.held) for (const k of [f.stands, f.key]) if (k) now.add(String(k)); });
    const left = [...stoodOpen].filter((k) => !now.has(k) && typedOpen.delete(k) && draftSaid(k));
    for (const k of now) if (!stoodOpen.has(k) && !draftSaid(k)) typedOpen.add(k);
    stoodOpen = now;
    if (left.length) global.LexSection.paintDrafts(left);
  }
  // A draft changed — here or on another device (the signal «drafts»): the lines of the lists say so
  // in place, and the field of the open chat takes the other device's words (words typed here and not
  // on the server yet are never overwritten: lex-drafts.js keeps them).
  function draftsChanged(keys, from) {
    for (const k of keys) if (!draftSaid(k) && chatStands(k)) typedOpen.add(String(k));   // sent or emptied: the next one waits too
    if (global.LexSection && global.LexSection.paintDrafts) global.LexSection.paintDrafts(keys);
    if (!fieldKey || keys.indexOf(fieldKey) < 0) return;
    // A change made on this page (the drafts are one for the page and its tiles, wc-board-live.js): the same chat may
    // stand in another field too (a tile and the whole place, two tiles) — a field nobody types in takes its words.
    if (from === 'local') {
      const el = document.getElementById('wc-input');
      if (document.hasFocus() && el && document.activeElement === el) return;
    } else if (from !== 'server') return;
    // An edit of a sent message stands in the field: it is no draft, and another device's draft does not take its place.
    if (reply && reply.editUid) return;
    const d = global.LexDrafts.get(fieldKey);
    const same = ((d && d.text) || '') === WcComposer.text()
      && JSON.stringify((d && d.reply) || null) === JSON.stringify(replyOfField());
    if (!same) fillField(d);
  }
  // The empty field has no words (LexComposerBox.hint), except where it takes no text: a chat in no folder
  // says so and takes no typing.
  function paintAddressee() {
    if (reply && noteOfReply() !== replyNote) paintReply();
    const B = global.LexComposerBox;
    if (!B || typeof WcComposer.setHint !== 'function') return;
    let to = { to: 'lex' };
    if (profiChat && typeof profiChat.addressee === 'function') {
      try { to = profiChat.addressee() || to; } catch (e) { console.warn('[wc] addressee:', e && e.message); }
    }
    WcComposer.setHint(B.hint(to), B.locked(to));
  }
  // The words of a turn that did not go go back where they were typed: into the field, when it is still
  // that chat's; into the draft of their chat when another one is on the screen now. Words typed there since stay, the
  // returned ones stand before them (until 30.12.2026 they were dropped; the iPhone — ChatScreen.takeReturned).
  function giveBack(key, text, rep) {
    if (!text) return;
    const before = (now) => (String(now || '').trim() ? `${text} ${now}` : text);
    if (key === fieldKey) { WcComposer.setText(before(WcComposer.text())); return; }
    const D = global.LexDrafts;
    if (!D || !key) return;
    const d = D.get(key);
    D.put(key, { text: before(d && d.text), reply: (d && d.reply) || rep || null });
  }

  // The earlier history of a feed that has more on the server: read when the reader reaches its top (wc-thread.js
  // earlierPlace, three skeletons of bubbles while it comes).
  function emEarlierOf(r) {
    const key = state.conversationId;
    const more = r && (WcHistory.isFolderKey(key) ? r.folderMore : WcHistory.isEmFeedKey(key) && r.emMore);
    if (!more) return null;
    // Only the page before the first message (WcHistory.earlierPage); the looks of its messages are in the chat's data
    // already (folder_open gives them for the whole chat).
    return async () => {
      const page = await WcHistory.earlierPage(key);
      if (!page || state.conversationId !== key) return;
      if (profiChat && profiChat.words) monitorWords(page.turns).forEach((w, uid) => profiChat.words.set(uid, w));
      WcThread.addEarlier(page.turns, { emEarlier: emEarlierOf({ folderMore: page.more, emMore: page.more }) });
    };
  }

  // ── Profi.ru ─────────────────────────────────────────────────────────────
  // The list, the chat of new orders and the settings are lex-profi.js. An order chat is
  // an ordinary conversation that opens here: the thread draws it through the object of
  // the chat, and the section keeps watching the server while it is open.
  let profiChat = null;
  function profiEls() {
    return {
      main: document.querySelector('.wc-main'),
      person: document.getElementById('wc-profi-person'),
      link: document.getElementById('wc-profi-link'),
      who: document.getElementById('wc-chat-who'),
    };
  }
  // The one head of the bar (#wc-profi-person) — an order chat's client, the head of New orders, the bot's head — is
  // painted only here: its nodes, its press and its label go together. A head opens only what its painter gave it
  // (open); without one it presses nothing, so a head never keeps the card of the client whose chat was open before
  // it (27.11.2026: the head of New orders opened the card of the last client). nodes null — the head goes.
  // The first name of the owner of the account, from his sign-in (user_metadata of the session), or ''.
  function ownerFirstName() {
    let u = null;
    try { const ses = WcAuth && WcAuth.session ? WcAuth.session() : null; u = ses && ses.user; } catch (_) { u = null; }
    const m = (u && u.user_metadata) || {};
    const full = String(m.first_name || m.given_name || m.full_name || m.name || '').trim();
    return full ? full.split(/\s+/)[0] : '';
  }
  // The names the owner goes by, for «@» over «down» (a message that mentions him; wc-thread.js mentionsMe). What the page
  // has of him: the name of his sign-in, whole and its first word («Ghenadi Nicolae», «Ghenadi»), and the name the
  // database gives his own messages in a group (look.author of a turn folder_out — the name of his card, «Геннадий»),
  // kept on this device so a chat with no message of his knows it too. The usernames of his messengers do not come to
  // the page. A name shorter than three letters is no name to look for. One rule with the iPhone.
  const OWNER_NAMES_KEY = 'wcOwnerNames';
  const learnedNames = new Set();
  WcStore.one(OWNER_NAMES_KEY, null).then((v) => { if (Array.isArray(v)) v.forEach((n) => learnedNames.add(String(n))); }).catch(() => {});
  const namesOf = (full) => {
    const n = String(full || '').replace(/\s+/g, ' ').trim();
    if (!n) return [];
    return [...new Set([n, n.split(' ')[0]])].filter((x) => [...x].length >= 3);
  };
  function profileNames() {
    let u = null;
    try { const ses = WcAuth && WcAuth.session ? WcAuth.session() : null; u = ses && ses.user; } catch (_) { u = null; }
    const m = (u && u.user_metadata) || {};
    return [m.first_name, m.given_name, m.full_name, m.name].flatMap(namesOf);
  }
  function ownerNames() {
    const seen = new Set();
    return [...profileNames(), ...learnedNames].filter((n) => {
      const k = n.toLocaleLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  // A chat of a folder came (folder_item): the names its own messages carry are the owner's.
  function learnOwnerNames(data) {
    const turns = data && data.chat && data.chat.conversation && Array.isArray(data.chat.conversation.turns) ? data.chat.conversation.turns : [];
    const looks = (data && data.looks) || {};
    let added = false;
    for (const r of turns) {
      if (!r || r.origin !== 'folder_out') continue;
      const look = looks[String(r.turn_uid || '')];
      for (const n of namesOf(look && typeof look.author === 'string' ? look.author : '')) {
        if (!learnedNames.has(n)) { learnedNames.add(n); added = true; }
      }
    }
    if (added) WcStore.set({ [OWNER_NAMES_KEY]: [...learnedNames].slice(-12) }).catch(() => {});
  }
  function paintPersonHead(nodes, o) {
    const { person } = profiEls();
    const open = (o && o.open) || null;
    person.onclick = open;
    person.disabled = !open;
    if (open) person.setAttribute('aria-label', o.label);
    else person.removeAttribute('aria-label');
    if (!(o && o.bot)) delete person.dataset.bot;
    person.replaceChildren(...(nodes || []));
    person.hidden = !nodes;
    if (open && whoNav && whoNav.screen) person.setAttribute('aria-pressed', 'true');
    else person.removeAttribute('aria-pressed');
    // The second line of the head takes the live words — the network, «typing…» (wc-header.js).
    if (global.WcHeader && WcHeader.headPainted) WcHeader.headPainted(person);
  }
  // ── The screen of whom the window's own chat is with (docs/spec/20-chat.md, «Шапка чата на доске»): the head of a chat of
  // a person, a group, an order or an agent opens it one level right of the chat (wc-board-chat.js entity, the same as in
  // a tile of the board) — in the chat's place, «‹ <the chat>» back, when the window holds no chat and screen of 320 each.
  // What is open, its width and its ways back — wc-board-nav.js, as in a tile.
  // The name again, ✕ or «‹» close it; another chat, a section or the board close it too. The frame of a tile has no
  // screen of its own: the head of its tile opens the tile's (whoScreen gives null there, the chat keeps its old door).
  const whoNav = global.WcBoardNav ? global.WcBoardNav.create({
    changed: () => whoPlace(),
    // A person or a group deleted from Lex in the card: his chat is off the list — the main page is shown.
    gone: () => newConversation(),
  }) : null;
  // Who the open chat is with: the kind of its profile, the name, the photo, the line under the name, the agent of a task
  // chat. null — no chat of a person, a group or an agent is open.
  function whoOfWindow() {
    const data = profiChat && profiChat.data;
    if (!data || !data.chatKey || sectionOn) return null;
    const p = typeof profiChat.profile === 'function' ? profiChat.profile() : null;
    const kind = (p && p.kind) || null;
    const M = global.LexMessage;
    const where = data.replyTo && M && M.CHANNELS && M.CHANNELS[data.replyTo] ? M.CHANNELS[data.replyTo].name : '';
    const ag = data.agent && data.agent.key ? { key: String(data.agent.key), name: String(data.agent.name || data.agent.key) } : null;
    // a closed chat — the agent's name alone (Gennady 12.12.2026: no «Closed», its dot says it)
    const AG = { waiting: 'Waiting for you', working: 'Agent is working' };
    const sub = kind === 'agent' ? (ag ? `${ag.name}${AG[data.agent.state] ? ` · ${AG[data.agent.state]}` : ''}` : '') : kind === 'group' ? (where ? `Group · ${where}` : 'Group')
      : kind === 'order' ? 'Profi.ru' : where;
    // What the pill of the head says after the name under the mouse (В7.132): a person — his position (the row's own
    // `position`, written by Gennady; none yet — nothing), a chat with an agent — its topic, an order — its title.
    const about = kind === 'person' ? String(data.position || '') : kind === 'agent' || kind === 'order' ? String(data.title || '') : '';
    // The chat of a thing an agent placed: «Календарь · Позвонить в банк» (thingHead).
    const thing = kind === 'agent' ? thingHead(data) : null;
    return { kind, chatKey: String(data.chatKey), person: data.ref ? String(data.ref) : null, name: thing ? thing.words : String(data.client || data.title || ''), photo: data.photo || null, sub, agent: ag, about };
  }
  // The press of the head of the open chat (lex-profi.js personOpen, bar): the screen opens or closes. null in a frame.
  function whoScreen() {
    return embed || !whoNav || !global.WcBoardChat || !global.WcBoardChat.entity ? null : () => whoToggle();
  }
  function whoToggle() {
    const w = whoOfWindow();
    const screen = w ? global.WcBoardChat.screenOf(w.kind, w.agent, whoDeps) : null;
    if (!whoNav) return;
    if (whoNav.screen) { whoNav.close(); return; }
    if (screen) whoNav.open({ kind: 'chat', key: w.chatKey, who: Object.assign({}, w, { screen, folder: w.kind !== 'order' }) });
  }
  // The place is counted by the width of the chat itself: the column of the rail and the list comes and goes over a moment
  // with the window, and by a press with no window changing at all. The classes set change nothing of that width.
  let whoSize = null;
  function whoPlace() {
    const { main, person } = profiEls();
    if (!whoSize && whoNav.screen && global.ResizeObserver) {
      let w = 0;
      whoSize = new ResizeObserver(() => global.requestAnimationFrame(() => {
        if (main.clientWidth === w) return;
        w = main.clientWidth;
        if (whoNav.screen) whoPlace();
      }));
      whoSize.observe(main);
    }
    const e = whoNav.entity((s) => {
      const made = global.WcBoardChat.entity(whoDeps, s.who, { key: s.key, close: () => whoNav.close(), up: () => whoNav.up() });
      made.el.classList.add('wc-ent');
      main.appendChild(made.el);
      return made;
    });
    if (person && !person.disabled) person.setAttribute('aria-pressed', String(!!e));
    main.classList.toggle('has-ent', !!e);
    const alone = !!e && global.WcBoardNav.place(main.clientWidth) === 'alone';
    main.classList.toggle('is-ent-alone', alone);
    if (!e) { main.style.removeProperty('--wc-ent-w'); return; }
    main.style.setProperty('--wc-ent-w', `${global.WcBoardNav.screenWidth(main.clientWidth)}px`);
    e.place(alone);
  }
  function leaveProfiChat() {
    const { main, link, who } = profiEls();
    if (whoNav) whoNav.close();
    paintPersonHead(null);
    if (global.WcFind) WcFind.setAvailable(false);
    link.replaceChildren();
    who.replaceChildren();
    who.hidden = true;
    main.classList.remove('is-profi-chat', 'is-profi-clean', 'is-agent-chat');
    if (global.WcComposer && WcComposer.refresh) WcComposer.refresh();
    // profiChat goes below: the column is painted again when it has gone.
    setTimeout(paintFieldProfile, 0);
    paintProfiOutbox(null);
    paintTaskStop();
    // The line of a reply on a message of this chat does not go to another chat: it is this chat's
    // draft, and the next chat fills the field with its own (takeField).
    if (profiChat) {
      parkSends(profiChat);
      profiChat = null;
      endVisit();
      WcThread.setProfiChat(null);
      WcBus.call('WC_PROFI_CHAT', {}).catch(() => {});
    }
    if (SECTIONS.profi.live) SECTIONS.profi.live.unwatch();
  }
  function buildProfi() {
    return sectionMake.build('profi', {
      page: true,
      back: sectionBack,
      // The feed of new orders, the bot's chat and the settings open over the main page of the people: the arrow leads back
      // to it. showFeed — New orders over it from a press on an order whose reply waits there.
      root: () => profiOut,
      showFeed: (order) => showProfi('feed', order || null),
      // The clients of the order chats the list shows: the Mac app names «Send to <first name>» on the notification of
      // a draft after a call by them (PushNotifications.swift, as the iPhone's PushCenter.noteClients).
      clients: (names) => { if (shellShowsBadge() && names.length) tellShell({ word: 'clients', names }); },
      openChat: ({ order, wanted, held, keep: hold, opts }) => openProfiOrder(order, wanted, held, hold, opts),
      onChange: refreshProfiChat,
      openKey: () => (profiChat && profiChat.data && profiChat.data.chatKey ? String(profiChat.data.chatKey) : null),
      head: paintProfiHead,
    });
  }
  // The head of New orders in the bar, where an order chat shows its client (lex-profi.js feedHead):
  // the mark of Профи.ру, «New orders», «Профи.ру»; null — the bar as it was. New orders is no person: its head opens
  // nothing (Gennady 27.11.2026, «это не контакт человека»).
  function paintProfiHead(nodes) {
    const { main } = profiEls();
    main.classList.toggle('is-profi-feed', !!nodes);
    if (nodes) paintPersonHead(nodes);
    else if (!profiChat) paintPersonHead(null);
  }
  // The head of the bot's service chat in the bar, as an order chat shows its client: the mark of Lex, «Агент Профи» (the
  // line under New orders draws the same, lex-flow.js). It presses nothing: the bot has no card. Off — only the bot's
  // own head goes; a head another screen put there meanwhile stays.
  function paintBotHead(on) {
    const { main, person } = profiEls();
    const M = global.LexMessage;
    if (on && M) {
      const words = document.createElement('div');
      words.className = 'lex-profi-person-words';
      const name = document.createElement('div');
      name.className = 'lex-profi-person-name';
      name.textContent = 'Агент Профи';
      words.appendChild(name);
      paintPersonHead([M.avatarBrand(), words], { bot: true });
      person.dataset.bot = '1';
    } else if (person.dataset.bot) {
      delete person.dataset.bot;
      if (!profiChat && !main.classList.contains('is-profi-feed')) paintPersonHead(null);
    }
  }
  // The texts to a person this page sent and the server has no word of are of their chat: they stand in it again when it is
  // opened in this page (lex-profi.js parkSends).
  const parkedSends = new Map();   // chatKey → its sends
  function parkSends(chat) {
    const key = chat && chat.data && chat.data.chatKey;
    const list = key && typeof chat.parkSends === 'function' ? chat.parkSends() : [];
    if (list.length) parkedSends.set(key, list);
    for (const l of list) waitsOnDevice(l);
  }
  // A text of a chat that was left, not sent and whole on the device (whole — written just now), waits there and is no window's: whoever
  // opens the chat next, this window or another, takes it (showKeptSends). Kept by the window that went on to another chat, it stood
  // nowhere when its own was opened beside (30.12.2026).
  const waitsOnDevice = (l, whole) => {
    if (l.owner !== null || global.LexProfi.pressHolds(whole ? { ...l, kept: true } : l)) return;
    for (const [key, list] of [...parkedSends]) {
      const rest = list.filter((x) => x !== l);
      if (rest.length) parkedSends.set(key, rest); else parkedSends.delete(key);
    }
    keptSends.letGo(l.ops[0]);
  };
  function unparkSends(chat) {
    const key = chat && chat.data && chat.data.chatKey;
    const list = key ? parkedSends.get(key) : null;
    if (!list || typeof chat.takeSends !== 'function') return;
    parkedSends.delete(key);
    chat.takeSends(list);
  }
  const holdsParked = () => [...parkedSends.values()].some((l) => l.some(global.LexProfi.pressHolds));
  // …and those of the open chat: texts to people this window alone knows, on their way or not sent.
  const holdsSends = () => holdsParked() || !!(profiChat && typeof profiChat.holdsSends === 'function' && profiChat.holdsSends());
  // …and the ones the device kept (wc-kept-sends.js): what stood not sent when the window went stands in its chat again.
  const keptSends = global.WcKeptSends.create({
    edit: (key, fn) => WcStore.run('readwrite', (st) => { const q = st.get(key); q.onsuccess = () => st.put(fn(q.result), key); }),
    read: (key) => WcStore.one(key, null),
    account: () => placeAccount(),
    locks: navigator.locks || null,
    fault: (place, e) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('page: ' + place, e); },
  });
  const keepsSends = {
    keepSend: async (chat, l) => { const whole = await keptSends.put(chat.data && chat.data.chatKey, l); if (whole) waitsOnDevice(l, true); return whole; },
    forgetSend: (id) => { keptSends.drop(id); },
    // The files of such a text, records of the bucket: back into the field, or off the server.
    keptFiles: (recs, back) => {
      if (back) WcAttach.putBack(recs.map((rec) => ({ name: rec.name || 'Photo', mime: rec.mime || '', bytes: rec.bytes || 0, rec })));
      else for (const f of recs) if (global.LexFileAttach) LexFileAttach.webDrop(f.path).catch(() => { /* a file nobody needs stays in the bucket */ });
    },
  };
  function showKeptSends(chat, again) {
    const key = chat.data && chat.data.chatKey;
    if (!key || typeof chat.takeKept !== 'function') return;
    keptSends.of(key).then(({ list, elsewhere }) => {
      if (profiChat !== chat) return;
      for (const r of list) chat.takeKept(r);
      // The window closed a moment ago may not have let it go yet: asked once more.
      if (elsewhere && !again) setTimeout(() => { if (profiChat === chat) showKeptSends(chat, true); }, 2000);
    })
      .catch((e) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('page: the texts to people kept on the device not read', e); });
  }
  function enterProfiChat(chat) {
    const { main } = profiEls();
    if (profiChat && profiChat !== chat) parkSends(profiChat);
    unparkSends(chat);
    showKeptSends(chat);
    if (whoNav && whoNav.screen && whoNav.screen.key !== String((chat && chat.data && chat.data.chatKey) || '')) whoNav.close();
    profiChat = chat;
    WcThread.setProfiChat(chat);
    // The sending side is told this chat again here: the chat that was open before is left on the way in (leaveSection
    // → leaveProfiChat), and that leave tells it «no order chat» after the press already named this one. A chat opened
    // over another order or folder chat (a notification, the same chat pressed again) then sent its words as an
    // ordinary chat, with the page's chain, and the server refused every one: «a folder chat turn carries one message»
    // (23.11.2026, the live check of Stop).
    const told = chat.data && chat.data.chatKey;
    if (told) WcBus.call('WC_PROFI_CHAT', { key: told, modelId: chat.data.modelId || null, order: chat.order || null }).catch(() => {});
    main.classList.add('is-profi-chat');
    // What the field offers is the profile of the chat (paintFieldProfile → WcComposer.setProfile); the slot of the voice
    // folds again by what the field holds. is-agent-chat — the chat of an agent on the screen (its head, its place).
    main.classList.toggle('is-agent-chat', isAgentChat(chat));
    paintFieldProfile();
    if (WcComposer.refresh) WcComposer.refresh();
    // «Hide all» of the talk with Lex, as the server keeps it (lex-profi.js createChat).
    main.classList.toggle('is-profi-clean', !!chat.clean);
    paintProfiBar();
    paintProfiOutbox(chat);
    paintTaskStop();
    // «Who is this» of an order chat (В7.52): the card of the person brings the words (lex-profi.js askBrief).
    chat.askBrief();
    // The section the chat came from follows the server while it is open: Profi.ru, or its folder.
    const from = SECTIONS[chat.sectionId || 'profi'];
    if (from && from.live) from.live.watch();
    // The label of «Text model» in this chat: the model of order chats, the monitor's of
    // this chat by default — known once WC_PROFI_CHAT told it.
    refreshTextModelLabel();
  }
  // The talk with Lex of the open chat went off the screen or came back — by the button, by a mark in the line of the time, by
  // a word to Lex, or by the server (another device, a message went): the button in the bar follows. A chat not open yet
  // changes nothing.
  function profiCleanChanged(chat, on) {
    if (!chat || profiChat !== chat) return;
    // The head of the tile this chat stands in paints its button of the clean view anew (wc-board-chat.js).
    if (embed) { try { embed.said(global, 'clean', { on: !!chat.hides }); } catch (_) { /* the host is going */ } }
    profiEls().main.classList.toggle('is-profi-clean', !!on);
    paintProfiBar();
  }
  // The bar over an order chat, as in Telegram: the client's letter, name and channel, and the
  // button of the clean view (lex-profi.js bar(); the order on Profi is the title of the card).
  function paintProfiBar() {
    const { link, who } = profiEls();
    if (!profiChat || !profiChat.data) return;
    const bar = profiChat.bar();
    // The chat of a thing an agent placed (18.12.2026): the agent and the thing in the head, a press — the thing's card.
    const thing = thingHead(profiChat.data);
    const named = thing && bar.person.querySelector('.lex-profi-person-name');
    if (named) named.textContent = thing.words;
    // The photo and the name are one button: the card of this person (lex-person.js, В7.41).
    paintPersonHead([...bar.person.childNodes], thing && thing.open
      ? { open: thing.open, label: `${thing.words}. Open the card` }
      : { open: bar.open || null, label: (bar.who || 'Client') + '. Open the card of the person' });
    link.replaceChildren(...(bar.link ? [bar.link] : []));
    // The search in the chat (wc-find.js): a chat of a person, a group or an order — not a task chat of an agent.
    if (global.WcFind) WcFind.setAvailable(profiChat.data.kind !== 'agent' && !isServiceKey(state.conversationId));
    // «Who is this» (В7.52): the words of the database under the buttons of the bar; none — no line and no room.
    who.replaceChildren(...(bar.brief ? [bar.brief] : []));
    who.hidden = !bar.brief;
    // The chat's data came: who gets the text (the name, where he wrote last).
    paintAddressee();
  }
  // The person's own texts on their way to the client stand under the last message
  // (lex-profi.js paintOutbox): drawn with every reading of the chat, gone with the chat.
  function paintProfiOutbox(chat) {
    const host = document.getElementById('wc-profi-outbox');
    if (!host) return;
    if (!chat) { host.replaceChildren(); host.hidden = true; return; }
    chat.paintOutbox(host);
  }
  // A text taken back from its way to the client, or a box of the model to edit by hand («Edit
  // in the field»), goes into the field, unless the person has typed something else there.
  // opts.taken — the server has already taken it off its way (Cancel of one that waited): it goes in all the same,
  // before the words that stand there, so that it is not lost. true — the text is in the field.
  function putBackIntoField(text, opts) {
    const cur = (document.getElementById('wc-input') || {}).value || '';
    if (cur.trim() && opts && opts.taken) {
      WcComposer.setText(`${text}\n${cur}`);
      WcComposer.focus();
      return true;
    }
    if (cur.trim()) { toast('The field is not empty: the text was not put there.'); return false; }
    WcComposer.setText(text);
    WcComposer.focus();
    return true;
  }
  // What the screen of an order chat drew of the turns that come without the person — a message
  // of the client, what went to him, a notice of Profi: their words by uid. A fresh answer that
  // says other words for one of them (the text of a voice message comes later) draws the chat
  // again. The person's own turns and the answers of the model count by uid only: an answer just
  // written reaches the server a few hundred milliseconds after the screen, and reading it back
  // then would cut its tail (docs/BACKLOG.md, «Чат заказа на странице может показать ответ модели
  // недописанным»).
  // A row mac:<N> of a development task (lex_cc_row_put) is written over and over in place: its words count too, so a
  // read of the open chat draws its new step (2026-11-28; before, only a new row reached the screen).
  const FILES_OF = 'files of ';
  const monitorWords = (turns) => new Map((turns || [])
    .filter((t) => t.uid && (/^(profi|folder)_/.test(t.origin || '') || /^mac:/.test(String(t.uid))))
    // a call (В7.42) draws from its view in the turn: a summary or a transcript that came changes the view
    .map((t) => [String(t.uid), (t.text || '') + (t.origin === 'profi_call' ? JSON.stringify(t.attachments || null) : '')])
    // the pictures and the files of any turn, a key of their own: they land on its row a moment after it, so the copy this
    // device kept, or the reading that drew it, may be older than they are (30.11.2026)
    .concat((turns || []).filter((t) => t.uid && t.origin !== 'profi_call')
      .map((t) => [FILES_OF + t.uid, (t.attachments || []).map((f) => f && f.path).join('\n')])));
  // The open chat stands as the server gave it (order chat, chat of a folder, the same window in a tile of the board): every
  // served turn is on screen, the words of its server turns are the same, and no server turn of the last reading is gone
  // from this one — a turn the server took off (deleted_at: the list copy of a client's message, profi_list_twin_guard.sql,
  // 29.11.2026) leaves the screen at once, not at the next new message.
  // The files count only where that reading drew the turn: a message written here stands with its own.
  const ofFiles = (key) => key.startsWith(FILES_OF);
  const sameFeed = (turns, shown, words, before) => turns.every((t) => !t.uid || shown.has(t.uid))
    && [...words].every(([uid, w]) => before.get(uid) === w || (ofFiles(uid) && !before.has(uid)))
    && [...before.keys()].every((uid) => words.has(uid) || ofFiles(uid));
  function makeProfiChat(order, data, keep, opts) {
    const chat = global.LexProfi.createChat({
      rpc: newsRpc,
      copy: copyText,
      ...keepsSends,
      redrawn: (node) => WcThread.paintPrice(node),
      putBack: putBackIntoField,
      onClean: (on) => profiCleanChanged(chat, on),
      still: (fn, node) => (profiChat === chat ? WcThread.still(fn, node) : fn()),
      // Reply yourself, and a notification of a draft after a call: the chat opens with the draft and the
      // discussion shown (and tells the server so: the chat's view, lex-profi.js setView).
      clean: !(opts && (opts.replySelf || opts.showLex)),
      order,
      // The look of a message (В7.35–В7.40): the sheet of a quoted message (the common sheet В7.15), the
      // way to it in the chat, and the line of a reply over the field (В7.26).
      sheet: (o) => WcUI.sheet('wc-msg-sheet', o.title, [o.body], o.onClose),
      showInChat: (uid, o) => WcThread.showTurn(uid, o),
      reply: (r) => setReply(r),
      // Ask Lex about a message or several (29.11.2026): the line over the field, the arrow sends a word to Lex.
      ask: (r) => askLexLine(r),
      // «Forward to…» of a message (zahod 3): its words and files into the draft of another chat, nothing sent.
      forward: (p, at) => forwardOut(p, at),
      replyQuote: () => (reply && reply.quoteUid) || null,
      replyPiece: () => pieceOf(reply),
      replyDone: () => { if (reply && reply.quoteUid) setReply(null); },
      // «Schedule…» pressed (lex-profi.js laterPress): the line over the field as it stood, and — refused — the words back.
      replyNow: () => reply,
      laterBack: (o) => laterBack(chat, o),
      // The field a press held (wc-composer.js 'held'): back on the field as it was (Edit of a text that did not go), or
      // its files out of the bucket once the text went without them (an order chat).
      fieldBack: (f) => { if (global.WcAttach) WcAttach.restore(f); },
      fieldDone: (f) => { if (global.WcAttach && typeof WcAttach.dropHeld === 'function') WcAttach.dropHeld(f); },
      edit: (e) => startEdit(e),
      editText: (uid, text, op) => editSentText(uid, text, op),
      react: (uid, emoji) => reactSent(uid, emoji),
      deleteSent: (uid, chatKey) => deleteSentMessage(uid, chatKey),
      notify: (text) => toast(text, { error: true }),
      reload: () => refreshProfiChat().catch((e) => console.warn('[wc] order chat:', e && e.message)),
      // a press of a card the server took is drawn by the signal of its section (folders, profi), not a reading of its own
      follows: true,
      // A text of the person's own went to the client (profi_send_text): the line of the chat in the lists shows it at once,
      // and the other tiles of this chat read it (wc-app.js, «Своё эхо»).
      sent: (text) => tellSent(data && data.chatKey, text),
      // The card of the person (lex-person.js, В7.41): its server door; a new name re-reads the chat;
      // a person deleted from Lex takes his chat off the list — the main page is shown.
      person: (body) => WcBus.call('WC_PERSON', { body }),
      // The card this device kept (lex-reads.js, `person_card`): it stands at once, the server's card takes its place.
      personKept: (key) => kept('person_card', { p_chat_key: key }),
      personChanged,
      onPersonGone: () => newConversation(),
      // The window's own chat: the head opens the screen of whom the chat is with right of it (whoScreen).
      whoScreen: () => whoScreen(),
      // The message of the agent «Кто это» that attached the client's messenger (В7.54): a line of it opens a chat of
      // Lex; a word to the agent goes by send(), sendWhois.
      go: (place) => { openLexLink(place).catch((e) => console.warn('[wc] link of Lex:', e && e.message)); },
    });
    chat.data = data;
    chat.keep = keep || null;
    return chat;
  }
  // A press on an order chat. When the section holds it (read ahead, or open before), the chat
  // is on screen at once from that, and the press then goes to the server: the order is read
  // (read only) and the fresh answer takes the place of what is shown; the visit is taken once the
  // chat stands painted (takeVisitSoon — one write, 02.12.2026). Without it one answer brings
  // everything (profi_item), the place of the chat empty with the ladder of loading meanwhile.
  async function openProfiOrder(order, wanted, heldNow, keep, opts) {
    if (global.LexMotionWatch) global.LexMotionWatch.act('open-chat');
    // Nothing held — after a restart: the copy this device kept of the order (lex-reads.js) is
    // held and shown the same way, and the press reads the order at once, as with what was held.
    let held = heldNow;
    if (!(held && held.chatKey && held.chat)) {
      const copy = await kept('profi_item', { p_order: order });
      if (!wanted()) return;
      if (copy && copy.chatKey && copy.chat) {
        held = copy;
        if (keep) keep(copy);
      }
    }
    // A notification of a message (opts.want, the uid of its turn) that what is held lacks: the device's copy, when it
    // holds it, else the server's answer first (FRESH_MAX_MS) — the copy only when that fails.
    const want = opts && typeof opts.want === 'string' ? opts.want : '';
    if (want && held && held.chat && !holdsTurn(held, want)) {
      const copy = held === heldNow ? await kept('profi_item', { p_order: order }).catch(() => null) : null;
      const got = holdsTurn(copy, want) ? copy : await freshOrNull(() => newsRpc('profi_item', { p_order: order }));
      if (!wanted()) return;
      if (got && got.chatKey && got.chat) {
        held = got;
        if (keep) keep(got);
      }
    }
    if (held && held.chatKey && held.chat) {
      const chat = makeProfiChat(order, held, keep, opts);
      await WcBus.call('WC_PROFI_CHAT', { key: held.chatKey, modelId: held.modelId, order });
      await openConversation(held.chatKey, { profi: chat, back: profiBack(opts), wanted, loaded: held.chat });
      // The chat is on screen: a lost answer is not «the chat did not open». The watch of the
      // section reads it again with the next change, and the visit's moment is written on leaving.
      if (profiChat === chat) await refreshProfiChat({ look: true }).catch((e) => console.warn('[wc] order chat:', e && e.message));
      return;
    }
    const read = () => newsRpc('profi_item', { p_order: order });
    let data;
    standPressed(wanted);
    try { data = await read(); } catch (e) { pressFailed(); throw e; }
    if (!wanted()) return;
    // No answer at all: Lex has no such order. A row without a chat gives an answer with no `chatKey` (below).
    if (!data) { toast('This order is not in Lex', { error: true }); return; }
    if (!data.chatKey) {
      // An order from a list of the day has no chat yet: it opens the way Reply yourself does — by a press. A tile of the
      // board nobody pressed makes none: its quiet place, and the first action opens the order (embedShown).
      if (!seenHere()) { embedWait({ wanted, open: () => openProfiOrder(order, wanted, heldNow, keep, opts) }); return; }
      await newsRpc('profi_command', { p_op_id: global.LexProfi.newOpId(), p_kind: 'reply_self', p_order: order, p_args: {} });
      data = await read();
      if (!wanted()) return;
    }
    if (!data || !data.chatKey) { pressFailed(); toast('The chat did not open', { error: true }); return; }
    if (keep) keep(data);
    const chat = makeProfiChat(order, data, keep, opts);
    await WcBus.call('WC_PROFI_CHAT', { key: data.chatKey, modelId: data.modelId, order });
    await openConversation(data.chatKey, { profi: chat, back: profiBack(opts), wanted, loaded: data.chat });
  }
  // The server changed something: boxes, new turns, whether the client waits. The answer
  // being written stays as it is; its turn comes with the next change. look — the press that
  // opened the chat from what the section held (or its tile come on the screen): the order is read
  // only, nothing written in the read — the visit is taken by its own write (takeVisitSoon).
  // The chat of a person, a group or an order read once more after an answer ended in it: the windows of its drafts and
  // the turn done come with that read (lex-profi.js paintAnswer). A read that failed is tried again a few times while the
  // same chat stays open (06.12.2026: profi_item over the statement timeout of the base — one failed read after the end left
  // the drafts pale till the next change of the chat; the draft's own wait ends in any case, WAIT_MAX there).
  const AFTER_END_TRIES = [2000, 6000, 15000];
  function readChatAfterEnd(chat, n) {
    const i = n || 0;
    refreshProfiChat().catch((e) => {
      if (i >= AFTER_END_TRIES.length || profiChat !== chat) return;
      console.warn('[wc] chat after the answer:', e && e.message);
      setTimeout(() => { if (profiChat === chat) readChatAfterEnd(chat, i + 1); }, AFTER_END_TRIES[i]);
    });
  }
  async function refreshProfiChat(opts) {
    const chat = profiChat;
    if (!chat) return;
    if (chat.folder) { await refreshFolderChat(opts); return; }
    const look = !!(opts && opts.look);
    const take = !look && !!(opts && opts.take) && seenHere();
    chat.readAt = Date.now();
    const data = await newsRpc('profi_item', look ? { p_order: chat.order } : {
      p_order: chat.order, p_on_screen: take || onScreenNow(), p_take: take,
    });
    if (!data || profiChat !== chat) return;
    await layOrderChat(chat, data, opts, take || look);
  }
  async function layOrderChat(chat, data, opts, seen) {
    if (chat.keep) chat.keep(data);
    if (data.modelId !== chat.data.modelId) {
      await WcBus.call('WC_PROFI_CHAT', { key: data.chatKey, modelId: data.modelId, order: chat.order });
      refreshTextModelLabel();
    }
    // The moment the chat was open before, as the server has it: another device may have
    // opened it since the section read it ahead.
    let moved = false;
    if (seen && data.chat && visit && visit.key === data.chatKey && (data.chat.since || null) !== (visit.since || null)) {
      visit.since = data.chat.since || null;
      moved = true;
    }
    chat.data = data;
    paintProfiBar();
    paintProfiOutbox(chat);
    // whom the chat is with, to the head of its tile: a new name of the client (Edit of the name in the card, 15.12.2026)
    // comes with the same messages, so the head is told before the feed's own early return
    embedWhoTell();
    // An answer being written or a voice conversation going on (its bubbles are not on the
    // server yet, a redraw would take them off): the boxes only; the chat is read again when
    // the conversation ends (toggleVoice, onDisconnected).
    if (WcThread.isStreaming() || (global.WcVoice && (WcVoice.active || WcVoice.connecting))) { WcThread.whenFree('profi-boxes', () => WcThread.paintProfiBoxes()); return; }
    if (state.conversationId !== data.chatKey) return;
    const r = data.chat
      ? await WcBus.call('WC_ADOPT_CONVERSATION', { id: data.chatKey, conversation: data.chat.conversation, money: data.chat.money, marks: data.chat.marks })
      : await WcBus.call('WC_LOAD_CONVERSATION', { id: state.conversationId });
    if (!r || !r.ok || profiChat !== chat || WcThread.isStreaming() || state.conversationId !== data.chatKey) return;
    const shown = new Set(WcThread.shownUids());
    const words = monitorWords(r.turns);
    const before = chat.words || new Map();
    const same = sameFeed(r.turns, shown, words, before);
    if (!moved && same && !(opts && opts.force)) { WcThread.whenFree('profi-boxes', () => WcThread.paintProfiBoxes()); return; }
    WcThread.whenFree('profi-chat', () => {
      if (profiChat !== chat || WcThread.isStreaming() || state.conversationId !== data.chatKey) return;
      chat.words = words;
      WcThread.repaintKeepingPlace(r.turns, { newsHead, incoming: incomingOpts(), follow: true });
      if (global.LexMotionWatch && global.LexMotionWatch.painted) global.LexMotionWatch.painted(data.chatKey, { again: true });
      embedWhoTell();
      followRunning();
      if (r.money && global.LexChatMoney) WcThread.paintMoney(global.LexChatMoney.normalize(r.money));
      restoreUnsent(r).catch((err) => console.warn('[wc] unsent:', err && err.message));
    });
  }

  // ── Folders of chats: Kolya, Other ────────────────────────────────────────
  // The list of a folder is lex-folders.js; a chat of it is drawn by the order chat object of
  // lex-profi.js (createChat with folder): the person's messages from every messenger, Gennady's,
  // the marks of the messengers, files, and the assistant in correspondence: Send gives the text to the
  // database, which sends it where the person wrote last (the edge function folder-send). A
  // chat of a group is the same. The chat lives in the same place as an order chat (profiChat).
  function buildFolder(id) {
    return global.LexFolders.createSection({
      folder: SECTIONS[id].folder,
      title: SECTIONS[id].title,
      signals: echoFree,
      rpc: newsRpc,
      limit: (key) => WcHistory.folderLimit(key),
      openChat: (key, wanted, held, keepIt) => openFolderChat(id, key, wanted, held, keepIt),
      onChange: (payload) => refreshFolderChat({ payload }),
      stands: chatStands,
      confirm: (title, text, o) => WcUI.confirm(title, text, o),
    });
  }
  function leaveFolderChat() {
    for (const s of Object.values(SECTIONS)) if (s.folder && s.live) s.live.unwatch();
  }
  // The pages of the chat of a folder up to a message older than what is read (a quote pressed, lex-profi.js openQuote):
  // read by lex_folder_turns_to, as a message found by the search of the board (embedFound) → true when it is there now.
  async function folderEarlierTo(chat, uid) {
    const key = chat && chat.data && chat.data.chatKey;
    if (!key || profiChat !== chat || !WcHistory.isFolderKey(key)) return false;
    if (WcThread.shownUids().includes(uid)) return true;
    let page = await WcHistory.pageTo(key, uid);
    if (page && page.lost && profiChat === chat) page = await WcHistory.pageTo(key, uid);
    if (!(page && page.found) || profiChat !== chat || state.conversationId !== key) return false;
    const pages = WcHistory.pageTurns(key);
    if (pages.turns.length) {
      if (chat.words) monitorWords(pages.turns).forEach((w, u) => chat.words.set(u, w));
      WcThread.addEarlier(pages.turns, { emEarlier: emEarlierOf({ folderMore: pages.more }) });
    }
    return true;
  }
  function makeFolderChat(sectionId, data, keepIt) {
    learnOwnerNames(data);
    const chat = global.LexProfi.createChat({
      folder: true,
      rpc: newsRpc,
      copy: copyText,
      ...keepsSends,
      redrawn: (node) => WcThread.paintPrice(node),
      putBack: putBackIntoField,
      // The chat of a person or a group talks with the assistant in correspondence: it opens in the view the server keeps
      // for it (`view` of folder_item).
      onClean: (on) => profiCleanChanged(chat, on),
      still: (fn, node) => (profiChat === chat ? WcThread.still(fn, node) : fn()),
      clean: !!(data && global.LexChatProfile && global.LexChatProfile.profileOf(data.chatKey, data).talk),
      sheet: (o) => WcUI.sheet('wc-msg-sheet', o.title, [o.body], o.onClose),
      showInChat: (uid, o) => WcThread.showTurn(uid, o),
      // A quote of a message older than what is read (lex-profi.js openQuote): the pages up to it, as a message found does.
      earlierTo: (uid) => folderEarlierTo(chat, uid),
      reply: (r) => setReply(r),
      // Ask Lex about a message or several (29.11.2026): the line over the field, the arrow sends a word to Lex.
      ask: (r) => askLexLine(r),
      // «Forward to…» of a message (zahod 3): its words and files into the draft of another chat, nothing sent.
      forward: (p, at) => forwardOut(p, at),
      replyQuote: () => (reply && reply.quoteUid) || null,
      replyPiece: () => pieceOf(reply),
      replyDone: () => { if (reply && reply.quoteUid) setReply(null); },
      // «Schedule…» pressed (lex-profi.js laterPress): the line over the field as it stood, and — refused — the words back.
      replyNow: () => reply,
      laterBack: (o) => laterBack(chat, o),
      // The field a press held (wc-composer.js 'held'): back on the field as it was (Edit of a text that did not go), or
      // its files out of the bucket once the text went without them (an order chat).
      fieldBack: (f) => { if (global.WcAttach) WcAttach.restore(f); },
      fieldDone: (f) => { if (global.WcAttach && typeof WcAttach.dropHeld === 'function') WcAttach.dropHeld(f); },
      edit: (e) => startEdit(e),
      editText: (uid, text, op) => editSentText(uid, text, op),
      react: (uid, emoji) => reactSent(uid, emoji),
      deleteSent: (uid, chatKey) => deleteSentMessage(uid, chatKey),
      notify: (text) => toast(text, { error: true }),
      reload: () => refreshFolderChat().catch((e) => console.warn('[wc] folder chat:', e && e.message)),
      // a press of a card the server took is drawn by the signal of its section (folders, profi), not a reading of its own
      follows: true,
      sendText: (text, quoteUid, opts) => sendToFolder(chat, text, quoteUid, opts && opts.at, opts && opts.files, opts && opts.pending, opts && opts.piece,
        opts && opts.field, opts && opts.began),
      // The door of the chat (LexDraftBox.door): its boxes and the held arrow go to the person by folder-send. A press of a
      // card that went is this window's own send (tellSent): the server's waves of it are read as one (SENT_QUIET_MS). A press
      // at a time is one write and one signal, no waves: the chat reads it at once (the card grey at ~0.2 s, budget card-schedule).
      // The send is this window's own from the press, as the field's (sendToFolderNow tells it before its write): the base's
      // first `folders` wave of it comes «at once» (the live journal of 04.12.2026) and may come before the answer — heard as
      // another's, it read the chat at once (16.12.2026: the budget card-send red now and then, folder_item 3; always with the
      // server's answer 150 ms late). A press that did not go gives the quiet back.
      folderSend: async (body) => {
        const now = !!(body && body.chatKey && !body.sendAt);
        const was = sentUntil;
        if (now) sentUntil = Math.max(sentUntil, Date.now() + OWN_MS);
        let out;
        try { out = await WcBus.call('WC_FOLDER_SEND', { body }); } catch (e) { if (now) sentUntil = was; throw e; }
        if (out && out.send && now) tellSent(String(body.chatKey), body.text);
        else if (now) sentUntil = was;
        return out;
      },
      // The agent «Кто это» (В7.50, В7.54): a link of Lex in its words or a line of its message opens that chat; a word
      // to the agent goes by send(), sendWhois.
      go: (place) => { openLexLink(place).catch((e) => console.warn('[wc] link of Lex:', e && e.message)); },
      // A task chat of an agent (board AgChat): its head opens the passport of the agent.
      agentPassport: (key) => openAgentPassport(key),
      // A chat of a person (its profile: `card: 'person'`): the head opens the card of the person (lex-person.js, В7.41),
      // the same door as an order chat's; a person deleted from Lex takes his chat off the list — the main page is shown.
      person: (body) => WcBus.call('WC_PERSON', { body }),
      // The card this device kept (lex-reads.js, `person_card`): it stands at once, the server's card takes its place.
      personKept: (key) => kept('person_card', { p_chat_key: key }),
      personChanged,
      onPersonGone: () => newConversation(),
      whoScreen: () => whoScreen(),
    });
    chat.folder = true;
    chat.sectionId = sectionId;
    chat.data = data;
    chat.keep = keepIt || null;
    return chat;
  }
  // A press on a chat of a folder: what the section holds (or this device kept) is on screen at once,
  // and the press then reads it and takes the moment of the visit; nothing held — one answer.
  // The section of the folder chat opened last (placeNow: the place the window comes back to).
  let folderOfChat = null;
  // back — the way back from the chat: the main page, or the folder of its agent (the section «Agents»).
  // want — a notification of a message (the uid of its turn): a copy without it is not drawn (openProfiOrder, FRESH_MAX_MS).
  async function openFolderChat(sectionId, key, wanted, heldNow, keepIt, backTo, want) {
    folderOfChat = { key, sectionId };
    const back = backTo || mainTarget();
    // A copy read before more came unread than it holds (read ahead with 80, the chat has 150 unread now) is not shown:
    // the chat opens at its first unread, and the copy would ask an earlier page beside the reading of its own.
    const short = (h) => {
      const c = h && h.chat && h.chat.conversation;
      return !!(c && c.more && Array.isArray(c.turns) && c.turns.length < WcHistory.folderLimit(key));
    };
    let held = short(heldNow) ? null : heldNow;
    if (!(held && held.chatKey && held.chat)) {
      const copy = await kept('folder_item', { p_chat_key: key });
      if (!wanted()) return;
      if (copy && copy.chatKey && copy.chat && !short(copy)) {
        held = copy;
        if (keepIt) keepIt(copy);
      }
    }
    if (want && held && held.chat && !holdsTurn(held, want)) {
      const copy = held === heldNow ? await kept('folder_item', { p_chat_key: key }).catch(() => null) : null;
      const got = holdsTurn(copy, want) && !short(copy) ? copy
        : await freshOrNull(() => newsRpc('folder_item', { p_chat_key: key, p_limit: WcHistory.folderLimit(key) }));
      if (!wanted()) return;
      if (got && got.chatKey && got.chat) {
        held = got;
        if (keepIt) keepIt(got);
      }
    }
    if (held && held.chatKey && held.chat) {
      const chat = makeFolderChat(sectionId, held, keepIt);
      chat.readAt = Date.now();   // its reading follows its opening at once (below): its tile shown does not read it too
      await WcBus.call('WC_PROFI_CHAT', { key: held.chatKey, modelId: held.modelId || null });
      await openConversation(held.chatKey, { profi: chat, back, wanted, loaded: held.chat });
      if (profiChat === chat) await refreshFolderChat({ look: true }).catch((e) => console.warn('[wc] folder chat:', e && e.message));
      return;
    }
    // Read only, the place of the chat empty with the ladder meanwhile; the visit is taken once it stands (takeVisitSoon).
    let data;
    standPressed(wanted);
    try { data = await newsRpc('folder_item', { p_chat_key: key, p_limit: WcHistory.folderLimit(key) }); } catch (e) { pressFailed(); throw e; }
    if (!wanted()) return;
    if (!data || !data.chatKey || !data.chat) { pressFailed(); toast('The chat did not open', { error: true }); return; }
    if (keepIt) keepIt(data);
    const chat = makeFolderChat(sectionId, data, keepIt);
    chat.readAt = Date.now();
    await WcBus.call('WC_PROFI_CHAT', { key: data.chatKey, modelId: data.modelId || null });
    await openConversation(data.chatKey, { profi: chat, back, wanted, loaded: data.chat });
  }
  // The database changed something: a message came, one changed (a reaction, an edit, its file), a
  // text went or did not. A signal about another chat is not read. take — the press that showed the
  // chat from what was held: it is read and the visit's moment taken.
  async function refreshFolderChat(opts) {
    const chat = profiChat;
    if (!chat || !chat.folder || !chat.data || !chat.data.chatKey) return;
    const told = opts && opts.payload && opts.payload.chatKey;
    if (told && told !== chat.data.chatKey) return;
    folderReadAt = Date.now();
    chat.readAt = folderReadAt;
    const look = !!(opts && opts.look);
    const take = !look && !!(opts && opts.take) && seenHere();
    const data = await newsRpc('folder_item', look ? { p_chat_key: chat.data.chatKey, p_limit: WcHistory.folderLimit(chat.data.chatKey) } : {
      p_chat_key: chat.data.chatKey, p_on_screen: take || onScreenNow(), p_take: take,
      p_limit: WcHistory.folderLimit(chat.data.chatKey),
    });
    if (!data || !data.chatKey || profiChat !== chat) return;
    await layFolderChat(chat, data, opts, take || look);
  }
  // The chat as it was just read, onto the feed: what differs changes, the rest stands (repaintKeepingPlace).
  // seen — the reading of an opening or of the chat coming on the screen: the moment of the last visit comes with it.
  async function layFolderChat(chat, data, opts, seen) {
    learnOwnerNames(data);
    if (chat.keep) chat.keep(data);
    if ((data.modelId || null) !== (chat.data.modelId || null)) {
      await WcBus.call('WC_PROFI_CHAT', { key: data.chatKey, modelId: data.modelId || null });
      refreshTextModelLabel();
    }
    let moved = false;
    if (seen && data.chat && visit && visit.key === data.chatKey && (data.chat.since || null) !== (visit.since || null)) {
      visit.since = data.chat.since || null;
      moved = true;
    }
    chat.data = data;
    if (followMoved(chat)) return;
    paintFieldProfile();
    paintProfiBar();
    paintProfiOutbox(chat);
    paintTaskStop();
    // An answer of the assistant being written: its bubble is not on the server yet, a redraw would take it off —
    // the boxes only; the chat is read again when the answer ends.
    if (WcThread.isStreaming()) { WcThread.paintProfiBoxes(); return; }
    if (!data.chat || state.conversationId !== data.chatKey) return;
    const r = await WcBus.call('WC_ADOPT_CONVERSATION', { id: data.chatKey, conversation: data.chat.conversation, money: data.chat.money, marks: data.chat.marks });
    if (!r || !r.ok || profiChat !== chat || WcThread.isStreaming() || state.conversationId !== data.chatKey) return;
    const shown = new Set(WcThread.shownUids());
    const words = monitorWords(r.turns);
    const before = chat.words || new Map();
    const same = sameFeed(r.turns, shown, words, before);
    // The prices stand under the answers and on top as the server has them (folder_item brings the money of the chat):
    // after a repaint, which draws the turns clean, and without one.
    const paintFolderMoney = () => { if (r.money && global.LexChatMoney) WcThread.paintMoney(global.LexChatMoney.normalize(r.money)); };
    if (!moved && same && !(opts && opts.force)) {
      WcThread.whenFree('profi-boxes', () => { WcThread.paintProfiBoxes(); paintFolderMoney(); });
      return;
    }
    WcThread.whenFree('profi-chat', () => {
      if (profiChat !== chat || state.conversationId !== data.chatKey) return;
      chat.words = words;
      WcThread.repaintKeepingPlace(WcHistory.earlierOf(data.chatKey, r.turns), { newsHead, incoming: incomingOpts(), emEarlier: emEarlierOf(r), follow: true });
      if (global.LexMotionWatch && global.LexMotionWatch.painted) global.LexMotionWatch.painted(data.chatKey, { again: true });
      embedWhoTell();
      followRunning();
      paintTaskStop();
      paintFolderMoney();
    });
  }
  // Send in a chat of a folder: the text goes to the database for the person (folder-send), which
  // sends it where he wrote last, or to the messenger of the message it answers; it stands under the
  // last message until it went. true — the server took it.
  // The held arrow of a chat of a folder: the text to the person or the group now, by the door of the chat
  // (LexDraftBox.door, folder-send): one number of the press for these words until the server answered them, so a press
  // that got no answer does not go twice. A refusal (a chat for reading only) says why. → true once the
  // server took the text (the field is cleared then).
  // at — a Date: the text waits in Lex for that time and leaves by itself (folder-send with sendAt); it stands at the end
  // of the chat as scheduled, with Cancel (lex-profi.js paintOutbox). files — the pictures and files of the field, in the
  // bucket already (WcAttach.forPerson): they go with the words (LexChatProfile.filesOf).
  // pending — the text and its files taken off the field at the press (WcAttach.takeForPerson, 27.11.2026): it stands
  // at the end of the chat at once (chat.localSend: the clock «In the queue»), its files upload, then it goes as any
  // text; a file that did not upload or a refusal of the server — not sent, under it Retry, Edit and Delete (В7.47).
  // piece — { text, offset }: the words of the quoted message the text answers (pieceOf); the messenger quotes them.
  // A text at a time the server refused or did not answer (lex-profi.js laterPress, 03.12.2026): its window has gone; the
  // same chat with an empty field and no line over it takes the words, the line of the Reply and the field's pictures and
  // files back as they stood at the press (o.field, WcAttach.snapshot: a picture as its preview, 04.12.2026), to be
  // changed or scheduled again; anything typed or attached since is never touched — then only the words why.
  function laterBack(chat, o) {
    const why = `Not sent. ${(o && o.why) || ''}`.trim();
    const attached = global.WcAttach && typeof WcAttach.count === 'function' ? WcAttach.count() : 0;
    // Nothing of the field is dropped here: no answer may still be a text the server took, with these files.
    if (profiChat !== chat || reply || WcComposer.text().trim() || attached) { toast(why, { error: true }); return; }
    WcComposer.setText(o.text || '');
    if (o.line) setReply(o.line);
    if (o.field && global.WcAttach) WcAttach.restore(o.field);
    WcComposer.focus();
    toast(why, { error: true });
  }

  // began — when he began to write it (LexDrafts.began), of a text that goes now: an answer of Lex that ended since then is not
  // read yet and stays in sight (chat_talk_began.sql). 0 — not known: told by the press.
  async function sendToFolder(chat, text, quoteUid, at, files, pending, piece, field, began) {
    const words = String(text || '').trim();
    // Files with no words go too (Gennady 02.12.2026): a message without a caption.
    const hasFiles = (Array.isArray(files) && files.length > 0) || !!(pending && Array.isArray(pending.list) && pending.list.length);
    if ((!words && !hasFiles) || !chat || !chat.data) return false;
    // Now (03.12.2026, «сообщение целиком»): every press — words, a reply, files, a forward — is its bubble at the end of
    // the chat at once, in its final look, and the words leave the field at once (a press that did not go has Edit, which
    // brings them back); the server and the files are waited for by the bubble, not by the field.
    if (!at && typeof chat.localSend === 'function') {
      const p = pending || { list: Array.isArray(files) ? files : [], files: [], done: async () => (Array.isArray(files) ? files : []) };
      sendToFolderNow(chat, words, quoteUid, p, piece, began).catch((e) => console.warn('[wc] folder send:', e && e.message));
      return true;
    }
    // At a time (03.12.2026, «отложенная сразу»): the window of the scheduled text stands at the end of the chat at the
    // press, the words leave the field and the line its place at once (lex-profi.js laterPress); the server is waited for
    // by the window.
    if (at && typeof chat.laterPress === 'function') {
      const recs = Array.isArray(files) ? files : [];
      chat.laterPress({ text: words, at, quoteUid, piece, files: recs, field: field || null,
        call: (op) => chat.door().direct(words, { op, quote: quoteUid || null, piece: piece || null, at, ...(recs.length ? { files: recs } : {}) }),
        taken: (r) => { if (r && r.test) toast('The folder is in the test mode: the text went to your test chat.'); } });
      return 'held';
    }
    let out;
    try {
      out = await chat.door().direct(words, { quote: quoteUid || null, piece: piece || null, at: at || null,
        ...(Array.isArray(files) && files.length ? { files } : {}) });
    } catch (err) {
      toast('Not sent. ' + ((err && err.message) || ''), { error: true });
      return false;
    }
    if (out && out.ok === false) {
      toast(out.text || 'Not sent.', { error: true });
      return false;
    }
    if (quoteUid && reply && reply.quoteUid === quoteUid) setReply(null);
    if (out && out.test) toast('The folder is in the test mode: the text went to your test chat.');
    refreshFolderChat().catch((e) => console.warn('[wc] folder chat:', e && e.message));
    if (!at && words) tellSent(chat.data.chatKey, words);
    return true;
  }

  const SHOWN_FRESH_MS = 1500;   // a chat read this long ago is fresh for its tile coming on the screen (embedShown)
  let folderReadAt = 0;      // the last reading of the open chat of a folder (refreshFolderChat)
  const SENT_LOOK_MS = 2500;
  async function sendToFolderNow(chat, words, quoteUid, pending, piece, began) {
    // The number of the press, made at the press: the bubble carries it, the server's row and the message it becomes carry
    // it too (send_turn_link.sql), so the message takes the bubble where it stands.
    const newOp = () => (global.LexDraftBox && LexDraftBox.newOp ? LexDraftBox.newOp() : `op-${Date.now().toString(36)}`);
    const local = chat.localSend({ op: newOp(), text: words, files: pending.list, quoteUid: quoteUid || null, quoteText: (piece && piece.text) || null, piece: piece || null, began });
    if (quoteUid && reply && reply.quoteUid === quoteUid) setReply(null);
    WcThread.scrollToEnd();
    if (words) tellSent(chat.data.chatKey, words);
    // refused — the server said no: Retry is another press with its own number; no answer — the same number again.
    const failed = (note, refused) => chat.localSet(local, {
      state: 'failed', note, refused: !!refused,
      onRetry: () => { chat.localSet(local, { state: 'queued', ...(refused ? { op: newOp() } : {}) }); return go(); },
      onEdit: () => {
        // Words typed in the field since stay (30.12.2026: they were written over without a word): the field says it is not
        // empty, the message stays where it is, and Edit works once the field is — as in the chat of an order and on the iPhone.
        if (!putBackIntoField(words)) return;
        chat.localDrop(local);
        WcAttach.putBack(pending.files);
        // its pictures too, as they stood in the field (their previews; 04.12.2026)
        if (Array.isArray(pending.pictures) && pending.pictures.length) WcAttach.restore({ images: pending.pictures });
      },
      onDelete: () => {
        chat.localDrop(local);
        for (const e of pending.files) if (e && e.rec && e.rec.path && global.LexFileAttach) LexFileAttach.webDrop(e.rec.path).catch(() => {});
      },
    });
    const go = async () => {
      let recs;
      try { recs = await pending.done(); } catch (err) { failed((err && err.message) || 'The file did not upload.'); return false; }
      if (recs.length) chat.localSet(local, { recs });   // they are in the bucket: the press is whole on the device
      let out;
      try {
        out = await chat.door().direct(words, { op: local.op, quote: quoteUid || null, piece: piece || null, began, ...(recs.length ? { files: recs } : {}) });
      } catch (err) {
        failed((err && err.message) || 'Try again.', false);
        return false;
      }
      if (out && out.ok === false) { failed(out.text || 'Try again.', true); return false; }
      if (out && out.test) toast('The folder is in the test mode: the text went to your test chat.');
      chat.localSet(local, { state: 'taken' });
      // The bubble stands taken; the chat reads itself at the waves of the base this text brings (sentWaves: when it lands,
      // at «delivered»). No wave in SENT_LOOK_MS (the channel down) — it reads itself then.
      const readAt = folderReadAt;
      setTimeout(() => { if (profiChat === chat && folderReadAt === readAt) refreshFolderChat().catch((e) => console.warn('[wc] folder chat:', e && e.message)); }, SENT_LOOK_MS);
      return true;
    };
    // The server took it and its queue could not send it (the row «failed»): Retry is the same press with a new number,
    // in the same bubble (lex-profi.js unsentPart).
    local.again = () => { chat.localSet(local, { state: 'queued', op: newOp() }); return go(); };
    return go();
  }

  // The voice message of the field (wc-composer.js hooks.voice): { key, can, head, label, icon } of the open chat.
  function voiceOfChat() {
    const chat = profiChat;
    const d = chat && chat.data;
    if (!d || !d.chatKey) return { key: state.conversationId || null, can: false };
    const quote = (reply && reply.quoteUid) || null;
    // A chat of a person in a folder, or an order chat of Profi.ru (14.12.2026: a chat of a client is a chat of a person):
    // where the answer goes decides (WcHistory.canSendVoice).
    const can = !!(global.WcHistory && typeof WcHistory.canSendVoice === 'function')
      && !(reply && reply.editUid) && !(quote && WHOIS_TURN.test(quote)) && WcHistory.canSendVoice(d, quote);
    const group = d.kind === 'group';
    const to = (can && WcHistory.voiceChannel(d, quote)) || '';
    const at = to && typeof chat.attachedAddress === 'function' ? chat.attachedAddress(to) : '';
    const place = (global.LexMessage && LexMessage.CHANNELS[to] && LexMessage.CHANNELS[to].name) || 'the messenger';
    return {
      key: d.chatKey,
      can,
      head: group ? `To the group ${d.title || d.client || ''}`.trim() + ': everyone in it will read this'
        : `To ${d.client || d.title || 'the person'}, without Lex`,
      label: group ? `Send voice to the ${place} group now` : `Send voice to ${at || place} now`,
      icon: (to && global.LexMessage && LexMessage.channel(to)) || 'send',
    };
  }
  // «Send voice to … now»: the recording stands at the end of the chat at once with the clock (chat.localSend, as a text
  // sent now), goes through folder-send (WcHistory.folderSendVoice: the upload, then the send), and the server's own row
  // takes its place. Not sent — the common part of a text not sent (В7.47): Retry sends the same press again (the opId and
  // the uploaded file of the failed try: no second upload, never twice), Delete drops it and its file.
  async function sendVoiceToFolder(chat, rec, quoteUid, piece) {
    if (!chat || !chat.data || !chat.data.chatKey || !rec || !rec.blob) return false;
    const key = chat.data.chatKey;
    const chip = { kind: 'voice', name: 'Voice message', mime: rec.blob.type || 'audio/webm', bytes: rec.blob.size, local: true };
    // An order chat (order_chat_media.sql): the bubble carries the number of its press from the start — the server's window
    // of this number ('profi:direct:<op>') takes its place, as with words sent now (lex-profi.js sendNow).
    const order = !chat.folder;
    let opId = order && global.LexTurnId && typeof global.LexTurnId.newOpId === 'function' ? global.LexTurnId.newOpId() : null;
    // The answer to a message began with its Reply, any other voice with its recording.
    const began = quoteUid && rec.fieldBegan ? Math.min(rec.began || Infinity, rec.fieldBegan) : rec.began || 0;
    const local = typeof chat.localSend === 'function' ? chat.localSend({ text: '', files: [chip],
      ...(opId ? { op: String(opId).toLowerCase() } : {}),
      quoteUid: quoteUid || null, quoteText: (piece && piece.text) || null, began }) : null;
    if (quoteUid && reply && reply.quoteUid === quoteUid) setReply(null);
    WcThread.scrollToEnd();
    let file = null;
    const failed = (note) => {
      if (!local) { toast('Not sent. ' + note, { error: true }); return; }
      chat.localSet(local, {
        state: 'failed', note,
        onRetry: () => { chat.localSet(local, { state: 'queued' }); return go(); },
        onDelete: () => {
          chat.localDrop(local);
          if (file && file.path && global.LexFileAttach) LexFileAttach.webDrop(file.path).catch(() => {});
        },
      });
    };
    const go = async () => {
      let out;
      try {
        out = await WcBus.call('WC_FOLDER_SEND_VOICE', {
          chatKey: key, blob: rec.blob, duration: rec.duration,
          opts: { ...(opId ? { opId } : {}), ...(file ? { file } : {}), ...(began ? { began } : {}), ...(quoteUid ? { quoteUid } : {}),
            ...(quoteUid && piece ? { quoteText: piece.text, ...(piece.offset !== null ? { quoteOffset: piece.offset } : {}) } : {}) },
        });
      } catch (err) {
        if (err && err.opId) opId = err.opId;
        if (err && err.file) file = err.file;
        failed((err && err.message) || 'Try again.');
        return false;
      }
      if (out && out.opId) opId = out.opId;
      if (out && out.file) file = out.file;
      if (out && out.send && out.send.test) toast('The folder is in the test mode: the voice message went to your test chat.');
      if (local) chat.localSet(local, { state: 'taken' });
      const again = order ? refreshProfiChat() : refreshFolderChat();
      Promise.resolve(again).catch((e) => console.warn('[wc] chat after a voice:', e && e.message));
      return true;
    };
    return go();
  }

  // ── The agent «Кто это» (19.11.2026, В7.50; no buttons since 21.11.2026, В7.54) ─────────────────────────
  // Gennady answers the agent in words, and the words go here — to the agent of that case (the edge function folder-whois),
  // never to the person and never to the assistant. No line stands over the field by itself (Gennady, 01.12.2026), and the
  // arrow with no line is always the assistant's, in the chat of a person and of a group alike (Gennady, 09.12.2026: a group
  // is a chat like a person's). Reply in the menu of a
  // message of the agent puts the line «Reply to Lex» (the same line as a Reply on a message, В7.26, kept in the draft the
  // same way), and the words answer that message.
  // The chat of a new person or of a group: the word goes by the chat (the base finds its case); a chat of a person or an
  // order chat, where an attach of the agent stands: the word goes with the turn it answers (`replyTo`).
  const WHOIS_TURN = /^profi:whois:[0-9]{1,18}$/;
  // uid — the message of the agent the words answer; r — the line over the field at the press (Reply in the menu), or null:
  // a refusal brings back what stood there, no more.
  async function sendWhois(chat, key, text, uid, r) {
    const words = String(text || '').trim();
    if (!words || !chat || !chat.data) return;
    // One word at a time: while a word of this chat is on its way a second press does nothing — its words stay in the field
    // (the press emptied it), the server never gets the same word twice from here.
    if (!chat.whoisSending(words, uid)) { giveBack(key, text, r); return; }
    // The word stands at the end of the chat now, «Sending…», and the line over the field goes with it; a refusal brings
    // both back (takeWordBack) and says why under the message it answered.
    if (reply && r && reply.quoteUid === r.quoteUid) setReply(null);
    WcThread.scrollToEnd();
    try {
      await WcBus.call('WC_FOLDER_WHOIS', { body: { chatKey: chat.data.chatKey, text: words, replyTo: uid,
        opId: global.LexFolders.newOpId() } });
    } catch (err) {
      const why = (err && err.message) || 'Try again.';
      // false — the chat drew the word already: it went, there is nothing to take back.
      if (chat.whoisRefused(why)) takeWordBack(key, text, r);
      else console.warn('[wc] word to Lex:', why);
      return;
    }
    // The server has the word: Lex thinks under it until the chat draws it.
    chat.whoisTaken();
    const again = chat.folder ? refreshFolderChat() : refreshProfiChat();
    Promise.resolve(again).catch((e) => console.warn('[wc] chat after a word to Lex:', e && e.message));
  }
  // The word the server refused goes back where it was typed: into the field of its chat, with the line Gennady had put over
  // it (none — no line), or into the draft of its chat when another one is on the screen now.
  function takeWordBack(key, text, r) {
    if (key !== fieldKey) { giveBack(key, text, r); return; }
    const cur = WcComposer.text();
    WcComposer.setText(cur.trim() ? `${text}\n${cur}` : text);
    if (r && !reply) setReply(r);
  }
  // A press on a link of Lex in the words of the question: lex://chat/<ref of a person> — his chat among the chats of a
  // folder; lex://order/<number> — the order chat of Profi.ru. The screen opens them as the press on a notification does.
  // This window's chat goes to a message and lights it (embedFound of a frame, revealMessage of a link): job { key, uid,
  // talk, words }; null — the words are lit no more.
  async function foundHere(job) {
    const mine = ++foundSeq;
    if (!global.WcFind) return;
    WcFind.mark(null);
    if (!job) return;
    // same — that chat stands; here — and this message is still the one asked for. A page that came is joined to the chat
    // whoever is asked for by then (its rows are the chat's already); only the jump and the light are this message's.
    const same = () => state.conversationId === job.key;
    const here = () => mine === foundSeq && same();
    const has = () => WcThread.shownUids().includes(job.uid);
    const frames = () => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); });
    const go = () => {
      const ok = WcThread.showTurn(job.uid, { reveal: true });
      if (ok) WcFind.mark(job);
      return ok;
    };
    // The feed of this chat stands (its copy, or the answer), after the frame that places it.
    for (let i = 0; i < 200 && !(here() && WcThread.shownUids().length); i += 1) {
      if (mine !== foundSeq) return;
      await new Promise((r) => { setTimeout(r, 50); });
    }
    await frames();
    if (mine !== foundSeq) return;
    if (!same() || !WcThread.shownUids().length) { toast('The chat did not load', { error: true }); return; }
    const asked = opening;
    const put = () => {
      const pages = WcHistory.pageTurns(job.key);
      if (!pages.turns.length) return;
      if (profiChat && profiChat.words) monitorWords(pages.turns).forEach((w, uid) => profiChat.words.set(uid, w));
      WcThread.addEarlier(pages.turns, { emEarlier: emEarlierOf({ folderMore: pages.more }) });
    };
    let paged = false;
    if (!has()) {
      let failed = false;
      try {
        if (WcHistory.isFolderKey(job.key)) {
          let page = await WcHistory.pageTo(job.key, job.uid);
          if (page && page.lost && here()) page = await WcHistory.pageTo(job.key, job.uid);
          paged = !!(page && page.found);
          if (paged && same()) put();
        // An order comes whole with its opening.
        } else await Promise.resolve(asked).catch(() => {});
      } catch (e) {
        console.warn('[wc] found:', e && e.message);
        failed = true;
      }
      if (!here()) return;
      if (failed) { toast('The message did not load', { error: true }); return; }
    }
    if (!has()) { toast('This message is not in the chat'); return; }
    let hand = false;
    const ears = new AbortController();
    const touched = () => { hand = true; ears.abort(); };
    for (const name of ['wheel', 'pointerdown', 'keydown', 'touchstart']) document.addEventListener(name, touched, { capture: true, passive: true, signal: ears.signal });
    go();
    // The readings that go with the opening (the chat's own, the tile coming on the screen) draw the feed again for a
    // while — one that began before the page came, without it: the message stands where it was put, unless the reader
    // moved it himself.
    const turns = document.getElementById('wc-turns');
    let tries = 0;
    let busy = false;
    const over = () => { watch.disconnect(); ears.abort(); };
    const check = async () => {
      if (busy) return;
      busy = true;
      await frames();
      busy = false;
      if (!here()) { over(); return; }
      if (!has() && paged) put();
      if (hand || tries > 5 || !has()) return;
      const th = document.getElementById('wc-thread').getBoundingClientRect();
      const n = [...turns.querySelectorAll(':scope > .wc-turn[data-uid]')].find((x) => x.dataset.uid === job.uid);
      const b = n && n.getBoundingClientRect();
      if (!b || !b.height || b.bottom < th.top + 20 || b.top > th.bottom - 20) { tries += 1; go(); }
    };
    const watch = new MutationObserver(check);
    watch.observe(turns, { childList: true });
    setTimeout(over, FOUND_WATCH_MS);
  }
  // A link to a thing of Lex pressed in the words of a chat (lex-markdown.js → global.__lexGo; Gennady 08.12.2026, «ссылки на
  // всё», docs/spec/20-chat.md «Ссылка на вещь Lex»), or the address the page was opened at (?go=…, openGoOfAddress).
  // place — '<kind>/<id>' (lex-links.js go): chat, order, agent, doc, folder, space; msg — a message of the chat. Every
  // thing opens by the one way in of what comes from outside (openFromNotification → wc-board-open.js outside): on the
  // screen — lit, else beside; a message — its chat stands on it, lit (revealMessage). A window of one space never shows
  // another space: the link goes to the window that does (o.here — another window sent it here: never sent on).
  // The screens a link names (place/<key>, LexLinks.SCREENS), each as what comes from outside names it: the one way in
  // (openFromNotification) lays it on the board, in a narrow window, in the main window from a window of a space.
  const LINK_SCREENS = {
    orders: () => ({ kind: 'profi_order' }),
    'profi-agent': () => ({ kind: 'profi_alert' }),
    'profi-settings': () => ({ kind: 'screen', section: 'profi', at: 'settings' }),
    calendar: () => ({ kind: 'calendar_screen', start: Date.now() }),
    shopping: () => ({ kind: 'screen', section: 'shopping' }),
    questions: () => ({ kind: 'em_question', chatKey: '__lex_em_question__' }),
    settings: null,   // a sheet over what stands: openSettings
  };
  async function openLexLink(place, msg, o) {
    const m = /^(chat|order|agent|doc|folder|space|place)\/(.{1,200})$/.exec(String(place || ''));
    if (!m) return;
    const kind = m[1] === 'place' ? 'space' : m[1];
    const id = m[2];
    // Pressed in a tile: the board opens it (its own tile stays as it stands).
    if (embed && embed.link && embed.link(global, place, msg)) return;
    const how = { here: !!(o && o.here), link: { place, msg: msg || null } };
    if (m[1] === 'place' && Object.prototype.hasOwnProperty.call(LINK_SCREENS, id)) {
      if (id === 'settings') { openSettings(); return; }
      await openFromNotification(LINK_SCREENS[id](), how);
      return;
    }
    // An order: «order/<number>», or its chat as the journal of the base names it («chat/o:<number>»). The key of an order
    // chat ends in the number of its session, not of the order (openPlace): «chat/__lex_profi__…» names no order.
    const orderOf = kind === 'order' ? id : (/^o:([0-9]{1,18})$/.exec(id) || [])[1];
    if (orderOf) {
      if (await openFromNotification({ kind: 'profi_message', chatKey: `__lex_profi__${orderOf}`, order: orderOf }, how)) return;
      const key = String(state.conversationId || '');
      if (msg && key.startsWith('__lex_profi__') && profiChat && String(profiChat.order) === String(orderOf)) await revealMessage(key, msg);
      return;
    }
    if (kind === 'chat' && id.startsWith('__lex_profi__')) { toast('This chat is not in Lex.', { error: true }); return; }
    if (kind === 'chat') {
      const lex = await chatOfLink(id);
      if (!lex) return;
      if (await openFromNotification(lex, how)) return;
      if (msg) await revealMessage(lex.chatKey, msg);
      return;
    }
    if (kind === 'agent') {
      const live = ensureSection('agents');
      let a = live.agentNamed ? live.agentNamed(id) : live.agent(id);
      if (!a) {
        await live.readList().catch((e) => console.warn('[wc] agents:', e && e.message));
        a = live.agentNamed ? live.agentNamed(id) : live.agent(id);
      }
      if (!a) { toast('This agent is not in Lex.', { error: true }); return; }
      await openFromNotification({ kind: 'agent_screen', agent: a.key }, how);
      return;
    }
    if (kind === 'doc') { await openFromNotification({ kind: 'doc_page', page: id }, how); return; }
    if (kind === 'folder') {
      if (!SECTIONS[`folder:${id}`]) await Promise.race([sectionsKnownPromise, new Promise((resolve) => setTimeout(resolve, 6000))]);
      if (!SECTIONS[`folder:${id}`]) { toast('This folder is not in Lex.', { error: true }); return; }
      await openFromNotification({ kind: 'folder_list', folder: id }, how);
      return;
    }
    // A place: its blocks on the screen (a window without the blocks has no places). The list of the places is known first
    // (the address of the start comes before it: the Mac app opens a remembered window of a place so, `?go=place/<key>`).
    if (spacesReg && !spacesReg.ready) await Promise.race([spacesReg.load(), new Promise((resolve) => setTimeout(resolve, 6000))]);
    askedPlace = id;
    if (!spaceLives(id)) { toast('This place is not in Lex.', { error: true }); return; }
    if (soloSpace && id !== soloSpace) {
      shellAsk = { lex: null, said: true, here: how.here, link: how.link };
      if (!toMain()) toast('This window shows its own space only.', { error: true });
      return;
    }
    // a narrow window opens what the place shows, on the whole screen — as its entry in the drawer (QA of train 84:
    // ?go=place/wait at 1000 said «Places stand on a wide window.»)
    if (!(boardWindow && panelMq.matches)) { if (boardWindow && !embed) { openPlaceNarrow(id).catch(() => null); return; } toast('Places stand on a wide window.', { error: true }); return; }
    if (sectionOn || mode !== 'today') await ontoBoard(() => true);
    goSpace(id);
  }
  // The chat a link names, as a notification names it; null — none (said).
  async function chatOfLink(ref) {
    // A task chat of an agent (a:<agent>-<n>): found among the chats of that agent, opened over its folder.
    const task = /^a:([a-z0-9-]{1,40})-[0-9]{1,18}$/.exec(ref);
    if (task) {
      // its archive too (chat_archive.sql): an archived task chat opens all the same
      const [chats, arch] = await Promise.all([newsRpc('lex_agent_chats', { p_agent: task[1] }),
        newsRpc('lex_agent_archived', { p_agent: task[1] }).catch(() => null)]);
      const c = [...(Array.isArray(chats) ? chats : []), ...(Array.isArray(arch) ? arch : [])].find((x) => x && x.ref === ref);
      if (!c || !c.chatKey) { toast('This chat is not in Lex.', { error: true }); return null; }
      return { kind: 'folder_message', chatKey: c.chatKey, agent: task[1] };
    }
    // A person, a group, a chat of a person not recognized yet (p:…, g:…, n:…): his chat of the folders; a client of
    // Profi.ru lives in the chat of his order — the server gives his latest one (folder_chat_by_ref_order.sql).
    if (/^[pgn]:/.test(ref)) {
      const found = await newsRpc('folder_chat_by_ref', { p_ref: ref });
      if (!found || !found.chatKey) { toast('This person has no chat in Lex.', { error: true }); return null; }
      if (found.order) return placeOfMoved(found);
      return { kind: 'folder_message', chatKey: found.chatKey, folder: found.folder || '' };
    }
    // A chat of a folder by its key (__lex_folder__…): the chat of its folder, as a press on its line of «All» opens it — the
    // folder from that line at once, else the server's word where the chat lies now (folder_chat_live). Never a chat of Lex by
    // its key: it stood with no name and no face, the person's words as one's own (15.12.2026, as on the iPhone).
    if (WcHistory.isFolderKey(ref)) {
      const line = rowLine({ chatKey: ref });
      if (line && line.folder) return { kind: 'folder_message', chatKey: ref, folder: String(line.folder) };
      const now = placeOfMoved(await newsRpc('folder_chat_live', { p_chat_key: ref }).catch(() => null));
      if (now) return now;
    }
    // Any other key of a chat of Lex (a chat of Lex, a feed, a chat of the folders in no folder).
    return { chatKey: ref };
  }
  // The message of a link in its chat, once the chat stands: scrolled to the middle of the chat and lit (WcThread.showTurn,
  // the way of a message the search found). msg — the number of the event of the base (asked of the server: message-at),
  // the key of its line in the journal, or the uid of the message itself.
  async function revealMessage(key, msg) {
    let uid = String(msg || '');
    if (!key || !uid) return;
    if (/^[0-9]{1,18}$/.test(uid)) {
      try {
        const at = await WcBus.call('WC_MESSAGE_AT', { event: uid, chatKey: key });
        uid = at && at.uid ? String(at.uid) : '';
      } catch (e) { toast((e && e.message) || 'The message did not open.', { error: true }); return; }
      if (!uid) return;
    } else if (!uid.startsWith('profi:') && uid.indexOf(':') > 0) uid = `profi:${uid}`;
    const job = { key, uid, words: null };
    // On the board the chat stands in the frame of a tile: that frame goes to it once its chat stands (wc-board-live.js find).
    if (boardLive && boardOn()) {
      for (const end = Date.now() + 8000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
        const there = [];
        boardLive.each((f) => { if (f && f.slot && (f.stands === key || f.key === key)) there.push(f.slot); });
        if (there.length) { for (const slot of there) boardLive.find(slot, Object.assign({}, job)); return; }
      }
    }
    await foundHere(job);
  }
  // The hook of lex-markdown.js: a press on a link to a thing of Lex in any chat of this window.
  global.__lexGo = (place, msg) => { pressLexLink(place, msg).catch((e) => console.warn('[wc] link of Lex:', e && e.message)); };
  // The press of a link of Lex in this window opens it in place (openLexLink). When the place on the screen changed, the
  // place left goes on the stack of links and on the history of the browser (Gennady 14.12.2026; docs/spec/20-chat.md,
  // «Переход внутри Lex»): Back of the browser — and «‹», which goes by the same step — opens that place again, as the
  // swipe back of the iPhone does (ChatRoot+Push.swift). On the board the window keeps its place (the block lit, the window
  // of Lex in the corner with its own «‹»): no step of the history.
  const linkTrail = [];
  async function pressLexLink(place, msg) {
    const before = hereTarget();
    const key = state.conversationId;
    const sec = sectionOn;
    await openLexLink(place, msg);
    // The chat of a link stands a moment after the opening has begun (its read): the place is asked until it changed.
    const moved = () => state.conversationId !== key || sectionOn !== sec;
    for (const end = Date.now() + 3000; before && !moved() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 50));
    if (!before || (state.conversationId === key && sectionOn === sec)) return;
    linkTrail.push(before);
    try { global.history.pushState({ lexTrail: linkTrail.length }, ''); } catch (_) { linkTrail.pop(); return; }
    sectionBack.cameFrom(before);
  }
  // A step of the history back: the places of the links past it, the top one opened again; «‹» then leads to the one under it.
  global.addEventListener('popstate', (e) => {
    const want = (e && e.state && typeof e.state.lexTrail === 'number') ? e.state.lexTrail : 0;
    if (linkTrail.length <= want) return;
    while (linkTrail.length > want + 1) linkTrail.pop();
    const to = linkTrail.pop();
    Promise.resolve(to.go()).then(() => { if (linkTrail.length) sectionBack.cameFrom(linkTrail[linkTrail.length - 1]); })
      .catch((err) => console.warn('[wc] back by the history:', err && err.message));
  });
  // «‹» of a place a link opened goes back by the history, so that the history and the screen stay one.
  const backByTrail = () => {
    if (linkTrail.length && sectionBack.target === linkTrail[linkTrail.length - 1]) { global.history.back(); return true; }
    return false;
  };
  // The page opened at an address of a thing (https://lex-me.club/app/?go=…, from outside Lex): it opens once the page
  // stands, and the address is the page's own again (a reload does not open it twice).
  function openGoOfAddress() {
    if (embed || soloWin || !global.LexLinks || typeof global.LexLinks.go !== 'function') return;
    const search = String(global.location.search || '');
    if (!/[?&]go=/.test(search)) return;
    const go = global.LexLinks.go(`https://lex-me.club/app/${search}`);
    try {
      const u = new URL(global.location.href);
      u.searchParams.delete('go');
      u.searchParams.delete('msg');
      global.history.replaceState(global.history.state, '', u.pathname + (u.searchParams.toString() ? `?${u.searchParams}` : '') + u.hash);
    } catch (_) { /* the address stays */ }
    if (go) openLexLink(go.place, go.msg).catch((e) => console.warn('[wc] link of Lex:', e && e.message));
  }

  // ── The section «Agents» (21.11.2026, wc-agents.js) ───────────────────────────────────────────────────
  // A folder for every agent of the base, a chat for every task of the agent. A task chat is a chat of a folder
  // (folder_item, kind 'agent'): its words are drawn as the turns of the branch (origin agent_word, before it folder_whois) — the agent's words as the
  // word of Lex (В7.50) without buttons, Gennady's as his grey word to Lex, the system's as a plate. The chat is an ordinary
  // chat of Lex with that agent inside (30.11.2026): its arrow, stream, Stop, pictures and files are the common ones, and
  // what the field offers is its profile.
  // The arrow of the chat leads to the folder of its agent, the arrow of the folder to the list of the agents.
  const isAgentChat = (chat) => !!(chat && chat.folder && chat.data && global.LexChatProfile
    && global.LexChatProfile.kindOf(chat.data.chatKey, chat.data) === 'agent');
  // The agent of a task chat (folder_open `agent`: { key, name, state, opened_by, n }).
  const agentKeyOf = (chat) => (isAgentChat(chat) && chat.data.agent && chat.data.agent.key) || '';
  const agentsCall = (body) => WcBus.call('WC_FOLDER_AGENTS', { body: body || null });
  function buildAgents() {
    return sectionMake.build('agents', {
      page: true,
      back: sectionBack,
      openChat: ({ agent, chatKey, wanted }) => openAgentChat(agent, chatKey, wanted),
      newChat: ({ agent, run }) => { askAboutRun(agent, run).catch((e) => console.warn('[wc] ask about a run:', e && e.message)); },
      chatOpen: () => !!(profiChat && profiChat.sectionId === 'agents'),
      openKey: () => (isAgentChat(profiChat) && profiChat.data.chatKey) || null,
      // A screen of the section Profi.ru from the screens of Агент Профи (a report of Today: at 'report', name — which),
      // the arrow back to the agent.
      openProfi: (at, name) => { profiOut = sectionTarget('agents'); showSection('profi', { enter: (l) => l.enter(at || 'feed', name || null) }).catch((e) => console.warn('[wc] profi:', e && e.message)); },
      onScreen: (id, agent) => agentsScreen(id, agent),
      wide: () => splitOn,
      onChange: (payload) => refreshFolderChat({ payload }),
    });
  }
  // ── The folder beside the chat (boards AgF2Wide, Comp2Agent, Comp2Wide, 22.11.2026) ─────────────────────────────
  // The screens of an agent have no field: the capsule «New chat» stands at the bottom right and begins a chat with that
  // agent when the words are sent (openQuick → quickCommit → newAgentChat). On a window from SPLIT_WIDE the screens of an
  // agent stand on the left, 440; on the right — the chat picked in the folder, with its own field, or, while none is
  // picked, an empty place with the mark of Lex and the capsule at its bottom right (no chat is made before a word goes);
  // «Activity» puts the journal there. The arrow leads the folder back to the list.
  // 1024 of the content and the rail's 74 (the rail stands on every window from 1100).
  const SPLIT_WIDE = '(min-width: 1098px)';
  // A window of one block has no folder beside it, however wide.
  const wideMq = global.matchMedia && !soloWin ? global.matchMedia(SPLIT_WIDE) : { matches: false, addEventListener() {} };
  wideMq.addEventListener('change', () => paintHome());
  let splitOn = false;
  // One row on a screen of the section (В7.18, boards AgF2HeadA, AgF2Log, AgF2Wide): the centred head of the screen stands
  // in the bar of the window, the arrow in its empty left slot; the window's own buttons (the pencil of a new chat) are
  // not on the screens of the agents.
  function paintAgentsBar() {
    const main = document.querySelector('.wc-main');
    if (!main) return;
    const live = SECTIONS.agents && SECTIONS.agents.live;
    const on = sectionOn === 'agents' || splitOn;
    main.classList.toggle('is-agents-on', on);
    main.classList.toggle('is-agents-head', on && !!live && live.screen !== 'home');
  }
  function agentsScreen(id, agent) {
    const main = document.querySelector('.wc-main');
    const live = SECTIONS.agents.live;
    paintAgentsBar();
    unsentAll();   // what did not go to this agent: its capsule opens «New chat» with it (openQuick)
    // The capsule follows the screen: on every screen of the section, for the agent of the screen.
    paintCapsule();
    if (id === 'log-aside') {
      main.classList.add('is-agents-log');
      if (live && live.aside && !live.aside.isConnected) main.appendChild(live.aside);
      // A chat on the right gives its place to the journal: the folder stands as the section again, with the capsule
      // (no chat is made under the journal).
      if (!sectionOn) showSection('agents', { back: true }).catch((e) => console.warn('[wc] agents:', e && e.message));
      return;
    }
    if (sectionOn === 'agents') {
      // A screen of the section has no field; the field over the dimming keeps the agent's draft while it stands.
      if (!quick) takeField(null);
      paintHome();
      return;
    }
    // The folder beside a chat went back to the list: the section stands alone again.
    if (splitOn && id === 'home') { showSection('agents', { back: true }).catch((e) => console.warn('[wc] agents:', e && e.message)); return; }
    paintHome();
  }
  // Asked from applyHome: every change of what the screen holds paints the split again. Two ways of it: a chat of the
  // agent on the right (the section has left, the folder stays on the left), or the section itself on a screen of an
  // agent with the right empty (the capsule stands there).
  function paintSplit() {
    const main = document.querySelector('.wc-main');
    const host = document.getElementById('wc-section-host');
    const live = SECTIONS.agents && SECTIONS.agents.live;
    let chat = false;
    let blank = false;
    if (wideMq.matches && live && live.screen !== 'home' && live.currentAgent()) {
      if (!sectionOn && isAgentChat(profiChat) && splitWanted) chat = live.currentAgent().key === agentKeyOf(profiChat);
      else if (sectionOn === 'agents') blank = true;
    }
    const on = chat || blank;
    if (!main || !host) return;
    main.classList.toggle('is-agents-split', on);
    main.classList.toggle('is-agents-blank', blank);
    if (blank) live.pick(null);
    if (chat) {
      host.hidden = false;
      for (const el of host.children) el.hidden = el !== live.el;
      entries.setActive('agents');
      live.pick((profiChat.data && profiChat.data.chatKey) || null);
      // The arrow acts on the folder (to the list), or on a passport over it.
      live.arrow();
      // The section stopped following the server when it left (leaveSection): the folder beside the chat follows it again.
      live.watch();
    } else if (splitOn && !on) {
      if (!sectionOn) host.hidden = true;
      if (live) { live.closeAside(); live.pick(null); }
      main.classList.remove('is-agents-log');
      // The window narrowed under a task chat: the folder beside it has gone, and the arrow it held (the folder to the
      // list) acts on nothing on the screen. The chat takes its own way back again, to the folder of its agent.
      const key = splitWanted && !sectionOn && isAgentChat(profiChat) ? agentKeyOf(profiChat) : null;
      if (key) sectionBack.cameFrom(agentTarget((live && live.agent(key)) || { key, name: (profiChat.data.agent && profiChat.data.agent.name) || key }));
    }
    if (!on || !live || live.aside.hidden) main.classList.remove('is-agents-log');
    splitOn = on;
    paintAgentsBar();
  }
  // The bubble at a line of the journal (board AgAskRun): a new empty chat of the agent, the quote of the line over the
  // field (В7.26: «Log · HH:MM» and what the agent did, the cross); the first word goes with the id of the line (op chat, run).
  async function askAboutRun(agent, run) {
    const live = SECTIONS.agents.live;
    if (live) live.closeAside();
    await newAgentChat(agent);
    const d = new Date(run.at);
    const hhmm = Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    setReply({ run: run.id, head: `Log${hhmm ? ` · ${hhmm}` : ''}`, text: run.title || '' });
  }
  function buildShopping() { return sectionMake.build('shopping', { page: true, back: sectionBack }); }
  function buildDocs() { return sectionMake.build('docs', { page: true, back: sectionBack, paintBar: () => paintPlaceBar() }); }
  const agentTarget = (agent) => ({ title: agent.name || 'Agents', go: () => showSection('agents', { back: true }) });
  // A task chat opened: as a chat of a folder, the arrow to the folder of the agent. Read is his first action in it (answerRead).
  async function openAgentChat(agent, chatKey, wanted) {
    splitWanted = true;
    railRoom = 'agents';
    const live = SECTIONS.agents.live;
    if (live) live.closeAside();
    await openFolderChat('agents', chatKey, wanted || (() => true), null, null, agentTarget(agent));
  }
  // A press on the head of a task chat: the passport of its agent, over its folder. A wide window keeps the chat on the
  // right and puts the passport in the place of the folder; a narrow one shows the section.
  function openAgentPassport(key) {
    const live = ensureSection('agents');
    if (splitOn) { live.passport(key); return; }
    showSection('agents', { back: true, enter: (l) => l.passport(key) }).catch((e) => console.warn('[wc] passport:', e && e.message));
  }
  // Instruction or Memory pressed in the passport of an agent on the board: the section on that screen of the agent.
  function openAgentGo(key, what) {
    showSection('agents', { back: true, enter: (l) => l.go(key, what) }).catch((e) => console.warn('[wc] agent:', e && e.message));
  }
  // A notification, a link, the place the Mac app comes back to: the section stands on the agent's own main screen
  // (Scribe: its history), else on its folder; the chat opens over it.
  async function openAgentFrom(agentKey, chatKey, wanted) {
    const agent = await ensureSection('agents').enter(agentKey);
    if (wanted && !wanted()) return;
    await openAgentChat(agent, chatKey, wanted);
  }
  // A new chat with an agent (22.11.2026: a question about a line of its journal, the words sent from the capsule «New
  // chat» on its screens): an empty chat of that agent («New chat», the agent's name under it) with the field; the first
  // word makes the chat (openAgentTask), and this screen becomes it. Its words wait in a draft of their own.
  const agentDraftKey = (key) => `${EMBED_AGENT_NEW}${key}`;
  // …in a tile of the board (wc-board-chat.js newAgentRef): the same empty chat; the page that holds the tile says the line
  // of the journal it is about, if any.
  async function newAgentTile(key) {
    const live = ensureSection('agents');
    if (!live.agent(key)) await live.readList().catch((e) => console.warn('[wc] agents:', e && e.message));
    const agent = live.agent(key) || { key, name: key };
    const ref = embed && embed.refOf ? embed.refOf(global) : null;
    const run = ref && ref.chatKey === agentDraftKey(key) ? ref.run : null;
    await (run ? askAboutRun(agent, run) : newAgentChat(agent));
  }
  async function newAgentChat(agent) {
    const P = global.LexChatProfile;
    const live = SECTIONS.agents.live;
    if (live) live.closeAside();
    if (WcThread.isStreaming()) leaveStream();
    await endVoiceOnLeave('open-chat');
    stopSectionOpening();
    // The profile is the agent's own (profileOfAgent): the chat has no key yet, and a kind from a key would be the main chat.
    const chat = makeFolderChat('agents', {
      kind: 'agent', chatKey: null, title: 'New chat', client: 'New chat', send: false,
      profile: P ? P.profileOfAgent(agent) : { kind: 'agent' },
      agent: { key: agent.key, name: agent.name || agent.key }, looks: {}, sends: [], channels: {},
    }, null);
    takeField(agentDraftKey(agent.key));
    leaveSection();
    endVisit();
    state.conversationId = null;
    modelAwaited = null;
    WcThread.clear();
    resetMoney();
    paintNewsBar(null);
    WcSidebar.setActive(null);
    WcHeader.setTitle('');
    sectionBack.cameFrom(agentTarget(agent));
    enterProfiChat(chat);
    // Claude Code is started for the agent while the first words are written (wc-backend.js ccPrepare).
    WcBus.call('WC_AGENT_NEW', { key: agentDraftKey(agent.key) }).catch(() => {}).then(() => refreshTextModelLabel());
    syncAttachment();
    paintAddressee();
    paintHome();
    WcSidebar.close();
    WcComposer.focus({ raiseKeyboard: true });
    // Its first words that did not go before.
    restoreUnsent({ turns: [] }, chat).catch((err) => console.warn('[wc] unsent:', err && err.message));
  }
  // The chat of an agent's task that has no key yet («New chat»): the base opens it when its first words go (folder-agents,
  // op open; the number of the press — a repeat opens the same chat; run — the line of the journal it is about), and the
  // screen becomes that chat, the arrow still to the folder. → its key. wanted() false by then — Stop was pressed: «New
  // chat» stays what it was (Retry of the message opens the same chat by the same number).
  async function openAgentTask(chat, draft, opId, run, wanted) {
    if (chat.data.chatKey) return chat.data.chatKey;
    const out = await agentsCall({ op: 'open', agent: chat.data.agent.key, opId, ...(run ? { run } : {}) });
    if (wanted && !wanted()) return null;
    const key = out && typeof out.chatKey === 'string' ? out.chatKey : '';
    if (!key) throw new Error('The chat did not open.');
    chat.data = Object.assign({}, chat.data, { chatKey: key, ref: out.ref || null });
    adoptFieldKey(key, draft);
    if (profiChat !== chat) return key;
    state.conversationId = key;
    folderOfChat = { key, sectionId: 'agents' };
    // What did not go from «New chat» and stands on this screen is this chat's now.
    adoptUnsent(draft, key);
    // The sending side: this chat is open, and nothing is in it yet.
    await WcBus.call('WC_PROFI_CHAT', { key, modelId: null });
    await WcBus.call('WC_ADOPT_CONVERSATION', { id: key, conversation: { turns: [] }, born: true });
    if (profiChat !== chat) return key;
    refreshTextModelLabel();
    splitWanted = true;
    railRoom = 'agents';
    if (boardChat) boardChat.adopt(key);
    WcSidebar.setActive(key);
    paintProfiBar();
    paintHome();
    agentRead(key);
    return key;
  }
  // The opening of the chat for a message on its way: Stop meanwhile keeps the message from going (nothing reached the
  // model) — it stays not sent, as a message that waits for its files. → the key, or null after Stop.
  async function openForTurn(requestId, turn, chat, draft, opId, run) {
    let stopped = false;
    let wake = null;
    const stop = new Promise((r) => { wake = r; });
    queuedSends.set(requestId, { turn, chatKey: null, stop: () => { stopped = true; wake(); } });
    const opening = openAgentTask(chat, draft, opId, run, () => !stopped);
    opening.catch(() => {});   // after Stop its refusal is nobody's
    let key = null;
    try { key = await Promise.race([opening, stop.then(() => null)]); } finally { queuedSends.delete(requestId); }
    if (!stopped) return key;
    // Stop came as the chat opened: the message is not sent in it.
    const it = outbox.get(requestId);
    if (it && chat.data.chatKey) it[it.node ? 'homeKey' : 'chatKey'] = chat.data.chatKey;
    notGone(requestId, turn, QUEUE_STOPPED_NOTE);
    return null;
  }
  // ── One Stop (lex-stop.js; docs/spec/21-chat-canvas.md, «Стоп») ───────────────────────────────────────────────────
  // The round button of the field stops the answer of the model (turn), in the chat of an agent as anywhere; while no answer
  // is written and a development task runs in the chat, it is that task's Stop (task), as the one under its row
  // (LexMessage.taskStop) — through the same controller. One refusal for all: «Not stopped. <why>».
  const stops = global.LexStop.create({
    doors: {
      turn: () => stopStream(),
      // lex_dev_stop (dev_tasks.sql): the row says «остановлено» by itself through the feed.
      task: (task) => WcHistory.rpc('lex_dev_stop', { p_task: task }),
    },
  });
  let taskStopId = null;   // the development task whose Stop the button shows (LexStop.idOf)
  function paintTaskStop() {
    const task = WcThread.runningDevTask();
    const who = global.LexStop.fieldWho({ answering: !!state.requestId, task });
    if (who === 'turn') { taskStopId = null; return; }   // the answer's own Stop holds the button
    const id = who === 'task' ? global.LexStop.idOf('task', task) : null;
    if (!id && !taskStopId) return;
    taskStopId = id;
    WcComposer.setStreaming(!!id, id || undefined);
  }
  // The round button of the field pressed while it is Stop: its number says whose (LexStop.parse).
  function stopFromField(id) {
    const { who, key } = global.LexStop.parse(id);
    if (who === 'task' && String(WcThread.runningDevTask()) !== key) return;
    stops.stop(who, who === 'task' ? Number(key) : key).catch((err) => toast(global.LexStop.refusal(err), { error: true }));
  }

  // A chat left open behind other windows: what came for it meanwhile waits with its section's follower and is read once
  // when the window is seen again (unseen, seenAgain above) — a chat nothing came for is not read (before 04.12.2026 every
  // frame of the board, the ones off the screen too, read its chat at every return to the app: ten chats — ten readings
  // under the first press).

  // opts.typing — the person pressed «New chat» to write: the field takes the cursor and the keyboard rises. The main
  // page shows the chats of people, and none of the other ways to it (the start, a chat deleted, the arrow back) raises
  // a keyboard over them. «New chat» also puts the main page on «All» at its top (Gennady, 20.11.2026); the arrow back
  // keeps the tab it left.
  async function newConversation(opts) {
    // opts.stay — the field over a dimmed screen makes the new chat ready under it: the section on the screen stays.
    const stay = !!(opts && opts.stay);
    if (opts && opts.typing && !stay && !embed) homeToAll();
    // A new chat of Lex stands in Flow: a section of the rail gives the place back.
    if (!stay) { railRoom = null; splitWanted = false; }
    if (WcThread.isStreaming()) leaveStream();
    refreshPublished();
    // «Новая беседа» — уход из прежней: голос гасим до сброса состояния (то же
    // решение, что в openConversation). Карандаш во время звонка спрятан, но
    // сюда же ведёт удаление открытой беседы из панели (deleteConversation).
    await endVoiceOnLeave('new-chat');
    stopSectionOpening();
    takeField(newChatKey());
    if (!stay) leaveSection();
    endVisit();
    waitingLoad = false;
    state.conversationId = null;
    modelAwaited = null;
    WcThread.clear();
    resetMoney();
    if (!stay) paintNewsBar(null);
    WcSidebar.setActive(null);
    WcHeader.setTitle('');
    syncAttachment();
    paintAddressee();
    paintHome();
    WcBus.call('WC_NEW_CONVERSATION').catch((err) => console.warn('[wc] new:', err && err.message)).then(() => refreshTextModelLabel());
    // «New chat» and the pencil: where the main page has no field of its own (the chats of the people stand on it), the
    // field rises over it dimmed, as from the capsule (В7.64); elsewhere (the frame of a tile too) the empty chat takes
    // the cursor.
    if (opts && opts.typing && !stay) {
      if (flow.hasPeople && !embed) openQuick('type').catch((e) => console.warn('[wc] quick:', e && e.message));
      else WcComposer.focus({ raiseKeyboard: true });
    }
  }

  // «Send to new chat» of the held arrow and of a right click on it (Gennady 15.12.2026: «отправить в новую сессию, то
  // есть открыть просто новый чат у себя в Lex»): the words, pictures and files of the field — taken off the field of the
  // chat on the screen by the press (wc-composer.js), so that chat's draft is empty — go as the first message of a new chat
  // of Lex, which takes the screen. From any chat: Lex, a person, a group, an order, an agent, a feed, a news. The way is
  // «New chat»'s (newConversation, the main page put on «All» at its top), then the plain send: a turn of the model in the
  // new chat, never folder-send — nothing goes to a person; the server makes the chat with that turn and names it. A draft
  // «New chat» had (words typed over the main page and left) is not this message's: it is put aside for the send and back
  // after it, so the field of the new chat is empty and the next «New chat» finds its words.
  const draftHas = (d) => !!(d && ((d.text && String(d.text).trim()) || d.reply || d.attach));
  async function sendToNewChat(text, take) {
    const D = global.LexDrafts;
    const aside = D ? D.get(newChatKey()) : null;
    const had = draftHas(aside);
    if (had) D.put(newChatKey(), { text: '', reply: null, attach: null });
    console.debug(`[Lex] send to new chat: ${String(text || '').length} chars, ${(take && take.images || []).length} pictures, ${(take && take.files || []).length} files`);
    if (!embed) homeToAll();
    await newConversation();
    try {
      await send(text, { images: (take && take.images) || [], files: (take && take.files) || [] });
    } finally {
      // Back where it was — unless the send gave its words back there (it did not go before the chat had its key).
      if (had && !draftHas(D.get(newChatKey()))) D.put(newChatKey(), aside);
    }
  }

  // ── Клавиатура и боковая панель ──────────────────────────────────────────
  //
  // Единственная точка, где решается судьба курсора/клавиатуры у поля ввода
  // по поводу панели бесед. Зовётся из WcSidebar.toggle() — а туда сходятся
  // ОБА пути: кнопка-гамбургер и протяжка пальцем от края (installDrag в
  // wc-sidebar.js), так что кнопка и жест решаются одинаково по построению,
  // не по двум спискам кода.
  //
  // Правило (решение владельца, 2026-08-21):
  //  · панель ОТКРЫВАЕТСЯ — курсор/клавиатура уходят ВСЕГДА, каким бы
  //    способом её ни открыли;
  //  · панель ЗАКРЫВАЕТСЯ — курсор/клавиатура возвращаются, только если в
  //    беседе, что сейчас открыта, ещё нет ни одного сообщения. Проверка одна
  //    и та же для всех путей закрытия (кнопка, протяжка, тап по скриму, клик
  //    по пункту списка, «новый чат»): WcThread.isEmpty().
  //
  // Ровно поэтому явный focus() убран из openConversation() и newConversation()
  // выше — оба заканчиваются вызовом WcSidebar.close(), и тем самым уже
  // проходят через эту точку. Раздельные вызовы плодили бы два места, которые
  // легко развести разными решениями (это и была причина дефекта: жест шёл в
  // обход единственного места, где клавиатура убиралась).
  //
  // The main page of the people (2026-11-19): over the chats of people no keyboard rises by itself — the screen one
  // would cover the list. The field takes the cursor there only where the keyboard is on the desk, or when the person
  // presses «New chat» or the field itself.
  function onSidebarToggle(open) {
    // Flow in the drawer follows the server while the drawer is open (applyHome).
    paintHome();
    if (open) readStale();
    if (open) { WcComposer.blur(); return; }
    if (WcThread.isEmpty()) WcComposer.focus({ raiseKeyboard: !homeOn() });
  }

  // The bubble of a message at its press while the turn waits for the page (send): only on the way that sends a turn to
  // the model from this chat (not a line of «Кто это», a preset in a folder, a message behind a running
  // answer — those draw their own), and only while something is not in yet: the start's settings, the server's answer of
  // the chat open. null — nothing to wait for: the turn's own bubble stands in this frame.
  function sendEarly(text, opts, chat0, reply0) {
    const words = String(text || '').trim();
    if (!words || (opts && (opts.opId || opts.mode || Array.isArray(opts.images) || Array.isArray(opts.files)))) return null;
    const w = openWait;
    const waits = !settingsIn || (w && w.id === state.conversationId && !w.in);
    if (!waits || state.requestId) return null;
    const profile = chat0 && chat0.data && global.LexChatProfile ? global.LexChatProfile.profileOf(chat0.data.chatKey, chat0.data) : null;
    if (chat0 && reply0 && WHOIS_TURN.test(reply0.quoteUid || '')) return null;
    if (profiChat && profiChat.folder && (!profiChat.data || !profiChat.data.send) && !(profile && profile.hold !== 'person')) return null;
    if (WcAttach.count && WcAttach.count()) return null;
    const node = WcThread.appendUser(words, [], {});
    WcThread.markQueued(node, true);
    pinToEnd(node);
    return node;
  }
  // The bubble of a message sent before the chat's history is on the screen (sendEarly, the field before its chat): the
  // newest thing of the chat, so it stands at the bottom, right over the field, and the skeleton or the history comes
  // above it (messenger order) — where the turn's own bubble will stand: nothing jumps when the history lands. The
  // lane is made a column as tall as the thread for the while (its inline style), the bubble is pushed to its end; both
  // go back when the bubble leaves (the turn's own takes its place, the history is drawn).
  function pinToEnd(node) {
    const turns = document.getElementById('wc-turns');
    const thread = document.getElementById('wc-thread');
    if (!node || !turns || !thread) return;
    const cs = getComputedStyle(thread);
    const room = thread.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
    if (!(room > 0) || turns.scrollHeight >= room) return;
    const was = { display: turns.style.display, flexDirection: turns.style.flexDirection, minHeight: turns.style.minHeight };
    turns.style.display = 'flex';
    turns.style.flexDirection = 'column';
    turns.style.minHeight = `${Math.floor(room)}px`;
    node.style.marginTop = 'auto';
    node.style.order = '1';
    const back = () => { Object.assign(turns.style, was); mo.disconnect(); };
    const mo = new MutationObserver(() => { if (!node.isConnected) back(); });
    mo.observe(turns, { childList: true });
  }
  // The send of a turn → its record of speed, until the server takes the turn (STREAM_SERVER_TURN) or it fails.
  const sendActs = new Map();
  const wordActs = new Map();   // requestId → { act: 'first_word', opId }

  // The profile of a chat (LexChatProfile): where its arrow and its held arrow send.
  function profileOfChat(chat) {
    return chat && chat.data && global.LexChatProfile ? global.LexChatProfile.profileOf(chat.data.chatKey, chat.data) : null;
  }
  // Where the arrow of a chat sends its words: 'whois' — the line «Reply to
  // Lex» of «Кто это» over the field; 'refused' — a folder chat that takes no messages now; 'lex' — a turn to Lex. One answer
  // for the arrow of the field (send) and for the arrow of a recording pressed in another chat (sendAway).
  function arrowWay(chat, rep, profile = profileOfChat(chat)) {
    if (chat && rep && WHOIS_TURN.test(rep.quoteUid || '') && typeof chat.whoisSending === 'function') return 'whois';
    // A chat whose held arrow sends to nobody (an agent's) is not asked whether a person takes messages.
    if (chat && chat.folder && !(profile && profile.hold !== 'person') && (!chat.data || !chat.data.send)) return 'refused';
    return 'lex';
  }
  // The chat of the field now, as a recording begun in it names it for the plate «→ Name» (wc-composer.js, В7.157): its key,
  // its conversation, its name, the way back to it and whether its arrow sends to Lex. null — a chat with no way back yet (a
  // new chat not sent: its first word makes it).
  function fieldChatNow() {
    const key = fieldKey;
    const conv = state.conversationId;
    if (!key || key === newChatKey() || !conv) return null;
    const chat = profiChat;
    const titleEl = document.querySelector('#wc-chat-title .wc-chat-title-main') || document.getElementById('wc-chat-title');
    const title = (chat && chat.data && (chat.data.title || chat.data.client)) || (titleEl && titleEl.textContent.trim()) || 'Lex';
    const order = chat && chat.order && String(conv).startsWith('__lex_profi__') ? String(chat.order) : null;
    return { key, conv, title, lex: arrowWay(chat, replyOfField()) === 'lex', go: () => openLexLink(order ? `order/${order}` : `chat/${conv}`) };
  }
  // The arrow of a recording pressed while another chat holds the field (Gennady 14.12.2026, board 9: «ты остаёшься, где
  // был»): the words — grown in the draft of their chat (wc-composer.js makeGrower) — go to Lex in that chat by the page's
  // send of a message to a chat by its key (sendQueued, «queue»: now, or behind an answer being written there), and the chat
  // on the screen stays. The answer comes there with the mark of the new. A chat whose arrow does not send to Lex opens with
  // the words in its field. Nothing goes to a person (В7.23). Lengths only in the log.
  function sendAway(t) {
    const D = global.LexDrafts;
    const d = D && t && t.key ? D.get(t.key) : null;
    const text = String((d && d.text) || '').trim();
    if (!t || !text) return;
    if (!t.lex) { t.go(); return; }
    D.put(t.key, { text: '', reply: (d && d.reply) || null, attach: (d && d.attach) || null });
    console.debug(`[Lex] send away: ${text.length} chars to a chat not on the screen`);
    void sendQueued(text, null, t.key, null, { opId: global.LexTurnId.newOpId(), conv: t.conv, images: [], files: [], away: true });
  }
  // A move said in words (Gennady 16.12.2026: «открой такого-то человека или переведи меня к такому-то агенту … чтобы он
  // сразу открывал»; docs/spec/20-chat.md, «Переход словами»; the rule — lex-go-words.js, one with the iPhone's
  // LexGoWords.swift). The arrow of an empty new chat — the field over the dimmed screen (В7.64) or the empty chat of Lex —
  // with «открой Маркетолога», «переведи меня к агенту Профи», «открой Машу»: no turn of the model, the agent's new empty
  // chat (newAgentChat, as its «New chat») or the person's chat (as a link to it opens it). Names nobody of the lists the
  // page holds (the agents, the people of «All»), or two alike — false: the words go to Lex as ever. The composer has
  // emptied the field already; the new chat's draft is emptied here too. → true: the move was made.
  async function goByWords(text, opts) {
    const G = global.LexGoWords;
    if (!G || (opts && (opts.mode || opts.opId || opts.pickFrom || (opts.images && opts.images.length) || (opts.files && opts.files.length)))) return false;
    if (reply || (global.WcAttach && WcAttach.count() > 0)) return false;
    if (quick ? quick.agent : (profiChat || state.conversationId || !WcThread.isEmpty())) return false;
    // A command (18.12.2026): «напиши Маркетологу: …», «напиши Коле …», «найди чат про NDA» (commandByWords).
    const cmd = G.command ? G.command(text) : null;
    if (cmd && await commandByWords(cmd, String(text))) return true;
    const ask = G.ask(text);
    if (!ask) return false;
    const t0 = performance.now();
    const agents = await agentsKnown();
    const agent = G.pick(agents, ask.name, (a) => a.name || a.key);
    let go = null;
    if (agent) {
      console.debug(`[Lex] go by words: the agent ${agent.key} (${agents.length} agents known)`);
      go = () => newAgentChat({ key: agent.key, name: agent.name || agent.key, profile: agent.profile || null, talk: agent.talk || null });
    } else if (!ask.agent) {
      const rows = ((flow.feed.answer && flow.feed.answer.rows) || []).filter((r) => r && r.kind === 'person' && r.line && !r.archived);
      const row = G.pick(rows, ask.name, (r) => r.title || r.line.title || '');
      const place = row && (row.line.source === 'profi' && row.line.order ? `order/${row.line.order}` : row.line.chatKey ? `chat/${row.line.chatKey}` : null);
      if (place) {
        console.debug(`[Lex] go by words: a person's chat (${rows.length} people known)`);
        go = () => openLexLink(place);
      } else console.debug(`[Lex] go by words: none of ${agents.length} agents and ${rows.length} people answers, or two alike — to Lex`);
    }
    if (!go) return false;
    if (global.LexDrafts) global.LexDrafts.put(newChatKey(), { text: '', reply: null, attach: null });
    if (quick) await closeQuick();
    await go();
    console.debug(`[Lex] go by words: the chat stands in ${Math.round(performance.now() - t0)} ms`);
    return true;
  }
  // The agents of the section «Agents», read once if the page has none yet.
  async function agentsKnown() {
    const live = ensureSection('agents');
    let agents = live && live.agentsAll ? live.agentsAll() : [];
    if (live && !agents.length && live.readList) {
      await live.readList().catch((e) => console.warn('[wc] agents:', e && e.message));
      agents = live.agentsAll();
    }
    return agents;
  }
  // The people of «All» the page holds: their rows with a chat.
  const personRows = () => ((flow.feed.answer && flow.feed.answer.rows) || []).filter((r) => r && r.kind === 'person' && r.line && !r.archived);
  const personPlace = (row) => (row && row.line ? (row.line.source === 'profi' && row.line.order ? `order/${row.line.order}` : row.line.chatKey ? `chat/${row.line.chatKey}` : null) : null);
  // ── Commands said in words from anywhere (Gennady 18.12.2026, «чат Lex на любом экране»; docs/spec/20-chat.md, «Команды
  // словами»; the rule — lex-go-words.js `command`, `split`, `rest`; the iPhone's ChatRoot+GoWords.swift `commandByWords`).
  // «напиши Маркетологу: …» — the agent's new chat opens and the words go into it as its first word; «напиши Коле …» —
  // his chat opens with the words in its field, nothing is sent (the arrow is a word to Lex, the hold — to him); «найди чат
  // про NDA» — one chat answers: it opens; several: a sheet of their rows to press (five, then «All N in People»); none —
  // the words go to Lex. Nothing is asked of the server to decide: the lists are those the page holds. → true: done.
  async function commandByWords(cmd, raw) {
    const G = global.LexGoWords;
    if (cmd.do === 'write') {
      const agents = await agentsKnown();
      const toAgent = G.split(agents, cmd, (a) => a.name || a.key, raw);
      if (toAgent) {
        const a = toAgent.item;
        console.debug(`[Lex] words: write to the agent ${a.key} (${toAgent.body.length} chars)`);
        if (global.LexDrafts) global.LexDrafts.put(newChatKey(), { text: '', reply: null, attach: null });
        if (quick) await closeQuick();
        await newAgentChat({ key: a.key, name: a.name || a.key, profile: a.profile || null, talk: a.talk || null });
        // Its first word, as its arrow sends it (the chat is made by it).
        await send(toAgent.body, {});
        return true;
      }
      if (cmd.agent) return false;
      const toPerson = G.split(personRows(), cmd, (r) => r.title || r.line.title || '', raw);
      const place = toPerson && personPlace(toPerson.item);
      const key = toPerson && toPerson.item.line.chatKey ? String(toPerson.item.line.chatKey) : null;
      if (!place || !key) return false;
      console.debug(`[Lex] words: a draft to a person (${toPerson.body.length} chars), not sent`);
      if (global.LexDrafts) global.LexDrafts.put(newChatKey(), { text: '', reply: null, attach: null });
      if (quick) await closeQuick();
      // The words stand in his field: a live frame of the board takes them into its draft, else the draft of his chat.
      const draft = { text: toPerson.body, reply: null, attach: null };
      const live = liveAppOf(key);
      if (live && live.app.embedDraft) live.app.embedDraft(() => draft);
      else if (global.LexDrafts) global.LexDrafts.put(key, draft);
      await openLexLink(place);
      return true;
    }
    if (cmd.do === 'find') {
      const found = chatsFound(cmd.query);
      console.debug(`[Lex] words: find a chat — ${found.length} answer`);
      if (!found.length) return false;
      if (global.LexDrafts) global.LexDrafts.put(newChatKey(), { text: '', reply: null, attach: null });
      if (quick) await closeQuick();
      if (found.length === 1) openRowByWords(found[0]);
      else showChatsFound(cmd.query, found);
      return true;
    }
    return false;
  }
  // The chats of «All» the words of a search answer: every word in the title, the line or the person's name — as said
  // («NDA»), or by its stem («Лизой» — «Лиза»).
  function chatsFound(query) {
    const G = global.LexGoWords;
    const said = G.words(query);
    if (!said.length) return [];
    const rows = (flow.feed.answer && flow.feed.answer.rows) || [];
    return rows.filter((r) => {
      if (!r || r.archived || !['person', 'agent', 'lex'].includes(r.kind)) return false;
      const has = G.words([r.title, r.sub, r.line && r.line.title, r.line && r.line.client, r.agent && r.agent.name].filter(Boolean).join(' '));
      return said.every((w) => has.some((h) => h.includes(w) || (G.stem && G.stem(w, h) > 0)));
    });
  }
  // A row of «All» opened as its press opens it.
  function openRowByWords(r) {
    if (r.kind === 'person') { const place = personPlace(r); if (place) openLexLink(place).catch((e) => console.warn('[wc] words open:', e && e.message)); return; }
    if (r.kind === 'agent') {
      const agent = String((r.agent && r.agent.key) || (r.face && r.face.agent) || '');
      const who = { key: agent, name: (r.agent && r.agent.name) || agent };
      if (agent) boardFirst({ ref: { kind: 'folder_message', chatKey: String(r.key), agent, title: who.name } },
        () => openAgentBeside(who, String(r.key)).catch((e) => toast('The chat did not open. ' + ((e && e.message) || ''), { error: true })));
      return;
    }
    if (r.kind === 'lex') {
      const id = String(r.key);
      boardFirst({ ref: listedRef({ kind: 'lex', chatKey: id, title: 'Chat' }) },
        () => { openConversation(id, { back: mainTarget() || undefined }).catch((e) => console.warn('[wc] words open:', e && e.message)); });
    }
  }
  // Several chats answer: the first five as rows to press in a sheet (an answer with links to press); more than five — the
  // sixth row is the list of the drawer with that search.
  function showChatsFound(query, rows) {
    let close = () => {};
    const list = document.createElement('div');
    list.className = 'wc-found-chats';
    // A row: the title 16/600, the line 14 --fg-muted, 56 high (as the iPhone's FoundChatsSheet); a press closes the sheet
    // and opens the chat as its row of «All» does.
    const line = (title, sub, open, id) => {
      const n = document.createElement('button');
      n.type = 'button';
      n.className = 'wc-found-chat';
      n.dataset.id = id;
      const t = document.createElement('span');
      t.className = 'wc-found-chat-title';
      t.textContent = title;
      n.appendChild(t);
      if (sub) {
        const l = document.createElement('span');
        l.className = 'wc-found-chat-sub';
        l.textContent = sub;
        n.appendChild(l);
      }
      n.addEventListener('click', () => { close(); open(); });
      return n;
    };
    for (const r of rows.slice(0, 5)) list.appendChild(line(String(r.title || (r.line && r.line.title) || 'Chat'), String(r.sub || '').replace(/\s+/g, ' ').trim(), () => openRowByWords(r), String(r.key)));
    if (rows.length > 5) {
      list.appendChild(line(`All ${rows.length} in People`, `The search «${query}»`, () => {
        WcSidebar.toggle(true);
        setTimeout(() => {
          const field = document.querySelector('.lex-flow-search input');
          if (!field) return;
          field.value = query;
          field.dispatchEvent(new Event('input', { bubbles: true }));
          field.focus();
        }, 300);
      }, 'all'));
    }
    const sheet = WcUI.sheet('wc-msg-sheet', `Chats: «${query}»`, [list], null);
    close = () => { const host = document.getElementById('wc-msg-sheet'); if (sheet && typeof sheet.close === 'function') sheet.close(); else if (host) { host.hidden = true; host.replaceChildren(); } };
  }
  async function send(text, opts) {
    // The line of Edit stands over the field: the arrow edits that message at the person (19.11.2026).
    if (reply && reply.editUid) { await (reply.editTurn ? sendEdit(text) : submitEdit(text)); return; }
    // The line of Ask Lex (29.11.2026): the word to Lex is the question (an empty field — the default one) and, under it,
    // the words of the messages it is about as lines «Name: …» — the word to Lex carries one quote, and the server draws no
    // quote over it, so its words say what it was about. One message goes with its quote too (quoteUid, below).
    if (reply && reply.ask) {
      const q = String(text || '').trim() || (reply.ask.n > 1 ? 'Что из этого важно?' : 'Что ответить?');
      text = reply.ask.lines.length ? `${q}\n\n${reply.ask.lines.join('\n')}` : q;
    }
    // «открой Маркетолога» from an empty new chat: that chat at once, no turn of the model (goByWords).
    if (await goByWords(text, opts)) return;
    // The screen of the field over it (its pill, В7.166) goes with this word, if × did not take it off: the first word only.
    const screen0 = quick && quick.screen && !(opts && (opts.opId || opts.mode)) ? quick.screen : null;
    // Sent from the field over a dimmed screen (В7.64): the screen becomes the new chat first, then the words go to it.
    if (quick) await quickCommit();
    // The field took the words before the page gave it to a chat (a tile's frame opening its chat, 12.12.2026): the words
    // stand as a bubble at once and the send waits for that chat (4 s at most), then goes to it as any send.
    if (fieldKey === null && String(text || '').trim()) {
      const pre = WcThread.appendUser(String(text).trim(), [], {});
      WcThread.markQueued(pre, true);
      pinToEnd(pre);
      await fieldGiven(4000);
      WcThread.removeTurn(pre);
    }
    // Whose words these are is fixed at the press: the chat on the screen then. A turn that waits for
    // the start's settings and finds another chat on the screen does not go anywhere — its words go
    // back into the draft of their own chat (giveBack). Before, the chat was read after the wait, and
    // words typed for one person could go to the person whose chat was opened meanwhile.
    const key0 = fieldKey;
    const chat0 = profiChat;
    const conv0 = state.conversationId;
    const reply0 = replyOfField();
    // The recorder of speed (LexBusy.speed): the press → its bubble on the screen → the server took the turn.
    const act = (global.LexBusy && global.LexBusy.speed) ? global.LexBusy.speed.act('send', { fromInput: true }) : null;
    // The bubble at once (12.12.2026, as Telegram and Claude.ai: the message stands at the press with its clock, and goes
    // when the page is ready). Right after the start or the opening of a chat the turn waits for the start's settings
    // and for the server's answer of the chat (openWait below): its words stand meanwhile as the bubble of a message on
    // its way («In the queue»); the turn's own bubble takes its place in the same frame. A way that does not send
    // (another chat opened, no connection) takes it away and gives the words back to their draft — nothing lost, nothing
    // twice: only the turn below mints the number of the message.
    const early = sendEarly(text, opts, chat0, reply0);
    if (early && act) act.visible();
    const dropEarly = (why) => {
      if (early) WcThread.removeTurn(early);
      if (act && why) act.fail(why);
    };
    await settingsReady;
    // A picture put a moment ago is still being read: the message goes with it.
    if (!(opts && Array.isArray(opts.images))) await WcAttach.pictures();
    if (fieldKey !== key0 || profiChat !== chat0 || state.conversationId !== conv0) {
      dropEarly('another chat');
      giveBack(key0, text || '', reply0);
      toast('Not sent: another chat was opened. The words are in the draft of their chat.', { error: true });
      return;
    }
    // Where the arrow of a chat sends is its profile: to the model by the one way below, a task chat of an agent too.
    const profile0 = profileOfChat(chat0);
    const way0 = arrowWay(chat0, reply0, profile0);
    // The agent «Кто это»: with the line «Reply to Lex» of its message over the field the words go to the agent of that case,
    // nowhere else (a picture or a file of the field stays in it) — in a chat of a folder and in an order chat.
    if (way0 === 'whois') {
      dropEarly();
      if (act) act.fresh(true, 'whois');
      await sendWhois(chat0, key0, text, reply0.quoteUid, reply0);
      return;
    }
    // A chat of a folder: the chat of a person or of a group talks with the assistant in correspondence, as an order
    // chat (the text to the person or the group goes by a hold of the arrow, sendMenu, or from a box). A
    // chat in no folder or for reading only takes no text (the field is locked); a preset has no place here.
    if (profiChat && profiChat.folder && (opts && opts.mode)) {
      dropEarly('preset in a folder');
      giveBack(key0, text || '', reply0);
      toast('Presets are not in the chats of folders.', { error: true });
      return;
    }
    // A chat whose held arrow sends to nobody (an agent's) is not asked whether a person takes messages.
    if (way0 === 'refused') {
      dropEarly('chat takes no messages');
      giveBack(key0, text || '', reply0);
      toast('This chat takes no messages now.', { error: true });
      return;
    }
    // The chat on the screen came from this device's copy: the turn goes once the server's answer
    // is in, so its context is the server's. The answer did not come — once more now; failing
    // that, the turn does not go on a copy: the words go back into the field.
    const w = openWait;
    if (w && w.id === state.conversationId && !(await w.done) && w.id === state.conversationId) {
      let fresh = false;
      try {
        const again = await WcBus.call('WC_LOAD_CONVERSATION', { id: w.id });
        if (again && again.ok && state.conversationId === w.id) { paintConversation(again, { keepPlace: true }); fresh = true; }
      } catch (err) { console.warn('[wc] chat again before the turn:', err && err.message); }
      if (!fresh) {
        dropEarly('no connection');
        giveBack(key0, text || '', reply0);
        toast('No connection to the server: the message was not sent.', { error: true });
        return;
      }
    }
    if (openWait === w) openWait = null;
    // Lex answers in this chat now (05.12.2026, «as in Claude Code»): the message waits on the server behind the answer —
    // the turn reads it at its next step, or it goes as the next turn (sendQueued). Retry of a message that did not go
    // keeps its own way.
    // (the bubble shown at the press gives way to the pale one of the queue)
    if (state.requestId && !(opts && opts.opId)) { dropEarly(); if (act) act.fresh(true, 'queued behind the answer'); }
    if (state.requestId && !(opts && opts.opId)) {
      await sendQueued(text, opts, key0, reply0);
      return;
    }
    // Retry of a message with a picture that waited for its files brings its pictures (unsentPart, waitFiles).
    const images = (opts && Array.isArray(opts.images)) ? opts.images : WcAttach.take();
    // Files of this message (lex-file-attach.js): uploaded or still on their way — the bubble does not wait for them
    // (27.11.2026, «sending a file is instant, like a text»): it stands at the press with their cards, the clock «In the
    // queue» under it, and the turn goes once they are in the bucket (waitFiles below). Retry of a message that did not
    // go brings its own (opts.files, unsentPart).
    const fileEnts = (opts && Array.isArray(opts.files)) ? opts.files : WcAttach.takeFiles();
    let files = fileEnts.filter((e) => e && e.rec).map((e) => e.rec);
    const waitsFiles = fileEnts.some((e) => e && !e.rec);
    // Слова, выбранные нажатием в ленте, забираются ЗДЕСЬ — в единственный
    // момент, когда набор перестаёт быть состоянием и становится репликой.
    // Наружу выходят две разные строки: `visible` — то, что человек увидит в
    // своём пузыре (слова плюс дописанное) и оно же уходит текстом реплики, а
    // `picks` — места выбранных слов. Строки Word/Context перед текстом ставит
    // сервер (supabase/functions/_shared/word-pick.ts), одинаково для всех
    // поверхностей. Набор при этом опустошается: иначе он уехал бы вторым
    // экземпляром со следующей репликой.
    const turn = global.WcWordPick
      ? WcWordPick.takeTurn(text)
      : { visible: String(text || '').trim(), sent: String(text || '').trim(), picks: null };
    if (!turn.visible && !images.length && !fileEnts.length) { dropEarly('empty'); return; }
    // 'native' or nothing. The mode rides with the turn rather than living as
    // page state: it is chosen per message (by which button was pressed), not
    // switched on and left on.
    const mode = (opts && opts.mode) || null;
    // Какой ЗАГОТОВКОЙ. Ряда заготовок на странице нет (09.12.2026); слот бывает
    // только у хода, который отправляется снова из очереди неотправленного
    // прежней сборки (opts.mode 'native'), — он уходит той же заготовкой.
    const slotId = (opts && opts.slotId) || null;
    // И на какой МОДЕЛИ. Тоже с ходом, и тоже готовым значением: имя ключа
    // модели заготовки считает сервер (см. handlePresets в prompts-admin), а
    // страница его больше не выводит — прежняя копия правила уже расходилась.
    // Пустая строка = «наследовать модель чата».
    const modelId = (opts && typeof opts.modelId === 'string') ? opts.modelId : '';

    // The preview URL made for the strip is handed to the bubble rather than
    // revoked and remade: it points at the same Blob, and revoking it here
    // would blank the picture the reader just sent.
    // Слот заготовки — на пузырь: «Edit» такого вопроса уйдёт той же заготовкой.
    // A file still on its way: its card from what this page knows (name, type, size) with the ring of a file on its
    // way and its share (LexMessage.files with busy and progress, В7.111); its cross stops the message (lex-file-cancel
    // below); the picture with its size, so its place is its own from the first frame.
    const shownFiles = fileEnts.map((e) => e.rec || { kind: 'file', name: e.name, mime: e.mime, bytes: e.bytes, busy: true,
      progress: typeof e.progress === 'function' ? (cb) => e.progress(cb) : undefined });
    // Номер операции — метка ОДНОГО нажатия. Из него считаются уиды обеих
    // реплик, и ровно то же правило применяет сервер: потому в базе на пузырь
    // одна строка, а не две. requestId на эту роль не годится — он живёт
    // только внутри страницы и до сервера не доезжает вовсе.
    // Retry of a message that did not go keeps its number (opts.opId): a message that did reach
    // the server gets its answer, not a second one (lex_op_claim, chat_turn_fate.sql).
    const opId = (opts && typeof opts.opId === 'string' && opts.opId) || global.LexTurnId.newOpId();
    // In the clean view of a chat of a person this turn is seen, what was hidden stays hidden (lex-profi.js, fresh).
    if (profiChat && profiChat.newTalk) profiChat.newTalk([global.LexTurnId.userTurnUid(opId), global.LexTurnId.quickTurnUid(opId), global.LexTurnId.assistantTurnUid(opId)]);
    const userNode = WcThread.appendUser(turn.visible,
      images.filter((i) => i.previewUrl).map((i) => ({ src: i.previewUrl, width: i.width, height: i.height })),
      { presetSlot: mode ? slotId : null, files: shownFiles, opId });
    // The bubble shown at the press gives way to the turn's own in the same frame.
    dropEarly();
    if (act) act.visible();
    // Заготовка в режиме «отдельный разговор» — подпись «учитель этого не
    // видит» сразу; кадр сервера её подтвердит или снимет (WcThread.settleApart).
    if (mode && opts && opts.presetMode === 'separate') WcThread.markLastUserApart(null);
    WcComposer.refresh();

    const requestId = nextRequestId();
    if (act) {
      sendActs.set(requestId, act);
      // From the same press until the first words of the answer are on the screen, with the op of the turn: its call has the
      // model's own time, the rest of the wait is Lex's (dev-tools/skorost-otveta.py).
      wordActs.set(requestId, { act: global.LexBusy.speed.act('first_word', { at: act.at, drops: true }), opId });
    }
    state.requestId = requestId;
    // The line of a reply goes with this message and leaves the box.
    const replyNow = state.conversationId === EM_QUESTIONS_KEY ? reply : null;
    // In an order chat — the message this word answers: its draft carries the quote while it is written.
    // Retry of a word that did not go answers the same message (opts.quote), whatever line stands over the field now.
    const kept0 = profiChat && opts && opts.quote && opts.quote.quoteUid ? opts.quote : null;
    const quoteNow = kept0 ? kept0.quoteUid : profiChat && reply && reply.quoteUid ? reply.quoteUid : null;
    const pieceNow = quoteNow ? pieceOf(kept0 || reply) : null;
    const quoteKept = quoteNow ? { quote: { quoteUid: quoteNow, ...(pieceNow ? { quoteText: pieceNow.text } : {}) } } : {};
    // The reply in the feed goes with it too when the server sends it to wait behind another device's answer (onBusy).
    const replyKept = replyNow && replyNow.uids ? { emReply: replyNow.uids } : {};
    if (profiChat) profiChat.quoteSent(quoteNow, pieceNow);
    if (reply) setReply(null);
    ownOps.add(opId);
    opOfRequest.set(requestId, opId);
    const pressedAt = Date.now();
    // The line of the journal a new chat of an agent is about (askAboutRun); Retry of its first message brings it.
    const run = (opts && opts.run) || (reply0 && reply0.run) || null;
    // «New chat» of an agent has no key until its first words open it: what does not go before that is under the key of
    // its draft (agentDraftKey), and that screen shows it.
    const freshAgent = profile0 && profile0.kind === 'agent' && !chat0.data.chatKey ? chat0.data.agent.key : null;
    const homeKey = state.conversationId || (freshAgent ? agentDraftKey(freshAgent) : null);
    // Kept on this device from this moment, until the server has it (restoreUnsent). A message
    // with pictures is not kept: the pictures live only in this page. A message with files is (27.11.2026): the records
    // of the uploaded ones, and of one still on its way its bytes in this page's store (WcAttach.keepBlob), so it is
    // in the chat after a reload, as not sent, with Retry.
    const kept = images.length ? null : {
      id: opId, chatKey: homeKey, text: turn.visible,
      at: new Date(pressedAt).toISOString(), state: waitsFiles ? 'uploading' : 'sending',
      opts: { mode, slotId, modelId, presetMode: (mode && opts && opts.presetMode) || null, ...(run ? { run } : {}), ...quoteKept, ...replyKept },
      ...(fileEnts.length ? { files: fileEnts.map(keptFile) } : {}),
    };
    if (kept) {
      outbox.set(requestId, kept);
      if (fileEnts.length) unsentFiles.set(opId, fileEnts);
      if (kept.chatKey) unsentPut(kept);
      if (waitsFiles) keepBlobsOf(kept, fileEnts, requestId);
    }
    // A message with a picture is not kept on the device (its pictures live only in this page), but one that did not go
    // stands not sent with Retry while the page lives — with its number, the same pictures and files: its bubble (node) at
    // the end of its chat (homeKey), whether that chat is on the screen when it is refused or is opened later.
    const memo = kept ? null : {
      id: opId, chatKey: null, homeKey, node: userNode, text: turn.visible, at: new Date(pressedAt).toISOString(), state: waitsFiles ? 'uploading' : 'sending',
      opts: { mode, slotId, modelId, presetMode: (mode && opts && opts.presetMode) || null, ...(run ? { run } : {}), ...quoteKept, ...replyKept },
      ...(fileEnts.length ? { files: fileEnts.map(keptFile) } : {}), images,
    };
    if (memo) {
      outbox.set(requestId, memo);
      if (fileEnts.length) unsentFiles.set(opId, fileEnts);
    }
    // The answer's place is taken now (leaving the chat, Stop and the end of the request are the same as for any turn),
    // but no dots stand under the bubble until it went: it waits for its files (WcThread.unqueue).
    WcThread.beginAssistant(requestId, waitsFiles ? { queued: true } : undefined);
    WcComposer.setStreaming(true, requestId);
    if (waitsFiles) {
      const recs = await waitFiles(requestId, userNode, fileEnts, kept, memo);
      if (!recs) return;
      files = recs;
      if (state.requestId === requestId) WcThread.unqueue(requestId);
    }

    try {
      // The first words of a new chat of an agent: the base opens the chat, then they go as to any other.
      const agentChat = freshAgent ? await openForTurn(requestId, userNode, chat0, key0, opId, run ? String(run) : null) : null;
      if (freshAgent && !agentChat) return;   // Stop while it opened: not sent
      if (agentChat) {
        if (memo) memo.homeKey = agentChat;
        if (kept) {
          kept.chatKey = agentChat;
          if (outbox.get(requestId) === kept) unsentPut(kept);
        }
      }
      const r = await WcBus.call('WC_SEND', {
        requestId,
        opId,
        pressedAt,
        // The chat of the press: a message that waited for its files goes to it even if the person left it meanwhile.
        conversationId: agentChat || (waitsFiles ? conv0 : state.conversationId),
        // Со скрытой частью — учителю нужен отрывок, в котором стоят выбранные
        // слова. Она же ложится в беседу: повтор хода и следующие реплики
        // обязаны видеть ровно то, что видела модель. В ленте её не показывает
        // ни живой пузырь, ни перечитывание (WcWordPick.visibleText).
        text: turn.sent,
        // Места выбранных слов; null — слов не выбирали.
        picks: turn.picks || null,
        // «Edit» вопроса без новых выбранных слов: из какого вопроса сервер
        // возьмёт скрытый блок (Word/Context/Source).
        pickFrom: (!turn.picks && opts && opts.pickFrom) ? String(opts.pickFrom) : null,
        images,
        files,
        mode,
        slotId,
        modelId,
        // Режим заготовки по списку пилюль: «отдельный разговор» страница не
        // кладёт в список урока до кадра сервера (wc-backend.js runSend).
        presetMode: (mode && opts && opts.presetMode) || null,
        // Reply in the feed of questions: the turns of the questions this message is about.
        emReply: (replyNow && replyNow.uids) || null,
        // Reply in an order chat: the message this word to Lex answers (В7.26).
        quoteUid: quoteNow,
        quoteText: pieceNow ? pieceNow.text : null,
        // The screen the word was said on (the pill over the field, В7.166; the server's screen-note.ts).
        screen: screen0,
      });
      // The first message is what mints the key. Adopt it so the next message
      // in this conversation lands in the same thread — only on the screen of the press: the person may have left it for
      // another empty chat while it went (the chat of an agent became the screen when it opened, openAgentTask). A section
      // opened over the chat meanwhile has no field (fieldKey null): the chat under it is the same, its feed has the bubble.
      const overIt = fieldKey === null && userNode.isConnected;
      if (r && r.conversationId && !agentChat && !state.conversationId && (fieldKey === key0 || overIt) && profiChat === chat0
        && !leftChats.has(requestId)) {
        state.conversationId = r.conversationId;
        refreshTextModelLabel();
        if (boardChat) boardChat.adopt(r.conversationId);
        WcSidebar.setActive(r.conversationId);
        adoptFieldKey(r.conversationId, newChatKey(), overIt);
        // A frame of a tile: the host learns the key its new chat got (the corner of Lex keeps it, a chat tile takes it).
        embedTell();
      }
      if (memo && !memo.homeKey && r && r.conversationId) memo.homeKey = r.conversationId;
      if (kept && !kept.chatKey && r && r.conversationId) {
        kept.chatKey = r.conversationId;
        if (outbox.get(requestId) === kept) unsentPut(kept);
      }
    } catch (err) {
      WcBus.broadcast({ type: 'STREAM_ERROR', requestId, error: String((err && err.message) || err) });
    }
  }

  // ── A message sent while Lex answers (chat_queue.sql, docs/spec/20-chat.md «Отправка во время ответа») ───────────
  // It stands at once at the end of the chat, pale, with the clock «In the queue» (WcThread.waitUser), and goes to the
  // server with meta.queue: the server keeps it behind the running answer (202, STREAM_QUEUED) — the turn reads it at its
  // next step (STREAM_TOOK: it stands as sent above the rest of the answer) or, with no next step, it goes as the next
  // turn right after this one, written and answered by the server (the chat reads it by its signals). Stop stops the
  // answer only: what waits goes next. The server already free when it came, it is a turn of its own (queueFree): the
  // page takes it as its answer. Its pictures and files go with it (07.12.2026): the pale bubble shows them, a file still
  // on its way is waited for before the message goes to the server (the bubble stands meanwhile), and the turn reads
  // them at its step with the words, the quote and the preset.
  // requestId → { opId, text, key (of the field), conv (the chat), reply (the line over the field), images, files }
  const behindSends = new Map();
  // A press of the cross or Send now on a message whose send is still on its way (its bubble and buttons stand at once, the
  // server has no row of it yet) waits for the server's answer to that send (10.12.2026, the stand of copy-stand.ts --cc:
  // Send now pressed 40 ms after the send got «late» and did nothing; the cross so early would have said «Lex already has
  // this message» and brought the bubble back). opId → the waiting presses; true — the server has it in its queue.
  const ackWaits = new Map();
  function serverHas(op) {
    if (![...behindSends.values()].some((q) => String(q.opId) === op)) return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = (ok) => { clearTimeout(limit); resolve(ok); };
      // The send never answered: the press is let go (the send's own failure gives the words back).
      const limit = setTimeout(() => {
        const l = ackWaits.get(op);
        if (l && l.includes(done)) l.splice(l.indexOf(done), 1);
        resolve(false);
      }, 15000);
      ackWaits.set(op, [...(ackWaits.get(op) || []), done]);
    });
  }
  function settleAck(q, ok) {
    const l = ackWaits.get(String(q.opId));
    if (!l) return;
    ackWaits.delete(String(q.opId));
    for (const f of l) f(ok);
  }
  // again — a message the server refused as a turn of its own because Lex already answers there (onBusy): its bubble
  // stands pale already, it goes with its own number, pictures and files to its chat.
  async function sendQueued(text, opts, key0, reply0, again) {
    const turn = again ? { visible: String(text || '').trim(), sent: String(text || '').trim(), picks: null }
      : global.WcWordPick
      ? WcWordPick.takeTurn(text)
      : { visible: String(text || '').trim(), sent: String(text || '').trim(), picks: null };
    const images = again ? (again.images || []) : WcAttach.take();
    const fileEnts = again ? (again.files || []).map((rec) => ({ name: rec.name, mime: rec.mime, bytes: rec.bytes, rec }))
      : WcAttach.takeFiles();
    if (!turn.visible && !images.length && !fileEnts.length) return;
    const mode = (opts && opts.mode) || null;
    const opId = again ? again.opId : global.LexTurnId.newOpId();
    const conv = again ? again.conv : state.conversationId;
    const shownFiles = fileEnts.map((e) => e.rec || { kind: 'file', name: e.name, mime: e.mime, bytes: e.bytes, busy: true,
      progress: typeof e.progress === 'function' ? (cb) => e.progress(cb) : undefined });
    // In the clean view of a chat of a person, a group or an order this message and its answer are seen, as a message sent
    // when Lex is quiet (lex-profi.js, fresh): else its pale bubble and its answer stand hidden (07.12.2026, Gennady's order chat).
    if (profiChat && profiChat.newTalk && !(again && again.away)) profiChat.newTalk([global.LexTurnId.userTurnUid(opId), global.LexTurnId.quickTurnUid(opId), global.LexTurnId.assistantTurnUid(opId)]);
    const node = again ? null : WcThread.waitUser(turn.visible, opId, {
      images: images.filter((i) => i.previewUrl).map((i) => ({ src: i.previewUrl, width: i.width, height: i.height })),
      files: shownFiles,
    });
    WcComposer.refresh();
    const requestId = nextRequestId();
    const q = { opId, text: turn.visible, key: key0, conv, reply: reply0, images, files: fileEnts };
    behindSends.set(requestId, q);
    // The line of a reply goes with this message, as with any other; one sent again keeps the lines it was sent with.
    const replyNow = !again && conv === EM_QUESTIONS_KEY ? reply : null;
    const quoteNow = again ? (again.quote && again.quote.quoteUid) || null
      : profiChat && reply && reply.quoteUid ? reply.quoteUid : null;
    const pieceNow = again ? (again.quote && again.quote.quoteText ? { text: again.quote.quoteText } : null)
      : quoteNow ? pieceOf(reply) : null;
    if (profiChat && quoteNow && !again) profiChat.quoteSent(quoteNow, pieceNow);
    if (reply && !again) setReply(null);
    // A file still on its way: the message goes once it is in the bucket; one that did not upload — nothing goes, the
    // bubble leaves and what it held is back in the field (STREAM_ERROR below).
    let files = fileEnts.filter((e) => e && e.rec).map((e) => e.rec);
    if (fileEnts.some((e) => e && !e.rec)) {
      const recs = await Promise.all(fileEnts.map((e) => Promise.resolve(e.rec || e.wait).catch(() => null)));
      if (!recs.every(Boolean)) {
        const bad = fileEnts.find((e) => e && !e.rec && e.reason);
        WcBus.broadcast({ type: 'STREAM_ERROR', requestId,
          error: global.LexFileAttach.refusal(bad && bad.reason) || 'a file did not upload' });
        return;
      }
      files = recs;
      q.files = recs.map((rec) => ({ name: rec.name, mime: rec.mime, bytes: rec.bytes, rec }));
      if (node && node.isConnected) WcThread.setTurnFiles(node, recs);
    }
    try {
      await WcBus.call('WC_SEND', {
        requestId, opId, pressedAt: Date.now(), conversationId: conv, queue: true, ...(again && again.away ? { away: true } : {}),
        text: turn.sent, picks: turn.picks || null, pickFrom: null, images, files,
        mode, slotId: (opts && opts.slotId) || null,
        modelId: (opts && typeof opts.modelId === 'string') ? opts.modelId : '',
        presetMode: (mode && opts && opts.presetMode) || null,
        emReply: again ? again.emReply || null : (replyNow && replyNow.uids) || null,
        quoteUid: quoteNow, quoteText: pieceNow ? pieceNow.text : null,
      });
    } catch (err) {
      WcBus.broadcast({ type: 'STREAM_ERROR', requestId, error: String((err && err.message) || err) });
    }
  }
  // The server refused a message as a turn of its own: Lex already answers in its chat (409 turn_running — a turn of
  // another device, or one this page did not see begin; wc-backend.js STREAM_BUSY). Nothing was taken: it goes again,
  // with its number, pictures, files, quote and reply, to wait behind that answer — its bubble pale in place — and the chat is read to
  // show that answer.
  function onBusy(msg) {
    const item = outbox.get(msg.requestId);
    const opId = (item && item.id) || msg.opId;
    if (state.requestId === msg.requestId) { state.requestId = null; WcComposer.setStreaming(false); }
    opOfRequest.delete(msg.requestId);
    if (!item || !opId) {
      WcBus.broadcast({ type: 'STREAM_ERROR', requestId: msg.requestId, error: 'Lex is answering in this chat (turn_running): send it again in a moment.' });
      return;
    }
    outbox.delete(msg.requestId);
    unsentDrop(item.id);
    unsentFiles.delete(item.id);
    const conv = item.chatKey || item.homeKey || state.conversationId;
    if (state.conversationId === conv) WcThread.toWaiting(msg.requestId, opId);
    else WcThread.cancelLive(msg.requestId);
    // The files went to the server already (the turn waited for them): their records.
    const files = (item.files || []).map((f) => f && f.rec).filter(Boolean);
    // Its field is its chat's: refused there too, its words, pictures and files come back to it (giveBack; nowhere until 30.12.2026).
    void sendQueued(item.text, item.opts || null, conv, null, { opId, conv, images: item.images || [], files,
      quote: (item.opts && item.opts.quote) || null, emReply: (item.opts && item.opts.emReply) || null });
    if (state.conversationId === conv) WcThread.whenFree('busy', () => reloadOpenChat(conv, { force: true }));
  }
  // What came back for a message sent while Lex answered, and what the answer did with the messages behind it.
  function onQueuedStream(msg) {
    const q = behindSends.get(msg.requestId);
    if (msg.type === 'STREAM_SERVER_TURN' && q && msg.queueFree) {
      // The answer was over when it came: it runs now as a turn of its own — this page's answer.
      behindSends.delete(msg.requestId);
      settleAck(q, false);
      if (state.conversationId !== q.conv) return;
      WcThread.unwait(q.opId);
      ownOps.add(q.opId);
      opOfRequest.set(msg.requestId, q.opId);
      WcThread.beginAssistant(msg.requestId);
      state.requestId = msg.requestId;
      WcComposer.setStreaming(true, msg.requestId);
      return;
    }
    if (msg.type === 'STREAM_QUEUED' && q) {
      behindSends.delete(msg.requestId);
      settleAck(q, msg.state === 'queued');
      // Its pictures and files stay here while it waits: a Stop gives them back to the field (onQueueSignal, returned).
      if (msg.state === 'queued' && ((q.images && q.images.length) || (q.files && q.files.length))) {
        waitingKept.set(String(q.opId), { conv: q.conv, images: q.images || [], files: q.files || [] });
      }
      // Taken, removed or failed before this answer came: the chat as the server has it.
      if (msg.state !== 'queued' && state.conversationId === q.conv) {
        WcThread.whenFree('queued', () => reloadOpenChat(q.conv, { force: true }));
      }
      return;
    }
    if (msg.type === 'STREAM_DONE' && q) {
      // Its line broke, the server had it, and its answer was followed to its end (wc-backend.js followAfterBreak): over. Until
      // 30.12.2026 it stayed «on its way» for good.
      behindSends.delete(msg.requestId);
      settleAck(q, true);
      return;
    }
    if (msg.type === 'STREAM_ERROR' && q) {
      // Refused (no money, no network): the bubble leaves, the words go back into the field of their chat.
      behindSends.delete(msg.requestId);
      settleAck(q, false);
      if (state.conversationId === q.conv) WcThread.unwait(q.opId, { drop: true });
      giveBack(q.key, q.text, q.reply);
      // Its pictures and files back in the field too, while that field is still the field of its chat; else into the draft of
      // that chat, beside its words, as on the iPhone (until 30.12.2026 they were nowhere: ChatDrafts+Files.swift giveBack).
      if (q.key && q.key === fieldKey) {
        if (q.images && q.images.length) WcAttach.restore({ images: q.images });
        if (q.files && q.files.length) void WcAttach.putBack(q.files);
      } else if (q.key && ((q.images && q.images.length) || (q.files && q.files.length))) {
        WcAttach.onAway(q.key, { images: (q.images || []).map(({ key, seq, name, mime, width, height }) => ({ key, seq, name, mime, width, height })),
          files: (q.files || []).filter((f) => f && f.rec).map(({ name, mime, bytes, rec }) => ({ name, mime, bytes, rec })) });
      }
      toast(`Not sent: ${String(msg.error || 'the server did not answer')}`, { error: true });
      return;
    }
    if (msg.type === 'STREAM_TOOK') {
      // The running answer read the messages at its step: they stand as sent, the words from now on are a new answer.
      for (const op of msg.ops || []) ownOps.add(String(op));
      WcThread.took(msg.requestId, msg);
      const uids = turnUids.get(msg.requestId);
      if (uids && msg.answerUid) turnUids.set(msg.requestId, { ...uids, assistantUid: String(msg.answerUid) });
    }
  }
  // The messages waiting behind an answer that ended here: the server sends the first as the next turn at once — the chat
  // follows it by its signal; if no signal came (another device took it, the network), the chat is read once anyway.
  function afterQueuedEnd(key) {
    if (!key || !WcThread.waitingOps().length) return;
    setTimeout(() => {
      if (state.conversationId === key && !state.requestId && WcThread.waitingOps().length) reloadOpenChat(key, { force: true });
    }, 2500);
  }
  // The pictures and files of this page's messages waiting behind an answer, by their number: Stop gives them back.
  const waitingKept = new Map();
  // Stop sent nothing (09.12.2026, chat_queue_steer.sql lex_queue_return): the message went back into the field of its chat.
  // Its words are in the chat's draft on the server (the signal «drafts» brings them into the field); a field that missed
  // them (its words changed here a moment before) gets them here, each on its own paragraph. Its pictures and files come
  // back on this page, which has them.
  function onReturned(op, p) {
    const key = String((p && p.chat) || '');
    const text = String((p && p.text) || '').trim();
    WcThread.unwait(op, { drop: true });
    const kept = waitingKept.get(op);
    waitingKept.delete(op);
    if (kept && kept.conv === fieldKey) {
      if (kept.images.length) WcAttach.restore({ images: kept.images });
      if (kept.files.length) void WcAttach.putBack(kept.files);
    }
    if (!text || !key) return;
    if (global.LexDrafts) global.LexDrafts.pull();
    setTimeout(() => {
      if (key !== fieldKey) {
        const D = global.LexDrafts;
        const d = D && D.get(key);
        if (D && !(d && d.text && d.text.includes(text))) D.put(key, { text: d && d.text && d.text.trim() ? `${d.text.trimEnd()}\n\n${text}` : text, reply: (d && d.reply) || null });
        return;
      }
      const now = WcComposer.text();
      if (now.includes(text)) return;
      WcComposer.setText(now.trim() ? `${now.trimEnd()}\n\n${text}` : text);
    }, 1200);
  }
  // The signal «chat» about a message behind the answer (lex_queue_put, lex_queue_drop): one sent on another device stands
  // pale at the end at once; one removed is gone; one Stop gave back goes to the field (onReturned). true — the signal was
  // about that and nothing else is to be done.
  function onQueueSignal(p) {
    const queuedOp = p && p.queued ? String(p.queued) : '';
    if (!queuedOp) return false;
    if (p.state === 'returned') { onReturned(queuedOp, p); return true; }
    if (p.state === 'queued') {
      // A message of this page stands already, with what it carries. Another device's: drawn, and drawn again with its
      // pictures and files once they land on it (attach_to_turn signals them: p.attachments).
      if (![...behindSends.values()].some((q) => q.opId === queuedOp)
          && (!WcThread.waitingOps().includes(queuedOp) || Array.isArray(p.attachments))) {
        void WcThread.waitQueued({ op: queuedOp, text: p.text, attachments: p.attachments });
      }
      return true;
    }
    if (p.state === 'dropped') { WcThread.unwait(queuedOp, { drop: true }); return true; }
    // A second copy of the model answered it at once (chat_quick_reply.sql): its words stand under it, the work goes on.
    if (p.state === 'quick') { WcThread.quickReply(queuedOp, { uid: p.uid, text: p.text }); return true; }
    return false;
  }
  // The cross of a waiting message (and Delete in its menu): it leaves at once; the server takes it back while the model has
  // not read it — from the queue, or from Claude Code's own queue (llm-proxy queue-drop, chat_queue_steer.sql). The model had
  // it: the bubble comes back, and the line says so honestly — read, or in its hands and read at its next step.
  async function dropQueued(opId) {
    const key = state.conversationId;
    const op = String(opId);
    if (global.LexMotionWatch) global.LexMotionWatch.act('drop-waiting');
    WcThread.holdWaiting(op, true);
    if (!(await serverHas(op))) {
      WcThread.holdWaiting(op, false);
      if (WcThread.waitingOps().includes(op)) toast('Not removed: the server did not answer.', { error: true });
      return;
    }
    let r = null;
    try { r = await WcBus.call('WC_QUEUE_STEER', { what: 'drop', op }); } catch (_) { r = null; }
    const status = r && r.status;
    if (status === 'ok') { waitingKept.delete(op); WcThread.unwait(op, { drop: true }); return; }
    WcThread.holdWaiting(op, false);
    toast(status === 'late' ? (r.read ? 'Lex has already read this message.' : 'Lex already has this message — it reads it at its next step.')
      : 'Not removed: the server did not answer.', { error: true });
    // Read, and this screen did not see it taken (an answer it follows by the server's read): the chat as the server has it.
    if (status === 'late' && r.read && key) setTimeout(() => { if (WcThread.waitingOps().includes(op)) reloadOpenChat(key, { force: true }); }, 1500);
  }
  // Send now of a waiting message (09.12.2026, as in Claude Code): the model stops what it does and reads it at once
  // (llm-proxy queue-now → the service of Claude Code, interrupt with send_now). The bubble is an ordinary sent one at the
  // press (WcThread.sendNowLook; Gennady 14.12.2026: it lagged, waited as if loading and landed abruptly) and the turn
  // takes it where it stands (STREAM_TOOK, or the chat read anew). When the model reads it — now, at its next step, read
  // already — is not shown; only a server that does not answer gives it back pale, with the error.
  async function sendNowQueued(opId) {
    const op = String(opId);
    WcThread.sendNowLook(op, true);
    if (global.WcHaptics) WcHaptics.tap();
    let r = null;
    if (await serverHas(op)) {
      try { r = await WcBus.call('WC_QUEUE_STEER', { what: 'now', op }); } catch (_) { r = null; }
    }
    if (r && r.status) return;
    WcThread.sendNowLook(op, false);
    toast('Not sent now: the server did not answer.', { error: true });
  }

  // ── Привязанная страница ─────────────────────────────────────────────────
  // К чему привязана открытая беседа — страница или ролик, с которых её начали
  // в расширении. ПОКАЗЫВАЕТСЯ ПЕРВЫМ ПУНКТОМ МЕНЮ «+» (wc-composer.js), своей
  // строки над композером у неё больше нет.
  //
  // Полоска стояла здесь до 2026-08-28 и ушла вслед за расширением. Там она
  // осталась только у СВЕЖЕЙ беседы — той, где привязку ещё можно открепить
  // крестиком; здесь таких не бывает вовсе: привязку запечатывает сервер, а
  // прикрепить с телефона нечего — чужую вкладку он не читает. То есть полоска
  // показывалась ровно в том случае, который в расширении теперь живёт в меню,
  // и держать под него отдельную строку окна незачем.
  //
  // Читается по сети, поэтому лежит в переменной: меню открывается синхронно и
  // ждать ответа не может.
  //
  // Гонка, которую здесь легко проглядеть: чтение идёт по сети, а человек
  // успевает переключить беседу. Ответ, пришедший не для текущей, молча
  // выбрасывается — иначе меню показывало бы привязку предыдущей.
  let pageBarFor = null;
  let attachedPage = null;

  // Значок сайта, которому привязка ПРИНАДЛЕЖИТ. Свой документ здесь ни при
  // чём — мы на lex-me.club, а разговор про чужую страницу, — поэтому адрес
  // строится от её собственного происхождения. Не доедет — пункт меню сам
  // подставит обычный контур звена (wc-ui.js menuIcon).
  function faviconFor(url) {
    try { return new URL(url).origin + '/favicon.ico'; } catch (_) { return null; }
  }

  async function syncAttachment() {
    const want = state.conversationId;
    pageBarFor = want;
    if (!want) { attachedPage = null; return; }
    let att = null;
    // Вид беседы и адрес её контента берём из СТРОКИ СПИСКА — сервер уже их
    // прислал. Своего разбора ключа у страницы больше нет.
    const it = currentItem();
    const hint = it ? { kind: it.kind, url: it.attachmentUrl } : null;
    try {
      att = await WcBus.call('WC_ATTACHMENT', { id: want, hint });
    } catch (err) {
      console.warn('[wc] attachment:', err && err.message);
    }
    if (pageBarFor !== want) return;
    if (!att || !att.url) { attachedPage = null; return; }
    attachedPage = {
      url: att.url,
      label: att.title || att.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 80),
      iconUrl: faviconFor(att.url),
    };
  }

  // ── Выбор модели: в меню «+» ─────────────────────────────────────────────
  //
  // Меню моделей — общее с расширением (model-picker-dropdown.js): все видимые
  // текстовые модели по поставщикам, у каждой подменю уровней размышления.
  // Отмечена модель, которую передали (модель ответа или модель по умолчанию).
  // choiceRow — строка под моделями с подменю выбора (у меню «Text model» — «Подписка или
  // токены API»), формат — model-picker-dropdown.js. provider — the models of one provider only (the model of an
  // agent of the base: Anthropic).
  // o — { levels: false (the models without their levels), lead: { label, selected, onPick() } (a row over the models) }.
  // o.keepLevel — another model takes the level that stands (the model of the chats, 31.12.2026), not «low».
  function openModelMenu(anchor, selectedId, efforts, onPick, choiceRow, provider, o) {
    const D = global.LexModelPickerDropdown;
    if (!D) return;
    const parts = String(selectedId || '').split(':');
    const lead = o && o.lead;
    D.open(anchor, {
      levels: o && o.levels === false ? false : undefined,
      keepLevel: (o && o.keepLevel && parts[2]) || null,
      extra: (o && o.extra) || null,
      leadRow: lead ? { label: lead.label, isSelected: async () => !!lead.selected, onPick: () => lead.onPick() } : null,
      // the lead row ticked: no model row is ticked
      getSelected: async () => (!(lead && lead.selected) && parts.length >= 2 && parts[1] ? { provider: parts[0], apiModel: parts[1] } : null),
      getEffort: async (apiModel) => {
        // У выбранной модели — её уровень; у остальных — тот, что помнит
        // модель по умолчанию, иначе уровень реестра.
        if (parts[1] === apiModel && parts[2]) return parts[2];
        return (efforts && efforts[apiModel]) || null;
      },
      onPick: (provider, apiModel, effort) => onPick(provider + ':' + apiModel + ':' + effort),
      choiceRow: choiceRow || null,
      provider: provider || null,
    });
  }

  // «Models» в меню «+»: модель следующих вопросов этого чата. Пункт есть в каждом чате (2026-11-13), и у каждого
  // чата выбор свой (2026-12-31, Геннадий: «чтобы они сохранялись»; с 2026-11-25 был один на все): главный, люди,
  // группы, заказы, ленты — и чаты задач агентов (2026-11-27, Геннадий: «со мной в интерфейсе агенты всегда
  // общаются одним универсальным блоком»; ход агента по его слову идёт этим выбором — folder-agents передаёт его
  // базе). Новый чат начинает с последнего выбора. Своя модель агента — для его работы без Геннадия, её меняет
  // только экран агента (wc-agents.js). Хранит и отправляет wc-backend.js (WC_TEXT_MODEL, WC_SET_TEXT_MODEL).
  async function pickDefaultModel(anchor) {
    let cur = { modelId: null, efforts: {} };
    try { cur = await WcBus.call('WC_TEXT_MODEL', { chat: modelChat() }); } catch (_) { /* пусто — без галочки */ }
    openModelMenu(anchor, cur.modelId, cur.efforts, async (modelId) => {
      await setTextModel(modelId);
    }, CLAUDE_ROUTE_ROW, null, { keepLevel: true });
  }

  // The choice goes to the account and the row under the field (on a phone — the item of «+») names it at once, in the frame
  // of the press. No line pops up to confirm it (Gennady, 05.12.2026: «Вот эту пимпочку — чтобы её не было»). A refusal puts
  // back what stood and says why.
  let textModelPress = 0;   // a read of the choice begun before the last press paints nothing
  async function setTextModel(modelId) {
    textModelPress += 1;
    WcModelRow.show(modelId);
    try {
      await WcBus.call('WC_SET_TEXT_MODEL', { modelId, chat: modelChat() });
    } catch (err) {
      WcUI.toast(String((err && err.message) || err), { error: true });
    }
    refreshTextModelLabel();
  }

  // The row of the model of «+» (Gennady, 05.12.2026): the mouse on it opens the levels of THIS model at once, the
  // tick at its level; a level picked — the same model at that level. A model with one level or none — no levels.
  function textModelLevels() {
    const parts = String(textModelId || '').split(':');
    const R = global.LexModelRegistry;
    if (parts.length < 2 || !parts[1] || !R || !R.effortSupport) return null;
    const levels = R.effortSupport[parts[1]] || [];
    if (levels.length < 2) return null;
    const effort = parts[2] && levels.includes(parts[2]) ? parts[2] : ((R.defaultEffort || {})[parts[1]] || null);
    return { levels: levels.slice(), effort, pick: (e) => setTextModel(parts[0] + ':' + parts[1] + ':' + e) };
  }

  // Подпись пункта «Text model» — модель чата на экране. Меню «+» открывается синхронно, поэтому подпись держится
  // наготове.
  let textModelLabel = '';
  let textModelId = '';
  let textModelChat = null;   // the key of the chat they are of, '' — a new one
  // A chat pressed on the board and not read yet (standPressed): the row stands on its model from the press on, not when its
  // messages come, and a level pressed meanwhile is its. '' — the press named no key (an order by its number): an empty place.
  let modelAwaited = null;
  const modelChat = () => state.conversationId || modelAwaited || '';
  function textModelLabelNow() {
    return textModelLabel;
  }
  // Whether that model reads pictures: a picture picked as «File» goes the picture's way only
  // then (WcAttach.accept). Not known yet — it does, as before.
  let textModelSees = true;
  async function refreshTextModelLabel() {
    // A frame kept ready for the next chat names no model: the last choice stood in its row, went out and came back with the
    // chat's own — two frames of nothing under a chat that had just come (31.12.2026).
    if (!modelChat() && (spareWaits || modelAwaited === '')) { textModelChat = null; WcModelRow.show(''); return; }
    const at = textModelPress;
    const chat = modelChat();
    // Another chat came on the screen: its model as this device knows it, in the frame of the chat. Not known yet — the place
    // of the row stands empty till the server says (a moment, once for a chat): never the model of the chat before it.
    if (chat !== textModelChat) {
      textModelChat = chat;
      textModelId = WcBackend.textModelKept(chat);
      textModelLabel = textModelId ? global.LexAnswerRow.modelLabel(textModelId) : '';
      WcModelRow.show(textModelId);
    }
    try {
      const cur = await WcBus.call('WC_TEXT_MODEL', { chat });
      if (at !== textModelPress || chat !== modelChat()) return;
      const R = global.LexModelRegistry;
      textModelId = (cur && cur.modelId) || '';
      textModelLabel = textModelId ? global.LexAnswerRow.modelLabel(textModelId) : '';
      textModelSees = !textModelId || !R || R.visionSupported(textModelId);
    } catch (_) { textModelLabel = ''; textModelId = ''; textModelSees = true; }
    WcModelRow.show(textModelId);
  }

  // Подписка или токены API (claude_route.sql, 2026-11-18): как идут ходы Геннадия к модели
  // Claude. Один выбор на аккаунт, хранит сервер; строка «Подписка или токены API» внизу меню
  // «Text model» — только аккаунту с базой. Сервер спрашивается при каждом открытии меню —
  // выбор, сделанный на другом устройстве, виден сразу.
  async function claudeRouteCall(route) {
    try {
      const r = await WcBus.call('WC_CLAUDE_ROUTE', route ? { route } : {});
      return r && r.ok === true ? r : null;
    } catch (err) {
      if (route) WcUI.toast(String((err && err.message) || err), { error: true });
      return null;
    }
  }
  const CLAUDE_ROUTE_ROW = {
    label: 'Подписка или токены API',
    get: async () => {
      const r = await claudeRouteCall(null);
      if (!r || !r.available) return null;
      return {
        options: [{ value: 'subscription', label: 'Подписка' }, { value: 'api', label: 'Токены API' }],
        current: r.route === 'api' ? 'api' : 'subscription',
      };
    },
    onChoose: async (value) => {
      const r = await claudeRouteCall(value);
      if (r) WcUI.toast(r.route === 'api' ? 'Claude: токены API' : 'Claude: подписка');
    },
  };

  // ── Переспрос и «изменить» ───────────────────────────────────────────────
  async function regenerate(turn, modelId) {
    if (WcThread.isStreaming()) return;
    const requestId = nextRequestId();
    // Пузырь очищается ДО запроса: между нажатием и первым словом проходит
    // секунда-другая, и всё это время старый ответ на экране означал бы, что
    // нажатие не сработало. Не удастся — прежний ответ вернётся (wc-thread.js).
    const target = WcThread.beginRetry(requestId, turn || null);
    if (!target) return;
    state.requestId = requestId;
    WcComposer.setStreaming(true, requestId);
    WcHaptics.tap();
    try {
      await WcBus.call('WC_REGENERATE', {
        requestId,
        modelId: modelId || null,
        // Ответ отдельного разговора заготовки переспрашивается в её беседе.
        threadKey: (target && target.dataset && target.dataset.threadKey) || null,
      });
    } catch (err) {
      WcBus.broadcast({ type: 'STREAM_ERROR', requestId, error: String((err && err.message) || err) });
    }
  }

  // «Изменить» кладёт вопрос обратно в поле. Свой ход при этом НЕ удаляется:
  // человек ещё не решил отправлять, а исчезнувшее сообщение при передумывании
  // не вернуть. Отправка обычная — она добавит новый ход. Вопрос, заданный
  // когда-то заготовкой, уходит обычным вопросом: ряда заготовок на странице
  // больше нет (09.12.2026).
  function editTurn(text, presetSlot, sourceUid, how) {
    // In place (chat_edit_in_place.sql): the words into the field under the line «Edit message»; the arrow sends a
    // new version of that message, its answer written anew in its place (sendEdit). A question asked by a preset
    // goes by the same preset: the server takes it from the edited message.
    if (how && how.inPlace && how.uid && !WcThread.isStreaming()) {
      startEdit({ uid: how.uid, turn: true, text: text || '' });
      return;
    }
    WcComposer.setText(text || '');
    // С какого вопроса правка: сервер возьмёт из него блок выбранного слова.
    WcComposer.armEditSource(sourceUid || null);
    WcComposer.focus();
  }

  async function stopStream() {
    if (!state.requestId) return;
    const id = state.requestId;
    const chat = state.conversationId;
    // A message still waiting for its files: Stop keeps it from going (nothing reached the model) — it stays not sent.
    const q = queuedSends.get(id);
    if (q) { q.stop(); return; }
    // Вместе с «стопом» уезжает ЧИСЛО: сколько знаков ответа человек успел
    // увидеть. Считается ДО обрыва — после него лента уже закрыта и спрашивать
    // будет не у чего.
    const seenChars = WcThread.seenChars(id);
    // Which answer they are of: the turn may have ended one before it, at a message it read (LexStop.turns).
    const answerUid = WcThread.answerUid(id);
    const op = opOfRequest.get(id) || (isFollow(id) ? id.slice('follow:'.length) : null);
    const r = await WcBus.call('WC_STOP', { requestId: id, opId: op, seenChars, answerUid });
    if (!r || !r.ok) {
      // Nothing of it is going: the button does not stay Stop.
      if (state.requestId === id) { state.requestId = null; WcComposer.setStreaming(false); }
      throw new Error((r && r.error) || '');
    }
    try { await r.accepted; } catch (err) {
      // The server did not take it: the answer is written on, and the chat read anew shows it so, with its Stop.
      global.LexStop.turns.release(op);
      refusedChat = chat;
      readRefused();
      throw err;
    }
  }
  // The chat of a Stop the server did not take is read anew — at once, or the moment the answer going on now ends (its
  // STREAM_DONE): a reading during an answer draws nothing, and the stopped one would stand cut.
  let refusedChat = null;
  function readRefused() {
    const chat = refusedChat;
    if (!chat) return;
    if (state.conversationId !== chat) { refusedChat = null; return; }
    if (WcThread.isStreaming()) return;
    refusedChat = null;
    if (profiChat) refreshProfiChat({ force: true }).catch(() => {});
    else reloadOpenChat(chat, { force: true });
  }

  // The person left the chat mid-answer: another chat, a new one, a section. Leaving is not
  // Stop: no count of seen characters goes to the server, and the request is not cut. Its words
  // stop landing on the screen (WcThread.detach), the server writes the answer to its end
  // (llm-proxy), and the page still hears how it ended: a refusal keeps the message as not sent
  // (onUnsent), an answer done in the chat that is open again repaints it (STREAM_DONE below).
  const leftChats = new Map();   // requestId → the key of the chat it was sent in
  function leaveStream() {
    if (!state.requestId) return;
    if (isFollow(state.requestId)) {
      // An answer followed from the server's read: the page stops following it here (not Stop); the
      // chat open again follows it anew from the server's read.
      WcBus.call('WC_UNFOLLOW', { requestId: state.requestId }).catch(() => {});
      WcThread.detach(state.requestId);
      WcThread.settled(state.requestId);
      turnUids.delete(state.requestId);
      state.requestId = null;
      WcComposer.setStreaming(false);
      return;
    }
    leftChats.set(state.requestId, state.conversationId || null);
    // The database's signals of this answer are no longer this page's own stream: back in its chat,
    // the page reads them as any other answer the server writes (the follower of «chat» below).
    const op = opOfRequest.get(state.requestId);
    if (op) ownOps.delete(op);
    WcThread.detach(state.requestId);
    state.requestId = null;
    WcComposer.setStreaming(false);
  }

  // ── The answer the server writes, after a return to its chat (2026-11-20) ────────────────
  // Gennady sent a message, went to another chat and came back: only his question stood, while
  // Claude Code worked minutes without a word. Now the chat read gives such an answer with its
  // number and the step it is at (chat_turn_live.sql), the thread draws it as the stream
  // (WcThread.renderTurns), and the page follows it here: the composer is in Stop — Stop goes by
  // its number and the characters seen (WC_STOP) — and the answer is followed to its end through
  // the database's signal «chat» of that number and its fate between signals (wc-backend.js
  // WC_FOLLOW). The same after a reload, a restart of the Mac app and on another device.
  const isFollow = (requestId) => typeof requestId === 'string' && requestId.startsWith('follow:');
  // The request of this page whose chat the person left and whose stream still reads, by the number of its message.
  function leftRequestOf(opId) {
    if (!opId) return null;
    for (const [rid, op] of opOfRequest) if (op === String(opId) && leftChats.has(rid)) return rid;
    return null;
  }
  function followRunning() {
    const f = WcThread.followed();
    if (!f) {
      // The answer the page followed is not on the screen any more (the chat read anew shows its end).
      if (isFollow(state.requestId)) {
        WcBus.call('WC_UNFOLLOW', { requestId: state.requestId }).catch(() => {});
        turnUids.delete(state.requestId);
        state.requestId = null;
        WcComposer.setStreaming(false);
      }
      return;
    }
    // The page's own stream stands: its words come by the stream (a render drops streams, so this
    // is a guard, not a case).
    if (state.requestId && state.requestId !== f.requestId && !isFollow(state.requestId)) return;
    // One answer, one painter (22.11.2026, «ушёл из чата, вернулся — потерялось»): sent here, left,
    // came back while this page's own stream of it still reads (leaving never closes it) — that stream
    // is put back on its bubble, and nothing follows the answer in this page. A follow beside it left
    // the bubble to two sources, and the screen stood cut. A follow is for an answer this page does
    // not read: another tab or device, a reload.
    const own = leftRequestOf(f.opId);
    if (own && WcThread.reattach(own)) {
      if (isFollow(state.requestId)) {
        WcBus.call('WC_UNFOLLOW', { requestId: state.requestId }).catch(() => {});
        turnUids.delete(state.requestId);
      }
      leftChats.delete(own);
      // Its signals are this page's own stream again (the follower of «chat» below).
      ownOps.add(f.opId);
      state.requestId = own;
      WcComposer.setStreaming(true, own);
      return;
    }
    state.requestId = f.requestId;
    WcComposer.setStreaming(true, f.requestId);
    // The price under it when it ends (requestMoney by its uids, STREAM_DONE below).
    turnUids.set(f.requestId, {
      assistantUid: f.uid,
      userUid: global.LexTurnId ? global.LexTurnId.userTurnUid(f.opId) : null,
    });
    WcBus.call('WC_FOLLOW', { requestId: f.requestId, opId: f.opId, chatKey: state.conversationId, text: f.text, stepSeq: f.stepSeq, stepDone: f.stepDone === true, uid: f.uid || null })
      .catch((err) => console.warn('[wc] follow:', err && err.message));
  }

  // ── Messages Lex did not take (Gennady, 2026-11-16) ─────────────────────────────────────
  // As in other chats: a message that did not go stays in the chat, the person's own bubble with
  // why it did not go and Retry, Top up, Edit, Delete (the part LexMessage.unsent). The page
  // keeps such messages on this device, in its store (WcStore, wiped with the account), by the
  // key of the chat, and puts them back at the end of the chat when it opens. A message is kept
  // from the moment it goes («sending»): the app closed or the network gone before an answer, it
  // is still there. It leaves the store when the server has it (its question is in the chat) or
  // when the person retries, edits or deletes it. A message whose fate was never heard is shown as
  // not sent after UNSENT_LOST_MS without its question on the server.
  const UNSENT_KEY = 'lexUnsent';
  const UNSENT_LOST_MS = 120000;
  const UNSENT_LOST_NOTE = 'Lex did not get this message.';
  const outbox = new Map();      // requestId → the kept message of a request on its way
  // The numbers of messages sent from this page: the database's signal of their answers is this
  // page's own stream, not a change to read (the follower of «chat» below).
  const ownOps = new Set();
  // The number of every message this page sent, by its request: leaving its chat gives its signals back.
  const opOfRequest = new Map();
  let unsentChain = Promise.resolve();
  let unsentKnown = [];   // as last read or written here (hasUnsent)
  async function unsentAll() {
    try { const v = await WcStore.one(UNSENT_KEY, null); return (unsentKnown = Array.isArray(v) ? v : []); } catch (_) { return []; }
  }
  function unsentEdit(fn) {
    unsentChain = unsentChain
      .then(async () => {
        const next = fn(await unsentAll()).slice(-50);
        await WcStore.putQuiet({ [UNSENT_KEY]: next });
        unsentKnown = next;
      })
      .catch((err) => console.warn('[wc] unsent not kept:', err && err.message));
    return unsentChain;
  }
  const unsentPut = (item) => unsentEdit((l) => l.filter((i) => i.id !== item.id).concat([item]));
  const unsentDrop = (id) => unsentEdit((l) => l.filter((i) => i.id !== id));

  // ── A message that waits for its files (27.11.2026) ─────────────────────────────────────────────────────────────
  // «Sending a file is instant, like a text» (Gennady): the bubble stands at the press, the turn goes once its files are
  // in the bucket — the server needs their paths with the turn. Meanwhile the clock «In the queue» stands under it
  // (WcThread.markQueued), the arrow is Stop; a file that did not upload — the message is not sent (В7.47), Retry
  // uploads only what did not get there. The bubble lives on this device before the server: the kept message has the
  // records of its files and the bytes of the ones still on their way (WcAttach.keepBlob).
  const queuedSends = new Map();   // requestId → { turn, chatKey, stop() } of a message waiting for its files
  // The cross on the ring of a file of such a message (В7.111): the message stops, as by Stop — not sent, Retry.
  document.addEventListener('lex-file-cancel', (e) => {
    for (const q of queuedSends.values()) if (q.turn && e.target instanceof Node && q.turn.contains(e.target)) { q.stop(); return; }
  });
  const unsentFiles = new Map();   // opId → the entries of its files in this page (their bytes, for Retry and Edit)
  const QUEUE_STOPPED_NOTE = 'Stopped before it went.';
  // Messages with a picture that did not go while their chat was not open: the bubble, not sent, stands at the end of its
  // chat when the person comes back (restoreUnsent). They are not kept on the device: the pictures are not. never — it did
  // not leave this page; else the server is asked first whether it has the message after all.
  const strandedTurns = [];   // { chatKey, turn, id, never }
  const keptFile = (e) => ({ name: e.name || '', mime: e.mime || '', bytes: e.bytes || 0, rec: e.rec || null });
  async function keepBlobsOf(kept, ents, requestId) {
    // A new chat with no key yet keeps nothing on the device (as a text does), so its bytes are not kept either.
    if (!kept.chatKey) return;
    let changed = false;
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e || e.rec || !e.file || !kept.files[i]) continue;
      const key = await WcAttach.keepBlob(e.file);
      if (key) { kept.files[i].blob = key; changed = true; }
    }
    if (changed && outbox.get(requestId) === kept && kept.chatKey && kept.state !== 'failed') unsentPut(kept);
  }
  function dropKeptBlobs(item) {
    for (const f of (item && Array.isArray(item.files)) ? item.files : []) if (f && f.blob) WcAttach.dropBlob(f.blob);
  }
  // → the records of the files once all are in the bucket; null — the message did not go (a file did not upload, or
  // Stop): it is marked not sent here.
  async function waitFiles(requestId, turn, ents, kept, memo) {
    let wake = null;
    const stopped = new Promise((r) => { wake = r; });
    const q = { turn, chatKey: state.conversationId || null, stopped: false };
    q.stop = () => { q.stopped = true; ents.forEach((e) => { if (e && typeof e.cancel === 'function') e.cancel(); }); wake(); };
    queuedSends.set(requestId, q);
    WcThread.markQueued(turn, true);
    const all = Promise.all(ents.map((e, i) => Promise.resolve(e.rec || e.wait).then((r) => {
      const held = kept || memo;
      if (r && held && held.files && held.files[i]) held.files[i].rec = r;
      return r;
    })));
    const recs = await Promise.race([all, stopped.then(() => null)]);
    queuedSends.delete(requestId);
    if (recs && recs.every(Boolean)) {
      if (kept) {
        kept.state = 'sending';
        if (outbox.get(requestId) === kept && kept.chatKey) unsentPut(kept);
      }
      WcThread.setTurnFiles(turn, recs);
      WcThread.markQueued(turn, 'sent');
      return recs;
    }
    const bad = ents.find((e) => e && !e.rec && e.reason);
    WcThread.markQueued(turn, false);
    // Nothing is on its way any more: a file not in the bucket stands as a plain card, without the ring of work.
    WcThread.setTurnFiles(turn, ents.map((e) => (e && e.rec) || { kind: 'file', name: e.name, mime: e.mime, bytes: e.bytes, local: true }));
    notGone(requestId, turn, q.stopped ? QUEUE_STOPPED_NOTE : global.LexFileAttach.refusal(bad && bad.reason));
    return null;
  }
  // A message that never left this page (a file did not upload, Stop before it went): the place of its answer goes, the
  // bubble is painted not sent — even while its chat is not open: a kept message comes back from the device's store, one
  // with a picture by its node (onUnsent).
  function notGone(requestId, turn, note) {
    WcThread.cancelLive(requestId);
    if (state.requestId === requestId) { state.requestId = null; WcComposer.setStreaming(false); }
    leftChats.delete(requestId);
    opOfRequest.delete(requestId);
    onUnsent({ requestId, turn: turn || null, note, never: true });
  }
  // The files of a kept message for Retry: the ones in the bucket by their records, the others uploaded again from
  // their bytes (this page's memory, or its store after a reload). null — the bytes of one are not on this device.
  async function filesForRetry(item) {
    const list = unsentFiles.get(item.id) || item.files || [];
    const out = [];
    for (const e of list) {
      const n = await WcAttach.uploadAgain(e, isAgentDraft(item.chatKey) ? null : item.chatKey || null);
      if (!n) { out.forEach((x) => x.cancel()); return null; }
      out.push(n);
    }
    return out;
  }

  // The options of the part for one kept message, with what its buttons do.
  function unsentPart(item, turn) {
    const forget = () => {
      if (item.id) unsentDrop(item.id);
      const st = strandedTurns.findIndex((x) => x.turn === turn);
      if (st >= 0) strandedTurns.splice(st, 1);
      WcThread.removeTurn(turn);
    };
    return {
      note: item.note || UNSENT_LOST_NOTE,
      money: !!item.money,
      gateRaw: item.gateRaw || null,
      sending: false,
      onRetry: async () => {
        if (state.requestId) { toast('Wait until the answer is written.'); return; }
        const withFiles = Array.isArray(item.files) && item.files.length;
        const ents = withFiles ? await filesForRetry(item) : [];
        if (!ents) { toast('The file is not on this device any more: attach it again.', { error: true }); return; }
        forget();
        dropKeptBlobs(item);
        send(item.text, Object.assign({}, item.opts || {}, item.id ? { opId: item.id } : {}, ents.length ? { files: ents } : {},
          Array.isArray(item.images) && item.images.length ? { images: item.images } : {}));
      },
      onTopUp: item.money ? () => WcTopup.open({ onPaid: refreshAccount }) : null,
      copy: () => item.text || '',
      onEdit: () => {
        const list = unsentFiles.get(item.id) || item.files || [];
        forget();
        // Words typed since stay here too: the message goes before them, on a line of its own (the iPhone — LexWordsIntoField).
        if (item.text) putBackIntoField(item.text, { taken: true }); else WcComposer.focus();
        // Its files back on the field too: uploaded ones by their records, the others upload again.
        if (list.length) WcAttach.putBack(list).then(() => dropKeptBlobs(item));
        // And its pictures, from this page's store of pictures.
        if (Array.isArray(item.images) && item.images.length) WcAttach.restore({ images: item.images });
      },
      onDelete: () => {
        const list = unsentFiles.get(item.id) || item.files || [];
        forget();
        // What reached the bucket goes from it: the message never went.
        for (const f of list) if (f && f.rec && f.rec.path && global.LexFileAttach) LexFileAttach.webDrop(f.rec.path).catch(() => {});
        dropKeptBlobs(item);
        if (item.id) unsentFiles.delete(item.id);
      },
    };
  }

  // The words under a message that did not go: what the browser says of a lost network is no
  // sentence for a person.
  const UNSENT_NO_NETWORK = 'No connection to Lex. Check the internet and try again.';
  function unsentNote(note) {
    const t = String(note || '').trim();
    if (!t) return null;
    if (/failed to fetch|networkerror|load failed|network connection was lost|internet connection appears to be offline/i.test(t)) return UNSENT_NO_NETWORK;
    return t;
  }

  // Lex refused a message (WcThread.error): kept as not sent, and marked if it is on the screen.
  function onUnsent(u) {
    const kept = outbox.get(u.requestId);
    outbox.delete(u.requestId);
    leftChats.delete(u.requestId);
    const bubble = u.turn && u.turn.querySelector('.wc-bubble');
    const item = Object.assign({}, kept || {
      id: null,
      text: bubble ? (bubble.dataset.editText || bubble.textContent || '') : '',
      at: new Date().toISOString(),
    }, { state: 'failed', note: unsentNote(u.note), money: !!u.money, gateRaw: u.gateRaw || null });
    if (item.id && item.chatKey) unsentPut(item);
    // A message with a picture: its own bubble, wherever the person is now.
    const turn = u.turn || item.node || null;
    if (turn && item.id) turn.dataset.unsent = item.id;
    if (turn) WcThread.paintUnsent(turn, unsentPart(item, turn));
    if (item.node && item.homeKey) strandedTurns.push({ chatKey: item.homeKey, turn: item.node, id: item.id, never: !!u.never });
    // Its chat is on the screen again: there at once.
    if (item.id && !(turn && turn.isConnected) && unsentHome() && unsentHome() === (item.homeKey || item.chatKey)) {
      restoreUnsent({ turns: [] }).catch((err) => console.warn('[wc] unsent:', err && err.message));
    }
  }
  // The key messages not sent of the open screen are kept under: the chat's, or of «New chat» of an agent its draft's.
  const isAgentDraft = (key) => String(key || '').startsWith(agentDraftKey(''));
  function unsentHome() {
    if (state.conversationId) return state.conversationId;
    return isAgentChat(profiChat) && !profiChat.data.chatKey ? agentDraftKey(profiChat.data.agent.key) : null;
  }
  // Something did not go from that place (and is not on its way again).
  function hasUnsent(key) {
    const going = new Set([...outbox.values()].map((i) => i.id));
    return strandedTurns.some((st) => st.chatKey === key) || unsentKnown.some((i) => i.chatKey === key && !going.has(i.id));
  }
  // «New chat» of an agent became a chat: what stands in it not sent is of that chat (the ones still on their way go to
  // chats of their own).
  function adoptUnsent(from, to) {
    if (!isAgentDraft(from)) return;
    for (const st of strandedTurns) if (st.chatKey === from) st.chatKey = to;
    const going = new Set([...outbox.values()].map((i) => i.id));
    unsentEdit((l) => l.map((i) => (i.chatKey === from && !going.has(i.id) ? Object.assign({}, i, { chatKey: to }) : i)));
  }

  async function showStranded(key, here) {
    for (const st of strandedTurns.filter((x) => x.chatKey === key)) {
      if (!st.never) {
        const fate = await WcHistory.opState(st.id).catch(() => null);
        if (fate && fate.status === 'begun') { const i = strandedTurns.indexOf(st); if (i >= 0) strandedTurns.splice(i, 1); continue; }
        if (fate && fate.status === 'pending') continue;
        if (fate) st.never = true;
      }
      if (here() && strandedTurns.includes(st) && !st.turn.isConnected) WcThread.appendNode(st.turn);
    }
  }

  // The chat painted from the server: its kept messages go back at its end. One the server has
  // leaves the store; one still on its way in this page waits for its own end.
  // fresh — «New chat» of an agent: what did not go from it before.
  async function restoreUnsent(r, fresh) {
    const key = unsentHome();
    if (!key || !r || !Array.isArray(r.turns)) return;
    const here = () => unsentHome() === key && (!fresh || profiChat === fresh);
    const onScreen = (id) => [...document.querySelectorAll('.wc-turn[data-unsent]')].some((n) => n.dataset.unsent === id);
    const have = new Set(r.turns.map((t) => t && t.uid).filter(Boolean));
    const going = new Set([...outbox.values()].map((i) => i.id));
    // A message of this chat still waiting for its files in this page (the person left and came back): its bubble with
    // the clock is at the end again.
    for (const q of queuedSends.values()) if (q.chatKey === key && q.turn && !q.turn.isConnected) WcThread.appendNode(q.turn);
    // Each paint of the chat (its copy, then the server's read) puts them back: they leave the list by their own buttons,
    // or when the server has the message.
    for (const st of strandedTurns.slice()) {
      if (st.chatKey !== key) continue;
      if (st.id && have.has(global.LexTurnId.userTurnUid(st.id))) { strandedTurns.splice(strandedTurns.indexOf(st), 1); continue; }
      if (st.never && !st.turn.isConnected) WcThread.appendNode(st.turn);
    }
    const now = Date.now();
    const show = [];
    // What this page has just written is read back, not an older state.
    await unsentChain;
    await showStranded(key, here);
    for (const item of (await unsentAll()).filter((i) => i.chatKey === key)) {
      if (have.has(global.LexTurnId.userTurnUid(item.id))) { unsentDrop(item.id); continue; }
      if (going.has(item.id) || onScreen(item.id)) continue;
      // The server's word on a message whose end this page did not hear (chat_turn_fate.sql):
      // written — it is in the chat, beyond the page read or in a conversation apart; still being
      // taken — it waits.
      const fate = await WcHistory.opState(item.id).catch(() => null);
      if (fate && fate.status === 'begun') { unsentDrop(item.id); continue; }
      if (fate && fate.status === 'pending') continue;
      // Its files were still on their way when the page that sent it went (a reload, a closed window): it never went.
      if (item.state === 'uploading') {
        item.state = 'failed';
        item.note = UNSENT_LOST_NOTE;
        unsentPut(item);
      }
      if (item.state !== 'failed') {
        // Not on its way in this page: under the draft of «New chat» of an agent the chat was never opened.
        if (!isAgentDraft(key) && now - Date.parse(item.at) < UNSENT_LOST_MS) continue;
        item.state = 'failed';
        item.note = UNSENT_LOST_NOTE;
        unsentPut(item);
      }
      show.push(item);
    }
    if (!here() || !show.length) return;
    // A word Lex did not take stays on the screen in the clean view too, with why (lex-unsent, lex-profi.css): the view of
    // the chat is not changed for it.
    for (const item of show) {
      if (onScreen(item.id)) continue;
      // Its files: the ones in the bucket as links, the others as cards of what this device keeps (not links).
      const fl = (Array.isArray(item.files) ? item.files : [])
        .map((f) => f && (f.rec || { kind: 'file', name: f.name, mime: f.mime, bytes: f.bytes, local: true })).filter(Boolean);
      const turn = WcThread.appendUnsent(item.text, { at: item.at, presetSlot: (item.opts && item.opts.mode) ? item.opts.slotId : null,
        ...(fl.length ? { files: fl } : {}) }, null);
      turn.dataset.unsent = item.id;
      WcThread.paintUnsent(turn, unsentPart(item, turn));
    }
  }

  async function renameConversation(id, title) {
    try {
      const r = await WcBus.call('WC_RENAME_CONVERSATION', { id, title });
      if (!r || !r.ok) throw new Error((r && r.error) || 'refused');
    } catch (err) {
      toast('Could not rename: ' + (err && err.message), { error: true });
    }
    await refreshConversations();
  }

  // The menu of a chat (lex-chat-menu.js): Pin, Unpin, Mark as read, Mark as unread. The list is read
  // anew: what the press means for it is the server's. A read on opening says nothing when it fails.
  async function actConversation(id, act) {
    // Mute shows in the menu at once; the numbers' next answer (the signal «unread») confirms it or puts it back.
    const mute = act === 'mute' || act === 'unmute';
    if (mute && global.LexSection) global.LexSection.markMuted(id, act === 'mute');
    // Pin and Unpin show in Flow at once too; the read after the press confirms them (lex-flow.js markPinned).
    const pin = act === 'pin' || act === 'unpin';
    const flowPin = (on) => { try { if (pin && flow.hasPeople) flow.markPinned(id, on); } catch (_) { /* Flow is not made yet */ } };
    flowPin(act === 'pin');
    try {
      const r = await WcBus.call('WC_CHAT_ACT', { id, act });
      if (!r || !r.ok) throw new Error((r && r.error) || 'refused');
      flowPin('sent');
    } catch (err) {
      flowPin(null);
      if (mute && global.LexSection) global.LexSection.markMuted(id, act !== 'mute');
      if (act === 'read') console.warn('[wc] read:', err && err.message);
      else toast('Could not change the chat: ' + (err && err.message), { error: true });
      return;
    }
    await refreshConversations();
  }

  async function deleteConversation(id) {
    try {
      const r = await WcBus.call('WC_DELETE_CONVERSATION', { id });
      if (!r || !r.ok) throw new Error((r && r.error) || 'refused');
    } catch (err) {
      toast('Could not delete: ' + (err && err.message), { error: true });
      return;
    }
    if (state.conversationId === id) await newConversation();
    await refreshConversations();
  }

  // ── Voice ─────────────────────────────────────────────────────────────────
  // Уход из БЕСЕДЫ заканчивает живой разговор (решение владельца 2026-09-09,
  // docs/spec/30-voice.md): открыли другую беседу, завели новую — микрофон
  // закрыт, учитель замолчал. Одна точка на оба случая; делает ровно то, что
  // крестик экрана звонка (hooks.onEnd ниже): вид уходит по нажатию, а не по
  // ответу сервера, потом дожидаемся stop() — «вернулся» значит «шлюз свободен
  // и последний обмен лёг в память беседы». Единственный законный способ
  // погасить голос — WcVoice.stop(); teardown напрямую не зовём. Без живого
  // разговора — холостой ход; повторный stop() внутри WcVoice тоже холостой.
  // Уход из ПРИЛОЖЕНИЯ (вкладка, выход из аккаунта) — не отсюда, см. signOut.
  async function endVoiceOnLeave(reason) {
    // Waiting for the network after a lost link: the wait ends, no card — the person left (iPhone: the same).
    if (voiceWait && !(WcVoice.active || WcVoice.connecting)) { voiceWaitEnd(reason); return; }
    if (!(WcVoice.active || WcVoice.connecting)) return;
    if (voiceWait) voiceWaitEnd(reason, { quiet: true });
    WcVoiceScreen.close();
    WcComposer.setVoiceActive(false);
    WcHeader.setVoiceActive(false);
    await WcVoice.stop({ reason });
  }
  // Концы разговора, которые выбрал сам человек: крестик и уход из беседы.
  // О них onDisconnected не сообщает — плашка нужна концам, которых человек
  // не нажимал (сервер, сеть, деньги).
  // 'window-closed' — программа для Мака закрыла или спрятала окно, а
  // крестика разговора на странице не нашла (WebHost.stopVoice): это уход из
  // приложения, надпись в спрятанное окно ни к чему.
  const VOICE_END_BY_READER = new Set(['manual', 'open-chat', 'new-chat', 'window-closed', 'news']);
  // Ends by a lost connection (the reasons of ENDED_TEXT, wc-voice.js): no toast — the feed shows «Connection lost» with
  // its line and «Continue» under the talk, and its row says «connection lost» (docs/spec/30-voice.md, «Ошибки
  // разговора в ленте»). Other ends that the reader did not choose keep their toast.
  const VOICE_END_LOST = new Set(['client_gone', 'connection-failed', 'server_silent', 'listener_lost']);

  // ── The link lost mid-talk: the voice waits for the network and goes on by itself ───────────────────────────────────
  // (docs/spec/30-voice.md, «Веб и Мак: обрывы разговора»; the iPhone's rule since 18.12.2026 — VoiceSession+Resume.swift,
  // VoicePause.) A talk whose link was lost — the relay socket closed not by us, the presence beat unconfirmed
  // (server_silent), WebRTC failed (connection-failed), the browser offline (stopped here with 'connection-failed') —
  // does not close: the voice controls stay, the line says «No connection — waiting…», the microphone hears nothing. The
  // network comes back (the event 'online', or a try spaced out while the browser says it is there — it says so before
  // the network works) — a cheap check that the server answers (WcVoice.reachable), then a NEW talk in the same chat,
  // the same way a press starts one: its turns go on under the same line «Voice talk», the chat — with the phrase the
  // person was saying — is its history. Tries 0.4 s after the network comes back, else 1, 2, 4, 8, 15, 30, 30 s apart
  // (the iPhone's numbers); eight that failed, or two minutes with no talk, end the wait — the card «Connection lost ·
  // Continue» under the talk. End (the cross), leaving the chat, the Mac app's window closing end the wait with no card;
  // a refusal not about the network (balance, sign-in, microphone, another talk) ends it with its own line. listener_lost
  // (the server cut the talk) goes to the card at once, as on the iPhone.
  const VOICE_WAIT_REASONS = new Set(['connection-failed', 'client_gone', 'server_silent']);
  const VOICE_RETRY_S = [0.4, 1, 2, 4, 8, 15, 30, 30];
  const VOICE_WAIT_CAP_MS = 120000;
  // { since, reason, convId, ptt, failures, trying, timer, cap, flushed } — the wait going on, or null. `var` and a
  // function on purpose: the checks «a call goes on» far above (callGoes, catch-up) may ask before this line has run.
  var voiceWait = null;   // eslint-disable-line no-var
  function voiceWaiting() { return !!voiceWait; }
  // A failure of a start that is the network's or the server's, not a refusal: worth another try.
  const voiceStartTransient = (err) => {
    if (global.WcMicCard && WcMicCard.isDenied(err)) return false;
    const gate = err && err.gate;
    return !gate || gate === 'generic' || gate === 'race' || gate === 'busy' || gate === 'no_listener' || navigator.onLine === false;
  };
  function voiceWaitBegin(o) {
    voiceWait = { since: Date.now(), reason: o.reason, convId: o.convId, ptt: !!o.ptt, failures: 0, trying: false, timer: null, cap: null, flushed: o.flushed || null };
    console.warn('[wc] voice: the link was lost (' + o.reason + ') — waiting for the network');
    WcThread.endVoice({ pause: true });
    WcVoiceScreen.waiting(true);
    const w = voiceWait;
    w.cap = setTimeout(() => { if (voiceWait === w && !w.trying) voiceWaitEnd('cap'); }, VOICE_WAIT_CAP_MS);
    voiceWaitSchedule(false);
  }
  // The next try: at once (0.4 s) when the network has just come back, else spaced by the tries that failed.
  function voiceWaitSchedule(now) {
    const w = voiceWait;
    if (!w || w.trying) return;
    clearTimeout(w.timer);
    w.timer = null;
    if (w.failures >= VOICE_RETRY_S.length || Date.now() - w.since >= VOICE_WAIT_CAP_MS) { voiceWaitEnd('cap'); return; }
    if (navigator.onLine === false) return;   // the event 'online' calls again
    const delay = now ? VOICE_RETRY_S[0] : VOICE_RETRY_S[Math.min(w.failures, VOICE_RETRY_S.length - 1)];
    w.timer = setTimeout(() => { if (voiceWait === w) voiceWaitTry(); }, delay * 1000);
  }
  async function voiceWaitTry() {
    const w = voiceWait;
    if (!w || w.trying) return;
    clearTimeout(w.timer);
    w.timer = null;
    w.trying = true;
    // The turns of the talk that broke reach the chat's memory before its history is read for the next.
    if (w.flushed) await Promise.race([w.flushed, new Promise((r) => setTimeout(r, 3000))]);
    const up = await WcVoice.reachable();
    if (voiceWait !== w) return;
    if (!up) { voiceWaitFailed('the server does not answer'); return; }
    console.warn('[wc] voice: the network is back — the talk goes on (try ' + (w.failures + 1) + ')');
    toggleVoice({ resume: 'wait', mode: w.ptt ? 'ptt' : 'live' });
  }
  // A try did not come up: wait on.
  function voiceWaitFailed(why) {
    const w = voiceWait;
    if (!w) return;
    w.trying = false;
    w.failures++;
    console.warn('[wc] voice: the talk did not go on (' + why + ', ' + w.failures + ') — waiting on');
    if (!WcVoiceScreen.isOpen()) openVoiceScreen();
    WcVoiceScreen.pushToTalk(w.ptt);
    WcVoiceScreen.waiting(true);
    WcComposer.setVoiceActive(true);
    WcHeader.setVoiceActive(true);
    voiceWaitSchedule(false);
  }
  // The talk is up again: the wait is over («Listening» follows).
  function voiceWaitUp() {
    const w = voiceWait;
    if (!w) return;
    clearTimeout(w.timer);
    clearTimeout(w.cap);
    voiceWait = null;
    WcVoiceScreen.waiting(false);
    console.warn('[wc] voice: the talk went on after the break');
  }
  // The wait ended without the talk going on. 'cap' — the card «Connection lost · Continue» under the talk; any other
  // reason (End, leaving the chat, a refusal) — no card. o.quiet — a talk of the same press is going on (it takes the
  // screen over), only the wait goes.
  function voiceWaitEnd(why, o) {
    const w = voiceWait;
    if (!w) return;
    clearTimeout(w.timer);
    clearTimeout(w.cap);
    voiceWait = null;
    console.warn('[wc] voice: the wait for the network ended (' + why + ')');
    if (o && o.quiet) return;
    WcVoiceScreen.close();
    WcComposer.setVoiceActive(false);
    WcHeader.setVoiceActive(false);
    WcThread.endVoice(why === 'cap' ? voiceLostCard(w.reason) : null);
    if (why === 'cap') voiceLostShown();
    reconcileAfterVoice(w.convId);
  }
  // The card stands in the feed of the talk's chat: a talk begun over the main page (the field over the dimming, or the
  // voice button there) in which nothing was said has its chat not on the screen yet — the screen becomes that chat, as
  // it does when the first words land (quickLanded), so the card is seen (V3 of the tester, 19.12.2026).
  function voiceLostShown() {
    if (quick && !quick.agent) quickCommit().catch(() => {});
    else paintHome();
  }
  // The card «Connection lost · Continue»: its line says what happened (WcVoice.endedText), its button goes on — a
  // fresh talk in the same chat; it did not come up — the card again (V2 of the tester, 19.12.2026).
  function voiceLostCard(reason) {
    return { lost: true, text: WcVoice.endedText(reason), onCallAgain: () => { toggleVoice({ resume: 'card', lostReason: reason }); } };
  }
  // The browser says the network went: a live talk is cut at once — its socket on the old path does not always fail by
  // itself — and waits. Back: a waiting talk tries at once.
  global.addEventListener('offline', () => {
    if (WcVoice.active || WcVoice.connecting) WcVoice.stop({ reason: 'connection-failed' });
  });
  global.addEventListener('online', () => { if (voiceWait && !voiceWait.trying) voiceWaitSchedule(true); });

  // How much of Lex's spoken answer was heard (voice/spoken-clock.js) — for the talk going on, null between talks — and
  // what the cut-off mark needs: the talk's call and the uid of an answer.
  let voiceClock = null;
  let voiceCallId = null;
  let voiceUidOf = (id) => 'voice:' + id;
  // Lex was cut off now — the person's voice over it, the end button, the link lost: the feed keeps what was heard, the
  // faint tail and the label; the stored turn gets cut_voice and spoken_chars (WcVoice.reportCut). Nothing is spoken —
  // nothing to do.
  function cutVoiceAnswer(label, bad) {
    const c = voiceClock && voiceClock.cut();
    if (!c) return;
    const heard = WcThread.voiceCut(c.id, c.chars, { label, bad });
    if (heard == null) return;
    const callId = voiceCallId || WcVoice.callId();
    const uidOf = voiceUidOf;
    WcVoice.reportCut(callId, () => uidOf(c.id), heard).catch(() => {});
  }

  // The mic button is a toggle over one live session. Everything the reader
  // hears and says lands in the same thread as typing, through the same
  // bubbles — a spoken conversation is a conversation, not a separate mode
  // with its own transcript window.
  function openVoiceScreen() {
    WcVoiceScreen.open({
      onToggleMute: () => { WcVoice.mute(!WcVoice.muted()); WcVoiceScreen.muted(WcVoice.muted()); },
      // «Держи и говори»: палец на кнопке — реплика идёт, отпустил — реплика
      // закончена (у голоса Google — сразу ответ, WcVoice.holdEnd).
      onHoldStart: () => { WcVoice.holdStart(); WcVoiceScreen.muted(false); WcHaptics.tap(); },
      onHoldEnd: () => { WcVoice.holdEnd(); WcVoiceScreen.muted(true); },
      // Разговорный вид уходит ПО НАЖАТИЮ, а не по ответу сервера. Иначе
      // между нажатием и закрытием проходило больше полусекунды: WcVoice.stop()
      // сначала гасит сессию и отправляет её конец, и только потом зовёт
      // onDisconnected, где вид и убирался. Полсекунды «ничего не произошло» —
      // это когда человек жмёт второй раз. Уборка в onDisconnected остаётся:
      // она нужна тем случаям, где разговор кончился не крестиком, и повторный
      // вызов ничего не портит.
      onEnd: () => {
        // Waiting for the network: the wait ends, no card (a try that is connecting is stopped below).
        if (voiceWait) {
          const trying = WcVoice.active || WcVoice.connecting;
          voiceWaitEnd('manual', { quiet: trying });
          if (!trying) return;
        }
        // Pressed while Lex speaks: the answer stops where it was heard, «Interrupted» under it.
        cutVoiceAnswer('Interrupted');
        WcVoiceScreen.close();
        WcComposer.setVoiceActive(false);
        WcHeader.setVoiceActive(false);
        WcVoice.stop({ reason: 'manual' });
      },
    });
    WcVoiceScreen.muted(WcVoice.muted());
    WcVoiceScreen.micHeld(WcVoice.micHeld());
  }

  // Номер нажатия голоса. Растёт синхронно в toggleVoice — раньше любого
  // ожидания (беседа, микрофон, сервер), — и конец разговора (onDisconnected)
  // по нему узнаёт, что экран и кнопки уже принадлежат следующему нажатию,
  // даже если то ещё заводит беседу и до WcVoice.start не дошло.
  let voiceSeq = 0;

  async function toggleVoice(opts) {
    await settingsReady;
    // A chat whose profile has no talk by voice (a person, a group, an agent) has no voice button (LexComposer.paint); a
    // way in from elsewhere is refused with one line. A talk going on is let end.
    const prof = openProfile();
    if (prof && !global.LexChatProfile.fieldHas(prof, 'voice') && !(global.WcVoice && (WcVoice.active || WcVoice.connecting))) {
      toast('Voice talk with Lex is not in the chats of folders.');
      return;
    }
    // Push-to-talk is not a different transport — it is the same live session
    // started with the microphone closed, opened only while the reader holds
    // the button on the voice screen. Doing it any other way would mean a
    // second path to the same server for no gain.
    const ptt = !!(opts && opts.mode === 'ptt');
    // ⚠️ ПОВТОРНОЕ НАЖАТИЕ НЕ КЛАДЁТ ТРУБКУ И НЕ НАЧИНАЕТ ВТОРОЙ РАЗГОВОР.
    //
    // Раньше здесь был stop(), и это давало ровно ту жалобу, что записана в
    // задании: человек жмёт микрофон, подключение идёт долго и молча, он жмёт
    // ещё раз — сессия рвётся; жмёт третий — и получает «голосовой разговор
    // уже идёт в другом окне», потому что на сервере предыдущий вызов ещё не
    // закрылся. Внутренняя защита от двух сессий вылезала человеку как ошибка,
    // хотя он всего лишь нажал кнопку дважды.
    //
    // Теперь повторное нажатие просто возвращает на экран разговора — молча.
    if (WcVoice.active || WcVoice.connecting) {
      if (!WcVoiceScreen.isOpen()) openVoiceScreen();
      return;
    }
    // The talk waits for the network: a press is «go on now» (the iPhone's «Continue»), not a fresh talk beside it.
    const resume = (opts && opts.resume) || null;
    if (voiceWait && resume !== 'wait') {
      if (!WcVoiceScreen.isOpen()) { openVoiceScreen(); WcVoiceScreen.pushToTalk(voiceWait.ptt); WcVoiceScreen.waiting(true); }
      if (!voiceWait.trying) voiceWaitTry();
      return;
    }
    const mySeq = ++voiceSeq;
    // A card «Lex can't hear you» of an earlier press goes: this press asks for the microphone again.
    if (global.WcMicCard) WcMicCard.hide();
    // Пузыри прошлого разговора дописываются здесь, если его конец этого не
    // сделал (человек нажал голос снова, пока уходил отчёт об отбое, — тот
    // конец экран не трогает). Прошлый разговор к этому мигу уже снесён, и
    // поздних расшифровок для его пузырей не будет: канал событий закрыт.
    // A try to go on after a lost link keeps the talk that broke open in the feed: the new turns go on under its line.
    if (resume !== 'wait') WcThread.endVoice();
    // Whether this talk came up («Listening»): a «Continue» of the card that never did puts the card back.
    let cameUp = false;

    if (!(resume === 'wait' && WcVoiceScreen.isOpen())) openVoiceScreen();
    // A try of the wait says «Connecting…» like any start; it fails — «No connection — waiting…» again.
    if (resume === 'wait') WcVoiceScreen.waiting(false);
    WcVoiceScreen.stage('mic');
    WcVoiceScreen.pushToTalk(ptt);
    WcComposer.setVoiceActive(true);
    WcHeader.setVoiceActive(true);
    WcHaptics.tap();

    // A spoken turn needs a conversation to belong to, exactly as a typed one
    // does — and it must be the SAME one, or the reader ends up with two.
    let convId = state.conversationId;
    if (!convId) {
      try {
        const r = await WcBus.call('WC_ENSURE_SESSION');
        convId = r && r.conversationId;
        if (convId) {
          state.conversationId = convId;
          refreshTextModelLabel();
          if (boardChat) boardChat.adopt(convId);
          WcSidebar.setActive(convId);
          adoptFieldKey(convId);
          embedTell();
        }
      } catch (err) {
        // Экран уже принадлежит следующему нажатию — его не трогаем.
        if (mySeq !== voiceSeq) return;
        WcVoiceScreen.close();
        WcComposer.setVoiceActive(false);
        WcHeader.setVoiceActive(false);
        toast('Could not start the conversation: ' + (err && err.message), { error: true });
        return;
      }
      // Пока заводилась беседа, человек успел положить трубку и нажать голос
      // снова: разговор начинает последнее нажатие, со своим экраном. Это
      // выходит, ничего не начав, — иначе разговор пошёл бы под чужим экраном,
      // и его конец этот экран бы не убрал (mySeq !== voiceSeq ниже).
      if (mySeq !== voiceSeq) return;
    }

    // What has been said so far, KEYED BY item_id and in the order the server
    // opened the items — a Map keeps insertion order, which is what makes the
    // remembered transcript match what was on screen.
    //
    // КТО ЧТО ПИШЕТ (с 2026-09-09, docs/PLAN-SERVER-HISTORY.md шаг 8). Реплики
    // разговора в таблицу кладёт СЕРВЕРНЫЙ СЛУШАТЕЛЬ — он видит те же события
    // и живёт дольше вкладки. flushExchange ниже таблицу не трогает:
    // WC_APPEND_TURNS кормит только память открытой беседы (openTurns в
    // wc-backend.js), из которой собирается контекст СЛЕДУЮЩЕГО текстового
    // вопроса, — иначе после звонка учитель отвечал бы, не помня, о чём только
    // что говорили вслух, пока беседу не перезагрузят с сервера.
    //
    // WHY A FLUSH AND NOT JUST "REMEMBER ON response.done". Hanging up right
    // after the teacher finishes speaking is the NORMAL way to end a voice
    // conversation, and response.done arrives after the last audio — so
    // remembering only there loses the final exchange from the context every
    // time somebody stops when they are done. The same gap once lost the turns
    // from the table itself, back when this function wrote it (measured:
    // $0.0176 billed in balance_ledger, zero turns saved). The extension has a
    // settle window for the same reason.
    const said = new Map();   // itemId → { role, text, saved }
    // Прямой разговор OpenAI (docs/spec/30-voice.md, «Прямой режим на
    // устройстве»): реплики в таблицу пишет сервер по паре от страницы, под
    // уидами из номера пары, — память беседы берёт те же (onVoiceUid).
    const uidOf = new Map();  // itemId → 'voice:<pairId>-u|-a'
    voiceUidOf = (id) => uidOf.get(id) || ('voice:' + id);
    voiceCallId = null;
    if (voiceClock) voiceClock.stop();
    voiceClock = global.LexVoiceSpokenClock
      ? LexVoiceSpokenClock.create({ onProgress: (id, chars) => WcThread.voiceSpoken(id, chars) })
      : null;
    const clock = voiceClock;

    function note(itemId, role, text) {
      const prev = said.get(itemId);
      said.set(itemId, { role, text, saved: prev ? prev.saved : false });
    }

    async function flushExchange() {
      const turns = [];
      const flushed = [];
      said.forEach((v, k) => {
        if (v.saved || !v.text) return;
        // Уид реплики — из идентификатора поставщика, а не случайный. То же
        // правило применяет серверный слушатель (он видит ровно эти события),
        // поэтому реплика в памяти беседы и строка, которую записал сервер, —
        // одна и та же, а не две при следующей загрузке беседы.
        turns.push({ role: v.role, text: v.text, uid: uidOf.get(k) || ('voice:' + k) });
        flushed.push(k);
      });
      if (!turns.length) return;
      // Marked BEFORE the await: a second flush racing this one (response.done
      // and hang-up land within milliseconds of each other) would otherwise
      // write the same turns twice.
      flushed.forEach((k) => { said.get(k).saved = true; });
      try {
        await WcBus.call('WC_APPEND_TURNS', { conversationId: convId, turns });
      } catch (err) {
        console.warn('[wc] voice turn not kept in memory:', err && err.message);
        flushed.forEach((k) => { const v = said.get(k); if (v) v.saved = false; });
      }
    }

    try {
      await WcVoice.start({
        conversationId: convId,
        newsChat: WcThread.hasNewsTurn(),
        // «Держи и говори» у голоса Google — свой режим разговора (слух Google
        // выключен, конец реплики отмечает кнопка); у OpenAI — та же живая
        // сессия с закрытым микрофоном.
        mode: ptt ? 'ptt' : 'live',
        hooks: {
          // 'ready' приходит СЮДА ЖЕ, вместе с остальными ступенями. Здесь
          // стоял отдельный onConnected со stage('ready') — и надпись
          // «Listening» опережала слышимость на ~790 мс: onConnected значит
          // «брокер ответил», а не «связь поднята». Теперь ступень чеканит
          // announceReady() в wc-voice.js, по второму из двух настоящих
          // событий. Обратно сюда её не возвращать.
          onStage: (s) => {
            if (s === 'ready' && mySeq === voiceSeq) { cameUp = true; if (voiceWait) voiceWaitUp(); }
            WcVoiceScreen.stage(s);
          },
          onRemoteStream: (s) => WcVoiceScreen.meterRemote(s),
          onLocalStream: (s) => {
            WcVoiceScreen.meterLocal(s);
            // «Держи и говори» — дорожка закрыта С МОМЕНТА ЗАХВАТА, а не с
            // момента соединения. Раньше эти две строки стояли в onConnected и
            // работали правильно только по случайности: до соединения дорожку
            // держала закрытой защита первой реплики. Защиту сняли
            // (FIRST_TURN_GUARD в wc-voice.js) — и окно «связь уже поднялась,
            // а mute(true) ещё не позвали» стало открытым микрофоном на весь
            // обмен SDP. onLocalStream приходит ровно в тот кадр, в котором
            // раньше срабатывала защита: micTrack уже назначен, mute() его
            // видит.
            if (ptt) { WcVoice.mute(true); WcVoiceScreen.muted(true); }
          },
          onMicHeld: (held) => WcVoiceScreen.micHeld(held),
          // The voice of the answer came out of the speaker and stopped by itself: the words turn from faint to the
          // colour of the text as they are spoken (LexVoiceSpokenClock). Cleared — Lex was cut off.
          // Lex speaks: the call is up, its number is kept for the mark of an answer cut off after the hang-up
          // (WcVoice.reportCut). Not from a hook of the link's answer: wc-app.js has none (test-web-ready-stage.mjs).
          onTeacherSpeaking: (on) => {
            WcVoiceScreen.speaking(on);
            if (clock) clock.audio(on);
            if (on && voiceClock === clock) voiceCallId = WcVoice.callId() || voiceCallId;
          },
          onTeacherCut: () => { if (voiceClock === clock) cutVoiceAnswer('Interrupted'); },
          // The link went down and the browser brings it back: «Reconnecting…» over the buttons.
          onLink: (up) => WcVoiceScreen.link(up),

          onUserStart: (id) => { quickLanded(); WcThread.beginVoiceUser(id); },
          onUserDelta: (id, t) => { note(id, 'user', t); WcThread.voiceUserText(id, t, false); WcVoiceScreen.line('user', t); },
          onUserDone: (id, t) => { note(id, 'user', t); WcThread.voiceUserText(id, t, true); WcVoiceScreen.line('user', t); },
          // Nothing recognisable came of the person's speech: «Didn't catch that» in its place, not an empty bubble.
          onUserFailed: (id) => { said.delete(id); WcThread.voiceUserMiss(id); },

          onAssistantDelta: (id, t) => { quickLanded(); note(id, 'assistant', t); if (clock) clock.text(id, t); WcThread.voiceAssistantText(id, t); WcVoiceScreen.line('assistant', t); },
          onAssistantDone: (id, t) => { note(id, 'assistant', t); if (clock) clock.text(id, t); WcThread.voiceAssistantText(id, t); WcVoiceScreen.line('assistant', t); },
          // Голос Google: из ответа не прозвучало ничего — ни пузыря, ни
          // строки в памяти беседы (сервер её тоже не записал).
          onAssistantDrop: (id) => { said.delete(id); WcThread.dropVoiceAssistant(id); },

          // response.done — весь ход завершён, можно записывать. Строку хода
          // слушатель сервера пишет вслед за ответом — деньги перечитываются.
          onVoiceUid: (id, uid) => { uidOf.set(id, uid); },
          onTurnDone: () => { flushExchange(); requestMoney({ settleMs: 10000 }); },

          // Toasted directly — same path as every other voice-start failure
          // in this function — rather than through WcVoiceScreen.status(),
          // which is now a no-op: the call screen no longer has a status
          // line to write an error into (2026-08-19, the call screen looks
          // like the ordinary chat now).
          onError: (msg) => toast('Error: ' + msg, { error: true }),
          // Спокойная надпись без ошибки: например, «реплика не записалась в
          // переписку» (голос Google, voice/call-server.js).
          onNotice: (msg) => toast(msg),
          onDisconnected: async ({ reason, turns, superseded }) => {
            // ЭКРАН УХОДИТ ПЕРВЫМ, до записи в историю. Раньше здесь сначала
            // ждали flushExchange() — сетевой заход, — и всё это время крестик
            // выглядел ненажатым: человек жал, ничего не происходило, он жал
            // ещё раз. Порядок обратный: сначала снимается разговорный вид,
            // потом дописывается то, что не успело записаться. На бухгалтерию
            // это не влияет — деньги считает серверный слушатель, а не эта
            // функция, и await ниже по-прежнему держит вызывающего.
            //
            // superseded — человек уже нажал голос снова, пока уходил отчёт
            // об отбое этого разговора (WcVoice.stop): экран, кнопки и пузыри
            // принадлежат новому разговору, и снимать их здесь нельзя —
            // крестик нажатия (onEnd) свой вид уже убрал.
            const lost = VOICE_END_LOST.has(reason);
            const mine = !superseded && mySeq === voiceSeq;
            // The turns go to the chat's memory now: a talk that goes on after the wait reads its history from there.
            const flushing = flushExchange();
            // The link was lost with the voice controls up: wait for the network (a try of the wait that dropped
            // before it came up — wait on). Only a talk that was up, as on the iPhone: a start that never came up, and a
            // «Continue» of the card that never did, end with the card (below).
            const waits = mine && VOICE_WAIT_REASONS.has(reason) && WcVoiceScreen.isOpen() && (cameUp || resume === 'wait');
            if (mine) {
              // Lex was speaking when the talk ended: cut there («Connection lost» in red when the link went).
              if (voiceClock === clock) cutVoiceAnswer(lost ? 'Connection lost' : 'Interrupted', lost);
            }
            if (waits && voiceWait) voiceWaitFailed('the talk dropped before it came up: ' + reason);
            else if (waits) voiceWaitBegin({ reason, convId, ptt, flushed: flushing });
            else if (mine) {
              // Any other end of a talk of the wait ends the wait (the server's own end: budget, time, signed out).
              if (voiceWait) voiceWaitEnd(reason, { quiet: true });
              WcVoiceScreen.close();
              WcComposer.setVoiceActive(false);
              WcHeader.setVoiceActive(false);
              if (resume === 'card' && !cameUp && !VOICE_END_BY_READER.has(reason)) WcThread.voiceLostAgain(voiceLostCard(opts.lostReason || reason));
              else WcThread.endVoice(lost ? voiceLostCard(reason) : null);
              if (lost || (resume === 'card' && !cameUp && !VOICE_END_BY_READER.has(reason))) voiceLostShown();
            }
            if (clock) clock.stop();
            if (voiceClock === clock) voiceClock = null;
            await flushing;
            if (reason && !VOICE_END_BY_READER.has(reason) && !(lost && !superseded)) toast(WcVoice.endedText(reason));
            // The debit is made by the server-side listener after the call
            // closes, so ask for the balance twice, like a text turn does.
            refreshAccount();
            setTimeout(refreshAccount, 3000);
            // Деньги разговора (последний ход, секунды Live 1, расшифровка
            // речи) слушатель дописывает после отбоя — перечитываем, пока
            // доезжают.
            requestMoney({ settleMs: 30000 });
            if (turns) refreshConversations();
            if (!superseded && !waits && !/^gate-/.test(String(reason || ''))) reconcileAfterVoice(convId);
            // An order chat drew nothing of the server while the conversation went on: now it
            // reads the chat — what the client wrote meanwhile, the spoken turns in its look.
            if (!superseded && profiChat && state.conversationId === convId) refreshProfiChat().catch(() => {});
            // The page that came out during the call is taken now (signal «page»).
            applyNewPage();
          },
        },
      });
    } catch (err) {
      if (clock) clock.stop();
      // A try of the wait that did not come up for the network's or the server's sake: wait on, the controls stay.
      if (resume === 'wait' && voiceWait && mySeq === voiceSeq && voiceStartTransient(err)) { voiceWaitFailed(String((err && err.message) || err)); return; }
      if (resume === 'wait' && voiceWait) voiceWaitEnd('refused', { quiet: true });
      WcVoiceScreen.close();
      WcComposer.setVoiceActive(false);
      WcHeader.setVoiceActive(false);
      if (resume === 'wait') WcThread.endVoice();
      // «Continue» of the card did not bring the talk up — the server or the network is still not there: the card
      // again, with the same words, so the person can press again (V2 of the tester, 19.12.2026). No toast: the card
      // says it.
      if (resume === 'card' && voiceStartTransient(err)) {
        console.warn('[wc] voice: «Continue» did not bring the talk up —', (err && err.message) || err);
        WcThread.voiceLostAgain(voiceLostCard(opts.lostReason || 'connection-failed'));
        voiceLostShown();
        return;
      }
      // The microphone was refused: the card over the message box says where to turn it on (wc-mic-card.js);
      // «Check again» starts the talk once it is given.
      if (global.WcMicCard && WcMicCard.isDenied(err)) { WcMicCard.show({ onAgain: () => { toggleVoice(opts); } }); return; }
      toast(String((err && err.message) || err), { error: true });
    }
  }

  // What the settings need of the window: their sheet and their tile (wc-settings.js).
  const settingsCtx = () => ({
    account: state.account,
    onSignOut: signOut,
    rpc: newsRpc,
    // The copies this device kept (lex-reads.js): the screen of notifications stands from its copy.
    kept,
    // The row «Top up balance» of the settings (the drawer of a narrow window has no foot since 09.12.2026).
    topUp: () => { if (topUpAction) topUpAction(); },
  });
  function openSettings() { return WcSettings.open(settingsCtx()); }

  // ── Narrow-screen bookkeeping ─────────────────────────────────────────────
  // One class on the root, set from one media query, so every rule that needs
  // to know "are we on a phone?" reads the same answer. The real phone layout
  // is step 5; this is the switch it will hang off.
  // ── The keyboard ──────────────────────────────────────────────────────────
  // On iOS the on-screen keyboard does NOT shrink the layout viewport: the page
  // stays its full height and the keyboard is drawn over the bottom of it. So a
  // composer pinned to the bottom ends up underneath it, and the reader types
  // into something they cannot see. visualViewport is the only API that reports
  // what is actually visible, and its height is what the shell is sized to.
  //
  // The offsetTop term matters as much as the height: when iOS scrolls the page
  // itself to reveal a focused field, the visual viewport moves down the layout
  // viewport, and without accounting for that the top bar slides off.
  function watchKeyboard() {
    const vv = global.visualViewport;
    const root = document.getElementById('wc-root');
    if (!vv) {
      // No visualViewport (an old browser, or a shell that resizes properly on
      // its own): the dvh fallback in the stylesheet already handles it.
      return;
    }
    let raf = 0;
    // Последние применённые значения. Писать в стиль одно и то же — не
    // «безобидно»: каждая запись в `transform` на <body> заставляет заново
    // складывать всю страницу, а `visualViewport` во время инерционной
    // прокрутки на iOS шлёт события пачками. Это и было главным источником
    // дёрганья: не сама прокрутка, а перекладка страницы под ней.
    let lastH = -1;
    let lastOffset = -1;
    // Самое высокое, каким это окно бывало. Признак «клавиатура поднята»
    // считается ОТ НЕГО, а не от текущего `innerHeight`.
    //
    // Почему не от текущего: в приложении на iPhone экранная клавиатура
    // укорачивает и layout-окно тоже, и `innerHeight - vv.height` выходит
    // нулём при поднятой клавиатуре (замерено 2026-08-21: 539 и 539 при
    // клавиатуре во весь низ экрана). Признак не включался вовсе, и правила,
    // которые на него опираются, молчали. В браузере на столе разницы нет:
    // там окно не укорачивается, и оба способа дают одно и то же.
    let maxH = 0;
    // Печатает ли человек прямо сейчас. Без этой проверки признак включался бы
    // на обычном изменении размера окна на столе: сузили окно вдвое — «высота
    // упала», значит клавиатура. Клавиатура не появляется сама по себе: она
    // приходит только к полю в фокусе.
    const typing = () => {
      const el = document.activeElement;
      return !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT');
    };
    const apply = () => {
      raf = 0;
      const h = Math.round(vv.height);
      // Пока в поле не пишут, высота окна и есть «полная» — запоминаем её как
      // есть, в том числе когда окно уменьшили. Пока пишут — не трогаем:
      // именно от запомненной высоты и считается, поднялась ли клавиатура.
      if (!typing()) maxH = global.innerHeight;
      if (h !== lastH) {
        lastH = h;
        document.documentElement.style.setProperty('--wc-vh', h + 'px');
        // A keyboard is "open" when the visual viewport is meaningfully shorter
        // than the tallest this window has been. 120px of slack keeps the
        // browser's own collapsing toolbars from counting as one.
        root.classList.toggle('is-keyboard', typing() && (maxH - h) > 120);
      }
      // Смещение здесь больше не пишется: у него свой, синхронный путь
      // (`applyOffset` ниже). Две точки записи одного свойства — это два
      // разных срока для одного и того же, то есть ровно та рассинхронизация,
      // из-за которой кадр и уезжал.
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(apply); };

    // ⚠️ ДВЕ ЗАПИСИ — ДВА РАЗНЫХ СРОКА, И ПУТАТЬ ИХ НЕЛЬЗЯ.
    //
    // Когда каретка встаёт в поле, WebKit САМ прокручивает страницу, чтобы
    // показать поле над клавиатурой: `window.scrollY` становится равным
    // `vv.offsetTop`. Наша `translateY` — это ОТВЕТ на уже случившийся сдвиг,
    // и отложить его на кадр значит нарисовать кадр со сдвинутой страницей.
    // Ровно это и был рывок: «поставил курсор — переписка дёрнулась вверх,
    // убрал — дёрнулась обратно».
    //
    // Замерено покадрово на приложении (iPhone 17 Pro). Порядок не тот, каким
    // он кажется: `resize` приходит первым (61 мс после нажатия) и приносит
    // ТОЛЬКО высоту — `offsetTop` в этот момент ещё ноль, страница на месте.
    // Сдвиг приезжает ОТДЕЛЬНЫМ событием прокрутки ещё через 33 мс (94 мс):
    // `scrollY` 335, шапка на -335, первый ход на -195. Пока обе записи шли
    // через кадр, ответ появлялся на 110 мс — то есть один кадр страницы,
    // уехавшей на 335 px, человек видел. Чинить это по `resize` бесполезно:
    // на `resize` двигать ещё нечего.
    //
    // Поэтому делим не по событию, а по тому, ЧТО пишется:
    //
    //  · СМЕЩЕНИЕ (`transform` на <body>) — синхронно, в том же кадре, где
    //    сдвиг случился. Иначе оно не компенсация, а вторая анимация.
    //  · ВЫСОТА (`--wc-vh`, класс `is-keyboard`) — по-прежнему через кадр. Это
    //    она перекладывает всю страницу, и это её `visualViewport` шлёт
    //    пачками; ради неё кадр здесь и появился.
    //
    // Сама по себе синхронная запись смещения пачек не боится, и это тоже
    // замерено, а не предположено: `lastOffset` отсекает повтор того же
    // значения, а `offsetTop` меняется только когда страницу двигает
    // клавиатура. Своя прокрутка ленты идёт внутри `div`, и видимое окно от
    // неё не съезжает вовсе — на ленте из 80 ходов (7150 px при окне 539) с
    // поднятой клавиатурой три броска пальцем дали РОВНО НОЛЬ событий
    // прокрутки видимого окна.
    const applyOffset = () => {
      const offset = Math.round(vv.offsetTop);
      if (offset === lastOffset) return;
      lastOffset = offset;
      document.body.style.transform = offset ? `translateY(${offset}px)` : '';
    };
    vv.addEventListener('resize', () => { applyOffset(); schedule(); });
    vv.addEventListener('scroll', () => { applyOffset(); schedule(); });
    apply();

    // A field that gets focus while the keyboard is coming up must end up above
    // it. The delay is the animation; without it the scroll happens against the
    // pre-keyboard geometry and lands in the wrong place. Only where a keyboard
    // comes up (a finger): with a mouse nothing covers the feed, and the one who
    // reads the middle stays there (Gennady 30.11.2026) — the window taken again,
    // a reply and a focus by code come here too.
    document.getElementById('wc-input').addEventListener('focus', () => {
      if (!(global.matchMedia && global.matchMedia('(pointer: coarse)').matches)) return;
      setTimeout(() => { try { WcThread.scrollToEnd({ keep: true }); } catch (_) {} }, 300);
    });
  }

  function watchWidth() {
    const root = document.getElementById('wc-root');
    const mq = global.matchMedia('(max-width: 720px)');
    // The history is a drawer at every width now, so width no longer decides
    // whether it is open — it starts closed everywhere and only the hamburger
    // opens it. .is-narrow survives because other rules (gutters, sheet shape)
    // genuinely are width questions.
    root.classList.add('is-sidebar-collapsed');
    const apply = () => root.classList.toggle('is-narrow', mq.matches);
    apply();
    mq.addEventListener('change', apply);
  }

  // ── The two glass bars ────────────────────────────────────────────────────
  // The bar and the composer are laid OVER the thread so the conversation can
  // be seen through them (wc-app.css, "Glass"). That only works if the thread
  // reserves their heights as padding — otherwise the newest message is born
  // underneath the composer and the oldest under the bar.
  //
  // Measured rather than assumed: the composer grows with the typed text and
  // with attachment thumbnails, and a hardcoded number would be wrong the
  // moment somebody types a second line.
  function watchBarHeights() {
    const topbar = document.querySelector('.wc-topbar');
    const composer = document.querySelector('.wc-composer-wrap:not(.lex-live-copy *)');
    if (!topbar || !composer) return;
    const root = document.documentElement;
    // Same guard as the keyboard watcher: writing an unchanged value still
    // makes the browser lay the page out again, and ResizeObserver fires in
    // bursts while the textarea grows.
    let lastTop = -1;
    let lastBottom = -1;
    const apply = () => {
      const t = Math.round(topbar.getBoundingClientRect().height);
      const c = Math.round(composer.getBoundingClientRect().height);
      if (t !== lastTop) { lastTop = t; root.style.setProperty('--wc-topbar-h', t + 'px'); }
      // The box grew or shrank (lines of text, the line of a reply): a reader at the end stays at the end.
      if (c !== lastBottom) { lastBottom = c; root.style.setProperty('--wc-composer-h', c + 'px'); WcThread.keepAtBottom(); }
    };
    // In the same frame, before it is painted: a frame later the lane stood by the old height (the field after a send).
    if (global.ResizeObserver) {
      const ro = new ResizeObserver(apply);
      ro.observe(topbar);
      ro.observe(composer);
    }
    global.addEventListener('resize', apply);
    apply();
    measureBars = apply;
  }
  // The heights of the bars taken at once (watchBarHeights): the page behind the gate has bars of height 0, and the first
  // frame after it drew the main page under the bar until the observer's next frame.
  let measureBars = null;

  // ── The gate ──────────────────────────────────────────────────────────────
  // A plain form on our own page. The extension wraps the same form in a nested
  // chrome-extension:// iframe purely because it renders over an arbitrary
  // site; here the page is ours and there is nobody to isolate the password
  // from.
  // Карта кодов отказа переехала в общий lex-error-text.js — тот же список
  // читает расширение (popup.js / login-frame.js), где до этого на экран
  // уходили EMAIL_TAKEN и «signup failed: 500». Служебный код остаётся в
  // журнале: по нему потом и разбирают, почему не пустило.
  function gateErrorText(err) {
    const raw = String((err && err.message) || err || '');
    if (raw) { try { if (typeof lexLog === 'function') lexLog('[wc-app] auth failed:', raw); } catch (_) {} }
    if (global.LexErrorText) return global.LexErrorText.auth(raw);
    return 'Did not work: ' + raw;
  }

  function gateStatus(text, isError) {
    const el = document.getElementById('wc-gate-status');
    el.textContent = text || '';
    el.classList.toggle('is-error', !!isError);
  }

  // ── Gate views: sign-in / email confirmation / password recovery ────────────
  // Three views share the one card; only one shows at a time.
  const CODE_TTL_MS = 60 * 60 * 1000;   // mailer_otp_exp = 1 hour
  const PENDING_EMAIL_KEY = 'lexPendingConfirmEmail';
  const PENDING_SENT_KEY = 'lexPendingConfirmSentAt';
  let confirmEmail = '';
  let codeSentAt = 0;
  let resendTimer = null;

  function gateShowView(which) {
    const map = { auth: 'wc-view-auth', confirm: 'wc-view-confirm', recover: 'wc-view-recover' };
    Object.keys(map).forEach((k) => {
      const el = document.getElementById(map[k]);
      if (el) el.hidden = (k !== which);
    });
    gateStatus('');
  }

  function rememberPending(email) {
    confirmEmail = email;
    codeSentAt = Date.now();
    try {
      localStorage.setItem(PENDING_EMAIL_KEY, email);
      localStorage.setItem(PENDING_SENT_KEY, String(codeSentAt));
    } catch (_) { /* private mode */ }
  }
  function clearPending() {
    confirmEmail = '';
    codeSentAt = 0;
    try { localStorage.removeItem(PENDING_EMAIL_KEY); localStorage.removeItem(PENDING_SENT_KEY); } catch (_) {}
  }
  // The server answers "wrong code" and "expired code" the same way, so which
  // message to show is decided here, by how old the code is.
  function codeErrorText() {
    const age = codeSentAt ? (Date.now() - codeSentAt) : 0;
    return age >= CODE_TTL_MS ? 'That code has expired. Request a new one.' : 'That code is wrong. Check it and try again.';
  }
  function isUnconfirmedError(err) {
    return /email.?not.?confirmed|email_not_confirmed/i.test(String((err && err.message) || err || ''));
  }
  function showConfirmView(email) {
    confirmEmail = email;
    gateShowView('confirm');
    const codeEl = document.getElementById('wc-confirm-code');
    if (codeEl) codeEl.value = '';
    const hint = document.getElementById('wc-confirm-hint');
    if (hint) hint.textContent = 'We sent a code to ' + email + '. Enter it to finish creating your account.';
    try { codeEl.focus(); } catch (_) {}
  }

  // Скелет первой загрузки снимается ровно тогда, когда решено, ЧТО показать —
  // форму входа или приложение. Раньше в этот промежуток был белый экран.
  //
  // Сигнал оболочке отсюда УБРАН и подаётся отдельно (`shellPageReady`): скелет
  // и заставка снимаются в разные моменты. Скелет — как только решено, что
  // показывать; заставка — когда каретка встала в поле, чтобы человек увидел
  // сразу конечный вид, а не подпрыгивающий от клавиатуры экран.
  // The place of the last time still opening past placeFirstFrame's 1.5 s (a chat left open over the window, its server
  // slow): the ground stays until it stands, at most PLACE_HOLD_MS more — never the main page for a moment, then the chat
  // (12.12.2026, Gennady: no stand-in of another look than what takes its place; measured: ground → main page 1 s → chat).
  const PLACE_HOLD_MS = 3000;
  function hideBoot() {
    const b = document.getElementById('wc-boot');
    if (!b) return;
    if (!placeOpening) { b.hidden = true; return; }
    const t0 = Date.now();
    // (the chat of the place on the screen with its messages: it stands, whatever of its opening is still on its way)
    const stands = () => !!state.conversationId && !!document.querySelector('#wc-turns > .wc-turn');
    // (the chat that stood is placed by its lane in its next frames — at its end or on its new line: the ground goes after
    // two frames, over a chat already in its place)
    const off = () => { b.hidden = true; };
    const later = () => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => requestAnimationFrame(off)) : setTimeout(off, 32));
    const look = () => { if (!placeOpening || Date.now() - t0 > PLACE_HOLD_MS) off(); else if (stands()) later(); else setTimeout(look, 30); };
    look();
  }

  // ── Разговор с родной оболочкой ────────────────────────────────────────────
  //
  // Приложение на iPhone и программа для Мака держат поверх окна свою заставку
  // — чёрный экран с логотипом, — и снимают её ПО ЭТОМУ сигналу, а не по
  // «страница загрузилась». Разница видна глазом: `didFinish` приходит, когда
  // приехал документ, а вход, список бесед и первая беседа грузятся запросами
  // ПОСЛЕ него — то есть по нему заставка снялась бы над полупустым экраном,
  // ровно тем «подгружается по частям», от которого уходим.
  //
  // У оболочки есть и свой предохранитель по времени, так что старая страница
  // (или сеть, которая не доехала) её не запирает.
  //
  // Подаётся ОДИН раз: заставка снимается один раз, а поводов позвать несколько
  // (каретка встала, каретка не встала за срок, показана форма входа).
  let shellReadySent = false;
  function shellPageReady() {
    if (shellReadySent) return;
    shellReadySent = true;
    try {
      const h = global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.lexshell;
      if (h && typeof h.postMessage === 'function') h.postMessage('ready');
    } catch (_) { /* в браузере моста нет — и не надо */ }
  }

  // The first real frame stands (12.12.2026, Gennady: «ничего не должно показывать заглушку другого вида, чем то, что её
  // сменит»): the word `framed` to the shell — the launch cover of its window goes then, not at `ready`
  // (macos/electron/launchcover.js). Stands: the board laid out (its tiles, no skeleton of Today) and every chat tile on the
  // screen standing — its frame up, or its still copy drawn with what the chat will show (wc-board-chat.js copyIn,
  // data-drawn); off the board, what the boot put there (the chat of the place, placeFirstFrame) is real. At most
  // FRAMED_MS: what has not come by then does not keep the window covered (the shell has its own deadline too).
  const FRAMED_MS = 2000;
  let framedSent = false;
  function firstFrameStands() {
    if (placeOpening) return false;
    if (!boardOn()) return true;
    // The blocks of the place stand: their layout known, a block or the quiet line of a place with none, no skeleton.
    const host = document.getElementById('wc-blocks');
    if (!host || !today.ready || host.querySelector('.lex-blocks-skeleton') || !host.querySelector('.lex-block, .lex-blocks-empty:not([hidden])')) return false;
    for (const h of host.querySelectorAll('.lex-board-live-host')) {
      if (!h.getClientRects().length) continue;
      const w = h.querySelector(':scope > .lex-live-wait');
      if (w && w.dataset.drawn !== '1') return false;
    }
    return true;
  }
  function shellFramedSoon() {
    let h = null;
    try { h = global.webkit && global.webkit.messageHandlers && global.webkit.messageHandlers.lexshell; } catch (_) { h = null; }
    if (framedSent || embed || !h || typeof h.postMessage !== 'function' || typeof requestAnimationFrame !== 'function') return;
    const t0 = Date.now();
    const look = () => {
      if (framedSent) return;
      if (!firstFrameStands() && Date.now() - t0 < FRAMED_MS) { requestAnimationFrame(look); return; }
      framedSent = true;
      try { h.postMessage('framed'); } catch (_) { /* gone */ }
    };
    requestAnimationFrame(look);
  }

  // Поставить курсор и, когда каретка встанет (или когда станет ясно, что за
  // отпущенный срок не встанет), отпустить заставку.
  //
  // Ответ «не встала» тоже снимает заставку: держать чёрный экран из-за
  // невставшего курсора — обмен плохого на худшее. Дальше вопрос закрывает
  // предохранитель оболочки, у него тот же срок.
  function caretThenReveal() {
    // The main page of the people has no field (the capsule of a new chat stands there, В7.64): nothing waits for a caret.
    if (homeOn()) { shellPageReady(); return; }
    let p;
    try { p = WcComposer.focusUntilCaret({ raiseKeyboard: true }); } catch (_) { p = null; }
    if (!p || typeof p.then !== 'function') { shellPageReady(); return; }
    p.then(shellPageReady, shellPageReady);
  }

  // Окно на Маке живёт дольше страницы: его прячут и показывают, а страница всё
  // это время загружена. Значит «человек открыл окно» приходит снаружи — этим
  // вызовом, из `AppDelegate.show()`. На iPhone его нет: там открытие окна и
  // есть запуск приложения.
  //
  // На iPhone он тоже нужен, и по той же причине с другой стороны: приложение
  // зовёт его КАЖДЫЙ раз, когда становится активным — и на запуске, и на
  // возврате из фона. До этого момента окно не может взять клавиатуру себе, и
  // курсор, поставленный раньше, каретки не даёт (замер 2026-08-21).
  //
  // Позвали раньше, чем собрался интерфейс, — вызов молча уходит в никуда, и
  // это не потеря: `enterApp` ставит курсор сам, когда дойдёт.
  global.__lexFocusComposer = function () {
    if (!composerReady) return;
    try { caretThenReveal(); } catch (_) { /* noop */ }
  };

  // Есть ли уже поле, в которое можно ставить курсор.
  let composerReady = false;

  function showGate() {
    hideBoot();
    // Форма входа — конечный вид сама по себе: ждать здесь нечего, каретки в
    // чате не будет, пока человек не вошёл.
    shellPageReady();
    document.getElementById('wc-gate').hidden = false;
    document.getElementById('wc-root').hidden = true;
    gateShowView('auth');
  }

  function wireGate() {
    const email = () => document.getElementById('wc-email').value.trim();
    const password = () => document.getElementById('wc-password').value;

    async function attempt(label, fn, isSignup) {
      if (!email() || !password()) { gateStatus('Enter your email and password.', true); return; }
      gateStatus(label);
      try {
        const r = await fn(email(), password());
        // Registration with email confirmation on: go to the code screen, not
        // the chat. The server already mailed a code.
        if (isSignup && r && r.needsConfirm) { rememberPending(email()); showConfirmView(email()); return; }
        await enterApp();
      } catch (err) {
        // An unconfirmed account can't sign in — route to the code screen and
        // get a fresh code on its way, instead of showing "wrong password".
        if (isUnconfirmedError(err)) { showConfirmView(email()); doResendConfirm(true); return; }
        gateStatus(gateErrorText(err), true);
      }
    }

    document.getElementById('wc-gate-form').addEventListener('submit', (e) => {
      e.preventDefault();
      attempt('Signing in…', (a, b) => WcAuth.signIn(a, b));
    });
    document.getElementById('wc-signup').addEventListener('click', () =>
      attempt('Creating your account…', (a, b) => WcAuth.signUp(a, b), true));
    // В браузере это уход по адресу и сюда управление уже не вернётся. В
    // приложении открывается системный лист входа, и вернуться он обязан —
    // в том числе когда человек нажал «Отмена».
    document.getElementById('wc-google').addEventListener('click', async () => {
      const btn = document.getElementById('wc-google');
      btn.disabled = true;
      gateStatus('Taking you to Google…');
      let r;
      try {
        r = await WcAuth.signInWithGoogle();
      } catch (err) {
        r = { ok: false, error: String((err && err.message) || err) };
      }
      btn.disabled = false;
      if (!r || r.redirected) return;          // браузер уже уходит со страницы
      if (r.ok) {
        await WcAuth.fillUser();
        await enterApp();
        return;
      }
      // Отмена — не ошибка. Красное сообщение на «я передумал» — это ровно то,
      // из-за чего люди решают, что приложение сломалось.
      if (r.cancelled) { gateStatus(''); return; }
      gateStatus('Google sign-in did not go through: ' + (r.error || 'unknown'), true);
    });

    // ── Email confirmation view ───────────────────────────────────────────────
    async function doConfirm() {
      const code = document.getElementById('wc-confirm-code').value.trim();
      if (!code) { gateStatus('Enter the code from the email.', true); return; }
      gateStatus('Confirming…');
      try {
        await WcAuth.confirmSignup(confirmEmail, code);
        clearPending();
        await enterApp();
      } catch (err) {
        // Wrong or expired — same server answer, decided by age. The field is
        // NOT cleared, so a typo can be fixed without retyping.
        try { if (typeof lexLog === 'function') lexLog('[wc-app] confirm failed:', String((err && err.message) || err)); } catch (_) {}
        gateStatus(codeErrorText(), true);
      }
    }

    async function doResendConfirm(silent) {
      if (!confirmEmail) return;
      if (!silent) gateStatus('Sending…');
      try {
        await WcAuth.resendConfirm(confirmEmail);
        rememberPending(confirmEmail);
        gateStatus('A new code is on its way to ' + confirmEmail + '.');
        startResendCooldown();
      } catch (err) {
        gateStatus(gateErrorText(err), true);
      }
    }

    function startResendCooldown() {
      const btn = document.getElementById('wc-confirm-resend');
      if (resendTimer) { clearInterval(resendTimer); resendTimer = null; }
      const until = Date.now() + 30 * 1000;
      btn.disabled = true;
      const tick = () => {
        const left = Math.ceil((until - Date.now()) / 1000);
        if (left <= 0) { clearInterval(resendTimer); resendTimer = null; btn.disabled = false; btn.textContent = 'Resend code'; return; }
        btn.textContent = 'Resend code (' + left + ')';
      };
      tick();
      resendTimer = setInterval(tick, 1000);
    }

    document.getElementById('wc-confirm-form').addEventListener('submit', (e) => { e.preventDefault(); doConfirm(); });
    document.getElementById('wc-confirm-resend').addEventListener('click', () => doResendConfirm(false));
    document.getElementById('wc-confirm-back').addEventListener('click', () => { clearPending(); gateShowView('auth'); });

    // ── Password recovery view ────────────────────────────────────────────────
    function resetRecoverView() {
      document.getElementById('wc-recover-step2').hidden = true;
      document.getElementById('wc-recover-send').hidden = false;
      document.getElementById('wc-recover-email').readOnly = false;
      document.getElementById('wc-recover-code').value = '';
      document.getElementById('wc-recover-password').value = '';
      document.getElementById('wc-recover-hint').textContent = 'Enter your email — we’ll send you a code.';
    }

    async function doSendRecover() {
      const em = document.getElementById('wc-recover-email').value.trim();
      if (!em) { gateStatus('Enter your email.', true); return; }
      gateStatus('Sending…');
      try {
        await WcAuth.recoverRequest(em);
        codeSentAt = Date.now();
        document.getElementById('wc-recover-email').readOnly = true;
        document.getElementById('wc-recover-send').hidden = true;
        document.getElementById('wc-recover-step2').hidden = false;
        document.getElementById('wc-recover-hint').textContent = 'We sent a code to ' + em + '. Enter it below with a new password.';
        gateStatus('');
        try { document.getElementById('wc-recover-code').focus(); } catch (_) {}
      } catch (err) {
        gateStatus(gateErrorText(err), true);
      }
    }

    async function doRecoverReset() {
      const em = document.getElementById('wc-recover-email').value.trim();
      const code = document.getElementById('wc-recover-code').value.trim();
      const pw = document.getElementById('wc-recover-password').value;
      if (!code || !pw) { gateStatus('Enter the code and a new password.', true); return; }
      if (pw.length < 6) { gateStatus('The password is too short — use at least 6 characters.', true); return; }
      gateStatus('Saving…');
      try {
        await WcAuth.recoverConfirm(em, code, pw);
        clearPending();
        await enterApp();
      } catch (err) {
        const raw = String((err && err.message) || err || '');
        if (/weak_password|at least \d|password is too short|should be at least/i.test(raw)) {
          gateStatus('The password is too short — use at least 6 characters.', true);
        } else if (/same_password|different from (the old|your)/i.test(raw)) {
          gateStatus('Choose a password different from your current one.', true);
        } else {
          gateStatus(codeErrorText(), true);
        }
      }
    }

    document.getElementById('wc-forgot').addEventListener('click', () => {
      resetRecoverView();
      document.getElementById('wc-recover-email').value = email(); // carry the typed email over
      gateShowView('recover');
      try { document.getElementById('wc-recover-email').focus(); } catch (_) {}
    });
    document.getElementById('wc-recover-back').addEventListener('click', () => gateShowView('auth'));
    document.getElementById('wc-recover-form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!document.getElementById('wc-recover-step2').hidden) doRecoverReset(); else doSendRecover();
    });
    document.getElementById('wc-recover-submit').addEventListener('click', () => doRecoverReset());
  }

  // ── Boot ──────────────────────────────────────────────────────────────────


  async function enterApp() {
    document.getElementById('wc-gate').hidden = true;
    gateStatus('');
    document.getElementById('wc-news-back').onclick = () => { if (!backByTrail()) sectionBack.go(); };
    // The database's signals: one channel for the whole visit (sign-out reloads the page).
    // The balance in the header follows the signal «balance» — a debit, a top-up — and is
    // read again once after a break of the channel.
    signals.start();
    // The first opening of the channel is the start itself: the balance is read just below.
    let balanceFirst = true;
    // A model was added or replaced (public.models, text_model_menu.sql): the menus read the rows again, and the name of the
    // model on the screen follows. A frame of a tile hears its page's storage (wc-backend.js).
    if (!embed) signals.follow(['models'], () => global.LexTextModels.load());
    global.LexTextModels.onChange(() => refreshTextModelLabel());
    signals.follow(['balance'], (signal) => {
      if (!signal && balanceFirst) { balanceFirst = false; return; }
      balanceFirst = false;
      WcBus.broadcast({ type: 'WC_BALANCE_CHANGED' });
    });
    // A new page is out (supabase/migrations/page_signal.sql): the release tells the server, the
    // server tells every open Lex. The Mac app reloads its window, a browser its tab (applyNewPage: when the device holds
    // the new version and nothing is typed). Nothing asks the server on a timer.
    let pageFirst = true;
    signals.follow(['page'], async (signal) => {
      if (!signal) {
        // The channel is open again and the journal could not say what was missed: the page itself
        // is asked once. The first opening is the start — the page just loaded is the newest.
        if (pageFirst) { pageFirst = false; return; }
        pageNewStamp = await liveStamp();
      } else {
        pageFirst = false;
        pageNewStamp = (signal.payload && signal.payload.stamp) ? String(signal.payload.stamp) : null;
      }
      applyNewPage();
    });
    // The list of chats changed on any device: a new chat, a new message, a title, a rename,
    // hiding (account_changes.sql), pinned, read, unread, deleted (chat_states.sql). The list Chats
    // is read anew, and the open chat if the screen lacks a message the server has; the list of
    // Profi.ru follows its own signal «profi». After a break the journal of changes hands over
    // what was missed; only when it cannot (signal null) the list is read on its own below.
    // The signals of 400 ms make one run (SETTLE_MS): every chat they name is looked at (`all`). On a wide window the
    // panel of the chats of Lex is not on the screen (the rail stands in its place): its list is read only for the chat
    // open (its name in the head comes from it) and otherwise kept stale until the panel or a narrow window shows it.
    let chatsFirst = true;
    signals.follow(['chats'], async (signal) => {
      if (!signal) {
        if (chatsFirst) { chatsFirst = false; return; }
        // The catch-up after a break of the channel: «Updating…» in the head while it runs past its grace (lex-busy.js).
        const caught = (global.LexBusy && global.LexBusy.catchUp) ? global.LexBusy.catchUp() : () => {};
        try { await refreshConversations(); } finally { caught(); }
        catchUpOpenChat(state.conversationId);
        return;
      }
      chatsFirst = false;
      const keys = (signal.all || [signal]).map((x) => String((x && x.payload && x.payload.chat) || ''));
      const mine = keys.filter((k) => !k.startsWith('__lex_profi__'));
      if (!mine.length) return;
      const open = state.conversationId;
      // The chat open is a chat of a person (a folder): its name and messages are its own read's (folder_item, at the
      // signal «folders»), the list of the chats of Lex has nothing for it.
      if (panelUnseen() && !mine.some((k) => !k || (k === open && !WcHistory.isFolderKey(k)))) { convsStale = true; return; }
      await refreshConversations();
      if (open && mine.includes(open)) catchUpOpenChat(open);
    }, { settle: SETTLE_MS, drop: ownEcho });
    // The unread of the account changed on any device (unread_counts.sql): the numbers of the
    // lines, the section buttons are read anew; after a break of the channel — once more.
    // (the echo of this window's own «seen» is counted by it already: localRead)
    if (!embed) signals.follow(['unread'], () => readUnread(), { settle: SETTLE_MS, drop: ownEcho });
    // «Typing» from a messenger (the canvas «Служебное ленты», 29.11.2026): who writes or records a voice message in a
    // chat of a person or a group now — the signal `typing` { chat, name, act: 'typing' | 'voice' | 'stop' }. A word
    // stands 6 s unless it comes again, as in Telegram. No program on the server sends this signal yet: the page is
    // ready for it (docs/spec/20-chat.md, «Сообщения»).
    const typers = new Map();   // name → { act, timer }
    let typersChat = null;
    const paintTypers = () => WcThread.setTyping([...typers].map(([name, t]) => ({ name, act: t.act })));
    signals.on('typing', (p) => {
      if (!p || !p.chat || String(p.chat) !== state.conversationId || !p.name) return;
      // The words of who typed in another chat are not this one's.
      if (typersChat !== state.conversationId) { for (const t of typers.values()) clearTimeout(t.timer); typers.clear(); typersChat = state.conversationId; }
      const name = String(p.name);
      const old = typers.get(name);
      if (old) clearTimeout(old.timer);
      if (p.act === 'stop') typers.delete(name);
      else typers.set(name, { act: p.act === 'voice' ? 'voice' : 'typing', timer: setTimeout(() => { typers.delete(name); paintTypers(); }, 6000) });
      paintTypers();
    });
    // The network came back: «Connecting…» in the head of the chat while the channel of the signals opens again, then
    // «Updating…» while the open chat is read again, then its own line (STANDARD.md В6 «Загрузка»; while there is no
    // network the head says «Waiting for network…» by lex-busy.js). As every word of the connection (lex-busy.js, rule 3,
    // 12.12.2026): nothing for the first second — a way back quicker than that is no news —, then each word 0.5 s at least.
    global.addEventListener('online', async () => {
      if (!global.WcHeader || !WcHeader.setNet) return;
      let phase = 'connecting';
      let shownAt = null;
      const grace = setTimeout(() => { shownAt = Date.now(); WcHeader.setNet(phase); }, NET_GRACE_MS);
      const put = async (p) => {
        if (shownAt == null) { phase = p; return; }
        // Each word stands long enough to be read (0.5 s), however fast the way back is.
        const left = 500 - (Date.now() - shownAt);
        if (left > 0) await new Promise((res) => setTimeout(res, left));
        phase = p;
        shownAt = Date.now();
        WcHeader.setNet(p);
      };
      const live = await new Promise((res) => {
        if (signals.isLive && signals.isLive()) { res(true); return; }
        let off = null;
        const t = setTimeout(() => { if (off) off(); res(false); }, 6000);
        off = signals.onLive((on) => { if (on) { clearTimeout(t); if (off) off(); res(true); } });
        if (signals.wake) signals.wake();
      });
      if (navigator.onLine === false) { clearTimeout(grace); WcHeader.setNet(null); return; }
      await put('updating');
      const key = state.conversationId;
      try {
        if (key && WcHistory.isFolderKey(key)) await refreshFolderChat({ payload: { chatKey: key } });
        else if (key) { catchUpOpenChat(key); await new Promise((res) => setTimeout(res, 900)); }
      } catch (_) { /* the chat reads itself at the next signal */ }
      clearTimeout(grace);
      if (shownAt != null) await put(null);
      WcHeader.setNet(null);
      if (!live) console.warn('[wc] signals: not open again within 6 s of the network');
    });
    // A row of Claude Code that came without the owner's message — the Mac's work on a code
    // task from this chat, its progress and its Итог (lex_cc_row_put, claude_code_rows.sql): the
    // open chat is read anew, so the row appears and grows while the Mac works. Not while this
    // page draws its own answer: the next signal after it brings the row. An order chat of Profi
    // shows the row when opened again (its section reads it on its own signal).
    let ccRowTimer = null;
    let folderRowTimer = null;
    signals.follow(['chat'], (signal) => {
      const key = signal && signal.payload && String(signal.payload.chat || '');
      // A row mac:<N> of a development task in a chat of a folder (a task chat of an agent): every write of it comes
      // with this signal (lex_cc_row_put), and the open folder chat reads itself, as at the signal «folders» about it
      // (2026-11-28) — so the folders need no signal of their own at each step (agent_chat_dev_row_quiet.sql).
      if (key && WcHistory.isFolderKey(key) && /^mac:/.test(String(signal.payload.uid || ''))) {
        clearTimeout(folderRowTimer);
        folderRowTimer = setTimeout(() => { refreshFolderChat({ payload: { chatKey: key } }).catch(() => {}); }, 300);
        return;
      }
      // The quick reply to a message waiting in the open chat, of any kind: an order's and a folder's too. And a message answered so
      // that Stop left in the chat without a turn (lex_queue_return): it waits no more, its reply stays.
      if (key && key === state.conversationId && signal.payload.state === 'quick') { onQueueSignal(signal.payload); return; }
      if (key && key === state.conversationId && signal.payload.state === 'failed' && WcThread.waitingOps().includes(String(signal.payload.op))) {
        WcThread.unwait(String(signal.payload.op));
        return;
      }
      if (!key || key !== state.conversationId || key.startsWith('__lex_profi__') || WcHistory.isFolderKey(key)) return;
      // An answer the server writes (chat_turn_fate.sql): this page's own is on the screen by its
      // stream; a let-go number has nothing to show. Another device's answer grows here.
      const op = signal.payload.op;
      if (onQueueSignal(signal.payload)) return;
      if (op && (ownOps.has(op) || signal.payload.state === 'released')) return;
      clearTimeout(ccRowTimer);
      ccRowTimer = setTimeout(() => {
        WcThread.whenFree('cc-row', () => {
          if (state.conversationId === key && !WcThread.isStreaming()) openConversation(key, { again: true }).catch(() => {});
        });
      }, 300);
    });
    // The bot's service chat on a server before profi_bot_turns.sql: a word of the bot comes with the signal «profi» only
    // (with the migration the signal «chat» above reads it, as any chat). Read again where it stands.
    signals.follow(['profi'], () => {
      if (sectionOn || !isServiceKey(state.conversationId)) return;
      WcThread.whenFree('bot', () => {
        if (!sectionOn && isServiceKey(state.conversationId)) openConversation(BOT_KEY, { again: true }).catch(() => {});
      });
    });
    // Every start is on the board, Today (29.11.2026: the Mac app no longer starts in the mode it was left in — a chat
    // opened on a wide window put it in Flow, and the next start came up on the old column).
    mode = 'today';
    try { global.localStorage.removeItem(MODE_KEY); } catch (_) { /* nothing kept */ }
    loadSections();
    // The account had a board the last time: the board reads its blocks at once, as the sections' answer would ask.
    // A window of one chat (a live tile of the board among them) shows no board: it does not read one.
    if (hasPeople() && !flow.hasPeople && !soloChat) { todayWarmed = true; cards.warm(); }

    // ВСЁ ОСТАЛЬНОЕ В ЭТОЙ ФУНКЦИИ ЧИТАЕТ ХРАНИЛИЩЕ, ПОЭТОМУ ПРОВЕРКА ПЕРВОЙ.
    // Единственная точка входа в приложение: сюда приходят и форма, и
    // регистрация, и возврат от Google, и уже лежавший пропуск. Значит, «вошёл
    // другим, ни разу не выйдя» ловится здесь наравне с обычным входом — не
    // полагаемся на то, что человек нажмёт «Выйти».
    let wiped = false;
    try {
      const s = WcAuth.session();
      wiped = await WcWipe.resetIfAccountChanged(s && s.user && s.user.id);
    } catch (err) { console.warn('[wc] account switch check:', err && err.message); }
    // Оформление и размер текста boot() применил ДО этой проверки — значит, из
    // настроек прошлого человека. Перечитать после чистки, иначе его тема
    // осталась бы на экране до перезагрузки страницы.
    if (wiped) { try { await WcSettings.applyStored(); } catch (_) { /* noop */ } }

    // The draft of every chat (lex-drafts.js): this device's copy at once, the server's after it, and
    // again at the signal «drafts» — a draft typed on the iPhone stands here in the same chat. The
    // lists of chats show «Draft: …» from it (LexSection.draft).
    // A frame of a tile keeps no copy of its own: the page's drafts are its drafts (ten copies would each write the whole
    // device copy over the others), and what it listens to goes with the frame.
    const hostDrafts = embed && global.parent && global.parent !== global ? global.parent.LexDrafts : null;
    if (global.LexDrafts && hostDrafts) {
      const offs = new Set();
      global.LexDrafts = Object.assign(Object.create(hostDrafts), {
        init: () => hostDrafts.ready,
        onChange: (fn) => { const off = hostDrafts.onChange(fn); offs.add(off); return () => { offs.delete(off); off(); }; },
      });
      global.addEventListener('pagehide', () => { for (const off of offs) off(); offs.clear(); });
      await hostDrafts.ready;
      global.LexSection.setDrafts((key) => hostDrafts.line(key));
      global.LexDrafts.onChange(draftsChanged);
    } else if (global.LexDrafts) {
      let who = '';
      try { const s = WcAuth.session(); who = (s && s.user && s.user.id) || ''; } catch (_) { who = ''; }
      await global.LexDrafts.init({
        load: () => WcStore.one(DRAFTS_KEY, null),
        save: (copy) => WcStore.set({ [DRAFTS_KEY]: copy }),
        rpc: newsRpc,
        account: () => who,
      });
      global.LexSection.setDrafts((key) => (typedOpen.has(String(key)) ? null : global.LexDrafts.line(key)));
      global.LexDrafts.onChange(draftsChanged);
      signals.follow(['drafts'], () => { global.LexDrafts.pull(); });
      // the server's drafts — the second wave of the start: this device's copy stands in the first frame
      if (global.LexBusy && global.LexBusy.afterStart) global.LexBusy.afterStart(() => global.LexDrafts.pull());
      else global.LexDrafts.pull();
      // Hidden or closed: what was typed goes to the server now.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') global.LexDrafts.flush();
      });
      global.addEventListener('pagehide', () => { global.LexDrafts.flush(); });
    }

    // The curated defaults the owner publishes from the extension — models, prompts, knobs —
    // and the default model, side by side. Nothing on the screen waits for them: what they say
    // lies in this page's storage from the last time. The first question waits for them (send,
    // toggleVoice), so a turn never goes out on a default this page is about to replace.
    // The order of reactions by Gennady's use (LexMessage.reactOrder, В7.38): a frame of a tile shares its page's (a press
    // in one tile reorders them all, and the frame asks nothing); the page takes this device's copy at once and the
    // server's count with the model below — the start alone asks for it, never the opening of a chat (refreshPublished).
    const hostMessage = embed && global.parent && global.parent !== global ? global.parent.LexMessage : null;
    const reactHere = !(hostMessage && hostMessage.reactOrder) && !!(global.LexMessage && global.LexMessage.reactOrder);
    if (hostMessage && hostMessage.reactOrder && global.LexMessage && global.LexMessage.reactOrder) {
      global.LexMessage.reactOrder(hostMessage.reactOrder());
    } else if (reactHere) {
      const key = WcBackend.reactOrderKey;
      global.LexMessage.reactOrder(null, { save: (list) => WcStore.set({ [key]: list }).catch(() => {}) });
      WcStore.one(key, null).then((v) => {
        if (Array.isArray(v) && !global.LexMessage.reactOrder().server) global.LexMessage.reactOrder(v);
      }).catch(() => {});
    }
    publishedAt = Date.now();
    settingsIn = false;
    // The second wave of the start (LexBusy.afterStart, 12.12.2026): the first screen does not need them; a send in the
    // meantime stands its bubble at once and goes when they are in (sendEarly).
    const wave = (fn) => new Promise((res) => { if (global.LexBusy && global.LexBusy.afterStart) global.LexBusy.afterStart(() => res(fn())); else res(fn()); });
    settingsReady = wave(() => Promise.all([
      WcBackend.adoptPublished().catch((err) => console.warn('[wc] published settings:', err && err.message)),
      // the frame of a tile is made for its chat, or has just taken one: the model of that chat comes with this answer
      WcBackend.modelDefaults({ react: reactHere, chats: !embed, chat: state.conversationId || (soloChat ? soloChat.chatKey : '') }).catch((err) => console.warn('[wc] model defaults:', err && err.message)),
    ]));
    settingsReady.then(() => { settingsIn = true; });
    // Дальше набор перечитывается при открытии беседы — см. refreshPublished.
    // Список заготовок действий страница больше не спрашивает (09.12.2026): ряда
    // пилюль нет. Сохранённый список прежних сборок стирается здесь один раз.
    WcStore.keys().then((ks) => {
      const old = ks.filter((k) => k.indexOf('lexActionPresets_') === 0);
      if (old.length) return WcStore.remove(old);
    }).catch(() => {});

    // The first frame of the screen: the rail and the board where they stand at the end (hasPeople from the device).
    paintHome();
    document.getElementById('wc-root').hidden = false;
    if (measureBars) measureBars();
    // Скелет держится, пока на экране нет баланса и списка бесед: заставка
    // оболочки снимается по нему, и снять её раньше значит показать наполовину
    // собранный экран — ровно то, от чего уходим. Both stand from the copies this device kept
    // (lex-reads.js) in the first frame; the server is waited for only where there is no copy
    // yet — the first start on this device.
    //
    // `finally`, а не просто по порядку: не доехало — всё равно показываем, что
    // есть. Запертый навсегда скелет хуже неполного экрана.
    // The recorder of speed (LexBusy.speed): the load of the page → the list on the screen → the list fresh from the server.
    const startAct = (global.LexBusy && global.LexBusy.speed && !embed) ? global.LexBusy.speed.act('start', { at: 0 }) : null;
    try {
      // The first frames have BOOT_CAP_MS, no more (12.12.2026): with the copies of this device they stand at once; with
      // none (the first start here) or a server that does not answer, the shell with its field comes at the cap and the
      // list fills where it stands (its ladder of loading) — never a splash with no end.
      await Promise.race([
        Promise.all([firstFrameOf(refreshAccount), firstFrameOf((first) => {
          const going = refreshConversations(first);
          if (startAct) Promise.resolve(going).then(() => startAct.fresh(true, state.conversations.length ? 'list' : 'empty'), () => startAct.fail('list'));
          return going;
        })]),
        new Promise((res) => setTimeout(res, BOOT_CAP_MS)),
      ]);
      // The place it was left (the chat of the last time, from its copy): its first frame stands before the skeleton of
      // the launch goes — the first thing seen is that chat, not the main page that gives way to it.
      await placeFirstFrame();
    } finally {
      hideBoot();
      if (startAct) startAct.visible();
      // the first screen stood: the second wave of the start goes (LexBusy.afterStart)
      if (!spareWaits && global.LexBusy && global.LexBusy.started) global.LexBusy.started();
      composerReady = true;
      // Курсор ДО снятия заставки, а не после: на телефоне фокус поднимает
      // клавиатуру, и человек, увидевший экран раньше неё, увидел бы, как чат
      // подпрыгивает. Под заставкой это происходит невидимо, и открывается
      // сразу конечное состояние — поле, палочка, клавиатура.
      //
      // Один вызов здесь остаётся как был — на быстрых сценариях (стол, возврат
      // на уже загруженную страницу) он срабатывает первым и всё заканчивается
      // на нём. `caretThenReveal` рядом — для тех случаев, когда не сработал.
      WcComposer.focus({ raiseKeyboard: !homeOn() });
      caretThenReveal();
      shellFramedSoon();
      askShellForPush();
      // Opened at the address of a thing of Lex (?go=…): that thing, as a press on its link opens it.
      openGoOfAddress();
    }
  }

  // The kept place opened, until its first frame (the frame of its chat, or the end of the opening), at most 1.5 s: a
  // place that opens no chat (a section, New orders) or a server that is slow does not keep the launch waiting.
  // placeOpening — the kept place still opening past those 1.5 s: the first frame of the launch is not its own yet (a slow
  // chat — the board would be seen, then the chat; firstFrameStands waits for it, the shell's cover with it).
  let placeOpening = false;
  function placeFirstFrame() {
    return new Promise((done) => {
      const end = () => { clearTimeout(t); onFramed = null; done(); };
      const t = setTimeout(end, 1500);
      placeOpening = true;
      const opened = () => { placeOpening = false; end(); };
      onFramed = opened;
      Promise.resolve().then(() => restoreScreenPlace()).then(opened, opened);
    });
  }

  // The first frame of a reading: done when it called onFirst (its copy is on the screen) or when
  // it ended, whichever is sooner.
  function firstFrameOf(start) {
    return new Promise((done) => {
      Promise.resolve().then(() => start(done)).then(done, done);
    });
  }

  // ── A new page is out (2026-11-19; the browser too since 29.11.2026) ───────
  // The stamp of the page this window loaded is `WC_BUILD.stamp` (dev-tools/build-webchat.mjs; a
  // stand serves files as they are and has none). The signal «page» names the stamp of the page
  // laid out now; the worker of the page (sw.js) finding a new version of itself says the same. Another stamp: the
  // window takes the new page — the Mac app reloads its window, a browser reloads the tab — once the device holds that
  // version whole (else the reload opened the old page from the worker's copy again: the parent's pass of 29.11.2026
  // needed two worker updates and a cleared cache to see v1.486.0), and only while nothing is typed in a field on the
  // screen, no answer is coming, no call goes on and nothing is held by the hand — then at their end.
  let pageNewStamp = null;
  const builtStamp = () => (global.WC_BUILD && global.WC_BUILD.stamp ? String(global.WC_BUILD.stamp) : '');
  const shellTakesPage = () => !!(global.__lexShell && global.__lexShell.page);
  const callGoes = () => !!(global.WcVoice && (global.WcVoice.active || global.WcVoice.connecting)) || voiceWaiting();
  // Something the person is putting together and has not sent: words, a file, a recording or a voice draft in the one
  // field of the chats (WcComposer, WcAttach), or a field he is typing in right now (the focus is in it and it holds
  // words: a rename, a search, a page of Docs). A field that merely shows text with no focus does not hold the reload.
  const typedOnScreen = () => {
    try {
      // A chat live in a tile of the board holds the page as the one field does (wc-board-live.js: its words, its files,
      // its recording, its stream).
      if (boardLive && boardLive.busy()) return true;
      const C = global.WcComposer, A = global.WcAttach;
      if (C && (String(C.text() || '').trim() || C.isDictating() || C.voiceDraft())) return true;
      if (A && A.count()) return true;
      const el = document.activeElement;
      if (!el || el === document.body) return false;
      const editable = el.isContentEditable || /^(TEXTAREA|INPUT)$/.test(el.tagName);
      return editable && String(el.isContentEditable ? el.textContent : el.value || '').trim() !== '';
    } catch (_) { return false; }
  };
  let handHeld = false;
  const retryPage = (ms) => { if (pageNewStamp) setTimeout(applyNewPage, ms); };
  document.addEventListener('pointerdown', () => { handHeld = true; }, true);
  document.addEventListener('pointerup', () => { handHeld = false; retryPage(1500); }, true);
  document.addEventListener('pointercancel', () => { handHeld = false; }, true);
  // A field emptied (sent, cleared) or left: the page that waited for it is taken now.
  document.addEventListener('input', () => retryPage(500), true);
  document.addEventListener('focusout', () => retryPage(500), true);
  async function liveStamp() {
    try {
      const r = await fetch(String(location.href).split('#')[0], { cache: 'no-store' });
      const m = /WC_BUILD\s*=\s*\{[^}]*"stamp"\s*:\s*"([^"]+)"/.exec(await r.text());
      return m ? m[1] : null;
    } catch (_) { return null; }
  }
  // The device holds the version `stamp` whole: its worker installed it and took the page over (sw.js names its copy
  // `lex-app-<stamp>`). No worker here (a browser without them, a stand) — the network serves the new page at once.
  // At most a minute and a half of waiting: then the reload goes as it did before.
  async function pageOnDevice(stamp) {
    const sw = navigator.serviceWorker;
    if (!sw || !sw.controller || !global.caches) return;
    const reg = await sw.getRegistration().catch(() => null);
    if (!reg) return;
    const done = async () => !reg.installing && !reg.waiting && await caches.has(`lex-app-${stamp}`).catch(() => false);
    if (await done()) return;
    await new Promise((resolve) => {
      const t = setTimeout(finish, 90000);
      function finish() { clearTimeout(t); sw.removeEventListener('controllerchange', look); reg.removeEventListener('updatefound', watch); resolve(); }
      async function look() { if (await done()) finish(); }
      function watch() { const w = reg.installing; if (w) w.addEventListener('statechange', look); }
      sw.addEventListener('controllerchange', look);
      reg.addEventListener('updatefound', watch);
      watch();
      if (reg.waiting) reg.waiting.addEventListener('statechange', look);
      reg.update().catch(() => {}).then(look);
    });
  }
  // One reload for one stamp in this tab: a page that came back old after it (the device could not take the new one)
  // does not reload again and again; it takes the next stamp.
  const RELOAD_KEY = 'lexPageReloadFor';
  let pageTaking = false;
  let pageAhead = '';   // the version whose files were asked for while the window was busy: once for a version
  // A turn goes or waits in the queue in any chat of the account (06.12.2026: at 01:25 a reload 21 s into a wait cut the
  // turn out of the queue): the page waits for its end. The open chat's own stream is WcThread.isStreaming; a turn in
  // another chat, in another window or on another device is LexSection's map of the chats where Lex works or waits.
  const turnGoes = () => {
    try { return !!(global.LexSection && typeof global.LexSection.anyLive === 'function' && global.LexSection.anyLive()); } catch (_) { return false; }
  };
  if (global.LexSection && typeof global.LexSection.onLiveQuiet === 'function') global.LexSection.onLiveQuiet(() => retryPage(1500));
  // What a reload would take away for good: a call, words being dictated, a recording, files and messages not sent yet — to Lex
  // and to a person (holdsSends) —, a turn waiting for its place in the queue. An answer goes on on the server and is read
  // again; the words typed are drafts. A window that holds one of these takes no new page, by itself or by «Update».
  const wouldLose = () => {
    try {
      const C = global.WcComposer, A = global.WcAttach;
      if (callGoes() || handHeld || queuedSends.size || behindSends.size || strandedTurns.length || holdsSends()) return true;
      // A question to Lex is safe once the server has it (led). One with a picture (node) — at the end of its answer: until then this
      // window alone knows the picture's place in the chat.
      if ([...outbox.values()].some((i) => !i.led || i.node)) return true;
      if (C && (C.isDictating() || C.voiceDraft())) return true;
      if (A && (A.busy() || A.count())) return true;
      if (global.LexSection && global.LexSection.anyQueued && global.LexSection.anyQueued()) return true;
      return !!(boardLive && boardLive.loses && boardLive.loses());
    } catch (_) { return true; }
  };
  // The window is busy and the new page waits: the common line offers it (wc-page-offer.js, Gennady's «да» of 30.12.2026).
  const pageOffer = global.WcPageOffer.create({
    pending: () => !embed && !pageTaking && !!pageNewStamp && !!builtStamp() && pageNewStamp !== builtStamp(),
    seen: () => document.visibilityState === 'visible',
    loses: wouldLose,
    say: (ms) => toast('A new version of Lex is ready', { ms, action: { label: 'Update', onClick: () => applyNewPage({ pressed: true }) } }),
  });
  if (!embed) {
    document.addEventListener('visibilitychange', () => pageOffer.back());
    global.addEventListener('focus', () => pageOffer.back());
  }
  // o.pressed — «Update» was pressed: only what a reload would lose holds it, the drafts go to the device and the server first.
  function applyNewPage(o) {
    const pressed = !!(o && o.pressed);
    // Until 30.12.2026 the window took the page by itself whatever stood in it not sent: at the first press after a send to a
    // person its text, still on its way, or «Not sent» with its Retry was gone with the window.
    const busy = () => wouldLose() || (!pressed && (WcThread.isStreaming() || turnGoes() || typedOnScreen()));
    // A frame of a tile never takes a new page by itself: the page that holds it does, the frames with it.
    if (embed) { pageNewStamp = null; return; }
    if (!pageNewStamp || !builtStamp() || pageNewStamp === builtStamp()) { pageNewStamp = null; return; }
    let tried = '';
    try { tried = sessionStorage.getItem(RELOAD_KEY) || ''; } catch (_) { /* no storage */ }
    if (tried === pageNewStamp) { pageNewStamp = null; return; }
    if (pageTaking) return;
    if (busy()) {
      if (pressed) toast('Lex will update when this ends');
      // Its files come to the device meanwhile: the end of the work, or «Update», takes the page at once, not after a load.
      if (pageAhead !== pageNewStamp) { pageAhead = pageNewStamp; pageOnDevice(pageNewStamp).catch(() => {}); }
      pageOffer.waits();
      return;
    }
    const take = async () => {
      if (pageTaking || !pageNewStamp || pageNewStamp === builtStamp() || busy()) return;
      pageTaking = true;
      const stamp = pageNewStamp;
      await pageOnDevice(stamp);
      pageTaking = false;
      // The wait gave the hand time to start something: then the page is taken at its end.
      if (pageNewStamp !== stamp || busy()) return;
      if (pressed && global.LexDrafts) await Promise.race([global.LexDrafts.flush().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
      pageNewStamp = null;
      try { sessionStorage.setItem(RELOAD_KEY, stamp); } catch (_) { /* no storage */ }
      keepScreenPlace();
      if (shellTakesPage()) tellShell({ word: 'page', stamp });
      else location.reload();
    };
    if (pressed) take(); else WcThread.whenIdle('page', take);
  }

  // ── The Mac app opens where it was left (2026-11-20) ──────────────────────
  // Gennady, 20.11.2026: the reload for a new page is welcome and happens at once, but it threw him
  // out of his chat to the main page: «если я закрыл на одной странице, пусть на той же открывается».
  // The Mac app keeps the place of the screen on the device — a chat with the model, a chat of a
  // person, an order chat, a feed of Extended Mind, New orders, the bot's chat — and the page that
  // loads next opens it: after a reload for a new page, after his «Reload page», after the app was
  // quit and started (a release that replaces the app does that). Left on the main page or in
  // another section — the main page. The place is the account's: another account starts at the main
  // page. A press on a notification that started the app comes after and wins. Since 27.11.2026 (the system of
  // loading) the browser page keeps its place too, and the first frame of every launch is that chat from its copy,
  // as on the iPhone (placeFirstFrame).
  const PLACE_KEY = 'lexPlaceKept';
  const keepsPlace = () => !soloWin;
  const placeAccount = () => { try { const x = WcAuth.session(); return (x && x.user && x.user.id) || ''; } catch (_) { return ''; } };
  function placeNow() {
    const live = sectionOn === 'profi' && SECTIONS.profi.live;
    if (live && live.screen === 'feed') return { kind: 'profi_order' };
    if (sectionOn) return null;
    // The board of a space on the screen (a chat live in a tile, or none): the board again, not that chat over the whole
    // window — a chat takes the whole window only by its button (Gennady's rule; the parent's pass of 29.11.2026: a reload
    // opened «Витрина: вложения» over the window with Today lit in the rail).
    if (panelOn() && mode === 'today') return null;
    return openPlace();
  }
  // The place of the chat open in the window's own place (a reload brings it back; a tile takes it, wc-board-chat.js took).
  function openPlace() {
    if (sectionOn) return null;
    const key = state.conversationId;
    if (!key) return null;
    if (isServiceKey(key)) return { kind: 'profi_alert', chatKey: BOT_KEY };
    // The key of an order chat ends in the number of its session, not of the order: the order is the open chat's own.
    if (key.startsWith('__lex_profi__')) {
      const order = profiChat && !profiChat.folder && profiChat.data && profiChat.data.chatKey === key ? profiChat.order : '';
      return order ? { kind: 'profi_message', chatKey: key, order: String(order) } : null;
    }
    // A task chat of an agent comes back over the folder of its agent.
    if (WcHistory.isFolderKey(key) && agentKeyOf(profiChat) && profiChat.data.chatKey === key) {
      return { kind: 'folder_message', chatKey: key, agent: agentKeyOf(profiChat) };
    }
    if (WcHistory.isFolderKey(key)) {
      const sec = folderOfChat && folderOfChat.key === key ? String(folderOfChat.sectionId || '') : '';
      return { kind: 'folder_message', chatKey: key, folder: sec.replace(/^folder:/, '') };
    }
    return { chatKey: key };
  }
  let placeSaid;
  let placeReady = false;   // not before the kept place was read: the main page of the start would wipe it
  function keepScreenPlace() {
    if (!keepsPlace() || !placeReady) return;
    try {
      const place = placeNow();
      const said = place ? JSON.stringify({ place, account: placeAccount() }) : '';
      if (said === placeSaid) return;
      placeSaid = said;
      if (said) global.localStorage.setItem(PLACE_KEY, said);
      else global.localStorage.removeItem(PLACE_KEY);
    } catch (_) { /* no storage: the main page */ }
  }
  function restoreScreenPlace() {
    // A window of one block: that block, and nothing kept.
    if (soloWin) return openSolo(soloWin).catch((e) => console.warn(`[wc] the ${soloWin.view} of the window:`, e && e.message))
      .then(() => { if (embed) { embedTell(); embed.said(global, 'ready', { key: state.conversationId || null }); } });
    let kept = null;
    try { kept = JSON.parse(global.localStorage.getItem(PLACE_KEY) || 'null'); } catch (_) { kept = null; }
    if (!keepsPlace() || !kept || !kept.place || kept.account !== placeAccount()) { placeReady = true; keepScreenPlace(); return; }
    // A place kept before 24.11.2026 names an order chat by the number of its session as the order: nothing to open by it.
    const old = kept.place;
    if (old.kind === 'profi_message' && String(old.chatKey || '') === `__lex_profi__${old.order}`) { placeReady = true; keepScreenPlace(); return; }
    placeSaid = JSON.stringify(kept);
    // Until the kept chat is on the screen the main page of the start is not the place. It comes back by the path of a
    // notification: on a wide window as a tile of the board (lit when it stands there), on a narrow one as it was left.
    return openFromNotification(kept.place)
      .catch((e) => console.warn('[wc] place:', e && e.message))
      // On the board it is a tile from now on: the next start puts no second one.
      .then(() => { placeReady = true; if (boardMay()) keepScreenPlace(); });
  }
  global.addEventListener('pagehide', keepScreenPlace);
  // The block of a window of its own (lex-chat-window.js, docs/spec/20-chat.md, «Отдельное окно блока»): a chat by the path of a
  // notification; a page of Docs in the section alone, its tree hidden (wc-docs.js solo); the Calendar; a folder of chats
  // as a press on its entry opens it; the list of the chats — Flow, the chat beside it.
  const LIST_FOLDERS = new Set(['all', 'waiting', 'lex', 'archive', 'telegram', 'whatsapp', 'max', 'profi']);
  async function openSolo(w) {
    if (w.view === 'chat' && w.chatKey === EMBED_SPARE) return;
    if (w.view === 'chat' && w.chatKey === EMBED_NEW) return newConversation();
    if (w.view === 'chat' && isAgentNew(w.chatKey)) return newAgentTile(w.chatKey.slice(EMBED_AGENT_NEW.length));
    // A frame of a tile starts with the chat the board pressed (wc-board-live.js pressOf), not with a notification.
    if (w.view === 'chat') return openFromNotification(embed && embed.pressOf ? Object.assign({}, w, embed.pressOf(global)) : w);
    if (w.view === 'doc') return showSection('docs', { enter: (live) => live.solo(w.chatKey) });
    if (w.view === 'calendar') return showSection('calendar');
    await Promise.race([sectionsKnownPromise, new Promise((resolve) => setTimeout(resolve, 6000))]);
    if (w.view === 'chats') { goMode('flow'); return; }
    if (w.view === 'space') {
      // The spaces of the account are read with the board (wc-spaces.js): a space of his own may come a moment later.
      for (let i = 0; i < 30 && spacesReg && !spaceLives(w.chatKey); i++) await new Promise((resolve) => setTimeout(resolve, 200));
      if (spaceLives(w.chatKey)) { goSpace(w.chatKey); paintSpaceTitle(); return; }
      toast('This space is gone.', { error: true });
      return;
    }
    const id = `folder:${w.chatKey}`;
    // A folder has no screen of its own (its chats stand on the main page): its chats in the column beside, a chat
    // pressed opens on the right of it, as the folder tile of the board shows them.
    // The key is a folder of people (its section 'folder:<key>') or a folder of the list (all, waiting, telegram, …).
    // …or a folder he made (own:<n>): once the folders of the account are known.
    const own = /^own:\d+$/.test(String(w.chatKey || ''));
    if (own && lists && folders) {
      lists.setActive(true);
      for (let i = 0; i < 30 && !folders.known; i++) await new Promise((resolve) => setTimeout(resolve, 200));
      if (!folders.has(w.chatKey)) lists.setActive(false);
    }
    const listFolder = SECTIONS[id] ? id : (LIST_FOLDERS.has(w.chatKey) || (own && folders && folders.has(w.chatKey)) ? w.chatKey : null);
    if (w.view === 'folder' && listFolder) {
      openChatsPanel({ kind: 'folder', id: `folder-window-${w.chatKey}`, ref: { folder: listFolder } });
      return;
    }
    toast('This block is gone.', { error: true });
  }

  // The page's own code on the device (sw.js): from the second opening on, the page and its files
  // open with no question to the network. The browser looks for a new version at every opening
  // (updateViaCache 'none': it asks the server for sw.js itself, past every cache) and the page
  // asks again whenever it shows — a window of the Mac app lives for days. A new version found so is taken by the
  // window as on the signal «page» (applyNewPage). No worker in this browser — the page loads as before.
  function keepPageOnDevice() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
      // The worker found a new version of the page while this one works (a signal missed, a page opened old from the
      // device's copy): the page of the site is asked for its stamp once, and the window takes it as on the signal.
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        if (!w || !navigator.serviceWorker.controller) return;
        w.addEventListener('statechange', async () => {
          if (w.state !== 'activated') return;
          const stamp = await liveStamp();
          if (stamp && stamp !== builtStamp()) { pageNewStamp = stamp; applyNewPage(); }
        });
      });
    }).catch((err) => console.warn('[wc] the page on the device:', err && err.message));
  }

  // Stop of a development task: the one controller (stops, lex-stop.js); a refusal is said under the button
  // (LexMessage.taskStop), in the same words as the field's.
  const stopDevTask = (task) => stops.stop('task', task);

  async function boot() {
    if (embed && !embedOn) WcBus.call('WC_LOOKED', { on: false }).catch(() => {});
    keepPageOnDevice();
    await WcSettings.applyStored();

    WcThread.setUnsentHook(onUnsent);
    WcThread.init({
      // The heights of the bars over the lane, taken at once (watchBarHeights).
      bars: () => { if (measureBars) measureBars(); },
      // An answer of the model is read by his first action in the chat (WcThread, «An answer of the model not read yet»).
      answerChat,
      // the window is seen and in front (the focus of the top page: a frame of a tile has none of its own on a move of the
      // mouse), a frame of a tile only while its tile is on the screen
      answerSeen: () => {
        let front = true;
        try { front = global.top.document.hasFocus(); } catch (_) { front = document.hasFocus(); }
        return onScreenNow() && front;
      },
      onAnswerRead: (key) => answerRead(key),
      // Retry of the box of a failed answer (wc-thread.js, LexTurnWork.errorBox): the same question asked again, with the
      // model and level of «+» at the press (06.12.2026, wc-backend.js WC_REGENERATE), not those of the old answer.
      onRetry: (turn) => regenerate(turn, null),
      onEdit: editTurn,
      // ‹ 1 / 2 › under one's own message: another version of it (select_turn).
      onSwitchVersion: (uid) => { switchVersion(uid); },
      // The thinking and the steps of the answers on the screen (lex_turn_steps_of): null when the chat changed meanwhile.
      onReadSteps: async (uids, o) => {
        const key = state.conversationId;
        if (!key || !uids || !uids.length) return null;
        const got = await WcHistory.turnStepsOf(key, uids, o);
        // Into the chat's copy of steps (not the helpers' read: the copy holds what the first frame draws).
        if (!(o && o.helpers)) WcHistory.keepSteps(key, uids, got);
        return state.conversationId === key ? got : null;
      },
      // An answer streamed here ended: its steps into the chat's copy (wc-history.js keepSteps).
      onKeepSteps: (uid, rows) => { const key = state.conversationId; if (key && uid) WcHistory.keepSteps(key, [uid], { [uid]: rows }); },
      // An edit in place that brought not a word: the old message is back on the screen; why — in a line.
      onEditBack: (why) => { if (why) toast(why, { error: true }); },
      // «Send to … now» in the menu of a word to Lex: the answer still being written to it stops.
      onStopCurrent: () => { stopFromField(state.requestId); },
      // Delete of a message that waits behind the answer (chat_queue.sql lex_queue_drop).
      onDropQueued: (op) => { dropQueued(op); },
      onFirstWords: (id) => { const a = wordActs.get(id); if (a) { wordActs.delete(id); a.act.fresh(true, a.opId); } },
      onSendNowQueued: (op) => { sendNowQueued(op); },
      // The thread got its first word or was cleared: the main page gives way or comes back.
      onEmpty: paintHome,
      // The name of the owner of the account: the greeting of the empty chat with the model, the mentions of him in a
      // group («@» over «down»). The account's own name of its sign-in; none — the greeting has no name.
      ownerName: () => ownerFirstName(),
      ownerNames,
      // Stop under a running development task of Lex («mac:N»): the database stops it and rewrites its row.
      onDevStop: stopDevTask,
      // A row of the chat «Сделал Lex»: «↩ Ответить» under it (doneReplyLine).
      doneReply: (t) => doneReplyLine(t),
    });
    WcModelRow.init({ pick: (modelId) => setTextModel(modelId), modelOf: (chat) => WcBackend.textModelStored(chat) });
    refreshTextModelLabel();
    // The last choice moves the empty new chats, a chat's own model — that chat, in every window that shows it.
    WcStore.subscribe((changes) => {
      const cell = WcBackend.ownModelCell(modelChat());
      if (changes && Object.keys(changes).some((k) => k.indexOf('activeModelId_') === 0 || k === cell)) refreshTextModelLabel();
    });
    // Клик по словам в ленте. Поднимается ДО первой отрисовки беседы: иначе
    // первые пузыри пришли бы без исходника на узле и включить режим на них
    // было бы нечем. Значение переключателя — из настроек этой поверхности
    // (WcStore, своё в браузере, на Маке и на телефоне); подписка нужна для
    // второй вкладки того же браузера, где переключатель могли тронуть.
    WcWordPick.init({ onChipsChanged: () => WcComposer.refresh() });
    // По умолчанию ВКЛЮЧЕНО — как в расширении и на айфоне (решение владельца
    // 2026-09-06, «tap words is on out of the box»; spec 50-settings). Выключено
    // только то, что человек выключил сам.
    WcWordPick.setEnabled(await WcStore.one(WcWordPick.STORAGE_KEY, true) !== false);
    WcStore.subscribe((changes) => {
      if (!changes || !changes[WcWordPick.STORAGE_KEY]) return;
      WcWordPick.setEnabled(changes[WcWordPick.STORAGE_KEY].newValue !== false);
    });
    WcAttach.init();
    // A picture or a file put on the field or taken off it: the draft of the chat keeps it.
    WcAttach.onChange = () => saveField();
    WcAttach.fieldKey = () => fieldKey;
    // What was chosen in a chat and was ready only after it was left: into its draft, beside what it holds, the pictures
    // in the order they were chosen.
    WcAttach.onAway = (key, more) => {
      const D = global.LexDrafts;
      if (!D || !key) return;
      const d = D.get(key) || { text: '', reply: null, attach: null };
      const was = d.attach || {};
      const images = (was.images || []).concat(more.images || []).sort((a, b) => (a.seq || 0) - (b.seq || 0));
      D.put(key, { text: d.text, reply: d.reply, attach: { images, files: (was.files || []).concat(more.files || []) } });
    };
    WcAttach.readsImages = () => textModelSees;
    WcAttach.chatKey = () => state.conversationId || null;
    WcSidebar.init({
      onOpen: openConversation,
      onNew: () => newConversation({ typing: true }),
      onRename: renameConversation,
      onDelete: deleteConversation,
      onAct: actConversation,
      onToggle: onSidebarToggle,
      onLoadMore: loadMoreConversations,
      onRetry: refreshConversations,
      // The lines of a wide window pin the rail (their own listener, setRailPinned): the drawer stays closed there.
      lines: () => panelOn(),
    });
    // Reply over the words selected in a message (В7.91).
    if (global.LexMessage && typeof global.LexMessage.selectionReply === 'function') global.LexMessage.selectionReply(WcUI.toolbar);
    await WcComposer.init({
      onSend: (text, o) => send(text, { ...(o || {}) }),
      // Every change of the field is the draft of its chat (lex-drafts.js).
      onFieldChange: (_text, o) => saveField(o && o.began),
      // When he began what stands in the field (0 — not known): a text to a person goes with it (sendToFolder).
      fieldBegan: () => (global.LexDrafts && LexDrafts.began ? LexDrafts.began(fieldKey) : 0),
      // A recording belongs to the chat whose field it began in: another chat taking the field leaves its words in their
      // own chat's draft (wc-composer.js makeGrower).
      fieldKey: () => fieldKey,
      draftOf: (key) => (global.LexDrafts && key ? LexDrafts.get(key) : null),
      recordingChat: () => fieldChatNow(),
      sendAway: (t) => sendAway(t),
      wordsElsewhere: (key, text, began) => {
        const D = global.LexDrafts;
        if (!D || !key) return;
        const was = D.get(key);
        D.put(key, { text, reply: (was && was.reply) || null, attach: (was && was.attach) || null, began });
      },
      // Stop of an answer, or of a development task of this chat: whose — by its number (LexStop.parse, stopFromField).
      onStop: stopFromField,
      onVoice: (o) => toggleVoice(o),
      // «+» offers a picture and a file only where the profile of the chat takes them (LexComposer.plusItems); a paste,
      // a drop and a choice in a chat that takes none are refused with one line (LexComposer.refuseFiles).
      onAttach: () => WcAttach.pick(),
      onAttachFile: () => WcAttach.pickFile(),
      // Первый пункт меню «+»: к чему привязана беседа. Читается синхронно —
      // значение уже лежит наготове (syncAttachment выше).
      attachedPage: () => attachedPage,
      // The model in «+» (Gennady, 05.12.2026): «Models» opens the menu of models by a press; under it the row of the
      // model of the chat — its levels open under the mouse. Everyone sees them, in every chat.
      // On a computer that row stands under the field instead (31.12.2026, wc-model-row.js): «Models» alone.
      textModel: () => Object.assign({ label: textModelLabelNow(), open: pickDefaultModel, row: WcModelRow.stands() }, textModelLevels() || {}),
      // Holding the arrow: in an order chat the text goes to the client at once, without the
      // model, or at a time (lex-profi.js sendMenu); other chats have no such ways.
      sendMenu: (text, opts) => (profiChat && !(reply && (reply.editUid || reply.ask)) ? profiChat.sendMenu(text, opts) : null),
      // «Send to new chat» in that menu, in every chat (Gennady 15.12.2026; LexComposer.newChatWay): not under a line over
      // the field (Reply, Edit, Ask Lex, «Reply to Lex» — they are this chat's), not in the field of a new chat already or
      // over a dimmed screen (a tap does the same there). The way — sendToNewChat.
      newChatFrom: () => ({ line: !!reply, fresh: !!quick || fieldKey === newChatKey() }),
      // A frame of a tile hands the words to the page (Gennady 15.12.2026, through the main chat: «шапка с именем человека
      // над беседой Lex путает»): the new chat opens where a chat of Lex opens from the list, the tile keeps its own chat.
      toNewChat: (text, take) => (embed && typeof embed.newChat === 'function' && embed.newChat(global, text, take)
        ? Promise.resolve() : sendToNewChat(text, take)),
      // Under the line of Ask Lex the arrow sends an empty field too: the default question goes (send above).
      emptySend: () => !!(reply && reply.ask),
      // The voice message to a person (29.11.2026): whether the dictation of this chat is kept as one, and the item of the
      // held arrow that sends it (wc-composer.js). Only where the answer goes to a messenger that takes one (WcHistory.canSendVoice, with the
      // messenger of the reply line); not while a sent text is edited or a word answers the agent «Кто это».
      voice: () => voiceOfChat(),
      sendVoice: (rec) => sendVoiceToFolder(profiChat, rec, (reply && reply.quoteUid) || null, pieceOf(reply)),
    });
    watchFieldProfile();
    WcQuick.init({
      onCapsule: (mode) => { openQuick(mode, mode === 'voice' ? null : screenNow()).catch((e) => console.warn('[wc] quick:', e && e.message)); },
      onClose: () => { closeQuick().catch((e) => console.warn('[wc] quick close:', e && e.message)); },
    });
    paintCapsule();
    // The mark of Lex in the empty place beside the folder of an agent (paintSplit): the one copy of the letter.
    const blankMark = document.getElementById('wc-agents-blank');
    if (blankMark && global.LexBrandMark) blankMark.innerHTML = LexBrandMark.svgMarkup(48);
    // The field of the chat the page starts on: a new chat, or the one already opened. Words typed
    // before the drafts were read stay in the field, as that chat's.
    if (fieldKey === null && !sectionOn) {
      const typed = WcComposer.text();
      takeField(state.conversationId || newChatKey());
      if (typed.trim() && !WcComposer.text().trim()) WcComposer.setText(typed);
    }
    paintAddressee();
    // Один вход в аккаунт на весь интерфейс — строка внизу шторки. Пополнение
    // и выход живут внутри листа настроек, а не рядом с ним: это и были дубли.
    //
    // Пополнение зовётся из ДВУХ мест — кнопки в подвале шторки и кнопки в
    // плашке «кончились деньги», которую строит общий с расширением модуль.
    // Поэтому оно тут одной функцией: у плашки обязан быть тот же `onPaid`,
    // иначе после оплаты баланс на экране останется старым.
    const topUp = () => WcTopup.open({ onPaid: refreshAccount });
    LexBillingGate.setTopupAction(topUp);
    topUpAction = topUp;

    WcHeader.init({
      onSettings: openSettings,
      // The call-only gear opens the SAME Live/Push-to-talk switcher the
      // composer's round button already opens on long-press — not a second
      // menu (2026-08-19 brief, "новых настроек внутрь не заводить").
      onVoiceSettings: (anchor) => WcComposer.openVoiceModeMenu(anchor),
    });
    if (global.WcFind) WcFind.init();

    watchWidth();
    watchKeyboard();
    watchBarHeights();

    // The recorder of speed (lex-busy.js LexBusy.speed, 12.12.2026): its rows go through the base's door of this page; the
    // screen of a row is the kind of the chat open, or the section, or the board's mode. A frame of a tile hands its rows
    // to the window and sends nothing itself.
    if (global.LexBusy && global.LexBusy.speed) {
      global.LexBusy.speed.configure({
        send: (rows, o) => WcHistory.speedReport(rows, o),
        screen: () => {
          if (state.conversationId || profiChat) { const p = openProfile(); return 'chat:' + (p && p.kind ? p.kind : 'main'); }
          if (sectionOn) return 'section:' + String(sectionOn).slice(0, 30);
          return (embed ? 'tile:' : 'home:') + mode;
        },
      });
    }
    // The quiet watcher of jumps (lex-motion-watch.js; docs/spec/80-devtools.md, «Тихий наблюдатель скачков»): its windows open
    // around the beginning and the end of an answer; it sends its batches through the base's door of this page.
    if (global.LexMotionWatch) {
      const begun = new Set();
      WcBus.subscribe((msg) => {
        if (msg.type === 'STREAM_CHUNK' && !begun.has(msg.requestId)) { begun.add(msg.requestId); global.LexMotionWatch.act('answer-start'); }
        else if (msg.type === 'STREAM_DONE' || msg.type === 'STREAM_ERROR') { begun.delete(msg.requestId); global.LexMotionWatch.act('answer-end'); }
      });
      global.LexMotionWatch.configure({
        send: (rows, o) => WcHistory.motionReport(rows, o),
        chat: () => { const p = openProfile(); return p && p.kind ? p.kind : 'main'; },
        key: () => state.conversationId || '',
      });
    }
    WcBus.subscribe((msg) => {
      if (msg.type === 'STREAM_SERVER_TURN' || msg.type === 'STREAM_QUEUED' || msg.type === 'STREAM_ERROR' || msg.type === 'STREAM_TOOK' || msg.type === 'STREAM_DONE') {
        onQueuedStream(msg);
      }
      if (msg.type === 'STREAM_BUSY') onBusy(msg);
      // The record of speed of a send: the server took the turn (the head of its answer), or the turn failed.
      // Over with no word on the screen (an error, a Stop before it, a message put behind an answer): nothing to time.
      if (wordActs.has(msg.requestId) && (msg.type === 'STREAM_ERROR' || msg.type === 'STREAM_QUEUED' || msg.type === 'STREAM_DONE')) {
        const a = wordActs.get(msg.requestId);
        // the end still draws the words it held: a moment for them
        setTimeout(() => { if (wordActs.delete(msg.requestId)) a.act.drop(); }, 1000);
      }
      if (sendActs.has(msg.requestId)) {
        const a = sendActs.get(msg.requestId);
        if (msg.type === 'STREAM_SERVER_TURN' || msg.type === 'STREAM_CHUNK' || msg.type === 'STREAM_DONE') { sendActs.delete(msg.requestId); a.fresh(true, 'server took it'); }
        else if (msg.type === 'STREAM_ERROR' || msg.type === 'STREAM_QUEUED') { sendActs.delete(msg.requestId); if (msg.type === 'STREAM_ERROR') a.fail('error'); else a.fresh(true, 'queued'); }
      }
      if (msg.type === 'WC_TURN_UIDS') {
        turnUids.set(msg.requestId, { userUid: msg.userUid, assistantUid: msg.assistantUid });
      } else if (msg.type === 'STREAM_SERVER_TURN') {
        // The number the server leads the turn by: a Retry's too (its number is minted there), for the
        // return to its chat while its stream still reads (leftRequestOf).
        if (msg.opId && !opOfRequest.has(msg.requestId)) opOfRequest.set(msg.requestId, String(msg.opId));
        // The server has the question and writes its answer whatever becomes of this window (wouldLose).
        const asked = msg.serverTurn ? outbox.get(msg.requestId) : null;
        if (asked) asked.led = true;
      } else if (msg.type === 'WC_TURN_LATE') {
        // A turn broken off without a word from the server turned out written there (wc-backend.js
        // followLate): the open chat is read anew — the server's answer takes the place of the cut one.
        const key = msg.chatKey;
        if (key && key === state.conversationId && !WcThread.isStreaming()) {
          WcBus.call('WC_LOAD_CONVERSATION', { id: key })
            .then((again) => {
              if (again && again.ok && state.conversationId === key && !WcThread.isStreaming()) {
                WcThread.whenFree('late-turn', () => paintConversation(again, { keepPlace: true }));
              }
            })
            .catch(() => {});
          refreshAccount();
        }
      } else if (msg.type === 'WC_CONVERSATION_OPENED') {
        // Беседа заведена до первого сообщения (диктовка): она и открыта. «New chat» of an agent is not that conversation.
        if (!state.conversationId && !profiChat && msg.id) {
          state.conversationId = msg.id;
          refreshTextModelLabel();
          if (boardChat) boardChat.adopt(msg.id);
          WcSidebar.setActive(msg.id);
          adoptFieldKey(msg.id);
          embedTell();
        }
      }
      if (msg.type === 'STREAM_DONE' || msg.type === 'STREAM_ERROR') {
        // An answer of this frame's own ended while its tile is not on the screen (the corner of Lex folded into its
        // button over a tile on the whole board): the host lights the dot on the button.
        if (embed && !embedOn && msg.type === 'STREAM_DONE' && msg.requestId && msg.requestId === state.requestId) {
          try { embed.said(global, 'answered', { key: state.conversationId || null }); } catch (_) { /* the host is going */ }
        }
        if (msg.requestId === state.requestId) {
          state.requestId = null;
          WcComposer.setStreaming(false);
          afterQueuedEnd(state.conversationId);
        }
        opOfRequest.delete(msg.requestId);
        // A page that came out while the answer went is taken a moment after its end.
        if (pageNewStamp) setTimeout(applyNewPage, 2000);
        // The message got its answer, or a part of one the server keeps: it leaves the store.
        // A refusal took it out of the outbox already (onUnsent, called by WcThread.error).
        // After the thread's own handling of the same event, whatever the order of the listeners.
        const rid = msg.requestId;
        setTimeout(() => {
          const kept = outbox.get(rid);
          if (kept) { outbox.delete(rid); unsentDrop(kept.id); dropKeptBlobs(kept); unsentFiles.delete(kept.id); }
        }, 0);
        // An answer of a chat the person left: the thread forgets it; that chat open again
        // now shows it as the server wrote it.
        if (leftChats.has(msg.requestId)) {
          const key = leftChats.get(msg.requestId);
          leftChats.delete(msg.requestId);
          WcThread.settled(msg.requestId);
          if (msg.type === 'STREAM_DONE' && key && key === state.conversationId && !profiChat && !WcThread.isStreaming()) {
            WcBus.call('WC_LOAD_CONVERSATION', { id: key })
              .then((again) => { if (again && again.ok && state.conversationId === key && !WcThread.isStreaming()) paintConversation(again, { keepPlace: true }); })
              .catch(() => {});
          }
        }
        if (msg.type === 'STREAM_DONE') refreshAccount();
        // An edit in place ended: the chat as the server keeps it now — the new version with ‹ 2 / 2 ›, or the old one.
        if (editRequests.has(msg.requestId)) {
          const key = editRequests.get(msg.requestId);
          editRequests.delete(msg.requestId);
          setTimeout(() => reloadOpenChat(key, { force: true }), 300);
        }
        // An answer followed on the server after a break (wc-backend.js followAfterBreak): what the
        // screen lacks of it comes from the chat as the server wrote it.
        // The followed answer moved on (the turn read a message waiting behind it: its words go into a new answer, the
        // closed one is whole on the server): the chat as the server has it, and the new answer is followed from there.
        if (msg.type === 'STREAM_DONE' && msg.moved && state.conversationId) {
          const key = state.conversationId;
          WcThread.whenFree('moved', () => reloadOpenChat(key, { force: true }));
        } else if (msg.type === 'STREAM_DONE' && msg.followed && state.conversationId) catchUpOpenChat(state.conversationId);
        if (msg.type === 'STREAM_DONE' && profiChat && !refusedChat) readChatAfterEnd(profiChat);
        // After every listener of this end: the thread has let the answer go.
        if (refusedChat) queueMicrotask(readRefused);
        // A feed's entries that came while the answer was written go in now.
        setTimeout(lookEmFeedIfDue, 0);
        // Цена хода встанет, когда сервер запишет строку расхода: под ответом,
        // а у пустого ответа — под вопросом. Остановленный ответ сервер
        // дочитывает до конца и пишет позже; после первого хода беседы ещё
        // считается платное название.
        const u = turnUids.get(msg.requestId) || {};
        turnUids.delete(msg.requestId);
        // Its question is edited in place at once, not only after the chat is read again — in a chat with a person too
        // (its reading after the answer comes a second later, refreshProfiChat), and after a Stop before the first word
        // (WcThread.markEditable). A feed of Extended Mind has no versions.
        if (msg.type === 'STREAM_DONE' && u.userUid && !WcHistory.isEmFeedKey(state.conversationId)) {
          const how = { stopped: !!msg.stopped, last: !!profiChat };
          setTimeout(() => WcThread.markEditable(u.userUid, how), 0);
        }
        requestMoney({
          expectUid: [u.assistantUid, u.userUid].filter(Boolean),
          patienceMs: msg.stopped ? 180000 : 30000,
          settleMs: WcThread.answerCount() <= 1 ? 90000 : 4000,
        });
      } else if (msg.type === 'WC_TITLES_FILLED') {
        // Приходят ТОЛЬКО имена, по ключу беседы, — не список целиком.
        // Прислали бы список, и он затёр бы порции, догруженные прокруткой,
        // пока считались имена.
        const byId = new Map((msg.titles || []).map((t) => [t.id, t.title]));
        state.conversations = state.conversations.map((c) =>
          (byId.has(c.id) ? Object.assign({}, c, { title: byId.get(c.id), titlePending: false }) : c));
        WcSidebar.setItems(state.conversations, state.conversationId,
          { error: state.convsError, done: state.convsDone });
        flow.titles(byId);
        // The lists of the board and the window of a folder draw the lines of Flow: the new names stand there too.
        if (byId.size && lists) { today.refresh(); paintChatsPanel(); }
        syncTitle();
        // Название беседы платное — его цена входит в итог.
        requestMoney({ settleMs: 5000 });
      } else if (msg.type === 'WC_CONVERSATIONS_CHANGED') {
        refreshConversations();
      } else if (msg.type === 'WC_BALANCE_CHANGED') {
        refreshAccount();
        // Диктовка и прочая платная работа — деньги беседы изменились.
        requestMoney({ settleMs: 5000 });
      }
    });

    wireGate();

    if (WcBackend.stubbed) {
      WcComposer.note('Stubbed build — there is no real Lex behind these answers.');
    }

    // A Google redirect comes back with the tokens in the URL fragment; take
    // them before anything asks whether we are signed in.
    WcAuth.adoptRedirectSession();

    // A pass on this device with its renewal: the app stands at once from what the device keeps,
    // and the pass is renewed by the first call to the server (validToken). Only the server's
    // refusal of it sends the person to the form, on its answer (refreshAccount), not before it.
    const held = WcAuth.session();
    const token = (held && held.access_token && held.refresh_token && held.user && held.user.id)
      ? held.access_token : await WcAuth.validToken();
    if (!token) {
      showGate();
      // If a confirmation was left pending (Create account, then the page was
      // closed on the code screen), come back to that screen, not the sign-in card.
      try {
        const pe = localStorage.getItem(PENDING_EMAIL_KEY);
        if (pe) { codeSentAt = Number(localStorage.getItem(PENDING_SENT_KEY)) || 0; showConfirmView(pe); }
      } catch (_) { /* private mode */ }
      return;
    }
    // The fragment carries no user object, so fetch it once. Failure is not
    // fatal — the token is valid either way, the account row just renders
    // without an address until the next load.
    await WcAuth.fillUser();
    await enterApp();
  }

  document.addEventListener('DOMContentLoaded', () => {
    boot().catch((err) => {
      console.error('[wc] boot failed:', err);
      showGate();
      gateStatus('Could not start: ' + (err && err.message), true);
    });
  });

  async function signOut() {
    // TODO: выход из аккаунта — уход из ПРИЛОЖЕНИЯ, не из беседы; живой голос
    // здесь рвёт reload без отчёта о конце. Вне задачи 2026-09-09, не трогать.
    await forgetShellPush();
    try { await WcBus.call('WC_SIGN_OUT'); } catch (_) {}
    global.location.reload();
  }

  global.WcApp = {
    state,
    refreshAccount,
    refreshConversations,
    openConversation,
    newConversation,
    send,
    regenerate,
    stopStream,
    toggleVoice,
    // The page's own piece for the live checks of dev-tools (check-message-edit.mjs, check-message-react.mjs): a chat of a person made as the page makes it.
    makeFolderChat,
    // The same for an order chat of Profi.ru (check-schedule-now.mjs: what the field held comes back on a refusal).
    makeProfiChat,
    // The open chat of a person read again as a signal of the server reads it (check-message-edit.mjs: a reading that
    // comes while an edit is on its way).
    readChatAgain: (opts) => refreshProfiChat(opts || {}),
    // For the live checks of the section «Agents» (dev-tools/check-agents-section.mjs): a section shown as its button does,
    // the screen on top of the section, the section itself.
    showSection,
    // The factory of the sections (wc-section-make.js): a section in a place of its own.
    sections: sectionMake,
    agentsScreen: () => (SECTIONS.agents.live ? SECTIONS.agents.live.screen : null),
    agentsSection: () => SECTIONS.agents.live || null,
    // A link lex:// as a press on it in the words of a chat.
    lexLink: (place, msg) => openLexLink(place, msg),
    // The frame of a tile (wc-board-live.js), asked by the page that holds it.
    embedOpen: (place) => {
      // The host opens another chat here: a press — the field takes the cursor as before; a drop — it stays quiet.
      embedQuiet = !!(place && place.quiet);
      if (!embed || !place) return;
      embedWait(null);
      greyGone();
      greyOf = place;
      // The first chat of a frame started ahead, or the next one of a frame taken for another place: nobody sees the frame
      // until this chat is drawn, and it says so ('ready', paintConversation).
      if (place.first) {
        embedStood = false;
        if (spareWaits) publishedAt = Date.now();   // the second wave reads them once the chat stands
        const empty = document.getElementById('wc-empty');
        if (empty) empty.hidden = true;
        // A folder made since the frame started is asked for first: without it its chat would open as a chat of Lex.
        if (place.folder && !SECTIONS[`folder:${place.folder}`]) {
          const rest = Object.assign({}, place, { first: undefined });
          return loadSectionsNow().catch(() => {}).then(() => global.WcApp.embedOpen(rest));
        }
      }
      // A chat still on its way here does not come over the new one.
      if (place.chatKey === EMBED_NEW || isAgentNew(place.chatKey)) { notificationOpens += 1; openSeq += 1; }
      // A press on another chat (05.12.2026, Gennady: «строка сереет, а справа 1–2 секунды остаётся старый чат»): the chat
      // that stood does not stand on while the new one is read and drawn. Nothing for 100 ms (wc-app.css; a copy on the device is
      // on the screen sooner, and the feed must not blink empty before it); then the old feed is hidden — the head of the
      // tile names the new chat already — until the new one is drawn (WcThread.renderTurns shows the feed again) or
      // it never comes (LEAVE_MAX_MS; the end of the opening is no sign: an order's chat is drawn after it). Hidden, not cleared: an opening that ends elsewhere (New orders,
      // an error) leaves the chat that stood as it was.
      const was = state.conversationId;
      const leaving = ++embedLeaving;
      const drawn = WcThread.draws();
      const elThread = document.getElementById('wc-thread');
      // (an order asked for by its number alone names no key: in a frame taken from another chat the feed there is never its own)
      const other = typeof place.chatKey === 'string' && place.chatKey ? place.chatKey !== was : !!place.first;
      if (place.press && elThread && other) {
        // The class goes on now, in the task of the press, and the wait is the style's own (wc-app.css: opacity after a
        // delay): once the frame of the press is drawn, the feed goes out on time even while this thread reads and draws
        // the new chat — a timer here waited for the very work it was to hide.
        elThread.classList.add('is-leaving');
        setTimeout(() => { if (leaving === embedLeaving && WcThread.draws() === drawn) elThread.classList.remove('is-leaving'); }, LEAVE_MAX_MS);
      } else if (elThread) elThread.classList.remove('is-leaving');
      const go = place.chatKey === EMBED_NEW ? newConversation({ typing: true })
        : isAgentNew(place.chatKey) ? newAgentTile(place.chatKey.slice(EMBED_AGENT_NEW.length)) : openFromNotification(place);
      // → 'waits': the opening is over and the feed of this chat is still on its way (an order's: 'ready' comes with it).
      return Promise.resolve(go).then(() => true, (e) => console.warn('[wc] tile open:', e && e.message))
        .then((ok) => { embedTell(); spareTaken(); return ok && place.first && !embedStood && !sectionOn && place.chatKey !== EMBED_NEW && !isAgentNew(place.chatKey) ? 'waits' : ''; });
    },
    // A message the search of the board found (wc-board-live.js find), or a link to a message (revealMessage): this chat
    // stands on it, lit as the search in the chat lights, the words found yellow. job: { key, uid, talk, words }; null — the
    // words are lit no more. Nothing is marked read by it: the chat is opened by its press, as any other.
    embedFound: (job) => (embed ? foundHere(job) : undefined),
    embedLight: (job) => { if (global.WcFind && job) WcFind.mark(job); },
    // Another tile sent a text into the chat that stands here too (wc-app.js tellSent): read it, as its echo would have made it.
    embedChanged: (key) => {
      if (!embed || !profiChat || !profiChat.data || profiChat.data.chatKey !== key) return;
      refreshProfiChat().catch((e) => console.warn('[wc] tile changed:', e && e.message));
    },
    // The window read this chat while nobody sees it here (handFresh): laid at once, the line «N new messages» over what
    // came after the last visit, as an opening puts it. raw — the answer as text: this page makes its own objects of it.
    embedFresh: (raw) => {
      const chat = profiChat;
      if (!embed || embedOn || sectionOn || !chat || !chat.data) return;
      let data = null;
      try { data = JSON.parse(raw); } catch (_) { return; }
      if (!data || !data.chat || data.chatKey !== chat.data.chatKey || state.conversationId !== data.chatKey) return;
      embedVisit = { key: data.chatKey, since: data.chat.since || null };
      chat.readAt = Date.now();
      (chat.folder ? layFolderChat(chat, data, null, false) : layOrderChat(chat, data, null, false))
        .catch((e) => console.warn('[wc] tile fresh:', e && e.message));
    },
    // The page took the numbers of the unread (takeUnread): the chat here holds its unread answer, if it opened before them.
    embedUnread: () => { if (embed && global.WcThread && global.WcThread.answersAgain) global.WcThread.answersAgain(); },
    // on — the chat asked for is not drawn yet and its place would be seen empty: the feed of the chat before goes, the grey
    // bubbles come (a chat of Lex — the lines of its answers).
    embedGrey: (on) => {
      const turns = document.getElementById('wc-turns');
      if (!on) { greyGone(); return; }
      if (!embed || embedStood || greyNow || !turns || !global.LexSkeleton || turns.querySelector('[class*="lex-skel"]')) return;
      WcThread.clear();
      const empty = document.getElementById('wc-empty');
      if (empty) empty.hidden = true;
      const key = String((greyOf && greyOf.chatKey) || '');
      greyNow = chatSkeleton(!!(greyOf && greyOf.order) || /^__lex_(folder|profi)/.test(key));
      if (greyNow) turns.appendChild(greyNow);
    },
    embedWaits: () => !!embedLater,
    embedShown: (on) => {
      if (!embed) return;
      embedOn = !!on;
      seenAgain();
      WcBus.call('WC_LOOKED', { on: embedOn, ready: true }).catch(() => {});
      if (embedOn) {
        const on = state.conversationId;
        const since = embedVisit && embedVisit.key === on ? embedVisit.since : null;
        embedVisit = null;
        const later = embedLater;
        if (later) {
          embedWait(null);
          if (later.wanted()) afterPress(() => Promise.resolve(later.open()).catch((e) => console.warn('[wc] tile open:', e && e.message)).then(() => embedTell()));
        }
        // Only the chat that stands here: one whose opening is still on its way begins its visit as it stands. One write of
        // «seen»: the chat of a person, an order or an agent is taken by takeVisitSoon, its reading below is read only (before
        // 02.12.2026 the reading took it too — two writes of one row at once, each waiting for the other).
        if (on && !sectionOn) { if (profiChat && profiChat.data && profiChat.data.chatKey === on) { beginVisitFrom(on, since); takeVisitSoon(on); } else beginVisit(on, since); }
        // Its tile came on the screen: what came while it was away is read now, as a chat opened is — never under the hand
        // (the press that woke a chat nobody pressed yet is a press in this feed: a feed drawn again would lose it).
        const chat = profiChat;
        if (chat) {
          afterPress(() => {
            if (!embedOn || profiChat !== chat) return;
            // A chat read a moment ago — its opening in a frame just made (a new tile: a notification, a row pulled out) —
            // is not read again for its tile coming on the screen: a signal after that reading reads it anyway (07.12.2026,
            // the norm notify-open: the new frame read its chat three times at once).
            if (Date.now() - (chat.readAt || 0) >= SHOWN_FRESH_MS) refreshProfiChat({ look: true }).catch((e) => console.warn('[wc] tile seen:', e && e.message));
          });
        }
      } else if (visit) {
        embedVisit = { key: visit.key, since: null };
        endVisit();
      }
    },
    // Something put together or going on here: words, a file, a recording, a voice draft, a stream.
    embedBusy: () => {
      try {
        const C = global.WcComposer, A = global.WcAttach;
        if (WcThread.isStreaming() || callGoes()) return true;
        // A message this frame alone holds, on its way or not sent: past MAX_FRAMES the frame left longest ago goes, and
        // until 30.12.2026 «Not sent» went with it (wc-board-live.js trim).
        if (outbox.size || queuedSends.size || behindSends.size || strandedTurns.length || holdsSends()) return true;
        if (C && (String(C.text() || '').trim() || C.isDictating() || C.voiceDraft())) return true;
        return !!(A && A.count());
      } catch (_) { return false; }
    },
    // Why this frame must not go while nobody sees it (wc-board-live.js, THE SLEEP): 'now' — something goes on, 'stay' —
    // something stands here that only this frame holds, '' — nothing. Unlike embedBusy (the page waits for that one with
    // its new version) a place in the feed, a selection and an open menu count here. o.held — a chat nobody pressed: the
    // words and the files in its field are the draft of the store, not put together here.
    embedKeeps: (o) => {
      const C = global.WcComposer, A = global.WcAttach, WP = global.WcWordPick, F = global.WcFind;
      const held = !!(o && o.held);
      if (WcThread.isStreaming() || callGoes() || embedAsks > 0 || queuedSends.size || behindSends.size || (A && A.busy()) || (C && C.isDictating())) return 'now';
      if ([...outbox.values()].some((i) => i && i.state !== 'failed')) return 'now';
      // A message that did not go stands in this chat («Not sent»), its files with it: the frame keeps it, and is never given
      // to another chat (wc-board-live.js warmFrame).
      if (outbox.size || strandedTurns.length || holdsSends() || document.querySelector('.wc-turn[data-unsent], .lex-unsent')) return 'stay';
      const media = [...embedMedia].filter((m) => !m.muted && !m.ended && (m.currentSrc || m.srcObject));
      if (media.some((m) => !m.paused)) return 'now';
      if (media.some((m) => m.currentTime > 0)) return 'stay';
      if (C && C.voiceDraft()) return 'stay';
      if (!held && (reply || (C && String(C.text() || '').trim()) || (A && A.count()))) return 'stay';
      if (reply && (reply.editUid || reply.ask)) return 'stay';
      if ((WP && WP.count && WP.count()) || (F && F.isOpen())) return 'stay';
      const thread = document.getElementById('wc-thread');
      const sel = global.getSelection && global.getSelection();
      if ((sel && !sel.isCollapsed) || (thread && global.LexMessage && LexMessage.isBusy(thread))) return 'stay';
      const seen = (n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden';
      if ([...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [aria-modal="true"], dialog[open]')].some(seen)) return 'stay';
      // A field of a card being written (Edit of a box, a question's own words).
      for (const n of document.querySelectorAll('textarea, input, [contenteditable="true"]')) {
        if (n.id === 'wc-input' || (n.matches('input') && !/^(text|search|url|email|tel|number|)$/.test(n.getAttribute('type') || ''))) continue;
        if (String(n.isContentEditable ? n.textContent : n.value || '').trim() && seen(n)) return 'stay';
      }
      // A chat opens at its end; a reader left elsewhere in the feed keeps his place by keeping his frame.
      if (thread && thread.scrollHeight - thread.scrollTop - thread.clientHeight > 2) return 'stay';
      return '';
    },
    // A reload of the page now would lose something of this frame (applyNewPage, pressed).
    embedLoses: () => wouldLose(),
    embedText: () => { try { return String(global.WcComposer.text() || ''); } catch (_) { return ''; } },
    embedFind: () => { try { if (global.WcFind) { if (WcFind.isOpen()) WcFind.close(); else WcFind.open(); } } catch (_) { /* no search here */ } },
    embedFocus: () => { embedAsked = true; try { WcComposer.focus(); } catch (_) { /* no field */ } finally { embedAsked = false; } },
    embedFindable: () => { try { return !!(global.WcFind && WcFind.isAvailable()); } catch (_) { return false; } },
    // Words and files forwarded to this chat (wc-board-chat.js forwardTo): its draft, in this frame's field at once.
    // dr — the draft, or fn(the draft as the field holds it now) → the draft.
    embedDraft: (dr) => {
      const D = global.LexDrafts;
      if (!D || !fieldKey || !dr) return false;
      if (typeof dr === 'function') { saveField(); dr = dr(D.get(fieldKey) || {}); }
      if (!dr) return false;
      D.put(fieldKey, dr);
      restoring += 1;
      try { WcAttach.detach(); fillField(D.get(fieldKey)); WcAttach.arrive(); if (dr.attach) WcAttach.restore(dr.attach); } finally { restoring -= 1; }
      embedAsked = true;
      try { WcComposer.focus(); } catch (_) { /* no field */ } finally { embedAsked = false; }
      return true;
    },
    embedKey: () => fieldKey || null,
    // Who this chat is with, for the head of its tile (wc-board-chat.js headOf): the kind of its profile, the name, the
    // photo, the line under the name, the agent of a task chat. null — no chat of a person, a group or an agent is open.
    embedWho: () => whoOfWindow(),
    // The clean view of this chat (lex-profi.js toggleAll — the button of the bar of a window): the head of its tile draws
    // the same button (05.12.2026, Gennady: «нажал — остались чисто сообщения с человеком»). can — the chat has it (a
    // person, a group, an order; not an agent's task); on — none of the talk with Lex is on the screen.
    embedClean: () => {
      const can = !!(profiChat && profiChat.data && profiChat.canClean);
      // known: false while the chat is still on its way (a switch in this frame): the head keeps the corner meanwhile.
      return { can, on: can && !!profiChat.hides, known: !!(profiChat && profiChat.data) };
    },
    embedCleanToggle: () => { if (profiChat && profiChat.canClean) profiChat.toggleAll(); return !!(profiChat && profiChat.hides); },
    // What the bar of this chat's own window has and a tile of the board draws no button for: items of ⋯ of the tile.
    embedMenu: () => {
      const items = [];
      const link = profiChat && typeof profiChat.bar === 'function' && profiChat.data && profiChat.data.kind !== 'agent' ? (profiChat.bar() || {}).link : null;
      if (link) items.push({ label: profiChat.hides ? 'Show the discussion with Lex' : 'Hide the discussion with Lex', icon: 'spark', onSelect: () => profiChat.toggleAll() });
      if (newsBar && newsBar.x) {
        const x = newsBar.x;
        if (x.head && x.head.webUrl) items.push({ label: 'Open in the browser', icon: 'open', onSelect: () => global.open(x.head.webUrl, '_blank', 'noopener') });
        items.push({ label: 'Process again', icon: 'refresh', onSelect: () => { if (!x.isBusy()) x.processAgain(); } });
      }
      const gear = document.getElementById('wc-voice-gear');
      if (gear && !gear.hidden) items.push({ label: 'Live conversation or push to talk', icon: 'gear', onSelect: () => WcComposer.openVoiceModeMenu(document.getElementById('wc-talk') || gear) });
      return items;
    },
  };
})(typeof self !== 'undefined' ? self : globalThis);
