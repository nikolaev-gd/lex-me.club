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
//   docs        the tree of the pages in one level (opened as in Notion) → page
//   news        the news → the chat of a news (its card and the talk with Lex)
//
// The width — one rule, in pixels: a list column is 300 and gives way to 260, a leaf is 320 and more; k columns fit when
// 260·(k−1) + 320 ≤ the width of the tile (LexBoard.levels when the board has it, the same formula). The levels that do not
// fit fold into «‹ <parent>» at the left of the head of the first column; the path folded is a second line under the head;
// holding «‹» or pressing the path opens the menu of the whole path. The groups of Messengers fold first, into a row of
// tabs over the chats. The right side is never empty: nothing picked — the first thing that waits for Gennady, read only
// (nothing is marked read, no frame: a chat is a still copy, a news its card), a press opens it. A tile of one column is a
// stack: a row opens in its place, «‹» brings the list back (Gennady's choice of 29.11.2026; he widens the tile to have it
// beside). A tile too small for a leaf (News 4×2 and the like) is no unit: its rows open a tile of their own beside it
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
// Pure (node, dev-tools/test-lex-today.mjs): fit, colWidths, levelsOf, layoutOf, cleanPath, rootOf, dayGroups, parentOf.
// create(d) — d:
//   space()                 the space on the screen
//   kindOf(id)              the kind of a tile (LexBoard.kindOf)
//   lists                   the lists of chats (wc-messenger.js create): patch, find, groups, previewKey, preview, title, known
//   chat                    the chats of the board (wc-board-chat.js create): leaf, dropLeaf, entOn, findIn, taskRef
//   doc                     the tiles of Docs (wc-board-doc.js create): kids, hasKids, pageOf, titleOf, known, read, page
//   agents()                the section Agents (wc-agents.js): agents(), folderOf(key), agentLine(a, open), line(c, o),
//                           watch(fn), log(key) — or null
//   newAgentChat(agent)     «New chat» in the head of an agent
//   openLog(key)            «Activity» in the head of an agent
//   entity(who, onClose)    the passport of an agent beside its folder (WcBoardChat.entity) → { el, close() }
//   news                    { cards() → [card] | null, open(card) → Promise<{ chatKey, title }> }
//   setPath(id, path)       the layout keeps the path of the tile (lex-today.js setTilePath)
//   refresh()               the board draws its tiles again
//   menu(anchor, items)     a menu (WcUI.menu); tabs(o) — the common tabs (WcUI.tabs)
//   removeBlock(id)         «Remove from board»
// gives: tile(id, dims, block) → the node of the unit, or null (no unit: the tile draws itself); press(blockId, row, ref)
// → true when a row of a unit took the press; isUnit(id, dims).
(function (global) {
  'use strict';

  const LIST_W = 300;
  const LIST_MIN = 260;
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
  // The root of a tile by its kind (LexBoard.kindOf of its id), or null — no unit.
  function rootOf(kind) {
    if (kind === 'messenger') return 'messengers';
    if (kind === 'pinned' || kind === 'agentchats' || kind === 'lexchats' || kind === 'folder') return 'chats';
    if (kind === 'agents') return 'agents';
    if (kind === 'news') return 'news';
    if (kind === 'pages') return 'docs';
    return null;
  }
  const FIRST = { messengers: 'groups', chats: 'chats', agents: 'agents', docs: 'tree', news: 'news' };
  const CHILD = { groups: 'chats', chats: 'chat', agents: 'agent', agent: 'chat', tree: 'page', news: 'letter' };
  const LEAF = { chat: true, page: true, letter: true };
  const isLeaf = (kind) => !!LEAF[kind];
  // The levels of a root and a path: [{ kind, lv, key }] — the root's first (no key), each next one the key picked in the
  // level before it; nothing after a leaf. Messengers with nothing picked stand on All.
  function levelsOf(root, path) {
    const first = FIRST[root];
    if (!first) return [];
    const p = cleanPath(path);
    if (root === 'messengers' && !p.length) p.push('all');
    const out = [{ kind: first, lv: 0, key: null }];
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
    if (opt.ent && all.length && (isLeaf(last().kind) || last().kind === 'agent')) all.push({ kind: 'ent', lv: all.length, of: last().lv });
    let pv = 0;
    while (all.length < k && all.length && !isLeaf(last().kind) && last().kind !== 'ent' && opt.preview) {
      const P = last();
      const key = opt.preview(P);
      const kind = CHILD[P.kind];
      if (!key || !kind) break;
      P.pvKey = key;
      all.push({ kind, lv: all.length, key, pv: true });
      pv += 1;
    }
    // Messengers with nothing open and room for two: the groups go into tabs over the chats, and the chat waiting stands
    // beside them, only to read — the right part is never empty (the reviewer's pass of 30.11.2026: groups | chats, and
    // nothing on the right).
    if (opt.preview && k >= 2 && all.length === k && all[0].kind === 'groups' && !isLeaf(last().kind) && last().kind !== 'ent') {
      const P = last();
      const key = opt.preview(P);
      const kind = CHILD[P.kind];
      if (key && kind) { P.pvKey = key; all.push({ kind, lv: all.length, key, pv: true }); pv += 1; }
    }
    let tabs = false;
    let list = all;
    if (all.length > k && all[0].kind === 'groups') { tabs = true; list = all.slice(1); }
    const start = Math.max(0, list.length - k);
    // The chats folded too: no tabs stand on the screen, the groups are a level of the path again («Messengers › All»).
    const folded = tabs && start > 0 ? [all[0]].concat(list.slice(0, start)) : list.slice(0, start);
    return { all, vis: list.slice(start), folded, tabs: tabs && start === 0, k, pv };
  }
  // The widths of the visible columns: the lists 300 (down to 260), the leaf takes the rest (null — flex), the screen of
  // whom the chat is with 320 beside it; no leaf — the last list takes the rest. One column — the whole tile.
  function colWidths(vis, width) {
    if (vis.length <= 1) return vis.map(() => null);
    const W = Number(width) || 0;
    const leafI = vis.findIndex((L) => isLeaf(L.kind));
    const entI = vis.findIndex((L) => L.kind === 'ent');
    const ws = vis.map(() => LIST_W);
    let rest = W;
    if (entI >= 0) {
      ws[entI] = Math.max(LIST_MIN, Math.min(LEAF_MIN, W - LEAF_MIN - LIST_MIN * (vis.length - 2)));
      rest -= ws[entI];
    }
    const flexI = leafI >= 0 ? leafI : (entI >= 0 ? entI - 1 : vis.length - 1);
    const lists = vis.map((L, i) => i).filter((i) => i !== flexI && i !== entI);
    const lw = lists.length ? Math.max(LIST_MIN, Math.min(LIST_W, Math.floor((rest - LEAF_MIN) / lists.length))) : 0;
    for (const i of lists) ws[i] = lw;
    ws[flexI] = null;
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
          el: null, wait: new Map(), cur: -1, find: null, leafOn: false, agentEnt: null, entNode: null, pressed: false };
        units.set(slot, u);
      }
      // The layout's path is the seed (the first drawing, a reload) and stays it until this window presses: a board whose
      // default holds the tile (People) is drawn before its layout is known, the path comes with the layout after it.
      // After a press this window's own path stands.
      const seed = block ? cleanPath(block.path) : null;
      if (!u.seeded || (!u.pressed && seed && seed.join('\n') !== u.path.join('\n'))) { u.path = seed || []; u.seeded = true; u.find = null; }
      return u;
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
    const listKind = (root, id) => (root === 'messengers' ? 'messenger' : (d.kindOf(id) === 'folder' ? 'folder' : d.kindOf(id)));

    // ── the data of the levels ──
    function agentsList() { const A = d.agents ? d.agents() : null; return A ? A.agents() : null; }
    function agentOf(key) { const l = agentsList(); return l ? l.find((a) => a && a.key === key) || null : null; }
    function folderOf(key) { const A = d.agents ? d.agents() : null; return A ? A.folderOf(key) : null; }
    // The key a list shows with nothing picked: the first that waits for Gennady.
    function previewKey(u, root, L, block) {
      if (L.kind === 'groups') return 'all';
      if (L.kind === 'chats') return d.lists ? d.lists.previewKey(listKind(root, u.id), u.id, listOpts(u, root, L, block)) : null;
      if (L.kind === 'agents') {
        const l = agentsList() || [];
        const w = l.find((a) => a && (a.state === 'waiting' || Number(a.waiting) > 0)) || l[0];
        return w ? w.key : null;
      }
      if (L.kind === 'agent') {
        const f = folderOf(L.key);
        const list = f ? f.chats : [];
        const w = list.find((c) => c && c.state === 'waiting') || dayGroups(list)[0] && dayGroups(list)[0].items[0];
        return w ? w.chatKey : null;
      }
      if (L.kind === 'tree') {
        const top = d.doc && d.doc.known() ? d.doc.kids(null)[0] : null;
        return top ? top.id : null;
      }
      if (L.kind === 'news') {
        const cards = d.news ? d.news.cards() : null;
        const c = cards ? cards.find((x) => !x.read) || cards[0] : null;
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
      if (root === 'agents') {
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
    function groupsCol(u, L, sel) {
      const c = cached(u, `groups|${L.lv}`, () => listCard('Messengers'));
      const gs = d.lists ? d.lists.groups() : [];
      const rows = gs.map((g) => {
        const r = S.row({ title: g.label, id: `unit:group:${g.id}`, onClick: () => pick(u, L.lv, g.id),
          end: g.unread ? make('span', 'lex-today-count', String(g.unread)) : null });
        return markPicked(r, g.id === sel);
      });
      c.box.replaceChildren(...rows);
      return c.el;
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
      const rows = list.map((a) => markPicked(A.agentLine(a, () => pick(u, L.lv, a.key)), a.key === sel, a.key === L.pvKey));
      c.box.replaceChildren(...rows);
      if (!rows.length) c.box.appendChild(S.emptyState({ section: 'agents', title: 'No agents yet' }));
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
      c.el.replaceChild(head, c.el.firstChild);
      c.head = head;
      const A = d.agents();
      const rows = [];
      for (const g of dayGroups(f.chats)) {
        rows.push(S.groupLabel(g.title));
        for (const ch of g.items) {
          rows.push(markPicked(A.line(ch, { agent: { key: a.key, name: a.name || a.key }, open: () => { u.refs.set(ch.chatKey, { kind: 'folder_message', chatKey: ch.chatKey, agent: a.key, title: oneLine(ch.title) || 'Chat' }); pick(u, L.lv, ch.chatKey); } }),
            ch.chatKey === sel, ch.chatKey === L.pvKey));
        }
      }
      c.box.replaceChildren(...rows);
      if (!rows.length) c.box.appendChild(S.emptyState({ face: S.agentFace(a.key, { size: 48, quiet: true }), title: 'No chats yet', line: 'New chat in the head starts one.' }));
      return c.el;
    }
    function closeEnt(u) {
      if (u.entNode) { try { u.entNode.close(); } catch (_) { /* gone */ } u.entNode = null; }
    }
    function entCol(u) {
      const key = u.agentEnt;
      if (!key || !d.entity) return null;
      if (!u.entNode || u.entNode.key !== key) {
        closeEnt(u);
        const a = agentOf(key) || { key, name: key };
        const e = d.entity({ screen: 'agent', agent: { key, name: a.name || key }, name: oneLine(a.name || key), chatKey: '' }, () => { u.agentEnt = null; closeEnt(u); refresh(); });
        if (!e) return null;
        e.key = key;
        e.place(false);
        u.entNode = e;
      }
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
          name.addEventListener('click', () => pick(u, L.lv, p.id));
          r.append(tw, name);
          markPicked(r, p.id === sel, p.id === L.pvKey);
          rows.push(r);
          if (open) walk(p.id, depth + 1);
        }
      };
      walk(null, 0);
      c.box.replaceChildren(...rows);
      if (!rows.length) c.box.appendChild(make('div', 'lex-today-empty', 'No pages yet.'));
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
      const rows = cards.map((x) => markPicked(S.row({
        lead: S.sectionFace('news', { size: 48 }), title: oneLine(x.title) || 'News', sub: oneLine(x.source), time: x.at ? S.listTime(x.at) : '',
        dot: !x.read, id: `unit:news:${x.id}`, onClick: () => openNews(u, L.lv, x),
      }), x.id === selCard, x.id === L.pvKey));
      c.box.replaceChildren(...rows);
      if (!rows.length) c.box.appendChild(make('div', 'lex-today-empty', 'No news.'));
      return c.el;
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
    // A news previewed: its card as the feed draws it, read only (nothing is marked read); a press opens it.
    function newsPreview(u, L) {
      const cards = d.news ? d.news.cards() : [];
      const x = (cards || []).find((c) => c.id === L.key);
      if (!x) return null;
      const c = cached(u, `newspv|${x.id}`, () => ({ el: make('section', 'lex-today lex-unit-preview') }));
      const head = make('div', 'lex-today-head');
      head.appendChild(make('h3', 'lex-today-title', oneLine(x.source) || 'News'));
      head.appendChild(make('span', 'lex-unit-pv', 'Preview'));
      const body = make('div', 'lex-unit-read');
      body.dataset.boardScroll = '1';
      body.appendChild(make('p', 'lex-unit-read-title', oneLine(x.title)));
      if (x.description) body.appendChild(make('p', 'lex-unit-read-sub', oneLine(x.description)));
      // The text of the letter as the section News draws it (LexNews.renderText): paragraphs, bold, points, links as links.
      const text = make('div', 'lex-unit-read-text');
      if (global.LexNews && global.LexNews.renderText) global.LexNews.renderText(text, x.body || '');
      else for (const p of String(x.body || '').split(/\n{2,}/)) if (p.trim()) text.appendChild(make('p', 'lex-unit-read-p', p.trim()));
      body.appendChild(text);
      const M = global.LexMessage;
      const open = M && M.button ? M.button({ label: 'Open the news' }) : make('button', '', 'Open the news');
      open.classList.add('lex-unit-open');
      open.addEventListener('click', () => openNews(u, L.lv - 1, x));
      c.el.replaceChildren(head, body, open);
      return c.el;
    }
    function chatPreview(u, root, L, levels, block, dims) {
      if (root === 'agents') {
        const agent = levels[L.lv - 1] && (levels[L.lv - 1].key || levels[L.lv - 1].pvKey);
        const f = folderOf(agent);
        const ch = f && f.chats.find((x) => x.chatKey === L.key);
        if (!ch) return null;
        const A = d.agents();
        const c = cached(u, `agentpv|${L.key}`, () => ({ el: make('section', 'lex-today lex-board-chat lex-unit-preview') }));
        const head = make('div', 'lex-today-head');
        head.appendChild(make('h3', 'lex-today-title', oneLine(ch.title) || 'Chat'));
        head.appendChild(make('span', 'lex-unit-pv', 'Preview'));
        const body = make('div', 'lex-board-chat-peek');
        const open = () => pick(u, L.lv - 1, ch.chatKey);
        body.appendChild(A.line(ch, { agent: { key: agent, name: agent }, open }));
        if (global.LexTiles && global.LexTiles.peek) body.appendChild(global.LexTiles.peek({ turns: [], hint: 'Open the chat…', onCompose: open }));
        c.el.replaceChildren(head, body);
        return c.el;
      }
      const prev = levels[L.lv - 1];
      const node = d.lists ? d.lists.preview(listKind(root, u.id), u.id, dims, listOpts(u, root, prev, block), L.key) : null;
      if (!node) return null;
      const el = make('section', 'lex-today lex-board-chat lex-unit-preview is-preview');
      const head = make('div', 'lex-today-head');
      head.appendChild(make('h3', 'lex-today-title', 'Your move'));
      head.appendChild(make('span', 'lex-unit-pv', 'Preview'));
      el.append(head, node);
      return el;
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
    const backTo = (u, lay) => { const v = lay.vis[0]; if (v) go(u, parentOf(u.path, v.lv)); };
    function pathMenu(u, lay, anchor) {
      if (!d.menu) return;
      const items = [{ head: 'Path' }];
      for (const f of lay.folded) items.push({ label: f.title, onSelect: () => go(u, cleanPath(u.path).slice(0, f.lv)) });
      for (const v of lay.vis) if (!v.pv) items.push({ label: v.title, checked: v === lay.vis[lay.vis.length - 1] && !v.pv, onSelect: () => go(u, cleanPath(u.path).slice(0, v.lv)) });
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
      const root = rootOf(d.kindOf(id));
      if (!root || !roomy(dims)) return null;
      const u = unitOf(id, block);
      const width = Math.max(0, Number(dims.width) || 0);
      let levels = levelsOf(root, u.path);
      // An agent removed: its level says so and nothing stands after it (its chats are gone with it).
      if (root === 'agents' && levels[1] && agentsList() && !agentOf(levels[1].key)) levels = levels.slice(0, 2);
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
      const ws = colWidths(lay.vis, width);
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
      let chatShown = false;
      lay.vis.forEach((L, i) => {
        const colW = ws[i] != null ? ws[i] : Math.max(0, (width - fixed) / nFlex);
        const sel = L.kind === 'ent' ? null : (lay.all[L.lv + 1] && !lay.all[L.lv + 1].pv ? lay.all[L.lv + 1].key : null);
        const first = i === 0 && lay.folded.length > 0;
        let node = null;
        let leafBack = false;
        try {
          if (L.kind === 'groups') node = groupsCol(u, L, sel);
          else if (L.kind === 'chats') node = chatsCol(u, root, L, block, lay, Object.assign({}, dims, { width: colW, size: 'L' }), sel);
          else if (L.kind === 'agents') node = agentsCol(u, L, sel);
          else if (L.kind === 'agent') node = agentCol(u, L, sel, colW);
          else if (L.kind === 'tree') node = treeCol(u, L, sel);
          else if (L.kind === 'news') node = newsCol(u, L, sel);
          else if (L.kind === 'ent') node = entCol(u);
          else if (L.pv && L.kind === 'chat') node = chatPreview(u, root, L, lay.all, block, Object.assign({}, dims, { width: colW }));
          else if (L.pv && L.kind === 'letter') node = newsPreview(u, L);
          else if (L.kind === 'page') node = pageCol(u, L, dims, colW);
          else if (L.kind === 'chat' || L.kind === 'letter') {
            const c = chatOf(u, root, L, lay.all, block);
            if (c === undefined) node = ladder(u, `leaf|${L.key}`, L.title, null);
            else if (!c) node = gone(L.kind === 'letter' ? 'This news is gone' : 'This chat was deleted', 'It is not in this list any more.', id);
            else {
              loaded(u, `leaf|${L.key}`);
              u.refs.set(L.key, c.ref);
              node = d.chat.leaf(chatSlot, c.ref, {
                width: colW, now: u.pressed, archived: c.archived,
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
        // The head of the first column: «‹ <parent>» (a chat has its own in its head) and the path folded under it.
        const head = node.querySelector ? node.querySelector('.lex-today-head') : null;
        if (head) {
          const had = head.querySelector(':scope > .lex-unit-back');
          if (had) had.remove();
          if (first && !leafBack) head.insertBefore(backButton(u, lay, colW), head.firstChild);
          const bar = head.parentNode && head.parentNode.querySelector(':scope > .lex-unit-path');
          if (bar) bar.remove();
          if (first) head.after(pathBar(u, lay));
        }
        const parts = [node];
        if (u.find && u.find.i === i) parts.unshift(findBar(u, node));
        if (col.childNodes.length !== parts.length || [...col.childNodes].some((n, j) => n !== parts[j])) col.replaceChildren(...parts);
        if (u.find && u.find.i === i) filterRows(node, u.find.text);
        cols.push(col);
      });
      // The chat of a column that left (its level closed, the tile narrowed to a stack of another level): its frame goes.
      if (!chatShown && u.leafOn && d.chat) d.chat.dropLeaf(chatSlot);
      u.leafOn = chatShown;
      for (const [k, c] of [...u.cols]) if (!c.used) u.cols.delete(k);
      // A column that waited and is not on the screen any more: its ladder stops (its word with it).
      for (const k of [...u.wait.keys()]) if (!u.waitUsed.has(k)) loaded(u, k);
      if (u.el.childNodes.length !== cols.length || [...u.el.childNodes].some((n, j) => n !== cols[j])) u.el.replaceChildren(...cols);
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
        if (L && (L.kind === 'chat' || L.kind === 'letter') && !L.pv && d.chat && d.chat.findIn(u.slot)) return;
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
      const kind = col.dataset.kind;
      const key = ref.chatKey || (ref.order ? `__lex_profi__${ref.order}` : '');
      if (!key) return false;
      u.refs.set(key, ref);
      active = slot;
      // A row of a preview column (a chat previewed) opens the chat it shows, at its own level.
      if (col.classList.contains('is-preview') && (kind === 'chat' || kind === 'letter')) pick(u, lv - 1, key);
      else pick(u, lv, key);
      return true;
    }

    return {
      tile,
      press,
      isUnit: (id, dims) => !!rootOf(d.kindOf(id)) && roomy(dims),
      // The columns this tile would show at these dims, counted as tile() counts them (nothing drawn): the pill of the
      // corner says this many levels while the hand goes. A list too small for a unit is one level; no list — null.
      columnsAt(id, dims, block) {
        const root = rootOf(d.kindOf(id));
        if (!root) return null;
        if (!roomy(dims)) return 1;
        const u = unitOf(id, block);
        let levels = levelsOf(root, u.path);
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

  global.WcBoardUnit = { create, fit, colWidths, levelsOf, layoutOf, cleanPath, rootOf, dayGroups, parentOf, isLeaf, LIST_W, LIST_MIN, LEAF_MIN };
})(typeof window !== 'undefined' ? window : globalThis);
