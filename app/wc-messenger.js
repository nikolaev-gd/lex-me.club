// wc-messenger.js — the blocks of lists of chats on the boards of the main page (zahod 4 of docs/PLAN-HOME-BLOCKS.md,
// decision 7; docs/spec/20-chat.md, «Плитки списков и папок чатов»; ios/Lex/STANDARD.md В7.102). The page and the Mac app.
//
// Three blocks draw the one list of the chats the server gives Flow (`lex_flow`, supabase/migrations/flow_feed.sql). Since
// 29.11.2026 the page reads it once: Flow's part owns the read and its signals (lex-flow.js `feed`), and these blocks take
// its answer while one of them stands on the screen (d.feed); without a feed they read it on their own as before (the copy
// first, lex-reads.js), followed by the same signals Flow follows:
//   messenger   «Messengers» — the chats of the people from every messenger, tabs on top: All and each messenger that
//               has a chat — Telegram, WhatsApp, Max (`line.channel`) and Profi.ru (`line.source` 'profi'). The tab
//               picked is this window's, by the block. Since 01.12.2026 the row is the account's (d.folders, webchat/wc-folders.js):
//               its order, the built-in tabs he keeps, the folders he made (`own:<n>`), «+»; a server before it — the row of old.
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
// without a chat open shows the top chat of «Your move» (else the first row) as a chat tile not open does — its line,
// its last messages as bubbles and the field (LexTiles.peek), read only, nothing marked read (d.turnsOf); a press on the
// line or the field opens it inside the block. Only with no row at
// all it says «Pick a chat on the left.». Narrower — the list, and a chat opens inside the block with ‹.
//
// create(d) — d:
//   read(name, args, show)  the window's way of reading, the copy first (lex-reads.js)
//   signals                 the channel of the database's signals
//   line(c)                 the line of a chat of a person (lex-flow.js line), or null
//   agentLine(r)            the line of a task chat (lex-flow.js agentLine), or null
//   tabs(o)                 the common tabs (WcUI.tabs, В7.27)
//   folders, ui             the row of «Messengers» and the folders of the account (WcFolders.create, WcFolders.ui), or nothing
//   onChange()              what the blocks show changed: the board draws them again
//   rowOf(r)                any other row as Flow draws it (lex-flow.js rowOf: a chat of Lex, «New orders», «Questions»)
//   rpc(name, args)         a read with no copy (the archive: lex_flow_archived)
//   chips()                 the people's sections with a chip: [{ id, title }]
//   onNew()                 «New chat» of the list «Chats»
//   openTile(id)            open the tile on the whole board (LexToday focus) → true when it opened there
//   feed                    the one read of lex_flow on the page (lex-flow.js feed: want(who, on), answer, onAnswer(fn)),
//                           or nothing — then the blocks read and follow on their own (read, signals)
//   kept                    { take(id), write(id, v) } — the tab picked in a small Messengers, over a reload
//   turnsOf(ref)            → Promise of the last turns of a chat (folder_item / profi_item, read only, nothing taken), or
//                           null: the chat pane of a wide block with no chat open shows them (read again after PREVIEW_MS)
//   space()                 the space on the screen: every tile of «Messengers» has its own search, by `<space>|<id>`
//   search                  the search in the head of «Messengers» (lex-search.js, В7.116), or nothing: { ask(q, cursor,
//                           signal) → the answer of lex_search, recent() → the keys of the chats opened last, opened(key),
//                           pick(id, ref, found) a row pressed — found: { key, uid, talk, words } of a message, or null —,
//                           changed(slot, words) the words changed or it closed (null), keep { take(slot), write(slot, v) } }
//   rev()                   a number that changes when the lines change without the answer (names of conversations
//                           filled in later, lex-flow.js titlesRev)
// The kinds «Chats» (lexchats — the chats of Lex, 29.11.2026) and «folder» (a tile of a folder: its `ref.folder` — FOLDERS,
// `own:<n>` — a folder he made, one of another account or deleted is not drawn (gone); or `tab:<id>` — the tab of a people's section with that id, the rows of Flow's chip of it, named as the chip is now;
// a bare chip id is read as before) draw the same way; the archive is read while a tile of it stands on the screen.
// gives: KINDS, setActive(on), wide(kind, dims), block(kind, id, dims, { picked, ref }), pane(kind, id, dims, { picked, ref }),
// sig(kind, id, o) — a short string that changes exactly when block() would draw something else for the same dims (the
// board keeps a tile whose sig did not change), patch(host, kind, id, dims, o) — the list drawn into host once and then
// patched in place, a row whose data did not change keeps its node (the list «Chats» beside the rail), answer.
(function (global) {
  'use strict';

  const KINDS = Object.freeze({ messenger: 'Messengers', pinned: 'Pinned', agentchats: 'Agent chats', lexchats: 'Chats', folder: 'Chats' });
  // The folders a tile of the board can be (29.11.2026, Gennady: «всё, где есть единица и всё, что выше этой единицы,
  // можно вытаскивать в отдельные блоки»): every chat, what waits for him, the chats of Lex, the archive, a messenger, and
  // the people's sections with a chip (their id — the chip's, lex-flow.js chips).
  const FOLDERS = Object.freeze({ all: 'All chats', waiting: 'Your move', lex: 'Chats', archive: 'Archive',
    telegram: 'Telegram', whatsapp: 'WhatsApp', max: 'Max', profi: 'Profi.ru' });
  const isOwn = (id) => /^own:/.test(String(id || ''));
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
  const RECENT = 6;           // the chats an empty search shows
  const PREVIEW_MS = 60000;   // the last messages of the chat a wide block shows with no chat open are read again after this
  // The words shown, in one line and without a Profi.ru order number (lex-agent-words.js, one rule for every screen).
  const oneLine = (s) => (global.LexAgentWords ? global.LexAgentWords.shown(s || '') : String(s || '').replace(/\s+/g, ' ').trim());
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
  // The key a folder of his has a chat by: the key of its row of lex_flow (an archived one's too).
  const memberKey = (r) => { const l = r && r.line; return !l ? '' : l.source === 'profi' || l.order ? `profi:${l.order}` : String(l.chatKey || ''); };
  // own(id) → the keys of a folder he made (a Set), or null.
  function rowsOf(kind, rows, tab, folder, own) {
    const inOwn = (f) => { const keys = own ? own(f) : null; return (r) => !!keys && keys.has(memberKey(r)); };
    const list = Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : [];
    if (kind === 'agentchats') return list.filter((r) => r.kind === 'agent' && !r.archived);
    if (kind === 'lexchats') return list.filter((r) => r.kind === 'lex' && !r.archived);
    if (kind === 'folder') {
      const f = String(folder || 'all');
      if (f === 'archive') return list;
      const live = list.filter((r) => !r.archived);
      if (f === 'all') return live;
      if (f === 'lex') return live.filter((r) => r.kind === 'lex');
      if (isOwn(f)) return live.filter(isPerson).filter(inOwn(f));
      // The tab of a people's section (`tab:profi` — a section whose id is 'profi' and whose name is the person's, e.g.
      // «Clients»): Flow's chip of it, never the messenger of the same word.
      if (f.startsWith('tab:')) return live.filter((r) => inFilter(r, f.slice(4)));
      if (CHANNELS.has(f)) return live.filter((r) => isPerson(r) && channelOf(r) === f);
      return live.filter((r) => inFilter(r, f));
    }
    if (kind === 'pinned') return list.filter((r) => isPerson(r) && (r.pinned || r.line.pinned));
    const people = list.filter(isPerson);
    if (!tab || tab === 'all') return people;
    if (isOwn(tab)) return people.filter(inOwn(tab));
    if (tab.startsWith('tab:')) return people.filter((r) => inFilter(r, tab.slice(4)));
    return people.filter((r) => channelOf(r) === tab);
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
  // The key a press compares with the chat open (`picked`): a chat of Lex and a task chat by the row's key.
  const openKeyOf = (r) => (r.kind === 'person' ? keyOf(r) : String(r.key || ''));
  // A short hash of a text (FNV-1a, 32 bits): sig() stays short however long the list is.
  function hash(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36);
  }
  // The row of «Your move» on top, else the first row: what the chat pane of a wide block shows with no chat open.
  const topOf = (rows) => rows.find((r) => inFilter(r, 'waiting') && r.waiting) || rows[0] || null;

  function create(d0) {
    // Who else draws the rows (the screens «Archived» and «Waiting» of a list, screenRows): told with the board.
    const screens = new Set();
    const d = Object.assign({}, d0, { onChange: () => { if (d0.onChange) d0.onChange(); for (const x of [...screens]) x.fn(); } });
    const S = global.LexSection;
    const LB = global.LexBoard;
    const make = (tag, cls, text) => S.make(tag, cls, text);
    let answer = null;
    let drawn = '';
    let active = false;
    let reading = null;
    const F = d.folders || null;
    const picked = new Map();   // block id → the tab picked (this window's)
    const fresh = new Map();    // slot → the folder just made there, till the server has given its id
    const tabKept = new Set();  // the blocks whose tab kept on this device is read

    // An answer of lex_flow: taken when it differs from the one drawn.
    function take(v) {
      if (!valid(v)) return false;
      const t = textOf(v);
      if (t !== null && t === drawn) return false;
      answer = v;
      drawn = t;
      if (d.onChange) d.onChange();
      return true;
    }
    const feed = d.feed || null;
    // With the feed: its answer, at every new one; the archive is read again with each while a tile of it is drawn.
    if (feed) {
      feed.onAnswer((v) => {
        if (!active) return;
        take(v);
        if (archiveWanted) readArchive();
      });
    }
    function reload() {
      if (feed) return Promise.resolve(feed.answer);
      if (reading) return reading;
      reading = Promise.resolve(d.read('lex_flow', { p_filter: 'all' }, (v, isFresh) => {
        if (!valid(v)) return;
        if (F) F.take(v.messengers, isFresh);
        if (!isFresh && answer) return;
        take(v);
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
        if (textOf(archived) === before) return;
        if (d.ui) d.ui.changed();
        if (d.onChange) d.onChange();
      }).catch((e) => console.warn('[messenger] archive:', e && e.message)).finally(() => { archiveReading = null; });
      return archiveReading;
    }
    // Without a feed, the frame of a section is the watch: a signal of a source — a look; a failed look is tried again by
    // its ladder. With the feed, Flow's part follows the signals for these blocks.
    const frame = feed ? null : S.createFrame({ title: 'Messengers', signals: d.signals, events: EVENTS, check: () => reload() });

    // Room for the list and the chat beside it: two levels by the designer's one rule (LexBoard.levels: 260·(k−1) + 320 ≤
    // the width of the tile), any size by cells; without the board, eight of the sixteen columns.
    const twoFit = (dims) => (global.LexBoard && global.LexBoard.levels && dims.width > 0 ? global.LexBoard.levels(dims.width) >= 2 : dims.w >= WIDE_W);
    const wide = (kind, dims) => kind !== 'pinned' && kind !== 'lexchats' && !!dims && (dims.full || (dims.size === 'L' && twoFit(dims)));
    const rowsNow = () => (answer && Array.isArray(answer.rows) ? answer.rows : []);
    const ownKeys = (id) => (F ? F.keysOf(id) : null);
    const rowsIn = (kind, rows, tab, folder) => rowsOf(kind, rows, tab, folder, ownKeys);
    // The tabs of «Messengers»: All and the row of the account; a server before it — All and the messengers with a chat.
    const tabsNow = () => (F && F.known ? [{ id: 'all', label: 'All' }].concat(F.row.map((t) => ({ id: t.id, label: t.title }))) : tabsOf(rowsNow()));
    // A folder of his the server said is not there: its tile is not drawn. Not known yet — it keeps its place, empty.
    const gone = (folder) => isOwn(folder) && !!F && F.gone(folder);
    const unknown = (folder) => isOwn(folder) && !(F && F.has(folder));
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
      const tab = f.startsWith('tab:') ? f.slice(4) : null;
      if (!tab && FOLDERS[f]) return FOLDERS[f];
      // A tab of a people's section: the chip's name now (a section renamed renames its tile), else the name it was put with.
      if (isOwn(f)) return (F && F.titleOf(f)) || oneLine(o && o.ref && o.ref.title) || '';
      const chip = (d.chips ? d.chips() : []).find((c) => c && c.id === (tab || f));
      return chip ? chip.title : oneLine(o && o.ref && o.ref.title) || 'Chats';
    }
    // The tab of «Messengers»: this window's for the block, or the group a unit gives (o.tab, wc-board-unit.js).
    function tabNow(kind, id, o) {
      if (kind !== 'messenger') return 'all';
      if (d.kept && !(o && o.tab) && !tabKept.has(id)) {
        const v = d.kept.take(id);
        if (v !== undefined) { tabKept.add(id); if (v && v.tab && !picked.has(id)) picked.set(id, String(v.tab)); }
      }
      const made = fresh.size ? fresh.get(slotOf(id, o)) : null;
      return tabIn(made || (o && o.tab) || picked.get(id) || 'all');
    }
    // A tab that is not in the row (a folder deleted, a tab taken off): All.
    function tabIn(tab) {
      const t = F ? F.real(tab) : tab;
      return tabsNow().some((x) => x.id === t) ? t : 'all';
    }
    // A tab picked in a tile: by its unit (its path), else this window's own.
    function pickTab(id, o, t) {
      fresh.delete(slotOf(id, o));
      if (o && o.onTab) { o.onTab(t); return; }
      picked.set(id, t);
      if (d.kept) d.kept.write(id, t === 'all' ? null : { tab: t });
      if (d.onChange) d.onChange();
    }
    // A folder just made is picked at once, by its own id once the server has given it (nothing keeps the id it has till then).
    function pickNew(id, o, t) {
      if (!F || !F.isNew(t)) { pickTab(id, o, t); return; }
      const slot = slotOf(id, o);
      fresh.set(slot, t);
      F.whenReal(t, (real) => { if (fresh.get(slot) !== t) return; if (real) pickTab(id, o, real); else { fresh.delete(slot); if (d.onChange) d.onChange(); } });
      if (d.onChange) d.onChange();
    }
    // ── the search in the head of «Messengers» (lex-search.js; the server — lex_search, chat_search.sql) ──
    // One per tile (its slot), for as long as the window lives: its field and its results are put into whatever card the
    // tile is drawn as, never made anew.
    const searches = new Map();   // slot → { id, search, head, card, picked, taken, recent }
    const slotOf = (id, o) => (o && o.slot) || `${d.space ? d.space() : 'today'}|${id}`;
    const searchable = (kind, o) => kind === 'messenger' && !!d.search && !!global.LexSearch && !!global.LexNameMatch && !(o && o.preview);
    const SEARCH_LABEL = 'Search chats and messages';
    const atOf = (r) => Date.parse(r.at || '') || 0;
    const nameOf = (r) => oneLine((r.line && r.line.title) || r.title) || 'Chat';
    function chatItem(r) {
      return { id: `c-${keyOf(r)}`, key: keyOf(r), title: nameOf(r), marks: 'title', sig: `${textOf(r)}#${unreadOf(r)}`,
        ref: refOf(r), row: () => lineOf(r, null) };
    }
    function messageItem(m) {
      const key = String(m.chatKey || (m.line && m.line.chatKey) || '');
      const ref = m.line && LB ? LB.chatRef(m.line) : null;
      return { id: `m-${m.uid}`, key, title: oneLine(m.title), marks: 'piece', sig: textOf(m), piece: m.piece || [], ref,
        found: { key, uid: String(m.uid), talk: !!m.talk },
        row: () => {
          const n = global.LexSearch.messageRow(m);
          if (ref) { n.dataset.boardRow = '1'; n.__boardRef = ref; }
          return n;
        } };
    }
    // Every row of a person known here: the list's, then the archived ones once they are read.
    function peopleRows() {
      const seen = new Set();
      return rowsNow().filter(isPerson).concat((archived || []).filter((r) => r && r.kind === 'person' && r.line))
        .filter((r) => { const k = keyOf(r); return k && !seen.has(k) && seen.add(k); });
    }
    function searchOf(id, o) {
      const slot = slotOf(id, o);
      let x = searches.get(slot);
      if (x) return x;
      x = { id, slot, search: null, head: null, card: null, picked: null, taken: false, recent: [] };
      searches.set(slot, x);
      const M = global.LexNameMatch;
      x.search = global.LexSearch.create({
        label: SEARCH_LABEL,
        listClass: 'lex-board-list-rows',
        nothing: (q) => `No chat or message with “${q}”.`,
        // Recent: the chats opened last on this device, then the freshest ones; their order stands while it is shown.
        recent: (anew) => {
          const list = peopleRows();
          if (anew) {
            const fresh = list.slice().sort((a, b) => atOf(b) - atOf(a)).map(keyOf);
            const have = new Set(fresh);
            x.recent = [...new Set(d.search.recent().filter((k) => have.has(k)).concat(fresh))].slice(0, RECENT);
          }
          const by = new Map(list.map((r) => [keyOf(r), r]));
          return x.recent.map((k) => by.get(k)).filter(Boolean).map((r) => Object.assign(chatItem(r), { id: `r-${keyOf(r)}`, marks: '' }));
        },
        names: (q) => peopleRows().filter((r) => M.match(nameOf(r), q) || (r.line && r.line.client && M.match(r.line.client, q)))
          .sort((a, b) => atOf(b) - atOf(a)).map(chatItem),
        ask: (q, cursor, signal) => Promise.resolve(d.search.ask(q, cursor, signal)).then((v) => (v && typeof v === 'object' ? {
          // A chat the list has stands by its own row (its numbers are live there).
          chats: (Array.isArray(v.chats) ? v.chats : []).filter((r) => r && r.line).map((r) => peopleRows().find((y) => keyOf(y) === keyOf(r)) || r).map(chatItem),
          chatsTotal: v.chatsTotal, total: v.total, cursor: v.cursor || null,
          messages: (Array.isArray(v.messages) ? v.messages : []).map(messageItem),
        } : null)),
        isPicked: (item) => !!x.picked && x.picked === item.key && (item.found ? x.search.at === item.id : !x.search.at),
        onPick: (item) => {
          if (!item.ref) return;
          d.search.opened(item.key);
          d.search.pick(id, item.ref, item.found ? Object.assign({ words: x.search.words() }, item.found) : null);
        },
        inside: (n) => !!(x.card && n && x.card.contains(n)),
        held: (n) => !!(LB && LB.held && LB.held(n)),
        onChange: (s) => {
          if (d.search.keep) d.search.keep.write(slot, s.isOpen && s.query ? { q: s.query } : null);
          d.search.changed(slot, s.isOpen && s.at && s.query ? s.words() : null);
          if (!s.isOpen) x.asked = false;
          lay(x);
        },
      });
      // The head of the list in a tile (В7.116; Gennady 05.12.2026, the canvas «Поиск и вкладки над списком» — one row):
      // the tabs, the empty place, the circle of the search 28 at the right. The circle (or ⌘F) makes the row the field of
      // the search, the whole width; Escape or × — the tabs again (the search closes, wc-messenger lay). A list with no
      // tabs keeps the field standing.
      x.loupe = global.WcUI ? global.WcUI.iconBtn('search', 'Search', (e) => { if (e) e.stopPropagation(); x.asked = true; lay(x); x.search.focus(); }, 'lex-search-open') : null;
      x.head = make('div', 'lex-today-head lex-search-head');
      x.head.append(x.search.field, make('span', 'lex-board-head-fill'));
      if (x.loupe) x.head.appendChild(x.loupe);
      // ⌘F and the way back from a chat focus the field: it stands first.
      const focus0 = x.search.focus;
      x.search.focus = (all) => { x.asked = true; lay(x); focus0(all); };
      return x;
    }
    // The list or what is found in its place: the search never touches the rows of the list, they are hidden under it.
    // The head shows the field while the search is open or asked for (is-find), the tabs and the circle otherwise.
    function lay(x) {
      if (x.head) x.head.classList.toggle('is-find', !!x.asked || x.search.isOpen);
      if (!x.card) return;
      // The rows are hidden (display: none) while the search is open, and a hidden node loses its scroll: it is kept here
      // and given back when the search closes — the list stands as it was before (Gennady 07.12.2026).
      const was = x.card.classList.contains('is-search');
      if (was === x.search.isOpen) return;
      const rows = x.box && x.box.parentNode === x.card ? x.box : null;
      if (!was && rows && rows.scrollTop) x.rowsTop = rows.scrollTop;
      x.card.classList.toggle('is-search', x.search.isOpen);
      if (was && rows && x.rowsTop) { rows.scrollTop = x.rowsTop; x.rowsTop = 0; }
    }
    // The search stands in this card: its head first, its results last. The nodes are moved only when they stand elsewhere.
    function seat(x, card, box, picked) {
      x.card = card;
      x.box = box;
      x.picked = picked || null;
      if (card.firstChild !== x.head) card.insertBefore(x.head, card.firstChild);
      if (x.search.found.parentNode !== card || x.search.found.previousSibling !== box) box.after(x.search.found);
      x.search.found.dataset.boardScroll = '1';
      if (!x.taken && d.search.keep) {
        const v = d.search.keep.take(x.slot);
        if (v !== undefined) { x.taken = true; if (v && v.q) x.search.restore(v.q); }
      }
      lay(x);
      x.search.refresh();
    }
    // The line of a row, by the part that draws it in Flow; a person's carries its ref (a press opens it inside the block,
    // a pull takes it onto the board), a task chat — only the press.
    // A task chat of an agent, as the unit Agents names it (wc-board-unit.js agentCol): the chat's own name (`sub` of the
    // row — its title is the agent's), its agent with it. No agent known — the line of old (the window opens it).
    function agentRef(r) {
      const agent = String((r.agent && r.agent.key) || (r.face && r.face.agent) || '');
      const title = oneLine(r.sub) || oneLine(r.title) || 'Chat';
      return agent ? { kind: 'folder_message', chatKey: String(r.key), agent, title }
        : { kind: 'agent', chatKey: String(r.key), agent, title: oneLine(r.title) || 'Agent' };
    }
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
          // Its agent goes with it: a press opens the task chat live in the tile (wc-board-chat.js), as a notification does.
          if (n) { n.dataset.boardOpen = '1'; n.__boardRef = agentRef(r); }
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
      // «Messengers»: the field stands in the place of the name and of «N unread» (Gennady 01.12.2026; patch, seat); a
      // preview has a field that does nothing.
      if (kind === 'messenger' && o && o.preview && global.LexSearch) {
        const f = make('div', 'lex-today-head lex-search-head');
        f.append(global.LexSearch.still({ label: SEARCH_LABEL }), make('span', 'lex-board-head-fill'));
        return f;
      }
      return plainHead(kind, rows, o);
    }
    function plainHead(kind, rows, o) {
      const h = make('div', 'lex-today-head');
      // A unit names the level its own way (the group of Messengers, wc-board-unit.js): o.title.
      h.appendChild(make('h3', 'lex-today-title', (o && o.title) || titleOf(kind, o)));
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
    // The tabs of «Messengers» as the folders of Telegram (В7.27, «Вкладки папок»): each with how many of its chats have
    // something unread, and a messenger's tab pulled out is its own list — a folder tile 4×8, as a group row was (wave 4).
    // All has the number of them all (the field took the place of «N unread» in the head: Gennady 01.12.2026) and is not
    // pulled: it is this block itself.
    function tabItems() {
      return tabsNow().map((t) => ({
        id: t.id, label: t.label, unread: rowsIn('messenger', rowsNow(), t.id).filter((r) => unreadOf(r) > 0).length,
        pull: t.id === 'all' || (F && F.isNew(t.id)) ? null : { tile: { kind: 'folder', ref: { folder: t.id } }, list: true },
      }));
    }
    // The row: the common part (webchat/wc-tab-row.js), one node for the life of the card; `row.ask` — what it was drawn for last.
    function tabsRow(kind, id, o) {
      if (kind !== 'messenger' || !d.tabs || !global.WcTabRow || (o && o.noTabs)) return null;
      if (tabsNow().length < 2 && !(F && F.known)) return null;
      const box = make('div', 'lex-board-list-tabs');
      const st = { el: box, ask: o };
      const select = (t) => pickNew(id, st.ask, t);
      st.row = global.WcTabRow.create({
        tabs: d.tabs, label: 'Messengers', onSelect: select,
        onPlus: d.ui ? (b) => d.ui.plusMenu(b, select) : null,
        onMenu: (t, at) => d.ui.tabMenu(t, at, select),
        onMove: (t, after) => F.move(t, after),
        onIdle: () => { if (d.onChange) d.onChange(); },
      });
      box.__lexTab = select;
      box.appendChild(st.row.el);
      paintRow(st, id, o);
      return st;
    }
    function paintRow(st, id, o) {
      st.ask = o;
      st.row.update(tabItems(), tabNow('messenger', id, o), !!(F && F.known && d.ui));
    }
    // What the row is drawn by, as text.
    const rowText = (id, o) => `${F && F.known ? 1 : 0}|${tabItems().map((t) => `${t.id}~${t.label}#${t.unread || 0}`).join(',')}|${tabNow('messenger', id, o)}`;
    const emptyWords = (kind, o) => (kind === 'agentchats' ? 'No chats of the agents.' : kind === 'pinned' ? 'No pinned chats.'
      : kind === 'folder' && folderOf(o) === 'archive' ? 'Nothing archived.' : kind === 'folder' && unknown(folderOf(o)) ? '' : 'No chats here.');
    // A folder of his with no chat to show: «Add chats».
    function emptyOwn(kind, id, o) {
      const f = kind === 'folder' ? folderOf(o) : tabNow(kind, id, o);
      if (!answer || !isOwn(f) || !F || !F.folder(f)) return null;
      return { id: f, node: () => S.emptyState({ face: S.sectionFace('folder'), title: 'No chats here.',
        action: d.ui && !(o && o.preview) ? { label: 'Add chats', onClick: () => d.ui.dialog({ id: f }) } : null }) };
    }
    // The list: its head, its tabs and its lines (`room` — how many lines fit; Infinity — every one, scrolling inside).
    function listParts(kind, id, room, o) {
      const all = rowsIn(kind, rowsFor(kind, o), 'all', folderOf(o));
      const rows = rowsIn(kind, rowsFor(kind, o), tabNow(kind, id, o), folderOf(o));
      const parts = [head(kind, all, o)];
      const tabs = tabsRow(kind, id, o);
      if (tabs) parts.push(tabs.el);
      const box = make('div', 'lex-section-list lex-board-list-rows');
      box.dataset.boardScroll = '1';
      const open = o && o.picked ? String(o.picked) : null;
      rows.slice(0, room).forEach((r) => { const n = lineOf(r, open); if (n) box.appendChild(n); });
      const own = emptyOwn(kind, id, o);
      if (!box.childElementCount) box.appendChild(own ? own.node() : make('div', 'lex-today-empty', answer ? emptyWords(kind, o) : ''));
      parts.push(box);
      return parts;
    }
    function pane(kind, id, dims, o) {
      const p = make('div', 'lex-board-pane-list');
      p.append(...listParts(kind, id, Infinity, o));
      return p;
    }
    // A press on a small list (one cell, 2×2) opens it on the whole board (its rows and its chat there); its own
    // buttons keep their press. Before 29.11.2026 these tiles had no press at all (the live pass, today-18…24).
    function openWhole(card, id) {
      if (!d.openTile) return;
      card.classList.add('is-open');
      card.addEventListener('click', (e) => {
        if (e.target.closest && e.target.closest('button, a, input, [role="button"]')) return;
        d.openTile(id);
      });
    }
    function block(kind, id, dims, o) {
      if (!KINDS[kind]) return null;
      const all = rowsIn(kind, rowsFor(kind, o), 'all', folderOf(o));
      const card = make('section', 'lex-today lex-board-list');
      card.setAttribute('aria-label', titleOf(kind, o));
      card.dataset.kind = kind;
      if (dims.size === 'icon' && global.LexTiles && global.LexTiles.folder) {
        // One cell (the designer's): a folder of an iPad — up to four faces of its chats, its name, how many unread.
        const unreadRows = all.filter((r) => unreadOf(r) > 0);
        const faces = (unreadRows.length ? unreadRows : all).slice(0, 4).map((r) => ({
          title: (r.face && r.face.letter) || r.title || '', photo: (r.face && r.face.photo) || r.photo || null, unread: unreadOf(r),
          agent: r.kind === 'agent' ? (r.agent && r.agent.key) || (r.face && r.face.agent) || 'agent' : null,
        }));
        return global.LexTiles.folder({ w: 1, h: 1, key: '1x1', width: dims.width, height: dims.height },
          { title: titleOf(kind, o), unread: unreadRows.length, faces }, { open: d.openTile ? () => d.openTile(id) : null });
      }
      if (dims.size === 'icon') {
        // One cell: the mark of chats and how many have something unread.
        card.classList.add('lex-board-icon');
        const h = make('div', 'lex-today-head lex-board-icon-head');
        h.title = titleOf(kind, o);
        h.appendChild(S.sectionFace(kind === 'agentchats' ? 'agents' : 'questions', { size: 36 }));
        const n = all.filter((r) => unreadOf(r) > 0).length;
        if (n) h.appendChild(make('span', 'lex-board-icon-count', n > 99 ? '99+' : String(n)));
        card.appendChild(h);
        openWhole(card, id);
        return card;
      }
      if (dims.size === 'S') {
        card.appendChild(plainHead(kind, all, o));
        const waiting = all.filter((r) => unreadOf(r) > 0);
        const M = global.LexMessage;
        const face = (r) => {
          try {
            if (r.kind === 'agent') return S.agentFace((r.agent && r.agent.key) || (r.face && r.face.agent) || '', { size: 40 });
            return M ? M.avatar((r.face && r.face.letter) || r.title || '', { size: 40, photo: r.face && r.face.photo }) : null;
          } catch (_) { return null; }
        };
        const box = make('div', 'lex-board-big');
        box.appendChild(make('span', 'lex-board-num', String(waiting.length || all.length)));
        const f = make('span', 'lex-board-faces');
        (waiting.length ? waiting : all).slice(0, 4).map(face).forEach((x) => { if (x) f.appendChild(x); });
        box.appendChild(f);
        box.appendChild(make('span', 'lex-board-line', waiting.length ? 'unread' : (all.length ? 'chats' : emptyWords(kind, o))));
        card.appendChild(box);
        openWhole(card, id);
        return card;
      }
      if (wide(kind, dims)) {
        card.classList.add('is-split');
        const chat = make('div', 'lex-board-pane-chat');
        // No chat open: the top chat of «Your move» (else the first row), read only (decision of 29.11.2026, the live
        // review §5 — no empty half). Opening it here would mark it read and take the window's one thread into the tile.
        const top = previewRow(kind, id, o);
        const look = top ? previewOf(top, id, dims) : null;
        if (look) { chat.classList.add('is-preview'); chat.appendChild(look); }
        else chat.appendChild(make('div', 'lex-board-pane-empty', kind === 'agentchats' ? 'Pick a chat of an agent on the left.' : 'Pick a chat on the left.'));
        card.append(pane(kind, id, dims, o), chat);
        return card;
      }
      const tabsH = kind === 'messenger' && (tabsNow().length > 1 || (F && F.known)) ? TABS_H : 0;
      const room = dims.size === 'M' ? Math.max(1, Math.floor((dims.height - HEAD - tabsH - 2) / LINE)) : Infinity;
      // «Messengers» with its search: one card for the life of the tile, patched in place — the field, the words typed and
      // the caret stay through every drawing.
      if (searchable(kind, o)) {
        const slot = slotOf(id, o);
        let host = cards.get(slot);
        if (!host) { host = make('div'); cards.set(slot, host); }
        patch(host, kind, id, dims, Object.assign({}, o, { room }));
        return host.__lexList.card;
      }
      card.append(...listParts(kind, id, room, o));
      return card;
    }

    const cards = new Map();   // slot → the host of the card of a small «Messengers» (block)
    // ⌘F over it, when it was pressed last: the cursor in its field (the unit has its own: wc-board-unit.js).
    let small = null;
    if (d.search && typeof document !== 'undefined') {
      const cardOf = (n) => { for (const h of cards.values()) { const c = h.__lexList && h.__lexList.card; if (c && c.isConnected && n && c.contains(n)) return c; } return null; };
      document.addEventListener('pointerdown', (e) => { small = cardOf(e.target); }, true);
      document.addEventListener('keydown', (e) => {
        if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || String(e.key).toLowerCase() !== 'f') return;
        const f = document.activeElement;
        const card = cardOf(f) || (small && small.isConnected && (!f || f === document.body || f.contains(small)) ? small : null);
        const x = card ? [...searches.values()].find((y) => y.card === card) : null;
        if (!x) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        x.search.focus();
      }, true);
    }

    // The row the chat pane of a wide block shows with no chat open in it.
    // A chat of the list picked but open in another tile (the live chat of the board is one, wc-board-chat.js): the pane
    // shows that chat as it stands, not «Pick a chat on the left» (the live pass of 29.11.2026: a press in a tile left the
    // list's half empty).
    function previewRow(kind, id, o) {
      const rows = rowsIn(kind, rowsFor(kind, o), tabNow(kind, id, o), folderOf(o));
      if (o && o.picked) {
        const want = String(o.picked);
        const hit = rows.find((r) => keyOf(r) === want || String(r.key) === want);
        if (hit) return hit;
      }
      return topOf(rows);
    }
    // Its look, as a chat tile not open (wc-board-chat.js chatBlock): its line, and under it its last messages, read only.
    // A press on the line opens the chat inside the block, as the same row in the list does.
    const previews = new Map();   // key → { at, turns, reading }
    let previewRev = 0;
    function turnsFor(r) {
      if (r.kind !== 'person' || !r.line || !d.turnsOf) return null;
      const k = keyOf(r);
      let p = previews.get(k);
      if (!p) { p = { at: 0, turns: null, reading: null }; previews.set(k, p); }
      if (!p.reading && Date.now() - p.at > PREVIEW_MS) {
        const ref = LB ? LB.chatRef(r.line) : null;
        p.reading = Promise.resolve(ref ? d.turnsOf(ref) : null).then((turns) => {
          const before = textOf(p.turns || null);
          p.turns = Array.isArray(turns) ? turns.slice(-12) : p.turns;
          p.at = Date.now();
          if (textOf(p.turns || null) !== before) { previewRev += 1; if (active && d.onChange) d.onChange(); }
        }).catch(() => { p.at = Date.now(); }).finally(() => { p.reading = null; });
      }
      return p.turns;
    }
    function previewOf(r, id, dims) {
      const line = lineOf(r, null);
      if (!line) return null;
      const body = make('div', 'lex-board-chat-peek');
      body.appendChild(line);
      // The chat as it will stand (LexTiles.peek): its bubbles and the field; the field opens it here, as its line does.
      const T = global.LexTiles;
      if (T && T.peek) {
        const open = () => { const b = line.querySelector('.lex-section-row-main') || line; b.click(); };
        body.appendChild(T.peek({ turns: T.peekTurns(turnsFor(r)), hint: `Message ${oneLine(String(r.title || '').split(' | ')[0]) || 'chat'}…`, onCompose: open }));
      }
      return body;
    }

    // What block() draws, as a short string (the board keeps a tile whose sig did not change): the rows of the kind with
    // their numbers of the unread, the tab and the tabs, the folder, the chat open, the row of the preview, the names
    // filled in later, the answer there or not, the archive of an archive tile.
    function sig(kind, id, o) {
      if (!KINDS[kind]) return '';
      const rows = rowsIn(kind, rowsFor(kind, o), 'all', folderOf(o));
      const parts = [
        kind, folderOf(o), titleOf(kind, o), tabNow(kind, id, o), kind === 'messenger' ? rowText(id, o) : '', kind === 'messenger' || isOwn(folderOf(o)) ? (F ? F.rev : '') : '',
        o && o.picked ? String(o.picked) : '', answer ? 1 : 0, d.rev ? d.rev() : 0, previewRev,
        (() => { const t = previewRow(kind, id, o); return t ? `${t.kind}|${keyOf(t)}` : ''; })(),
      ];
      const text = rows.map((r) => `${textOf(r)}#${unreadOf(r)}`).join('\n');
      return `${kind}:${hash(parts.join('|'))}.${hash(text)}.${rows.length}`;
    }

    // The list drawn into `host` once, then patched in place: the head and the tabs again only when they changed, a row
    // whose data did not change keeps its node (its scroll, its hover, its menu), the rows in the order of the answer.
    function patch(host, kind, id, dims, o) {
      if (!host || !KINDS[kind]) return;
      // «Messengers» is one card for all its tabs: the row and the field stand, the rows change under them.
      const what = `${kind}|${id}|${folderOf(o)}`;
      let st = host.__lexList;
      if (!st || st.what !== what || (st.card.parentNode !== host && cards.get(slotOf(id, o)) !== host)) {
        const card = make('section', 'lex-today lex-board-list');
        card.dataset.kind = kind;
        const box = make('div', 'lex-section-list lex-board-list-rows');
        box.dataset.boardScroll = '1';
        st = { what, card, head: null, headText: null, tabs: null, tabsText: null, box, rows: new Map(), empty: null };
        card.appendChild(box);
        host.replaceChildren(card);
        host.__lexList = st;
      }
      st.card.setAttribute('aria-label', titleOf(kind, o));
      // A row, a tab or the head under a press: the list is patched once the press ends (lex-board.js held).
      if (LB && LB.held && LB.held(st.card)) return;
      const all = rowsIn(kind, rowsFor(kind, o), 'all', folderOf(o));
      const tab = tabNow(kind, id, o);
      const rows = rowsIn(kind, rowsFor(kind, o), tab, folderOf(o));
      if (st.tab != null && st.tab !== tab) st.box.scrollTop = 0;
      st.tab = tab;
      // The head: drawn again only when its words changed.
      // The head of «Messengers» is its search: one node for the life of the tile, only put in its place (seat, below).
      const searched = searchable(kind, o) ? searchOf(id, o) : null;
      const h = searched ? null : head(kind, all, o);
      const hText = h ? `${h.textContent}|${h.childElementCount}` : null;
      if (h && hText !== st.headText) {
        if (st.head) st.card.replaceChild(h, st.head); else st.card.insertBefore(h, st.card.firstChild);
        st.head = h;
        st.headText = hText;
      }
      if (searched) seat(searched, st.card, st.box, o && o.picked);
      // The tabs of «Messengers»: the row stands for the life of the card, only its words change; not under a hand.
      const want = kind === 'messenger' && !(o && o.noTabs) && (tabsNow().length > 1 || !!(F && F.known));
      const tText = want ? rowText(id, o) : '';
      if (!want && st.tabs) { st.tabs.el.remove(); st.tabs = null; st.tabsText = ''; }
      if (want && !st.tabs) { st.tabs = tabsRow(kind, id, o); st.tabsText = tText; }
      // The tabs of a list with its search stand in its head, left of the circle of the search (one row, В7.116); else
      // under the head, over the rows.
      if (st.tabs) {
        const hd = searched && searched.head;
        if (hd) { if (st.tabs.el.parentNode !== hd || hd.firstChild !== st.tabs.el) hd.insertBefore(st.tabs.el, hd.firstChild); }
        else if (st.tabs.el.parentNode !== st.card || st.tabs.el.nextSibling !== st.box) st.card.insertBefore(st.tabs.el, st.box);
      }
      if (searched) searched.head.classList.toggle('has-tabs', !!st.tabs);
      else if (want && st.tabs) {
        st.tabs.ask = o;
        if (tText !== st.tabsText && !st.tabs.row.busy) { paintRow(st.tabs, id, o); st.tabsText = tText; }
      }
      // The rows, by key.
      const open = o && o.picked ? String(o.picked) : null;
      const rev = d.rev ? d.rev() : 0;
      const next = new Map();
      const order = [];
      for (const r of (o && o.room ? rows.slice(0, o.room) : rows)) {
        const k = `${r.kind}|${keyOf(r)}`;
        if (next.has(k)) continue;
        const rowSig = `${textOf(r)}#${unreadOf(r)}#${r.kind === 'lex' ? rev : ''}`;
        let e = st.rows.get(k);
        if (!e || e.sig !== rowSig || !e.node) {
          const n = lineOf(r, open);
          // A row that says something new (a message came, a text went, its draft): its node stays and takes the fresh
          // drawing in place (LexMessage.morph, 03.12.2026) — no row is taken off and put back; the order moves it once.
          const M = global.LexMessage;
          if (n && e && e.node && e.node.isConnected && M && M.morph && n.tagName === e.node.tagName) {
            const keep = e.node;
            M.morph(keep, n, { own: [...keep.classList] });
            keep.__boardRef = n.__boardRef;
            for (const k of Object.keys(n)) if (k.startsWith('__') || k.startsWith('_')) keep[k] = n[k];
            e = { node: keep, sig: rowSig };
          } else e = n ? { node: n, sig: rowSig } : null;
        } else e.node.classList.toggle('is-picked', !!open && open === openKeyOf(r));
        if (!e) continue;
        next.set(k, e);
        order.push(e.node);
      }
      for (const [k, e] of st.rows) if (!next.has(k) || next.get(k) !== e) e.node.remove();
      st.rows = next;
      if (st.empty && order.length) { st.empty.remove(); st.empty = null; }
      let at = st.box.firstChild;
      for (const n of order) {
        if (at === n) { at = n.nextSibling; continue; }
        st.box.insertBefore(n, at);
      }
      const own = emptyOwn(kind, id, o);
      if (!order.length && own) {
        if (!st.empty || st.empty.__own !== own.id) {
          const n = own.node();
          n.__own = own.id;
          if (st.empty) st.empty.replaceWith(n); else st.box.appendChild(n);
          st.empty = n;
        }
      } else if (!order.length) {
        const words = answer ? emptyWords(kind, o) : '';
        if (st.empty && st.empty.__own) { st.empty.remove(); st.empty = null; }
        if (!st.empty) { st.empty = make('div', 'lex-today-empty', words); st.box.appendChild(st.empty); } else st.empty.textContent = words;
      }
    }

    // ── for the unit «list + open» (wc-board-unit.js) ──
    // The ref a row opens (what its line carries as __boardRef), without drawing the line.
    function refOf(r) {
      if (!r) return null;
      if (r.kind === 'agent') return agentRef(r);
      if (r.kind === 'lex') return { chatKey: String(r.key), title: oneLine(r.title) || 'Chat', kind: 'lex' };
      return r.line && LB ? LB.chatRef(r.line) : null;
    }
    // A chat of a list by its key: { ref, archived } — in the list, or among the archived (read once asked); null — not
    // there (deleted, or the list not read yet: known() says which).
    let archiveAsked = false;
    function find(kind, id, o, key) {
      if (!key) return null;
      const k = String(key);
      const hit = rowsIn(kind, rowsFor(kind, o), tabNow(kind, id, o), folderOf(o)).find((r) => openKeyOf(r) === k || keyOf(r) === k)
        || rowsNow().find((r) => !r.archived && (openKeyOf(r) === k || keyOf(r) === k));
      if (hit) return { ref: refOf(hit), archived: !!(hit.archived || (hit.line && hit.line.archived)) };
      if (!archiveAsked && d.rpc) { archiveAsked = true; readArchive(); }
      const off = (archived || []).find((r) => openKeyOf(r) === k || keyOf(r) === k);
      return off ? { ref: refOf(off), archived: true } : null;
    }
    // The list holds that chat itself (its own rows, not «every row» as find() falls back to): a chat let go over a unit
    // opens there only then (wave 4, wc-board-unit.js dock).
    function has(kind, id, o, key) {
      if (!key || !answer) return false;
      const k = String(key);
      return rowsIn(kind, rowsFor(kind, o), tabNow(kind, id, o), folderOf(o)).some((r) => openKeyOf(r) === k || keyOf(r) === k);
    }
    // The groups of «Messengers» (its tabs): [{ id, label, unread }] — All and the messengers that have a chat.
    function groups() {
      return tabsNow().map((t) => ({ id: t.id, label: t.label,
        unread: rowsIn('messenger', rowsNow(), t.id).filter((r) => unreadOf(r) > 0).length }));
    }
    // The key of the chat a list shows with nothing picked (the top of «Your move», else the first row), or null.
    // free(ref) — the chat stands on the board in no tile of its own: such a chat first, any other only when none is left.
    function previewKey(kind, id, o, free) {
      const all = rowsIn(kind, rowsFor(kind, o), tabNow(kind, id, o), folderOf(o));
      const rest = free ? all.filter((x) => free(refOf(x))) : all;
      const r = topOf(rest.length ? rest : all);
      return r ? openKeyOf(r) : null;
    }

    // ── «Archived» and «Waiting» of a list (⋯ of its tile, wc-section-make.js createChats) ──
    // The rows of a list — its kind and its ref — that wait for Gennady, or that are archived, drawn as its own lines; a
    // press gives the ref to open(). null — not read yet.
    function screenRows(what, kind, ref, open) {
      const folder = folderOf({ ref });
      if (what === 'archived' ? !archived : !answer) return null;
      const live = (r) => (what === 'archived' ? Object.assign({}, r, { archived: false, line: r.line ? Object.assign({}, r.line, { archived: false }) : r.line }) : r);
      const all = (what === 'archived' ? archived : rowsNow()).filter((r) => r && typeof r === 'object');
      const back = new Map(all.map((r) => [live(r), r]));
      const rows = rowsIn(kind, [...back.keys()], 'all', folder).filter((r) => what === 'archived' || inFilter(r, 'waiting'));
      return rows.map((x) => {
        const r = back.get(x);
        const n = lineOf(r, null);
        const to = refOf(r);
        if (n && to) n.addEventListener('click', (e) => {
          if (e.target.closest('.lex-section-more')) return;
          e.preventDefault();
          e.stopPropagation();
          open(to);
        }, true);
        return n;
      }).filter(Boolean);
    }
    function screenOpen(what, fn) {
      const x = { fn };
      screens.add(x);
      if (what === 'archived') { archiveWanted = true; readArchive(); }
      return () => { screens.delete(x); };
    }

    // The numbers of the unread came: the numbers of the tabs are drawn anew when one of them changed.
    let numbersDrawn = '';
    function numbers() {
      if (!active || !answer) return;
      const t = groups().concat(F ? F.folders.map((f) => ({ id: f.id, unread: rowsIn('messenger', rowsNow(), f.id).filter((r) => unreadOf(r) > 0).length })) : []).map((g) => `${g.id}#${g.unread}`).join(',');
      if (t === numbersDrawn) return;
      numbersDrawn = t;
      if (d.onChange) d.onChange();
    }
    // The search of the tile of «Messengers» of this slot, or null (⌘F and Esc of the unit, wc-board-unit.js).
    const searchAt = (slot) => { const x = searches.get(slot); return x ? x.search : null; };

    return {
      KINDS,
      numbers,
      searchAt,
      // The row or the folders of the account changed: what shows them, and the window of a folder open now.
      foldersChanged: () => { if (d.ui) d.ui.changed(); if (d.onChange) d.onChange(); },
      gone,
      deleted: (folder) => isOwn(folder) && !!F && F.deleted(folder),
      tabIn,
      // The chats of a tab that have something unread (the menu of the tab), and every chat a folder can hold: a person, a
      // group, an order, the newest first, an archived one too (the window of a folder).
      unreadRows: (tab) => rowsIn('messenger', rowsNow(), tab).filter((r) => unreadOf(r) > 0),
      members: () => peopleRows().slice().sort((a, b) => atOf(b) - atOf(a)).map((r) => ({ key: memberKey(r), title: nameOf(r), row: r, channel: channelOf(r), archived: !isPerson(r) })),
      readArchive: () => readArchive(),
      // The tab picked in the tile a line stands in (a folder made from the menu of its chat).
      tabOf: (node) => { const c = node && node.closest ? node.closest('.lex-board-list') : null; const b = c && c.querySelector(':scope > .lex-board-list-tabs'); return b && b.__lexTab ? b.__lexTab : null; },
      opened: (key) => { if (d.search && key) d.search.opened(key); },
      screenRows,
      screenOpen,
      title: (kind, o) => titleOf(kind, o),
      known: () => !!answer,
      refOf,
      find,
      has,
      groups,
      previewKey,
      // A block of these stands on the screen: the list is read and follows the server; off — it stops following.
      setActive(on) {
        on = !!on;
        if (active === on) return;
        active = on;
        if (feed) {
          // The answer Flow's part holds now, at once; the part reads anew if it is old and follows the signals for us.
          if (on && feed.answer) take(feed.answer);
          feed.want('lists', on);
          if (!on) archiveWanted = false;
          else if (archiveWanted) readArchive();
          return;
        }
        if (on) { frame.watch(); reload().catch(() => frame.lookNow()); } else { frame.unwatch(); archiveWanted = false; }
      },
      wide,
      block,
      pane,
      sig,
      patch,
      get answer() { return answer; },
    };
  }

  global.WcMessenger = { create, KINDS, FOLDERS, TABS, channelOf, rowsOf, tabsOf };
})(typeof window !== 'undefined' ? window : globalThis);
