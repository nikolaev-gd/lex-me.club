// wc-board-nav.js — what is open in a tile of the board and in the window's own chat: one place decides what stands open,
// where «‹» leads, what ✕ closes and where the screen of whom a chat is with stands (docs/spec/20-chat.md, «Единица: одно
// место решает, что открыто»). The page and the Mac app (one build); the iPhone has its own stack (NavigationStack).
// Gennady 30.11.2026. Before it the passport of an agent, the screen of a chat of a tile and the screen of the window's
// chat each kept their own state, their own width and their own way back.
//
// What is open in a place — { path, screen }:
//   path    the keys picked, level by level (a unit «list + open», wc-board-unit.js; a tile of one chat has none). The
//           layout keeps it (`keep`), and only a press writes it.
//   screen  the screen over it, one level more: { kind, key, at?, lv?, who } — kind 'chat' (a card of a person or a group, a
//           passport, by the chat `key`), 'agent' (a screen of the agent `key` of a unit — at: 'passport' (none), 'log',
//           'archived', 'screen' —, at the level `lv`: a chat open under that agent stays in the path and comes back when it
//           closes) or 'section' (a section over the whole tile, webchat/wc-board-section.js). It is never in
//           the layout: this device keeps it over a reload (webchat/wc-board-kept.js, stand).
//   inside  a screen that is a section of the page (webchat/wc-section-make.js) has levels of its own, and a chat opened from
//           it is one more: its node says them — node.levels() → [{ title, go }] from the lowest one (the screen itself),
//           node.up() → true when it stepped back inside. up() asks it before the screen closes; levels() gives them to the
//           path and its menu; moved() — they changed. Nothing else reads what is inside.
// The only ways to change it: pick, open, toggle, close, up, to; seed (the path of the layout), stand (after a reload), save and restore (a head
// pulled out, a chat docked, ⌘Z). Every press of «‹», ✕, the name of whom a chat is with, the menu and the line of the path,
// Escape and every pull go through them. up() takes away the last level on the screen — what is inside the screen first,
// then the screen. An operation that
// changes nothing gives false, and its button is not drawn (canUp).
//
// The widths — one rule and one pair of numbers (LexBoard: a list 260 and more, what stands open 320 and more): the columns
// on the screen are the last levels that fit, each list 260, each open thing (a chat, a page, a screen) 320, the last one
// 320 whatever it is; four at most. So the place of a screen follows: every level that stands — all; no room for the list —
// the chat and the screen; no room for both — the screen alone in the chat's place. Alone it has «‹» and no ✕, beside — ✕.
//
// Pure (node, dev-tools/test-lex-today.mjs): fit, columns, place, screenWidth, colWidths, levelsOf, layoutOf, cleanPath,
// isLeaf, pullOf, create.
// create(o) — o: keep(path) a press moved the path; changed() something of it changed (the board draws again); gone() the
// card of the screen was deleted in it. gives { path, screen, refs, ops above }; entity(make) → the screen's own node, made
// once by make(screen) and closed with it (wc-board-chat.js entity).
// On the screen: pressBack(button, back, hold) — «‹»: a press goes back, held — the menu of the whole path.
(function (global) {
  'use strict';

  const { LIST_MIN, LEAF_MIN, LEVELS_MAX, GAP } = global.LexBoard;
  const LIST_MAX = 560;     // a list wider only stretches its rows: the rest goes to the open thing
  const SCREEN_W = 360;     // a screen beside a chat takes this much when the chat keeps its own minimum
  const PATH_MAX = 4;
  const KEY_MAX = 160;
  const HOLD_MS = 500;      // «‹» held: the menu of the whole path
  // The word over a screen, and its name in the path.
  const WORD = { person: 'Contact', group: 'Group', agent: 'Agent', log: 'Activity', archived: 'Archived', screen: 'Agent' };
  const wordOf = (s) => (s ? WORD[s.at] || WORD[s.who && s.who.screen] || 'Card' : '');

  // ── pure: the levels ─────────────────────────────────────────────────────────────────────────────────────────────
  const FIRST = { messengers: 'groups', chats: 'chats', agents: 'agents', agent: 'agent', docs: 'tree', news: 'news' };
  const CHILD = { groups: 'chats', chats: 'chat', agents: 'agent', agent: 'chat', tree: 'page', news: 'letter' };
  const LEAF = { chat: true, page: true, letter: true };
  const isLeaf = (kind) => !!LEAF[kind];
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
  const same = (a, b) => a.length === b.length && a.every((k, i) => k === b[i]);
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

  // ── pure: the widths ─────────────────────────────────────────────────────────────────────────────────────────────
  const fit = (width) => global.LexBoard.levels(width);
  const opens = (L) => isLeaf(L.kind) || L.kind === 'ent';
  // How many of the last levels stand at this width, one at least.
  function columns(levels, width) {
    const w = Number(width) || 0;
    let n = 0;
    let sum = 0;
    for (let i = levels.length - 1; i >= 0 && n < LEVELS_MAX; i -= 1) {
      sum += n === 0 || opens(levels[i]) ? LEAF_MIN : LIST_MIN;
      if (n && sum > w) break;
      n += 1;
    }
    return Math.max(1, n);
  }
  // Where the screen of whom a chat is with stands in a place of this width — list: a list of chats stands left of the
  // chat: 'all' (the three), 'beside' (the chat and the screen), 'alone' (the screen in the chat's place).
  function place(width, list) {
    const n = columns((list ? [{ kind: 'chats' }] : []).concat([{ kind: 'chat' }, { kind: 'ent' }]), width);
    return n > 2 ? 'all' : n > 1 ? 'beside' : 'alone';
  }
  // The width of a screen beside a chat of a window this wide: the chat keeps its own 320 first.
  const screenWidth = (width) => Math.max(LEAF_MIN, Math.min(SCREEN_W, (Number(width) || 0) - LEAF_MIN));
  // What a unit shows at width W: the visible columns, the levels folded into «‹», the groups folded into tabs.
  // o.preview(level) → the key a list shows with nothing picked (the right side is never empty), or null; o.ent — a screen
  // stands open over the last level: 'chat' (inside the column of its chat) or 'agent' (a column of its own).
  // → { all, vis, folded, crumbs, tabs, k, pv, screen: 'beside' | 'alone' | null, inside } — crumbs: the path above what
  // stands in the first column.
  function layoutOf(levels, width, o) {
    const opt = o || {};
    const k = fit(width);
    const all = levels.map((L) => Object.assign({}, L));
    const last = () => all[all.length - 1];
    // The groups of Messengers are never a column (Gennady 30.11.2026: «вкладки только наверху», as the folders of
    // Telegram): they stand as tabs over the chats and take no room of their own.
    const groups = all.length > 0 && all[0].kind === 'groups';
    const room = groups ? k + 1 : k;
    const inside = !!opt.ent && all.length > 0 && isLeaf(last().kind);
    if (opt.ent && all.length) all.push({ kind: 'ent', lv: all.length, of: last().lv });
    let pv = 0;
    while (all.length < room && all.length && !opens(last()) && opt.preview) {
      const P = last();
      const key = opt.preview(P);
      const kind = CHILD[P.kind];
      if (!key || !kind) break;
      P.pvKey = key;
      all.push({ kind, lv: all.length, key, pv: true });
      pv += 1;
    }
    const list = groups ? all.slice(1) : all;
    const start = Math.max(0, list.length - columns(list, width));
    let vis = list.slice(start);
    // The chats folded too (one column with a chat open): no tabs stand on the screen, the groups are a level of the path
    // again («Messengers › All»).
    let folded = groups && start > 0 ? [all[0]].concat(list.slice(0, start)) : list.slice(0, start);
    const crumbs = folded;
    const screen = !opt.ent || !all.length ? null : vis.length > 1 ? 'beside' : 'alone';
    // The screen of a chat stands inside the chat's column; alone there, the chat is hidden, not let go.
    if (inside) {
      if (screen === 'alone') { vis = folded.slice(-1); folded = folded.slice(0, -1); } else vis = vis.slice(0, -1);
    }
    return { all, vis, folded, crumbs, tabs: groups && start === 0, k, pv, screen, inside };
  }
  // The widths of the visible columns: an even share each, the lists by whole cells of the board (the odd cells go to the
  // leaf), 260 to 560; the leaf takes the rest (null — flex) and keeps 320, a passport 320 beside its agent; no leaf — the
  // last list takes the rest. One column — the whole tile. o.cells — the cells of the tile across (none — the share is not
  // rounded); o.ent — a screen stands beside the chat inside the leaf (one more share, the leaf keeps 640).
  function colWidths(vis, width, o) {
    if (vis.length <= 1) return vis.map(() => null);
    const opt = o || {};
    const W = Number(width) || 0;
    const leafI = vis.findIndex((L) => isLeaf(L.kind));
    const entI = vis.findIndex((L) => L.kind === 'ent');
    const ws = vis.map(() => null);
    let rest = W;
    if (entI >= 0) { ws[entI] = LEAF_MIN; rest -= LEAF_MIN; }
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

  // ── what is open in one place ────────────────────────────────────────────────────────────────────────────────────
  function create(o) {
    const d = o || {};
    let path = [];
    let screen = null;        // { kind, key, lv, who, node }
    const refs = new Map();   // a key of the path → what it opens (a chat's ref), this window's only
    const tell = () => { if (d.changed) d.changed(); };
    // The screen goes; its node with it. A card deleted in it is told after the change.
    function drop() {
      const s = screen;
      screen = null;
      if (!s || !s.node) return false;
      let gone = false;
      try { gone = !!s.node.close(); } catch (_) { /* gone */ }
      s.node = null;
      return gone;
    }
    const spec = (s) => (s ? { kind: s.kind, key: s.key, at: s.at, lv: s.lv, who: s.who } : null);
    const sameScreen = (a, b) => (a && a.key) === (b && b.key) && (a && a.kind) === (b && b.kind) && ((a && a.at) || '') === ((b && b.at) || '');
    const inner = () => (screen && screen.node && typeof screen.node.up === 'function' ? screen.node : null);
    // The one change: the path and the screen that stand after it. press — the layout keeps the path.
    function put(nextPath, nextScreen, press, quiet) {
      const p = cleanPath(nextPath);
      const moved = !same(p, path);
      const other = !sameScreen(nextScreen, screen);
      if (!moved && !other) return false;
      path = p;
      let gone = false;
      if (other) { gone = drop(); screen = nextScreen ? Object.assign({ node: null }, spec(nextScreen)) : null; }
      if (moved && press && d.keep) d.keep(path.slice());
      if (!quiet) tell();
      if (gone && d.gone) d.gone();
      return true;
    }
    const nav = {
      refs,
      get path() { return path.slice(); },
      get screen() { return screen; },
      isOpen: (kind, key, at) => sameScreen(screen, { kind, key, at }),
      // The keys picked by a press: what stood open over the old ones closes.
      pick: (p) => put(p, null, true),
      // The screen opens; p — the path it stands over, when it is another (a level only shown is picked by it).
      open: (s, p) => put(p || path, s, true),
      // The screen kept from before a reload, while the tile is being drawn: no press, no drawing is asked for.
      stand: (s) => put(path, s, false, true),
      toggle: (s, p) => (nav.isOpen(s.kind, s.key, s.at) ? nav.close() : nav.open(s, p)),
      // quiet — the board is being drawn: no drawing is asked for.
      close: (quiet) => !!screen && put(path, null, true, quiet),
      // The last level on the screen goes: a level inside the screen, the screen, else the level `lv` (the last of the path).
      up: (lv) => (inner() && inner().up() ? (nav.moved(), true) : screen ? nav.close() : put(path.slice(0, Math.max(0, (lv == null ? path.length : lv) - 1)), null, true)),
      canUp: () => !!screen || path.length > 0,
      // What is inside the screen, from the screen itself up: [{ title, go }]; none — [].
      levels: () => (inner() && inner().levels ? inner().levels() : []),
      // A level inside the screen came or went: the path is drawn again.
      moved: () => { if (screen) tell(); },
      // The level `lv` is the last one: the path that ends with it, no screen over it.
      to: (lv) => put(path.slice(0, Math.max(0, lv)), null, true),
      // The path the layout gives (the first drawing, a reload): no press, nothing is written or drawn by it.
      seed: (p) => { const q = cleanPath(p); return put(q, same(q, path) ? screen : null, false, true); },
      save: () => ({ path: path.slice(), screen: spec(screen) }),
      // What was saved stands again (the board's own change writes the path).
      restore: (s) => put(s.path, s.screen, false),
      // Only the screen of what was saved, when the place still shows what it stood over (⌘Z of a pull).
      reopen: (s) => !screen && !!s.screen && same(s.path, path) && put(path, s.screen, false),
      // The node of the screen, made once.
      entity(make) {
        if (!screen) return null;
        if (!screen.node) screen.node = make(screen) || null;
        return screen.node;
      },
      // A screen pulled out of its place by its head (lex-board.js `from`): it leaves, the undo brings it back.
      leave: () => { const was = nav.save(); nav.close(); return () => { nav.reopen(was); }; },
    };
    return nav;
  }

  // The screen of a place pulled out by its head into a tile of its own (lex-board.js): what it carries, the place it leaves.
  function pullOf(nav, id) {
    const w = nav.screen && nav.screen.who;
    if (!w || !w.screen) return null;
    const ref = { screen: w.screen, at: nav.screen.at, chatKey: w.chatKey, name: w.name, agent: w.agent && w.agent.key, sub: w.sub, folder: w.folder ? '1' : '' };
    for (const k of Object.keys(ref)) if (!ref[k]) delete ref[k];
    return { tile: { kind: 'entity', ref }, from: { id, leave: nav.leave } };
  }

  // ── on the screen ────────────────────────────────────────────────────────────────────────────────────────────────
  // «‹» of a head: a short press goes back; held HOLD_MS (hold(anchor) given: a level of a unit) it opens the menu of the
  // whole path, and let go after that nothing goes back. `lex-press`: the head it stands in is not drawn anew under the
  // press (lex-board.js held), so a board drawn again meanwhile does not lose it.
  function pressBack(b, back, hold) {
    const held = holdBack(b, hold);
    b.addEventListener('click', (e) => { e.stopPropagation(); if (!held()) back(); });
  }
  // The hold alone, for a button with a press of its own (the arrow of a section in a tile) → held(): asked at the click,
  // true when it ends a hold.
  function holdBack(b, hold) {
    let was = false;
    let timer = 0;
    b.classList.add('lex-press');
    if (hold) {
      b.addEventListener('pointerdown', () => { was = false; clearTimeout(timer); timer = setTimeout(() => { was = true; hold(b); }, HOLD_MS); });
      const stop = () => clearTimeout(timer);
      for (const t of ['pointerup', 'pointerleave', 'pointercancel']) b.addEventListener(t, stop);
    }
    return () => { const h = was; was = false; return h; };
  }

  global.WcBoardNav = { create, fit, columns, place, screenWidth, colWidths, levelsOf, layoutOf, cleanPath, isLeaf, pullOf, pressBack, holdBack, wordOf, WORD };
})(typeof window !== 'undefined' ? window : globalThis);
