// wc-board-unit.js — the unit «list + open» of the board (the designer's model of 29.11.2026, «Единица»; docs/spec/20-chat.md,
// «Плитки списков и папок чатов», «Единица: уровни и путь»). The page and the Mac app (one build); the iPhone has its own
// stack (NavigationStack) and is not touched here.
//
// A tile of a list is a unit: its ROOT (where it was made from: Messengers, a folder of chats or a list of them, Agents,
// Docs, News) and the PATH of what is picked, level by level. A level is a column: a list (rows) or a leaf (a chat, a page,
// the chat of a letter). The leaf stands on the right, last; the screen of whom a chat is with stands one more level right
// of it (wc-board-chat.js entity). The roots and their levels:
//   messengers  groups (All, Telegram, WhatsApp, Max, Profi.ru) → chats → chat
//   chats       a folder or a list of chats (Pinned, Agent chats, Chats of Lex, a folder) → chat
//   agents      the agents → an agent (its head: face, name ›, Activity, New chat; its chats by Today / Previous 7 days) → chat
//   agent       one agent (a folder tile with `ref.agent`: an agent pulled out of Agents) → chat; at any size, one column
//   docs        the tree of the pages in one level (opened as in Notion) → page
//   news        the news → the chat of a news (its card and the talk with Lex)
//
// The width — one rule (Gennady 02.12.2026, «Границы колонок»; 07.12.2026 — shares): how many columns stand goes by the
// tile's columns on the board (LexBlocks.levels: 2–3 one, 4–5 two, 6 and 8 three); every column keeps its share of the
// tile's width — a list 0.4 (0.3 of three), or what its border set (the tile's `split`, a share) — and the open thing takes
// the rest, so the parts grow with the tile; a list is not under 260, a leaf under 320 while those fit; the borders between the columns move by the hand and the keys (wc-board-nav.js splitter), a double click
// gives the default back. How many stand, what is open, «‹», ✕ and the ways back — wc-board-nav.js, one place for every
// tile and the window's chat. The levels that do not fit fold into «‹ <parent>» at the left of the head of the first column; the path folded is a second line under the head;
// holding «‹» or pressing the path opens the menu of the whole path. The groups of Messengers are never a column: they
// stand as tabs over the chats, as the folders of Telegram (Gennady 30.11.2026), and a tab pulled out is a folder 4×8.
// Nothing picked in a list of chats (Messengers, a list or a folder of chats, Agents, an agent) — the place on the right
// stands empty, the empty state of the part says «Pick a chat in the list.» (Gennady 11.12.2026: «когда я переключаюсь между
// вкладками или открываю с нуля, чат открывается не выбранным — пустое окно справа, чтобы у меня не терялись
// непрочитанные»; as Telegram Desktop and WhatsApp): a tab switched, a reload — no chat opens until a row is pressed, so
// nothing is marked read by itself. Pages and News show their first page and their first unread letter there (a letter is
// its card: its chat does not exist until it is opened, which marks it read). A tile of one column is a stack: a row opens
// in its place, «‹» brings the list back (Gennady's choice of 29.11.2026; he widens the tile to have it beside). A list of
// any of the four sizes is a unit (Gennady 04.12.2026, webchat/wc-board-open.js): no row opens a tile of its own beside it.
//
// The path is kept in the tile (`path` of the layout, lex-board.js cleanPath: up to four keys of 160) and survives a reload —
// a unit of chats opens it without its chat (opened: the tab, the folder, the agent stand); it is written only by a press
// (a row, a tab, «‹», the menu of the path), never by a preview, and it is no step of undo.
// The window's own path wins over the layout's after the first drawing (another window's path does not pull this one).
//
// Each column climbs the ladder of loading on its own (lex-skeleton.js, В7.87): 0.5 s of nothing, then the skeleton of its
// rows, at 3 s «Loading…» in its head, at 10 s why and Retry — in that column only. A level whose thing is gone says so in
// its place: «This agent was removed», «This chat was deleted», with «Remove from board»; an archived chat — «Archived»
// under its head. Keys: ← and → step between the columns of the unit last pressed, ⌘F searches in the column on the
// screen (the chat's own search in a chat).
//
// «Messengers»: its list has the search of its head (lex-search.js): ⌘F puts the cursor there, a row found opens as a row
// of the list does and the results stay beside the chat; in a stack «‹» and Escape bring them back where they were.
//
// Pulling out (wave 4, «Вытаскивание»; lex-board.js does the gesture): every row of every level carries what it is
// (`__boardPull`: a group → a folder 4×8, an agent → its unit 4×8, a task chat → a chat 4×4, a page → a document 4×4, a
// letter → a chat tile 4×4 that opens it once it stands in view; the rows of chats carry their `__boardRef`), and so does the head
// of the open thing — the last level really picked or the passport beside it (`data-board-hpull`): pulled by it, the thing
// moves out and the unit shows the level above (as Finder), in the board's one change. A row whose thing stands on the
// board as a tile of its own says «on board». dock(id, ref) — a chat let go over this unit opens here when its lists hold
// it; blockItems(id) — the unit's own items of the menu of the tile («Activity»).
//
// Pure (node, dev-tools/test-lex-today.mjs): rootOf, dayGroups.
// create(d) — d:
//   space()                 the space on the screen
//   kindOf(id)              the kind of a tile (LexBlocks.kindOf)
//   lists                   the lists of chats (wc-messenger.js create): patch, find, groups, title, known
//   chat                    the chats of the board (wc-board-chat.js create): leaf, dropLeaf, findIn, taskRef
//   doc                     the tiles of Docs (wc-board-doc.js create): kids, hasKids, pageOf, titleOf, known, read, page
//   agents()                the section Agents (wc-agents.js): agents(), folderOf(key), agentLine(a, open), line(c, o),
//                           archivedLine(n, open), hasScreen(key) — or null
//   entity(who, o)          a screen of an agent — its passport, Activity, Archived, its own — beside its folder or in its
//                           place (WcBoardChat.entity: the section Agents at that screen, wc-board-section.js)
//   news                    { cards() → [card] | null, open(card) → Promise<{ chatKey, title }>, opened(id) — the chat of a letter opened elsewhere on the board }
//   setPath(id, path)       the layout keeps the path of the tile (lex-today.js setTilePath)
//   setSplit(id, split)     the layout keeps the widths set by the borders of its columns (lex-today.js setTileSplit)
//   refresh()               the board draws its tiles again
//   menu(anchor, items)     a menu (WcUI.menu); tabs(o) — the common tabs (WcUI.tabs)
//   removeBlock(id)         «Remove from board»
//   onBoard()               the things that stand on the board as tiles of their own (LexBlocks.descOf of each tile): a Set
//   openAsBlock(id, pull)   «Open as a block» (lex-today.js openAsBlock)
//   kept                    what stands open over a reload (webchat/wc-board-kept.js): the screen and what is inside it, the
//                           branches open in the tree of Docs, the words of ⌘F
//   newPage(id, parent)     «New page» of the tree and «+» of a row (inside that page): → Promise of its id
//   pageMenu(id, page)      the items of the menu of a row of the tree (WcDocs.pageMenu with the acts of the tile)
//   openTrash(id)           «Trash» under the tree: the section Docs at Trash over the tile, «‹» back
//   setHide(id, on)         the list of the tile hidden or shown (В7.120): the layout keeps it, a step of undo
// gives: tile(id, dims, block) → the node of the unit, or null (no unit: the tile draws itself); press(blockId, row, ref)
// → true when a row of a unit took the press; openIn(id, ref), named(id, ref) — a chat opened not by its row; holds(id, ref),
// holdsScreen(id, agent, at), openScreen(id, agent, at) — asked from outside the board; isUnit(id, dims).
(function (global) {
  'use strict';

  const N = global.WcBoardNav;   // what is open, the widths, the levels (wc-board-nav.js)
  const { levelsOf, layoutOf, cleanPath, isLeaf } = N;
  // A column holds a chat when its height keeps the thread between the head and the field (wc-board-chat.js roomy).
  const ROOM_H = 44 + 70 + 120;
  const NAME_W = 400;     // a column narrower: «‹» without the parent's name
  const SKELETON_MS = 500;
  const WORD_MS = 3000;
  const FAIL_MS = 10000;
  const DAY_MS = 86400000;

  // ── pure ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  // The root of a tile by its kind (LexBlocks.kindOf of its id) and its ref, or null — no unit. A folder tile of one agent
  // (`ref.agent`: an agent pulled out of Agents, wave 4) is the unit «agent → chat».
  function rootOf(kind, ref) {
    if (kind === 'folder' && ref && typeof ref === 'object' && ref.agent) return 'agent';
    if (kind === 'messenger') return 'messengers';
    if (kind === 'pinned' || kind === 'agentchats' || kind === 'lexchats' || kind === 'folder') return 'chats';
    if (kind === 'agents') return 'agents';
    if (kind === 'news') return 'news';
    if (kind === 'pages') return 'docs';
    return null;
  }
  const LETTER = '__lex_news__';   // the key of a letter pulled out whose chat is not opened yet (wc-board-chat.js)
  // The chats of an agent by their day: Today, Previous 7 days, Older (the groups with none are left out).
  function dayGroups(chats, now) {
    const t = new Date(now == null ? Date.now() : now);
    const today = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
    const g = [{ title: 'Today', items: [] }, { title: 'Previous 7 days', items: [] }, { title: 'Older', items: [] }];
    const list = (Array.isArray(chats) ? chats : []).filter((c) => c && c.chatKey)
      .map((c) => ({ c, at: Date.parse(c.at || '') || 0 })).sort((a, b) => b.at - a.at);
    for (const { c, at } of list) g[at >= today ? 0 : at >= today - 7 * DAY_MS ? 1 : 2].items.push(c);
    return g.filter((x) => x.items.length);
  }

  // ── on the screen ────────────────────────────────────────────────────────────────────────────────────────────────
  const SVG = 'http://www.w3.org/2000/svg';
  const BACK_D = 'M15 5l-7 7 7 7';
  const CHEV_D = 'M9 6l6 6-6 6';
  const CLOCK_D = 'M12 7v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z';
  const NEW_D = 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4';
  const PANEL_D = 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 4v16';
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
  // The words shown, in one line and without a Profi.ru order number (lex-agent-words.js, one rule for every screen).
  const isNew = (ref) => global.WcBoardChat.isNewRef(ref);
  const oneLine = (s) => (global.LexAgentWords ? global.LexAgentWords.shown(s || '') : String(s || '').replace(/\s+/g, ' ').trim());
  // A list is a unit at any size (Gennady 04.12.2026: the size of a tile changes how much is shown, never what a press does;
  // the one rule — webchat/wc-board-open.js unit): columns when wide, a stack when one column fits (Gennady 30.11.2026:
  // «хочет рядом — сам увеличивает плитку»). Before it a list smaller than 4×3 of the cells of before was no unit and
  // its row opened a tile of its own beside it.
  const roomy = (dims) => (global.WcBoardOpen ? global.WcBoardOpen.unit(dims) : !!dims);
  // The columns a block of these dims may show side by side: by its pixels (LexBlocks.levelsPx: a list 260, what stands
  // open 320; three at most).
  const partsOf = (dims) => (dims && Number(dims.width) > 0 ? global.LexBlocks.levelsPx(dims.width) : 0);

  function create(d) {
    const S = global.LexSection;
    const units = new Map();   // slot → the unit of a tile
    let active = null;         // the slot of the unit last pressed (the keys go to it)
    const slotOf = (id) => `${d.space ? d.space() : 'today'}|${id}`;
    const refresh = () => { if (d.refresh) d.refresh(); };

    // The path of a tile as a window opens it (the first drawing, a reload, the path of another window): a unit of chats —
    // Messengers, a list or a folder of chats, Agents, an agent — keeps its levels down to the list (the tab, the agent),
    // never the chat (Gennady 11.12.2026: «когда я переключаюсь между вкладками или открываю с нуля, чат открывается не
    // выбранным — пустое окно справа»). Pages and News keep the whole path.
    function opened(root, path) {
      if (root !== 'messengers' && root !== 'chats' && root !== 'agents' && root !== 'agent') return path;
      const ls = levelsOf(root, path);
      const out = [];
      for (let i = 0; i < path.length && i + 1 < ls.length && ls[i + 1].kind !== 'chat'; i += 1) out.push(path[i]);
      return out;
    }
    function unitOf(id, block) {
      const slot = slotOf(id);
      let u = units.get(slot);
      if (!u) {
        const made = { slot, id, nav: null, seeded: false, news: new Map(), made: new Set(), open: new Set(), cols: new Map(),
          el: null, wait: new Map(), cur: -1, find: null, leafOn: false, pressed: false, back: null, bar: null,
          hidden: false, canHide: false, panel: null, peek: null, edge: null, peekOn: false, peekPath: '',
          root: null, rootKey: null, ref: null, openSpec: null, kept: false, back0: null,
          // What is open here (wc-board-nav.js); the path set from outside is the layout's (the live checks set it so).
          get path() { return this.nav.path; }, set path(p) { this.nav.seed(p); } };
        // A press moved the path: kept in the tile (no step of undo), this window's own path wins from now on.
        made.nav = N.create({ keep: (path) => { made.pressed = true; made.find = null; if (d.setPath) d.setPath(id, path); }, changed: refresh });
        u = made;
        units.set(slot, u);
      }
      // The layout's path is the seed (the first drawing, a reload) and stays it until this window presses; a layout read
      // again (another window) brings its path. Since 12.12.2026 no board is drawn before its layout is known (lex-today.js
      // paintBoard). After a press this window's own path stands.
      // A unit of chats takes the path without its chat (opened): the tab, the folder, the agent stand, no chat opens by
      // itself (Gennady 11.12.2026); compared so too, a chat this window shows is not dropped by its own path coming back.
      const root0 = block ? rootOf(d.kindOf(id), block.ref) : null;
      const seed = block ? opened(root0, cleanPath(block.path)) : null;
      if (!u.seeded || (!u.pressed && seed && seed.join('\n') !== opened(root0, u.path).join('\n'))) { u.nav.seed(seed || []); u.seeded = true; u.find = null; }
      return u;
    }
    // What is open set on the screen only — the layout gets its path in the board's own change (a head pulled out: the
    // level above; a chat docked: it opens). pressed — a chat opened so loads at once. Gives what undoes it.
    function adopt(u, state, pressed) {
      const was = u.nav.save();
      u.pressed = !!pressed;
      u.find = null;
      if (!u.nav.restore(state)) refresh();
      return () => adopt(u, was);
    }
    // The path of the level lv as it stands on the screen (a level previewed gives its key too: a chat pressed in an agent
    // previewed keeps that agent).
    const pathTo = (u, lv) => (u.lay ? u.lay.all.slice(1, lv + 1).map((L) => L.key) : u.path.slice(0, lv));
    // The key picked in level lv.
    const pick = (u, lv, key) => u.nav.pick(pathTo(u, lv).concat([key]));
    const listKind = (root, id) => (root === 'messengers' ? 'messenger' : (d.kindOf(id) === 'folder' ? 'folder' : d.kindOf(id)));

    // ── the data of the levels ──
    function agentsList() { const A = d.agents ? d.agents() : null; return A ? A.agents() : null; }
    function agentOf(key) { const l = agentsList(); return l ? l.find((a) => a && a.key === key) || null : null; }
    function folderOf(key) { const A = d.agents ? d.agents() : null; return A ? A.folderOf(key) : null; }
    // The key a list shows with nothing picked: the first page of Pages, the first unread letter of News. A list of chats
    // and Agents show nothing (blankOf): the right side stands empty until a row is pressed (Gennady 11.12.2026).
    function previewKey(u, root, L, block) {
      if (L.kind === 'groups') return 'all';
      // What stands on the board as a tile of its own is not shown a second time while the list has another (a page
      // pulled out of its column is gone from it).
      const LB = global.LexBlocks;
      const on = d.onBoard ? d.onBoard() : null;
      const free = (spec) => { const k = on && spec && LB && LB.pullKey ? LB.pullKey(spec) : ''; return !k || !on.has(k); };
      const pickFree = (list, specOfOne) => { const rest = list.filter((x) => x && free(specOfOne(x))); return rest.length ? rest : list; };
      if (L.kind === 'tree') {
        const top = d.doc && d.doc.known() ? pickFree(d.doc.kids(null), (x) => ({ tile: { kind: 'doc', ref: { page: x.id } } }))[0] : null;
        return top ? top.id : null;
      }
      if (L.kind === 'news') {
        // The first unread news of the kind the big words show (newsCol) — the same kind the words show even before the
        // list is drawn: with no word pressed the first word of the feed (19.12.2026: the right side stood on a letter of
        // AI under the word «Новостник», because the kind was asked here before newsCol had put it).
        const all = d.news ? d.news.cards() : null;
        const k = all ? newsKindOf(u, all) : null;
        const cards = all && k ? all.filter((x) => global.LexMessage.newsTabOf(x.kind) === k) : all;
        const list = cards ? pickFree(cards, (x) => newsPull(u, x)) : null;
        const c = list ? list.find((x) => !x.read) || list[0] : null;
        return c ? c.id : null;
      }
      return null;
    }
    // The lists whose nothing picked leaves the next column empty (layoutOf blank): every list of chats and Agents.
    const blankOf = (L) => L.kind === 'chats' || L.kind === 'agents' || L.kind === 'agent';
    function listOpts(u, root, L, block, lay) {
      const o = { ref: block && block.ref, picked: null, slot: u.slot };
      if (root === 'messengers') {
        o.tab = L.key || 'all';
        const g = (d.lists ? d.lists.groups() : []).find((x) => x.id === o.tab);
        // Over the tabs the head names the group picked (All — the tile's own name «Messengers»).
        o.title = lay && lay.tabs ? (g && o.tab !== 'all' ? g.label : 'Messengers') : (g ? g.label : 'All');
        o.noTabs = !(lay && lay.tabs);
        o.onTab = (t) => u.nav.pick([t]);
      }
      return o;
    }
    // The chat of a level: its ref (a press keeps it, else the list's row, else the agent's folder) and whether it is
    // archived; null — not there; undefined — not known yet.
    function chatOf(u, root, L, levels, block) {
      const key = L.key;
      // A new chat nobody wrote in yet: no list has it. The path that names it makes it again: its key says its agent.
      if (isNew({ chatKey: key })) {
        const own = key.slice(global.WcBoardChat.AGENT_NEW.length);
        const r = u.nav.refs.get(key) || (key.startsWith(global.WcBoardChat.AGENT_NEW) && own && d.chat ? d.chat.newAgentRef(agentOf(own) || { key: own }) : null);
        return r ? { ref: r, archived: false } : null;
      }
      if (root === 'agents' || root === 'agent') {
        const agent = levels[L.lv - 1] && levels[L.lv - 1].key;
        const f = folderOf(agent);
        const kept = u.nav.refs.get(key);
        if (!f) return kept ? { ref: kept, archived: false } : undefined;
        const c = f.chats.find((x) => x.chatKey === key);
        const off = !c && f.archived.find((x) => x.chatKey === key);
        const hit = c || off;
        // Just made here by its first words: the folder has not been read since.
        if (!hit) return kept && u.made.has(key) ? { ref: kept, archived: false } : null;
        const a = agentOf(agent);
        return { ref: { kind: 'folder_message', chatKey: key, agent, title: oneLine(hit.title) || (a && a.name) || 'Agent' }, archived: !!off };
      }
      if (root === 'news') {
        const [card, chatKey] = String(key).split('|');
        const n = u.news.get(card);
        const ck = chatKey || (n && n.chatKey);
        if (!ck) return n && n.opening ? undefined : null;
        return { ref: { kind: 'lex', chatKey: ck, title: oneLine(n && n.title) || 'News' }, archived: false };
      }
      const kind = listKind(root, u.id);
      const hit = d.lists ? d.lists.find(kind, u.id, listOpts(u, root, levels[L.lv - 1] || L, block), key) : null;
      if (hit && hit.ref) return { ref: d.chat && d.chat.taskRef ? d.chat.taskRef(hit.ref) : hit.ref, archived: hit.archived };
      const kept = u.nav.refs.get(key);
      if (kept) return { ref: kept, archived: false };
      return d.lists && d.lists.known() ? null : undefined;
    }
    function titleOf(u, root, L, levels, block, lay) {
      switch (L.kind) {
        case 'groups': return 'Messengers';
        case 'chats': {
          if (root === 'messengers') {
            const g = (d.lists ? d.lists.groups() : []).find((x) => x.id === (L.key || 'all'));
            return lay && lay.tabs && lay.vis.indexOf(L) >= 0 ? 'Messengers' : (g ? g.label : 'All');
          }
          return d.lists ? d.lists.title(listKind(root, u.id), { ref: block && block.ref }) : 'Chats';
        }
        case 'chat': {
          const c = chatOf(u, root, L, levels, block);
          return (c && c.ref && oneLine(c.ref.client || String(c.ref.title || '').split(' | ')[0])) || 'Chat';
        }
        case 'agents': return 'Agents';
        case 'agent': { const a = agentOf(L.key); return oneLine(a && (a.name || a.key)) || 'Agent'; }
        case 'tree': return 'Docs';
        case 'page': { const p = d.doc ? d.doc.pageOf(L.key) : null; return p ? d.doc.titleOf(p) : 'Page'; }
        case 'news': return 'News';
        case 'letter': {
          const card = String(L.key).split('|')[0];
          const c = (d.news && d.news.cards() || []).find((x) => x.id === card);
          return oneLine(c && (c.source || c.title)) || 'News';
        }
        case 'ent': { const ls = u.nav.levels(); return ls.length ? ls[ls.length - 1].title : N.wordOf(u.nav.screen); }
        default: return '';
      }
    }

    // ── the ladder of loading of a column (the one ladder of the app, LexSkeleton.ladder: the skeleton of its rows from
    // 0.5 s, the word of the wait from 3 s in the line of waiting of this column's head — LexBusy.wordPlace —, from 10 s why
    // and Retry in its place; the other columns stand as they are) ──
    function ladder(u, key, title, retry) {
      if (u.waitUsed) u.waitUsed.add(key);
      let w = u.wait.get(key);
      if (w) return w.el;
      const K = global.LexSkeleton;
      const B = global.LexBusy;
      const el = make('section', 'lex-today lex-board-list lex-unit-wait');
      const head = make('div', 'lex-today-head');
      head.appendChild(make('h3', 'lex-today-title', title));
      const word = make('span', 'lex-unit-word');
      word.hidden = true;
      head.appendChild(word);
      const place = make('div', 'lex-unit-wait-body');
      el.append(head, place);
      const stopWord = null;   // the pill of the connection is the window's (#wc-wait, 14.12.2026): no word in a block
      const lad = K && K.ladder ? K.ladder(place, {
        skeleton: () => (K.list && K.chatRow ? K.list(() => K.chatRow(), 6) : null),
        put: (n) => place.replaceChildren(n),
        shown: () => el.isConnected,
        retry: () => { loaded(u, key); if (retry) retry(); refresh(); },
      }) : null;
      w = { el, lad, stopWord };
      u.wait.set(key, w);
      return el;
    }
    function loaded(u, key) {
      const w = u.wait.get(key);
      if (!w) return;
      u.wait.delete(key);
      try { if (w.lad) w.lad.stop(); } catch (_) { /* over */ }
      try { if (typeof w.stopWord === 'function') w.stopWord(); } catch (_) { /* gone */ }
    }
    function gone(title, line, id) {
      const el = make('section', 'lex-today lex-board-list lex-unit-gone');
      const head = make('div', 'lex-today-head');
      head.appendChild(make('h3', 'lex-today-title', ''));
      el.appendChild(head);
      el.appendChild(S.emptyState({ section: 'flow', title, line, action: d.removeBlock ? { label: 'Remove from board', onClick: () => d.removeBlock(id) } : null }));
      return el;
    }

    // ── what a row or a head carries when it is pulled out (wave 4, lex-board.js pullBlock) ──
    function pullable(row, spec) {
      if (!row) return row;
      row.dataset.boardPull = '1';
      row.__boardPull = spec;
      return row;
    }
    // The rows of a column drawn anew: under a press they wait for its end (lex-board.js putRows).
    const putRows = (box, rows) => global.LexBlocks.putRows(box, rows);
    const specOf = (n) => {
      let p = n.__boardPull;
      if (typeof p === 'function') { try { p = p(); } catch (_) { p = null; } }
      if (p && typeof p === 'object') return p;
      return n.__boardRef ? { ref: n.__boardRef } : null;
    };
    // «on board»: a row whose thing stands on the board as a tile of its own says so (the mark goes when that tile does).
    function markBoard(node, on) {
      const LB = global.LexBlocks;
      if (!node || !node.querySelectorAll || !LB || !LB.pullKey) return;
      // A tab (the tabs of «Messengers») carries no mark: it is a word in a row of words, as a folder of Telegram.
      for (const r of node.querySelectorAll('[data-board-pull]:not(.wc-tab), [data-board-row], .lex-section-row[data-board-open]')) {
        const p = specOf(r);
        const k = p && !p.wait ? LB.pullKey(p) : '';
        const yes = !!k && !!on && on.has(k);
        let m = r.querySelector('.lex-unit-onboard');
        if (yes && !m) {
          m = make('span', 'lex-unit-onboard', 'on board');
          m.title = 'It stands on the board as a block of its own';
          const title = r.querySelector('.lex-section-row-title') || r.querySelector('.lex-docs-name');
          if (title) title.after(m); else r.appendChild(m);
        } else if (!yes && m) m.remove();
      }
    }
    // The head of the open thing (the last level picked, a leaf nobody pressed; a screen): what it carries pulled out by
    // its head, and the level above its unit takes then (from: the path, and the screen at once — leave()).
    function headPull(u, L, ref) {
      const path = u.path.slice(0, Math.max(0, L.lv - 1));
      const from = { id: u.id, path, leave: () => adopt(u, { path, screen: null }) };
      // Nobody pressed it: the path has none of it, its unit has no level to leave.
      if (L.pv) {
        if (L.kind === 'page') return { tile: { kind: 'doc', ref: { page: L.key } } };
        return isLeaf(L.kind) && ref ? { ref } : null;
      }
      if (L.kind === 'chat' || L.kind === 'letter') return ref ? { ref, from } : null;
      if (L.kind === 'page') return { tile: { kind: 'doc', ref: { page: L.key } }, from };
      if (L.kind === 'chats' && u.root === 'messengers') return { tile: { kind: 'folder', ref: { folder: L.key || 'all' } }, list: true, from };
      if (L.kind === 'agent' && L.lv > 0) return { tile: { kind: 'folder', ref: { agent: L.key } }, list: true, from };
      // The passport of an agent (the screen of a chat: wc-board-chat.js entPlace, the same pull of its own head).
      if (L.kind === 'ent') return N.pullOf(u.nav, u.id);
      return null;
    }
    function setPull(n, spec) {
      if (!n) return;
      if (spec) { n.dataset.boardHpull = '1'; n.__boardPull = spec; } else if (n.dataset.boardHpull) { delete n.dataset.boardHpull; n.__boardPull = null; }
    }

    // ── the columns ──
    const cached = (u, key, makeIt) => { let c = u.cols.get(key); if (!c) { c = makeIt(); u.cols.set(key, c); } c.used = true; return c; };
    function listCard(title) {
      const el = make('section', 'lex-today lex-board-list');
      const head = make('div', 'lex-today-head');
      const h = make('h3', 'lex-today-title', title);
      head.appendChild(h);
      const box = make('div', 'lex-section-list lex-board-list-rows');
      box.dataset.boardScroll = '1';
      el.append(head, box);
      return { el, head, h, box };
    }
    function markPicked(row, on, pv) {
      if (!row) return row;
      row.classList.toggle('is-picked', !!on);
      row.classList.toggle('is-preview-pick', !!pv && !on);
      return row;
    }
    function chatsCol(u, root, L, block, lay, dims, sel) {
      // «Messengers» not read yet: its own card stands at once (its search, its tabs; skeleton rows — wc-messenger.js patch),
      // the other lists wait on the ladder of the column.
      if (d.lists && !d.lists.known() && root !== 'messengers') return ladder(u, `chats|${L.lv}`, titleOf(u, root, L, [], block, lay), null);
      loaded(u, `chats|${L.lv}`);
      const c = cached(u, `chats|${L.lv}|${root === 'messengers' ? '' : L.key || ''}`, () => ({ el: make('div', 'lex-unit-host') }));
      const o = Object.assign(listOpts(u, root, L, block, lay), { picked: sel });
      // The host stays the list's parent (wc-messenger.js patch keeps its rows while the card stands in it). Only the row
      // of the chat a column on the right shows stands picked: nothing stands there unpressed.
      d.lists.patch(c.el, listKind(root, u.id), u.id, dims, o);
      return c.el;
    }
    // The place right of a list nothing is picked in (Gennady 11.12.2026; layoutOf blank): the empty state of the part
    // (В7.61), as Flow has beside it — the name of the list and what to do. The same node while its words stand.
    function blankCol(u, L, lay) {
      const P = lay.all[L.lv - 1];
      // The name of the list (Messengers over its tabs: the same for every tab — a tab switched changes nothing here).
      // the list of an agent names the agent in its head already (QA 19.12.2026, 04: «Агент Коли» twice): no name here
      // nor the name of any list whose pill names it in the head (Agents, Docs, a folder: «Agents» twice); only Messengers,
      // whose head is its search, names itself here
      const ofAgent = !!(P && P.kind === 'agent') || u.root === 'agent' || u.root !== 'messengers';
      const title = ofAgent ? '' : (oneLine((P && P.title) || '') || 'Chats');
      const agent = L.kind === 'agent';
      const line = agent ? 'Pick an agent in the list.' : 'Pick a chat in the list.';
      const c = cached(u, `blank|${L.kind}`, () => {
        const el = make('div', 'lex-unit-empty lex-unit-blank');
        el.appendChild(S.emptyState(Object.assign({ section: agent ? 'agents' : 'messengers', line }, title ? { title } : {})));
        return { el };
      });
      // Another list over it (another agent): only its name changes in place.
      const t = c.el.querySelector('.lex-empty-title');
      if (t && t.textContent !== title) t.textContent = title;
      if (t && t.hidden !== !title) t.hidden = !title;
      return c.el;
    }
    function agentsCol(u, L, sel) {
      const list = agentsList();
      if (!list) return ladder(u, 'agents', 'Agents', null);
      loaded(u, 'agents');
      const c = cached(u, 'agents|0', () => listCard('Agents'));
      const A = d.agents();
      const rows = list.map((a) => {
        // An agent with a screen of its own (Scribe) opens on it, as in the section; its chats are the level under it.
        const r = A.agentLine(a, () => (A.hasScreen && A.hasScreen(a.key)
          ? u.nav.open(screenOf(a, L.lv + 1, 'screen'), pathTo(u, L.lv).concat([a.key])) : pick(u, L.lv, a.key)));
        // Held and moved: the agent as a unit of its own, «agent → chat» (a folder tile of the agent 4×8, wave 4).
        pullable(r, { tile: { kind: 'folder', ref: { agent: a.key } }, list: true });
        return markPicked(r, a.key === sel);
      });
      putRows(c.box, rows.length ? rows : [S.emptyState({ section: 'agents', title: 'No agents yet' })]);
      return c.el;
    }
    // A screen of an agent at the level of its folder: its passport (no `at`), 'log', 'archived', 'screen'.
    const screenOf = (a, lv, at) => ({ kind: 'agent', key: a.key, at, lv,
      who: { screen: 'agent', agent: { key: a.key, name: a.name || a.key }, name: oneLine(a.name || a.key), chatKey: '', at } });
    // Opened (pressed again — closed) over its agent; an agent only shown is picked by it, a chat open under it stays in the
    // path and is back when it closes.
    function toggleScreen(u, L, a, at) {
      const over = pathTo(u, L.lv);
      const kept = u.path;
      active = u.slot;
      u.nav.toggle(screenOf(a, L.lv, at), over.every((k, i) => k === kept[i]) ? kept : over);
    }
    // The head of an agent's column: the face and the name › (the passport, one more level right), Activity, New chat. The
    // same head stands over the column while its chats are read (12.12.2026: a plain title over the skeleton rows stood
    // there first, a head of another look and height).
    function agentHead(u, L, a, colW) {
      const head = make('div', 'lex-today-head lex-unit-agent-head');
      const who = make('button', 'lex-profi-person lex-board-who lex-unit-who');
      who.type = 'button';
      const on = u.nav.isOpen('agent', a.key);
      who.setAttribute('aria-pressed', String(on));
      who.title = `${oneLine(a.name || a.key)}: ${on ? 'close' : 'open'} the passport`;
      who.setAttribute('aria-label', who.title);
      try { who.appendChild(S.agentFace(a.key, { size: 36 })); } catch (_) { /* no face */ }
      const words = make('div', 'lex-profi-person-words');
      words.appendChild(make('div', 'lex-profi-person-name', `${oneLine(a.name || a.key)} ›`));
      // Paused or failed as a whole: under its name, as on the page.
      const st = d.agents().stateLine ? d.agents().stateLine(a.key) : {};
      if (st.sub) words.appendChild(make('div', `lex-profi-person-channel${st.subTone === 'danger' ? ' is-danger' : ''}`, st.sub));
      who.appendChild(words);
      who.addEventListener('click', (e) => { e.stopPropagation(); toggleScreen(u, L, a); });
      head.appendChild(who);
      head.appendChild(make('span', 'lex-board-head-fill'));
      const btn = (d0, label, fn) => {
        const b = make('button', 'wc-icon-btn is-44 lex-board-chat-btn');
        b.type = 'button';
        b.title = label;
        b.setAttribute('aria-label', label);
        b.appendChild(icon(d0));
        b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
        return b;
      };
      // «New chat» stands always; Activity gives way before the name is cut under 60 (lex-section.css, .lex-unit-agent-tools):
      // no room for it at all — in ⋯ (blockItems).
      const tools = make('div', 'lex-unit-agent-tools');
      if (colW >= 310) tools.appendChild(btn(CLOCK_D, 'Activity', () => toggleScreen(u, L, a, 'log')));
      head.append(tools, btn(NEW_D, 'New chat', () => newChat(u, a)));
      return head;
    }
    function agentCol(u, L, sel, colW) {
      const list = agentsList();
      if (list && !agentOf(L.key)) return gone('This agent was removed', 'Its chats are gone with it.', u.id);
      const f = folderOf(L.key);
      if (!f) {
        const el = ladder(u, `agent|${L.key}`, titleOf(u, null, L), null);
        const a0 = agentOf(L.key);
        // The agent known, its chats not yet: its real head over the skeleton rows (the word of the wait goes into it).
        if (a0 && el.firstChild && !el.firstChild.classList.contains('lex-unit-agent-head')) {
          const h0 = agentHead(u, L, a0, colW);
          const word = el.firstChild.querySelector('.lex-unit-word');
          if (word) h0.appendChild(word);
          el.replaceChild(h0, el.firstChild);
          u.agentHead0 = { key: `agent|${L.lv}|${L.key}`, head: h0 };
        }
        return el;
      }
      loaded(u, `agent|${L.key}`);
      const a = agentOf(L.key) || { key: L.key, name: L.key };
      const c = cached(u, `agent|${L.lv}|${L.key}`, () => {
        const x = listCard('');
        // The head that stood over the wait is the same node here: the column's look does not change when its chats come.
        const h0 = u.agentHead0 && u.agentHead0.key === `agent|${L.lv}|${L.key}` ? u.agentHead0.head : null;
        if (h0) { const w0 = h0.querySelector('.lex-unit-word'); if (w0) w0.remove(); x.el.replaceChild(h0, x.head); x.head = h0; }
        u.agentHead0 = null;
        return x;
      });
      const head = agentHead(u, L, a, colW);
      // A head under a press stays till it ends, as the rows do; a head that says the same stays as it stands (12.12.2026:
      // it was a new node at every drawing of the board).
      // (a face whose picture loaded is the same face: its <img> and `has-photo` are left out of the comparison)
      const bare = (x) => { const y = x.cloneNode(true); for (const i of y.querySelectorAll('img')) i.remove(); for (const f of y.querySelectorAll('.has-photo')) f.classList.remove('has-photo'); return y.outerHTML; };
      if (!global.LexBlocks.held(c.head) && !(c.head && c.head.parentNode === c.el && bare(c.head) === bare(head))) {
        c.el.replaceChild(head, c.el.firstChild);
        c.head = head;
      }
      const A = d.agents();
      const rows = [];
      // Its own screen by its own line, as in the list of the agents; «Archived» as at the top of its folder in the section.
      if (A.hasScreen && A.hasScreen(a.key)) rows.push(A.agentLine(a, () => toggleScreen(u, L, a, 'screen')));
      if (f.archived.length && A.archivedLine) rows.push(A.archivedLine(f.archived.length, () => toggleScreen(u, L, a, 'archived')));
      // The order picked in its folder (⋯ → Group and sort), else the days of the board.
      const own = A.groupsOf ? A.groupsOf(a.key, f.chats) : null;
      for (const g of own || dayGroups(f.chats)) {
        if (g.title) rows.push(S.groupLabel(g.title, own ? g.count : undefined));
        for (const ch of g.items) {
          const ref = { kind: 'folder_message', chatKey: ch.chatKey, agent: a.key, title: oneLine(ch.title) || 'Chat' };
          const r = A.line(ch, { agent: { key: a.key, name: a.name || a.key }, open: () => { u.nav.refs.set(ch.chatKey, ref); pick(u, L.lv, ch.chatKey); } });
          // Held and moved: the task chat as a chat tile 4×4 (its press stays the unit's).
          pullable(r, { ref });
          rows.push(markPicked(r, ch.chatKey === sel));
        }
      }
      putRows(c.box, rows.length ? rows : [S.emptyState({ face: S.agentFace(a.key, { size: 48, quiet: true }), title: 'No chats yet', line: 'New chat in the head starts one.' })]);
      return c.el;
    }
    // The screen of a unit closed with nothing drawn by it (a level it stood over is gone).
    function closeEnt(u) { u.nav.close(true); }
    // A screen of an agent, a column of its own; alone — one column, in the place of its agent (wc-board-nav.js place). A chat
    // opened from it is the unit's: its path, as a press of its row.
    function entCol(u, alone) {
      const e = d.entity ? u.nav.entity((s) => d.entity(s.who, {
        key: s.key, id: u.id, slot: `${u.slot}~ent`, close: () => u.nav.close(), up: () => u.nav.up(), hold: (b) => pathMenu(u, b), back: s.who.name, moved: () => u.nav.moved(), note: () => save(u),
        openChat: (ref) => { u.nav.refs.set(ref.chatKey, ref); active = u.slot; return u.nav.pick(agentPath(u, s.lv).concat([ref.chatKey])); },
        newChat: (agent, run) => newChat(u, agent, run),
        openFolder: () => u.nav.close(),
      })) : null;
      if (!e) return null;
      // What was open inside it before a reload.
      if (u.back0) { if (e.restore) e.restore(u.back0); u.back0 = null; }
      e.place(alone);
      return e.el;
    }
    // The path that ends with the agent at the level lv.
    const agentPath = (u, lv) => u.path.slice(0, lv);
    // …from the head of an agent's chat in a list of chats («Agent chats», a folder): in the place of that chat.
    function newChatHere(u, L, agent) {
      const ref = d.chat.newAgentRef(agent);
      u.nav.refs.set(ref.chatKey, ref);
      active = u.slot;
      adopt(u, { path: pathTo(u, L.lv - 1).concat([ref.chatKey]), screen: null }, true);
      if (d.chat.focusField) d.chat.focusField(u.slot);
      return true;
    }
    // «New chat» with an agent: the next column of this unit, the cursor in its field; the layout takes it once it has its
    // key (named). run — the line of the journal it is about.
    function newChat(u, agent, run) {
      const ref = d.chat.newAgentRef(agent, run);
      const path = (u.root === 'agent' ? [] : [agent.key]).concat([ref.chatKey]);
      u.nav.refs.set(ref.chatKey, ref);
      active = u.slot;
      adopt(u, { path, screen: null }, true);
      if (d.chat.focusField) d.chat.focusField(u.slot);
      return true;
    }
    // The tree of «Pages» (Gennady 04.12.2026): the rows of the tree of the section Docs (WcDocs.treeRow, В7.96) — ⋯ and «+»
    // under the cursor, the right button the same menu as ⋯ (WcDocs.pageMenu through d.pageMenu: the window, a page inside,
    // Version history, Copy as Markdown, Move to Trash), «New page» and «Trash» under the tree. Version history and Trash
    // open in this tile, a level over the tree (the section Docs over the tile, «‹» — back).
    function treeCol(u, L, sel) {
      if (!d.doc || !d.doc.known()) { if (d.doc) d.doc.read(); return ladder(u, 'tree', 'Docs', () => d.doc && d.doc.read()); }
      loaded(u, 'tree');
      const W = global.WcDocs;
      const c = cached(u, 'tree|0', () => listCard('Docs'));
      const rows = [];
      const add = (parent) => {
        if (!d.newPage) return;
        Promise.resolve(d.newPage(u.id, parent)).then((pid) => {
          if (!pid) return;
          if (parent) u.open.add(parent);
          active = u.slot;
          pick(u, L.lv, pid);
        });
      };
      const walk = (parent, depth) => {
        for (const p of d.doc.kids(parent)) {
          if (rows.length > 300) return;
          const open = u.open.has(p.id);
          const r = W.treeRow(p, {
            depth, kids: d.doc.hasKids(p.id), open, active: p.id === sel, title: String(p.title || '').replace(/\s+/g, ' ').trim() || 'Untitled',
            onToggle: () => { if (open) u.open.delete(p.id); else u.open.add(p.id); refresh(); },
            onMenu: (anchor) => { if (d.menu && d.pageMenu) d.menu(anchor, d.pageMenu(u.id, p.id)); },
            onAdd: () => add(p.id),
            onOpen: () => pick(u, L.lv, p.id),
          });
          // The row is the press: held and moved, the page comes out as a document tile 4×4 (wave 4).
          pullable(r, { tile: { kind: 'doc', ref: { page: p.id } } });
          markPicked(r, p.id === sel, p.id === L.pvKey);
          rows.push(r);
          if (open) walk(p.id, depth + 1);
        }
      };
      walk(null, 0);
      if (!rows.length) rows.push(make('div', 'lex-today-empty', 'No pages yet.'));
      if (d.newPage) rows.push(W.treeAction('lex-docs-new', 'plus', 'New page', () => add(null)));
      if (d.openTrash) rows.push(W.treeAction('lex-docs-trash', 'trash', 'Trash', () => d.openTrash(u.id)));
      putRows(c.box, rows);
      return c.el;
    }
    function pageCol(u, L, dims, colW) {
      if (!d.doc) return null;
      const el = d.doc.page(`${u.id}~unit`, Object.assign({}, dims, { width: colW }), L.key, (pid) => pick(u, L.lv - 1, pid));
      return el;
    }
    // The list of News (15.12.2026, the board A2): its head is the big words of the themes — «AI · 3DNews · Politics» (the
    // cards of Novostnik under AI, LexMessage.newsTabOf), one at a time, the first open (LexSection.bigWords) — on the ground of a corner, no «News»
    // and no «N new»; the rows are LexMessage.newsRow: no bubble, no line, no dot, three looks by the kind. A press on a word
    // shows that kind's rows at once, nothing is read.
    // The kind of source a unit of News shows: the word pressed in it, else the first word of the feed
    // (LexMessage.newsKindsOf). The list and its right side read the same.
    function newsKindOf(u, cards) {
      const seen = [];
      for (const x of cards || []) if (!seen.includes(x.kind || 'email')) seen.push(x.kind || 'email');
      const kinds = global.LexMessage.newsKindsOf(seen);
      if (!kinds.includes(u.newsKind)) u.newsKind = kinds[0];
      return u.newsKind;
    }
    function newsCol(u, L, sel) {
      const cards = d.news ? d.news.cards() : null;
      if (!cards) return ladder(u, 'news', 'News', null);
      loaded(u, 'news');
      const M = global.LexMessage;
      const c = cached(u, 'news|0', () => listCard(''));
      const seen = [];
      for (const x of cards) if (!seen.includes(x.kind || 'email')) seen.push(x.kind || 'email');
      const kinds = M.newsKindsOf(seen);
      newsKindOf(u, cards);
      const items = kinds.map((k) => ({ id: k, label: M.newsKindName(k) }));
      const old = c.head.querySelector('.lex-today-count');
      if (old) old.remove();
      c.h.hidden = true;
      const selCard = sel ? String(sel).split('|')[0] : null;
      const fill = () => {
        // the word is a theme: the cards of Novostnik stand under AI with the letters, by the time they came out
        const rows = cards.filter((x) => M.newsTabOf(x.kind) === u.newsKind).map((x) => {
          const r = M.newsRow({ kind: x.kind || 'email', title: oneLine(x.title) || 'News', sub: x.description ? oneLine(x.description) : '',
            picture: x.thumbUrl || null, time: x.at ? M.newsAgo(x.at) : '', read: !!x.read, badge: x.badge || null, onOpen: () => openNews(u, L.lv, x) });
          r.dataset.id = `unit:news:${x.id}`;
          // Held and moved: the letter as a chat tile 4×4. The hold opens nothing (nothing is marked read): the letter opens
          // (open_news_item) once its tile stands on the board in view.
          pullable(r, () => newsPull(u, x));
          return markPicked(r, x.id === selCard, x.id === L.pvKey);
        });
        const said = M.newsEmptyWords(u.newsKind);
        putRows(c.box, rows.length ? rows : [S.emptyState({ section: 'news', title: said.title, line: said.line })]);
      };
      let words = c.head.querySelector('.lex-big-words');
      if (!words) {
        words = S.bigWords({ label: 'Kind of source', items, selected: u.newsKind, onSelect: (id) => { u.newsKind = id; c.box.scrollTop = 0; fill(); if (u.nav) u.nav.to(L.lv); refresh(); } });
        c.head.prepend(words);
      } else words.update(items, u.newsKind);
      fill();
      return c.el;
    }
    // The pull of a letter: its chat once known (opened in this window), else not yet.
    // A letter pulled out: its chat when it was opened here, else the letter itself (a chat tile that opens it once it stands
    // on the board in view — wc-board-chat.js letter; holding the row opens nothing and marks nothing read).
    function newsPull(u, card) {
      const n = u.news.get(card.id) || (d.news && d.news.opened ? d.news.opened(card.id) : null);
      const title = oneLine((n && n.title) || card.title) || 'News';
      return n && n.chatKey ? { ref: { kind: 'lex', chatKey: n.chatKey, title } }
        : { ref: { kind: 'news', chatKey: `${LETTER}${card.id}`, title } };
    }
    // A news pressed: its chat is asked for (open_news_item marks it read — only a press does), then it opens in the column.
    function openNews(u, lv, card) {
      const was = u.news.get(card.id);
      if (was && was.chatKey) { pick(u, lv, `${card.id}|${was.chatKey}`); return; }
      u.news.set(card.id, { opening: true, title: card.title });
      pick(u, lv, card.id);
      Promise.resolve(d.news.open(card)).then((r) => {
        if (!r || !r.chatKey) throw new Error('no chat');
        u.news.set(card.id, { chatKey: r.chatKey, title: r.title || card.title });
        card.read = true;
        if (u.path[lv] === card.id) u.nav.pick(u.path.slice(0, lv).concat([`${card.id}|${r.chatKey}`]));
      }).catch((e) => {
        console.warn('[unit] news:', e && e.message);
        u.news.delete(card.id);
        if (u.path[lv] === card.id) u.nav.to(lv);
      });
    }
    // A news nobody pressed: its letter as the feed draws it — its words to select, its links, its menu (nothing is marked
    // read); «Open the news» opens its chat. The chat of a letter is made by that opening, so no live chat stands here. The
    // same node while the letter is the same: a board drawn again under the hand keeps the words selected and the menu open.
    function newsPreview(u, L) {
      const cards = d.news ? d.news.cards() : [];
      const x = (cards || []).find((c) => c.id === L.key);
      if (!x) return null;
      const c = cached(u, `newspv|${x.id}`, () => ({ el: make('section', 'lex-today lex-unit-preview'), sig: '', card: null }));
      c.card = x;
      const sig = JSON.stringify([x.title, x.description, x.body, x.source, x.link, x.at, x.badge]);
      if (c.sig === sig) return c.el;
      c.sig = sig;
      const M = global.LexMessage;
      // The head: the source as the head of an article has it (the face with the site's icon and the name, the board A).
      const head = make('div', 'lex-today-head');
      const pill = M.newsSourcePill({ kind: x.kind || 'email', name: oneLine(x.source) || 'News', icon: M.newsFavicon(x.kind || 'email', [x.link]) });
      pill.classList.add('lex-unit-word');
      head.appendChild(pill);
      const scroll = make('div', 'lex-unit-read');
      scroll.dataset.boardScroll = '1';
      // Its words are selected, as in its chat: the hand there moves no tile (the head does).
      scroll.dataset.noDrag = '1';
      const body = make('div', 'lex-unit-read-card');
      scroll.appendChild(body);
      // The article as its chat shows it (the board A): the top — the title, the line of the reading time and the time, the
      // lead, every picture — and the text in its own look (LexNews.renderText → LexMessage.newsArticleText).
      const parts = M.newsArticleParts(x.body || '', x.description || '');
      const by = [x.author, x.minutes > 0 && global.LexNews ? `${global.LexNews.minutesWord(x.minutes)} чтения` : '', x.at ? M.newsWhenRu(x.at) : '']
        .filter(Boolean).join(' · ');
      body.appendChild(M.newsArticleTop({ title: oneLine(x.title), by, lead: x.description && !parts.leadSaid ? oneLine(x.description) : '', pictures: parts.pictures, badge: x.badge || null }));
      const text = make('div', 'lex-unit-read-text');
      if (global.LexNews && global.LexNews.renderText) global.LexNews.renderText(text, x.body || '', x.description || '');
      else for (const p of String(parts.text).split(/\n{2,}/)) if (p.trim()) text.appendChild(make('p', 'lex-unit-read-p', p.trim()));
      body.appendChild(text);
      // The menu of the letter — the same as in its chat (wc-thread.js newsTurn): Copy, Select, Copy link.
      if (M && M.attachMenu) {
        M.attachMenu(body, {
          text: () => [x.title, x.description, x.body].map((t) => String(t || '').trim()).filter(Boolean).join('\n\n'),
          who: () => oneLine(x.source) || 'News', at: () => x.at || null, host: () => scroll, link: x.link ? () => x.link : null,
        });
      }
      const open = M && M.button ? M.button({ label: 'Open the news' }) : make('button', '', 'Open the news');
      open.classList.add('lex-unit-open');
      open.addEventListener('click', () => openNews(u, L.lv - 1, c.card));
      c.el.replaceChildren(head, scroll, open);
      return c.el;
    }
    // ── the head of the first column: «‹ <parent>»; held — the menu of the whole path ──
    // One node per unit, the same at every drawing: a board drawn again under the press does not take it away.
    function backButton(u, name, colW) {
      let b = u.back;
      if (!b) {
        b = make('button', 'wc-icon-btn lex-board-chat-btn lex-board-back lex-unit-back');
        b.type = 'button';
        b.append(icon(BACK_D), make('span', 'lex-unit-back-name'));
        N.pressBack(b, () => backTo(u), (anchor) => pathMenu(u, anchor));
        u.back = b;
      }
      b.title = `Back to ${name}`;
      b.setAttribute('aria-label', b.title);
      b.classList.toggle('has-name', colW >= NAME_W);
      b.lastChild.hidden = colW < NAME_W;
      if (b.lastChild.textContent !== name) b.lastChild.textContent = name;
      return b;
    }
    // «‹»: the last level on the screen goes, the level it names comes back at the left.
    const searchOf = (u) => (u.root === 'messengers' && d.lists && d.lists.searchAt ? d.lists.searchAt(u.slot) : null);
    const backTo = (u) => { up(u); const s = searchOf(u); if (s && s.isOpen) setTimeout(() => { if (s.field.isConnected) s.focus(false); }, 0); };
    const up = (u) => { const L = u.lay && [...u.lay.all].reverse().find((x) => !x.pv && x.kind !== 'ent'); if (L) u.nav.up(L.lv); };
    // The levels with what is inside the screen of an agent in the place of its one (wc-board-nav.js levels).
    function levelsIn(u, list) {
      const s = u.nav.screen;
      const ls = s && s.kind === 'agent' ? u.nav.levels() : [];
      return ls.length ? list.filter((L) => L.kind !== 'ent').concat(ls) : list;
    }
    // The whole path, the level that stands last checked: an item makes its level the last one.
    function pathMenu(u, anchor) {
      if (!d.menu || !u.lay) return;
      const stand = levelsIn(u, u.lay.all.filter((L) => !L.pv));
      const last = stand[stand.length - 1];
      d.menu(anchor, [{ head: 'Path' }].concat(stand.map((L) => ({ label: L.title, checked: L === last, onSelect: () => { if (L !== last) { if (L.go) L.go(); else u.nav.to(L.lv); } } }))));
    }
    // ── the unit ──
    // What the unit shows at a width: its levels, the screen open over them, the columns. Nothing is changed by looking
    // (stale — the screen open stood over a level that is gone). parts — the columns it may show, by its columns on the
    // board (LexBlocks.levels of dims.cells.w, Gennady 07.12.2026: 3/8 one block, 4/8 two).
    function look(u, root, block, width, parts) {
      let full = levelsOf(root, u.path, u.rootKey);
      // A tab that is not in the row any more (a folder of his deleted, a built-in one taken off): All, the chat under it stays.
      if (root === 'messengers' && full[1] && d.lists && d.lists.known()) full[1].key = d.lists.tabIn(full[1].key);
      // An agent removed: its level says so and nothing stands after it (its chats are gone with it).
      if (root === 'agents' && full[1] && agentsList() && !agentOf(full[1].key)) full = full.slice(0, 2);
      if (root === 'agent' && agentsList() && !agentOf(u.rootKey)) full = full.slice(0, 1);
      // A leaf whose thing is not there any more keeps its level (the empty state says so); nothing to cut here.
      const leafL = full[full.length - 1];
      const s = u.nav.screen;
      let levels = full;
      let ent = null;
      if (s && s.kind === 'agent') {
        const host = full.find((L) => L.kind === 'agent' && L.key === s.key && L.lv === s.lv);
        // Over its agent: a chat open under it waits in the path.
        if (host) { ent = 'agent'; levels = full.slice(0, host.lv + 1); }
      } else if (s && (leafL.kind === 'chat' || leafL.kind === 'letter')) {
        const c = chatOf(u, root, leafL, full, block);
        if (c === undefined || (c && c.ref && global.LexBlocks.refKey(c.ref) === s.key)) ent = 'chat';
      }
      const lay = layoutOf(levels, width, { preview: (L) => previewKey(u, root, L, block), blank: blankOf, ent, parts });
      for (const L of lay.all) L.title = L.blank ? '' : titleOf(u, root, L, lay.all, block, lay);
      return { lay, leafL, stale: !!s && !ent };
    }
    // ── over a reload (d.kept) ──
    function save(u) {
      if (!u.kept || !d.kept) return;
      const sc = u.nav.save().screen;
      const v = {};
      if (sc && sc.who) { v.screen = sc; const n = u.nav.screen && u.nav.screen.node; const p = n && n.position ? n.position() : u.back0; if (p) v.p = p; }
      if (u.open.size) v.open = [...u.open];
      if (u.find && u.find.text) v.find = { i: u.find.i, text: u.find.text };
      d.kept.write(u.slot, 'unit', Object.keys(v).length ? v : null);
    }
    function standAgain(u) {
      if (u.kept || !d.kept) return;
      const v = d.kept.take(u.slot, 'unit');
      if (v === undefined) return;
      u.kept = true;
      if (!v) return;
      for (const id of Array.isArray(v.open) ? v.open : []) u.open.add(String(id));
      if (v.find && v.find.text) u.find = { i: Number(v.find.i) || 0, text: String(v.find.text), still: true };
      if (v.screen && v.screen.who && !u.nav.screen) { if (v.screen.kind === 'chat') v.screen.who.p0 = v.p || null; else u.back0 = v.p || null; u.nav.stand(v.screen); }
    }
    // ── the borders of the columns (Gennady 02.12.2026, «Границы колонок»; wc-board-nav.js splitter) ──
    // The width of a side column of the unit by its border: `key` — its kind ('ent' — the screen of whom a chat is with).
    // While the hand goes the column follows it (u.liveSplit — a drawing of the board meanwhile keeps it); released, the
    // tile keeps it (d.setSplit: the layout, one step of undo). The columns that gave way for lack of room keep what they
    // show (else the column let go would jump when the others take their own back).
    function sashSpec(u, key, sign, zone, label) {
      const col = (k) => {
        const x = u.wd && u.wd.sides.find((s) => s.key === k);
        if (!x || !u.el) return null;
        if (x.i === 'ent') return { x, el: u.el.querySelectorAll(':scope > .lex-unit-col')[u.wd.flex] || null };
        return { x, el: u.el.querySelectorAll(':scope > .lex-unit-col')[x.i] || null };
      };
      return {
        label, sign, zone,
        range: () => (u.wd ? N.sideRange(u.wd, key, u.width) : null),
        set(px) {
          u.liveSplit = Object.assign({}, u.liveSplit || {}, { [key]: px });
          const c = col(key);
          if (!c || !c.el) return;
          if (c.x.i === 'ent') c.el.style.setProperty('--lex-ent-w', `${px}px`); else c.el.style.width = `${px}px`;
        },
        clear() { if (u.liveSplit) delete u.liveSplit[key]; },
        // Kept as shares of the tile's width (Gennady 07.12.2026: a border keeps its share as the tile grows); a px of
        // before still in the set becomes a share by the width now.
        done(px) {
          const next = Object.assign({}, u.split || {});
          const sh = (v) => N.shareOf(v, u.width);
          if (px == null) delete next[key];
          else {
            next[key] = sh(px);
            for (const x of (u.wd ? u.wd.sides : [])) if (x.key !== key && x.px < x.want) next[x.key] = sh(x.px);
          }
          for (const k of Object.keys(next)) if (Number(next[k]) >= 1) next[k] = sh(next[k]);
          if (u.liveSplit) delete u.liveSplit[key];
          const ok = d.setSplit ? d.setSplit(u.id, Object.keys(next).length ? next : null) : false;
          if (!ok) refresh();
        },
      };
    }
    // ── the list hidden (В7.120, Gennady 04.12.2026, as the sidebar of Notion; one place 07.12.2026) ──
    // The columns before the open thing go; it takes the whole tile. One button, one node for the life of the unit, a child
    // of the unit itself at its top left corner — never moved from head to head (Gennady 07.12.2026: it popped up on the
    // hover over the feed, blinked as the chat was drawn and lay over the first message; in Docs the list over the page hid
    // it, so nothing pinned the list). The head under it keeps the room for it: the first list, the open thing while the
    // list is hidden, the list over it. The mouse on the left edge of the tile (8) or on the button — the list slides in
    // over the open thing (transform, 200 ms); a row picked or the mouse away — it slides out; the button — it stands
    // again (pinned), the button again — it hides. ⌘\ does the same. Kept in the tile (`hide`), as `split`.
    const HIDE_KEY = '⌘\\';
    function panelButton(u) {
      let b = u.panel;
      if (!b) {
        b = make('button', 'wc-icon-btn lex-unit-panel');
        b.type = 'button';
        // The list hides or stands at once; the layout is saved behind it — no ring and no tick on the button (lex-busy.js):
        // in the Mac app the save took over 500 ms and the button showed «✓» for a second in place of its icon (07.12.2026).
        b.dataset.lexBusy = 'off';
        b.appendChild(icon(PANEL_D));
        b.addEventListener('click', (e) => { e.stopPropagation(); setHidden(u, !u.hidden); });
        b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && u.hidden) peekShow(u, true); });
        b.addEventListener('pointerleave', (e) => peekLeave(u, e));
        u.panel = b;
      }
      const what = u.root === 'docs' ? 'pages' : 'list';
      b.title = `${u.hidden ? 'Show' : 'Hide'} ${what} ${HIDE_KEY}`;
      b.setAttribute('aria-label', `${u.hidden ? 'Show' : 'Hide'} ${what}`);
      b.setAttribute('aria-expanded', String(!u.hidden));
      b.classList.toggle('is-in', !!u.hidden);
      return b;
    }
    function setHidden(u, on) {
      if (!u.canHide || !d.setHide) return false;
      u.peekOn = false;
      peekStay(u);
      return d.setHide(u.id, !!on);
    }
    // The list goes 350 ms after the mouse left the button, the list and the edge — one zone (as the rail of the spaces,
    // RAIL_HIDE_MS in wc-app.js): back in any of them in that time, it stays.
    const PEEK_HIDE_MS = 350;
    function peekShow(u, on) {
      clearTimeout(u.peekTimer);
      u.peekTimer = null;
      if (!u.hidden || !u.peek) on = false;
      u.peekOn = !!on;
      if (u.peek) u.peek.classList.toggle('is-open', u.peekOn);
      if (u.el) u.el.classList.toggle('is-peek', u.peekOn);
    }
    // Away from the edge, the list over the open thing and the button — it goes; a menu of its row (⋯) keeps it.
    function peekLeave(u, e) {
      const to = e && e.relatedTarget;
      const inside = (n) => !!(n && to && (n === to || n.contains(to)));
      if (inside(u.peek) || inside(u.edge) || inside(u.panel) || inside(document.getElementById('wc-menu'))) return;
      if (!u.peekOn || u.peekTimer) return;
      u.peekTimer = setTimeout(() => { u.peekTimer = null; peekShow(u, false); }, PEEK_HIDE_MS);
    }
    // Back in the zone before the list went: it stays.
    function peekStay(u) { clearTimeout(u.peekTimer); u.peekTimer = null; }
    function peekParts(u) {
      if (!u.peek) {
        u.peek = make('div', 'lex-unit-peek lex-live-cover');
        u.peek.addEventListener('pointerleave', (e) => peekLeave(u, e));
        u.peek.addEventListener('pointerenter', () => peekStay(u));
        u.edge = make('div', 'lex-unit-edge lex-live-cover');
        u.edge.setAttribute('aria-hidden', 'true');
        u.edge.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') peekShow(u, true); });
        u.edge.addEventListener('pointerleave', (e) => peekLeave(u, e));
      }
      return u;
    }
    function tile(id, dims, block) {
      const root = rootOf(d.kindOf(id), block && block.ref);
      // The unit of one agent has no list of rows of its own to fall back to: it stands at any size, one column (a stack).
      if (!root || (!roomy(dims) && root !== 'agent')) return null;
      const u = unitOf(id, block);
      u.root = root;
      u.rootKey = root === 'agent' ? String(block.ref.agent) : null;
      u.ref = (block && block.ref) || null;
      standAgain(u);
      const width = Math.max(0, Number(dims.width) || 0);
      const { lay, leafL, stale } = look(u, root, block, width, partsOf(dims));
      if (stale) closeEnt(u);
      // The widths: the open thing flexes, the others keep what Gennady set by their borders (the tile's `split`; while a
      // border is in the hand — what it says now), wc-board-nav.js widthsOf.
      u.split = (block && block.split) || null;
      // A unit of chats (Messengers, a list of chats) stands its list at 320 until its border is moved (В7.140, «Вариант 3»,
      // Gennady 08.12.2026: the list 320 beside its chat, Big3 and Small3).
      const wOpt = { ent: lay.inside && lay.screen === 'beside', split: Object.assign({}, u.split || {}, u.liveSplit || {}), listPx: root === 'messengers' || root === 'chats' ? 320 : 0 };
      const wdAll = N.widthsOf(lay.vis, width, wOpt);
      // The list hidden (В7.120): the columns before the open thing (`h` of them) stand in the list over it, at their own
      // widths; the rest share the tile. Too narrow for two columns — one, as before, and no button.
      u.canHide = lay.vis.length >= 2 && wdAll.flex > 0;
      u.hidden = u.canHide && !!(block && block.hide);
      const h = u.hidden ? wdAll.flex : 0;
      u.h = h;
      const wd = h ? N.widthsOf(lay.vis.slice(h), width, wOpt) : wdAll;
      u.wd = wd;
      u.width = width;
      const ws = wd.ws;
      // A row picked (the path moved) or the list shown again: the list over the open thing goes.
      const pathNow = u.path.join('\n');
      if (!u.hidden || pathNow !== u.peekPath) u.peekOn = false;
      u.peekPath = pathNow;
      const chatSlot = u.slot;
      const fixed = ws.reduce((a, w) => a + (w || 0), 0);
      const nFlex = ws.filter((w) => w == null).length || 1;
      if (!u.el) {
        u.el = make('section', 'lex-today lex-board-unit-root');
        u.el.addEventListener('pointerdown', () => { active = u.slot; }, true);
      }
      u.el.dataset.root = root;
      // A unit of chats (Messengers, a list of chats): its list wears the look of a list of chats (lex-section.css, В7.140).
      u.el.classList.toggle('is-chats', root === 'messengers' || root === 'chats');
      u.el.dataset.cols = String(lay.vis.length);
      u.el.setAttribute('aria-label', lay.all[0] ? lay.all[0].title : 'List');
      for (const c of u.cols.values()) c.used = false;
      u.waitUsed = new Set();
      const cols = [];
      // The passport moves to another column when the width changes their number: its scroll stays (a corner pulled draws
      // the tile past the board's own keepState).
      const scr = u.nav.screen;
      const entBody = scr && scr.node ? [...scr.node.el.querySelectorAll('.lex-section-body, .lex-board-ent-body')].find((n) => n.scrollTop > 0) || null : null;
      const entTop = entBody ? entBody.scrollTop : 0;
      let chatShown = false;
      let chatMissing = false;
      // The open thing: the last level picked (not the root, in the path), a leaf that stands by itself (a chat, a letter, a
      // page nobody pressed — pulled out as a pressed one, Gennady 30.11.2026) — or the passport of the agent beside it. Its
      // head pulls it out (wave 4); «Open as a block» of ⋯ does the same.
      const picked = u.path.length;
      const isPicked = (L) => !L.pv && L.lv > 0 && L.lv <= picked && L.kind !== 'ent';
      const openL = [...lay.vis].reverse().find((L) => L.kind === 'ent' || isPicked(L) || (L.pv && !L.blank && isLeaf(L.kind))) || null;
      // The list picked last beside a leaf nobody pressed: its head pulls it too.
      const listL = openL && openL.pv ? [...lay.vis].reverse().find(isPicked) || null : null;
      const onBoard = d.onBoard ? d.onBoard() : null;
      u.openSpec = null;
      // The lists picked above the open thing (Telegram over its chat, an agent over its task chat), folded or shown: ⋯ of
      // the tile opens each as a block too — a column head has no ⋯ of its own (the reviewer's pass of 30.11.2026).
      u.levelSpecs = lay.all.filter((L) => !L.pv && L.lv > 0 && L.lv <= picked && L !== openL && !isLeaf(L.kind) && L.kind !== 'ent')
        .map((L) => ({ title: oneLine(L.title || ''), spec: headPull(u, L, null) })).filter((x) => x.spec);
      const peekCols = [];
      lay.vis.forEach((L, i) => {
        const j = i - h;
        const w = j < 0 ? wdAll.ws[i] : ws[j];
        const colW = w != null ? w : Math.max(0, (width - fixed) / nFlex);
        const sel = L.kind === 'ent' ? null : (lay.all[L.lv + 1] && !lay.all[L.lv + 1].pv ? lay.all[L.lv + 1].key : null);
        const first = i === 0 && lay.folded.length > 0;
        let node = null;
        let leafBack = false;
        let leafRef = null;
        try {
          if (L.blank) node = blankCol(u, L, lay);
          else if (L.kind === 'chats') node = chatsCol(u, root, L, block, lay, Object.assign({}, dims, { width: colW, size: 'L' }), sel);
          else if (L.kind === 'agents') node = agentsCol(u, L, sel);
          else if (L.kind === 'agent') node = agentCol(u, L, sel, colW);
          else if (L.kind === 'tree') node = treeCol(u, L, sel);
          else if (L.kind === 'news') node = newsCol(u, L, sel);
          else if (L.kind === 'ent') { node = entCol(u, lay.screen === 'alone'); leafBack = first; }
          else if (L.pv && L.kind === 'letter') {
            node = newsPreview(u, L);
            const card = node ? ((d.news && d.news.cards()) || []).find((x) => x.id === L.key) : null;
            leafRef = card ? newsPull(u, card).ref : null;
          }
          else if (L.kind === 'page') node = pageCol(u, L, dims, colW);
          else if (L.kind === 'chat' || L.kind === 'letter') {
            const c = chatOf(u, root, L, lay.all, block);
            if (c === undefined) node = ladder(u, `leaf|${L.key}`, L.title, null);
            else if (!c) { chatMissing = true; node = gone(L.kind === 'letter' ? 'This news is gone' : 'This chat was deleted', 'It is not in this list any more.', id); }
            else {
              loaded(u, `leaf|${L.key}`);
              u.nav.refs.set(L.key, c.ref);
              leafRef = isNew(c.ref) ? null : c.ref;
              // A thing from outside replaced the chat open here (wc-board-nav.js came): its head has «‹ <that chat>»
              // even where the list stands beside it (Gennady 07.12.2026).
              const came = !first && !L.pv && L.lv >= u.nav.path.length ? u.nav.cameFrom : null;
              const cameRef = came ? u.nav.refs.get(came[came.length - 1]) : null;
              node = d.chat.leaf(chatSlot, c.ref, {
                nav: u.nav, now: u.pressed, archived: c.archived,
                back: first || came ? () => backTo(u) : null,
                backTo: first ? (searchOf(u) && searchOf(u).isOpen ? 'Search' : lay.folded[lay.folded.length - 1].title) : came ? oneLine((cameRef && cameRef.title) || 'the chat before') : null,
                hold: first ? (anchor) => pathMenu(u, anchor) : null,
                // one action in one place (QA 19.12.2026, 12: two pencils in Профи): the head of the agent's column beside
                // the chat has «New chat» already — the chat's head has none while that column stands
                newChat: root === 'agents' || root === 'agent' ? (lay.vis.slice(u.h || 0).some((x) => x && x.kind === 'agent') ? null : (a) => newChat(u, a)) : (a) => newChatHere(u, L, a),
              });
              chatShown = true;
              leafBack = first;
            }
          }
        } catch (e) { console.warn('[unit] column:', L.kind, e && e.message); node = null; }
        if (!node) node = make('div', 'lex-unit-empty');
        const col = cached(u, `col|${i}`, () => ({ el: make('div', 'lex-unit-col') })).el;
        col.dataset.lv = String(L.lv);
        col.dataset.kind = L.kind;
        col.tabIndex = -1;
        col.classList.toggle('is-flex', w == null);
        col.classList.toggle('is-preview', !!L.pv);
        col.classList.toggle('is-current', u.cur === j);
        col.style.width = w != null ? `${w}px` : '';
        if (wd.ent != null && j === wd.flex) col.style.setProperty('--lex-ent-w', `${wd.ent}px`); else col.style.removeProperty('--lex-ent-w');
        // The head of the first column: «‹ <parent>» (a chat and a passport have their own); the path folded is its menu.
        // The screen of a chat alone in its column has the head: «‹ <the chat>».
        const head = node.querySelector ? (lay.inside && lay.screen === 'alone' && node.querySelector('.lex-board-ent > .lex-today-head')) || node.querySelector('.lex-board-sec.is-sub .lex-today-head') || node.querySelector('.lex-today-head') : null;
        if (head) {
          if (first && !leafBack) {
            const b = backButton(u, lay.folded[lay.folded.length - 1].title, colW);
            if (head.firstChild !== b) head.insertBefore(b, head.firstChild);
          } else if (u.back && node.contains(u.back)) u.back.remove();
          // The path folded is no second line under the head any more (05.12.2026: «Messengers › Коля» stood over the feed):
          // the way back is «‹», and «‹» held is the menu of the whole path (pathMenu).
          if (u.bar && u.bar.isConnected) u.bar.remove();
          // The button of the list (В7.120) stands at the top left corner of the unit (below): the head under it keeps its
          // room — the first list, the list over the open thing, and the open thing while the list is hidden.
          head.classList.toggle('lex-unit-head-room', u.canHide && (i === 0 || (u.hidden && j === 0)));
        }
        // The head of the open thing pulls it out; the passport column — by its own head (the whole screen is marked:
        // its body is no place to start a gesture). The rows of a list say «on board» for what stands as a tile.
        const hp = (L === openL || (listL && L === listL)) && (L.kind !== 'chat' && L.kind !== 'letter' ? true : !!leafRef) ? headPull(u, L, leafRef) : null;
        if (L === openL) u.openSpec = hp;
        if (L.kind === 'ent') u.nav.screen.node.pullBy(hp);
        else if (head && !(head.parentNode && head.parentNode.classList.contains('lex-board-ent'))) setPull(head, hp);
        if (!isLeaf(L.kind) && L.kind !== 'ent') markBoard(node, onBoard);
        const parts = [node];
        if (u.find && u.find.i === i) parts.unshift(findBar(u, node));
        if (col.childNodes.length !== parts.length || [...col.childNodes].some((n, j) => n !== parts[j])) col.replaceChildren(...parts);
        if (u.find && u.find.i === i) filterRows(node, u.find.text);
        if (j < 0) peekCols.push(col); else cols.push(col);
      });
      // The borders between the columns (wc-board-nav.js splitter): each widens the column on the side away from the one that
      // flexes; its zone lies over that column.
      const row = [];
      cols.forEach((c, i) => {
        if (i > 0) {
          const left = wd.flex > i - 1;
          const side = wd.sides.find((x) => x.i === (left ? i - 1 : i));
          if (side) {
            const what = side.key === 'ent' ? 'the card' : 'the list';
            const sp = sashSpec(u, side.key, left ? 1 : -1, left ? 'left' : 'right', `Resize ${what}`);
            const sh = cached(u, `sash|${i}`, () => ({ sash: N.splitter(sp) }));
            sh.sash.update(sp);
            sh.el = sh.sash.el;
            row.push(sh.el);
          }
        }
        row.push(c);
      });
      if (h) {
        peekParts(u);
        u.peek.style.width = `${lay.vis.slice(0, h).reduce((a, L, i) => a + (wdAll.ws[i] || 0), 0)}px`;
        if (u.peek.childNodes.length !== peekCols.length || [...u.peek.childNodes].some((n, k) => n !== peekCols[k])) u.peek.replaceChildren(...peekCols);
        row.push(u.edge, u.peek);
      }
      // The button of the list: first in the row (absolute, over the list that slides in by its z), at the same place in every
      // state. Not last: the last column must stay :last-child — its head keeps room for ✕ of the whole board (07.12.2026:
      // the button last left «Close the agent» under that ✕).
      if (u.canHide) row.unshift(panelButton(u));
      u.el.classList.toggle('is-hidden-list', !!h);
      peekShow(u, u.peekOn);
      // In place: a node that stays is not taken out and put back (07.12.2026: the button of the list, under the mouse that
      // pressed it, was told «enter» again by the browser and slid the list it had just hidden back over the chat).
      if (u.el.childNodes.length !== row.length || [...u.el.childNodes].some((n, j) => n !== row[j])) {
        const keep = new Set(row);
        for (const n of [...u.el.childNodes]) if (!keep.has(n)) n.remove();
        row.forEach((n, j) => { if (u.el.childNodes[j] !== n) u.el.insertBefore(n, u.el.childNodes[j] || null); });
      }
      // The chat of a column closed (its level is not in the path any more, or the chat is gone). Gone — its frame goes. Closed
      // by «‹» — its frame stays parked for the next chat pressed in this column (02.12.2026: in a stack every press loaded the
      // whole page anew in a new frame, 0.3–0.9 s; the parked one takes the next chat as a press, from its copy). A chat that
      // only has no column now (the width, a list read again) is hidden and kept: it comes back as it stood.
      const chatKept = chatShown || ((leafL.kind === 'chat' || leafL.kind === 'letter') && !chatMissing);
      if (!chatKept && u.leafOn && d.chat) {
        if (!chatMissing && d.chat.parkLeaf) d.chat.parkLeaf(chatSlot); else d.chat.dropLeaf(chatSlot);
      }
      u.leafOn = chatShown || (u.leafOn && chatKept);
      for (const [k, c] of [...u.cols]) if (!c.used) u.cols.delete(k);
      // A column that waited and is not on the screen any more: its ladder stops (its word with it).
      for (const k of [...u.wait.keys()]) if (!u.waitUsed.has(k)) loaded(u, k);
      if (entTop && entBody && u.el.contains(entBody) && Math.abs(entBody.scrollTop - entTop) > 1) entBody.scrollTop = entTop;
      u.lay = lay;
      save(u);
      return u.el;
    }

    // ── ⌘F in a column: its rows filtered by the words typed ──
    function findBar(u, node) {
      u.find.node = node;
      if (u.find.bar) return u.find.bar;
      const bar = make('div', 'lex-unit-find');
      const still = u.find.still;
      const input = make('input', 'lex-unit-find-input');
      input.type = 'search';
      input.placeholder = 'Search in this list';
      input.setAttribute('aria-label', 'Search in this list');
      input.value = u.find.text || '';
      input.addEventListener('input', () => { if (!u.find) return; u.find.text = input.value; filterRows(u.find.node, input.value); save(u); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); u.find = null; refresh(); } });
      bar.appendChild(input);
      u.find.bar = bar;
      if (!still) setTimeout(() => { if (input.isConnected && document.activeElement !== input) input.focus(); }, 0);
      return bar;
    }
    function filterRows(node, text) {
      const t = String(text || '').trim().toLowerCase();
      for (const r of node.querySelectorAll('.lex-section-row, .lex-docs-row:not(.is-action)')) r.hidden = !!t && !r.textContent.toLowerCase().includes(t);
    }
    function onKey(e) {
      if (!active) return;
      const u = units.get(active);
      if (!u || !u.el || !u.el.isConnected || !u.lay) return;
      const t = e.target;
      // A border of the columns in the keys (wc-board-nav.js splitter): ← and → move it, not the column.
      if (t && t.classList && t.classList.contains('lex-split')) return;
      const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
      // The keyboard is the unit's where the hand worked last: inside it, on nothing, or on the board around it — a press
      // on the board hands the keys to the board (lex-board.js gesture: Escape must reach it), and the unit is still there.
      const ae = document.activeElement;
      const mine = u.el.contains(ae) || ae === document.body || !ae || (ae.classList && ae.classList.contains('lex-board') && ae.contains(u.el));
      const cmdF = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === 'f';
      if (cmdF) {
        if (!mine) return;
        // The column with the cursor (counted on the screen: a hidden list is not one of them).
        const i = Math.min(u.lay.vis.length - 1, (u.cur >= 0 ? u.cur : 0) + (u.h || 0));
        const L = u.lay.vis[i];
        e.preventDefault();
        e.stopPropagation();
        if (L && (L.kind === 'chat' || (L.kind === 'letter' && !L.pv)) && d.chat && d.chat.findIn(u.slot)) return;
        // The list of «Messengers» has a search of its own, by the server: the cursor in its field.
        const s = L && L.kind === 'chats' ? searchOf(u) : null;
        if (s && s.field.isConnected) { s.focus(); return; }
        u.find = { i, text: '' };
        refresh();
        return;
      }
      // ⌘\ — the list hidden or shown (В7.120); a chat in its frame tells it (wc-app.js, the word 'key').
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === '\\') {
        if (!mine || !u.canHide) return;
        e.preventDefault();
        e.stopPropagation();
        setHidden(u, !u.hidden);
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (!mine) return;
      const n = u.el.querySelectorAll(':scope > .lex-unit-col').length;
      const was = u.cur < 0 ? n - 1 : u.cur;
      const next = Math.max(0, Math.min(n - 1, was + (e.key === 'ArrowRight' ? 1 : -1)));
      e.preventDefault();
      u.cur = next;
      const cols = u.el.querySelectorAll(':scope > .lex-unit-col');
      cols.forEach((c, j) => c.classList.toggle('is-current', j === next));
      const c = cols[next];
      if (c) { try { c.focus({ preventScroll: true }); } catch (_) { c.focus(); } }
    }
    if (typeof document !== 'undefined') document.addEventListener('keydown', onKey, true);

    // A row of a list of chats pressed in a unit: the path takes its chat (in the level of its column).
    function press(blockId, row, ref) {
      const slot = slotOf(blockId);
      const u = units.get(slot);
      if (!u || !u.el || !u.el.contains(row)) return false;
      const col = row.closest('.lex-unit-col');
      const lv = col ? Number(col.dataset.lv) : NaN;
      if (!Number.isFinite(lv)) return false;
      const key = ref.chatKey || (ref.order ? `__lex_profi__${ref.order}` : '');
      if (!key) return false;
      u.nav.refs.set(key, ref);
      active = slot;
      if (u.root === 'messengers' && d.lists.opened) d.lists.opened(key);
      pick(u, lv, key);
      return true;
    }
    // A chat picked in the search of the list (lex-search.js): the path takes it as a press of its row does, the cursor stays
    // in the search; a stack of one column — on «‹» of the chat.
    function found(blockId, ref) {
      const slot = slotOf(blockId);
      const u = units.get(slot);
      const L = u && u.el && u.el.isConnected && u.lay ? u.lay.all.find((x) => x.kind === 'chats') : null;
      const key = String(ref.chatKey || (ref.order ? `__lex_profi__${ref.order}` : ''));
      if (!L || !key) return false;
      u.nav.refs.set(key, ref);
      active = slot;
      u.pressed = true;
      const path = pathTo(u, L.lv).concat([key]);
      if (path.join('\n') !== u.path.join('\n')) {
        if (d.chat && d.chat.quiet) d.chat.quiet(slot);
        u.nav.pick(path);
      }
      setTimeout(() => {
        const s = searchOf(u);
        if (s && s.field.isConnected && s.found.clientHeight) return;
        const b = u.el.isConnected ? u.el.querySelector('.lex-board-back') : null;
        if (b) b.focus({ preventScroll: true });
      }, 0);
      return true;
    }
    // Escape in the chat of a stack opened over the search: the results again. → true when it went back.
    function searchBack(id) {
      const u = units.get(slotOf(id));
      const s = u ? searchOf(u) : null;
      if (!s || !s.isOpen || s.field.isConnected || !u.el || !u.el.isConnected) return false;
      backTo(u);
      return true;
    }

    // A chat let go over this unit (wave 4, lex-board.js dock): where it would open here — the path — when this unit's own
    // lists hold it (not «every row»: a folder holds its chats only), else null. go() opens it on the screen (the layout
    // gets the path in the board's change) → what undoes it.
    function dock(id, ref) {
      const u = units.get(slotOf(id));
      if (!u || !u.el || !u.el.isConnected || !ref || !u.root) return null;
      const key = String(ref.chatKey || (ref.order ? `__lex_profi__${ref.order}` : ''));
      if (!key) return null;
      const agentish = !!(ref.agent || ref.kind === 'agent' || ref.kind === 'folder_message');
      const has = (kind, o) => !!(d.lists && d.lists.has && d.lists.has(kind, u.id, o, key));
      let path = null;
      if (u.root === 'agents') { if (agentish && ref.agent && agentOf(String(ref.agent))) path = [String(ref.agent), key]; }
      else if (u.root === 'agent') { if (agentish && String(ref.agent || '') === u.rootKey) path = [key]; }
      else if (u.root === 'messengers') {
        if (!agentish && ref.kind !== 'lex') {
          const cur = u.path[0] || 'all';
          if (has('messenger', { tab: cur })) path = [cur, key];
          else if (cur !== 'all' && has('messenger', { tab: 'all' })) path = ['all', key];
        }
      } else if (u.root === 'chats') {
        if (has(listKind('chats', u.id), { ref: u.ref })) path = [key];
      } else if (u.root === 'news') {
        for (const [card, n] of u.news) if (n && n.chatKey === key) { path = [`${card}|${key}`]; break; }
      }
      if (!path) return null;
      return { path, go: () => {
        u.nav.refs.set(key, ref);
        // Opened by a drop, not a press: its field leaves the cursor on the board (⌘Z undoes the drop there).
        if (d.chat && d.chat.quiet) d.chat.quiet(u.slot);
        return adopt(u, { path, screen: null }, true);
      } };
    }
    // A chat opened here not by its row: the pencil «New chat» of «Chats» (not kept in the layout till it has a key —
    // named), a chat opened from outside. true — it opens here; false — this unit does not hold it; null — no unit stands.
    // block — its tile goes on the whole board next (a small list is no unit yet): a new chat is taken by its path ahead.
    function openIn(id, ref, block) {
      if (block) {
        if (!isNew(ref) || rootOf(d.kindOf(id), block.ref) !== 'chats') return null;
        const made = unitOf(id, block);
        made.root = 'chats';
        made.nav.refs.set(ref.chatKey, ref);
        active = made.slot;
        adopt(made, { path: [ref.chatKey], screen: null }, true);
        return true;
      }
      const u = units.get(slotOf(id));
      if (!u || !u.el || !u.el.isConnected || !u.root || !ref) return null;
      if (isNew(ref) && ref.agent && (u.root === 'agents' || u.root === 'agent')) return newChat(u, { key: ref.agent, name: ref.name }, ref.run);
      const fresh = isNew(ref) && u.root === 'chats';
      const place = fresh ? { path: [ref.chatKey] } : dock(id, ref);
      if (!place) return false;
      u.nav.refs.set(place.path[place.path.length - 1], ref);
      active = u.slot;
      // What stood open here goes back by «‹» (wc-board-nav.js came): a thing from outside replaced it.
      const was = u.nav.path;
      if (fresh) adopt(u, { path: place.path, screen: null }, true);
      else if (!u.nav.pick(place.path)) refresh();
      if (was.length >= place.path.length) u.nav.came(was);
      return true;
    }
    // A chat asked from outside (a notification, a link): 'open' — it stands open here, 'has' — the lists of this unit hold
    // it, 'wait' — they are not read yet, null — no.
    function holds(id, ref) {
      const u = units.get(slotOf(id));
      if (!u || !u.el || !u.el.isConnected || !u.root || !ref) return null;
      const key = String(ref.chatKey || (ref.order ? `__lex_profi__${ref.order}` : ''));
      const last = u.path[u.path.length - 1] || '';
      if (key && (last === key || last.endsWith(`|${key}`))) return 'open';
      if (dock(id, ref)) return 'has';
      if ((u.root === 'messengers' || u.root === 'chats') && d.lists && !d.lists.known()) return 'wait';
      return u.root === 'agents' && ref.agent && !agentsList() ? 'wait' : null;
    }
    // A screen of an agent asked from outside (Cmd+H of Scribe): the level of that agent here. at — as of screenOf.
    const agentLevel = (u, key) => (u.root === 'agent' ? (u.rootKey === key ? 0 : -1) : u.root === 'agents' && agentOf(key) ? 1 : -1);
    function holdsScreen(id, key, at) {
      const u = units.get(slotOf(id));
      if (!u || !u.el || !u.el.isConnected || !u.root) return null;
      if (u.nav.isOpen('agent', key, at)) return 'open';
      if (u.root === 'agents' && !agentsList()) return 'wait';
      return agentLevel(u, key) >= 0 ? 'has' : null;
    }
    function openScreen(id, key, at) {
      const u = units.get(slotOf(id));
      const lv = u && u.el ? agentLevel(u, key) : -1;
      if (lv < 0) return false;
      active = u.slot;
      if (u.nav.isOpen('agent', key, at)) return true;
      if (at === 'folder') { if (lv) u.nav.pick([key]); else u.nav.to(0); return true; }
      const over = lv ? [key] : [];
      const kept = u.path;
      u.nav.open(screenOf(agentOf(key) || { key, name: key }, lv, at), over.every((k, i) => k === kept[i]) ? kept : over);
      return true;
    }
    // The new chat open here got its key: the path takes it, the frame stays as it is.
    function named(id, ref) {
      const u = units.get(slotOf(id));
      const last = u ? u.path.length - 1 : -1;
      if (last < 0 || !isNew({ chatKey: u.path[last] })) return;
      u.nav.refs.set(ref.chatKey, ref);
      u.made.add(ref.chatKey);
      u.nav.pick(u.path.slice(0, last).concat([ref.chatKey]));
    }
    // The items of the unit's own in the menu of the tile: «Activity» when its head has no room for the clock. No «Open as a
    // block» (Gennady 15.12.2026): the open thing goes out as a block only by its head pulled.
    function blockItems(id) {
      const u = units.get(slotOf(id));
      if (!u || !u.el || !u.el.isConnected || !d.openAsBlock) return [];
      const out = [];
      // A head too narrow for the clock of Activity (agentCol): the same screen from ⋯. Only of an agent picked: the blank
      // column «Pick an agent in the list» (wc-board-nav.js, key null) has no Activity — the item did nothing there (the
      // press pass of opis-desktop.mjs, 19.12.2026; one item — one act)
      const L = u.lay && u.lay.vis.find((x) => x.kind === 'agent' && x.key && !x.blank);
      const clock = u.el.querySelector('.lex-unit-agent-tools > button');
      if (L && (!clock || clock.offsetTop > clock.parentNode.offsetTop + 10)) {
        const a = agentOf(L.key) || { key: L.key, name: L.key };
        out.push({ label: 'Activity', icon: 'clock', onSelect: () => toggleScreen(u, L, a, 'log') });
      }
      return out;
    }

    // Escape in a unit: what is inside the screen open in it, then the screen. → true when something went.
    function escape(id) {
      const u = units.get(slotOf(id));
      if (u && u.nav.screen && u.nav.up()) return true;
      // Then the search of «Messengers»: the results again from a chat over them, its words, the search itself.
      if (searchBack(id)) return true;
      const s = u ? searchOf(u) : null;
      if (!s || !s.isOpen || !s.field.isConnected) return false;
      s.step();
      return true;
    }
    // The units of tiles off the board (removed, a layout of another window): the screen open in one goes, its waits stop.
    function sync(has) {
      for (const [slot, u] of [...units]) {
        if (slot !== slotOf(u.id) || has(u.id)) continue;
        u.nav.close(true);
        for (const k of [...u.wait.keys()]) loaded(u, k);
        // The node of a page outlives its unit (wc-board-doc.js): the arrow and the path of this one leave it.
        for (const n of [u.back, u.bar, u.panel]) if (n) n.remove();
        units.delete(slot);
        if (active === slot) active = null;
      }
    }

    return {
      escape,
      sync,
      tile,
      press,
      found,
      searchBack,
      openIn,
      // ⌘\ pressed in a chat of a unit (its frame tells the page, wc-app.js said): the list of that unit hidden or shown.
      hideKey(slot) { const u = units.get(slot); if (!u || !u.el || !u.el.isConnected || !u.canHide) return false; active = slot; setHidden(u, !u.hidden); return true; },
      // This tile is drawn as a unit now.
      stands: (id) => { const u = units.get(slotOf(id)); return !!(u && u.el && u.el.isConnected && u.root); },
      // What stands in it, for ⋯ of the tile (wc-app.js): the agent of its last agent level, the page, the letter.
      shown(id) {
        const u = units.get(slotOf(id));
        if (!u || !u.lay || !u.el || !u.el.isConnected) return null;
        const last = (kind) => { const L = [...u.lay.all].reverse().find((x) => x.kind === kind); return L ? L.key : null; };
        return { agent: last('agent'), page: last('page'), letter: (last('letter') || '').split('|')[0] || null };
      },
      pickPage(id, pid) { const u = units.get(slotOf(id)); return !!(u && u.root === 'docs' && u.el && u.el.isConnected && u.nav.pick([pid])); },
      holds,
      holdsScreen,
      openScreen,
      named,
      dock,
      blockItems,
      // A letter of another block (the small News of «Today»), as a row of News carries it; known — its chat opened there.
      letterPull(card, known) {
        let n = known || null;
        for (const u of units.values()) { const x = u.news.get(card.id); if (x && x.chatKey) n = x; }
        return newsPull({ news: new Map(n ? [[card.id, n]] : []) }, card);
      },
      isUnit: (id, dims, block) => { const r = rootOf(d.kindOf(id), block && block.ref); return !!r && (roomy(dims) || r === 'agent'); },
      // The columns this tile would show at these dims, counted as tile() counts them (nothing drawn): the pill of the
      // corner says this many levels while the hand goes. A list too small for a unit is one level; no list — null.
      columnsAt(id, dims, block) {
        const root = rootOf(d.kindOf(id), block && block.ref);
        if (!root) return null;
        if (!roomy(dims)) return 1;
        const u = unitOf(id, block);
        u.rootKey = root === 'agent' ? String(block.ref.agent) : null;
        return look(u, root, block, Math.max(0, Number(dims.width) || 0), partsOf(dims)).lay.vis.length;
      },
      // For the live checks: the path of a tile on the screen and what it shows.
      _unit: (id) => { const u = units.get(slotOf(id)); return u ? { path: u.path, cols: u.lay ? u.lay.vis.map((L) => ({ kind: L.kind, key: L.key, pv: !!L.pv, title: L.title })) : [], folded: u.lay ? u.lay.folded.map((L) => L.title) : [], tabs: !!(u.lay && u.lay.tabs) } : null; },
    };
  }

  global.WcBoardUnit = { create, rootOf, dayGroups };
})(typeof window !== 'undefined' ? window : globalThis);
