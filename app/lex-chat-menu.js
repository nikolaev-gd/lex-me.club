// lex-chat-menu.js — the menu of a chat in a list (ios/Lex/STANDARD.md, В7.33): one part for every
// list of chats of the page and of the Mac app — Flow (lex-flow.js), Profi.ru (lex-profi.js), Chats
// (webchat/wc-sidebar.js), the lists of the board, and the lists to come. The iPhone has the same items in Swift
// (`ChatMenuItems`, ios/Lex/Lex/SectionChatMenu.swift): a long press, «⋯» of the drawer.
//
// ONE LIST (Gennady 15.12.2026: «одно и то же меню везде»): the items and their order are `ORDER` below, the same words as
// the line «Пункты по порядку» of В7.33 and `ChatMenuItem.order` of the iPhone — dev-tools/test-page-standard.mjs and
// dev-tools/test-ios-standard.mjs fail when one of the three differs. For a chat of a person, a group or an order:
// Pin, Mark as unread, Archive, Add to folder ›, Mark as important, Mute, Delete chat. An item the chat has no such thing
// for is not there (a chat of Lex has no folder and no important, but Rename; a task chat of an agent no pin).
// No line with the name of the chat on top, no «Open as a block» (15.12.2026). «Open in new window» (В7.79) stands before
// the list only in the Chrome extension (not a surface, 25.11.2026: kept as it works there): `LexChatWindow.item` gives it
// nowhere else; elsewhere the window of a chat opens by a Cmd-click (Ctrl-click on Windows and Linux) and, in the Mac app,
// by dragging the line out.
//
// What an item does is the server's (supabase/migrations/chat_states.sql, `chat_act`): the order of
// the list, its groups, the pin, the dot and what is gone come back in the next answer of the list,
// the same on every device. This file only opens the menu and names the items.
//
// The look is the common menu of a held button (В7.8–В7.9, lex-send-later.js `menu`, plain): a card
// at the pointer of a right click, on a touch screen at the line after a hold of 480 ms; items 44 with an icon 16 — Pin
// or Unpin, Mark as read or Mark as unread, Archive or Unarchive where the list has its archive (2026-11-23,
// chat_archive.sql), Add to folder ›, Mark as important or Unmark important where a person writes (2026-11-17,
// important_chats.sql), Mute or Unmute (2026-11-25, chat_read_one.sql), Rename where the list has it, Delete chat in
// --danger. Nothing is dimmed; the line of the chat stands on --bg-hover while the menu is open. Delete chat asks first
// (the dialog В7.16, the window's own `confirm`).
//
// «Add to folder ›» (2026-12-01, the folders of «Messengers», webchat/wc-folders.js) is for a chat of a person, a group or
// an order: a card at its side with Gennady's folders, each a tick (a press puts the chat in or takes it out and the card
// stays), and «Create new folder». The page gives it (`folders`); the iPhone has the same (`ChatActions.folders`).
//
// Gives global.LexChatMenu:
//   ORDER               the names of the items in their order (the one list of В7.33)
//   items(o)            the items: o = { window, pinned, unread, archived, important, muted, act(name), mute(on),
//                       rename(), remove() }; muted true or false — Unmute or Mute (act 'mute' / 'unmute', or mute(on)
//                       where the line is not a chat: an agent), absent — the server has no Mute yet;
//                       window — the place of the chat (lex-chat-window.js): the key of its folder, its Cmd-click,
//                       «Open in new window» in the extension;
//                       Pin and Read only with act, Pin not with pinned null (the folder of an agent,
//                       an archived conversation); archived, important true or false — the list has the mark, absent — it has
//                       not; Delete chat only with remove
//   open(o)             the menu: o = { row, at: {x, y}, window, pinned, unread, archived, important, act,
//                       rename, remove, layer, onClose }
//   attach(row, get)    a right click, a hold on a touch screen and the key of the menu open it on
//                       this line, a Cmd/Ctrl-click and a drag open its window; get() → o of open() at
//                       the moment of the press, or null
//                       (kept on the line as `__lexChatMenu`: another drawing of the same chat — a row of «Your move» on
//                       the board — opens the same menu, lex-today.js rowMenu)
//   remove(o)           asks «Delete this chat?» and acts: o = { confirm, text, act } → Promise<boolean>
//   folders             null, or (key, row) → the item «Add to folder» of that chat, or null; key — the key of its row of
//                       lex_flow: the chatKey of a person or a group, 'profi:<order>'
(function (global) {
  'use strict';

  // The key of a chat of a person, a group or an order by its place (lex-chat-window.js); a chat of Lex or of an agent has none.
  function folderKey(p) {
    if (!p || p.agent) return null;
    if (p.kind === 'profi_message') return p.order ? `profi:${p.order}` : null;
    return p.kind === 'folder_message' && p.chatKey ? String(p.chatKey) : null;
  }
  function folderItem(o) {
    const key = typeof api.folders === 'function' ? folderKey(o.window) : null;
    if (!key) return null;
    try { return api.folders(key, o.row || null) || null; } catch (_) { return null; }
  }

  // The one list of the menu of a chat (В7.33, «Пункты по порядку»; the iPhone's `ChatMenuItem.order`).
  const ORDER = Object.freeze(['pin', 'read', 'archive', 'folder', 'important', 'mute', 'rename', 'delete']);

  // Each item of ORDER for this chat, or null where the chat has no such thing.
  const MAKE = {
    // A list without a pin of its own (the folder of an agent, an archived conversation) gives `pinned: null`.
    pin: (o, acts) => (!acts || o.pinned === null ? null : o.pinned
      ? { label: 'Unpin', icon: 'pinOff', run: () => o.act('unpin') }
      : { label: 'Pin', icon: 'pin', run: () => o.act('pin') }),
    read: (o, acts) => (!acts ? null : o.unread
      ? { label: 'Mark as read', icon: 'read', run: () => o.act('read') }
      : { label: 'Mark as unread', icon: 'unread', run: () => o.act('unread') }),
    // Archive (chat_archive.sql); an archived chat — Unarchive.
    archive: (o, acts) => (!acts || typeof o.archived !== 'boolean' ? null : o.archived
      ? { label: 'Unarchive', icon: 'unarchive', run: () => o.act('unarchive') }
      : { label: 'Archive', icon: 'archive', run: () => o.act('archive') }),
    folder: (o, acts) => (acts ? folderItem(o) : null),
    important: (o, acts) => (!acts || typeof o.important !== 'boolean' ? null : o.important
      ? { label: 'Unmark important', icon: 'bellOff', run: () => o.act('unimportant') }
      : { label: 'Mark as important', icon: 'bell', run: () => o.act('important') }),
    // Mute (2026-11-25, chat_read_one.sql): the chat's own position Off — no banner, no number, no dot; Unmute gives it
    // back to the levels above (the agent or the folder, then the kind). Any chat whose server says muted or not.
    mute: (o, acts) => {
      if (typeof o.muted !== 'boolean' || !(acts || typeof o.mute === 'function')) return null;
      const on = !o.muted;
      const run = () => (typeof o.mute === 'function' ? o.mute(on) : o.act(on ? 'mute' : 'unmute'));
      return o.muted ? { label: 'Unmute', icon: 'bell', run } : { label: 'Mute', icon: 'bellOff', run };
    },
    rename: (o) => (typeof o.rename === 'function' ? { label: 'Rename', icon: 'pencil', run: () => o.rename() } : null),
    delete: (o) => (typeof o.remove === 'function' ? { label: 'Delete chat', icon: 'trash', danger: true, run: () => o.remove() } : null),
  };

  function items(o) {
    const acts = typeof o.act === 'function';
    const win = o.window && global.LexChatWindow ? global.LexChatWindow.item(o.window) : null;
    return (win ? [win] : []).concat(ORDER.map((name) => MAKE[name](o, acts)).filter(Boolean));
  }

  function open(o) {
    if (!o || !o.row || !global.LexSendLater) return null;
    const list = items(o);
    if (!list.length) return null;
    const r = o.row.getBoundingClientRect();
    return global.LexSendLater.menu({
      plain: true,
      anchor: o.row,
      lit: o.row,
      align: 'left',
      // A hold or the key of the menu: under the line, at its start.
      at: o.at || { x: r.left + 16, y: r.bottom - 6 },
      items: list,
      // The windows of the extension stand over the page: the menu goes into their layer.
      layer: o.layer || null,
      onClose: o.onClose,
    });
  }

  // A right click with a mouse; a hold with a finger (the page on a touch screen has no right
  // button). A browser that also sends a right click after a hold does not open the menu twice.
  // The menu is the line's newest drawing (19.12.2026, Gennady: Unpin on Юля did nothing — the list drawn again kept this
  // node in place for another chat, LexBlocks.putRows, and the right click still opened the menu of the chat that stood
  // there before: Ирек was unpinned). A kept node takes `__lexChatMenu` of the fresh drawing, so every press reads it then.
  function attach(row, get) {
    if (!row || typeof get !== 'function') return;
    row.__lexChatMenu = get;
    let finger = false;
    const now = () => (typeof row.__lexChatMenu === 'function' ? row.__lexChatMenu : get)();
    const show = (at) => {
      const o = now();
      if (o) open({ ...o, row, at });
    };
    row.addEventListener('pointerdown', (e) => { finger = e.pointerType === 'touch' || e.pointerType === 'pen'; }, true);
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (finger) return;
      show({ x: e.clientX, y: e.clientY });
    });
    if (global.LexLongPress) {
      global.LexLongPress.attach(row, (e) => show(e && e.clientX != null ? { x: e.clientX, y: e.clientY } : null),
        { when: () => finger });
    }
    row.addEventListener('keydown', (e) => {
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        e.preventDefault();
        show(null);
      }
    });
    if (global.LexChatWindow) global.LexChatWindow.wire(row, () => { const o = now(); return (o && o.window) || null; });
  }

  // Delete chat asks first; the text says what goes and what stays.
  async function remove(o) {
    const ok = typeof o.confirm === 'function'
      ? await o.confirm('Delete this chat?', o.text || '', { okText: 'Delete', danger: true })
      : false;
    if (ok) await o.act('delete');
    return !!ok;
  }

  const api = { ORDER, items, open, attach, remove, folders: null };
  global.LexChatMenu = api;
})(typeof self !== 'undefined' ? self : globalThis);
