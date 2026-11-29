// wc-board-chat.js — the chats of the board «Today» (zahod 3 of docs/PLAN-HOME-BLOCKS.md; docs/spec/20-chat.md, «Главная
// на компьютере», «Чат в блоке»; ios/Lex/STANDARD.md В7.101). The page and the Mac app (one build); the iPhone has its own.
//
// A line of a chat pressed in a block of the board (a person in «Waiting for you», a chat block) opens that chat INSIDE
// the block: the window's one thread (#wc-thread, WcThread) and its one field (.wc-composer-wrap, WcComposer) move into
// the block — the same nodes, never a copy — and go back to their place when the chat is left. ‹ in the head of the block
// leads back to what the block showed; a double click or «Full screen» in ⋯ of the block opens the chat as before (Flow,
// with the arrow back to Today). A chat block that is not open shows its line and, from 4×2, the chat as it will stand —
// its last messages as bubbles and the field «Message <name>…» (LexTiles.peek; read, nothing taken); a press opens it
// inside, a press on the field also puts the cursor into the window's field. A merged block has a tab per chat; the tab picked is this window's.
//
// Forwarding (decision 13): a message or its file carried from the open chat onto a chat block, or «Forward to…» in the
// menu of the message, SENDS NOTHING: the words and the files go into the draft of the other chat (a file of a chat is
// copied next to the files a person attaches, attach-upload { copy }), and that chat opens with them in its field — Send is
// Gennady's «yes». Profi.ru takes words only. No message pops up after any of it (decision 14).
//
// create(d) — d:
//   today                 the board (lex-today.js create): block(id), chatBlocks(), refresh(), unmerge(id), removeBlock(id),
//                         carry(e, spec), answer
//   boardMode()           the wide window in the mode Today (the rail, mode 'today')
//   openKey()             the conversation open now, or null (none while a section stands)
//   line(ref)             the line of that chat (lex-flow.js line), or null
//   turnsOf(ref)          → Promise of its last turns (folder_item / profi_item, read only), or null
//   forwardOf(uid)        the words and the files of a message of the open chat ({ text, files, from }), or null
//   copyFile(path, key, name)  → Promise of the record of the copy (LexFileAttach.webCopy), or null
//   back()                the open chat left for what the block showed (goMode('today'))
//   paint()               the window paints what it shows again (paintHome)
//   menu(anchor, items)   a menu (WcUI.menu)
//   lexLine(ref)          the line of a chat of Lex (Flow's line of the conversation), or null
//   openLex(chatKey)      a chat of Lex opened (the press puts it inside the tile)
//   windowOf(ref)         the item «Open in new window» for that chat (LexChatWindow.item), or null
//   paneOf(id, dims, block)  the list pane of a WIDE list block (wc-messenger.js: «Messengers», «Agent chats»), or null:
//                         the chat open in it stands on the right of its list, as Telegram on a computer (zahod 4)
// gives: noteClick(e), took(id), on(), live(id, dims, block), chatBlock(block, dims), sync(), leave(), full(),
// forwardMenu(payload, anchor), itemsOf(block) — what ⋯ of a chat tile adds, inside; openRef(ref, blockId) — that chat
// opened inside that tile (the panel «Chats», the place of the start: lex-today.js openChatFull).
(function (global) {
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
  const MORE_D = 'M5 12h.01M12 12h.01M19 12h.01';
  const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  // The short name of a chat for its tab: the client of an order, else the title before « | ».
  const shortOf = (c) => oneLine(c && c.client) || oneLine(String((c && c.title) || '').split(' | ')[0]) || 'Chat';
  const PRESS_MS = 8000;      // a press opens its chat inside its block when the chat stands within this time
  const FULL_MS = 1500;       // a second click this soon after the chat came inside — a double click: full screen
  const PREVIEW_MS = 60000;   // the last messages of a chat block are read again after this, when it is drawn

  function create(d) {
    const LB = global.LexBoard;
    const thread = document.getElementById('wc-thread');
    const field = document.querySelector('.wc-composer-wrap');
    const main = document.querySelector('.wc-main');
    const anchor = document.getElementById('wc-agents-blank');
    // The search in the chat (wc-find.js): its magnifier and its line are the window's head's, the same nodes — while a
    // chat stands inside a block they stand in that block's head, and go back to the window's head after it.
    const findBtn = document.getElementById('wc-find-open');
    const findBar = document.getElementById('wc-find');
    const findHome = findBtn && findBar ? { btn: findBtn.parentNode, next: findBtn.nextSibling, bar: findBar.parentNode } : null;
    let inside = null;        // { blockId, key, ref, at } — the chat open inside a block
    let press = null;         // { blockId, ref, at } — the last press on a chat line in a block
    let was = false;
    const tabs = new Map();   // block id → the tab picked (this window's)
    const previews = new Map();   // refKey → { at, turns, reading }

    // ── the press and the open chat ─────────────────────────────────────────────────────────────────────────────
    function noteClick(e) {
      const t = e.target && e.target.closest ? e.target : null;
      const blk = t && t.closest('#wc-today .lex-board-block');
      if (!blk) return;
      // A double click: the chat on the whole place — the chat already inside goes out, a chat still opening never comes in.
      if (e.detail >= 2) {
        if (inside && inside.blockId === blk.dataset.id && Date.now() - inside.at < FULL_MS) full();
        else if (press && press.blockId === blk.dataset.id) press.full = true;
        return;
      }
      if (t.closest('.wc-thread, .wc-composer-wrap, .lex-board-tabs, .lex-board-chat-btn')) return;
      const row = t.closest('[data-board-row], [data-board-open]');
      if (row && row.__boardRef) press = { blockId: blk.dataset.id, ref: row.__boardRef, at: Date.now() };
    }
    // The window frames a chat (openConversation): pressed in a block a moment ago — it stands inside that block.
    function took(id) {
      const p = press;
      press = null;
      inside = p && !p.full && Date.now() - p.at < PRESS_MS && d.boardMode() ? { blockId: p.blockId, key: id, ref: p.ref, at: Date.now() } : null;
    }
    const on = () => !!(inside && d.boardMode() && d.openKey() === inside.key && d.today.block(inside.blockId));
    function openRef(ref, blockId) {
      // A chat of Lex (29.11.2026): it opens as a conversation; the press puts it inside the tile.
      if (ref && ref.kind === 'lex' && d.openLex) {
        press = blockId ? { blockId, ref, at: Date.now() } : null;
        d.openLex(ref.chatKey);
        return true;
      }
      const row = ref ? lineOf(ref) : null;
      const btn = row && (row.querySelector('.lex-section-row-main') || row);
      if (!btn) return false;
      press = blockId ? { blockId, ref, at: Date.now() } : null;
      btn.click();
      return true;
    }

    // The line of a chat: a person's — its section's line; a chat of Lex — the line of the conversations (lexLine).
    const lineOf = (ref) => (ref && ref.kind === 'lex' ? (d.lexLine ? d.lexLine(ref) : null) : d.line(ref));

    // ── the block that holds the open chat ──────────────────────────────────────────────────────────────────────
    let liveEl = null;
    let liveHead = null;
    let liveBody = null;
    let liveSplit = null;     // a wide list block with its chat open: [the list pane | liveChat]
    let liveChat = null;
    function headOf(block, ref, live) {
      const head = make('div', 'lex-today-head lex-board-chat-head');
      if (live) {
        const back = make('button', 'wc-icon-btn lex-board-chat-btn lex-board-back');
        back.type = 'button';
        back.title = 'Back';
        back.setAttribute('aria-label', 'Back');
        back.appendChild(icon(BACK_D));
        back.addEventListener('click', () => d.back());
        head.appendChild(back);
      }
      const chats = block && LB.isChat(block) ? block.chats : null;
      if (chats && chats.length > 1) {
        const bar = make('div', 'lex-board-tabs');
        bar.setAttribute('role', 'tablist');
        const picked = pickedOf(block, live);
        chats.forEach((c, i) => {
          // The short name, whole (zahod 4: «Мар» of a tab cut by the row is gone — the row scrolls, a tab never shrinks).
          const tab = make('button', `wc-tab lex-board-tab${i === picked ? ' is-on' : ''}`, shortOf(c));
          tab.title = oneLine(c.title) || 'Chat';
          tab.type = 'button';
          tab.setAttribute('role', 'tab');
          tab.setAttribute('aria-selected', String(i === picked));
          tab.addEventListener('click', () => pickTab(block, i));
          bar.appendChild(tab);
        });
        head.appendChild(bar);
      } else {
        head.appendChild(make('h3', 'lex-today-title', oneLine(ref && ref.title) || 'Chat'));
      }
      // The magnifier of the open chat (shown by wc-find.js only in a chat of people) and the line of the search over the head.
      if (live && findHome) head.append(findBtn, findBar);
      return head;
    }
    // The magnifier and the line of the search back in the window's head.
    function findBack() {
      if (!findHome || findBtn.parentNode === findHome.btn) return;
      if (global.WcFind && WcFind.isOpen()) WcFind.close();
      findHome.btn.insertBefore(findBtn, findHome.next && findHome.next.parentNode === findHome.btn ? findHome.next : null);
      findHome.bar.appendChild(findBar);
    }
    // What ⋯ of a tile (lex-today.js tileMenu) adds for a chat: the chat on the whole place of the window while it is open
    // inside, Unmerge of a merged tile, its own window where the window can.
    function itemsOf(block) {
      const items = [];
      if (!block || !LB.isChat(block)) return items;
      if (inside && inside.blockId === block.id && on()) items.push({ label: 'Open the chat in full', icon: 'open', onSelect: () => full() });
      if (block.chats.length > 1) items.push({ label: 'Unmerge', icon: 'archive', onSelect: () => d.today.unmerge(block.id) });
      // The chat of the tab on the screen in a window of its own (docs/spec/20-chat.md, «Отдельное окно блока»).
      const ref = block.chats[pickedOf(block, false)];
      const win = ref && d.windowOf ? d.windowOf(ref) : null;
      if (win) items.push({ label: win.label, icon: win.icon, onSelect: win.run });
      return items;
    }
    function pickedOf(block, live) {
      if (live && inside && inside.ref) {
        const i = block.chats.findIndex((c) => LB.refKey(c) === LB.refKey(inside.ref));
        if (i >= 0) return i;
      }
      return Math.min(tabs.get(block.id) || 0, block.chats.length - 1);
    }
    function pickTab(block, i) {
      tabs.set(block.id, i);
      if (inside && inside.blockId === block.id && on()) { openRef(block.chats[i], block.id); return; }
      d.today.refresh();
    }
    function live(id, dims, block) {
      if (!on() || inside.blockId !== id) return null;
      if (!liveBody) liveBody = make('div', 'lex-board-chat-body');
      const head = headOf(block, inside.ref, true);
      liveHead = head;
      // A wide list block (zahod 4): its list on the left, the chat on the right — the same outer node every time, so the
      // engine keeps it in its place and the thread is never taken out of the page.
      const pane = d.paneOf ? d.paneOf(id, dims, block) : null;
      if (pane) {
        if (!liveSplit) {
          liveSplit = make('section', 'lex-today lex-board-list is-split is-live');
          liveChat = make('div', 'lex-board-pane-chat lex-board-chat is-live');
          liveSplit.append(make('div'), liveChat);
        }
        liveSplit.replaceChild(pane, liveSplit.firstChild);
        if (liveBody.parentNode !== liveChat) liveChat.replaceChildren(head, liveBody);
        else liveChat.replaceChild(head, liveChat.firstChild);
        liveSplit.setAttribute('aria-label', oneLine(inside.ref && inside.ref.title) || 'Chat');
        mountThread();
        return liveSplit;
      }
      if (!liveEl) liveEl = make('section', 'lex-today lex-board-chat is-live');
      if (liveBody.parentNode !== liveEl) liveEl.replaceChildren(head, liveBody);
      else liveEl.replaceChild(head, liveEl.firstChild);
      liveEl.setAttribute('aria-label', oneLine(inside.ref && inside.ref.title) || 'Chat');
      mountThread();
      return liveEl;
    }
    function mountThread() {
      if (thread.parentNode !== liveBody) {
        liveBody.append(thread, field);
        thread.dataset.boardScroll = '1';
        thread.scrollTop = thread.scrollHeight;
      }
      // A repaint of the board that moves the tile (Full screen of ⋯, back from it) keeps the place the chat is read at.
      thread.__boardKeep = () => (global.WcThread && WcThread.holdPlace ? WcThread.holdPlace() : () => {});
    }
    // The thread and the field back in their place of the window (before and after the place of the agents' folder).
    function unmount() {
      findBack();
      if (!thread || thread.parentNode === main) return;
      delete thread.dataset.boardScroll;
      delete thread.__boardKeep;
      // The same chat on the whole place («Open the chat in full», a double click) stays where it was read.
      const back = global.WcThread && WcThread.holdPlace ? WcThread.holdPlace() : null;
      main.insertBefore(thread, anchor);
      main.insertBefore(field, anchor.nextSibling);
      if (back) back(); else thread.scrollTop = thread.scrollHeight;
    }
    // Asked from every painting of the window: the chat that left its block gives the thread and the field back.
    function sync() {
      const now = on();
      if (!now) { inside = null; unmount(); }
      main.classList.toggle('is-inside', now);
      if (now !== was || (now && thread.parentNode !== liveBody)) { was = now; d.today.refresh(); }
      was = now;
    }
    function leave() { inside = null; press = null; }
    // The chat on the whole place, as before zahod 3: the window takes it to Flow, with the arrow back to Today.
    function full() { inside = null; d.paint(); }

    // ── a chat block that is not open ───────────────────────────────────────────────────────────────────────────
    function previewOf(ref) {
      const k = LB.refKey(ref);
      let p = previews.get(k);
      if (!p) { p = { at: 0, turns: null, reading: null }; previews.set(k, p); }
      if (!p.reading && Date.now() - p.at > PREVIEW_MS && d.turnsOf) {
        p.reading = Promise.resolve(d.turnsOf(ref)).then((turns) => {
          const before = JSON.stringify(p.turns || null);
          p.turns = Array.isArray(turns) ? turns.slice(-12) : p.turns;
          p.at = Date.now();
          if (JSON.stringify(p.turns || null) !== before) d.today.refresh();
        }).catch(() => { p.at = Date.now(); }).finally(() => { p.reading = null; });
      }
      return p.turns;
    }
    // The widget of a small chat tile from the chat's line (lex-section.js row): its face, its number, its title, its sub.
    function widgetOf(row, ref) {
      const w = make('div', 'lex-board-chat-w');
      const top = make('div', 'lex-board-chat-w-top');
      const main = row && row.querySelector('.lex-section-row-main');
      const lead = row && row.classList.contains('has-lead') && main ? main.firstElementChild : null;
      const photo = lead && lead.querySelector('img') ? lead.querySelector('img').src : '';
      const M = global.LexMessage;
      try { if (M) top.appendChild(ref.kind === 'lex' ? M.avatarBrand(36) : M.avatar(ref.client || ref.title || '', { size: 36, photo })); } catch (_) { /* no face */ }
      top.appendChild(make('span', 'lex-board-chat-w-gap'));
      const num = row && row.querySelector('.lex-section-count');
      if (num) { top.appendChild(num); w.dataset.unreadHost = ''; }
      w.appendChild(top);
      const title = row && row.querySelector('.lex-section-row-title');
      w.appendChild(make('div', 'lex-board-chat-w-name', (title && title.textContent) || oneLine(ref.title) || 'Chat'));
      // The last message: the line's own sub, else the last turn of the chat (read once for the preview, previewOf).
      const sub = row && row.querySelector('.lex-section-row-sub');
      if (sub && sub.textContent.trim()) { sub.className = 'lex-board-chat-w-last'; w.appendChild(sub); }
      else if (ref.kind !== 'lex' && global.LexTiles && LexTiles.peekTurns) {
        const last = LexTiles.peekTurns(previewOf(ref)).filter((t) => t.text).pop();
        if (last) w.appendChild(make('div', 'lex-board-chat-w-last', `${last.out ? 'You: ' : ''}${oneLine(last.text)}`));
      }
      const time = row && row.querySelector('.lex-section-row-time');
      if (time && time.textContent.trim()) w.appendChild(make('div', 'lex-board-chat-w-time', time.textContent));
      w.title = (title && title.textContent) || oneLine(ref.title) || 'Chat';
      return w;
    }
    function chatBlock(block, dims) {
      const chats = block.chats;
      const ref = chats[pickedOf(block, false)];
      const card = make('section', 'lex-today lex-board-chat');
      card.setAttribute('aria-label', oneLine(ref.title) || 'Chat');
      card.appendChild(headOf(block, ref, false));
      if (dims.size === 'icon') {
        // One cell: the face of the chat; a press opens it inside the tile, a double press — on the whole place.
        const icon = make('section', 'lex-today lex-board-chat lex-board-icon');
        icon.setAttribute('aria-label', oneLine(ref.title) || 'Chat');
        const h = make('div', 'lex-today-head lex-board-icon-head');
        h.title = oneLine(ref.title) || 'Chat';
        const M = global.LexMessage;
        try { if (M) h.appendChild(ref.kind === 'lex' ? M.avatarBrand(36) : M.avatar(ref.client || ref.title || '', { size: 36 })); } catch (_) { /* no face */ }
        icon.appendChild(h);
        icon.addEventListener('click', () => openRef(ref, block.id));
        return icon;
      }
      const body = make('div', 'lex-board-chat-peek');
      body.dataset.boardOpen = '1';
      body.__boardRef = ref;
      const row = lineOf(ref);
      // 2×2 of one chat: a widget (the live pass of 29.11.2026 — a face and «Витрина: сл…» told nothing): the face and the
      // number of the unread, the name whole on two lines, the last message on two. Made of the chat's own line, so its
      // number stays the live slot of the page.
      if (dims.size === 'S' && chats.length === 1) {
        card.classList.add('is-widget');
        card.removeChild(card.firstChild);   // the name is in the widget
        body.appendChild(widgetOf(row, ref));
      } else if (row) body.appendChild(row);
      else body.appendChild(make('div', 'lex-today-empty', oneLine(ref.title) || 'Chat'));
      // 4×2 and larger: the chat as it will stand — its bubbles and the field (LexTiles.peek); the field opens it here.
      if (dims.size !== 'S' && global.LexTiles && LexTiles.peek) {
        const turns = ref.kind !== 'lex' ? previewOf(ref) : null;
        body.appendChild(LexTiles.peek({
          turns: LexTiles.peekTurns(turns),
          hint: ref.kind === 'lex' ? 'Ask Lex…' : `Message ${shortOf(ref)}…`,
          onCompose: () => openRef(ref, block.id),
        }));
      }
      // A press anywhere in it opens the chat inside this block (its line opens it itself).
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
      if (!ref || !p || !keyOf(ref) || keyOf(ref) === p.from || keyOf(ref) === d.openKey()) return false;
      return isProfi(ref) ? !!p.text : !!(p.text || p.files.length);
    }
    function targetOf(blockId) {
      const b = d.today.block(blockId);
      return b && LB.isChat(b) ? b.chats[pickedOf(b, false)] : null;
    }
    // Into the draft of the other chat: its words after what it held, its files after the files it held. Nothing is sent.
    async function forwardTo(ref, p, blockId) {
      const D = global.LexDrafts;
      const key = keyOf(ref);
      if (!D || !key || !fits(ref, p)) return false;
      const recs = [];
      if (!isProfi(ref)) {
        for (const f of p.files) {
          const r = await Promise.resolve(d.copyFile(f.path, key, f.name)).catch(() => null);
          if (r) recs.push({ name: r.name || f.name || 'file', mime: r.mime || f.mime || '', bytes: r.bytes || f.bytes || 0,
            rec: { kind: 'file', path: r.path, mime: r.mime || f.mime || '', bytes: r.bytes || f.bytes || 0, name: r.name || f.name || 'file' } });
        }
      }
      if (!p.text && !recs.length) return false;
      const cur = D.get(key) || {};
      const att = cur.attach && typeof cur.attach === 'object' ? cur.attach : {};
      D.put(key, {
        text: [String(cur.text || '').trim(), p.text].filter(Boolean).join('\n\n'),
        reply: cur.reply || null,
        attach: recs.length || (att.files && att.files.length) || (att.images && att.images.length)
          ? { images: att.images || [], files: (att.files || []).concat(recs) } : null,
      });
      openRef(ref, blockId && d.boardMode() ? blockId : null);
      return true;
    }
    // The open chat's messages are carried by the bubble (out of its words, which stay to select) or by a file.
    if (thread) {
      thread.addEventListener('dragstart', (e) => { if (on() && e.target.closest && e.target.closest('.wc-turn')) e.preventDefault(); });
      thread.addEventListener('pointerdown', (e) => {
        if (!on() || e.button !== 0 || !d.forwardOf) return;
        const t = e.target.closest ? e.target : null;
        const turn = t && t.closest('.wc-turn.lex-profi-msg[data-uid]');
        if (!turn || t.closest('.lex-msg-more, input, textarea, [contenteditable="true"]')) return;
        const file = t.closest('.lex-file, .lex-photo, .lex-voice, .lex-video');
        // The words themselves stay to select; the rest of the bubble (its time, its channel, its quote, its edge) carries.
        if (!file && (t.closest('.lex-more-text') || !t.closest('.lex-bubble'))) return;
        const whole = d.forwardOf(turn.dataset.uid);
        if (!whole) return;
        const p = file ? { text: '', files: whole.files, from: whole.from } : whole;
        if (!p.text && !p.files.length) return;
        const ghost = make('div', 'lex-board-carry', p.text ? oneLine(p.text).slice(0, 80) : (p.files[0].name || 'File'));
        d.today.carry(e, {
          ghost,
          accepts: (id) => fits(targetOf(id), p),
          drop: (id) => { forwardTo(targetOf(id), p, id).catch((er) => console.warn('[board] forward:', er && er.message)); },
        });
      });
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
        items.push({ label: oneLine(ref.title) || 'Chat', onSelect: () => { forwardTo(ref, p, blockId).catch(() => {}); } });
      };
      for (const b of d.today.chatBlocks()) for (const c of b.chats) add(c, b.id);
      const w = d.today.answer && d.today.answer.waiting;
      for (const r of (w && Array.isArray(w.rows) ? w.rows : [])) if (r && r.kind === 'person' && r.line) add(LB.chatRef(r.line), null);
      if (items.length === 1) items.push({ head: 'No chat to forward to' });
      d.menu(at, items);
    }

    return {
      noteClick, took, on, live, chatBlock, sync, leave, full, forwardMenu, forwardTo, itemsOf, openRef,
      get inside() { return inside ? Object.assign({}, inside) : null; },
    };
  }

  global.WcBoardChat = { create };
})(typeof window !== 'undefined' ? window : globalThis);
