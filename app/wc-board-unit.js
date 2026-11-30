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
// The width — one rule: the columns of a tile share it evenly, by the cells of the board, the odd cells going to the open
// thing (6 cells — 3 + 3, 7 — 3 + 4, 8 — 4 + 4; Gennady 30.11.2026: the list grows with the chat); a list column is 260 to
// 560, a leaf 320 and more; k columns fit when 260·(k−1) + 320 ≤ the width of the tile (LexBoard.levels when the board has it, the same formula). The levels that do not
// fit fold into «‹ <parent>» at the left of the head of the first column; the path folded is a second line under the head;
// holding «‹» or pressing the path opens the menu of the whole path. The groups of Messengers are never a column: they
// stand as tabs over the chats, as the folders of Telegram (Gennady 30.11.2026), and a tab pulled out is a folder 4×8.
// The right side is never empty: nothing picked — the first thing that waits for Gennady. A chat stands there as the same
// live chat a press opens (Gennady 30.11.2026: no difference between a chat pressed and one that stands by itself), only
// nothing of it is marked read until the first action inside it — a press, a key, the right button —, which picks it: its
// frame stays as it is. A news is its card (its chat does not exist until it is opened, which marks it read). A tile of one column is a stack: a row opens
// in its place, «‹» brings the list back (Gennady's choice of 29.11.2026; he widens the tile to have it beside). A tile too small for a leaf (News 4×2 and the like) is no unit: its rows open a tile of their own beside it
// (lex-today.js openBeside).
//
// The path is kept in the tile (`path` of the layout, lex-board.js cleanPath: up to four keys of 160) and survives a reload;
// it is written only by a press (a row, a tab, «‹», the menu of the path), never by a preview, and it is no step of undo.
// The window's own path wins over the layout's after the first drawing (another window's path does not pull this one).
//
// Each column climbs the ladder of loading on its own (lex-skeleton.js, В7.87): 0.5 s of nothing, then the skeleton of its
// rows, at 3 s «Loading…» in its head, at 10 s why and Retry — in that column only. A level whose thing is gone says so in
// its place: «This agent was removed», «This chat was deleted», with «Remove from board»; an archived chat — «Archived»
// under its head. Keys: ← and → step between the columns of the unit last pressed, ⌘F searches in the column on the
// screen (the chat's own search in a chat).
//
// Pulling out (wave 4, «Вытаскивание»; lex-board.js does the gesture): every row of every level carries what it is
// (`__boardPull`: a group → a folder 4×8, an agent → its unit 4×8, a task chat → a chat 4×4, a page → a document 4×4, a
// letter → a chat tile 4×4 that opens it once it stands in view; the rows of chats carry their `__boardRef`), and so does the head
// of the open thing — the last level really picked or the passport beside it (`data-board-hpull`): pulled by it, the thing
// moves out and the unit shows the level above (as Finder), in the board's one change. A row whose thing stands on the
// board as a tile of its own says «on board». dock(id, ref) — a chat let go over this unit opens here when its lists hold
// it; blockItems(id) — «Open as a block» for ⋯ of the tile.
//
// Pure (node, dev-tools/test-lex-today.mjs): fit, colWidths, levelsOf, layoutOf, cleanPath, rootOf, dayGroups, parentOf.
// create(d) — d:
//   space()                 the space on the screen
//   kindOf(id)              the kind of a tile (LexBoard.kindOf)
//   lists                   the lists of chats (wc-messenger.js create): patch, find, groups, previewKey, title, known
//   chat                    the chats of the board (wc-board-chat.js create): leaf, dropLeaf, entOn, findIn, taskRef
//   doc                     the tiles of Docs (wc-board-doc.js create): kids, hasKids, pageOf, titleOf, known, read, page
//   agents()                the section Agents (wc-agents.js): agents(), folderOf(key), agentLine(a, open), line(c, o),
//                           watch(fn), log(key) — or null
//   newAgentChat(agent)     «New chat» in the head of an agent
//   openLog(key)            «Activity» in the head of an agent
//   entity(who, onClose, hold)  the passport of an agent beside its folder or in its place (WcBoardChat.entity)
//   news                    { cards() → [card] | null, open(card) → Promise<{ chatKey, title }>, opened(id) — the chat of a letter opened elsewhere on the board }
//   setPath(id, path)       the layout keeps the path of the tile (lex-today.js setTilePath)
//   refresh()               the board draws its tiles again
//   menu(anchor, items)     a menu (WcUI.menu); tabs(o) — the common tabs (WcUI.tabs)
//   removeBlock(id)         «Remove from board»
//   onBoard()               the things that stand on the board as tiles of their own (LexBoard.descOf of each tile): a Set
//   openAsBlock(id, pull)   «Open as a block» (lex-today.js openAsBlock)
// gives: tile(id, dims, block) → the node of the unit, or null (no unit: the tile draws itself); press(blockId, row, ref)
// → true when a row of a unit took the press; isUnit(id, dims).
(function (global) {
  'use strict';

  const LIST_MIN = 260;
  const LIST_MAX = 560;   // wider, a row only stretches: the rest goes to the open thing
  const GAP = 8;          // between the tiles of the board (LexBoard.GAP)
  const LEAF_MIN = 320;
  const MAX_LEVELS = 4;
  const PATH_MAX = 4;
  const KEY_MAX = 160;
  // A column holds a chat when its height keeps the thread between the head and the field (wc-board-chat.js roomy).
  const ROOM_H = 44 + 70 + 120;
  const NAME_W = 400;     // a column narrower: «‹» without the parent's name
  const HOLD_MS = 500;    // «‹» held: the menu of the whole path
  const SKELETON_MS = 500;
  const WORD_MS = 3000;
  const FAIL_MS = 10000;
  const DAY_MS = 86400000;

  // ── pure ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  // The columns a tile of this width shows: k fit when 260·(k−1) + 320 ≤ width (four at most, as the board says).
  function fit(width) {
    const LB = global.LexBoard;
    if (LB && typeof LB.levels === 'function') return LB.levels(width);
    const w = Number(width) || 0;
    return Math.max(1, Math.min(MAX_LEVELS, Math.floor((w - LEAF_MIN) / LIST_MIN) + 1 || 1));
  }
  // The path as the layout keeps it: up to four keys, each a short string.
  function cleanPath(p) {
    if (!Array.isArray(p)) return [];
    const out = [];
    for (const v of p) {
      if (out.length >= PATH_MAX) break;
      const s = typeof v === 'number' && Number.isFinite(v) ? String(v) : (typeof v === 'string' ? v.trim() : '');
      if (!s) break;
      out.push(s.slice(0, KEY_MAX));
    }
    return out;
  }
  // The root of a tile by its kind (LexBoard.kindOf of its id) and its ref, or null — no unit. A folder tile of one agent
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
  const FIRST = { messengers: 'groups', chats: 'chats', agents: 'agents', agent: 'agent', docs: 'tree', news: 'news' };
  const CHILD = { groups: 'chats', chats: 'chat', agents: 'agent', agent: 'chat', tree: 'page', news: 'letter' };
  const LEAF = { chat: true, page: true, letter: true };
  const isLeaf = (kind) => !!LEAF[kind];
  // The levels of a root and a path: [{ kind, lv, key }] — the root's first (no key, but the agent of a root «agent»:
  // rootKey), each next one the key picked in the level before it; nothing after a leaf. Messengers with nothing picked
  // stand on All.
  function levelsOf(root, path, rootKey) {
    const first = FIRST[root];
    if (!first) return [];
    const p = cleanPath(path);
    if (root === 'messengers' && !p.length) p.push('all');
    const out = [{ kind: first, lv: 0, key: rootKey || null }];
    for (const key of p) {
      const kind = CHILD[out[out.length - 1].kind];
      if (!kind) break;
      out.push({ kind, lv: out.length, key });
      if (isLeaf(kind)) break;
    }
    return out;
  }
  // The path that makes level `lv` the last one.
  const parentOf = (path, lv) => cleanPath(path).slice(0, Math.max(0, lv - 1));
  // What the tile shows at width W: the visible columns, the levels folded into «‹», the groups folded into tabs.
  // o.preview(level) → the key a list shows with nothing picked (the right side is never empty), or null; o.ent — the
  // screen of whom the leaf is with stands open (one more level).
  function layoutOf(levels, width, o) {
    const opt = o || {};
    const k = fit(width);
    const all = levels.map((L) => Object.assign({}, L));
    const last = () => all[all.length - 1];
    // The groups of Messengers are never a column (Gennady 30.11.2026: «вкладки только наверху», as the folders of
    // Telegram): they stand as tabs over the chats and take no room of their own.
    const groups = all.length > 0 && all[0].kind === 'groups';
    const room = groups ? k + 1 : k;
    if (opt.ent && all.length && (isLeaf(last().kind) || last().kind === 'agent')) all.push({ kind: 'ent', lv: all.length, of: last().lv });
    let pv = 0;
    while (all.length < room && all.length && !isLeaf(last().kind) && last().kind !== 'ent' && opt.preview) {
      const P = last();
      const key = opt.preview(P);
      const kind = CHILD[P.kind];
      if (!key || !kind) break;
      P.pvKey = key;
      all.push({ kind, lv: all.length, key, pv: true });
      pv += 1;
    }
    const list = groups ? all.slice(1) : all;
    const start = Math.max(0, list.length - k);
    // The chats folded too (one column with a chat open): no tabs stand on the screen, the groups are a level of the path
    // again («Messengers › All»).
    const folded = groups && start > 0 ? [all[0]].concat(list.slice(0, start)) : list.slice(0, start);
    return { all, vis: list.slice(start), folded, tabs: groups && start === 0, k, pv };
  }
  // The widths of the visible columns: an even share each, the lists by whole cells of the board (the odd cells go to the
  // leaf), 260 to 560; the leaf takes the rest (null — flex) and keeps 320, the screen of whom the chat is with 320 beside
  // it; no leaf — the last list takes the rest. One column — the whole tile. o.cells — the cells of the tile across
  // (none — the share is not rounded); o.ent — that screen stands inside the leaf (one more share, the leaf keeps 640).
  function colWidths(vis, width, o) {
    if (vis.length <= 1) return vis.map(() => null);
    const opt = o || {};
    const W = Number(width) || 0;
    const leafI = vis.findIndex((L) => isLeaf(L.kind));
    const entI = vis.findIndex((L) => L.kind === 'ent');
    const ws = vis.map(() => null);
    let rest = W;
    if (entI >= 0) {
      ws[entI] = Math.max(LIST_MIN, Math.min(LEAF_MIN, W - LEAF_MIN - LIST_MIN * (vis.length - 2)));
      rest -= ws[entI];
    }
    const flexI = leafI >= 0 ? leafI : (entI >= 0 ? entI - 1 : vis.length - 1);
    const lists = vis.map((L, i) => i).filter((i) => i !== flexI && i !== entI);
    if (!lists.length) return ws;
    const inside = opt.ent && entI < 0 && leafI >= 0 ? 1 : 0;
    const cells = Number(opt.cells) || 0;
    const step = cells > 0 ? (W + GAP) / cells : 0;
    let share = rest / (lists.length + 1 + inside);
    // A share of whole cells ends in the middle of a gap of the board: c cells are c·step − GAP / 2.
    if (step) share = Math.max(1, Math.floor((share + GAP / 2 + 1) / step)) * step - GAP / 2;
    const most = Math.floor((rest - LEAF_MIN * (1 + inside)) / lists.length);
    const lw = Math.max(LIST_MIN, Math.min(LIST_MAX, Math.round(share), most));
    for (const i of lists) ws[i] = lw;
    return ws;
  }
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
  const oneLine = (s) => (global.LexAgentWords ? global.LexAgentWords.shown(s || '') : String(s || '').replace(/\s+/g, ' ').trim());
  // A unit by cells, at any width of the window (Gennady 30.11.2026: «хочет рядом — сам увеличивает плитку»): a list at
  // least as big as a leaf may be (4×3) opens in place, a stack when one column fits. Smaller (News 4×2, a strip) is no
  // unit: its row opens beside it as a tile of its own (wc-board-chat.js beside). A row is at least 76 px (lex-board.js
  // MIN_ROW), so three hold a chat (ROOM_H).
  const UNIT_W = 4;
  const UNIT_H = 3;
  const roomy = (dims) => !!dims && (dims.full || ((Number(dims.w) || 0) >= UNIT_W && (Number(dims.h) || 0) >= UNIT_H
    && dims.size !== 'icon' && dims.size !== 'strip'));

  function create(d) {
    const S = global.LexSection;
    const units = new Map();   // slot → the unit of a tile
    let active = null;         // the slot of the unit last pressed (the keys go to it)
    const slotOf = (id) => `${d.space ? d.space() : 'today'}|${id}`;
    const refresh = () => { if (d.refresh) d.refresh(); };

    function unitOf(id, block) {
      const slot = slotOf(id);
      let u = units.get(slot);
      if (!u) {
        u = { slot, id, path: [], seeded: false, refs: new Map(), news: new Map(), open: new Set(), cols: new Map(),
          pvPaths: new Map(), el: null, wait: new Map(), cur: -1, find: null, leafOn: false, agentEnt: null, entNode: null, pressed: false,
          root: null, rootKey: null, ref: null, openSpec: null };
        units.set(slot, u);
      }
      // The layout's path is the seed (the first drawing, a reload) and stays it until this window presses: a board whose
      // default holds the tile (People) is drawn before its layout is known, the path comes with the layout after it.
      // After a press this window's own path stands.
      const seed = block ? cleanPath(block.path) : null;
      if (!u.seeded || (!u.pressed && seed && seed.join('\n') !== u.path.join('\n'))) { u.path = seed || []; u.seeded = true; u.find = null; }
      return u;
    }
    // The path of a unit set on the screen only — the layout gets it in the board's own change (a head pulled out: the
    // level above; a chat docked: it opens). pressed — a chat opened so loads at once.
    function adopt(u, path, pressed) {
      u.path = cleanPath(path);
      u.pressed = !!pressed;
      u.find = null;
      refresh();
    }
    // A press moved the path: kept in the tile (no step of undo), the board drawn again.
    function go(u, path) {
      const next = cleanPath(path);
      if (next.join('\n') === u.path.join('\n')) return;
      u.path = next;
      u.pressed = true;
      u.find = null;
      if (d.setPath) d.setPath(u.id, next);
      refresh();
    }
    // The key picked in level lv: the path up to it as it stands on the screen (a level previewed gives its key too: a
    // chat pressed in an agent previewed keeps that agent), then the key.
    const pick = (u, lv, key) => go(u, (u.lay ? u.lay.all.slice(1, lv + 1).map((L) => L.key) : cleanPath(u.path).slice(0, lv)).concat([key]));
    // The first action in a chat that stands by itself (L.pv): the path takes the chat its frame shows — the one the hand
    // is in, also when the list names another by now.
    function actOf(u, L, lay) {
      if (u.pvPaths.size > 24) u.pvPaths.clear();
      u.pvPaths.set(L.key, lay.all.slice(1, L.lv + 1).map((x) => x.key));
      return (key) => { const path = u.pvPaths.get(key) || u.pvPaths.get(L.key); if (path) { active = u.slot; go(u, path); } };
    }
    const listKind = (root, id) => (root === 'messengers' ? 'messenger' : (d.kindOf(id) === 'folder' ? 'folder' : d.kindOf(id)));

    // ── the data of the levels ──
    function agentsList() { const A = d.agents ? d.agents() : null; return A ? A.agents() : null; }
    function agentOf(key) { const l = agentsList(); return l ? l.find((a) => a && a.key === key) || null : null; }
    function folderOf(key) { const A = d.agents ? d.agents() : null; return A ? A.folderOf(key) : null; }
    // The key a list shows with nothing picked: the first that waits for Gennady.
    function previewKey(u, root, L, block) {
      if (L.kind === 'groups') return 'all';
      // What stands on the board as a tile of its own is not shown a second time while the list has another (a chat pulled
      // out of its column is gone from it).
      const LB = global.LexBoard;
      const on = d.onBoard ? d.onBoard() : null;
      const free = (spec) => { const k = on && spec && LB && LB.pullKey ? LB.pullKey(spec) : ''; return !k || !on.has(k); };
      const pickFree = (list, specOfOne) => { const rest = list.filter((x) => x && free(specOfOne(x))); return rest.length ? rest : list; };
      if (L.kind === 'chats') return d.lists ? d.lists.previewKey(listKind(root, u.id), u.id, listOpts(u, root, L, block), (ref) => !!ref && free({ ref })) : null;
      if (L.kind === 'agents') {
        const l = pickFree(agentsList() || [], (a) => ({ tile: { kind: 'folder', ref: { agent: a.key } }, list: true }));
        const w = l.find((a) => a && (a.state === 'waiting' || Number(a.waiting) > 0)) || l[0];
        return w ? w.key : null;
      }
      if (L.kind === 'agent') {
        const f = folderOf(L.key);
        const list = pickFree(f ? f.chats : [], (c) => ({ ref: { kind: 'folder_message', chatKey: c.chatKey, agent: L.key } }));
        const w = list.find((c) => c && c.state === 'waiting') || dayGroups(list)[0] && dayGroups(list)[0].items[0];
        return w ? w.chatKey : null;
      }
      if (L.kind === 'tree') {
        const top = d.doc && d.doc.known() ? pickFree(d.doc.kids(null), (x) => ({ tile: { kind: 'doc', ref: { page: x.id } } }))[0] : null;
        return top ? top.id : null;
      }
      if (L.kind === 'news') {
        const cards = d.news ? d.news.cards() : null;
        const list = cards ? pickFree(cards, (x) => newsPull(u, x)) : null;
        const c = list ? list.find((x) => !x.read) || list[0] : null;
        return c ? c.id : null;
      }
      return null;
    }
    function listOpts(u, root, L, block, lay) {
      const o = { ref: block && block.ref, picked: null };
      if (root === 'messengers') {
        o.tab = L.key || 'all';
        const g = (d.lists ? d.lists.groups() : []).find((x) => x.id === o.tab);
        // Over the tabs the head names the group picked (All — the tile's own name «Messengers»).
        o.title = lay && lay.tabs ? (g && o.tab !== 'all' ? g.label : 'Messengers') : (g ? g.label : 'All');
        o.noTabs = !(lay && lay.tabs);
        o.onTab = (t) => go(u, [t]);
      }
      return o;
    }
    // The chat of a level: its ref (a press keeps it, else the list's row, else the agent's folder) and whether it is
    // archived; null — not there; undefined — not known yet.
    function chatOf(u, root, L, levels, block) {
      const key = L.key;
      if (root === 'agents' || root === 'agent') {
        const agent = levels[L.lv - 1] && levels[L.lv - 1].key;
        const f = folderOf(agent);
        const kept = u.refs.get(key);
        if (!f) return kept ? { ref: kept, archived: false } : undefined;
        const c = f.chats.find((x) => x.chatKey === key);
        const off = !c && f.archived.find((x) => x.chatKey === key);
        const hit = c || off;
        if (!hit) return null;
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
      const kept = u.refs.get(key);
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
        case 'ent': return 'Agent';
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
      const stopWord = B && B.wordPlace ? B.wordPlace(word, () => word.isConnected) : null;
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
    const putRows = (box, rows) => global.LexBoard.putRows(box, rows);
    const specOf = (n) => {
      let p = n.__boardPull;
      if (typeof p === 'function') { try { p = p(); } catch (_) { p = null; } }
      if (p && typeof p === 'object') return p;
      return n.__boardRef ? { ref: n.__boardRef } : null;
    };
    // «on board»: a row whose thing stands on the board as a tile of its own says so (the mark goes when that tile does).
    function markBoard(node, on) {
      const LB = global.LexBoard;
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
          const title = r.querySelector('.lex-section-row-title') || r.querySelector('.lex-unit-tree-name');
          if (title) title.after(m); else r.appendChild(m);
        } else if (!yes && m) m.remove();
      }
    }
    // The head of the open thing (the last level picked, a leaf nobody pressed; a screen): what it carries pulled out by
    // its head, and the level above its unit takes then (from: the path, and the screen at once — leave()).
    function headPull(u, L, ref) {
      const up = (path) => ({ id: u.id, path, leave: () => { const was = u.path.slice(); adopt(u, path); return () => adopt(u, was); } });
      // Nobody pressed it: the path has none of it, its unit has no level to leave.
      if (L.pv) {
        if (L.kind === 'page') return { tile: { kind: 'doc', ref: { page: L.key } } };
        return isLeaf(L.kind) && ref ? { ref } : null;
      }
      if (L.kind === 'chat' || L.kind === 'letter') return ref ? { ref, from: up(parentOf(u.path, L.lv)) } : null;
      if (L.kind === 'page') return { tile: { kind: 'doc', ref: { page: L.key } }, from: up(parentOf(u.path, L.lv)) };
      if (L.kind === 'chats' && u.root === 'messengers') return { tile: { kind: 'folder', ref: { folder: L.key || 'all' } }, list: true, from: up(parentOf(u.path, L.lv)) };
      if (L.kind === 'agent' && L.lv > 0) return { tile: { kind: 'folder', ref: { agent: L.key } }, list: true, from: up(parentOf(u.path, L.lv)) };
      if (L.kind === 'ent' && u.agentEnt) {
        const key = u.agentEnt;
        const a = agentOf(key) || { key, name: key };
        return { tile: { kind: 'entity', ref: { screen: 'agent', agent: key, name: oneLine(a.name || key) } },
          from: { id: u.id, leave: () => { u.agentEnt = null; closeEnt(u); refresh(); return () => { u.agentEnt = key; refresh(); }; } } };
      }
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
      if (d.lists && !d.lists.known()) return ladder(u, `chats|${L.lv}`, titleOf(u, root, L, [], block, lay), null);
      loaded(u, `chats|${L.lv}`);
      const c = cached(u, `chats|${L.lv}|${L.key || ''}`, () => ({ el: make('div', 'lex-unit-host') }));
      const o = Object.assign(listOpts(u, root, L, block, lay), { picked: sel });
      d.lists.patch(c.el, listKind(root, u.id), u.id, dims, o);
      // The host stays the list's parent (wc-messenger.js patch keeps its rows while the card stands in it).
      const card = c.el.firstChild;
      // The row of the chat a column on the right shows stands picked; the one previewed is only outlined.
      if (card) for (const r of card.querySelectorAll('.lex-section-row')) {
        const main = r.querySelector('.lex-section-row-main');
        const key = r.__boardRef ? (r.__boardRef.chatKey || (r.__boardRef.order ? `__lex_profi__${r.__boardRef.order}` : '')) : (main && main.dataset.id);
        r.classList.toggle('is-preview-pick', !!L.pvKey && key === L.pvKey && key !== sel);
      }
      return c.el;
    }
    function agentsCol(u, L, sel) {
      const list = agentsList();
      if (!list) return ladder(u, 'agents', 'Agents', null);
      loaded(u, 'agents');
      const c = cached(u, 'agents|0', () => listCard('Agents'));
      const A = d.agents();
      const rows = list.map((a) => {
        const r = A.agentLine(a, () => pick(u, L.lv, a.key));
        // Held and moved: the agent as a unit of its own, «agent → chat» (a folder tile of the agent 4×8, wave 4).
        pullable(r, { tile: { kind: 'folder', ref: { agent: a.key } }, list: true });
        return markPicked(r, a.key === sel, a.key === L.pvKey);
      });
      putRows(c.box, rows.length ? rows : [S.emptyState({ section: 'agents', title: 'No agents yet' })]);
      return c.el;
    }
    function agentCol(u, L, sel, colW) {
      const list = agentsList();
      if (list && !agentOf(L.key)) return gone('This agent was removed', 'Its chats are gone with it.', u.id);
      const f = folderOf(L.key);
      if (!f) return ladder(u, `agent|${L.key}`, titleOf(u, null, L), null);
      loaded(u, `agent|${L.key}`);
      const a = agentOf(L.key) || { key: L.key, name: L.key };
      const c = cached(u, `agent|${L.lv}|${L.key}`, () => listCard(''));
      // The head: the face and the name › (the passport, one more level right), Activity, New chat.
      const head = make('div', 'lex-today-head lex-unit-agent-head');
      const who = make('button', 'lex-profi-person lex-board-who lex-unit-who');
      who.type = 'button';
      const on = u.agentEnt === a.key;
      who.setAttribute('aria-pressed', String(on));
      who.title = `${oneLine(a.name || a.key)}: ${on ? 'close' : 'open'} the passport`;
      who.setAttribute('aria-label', who.title);
      try { who.appendChild(S.agentFace(a.key, { size: 36 })); } catch (_) { /* no face */ }
      const words = make('div', 'lex-profi-person-words');
      words.appendChild(make('div', 'lex-profi-person-name', `${oneLine(a.name || a.key)} ›`));
      who.appendChild(words);
      who.addEventListener('click', (e) => { e.stopPropagation(); u.agentEnt = on ? null : a.key; if (on) closeEnt(u); refresh(); });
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
      // The name is worth more than the buttons: they stand in a row of their own that gives way first (lex-section.css,
      // .lex-unit-agent-tools) — Activity goes, then New chat, before the name is cut under 80.
      const tools = make('div', 'lex-unit-agent-tools');
      if (colW >= 300 && d.openLog) tools.appendChild(btn(CLOCK_D, 'Activity', () => d.openLog(a.key)));
      if (d.newAgentChat) tools.appendChild(btn(NEW_D, 'New chat', () => d.newAgentChat(a)));
      if (tools.childNodes.length) head.appendChild(tools);
      // A head under a press stays till it ends, as the rows do.
      if (!global.LexBoard.held(c.head)) {
        c.el.replaceChild(head, c.el.firstChild);
        c.head = head;
      }
      const A = d.agents();
      const rows = [];
      for (const g of dayGroups(f.chats)) {
        rows.push(S.groupLabel(g.title));
        for (const ch of g.items) {
          const ref = { kind: 'folder_message', chatKey: ch.chatKey, agent: a.key, title: oneLine(ch.title) || 'Chat' };
          const r = A.line(ch, { agent: { key: a.key, name: a.name || a.key }, open: () => { u.refs.set(ch.chatKey, ref); pick(u, L.lv, ch.chatKey); } });
          // Held and moved: the task chat as a chat tile 4×4 (its press stays the unit's).
          pullable(r, { ref });
          rows.push(markPicked(r, ch.chatKey === sel, ch.chatKey === L.pvKey));
        }
      }
      putRows(c.box, rows.length ? rows : [S.emptyState({ face: S.agentFace(a.key, { size: 48, quiet: true }), title: 'No chats yet', line: 'New chat in the head starts one.' })]);
      return c.el;
    }
    function closeEnt(u) {
      if (u.entNode) { try { u.entNode.close(); } catch (_) { /* gone */ } u.entNode = null; }
    }
    // The passport is no key of the path: it closes by its own ✕ («‹» when it stands alone), or a level above it picked.
    function shutEnt(u) {
      if (!u.agentEnt) return false;
      u.agentEnt = null;
      closeEnt(u);
      return true;
    }
    // alone — one column, the passport stands in the place of its agent as a level of a stack: «‹ <the agent>», no ✕ (the
    // rule of the screen of whom a chat is with, wc-board-chat.js entPlace); beside the agent — its word and ✕.
    function entCol(u, alone) {
      const key = u.agentEnt;
      if (!key || !d.entity) return null;
      if (!u.entNode || u.entNode.key !== key) {
        closeEnt(u);
        const a = agentOf(key) || { key, name: key };
        const e = d.entity({ screen: 'agent', agent: { key, name: a.name || key }, name: oneLine(a.name || key), chatKey: '' },
          () => { shutEnt(u); refresh(); }, (anchor) => { if (u.lay) pathMenu(u, u.lay, anchor); });
        if (!e) return null;
        e.key = key;
        u.entNode = e;
      }
      u.entNode.place(alone);
      return u.entNode.el;
    }
    function treeCol(u, L, sel) {
      if (!d.doc || !d.doc.known()) { if (d.doc) d.doc.read(); return ladder(u, 'tree', 'Docs', () => d.doc && d.doc.read()); }
      loaded(u, 'tree');
      const c = cached(u, 'tree|0', () => listCard('Docs'));
      const rows = [];
      const walk = (parent, depth) => {
        for (const p of d.doc.kids(parent)) {
          if (rows.length > 300) return;
          const kids = d.doc.hasKids(p.id);
          const open = u.open.has(p.id);
          const r = make('div', 'lex-unit-tree-row');
          r.style.paddingLeft = `${8 + depth * 20}px`;
          const tw = make('button', `lex-unit-twist${open ? ' is-open' : ''}`);
          tw.type = 'button';
          tw.disabled = !kids;
          tw.setAttribute('aria-label', open ? 'Collapse' : 'Expand');
          tw.setAttribute('aria-expanded', String(open));
          if (kids) tw.appendChild(icon(CHEV_D));
          tw.addEventListener('click', (e) => { e.stopPropagation(); if (open) u.open.delete(p.id); else u.open.add(p.id); refresh(); });
          const name = make('button', 'lex-unit-tree-name', d.doc.titleOf(p));
          name.type = 'button';
          name.dataset.id = p.id;
          // The name is the press of the row: held and moved, the page comes out as a document tile 4×4 (wave 4).
          name.dataset.boardMain = '1';
          name.addEventListener('click', () => pick(u, L.lv, p.id));
          r.append(tw, name);
          pullable(r, { tile: { kind: 'doc', ref: { page: p.id } } });
          markPicked(r, p.id === sel, p.id === L.pvKey);
          rows.push(r);
          if (open) walk(p.id, depth + 1);
        }
      };
      walk(null, 0);
      putRows(c.box, rows.length ? rows : [make('div', 'lex-today-empty', 'No pages yet.')]);
      return c.el;
    }
    function pageCol(u, L, dims, colW) {
      if (!d.doc) return null;
      const el = d.doc.page(`${u.id}~unit`, Object.assign({}, dims, { width: colW }), L.key, (pid) => pick(u, L.lv - 1, pid));
      return el;
    }
    function newsCol(u, L, sel) {
      const cards = d.news ? d.news.cards() : null;
      if (!cards) return ladder(u, 'news', 'News', null);
      loaded(u, 'news');
      const c = cached(u, 'news|0', () => listCard('News'));
      const n = cards.filter((x) => !x.read).length;
      let cnt = c.head.querySelector('.lex-today-count');
      if (!cnt) { cnt = make('span', 'lex-today-count'); c.head.appendChild(cnt); }
      cnt.textContent = n ? `${n} new` : 'All read';
      const selCard = sel ? String(sel).split('|')[0] : null;
      const rows = cards.map((x) => {
        const r = S.row({
          lead: S.sectionFace('news', { size: 48 }), title: oneLine(x.title) || 'News', sub: oneLine(x.source), time: x.at ? S.listTime(x.at) : '',
          dot: !x.read, id: `unit:news:${x.id}`, onClick: () => openNews(u, L.lv, x),
        });
        // Held and moved: the letter as a chat tile 4×4. The hold opens nothing (nothing is marked read): the letter opens
        // (open_news_item) once its tile stands on the board in view.
        pullable(r, () => newsPull(u, x));
        return markPicked(r, x.id === selCard, x.id === L.pvKey);
      });
      putRows(c.box, rows.length ? rows : [make('div', 'lex-today-empty', 'No news.')]);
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
        if (u.path[lv] === card.id) go(u, u.path.slice(0, lv).concat([`${card.id}|${r.chatKey}`]));
      }).catch((e) => {
        console.warn('[unit] news:', e && e.message);
        u.news.delete(card.id);
        if (u.path[lv] === card.id) go(u, u.path.slice(0, lv));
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
      const sig = JSON.stringify([x.title, x.description, x.body, x.source, x.link]);
      if (c.sig === sig) return c.el;
      c.sig = sig;
      const head = make('div', 'lex-today-head');
      head.appendChild(make('h3', 'lex-today-title', oneLine(x.source) || 'News'));
      const scroll = make('div', 'lex-unit-read');
      scroll.dataset.boardScroll = '1';
      // Its words are selected, as in its chat: the hand there moves no tile (the head does).
      scroll.dataset.noDrag = '1';
      const body = make('div', 'lex-unit-read-card');
      scroll.appendChild(body);
      body.appendChild(make('p', 'lex-unit-read-title', oneLine(x.title)));
      if (x.description) body.appendChild(make('p', 'lex-unit-read-sub', oneLine(x.description)));
      // The text of the letter as the section News draws it (LexNews.renderText): paragraphs, bold, points, links as links.
      const text = make('div', 'lex-unit-read-text');
      if (global.LexNews && global.LexNews.renderText) global.LexNews.renderText(text, x.body || '');
      else for (const p of String(x.body || '').split(/\n{2,}/)) if (p.trim()) text.appendChild(make('p', 'lex-unit-read-p', p.trim()));
      body.appendChild(text);
      const M = global.LexMessage;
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
    // ── the head of the first column: «‹ <parent>» and the path ──
    function backButton(u, lay, colW) {
      const parent = lay.folded[lay.folded.length - 1];
      const name = parent.title;
      const b = make('button', 'wc-icon-btn lex-board-chat-btn lex-board-back lex-unit-back');
      b.type = 'button';
      b.title = `Back to ${name}`;
      b.setAttribute('aria-label', `Back to ${name}`);
      b.appendChild(icon(BACK_D));
      if (colW >= NAME_W) { b.classList.add('has-name'); b.appendChild(make('span', 'lex-unit-back-name', name)); }
      let held = false;
      let timer = 0;
      b.addEventListener('pointerdown', () => { held = false; clearTimeout(timer); timer = setTimeout(() => { held = true; pathMenu(u, lay, b); }, HOLD_MS); });
      const stop = () => clearTimeout(timer);
      b.addEventListener('pointerup', stop);
      b.addEventListener('pointerleave', stop);
      b.addEventListener('click', (e) => { e.stopPropagation(); if (held) { held = false; return; } backTo(u, lay); });
      return b;
    }
    // A level picked by the head: the path that ends with it. The passport over it closes — on a path of the same keys too.
    function goLevel(u, path) {
      const same = cleanPath(path).join('\n') === u.path.join('\n');
      const shut = shutEnt(u);
      if (!same) go(u, path); else if (shut) refresh();
    }
    const backTo = (u, lay) => { const v = lay.vis[0]; if (v) goLevel(u, parentOf(u.path, v.lv)); };
    function pathMenu(u, lay, anchor) {
      if (!d.menu) return;
      const items = [{ head: 'Path' }];
      for (const f of lay.folded) items.push({ label: f.title, onSelect: () => goLevel(u, cleanPath(u.path).slice(0, f.lv)) });
      for (const v of lay.vis) if (!v.pv) items.push({ label: v.title, checked: v === lay.vis[lay.vis.length - 1] && !v.pv, onSelect: () => { if (v.kind !== 'ent') goLevel(u, cleanPath(u.path).slice(0, v.lv)); } });
      d.menu(anchor, items);
    }
    function pathBar(u, lay) {
      const bar = make('button', 'lex-unit-path');
      bar.type = 'button';
      bar.textContent = lay.folded.map((f) => f.title).join(' › ');
      bar.title = 'The whole path';
      bar.addEventListener('click', (e) => { e.stopPropagation(); pathMenu(u, lay, bar); });
      return bar;
    }

    // ── the unit ──
    function tile(id, dims, block) {
      const root = rootOf(d.kindOf(id), block && block.ref);
      // The unit of one agent has no list of rows of its own to fall back to: it stands at any size, one column (a stack).
      if (!root || (!roomy(dims) && root !== 'agent')) return null;
      const u = unitOf(id, block);
      u.root = root;
      u.rootKey = root === 'agent' ? String(block.ref.agent) : null;
      u.ref = (block && block.ref) || null;
      const width = Math.max(0, Number(dims.width) || 0);
      let levels = levelsOf(root, u.path, u.rootKey);
      // An agent removed: its level says so and nothing stands after it (its chats are gone with it).
      if (root === 'agents' && levels[1] && agentsList() && !agentOf(levels[1].key)) levels = levels.slice(0, 2);
      if (root === 'agent' && agentsList() && !agentOf(u.rootKey)) levels = levels.slice(0, 1);
      // A leaf whose thing is not there any more keeps its level (the empty state says so); nothing to cut here.
      if (u.agentEnt && !(levels[levels.length - 1].kind === 'agent' && levels[levels.length - 1].key === u.agentEnt)) { u.agentEnt = null; closeEnt(u); }
      const leafL = levels[levels.length - 1];
      const chatSlot = u.slot;
      const entOn = (isLeaf(leafL.kind) && leafL.kind !== 'page' && d.chat && d.chat.entOn(chatSlot)) || !!u.agentEnt;
      const lay = layoutOf(levels, width, { preview: (L) => previewKey(u, root, L, block), ent: entOn });
      for (const L of lay.all) L.title = titleOf(u, root, L, lay.all, block, lay);
      // The screen of whom a chat is with stands inside the chat's column (wc-board-chat.js leaf): it took the room of one
      // more level when the columns were counted, the chat's column holds both. The passport of an agent is a column.
      lay.vis = lay.vis.filter((L) => L.kind !== 'ent' || !!u.agentEnt);
      // One column with that screen open: the column is the chat's (the screen stands in it), not an empty tile — an empty
      // one let the live chat go and loaded it again when the tile was widened.
      if (!lay.vis.length && isLeaf(leafL.kind)) {
        const L = lay.all[leafL.lv];
        lay.vis = [L];
        lay.folded = lay.folded.filter((x) => x !== L);
      }
      const ws = colWidths(lay.vis, width, { cells: dims.w, ent: lay.all.some((L) => L.kind === 'ent') && !u.agentEnt });
      const fixed = ws.reduce((a, w) => a + (w || 0), 0);
      const nFlex = ws.filter((w) => w == null).length || 1;
      if (!u.el) {
        u.el = make('section', 'lex-today lex-board-unit-root');
        u.el.addEventListener('pointerdown', () => { active = u.slot; }, true);
      }
      u.el.dataset.root = root;
      u.el.dataset.cols = String(lay.vis.length);
      u.el.setAttribute('aria-label', lay.all[0] ? lay.all[0].title : 'List');
      for (const c of u.cols.values()) c.used = false;
      u.waitUsed = new Set();
      const cols = [];
      // The passport moves to another column when the width changes their number: its scroll stays (a corner pulled draws
      // the tile past the board's own keepState).
      const entBody = u.entNode ? u.entNode.el.querySelector('.lex-board-ent-body') : null;
      const entTop = entBody ? entBody.scrollTop : 0;
      let chatShown = false;
      let chatMissing = false;
      // The open thing: the last level picked (not the root, in the path), a leaf that stands by itself (a chat, a letter, a
      // page nobody pressed — pulled out as a pressed one, Gennady 30.11.2026) — or the passport of the agent beside it. Its
      // head pulls it out (wave 4); «Open as a block» of ⋯ does the same.
      const picked = cleanPath(u.path).length;
      const isPicked = (L) => !L.pv && L.lv > 0 && L.lv <= picked && L.kind !== 'ent';
      const openL = [...lay.vis].reverse().find((L) => (L.kind === 'ent' && !!u.agentEnt) || isPicked(L) || (L.pv && isLeaf(L.kind))) || null;
      // The list picked last beside a leaf nobody pressed: its head pulls it too.
      const listL = openL && openL.pv ? [...lay.vis].reverse().find(isPicked) || null : null;
      const onBoard = d.onBoard ? d.onBoard() : null;
      u.openSpec = null;
      // The lists picked above the open thing (Telegram over its chat, an agent over its task chat), folded or shown: ⋯ of
      // the tile opens each as a block too — a column head has no ⋯ of its own (the reviewer's pass of 30.11.2026).
      u.levelSpecs = lay.all.filter((L) => !L.pv && L.lv > 0 && L.lv <= picked && L !== openL && !isLeaf(L.kind) && L.kind !== 'ent')
        .map((L) => ({ title: oneLine(L.title || ''), spec: headPull(u, L, null) })).filter((x) => x.spec);
      lay.vis.forEach((L, i) => {
        const colW = ws[i] != null ? ws[i] : Math.max(0, (width - fixed) / nFlex);
        const sel = L.kind === 'ent' ? null : (lay.all[L.lv + 1] && !lay.all[L.lv + 1].pv ? lay.all[L.lv + 1].key : null);
        const first = i === 0 && lay.folded.length > 0;
        let node = null;
        let leafBack = false;
        let leafRef = null;
        try {
          if (L.kind === 'chats') node = chatsCol(u, root, L, block, lay, Object.assign({}, dims, { width: colW, size: 'L' }), sel);
          else if (L.kind === 'agents') node = agentsCol(u, L, sel);
          else if (L.kind === 'agent') node = agentCol(u, L, sel, colW);
          else if (L.kind === 'tree') node = treeCol(u, L, sel);
          else if (L.kind === 'news') node = newsCol(u, L, sel);
          else if (L.kind === 'ent') { node = entCol(u, lay.vis.length === 1); leafBack = first; }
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
              u.refs.set(L.key, c.ref);
              leafRef = c.ref;
              node = d.chat.leaf(chatSlot, c.ref, {
                width: colW, now: u.pressed, archived: c.archived, onAct: L.pv ? actOf(u, L, lay) : null,
                back: first ? () => backTo(u, lay) : null, backTo: first ? lay.folded[lay.folded.length - 1].title : null,
                hold: first ? (anchor) => pathMenu(u, lay, anchor) : null,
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
        col.classList.toggle('is-flex', ws[i] == null);
        col.classList.toggle('is-preview', !!L.pv);
        col.classList.toggle('is-current', u.cur === i);
        col.style.width = ws[i] != null ? `${ws[i]}px` : '';
        // The head of the first column: «‹ <parent>» (a chat and a passport have their own) and the path folded under it.
        const head = node.querySelector ? node.querySelector('.lex-today-head') : null;
        if (head) {
          const had = head.querySelector(':scope > .lex-unit-back');
          if (had) had.remove();
          if (first && !leafBack) head.insertBefore(backButton(u, lay, colW), head.firstChild);
          const bar = head.parentNode && head.parentNode.querySelector(':scope > .lex-unit-path');
          if (bar) bar.remove();
          if (first) head.after(pathBar(u, lay));
        }
        // The head of the open thing pulls it out; the passport column — by its own head (the whole screen is marked:
        // its body is no place to start a gesture). The rows of a list say «on board» for what stands as a tile.
        const hp = (L === openL || (listL && L === listL)) && (L.kind !== 'chat' && L.kind !== 'letter' ? true : !!leafRef) ? headPull(u, L, leafRef) : null;
        if (L === openL) u.openSpec = hp;
        if (L.kind === 'ent') setPull(node, hp);
        else if (head) setPull(head, hp);
        if (!isLeaf(L.kind) && L.kind !== 'ent') markBoard(node, onBoard);
        const parts = [node];
        if (u.find && u.find.i === i) parts.unshift(findBar(u, node));
        if (col.childNodes.length !== parts.length || [...col.childNodes].some((n, j) => n !== parts[j])) col.replaceChildren(...parts);
        if (u.find && u.find.i === i) filterRows(node, u.find.text);
        cols.push(col);
      });
      // The chat of a column closed (its level is not in the path any more, or the chat is gone): its frame goes. A chat that
      // only has no column now (the width, a list read again) is hidden and kept: it comes back as it stood.
      const chatKept = chatShown || ((leafL.kind === 'chat' || leafL.kind === 'letter') && !chatMissing);
      if (!chatKept && u.leafOn && d.chat) d.chat.dropLeaf(chatSlot);
      u.leafOn = chatShown || (u.leafOn && chatKept);
      for (const [k, c] of [...u.cols]) if (!c.used) u.cols.delete(k);
      // A column that waited and is not on the screen any more: its ladder stops (its word with it).
      for (const k of [...u.wait.keys()]) if (!u.waitUsed.has(k)) loaded(u, k);
      if (u.el.childNodes.length !== cols.length || [...u.el.childNodes].some((n, j) => n !== cols[j])) u.el.replaceChildren(...cols);
      if (entTop && u.el.contains(entBody) && Math.abs(entBody.scrollTop - entTop) > 1) entBody.scrollTop = entTop;
      u.lay = lay;
      return u.el;
    }

    // ── ⌘F in a column: its rows filtered by the words typed ──
    function findBar(u, node) {
      u.find.node = node;
      if (u.find.bar) return u.find.bar;
      const bar = make('div', 'lex-unit-find');
      const input = make('input', 'lex-unit-find-input');
      input.type = 'search';
      input.placeholder = 'Search in this list';
      input.setAttribute('aria-label', 'Search in this list');
      input.value = u.find.text || '';
      input.addEventListener('input', () => { if (!u.find) return; u.find.text = input.value; filterRows(u.find.node, input.value); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); u.find = null; refresh(); } });
      bar.appendChild(input);
      u.find.bar = bar;
      setTimeout(() => { if (input.isConnected && document.activeElement !== input) input.focus(); }, 0);
      return bar;
    }
    function filterRows(node, text) {
      const t = String(text || '').trim().toLowerCase();
      for (const r of node.querySelectorAll('.lex-section-row, .lex-unit-tree-row')) r.hidden = !!t && !r.textContent.toLowerCase().includes(t);
    }
    function onKey(e) {
      if (!active) return;
      const u = units.get(active);
      if (!u || !u.el || !u.el.isConnected || !u.lay) return;
      const t = e.target;
      const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
      // The keyboard is the unit's where the hand worked last: inside it, on nothing, or on the board around it — a press
      // on the board hands the keys to the board (lex-board.js gesture: Escape must reach it), and the unit is still there.
      const ae = document.activeElement;
      const mine = u.el.contains(ae) || ae === document.body || !ae || (ae.classList && ae.classList.contains('lex-board') && ae.contains(u.el));
      const cmdF = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === 'f';
      if (cmdF) {
        if (!mine) return;
        const i = u.cur >= 0 && u.cur < u.lay.vis.length ? u.cur : 0;
        const L = u.lay.vis[i];
        e.preventDefault();
        e.stopPropagation();
        if (L && (L.kind === 'chat' || (L.kind === 'letter' && !L.pv)) && d.chat && d.chat.findIn(u.slot)) return;
        u.find = { i, text: '' };
        refresh();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (!mine) return;
      const n = u.lay.vis.length;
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
      u.refs.set(key, ref);
      active = slot;
      pick(u, lv, key);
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
          const cur = cleanPath(u.path)[0] || 'all';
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
        const was = u.path.slice();
        u.refs.set(key, ref);
        // Opened by a drop, not a press: its field leaves the cursor on the board (⌘Z undoes the drop there).
        if (d.chat && d.chat.quiet) d.chat.quiet(u.slot);
        adopt(u, path, true);
        return () => adopt(u, was);
      } };
    }
    // «Open as a block» of ⋯ of the tile: the open thing of the unit (as its head pulls it), or nothing.
    // And the lists picked above it, by name, nearest first («Open Telegram as a block»).
    function blockItems(id) {
      const u = units.get(slotOf(id));
      if (!u || !u.el || !u.el.isConnected || !d.openAsBlock) return [];
      const out = [];
      if (u.openSpec) out.push({ label: 'Open as a block', icon: 'open', onSelect: () => d.openAsBlock(id, u.openSpec) });
      for (const x of (u.levelSpecs || []).slice().reverse()) {
        out.push({ label: x.title ? `Open ${x.title} as a block` : 'Open the list as a block', icon: 'open', onSelect: () => d.openAsBlock(id, x.spec) });
      }
      return out;
    }

    return {
      tile,
      press,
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
        let levels = levelsOf(root, u.path, root === 'agent' ? String(block.ref.agent) : null);
        if (root === 'agents' && levels[1] && agentsList() && !agentOf(levels[1].key)) levels = levels.slice(0, 2);
        const leafL = levels[levels.length - 1];
        const agentEnt = u.agentEnt && leafL.kind === 'agent' && leafL.key === u.agentEnt ? u.agentEnt : null;
        const entOn = (isLeaf(leafL.kind) && leafL.kind !== 'page' && d.chat && d.chat.entOn(u.slot)) || !!agentEnt;
        const lay = layoutOf(levels, Math.max(0, Number(dims.width) || 0), { preview: (L) => previewKey(u, root, L, block), ent: entOn });
        return lay.vis.filter((L) => L.kind !== 'ent' || !!agentEnt).length;
      },
      // For the live checks: the path of a tile on the screen and what it shows.
      _unit: (id) => { const u = units.get(slotOf(id)); return u ? { path: u.path.slice(), cols: u.lay ? u.lay.vis.map((L) => ({ kind: L.kind, key: L.key, pv: !!L.pv, title: L.title })) : [], folded: u.lay ? u.lay.folded.map((L) => L.title) : [], tabs: !!(u.lay && u.lay.tabs) } : null; },
    };
  }

  global.WcBoardUnit = { create, fit, colWidths, levelsOf, layoutOf, cleanPath, rootOf, dayGroups, parentOf, isLeaf, LIST_MIN, LIST_MAX, LEAF_MIN };
})(typeof window !== 'undefined' ? window : globalThis);
