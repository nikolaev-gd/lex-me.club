// wc-messenger.js — the blocks of lists of chats on the boards of the main page (zahod 4 of docs/PLAN-HOME-BLOCKS.md,
// decision 7; docs/spec/20-chat.md, «Плитки списков и папок чатов»; ios/Lex/STANDARD.md В7.102). The page and the Mac app.
//
// Three blocks draw the one list of the chats the server gives Flow (`lex_flow`, supabase/migrations/flow_feed.sql), read
// here on its own while such a block stands on the screen (the copy first, lex-reads.js), and followed by the same
// signals Flow follows:
//   messenger   «Messengers» — the chats of the people from every messenger, tabs on top: All and each messenger that
//               has a chat — Telegram, WhatsApp, Max (`line.channel`) and Profi.ru (`line.source` 'profi'). The tab
//               picked is this window's, by the block.
//   pinned      «Pinned» — the pinned chats of the people.
//   agentchats  «Agent chats» — the task chats of the agents.
// A line is the line of its own section (lex-flow.js line, agentLine), the same press as in Flow; a press opens its chat
// INSIDE the block (wc-board-chat.js: the window's one thread and one field move in): a line of a person carries its ref
// for that (`data-board-row`, `__boardRef`) and can be pulled out onto the board as a chat block; a task chat only opens
// inside (`data-board-open`).
//
// The size changes what a block says, never its scale (LexBoard.sizeOf): a strip — the head with the number of the chats
// with something unread; small — that number big and the faces; medium — the tabs and the lines that fit; large — the
// tabs and every line, scrolling inside. «Messengers» and «Agent chats» six twelfths wide or more and large (or on the
// whole board) are WIDE: the list on the left, the chat open on the right, as Telegram on a computer; the chat pane
// without a chat says «Pick a chat on the left.». Narrower — the list, and a chat opens inside the block with ‹.
//
// create(d) — d:
//   read(name, args, show)  the window's way of reading, the copy first (lex-reads.js)
//   signals                 the channel of the database's signals
//   line(c)                 the line of a chat of a person (lex-flow.js line), or null
//   agentLine(r)            the line of a task chat (lex-flow.js agentLine), or null
//   tabs(o)                 the common tabs (WcUI.tabs, В7.27)
//   onChange()              what the blocks show changed: the board draws them again
//   rowOf(r)                any other row as Flow draws it (lex-flow.js rowOf: a chat of Lex, «New orders», «Questions»)
//   rpc(name, args)         a read with no copy (the archive: lex_flow_archived)
//   chips()                 the people's sections with a chip: [{ id, title }]
//   onNew()                 «New chat» of the list «Chats»
// The kinds «Chats» (lexchats — the chats of Lex, 29.11.2026) and «folder» (a tile of a folder: its `ref.folder` — FOLDERS
// or a chip of a section) draw the same way; the archive is read while a tile of it stands on the screen.
// gives: KINDS, setActive(on), wide(kind, dims), block(kind, id, dims, { picked }), pane(kind, id, dims, { picked }),
// answer.
(function (global) {
  'use strict';

  const KINDS = Object.freeze({ messenger: 'Messengers', pinned: 'Pinned', agentchats: 'Agent chats', lexchats: 'Chats', folder: 'Chats' });
  // The folders a tile of the board can be (29.11.2026, Gennady: «всё, где есть единица и всё, что выше этой единицы,
  // можно вытаскивать в отдельные блоки»): every chat, what waits for him, the chats of Lex, the archive, a messenger, and
  // the people's sections with a chip (their id — the chip's, lex-flow.js chips).
  const FOLDERS = Object.freeze({ all: 'All chats', waiting: 'Your move', lex: 'Chats', archive: 'Archive',
    telegram: 'Telegram', whatsapp: 'WhatsApp', max: 'Max', profi: 'Profi.ru' });
  const CHANNELS = new Set(['telegram', 'whatsapp', 'max', 'profi']);
  const EVENTS = ['profi', 'folders', 'unread', 'chats', 'agent_screen'];
  // The tabs of «Messengers»: All and the messengers, in this order; a messenger with no chat has no tab.
  const TABS = [
    { id: 'all', label: 'All' }, { id: 'telegram', label: 'Telegram' }, { id: 'whatsapp', label: 'WhatsApp' },
    { id: 'max', label: 'Max' }, { id: 'profi', label: 'Profi.ru' },
  ];
  const WIDE_W = 8;      // of the 16 columns of the board (lex-board.js)
  const HEAD = 44;
  const TABS_H = 52;
  const LINE = 68;
  const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const textOf = (v) => { try { return JSON.stringify(v); } catch (_) { return null; } };
  const valid = (v) => !!v && typeof v === 'object' && Array.isArray(v.rows);

  // The messenger of a chat of a person: Profi.ru by its source, the rest by the channel of the chat.
  function channelOf(r) {
    const l = r && r.line;
    if (!l) return '';
    if (l.source === 'profi' || l.order) return 'profi';
    return String(l.channel || '').toLowerCase();
  }
  const isPerson = (r) => !!(r && r.kind === 'person' && r.line && !r.archived && !(r.line && r.line.archived));
  // The rows of a block: its kind, then the tab.
  const inFilter = (r, f) => Array.isArray(r.filters) && r.filters.includes(f);
  function rowsOf(kind, rows, tab, folder) {
    const list = Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : [];
    if (kind === 'agentchats') return list.filter((r) => r.kind === 'agent' && !r.archived);
    if (kind === 'lexchats') return list.filter((r) => r.kind === 'lex' && !r.archived);
    if (kind === 'folder') {
      const f = String(folder || 'all');
      if (f === 'archive') return list;
      const live = list.filter((r) => !r.archived);
      if (f === 'all') return live;
      if (f === 'lex') return live.filter((r) => r.kind === 'lex');
      if (CHANNELS.has(f)) return live.filter((r) => isPerson(r) && channelOf(r) === f);
      return live.filter((r) => inFilter(r, f));
    }
    if (kind === 'pinned') return list.filter((r) => isPerson(r) && (r.pinned || r.line.pinned));
    const people = list.filter(isPerson);
    return !tab || tab === 'all' ? people : people.filter((r) => channelOf(r) === tab);
  }
  // The tabs a list of people has: All and the messengers that have a chat in it.
  function tabsOf(rows) {
    const have = new Set((Array.isArray(rows) ? rows : []).filter(isPerson).map(channelOf));
    return TABS.filter((t) => t.id === 'all' || have.has(t.id));
  }
  // Something unread in a row now: the live numbers (LexSection.unread), the row's own until they came (as Flow counts).
  function unreadOf(r) {
    const S = global.LexSection;
    const u = (S && S.unread && S.unread()) || {};
    const known = Object.keys(u.chats || {}).length + Object.keys(u.orders || {}).length > 0;
    let n = null;
    if (r.kind === 'person' && r.line) n = r.line.source === 'profi' ? (u.orders || {})[r.line.order] : (u.chats || {})[r.line.chatKey];
    else if (r.kind === 'agent') n = (u.chats || {})[r.key];
    if (!known) n = r.unread;
    return Math.max(0, Math.floor(Number(n) || 0));
  }
  const keyOf = (r) => (r.kind === 'agent' ? String(r.key || '') : String((r.line && (r.line.chatKey || (r.line.order ? `__lex_profi__${r.line.order}` : ''))) || r.key || ''));

  function create(d) {
    const S = global.LexSection;
    const LB = global.LexBoard;
    const make = (tag, cls, text) => S.make(tag, cls, text);
    let answer = null;
    let drawn = '';
    let active = false;
    let reading = null;
    const picked = new Map();   // block id → the tab picked (this window's)

    function reload() {
      if (reading) return reading;
      reading = Promise.resolve(d.read('lex_flow', { p_filter: 'all' }, (v, isFresh) => {
        if (!valid(v)) return;
        if (!isFresh && answer) return;
        const t = textOf(v);
        if (t !== null && t === drawn) return;
        answer = v;
        drawn = t;
        if (d.onChange) d.onChange();
      })).catch((e) => { console.warn('[messenger] read:', e && e.message); throw e; })
        .finally(() => { reading = null; });
      if (archiveWanted) readArchive();
      return reading;
    }
    // The archive (lex_flow_archived): read when a tile of it is drawn, and again with every read of the list.
    let archived = null;
    let archiveWanted = false;
    let archiveReading = null;
    function readArchive() {
      if (archiveReading || !d.rpc) return archiveReading;
      archiveReading = Promise.resolve(d.rpc('lex_flow_archived', { p_filter: 'all' })).then((v) => {
        const rows = v && Array.isArray(v.rows) ? v.rows : [];
        const before = textOf(archived);
        archived = rows;
        if (textOf(archived) !== before && d.onChange) d.onChange();
      }).catch((e) => console.warn('[messenger] archive:', e && e.message)).finally(() => { archiveReading = null; });
      return archiveReading;
    }
    // The frame of a section is the watch: a signal of a source — a look; a failed look is tried again by its ladder.
    const frame = S.createFrame({ title: 'Messengers', signals: d.signals, events: EVENTS, check: () => reload() });

    const wide = (kind, dims) => kind !== 'pinned' && kind !== 'lexchats' && !!dims && (dims.full || (dims.w >= WIDE_W && dims.size === 'L'));
    const rowsNow = () => (answer && Array.isArray(answer.rows) ? answer.rows : []);
    const folderOf = (o) => String((o && o.ref && o.ref.folder) || 'all');
    function rowsFor(kind, o) {
      if (kind === 'folder' && folderOf(o) === 'archive') {
        if (!archiveWanted) { archiveWanted = true; readArchive(); }
        return archived || [];
      }
      return rowsNow();
    }
    function titleOf(kind, o) {
      if (kind !== 'folder') return KINDS[kind];
      const f = folderOf(o);
      if (FOLDERS[f]) return FOLDERS[f];
      const chip = (d.chips ? d.chips() : []).find((c) => c && c.id === f);
      return chip ? chip.title : 'Chats';
    }
    function tabNow(kind, id) {
      if (kind !== 'messenger') return 'all';
      const t = picked.get(id) || 'all';
      return tabsOf(rowsNow()).some((x) => x.id === t) ? t : 'all';
    }
    // The line of a row, by the part that draws it in Flow; a person's carries its ref (a press opens it inside the block,
    // a pull takes it onto the board), a task chat — only the press.
    function lineOf(r, open) {
      try {
        if (r.kind !== 'agent' && r.kind !== 'person') {
          const n = d.rowOf ? d.rowOf(r) : null;
          if (n && r.kind === 'lex') { n.dataset.boardOpen = '1'; n.__boardRef = { chatKey: String(r.key), title: oneLine(r.title) || 'Chat', kind: 'lex' }; }
          if (n) n.classList.toggle('is-picked', !!open && open === String(r.key));
          return n;
        }
        if (r.kind === 'agent') {
          const n = d.agentLine ? d.agentLine(r) : null;
          if (n) { n.dataset.boardOpen = '1'; n.__boardRef = { chatKey: String(r.key), title: oneLine(r.title) || 'Agent', kind: 'agent' }; }
          if (n) n.classList.toggle('is-picked', !!open && open === String(r.key));
          return n;
        }
        const n = d.line ? d.line(r.line) : null;
        const ref = n && LB ? LB.chatRef(r.line) : null;
        if (ref) { n.dataset.boardRow = '1'; n.__boardRef = ref; }
        if (n) n.classList.toggle('is-picked', !!open && open === keyOf(r));
        return n;
      } catch (e) {
        console.warn('[messenger] line:', r && r.kind, e && e.message);
        return null;
      }
    }
    function head(kind, rows, o) {
      const h = make('div', 'lex-today-head');
      h.appendChild(make('h3', 'lex-today-title', titleOf(kind, o)));
      const n = rows.filter((r) => unreadOf(r) > 0).length;
      if (n) h.appendChild(make('span', 'lex-today-count', `${n} unread`));
      // «Chats» (the chats of Lex): «New chat», as in Claude and ChatGPT.
      if ((kind === 'lexchats' || (kind === 'folder' && folderOf(o) === 'lex')) && d.onNew) {
        const b = S.iconButton('lex-section-icon lex-board-new', '', 'New chat', () => d.onNew());
        b.appendChild(S.markSvg(S.RAIL_MARKS.pencil, 18, 1.8));
        h.appendChild(b);
      }
      return h;
    }
    function tabsRow(kind, id) {
      if (kind !== 'messenger' || !d.tabs) return null;
      const items = tabsOf(rowsNow());
      if (items.length < 2) return null;
      const box = make('div', 'lex-board-list-tabs');
      box.appendChild(d.tabs({
        label: 'Messengers', items, selected: tabNow(kind, id),
        onSelect: (t) => { picked.set(id, t); if (d.onChange) d.onChange(); },
      }));
      return box;
    }
    const emptyWords = (kind, o) => (kind === 'agentchats' ? 'No chats of the agents.' : kind === 'pinned' ? 'No pinned chats.'
      : kind === 'folder' && folderOf(o) === 'archive' ? 'Nothing archived.' : 'No chats here.');
    // The list: its head, its tabs and its lines (`room` — how many lines fit; Infinity — every one, scrolling inside).
    function listParts(kind, id, room, o) {
      const all = rowsOf(kind, rowsFor(kind, o), 'all', folderOf(o));
      const rows = rowsOf(kind, rowsFor(kind, o), tabNow(kind, id), folderOf(o));
      const parts = [head(kind, all, o)];
      const tabs = tabsRow(kind, id);
      if (tabs) parts.push(tabs);
      const box = make('div', 'lex-section-list lex-board-list-rows');
      box.dataset.boardScroll = '1';
      const open = o && o.picked ? String(o.picked) : null;
      rows.slice(0, room).forEach((r) => { const n = lineOf(r, open); if (n) box.appendChild(n); });
      if (!box.childElementCount) box.appendChild(make('div', 'lex-today-empty', answer ? emptyWords(kind, o) : ''));
      parts.push(box);
      return parts;
    }
    function pane(kind, id, dims, o) {
      const p = make('div', 'lex-board-pane-list');
      p.append(...listParts(kind, id, Infinity, o));
      return p;
    }
    function block(kind, id, dims, o) {
      if (!KINDS[kind]) return null;
      const all = rowsOf(kind, rowsFor(kind, o), 'all', folderOf(o));
      const card = make('section', 'lex-today lex-board-list');
      card.setAttribute('aria-label', titleOf(kind, o));
      card.dataset.kind = kind;
      if (dims.size === 'icon') {
        // One cell: the mark of chats and how many have something unread.
        card.classList.add('lex-board-icon');
        const h = make('div', 'lex-today-head lex-board-icon-head');
        h.title = titleOf(kind, o);
        h.appendChild(S.sectionFace(kind === 'agentchats' ? 'agents' : 'questions', { size: 36 }));
        const n = all.filter((r) => unreadOf(r) > 0).length;
        if (n) h.appendChild(make('span', 'lex-board-icon-count', n > 99 ? '99+' : String(n)));
        card.appendChild(h);
        return card;
      }
      if (dims.size === 'S') {
        card.appendChild(head(kind, all, o));
        const waiting = all.filter((r) => unreadOf(r) > 0);
        const M = global.LexMessage;
        const face = (r) => {
          try {
            if (r.kind === 'agent') return S.agentFace((r.agent && r.agent.key) || (r.face && r.face.agent) || '', { size: 40 });
            return M ? M.avatar((r.face && r.face.letter) || r.title || '', { size: 40 }) : null;
          } catch (_) { return null; }
        };
        const box = make('div', 'lex-board-big');
        box.appendChild(make('span', 'lex-board-num', String(waiting.length || all.length)));
        const f = make('span', 'lex-board-faces');
        (waiting.length ? waiting : all).slice(0, 4).map(face).forEach((x) => { if (x) f.appendChild(x); });
        box.appendChild(f);
        box.appendChild(make('span', 'lex-board-line', waiting.length ? 'unread' : (all.length ? 'chats' : emptyWords(kind, o))));
        card.appendChild(box);
        return card;
      }
      if (wide(kind, dims)) {
        card.classList.add('is-split');
        const chat = make('div', 'lex-board-pane-chat');
        chat.appendChild(make('div', 'lex-board-pane-empty', kind === 'agentchats' ? 'Pick a chat of an agent on the left.' : 'Pick a chat on the left.'));
        card.append(pane(kind, id, dims, o), chat);
        return card;
      }
      const tabsH = kind === 'messenger' && tabsOf(rowsNow()).length > 1 ? TABS_H : 0;
      const room = dims.size === 'M' ? Math.max(1, Math.floor((dims.height - HEAD - tabsH - 2) / LINE)) : Infinity;
      card.append(...listParts(kind, id, room, o));
      return card;
    }

    return {
      KINDS,
      // A block of these stands on the screen: the list is read and follows the server; off — it stops following.
      setActive(on) {
        on = !!on;
        if (active === on) return;
        active = on;
        if (on) { frame.watch(); reload().catch(() => frame.lookNow()); } else frame.unwatch();
      },
      wide,
      block,
      pane,
      get answer() { return answer; },
    };
  }

  global.WcMessenger = { create, KINDS, FOLDERS, TABS, channelOf, rowsOf, tabsOf };
})(typeof window !== 'undefined' ? window : globalThis);
