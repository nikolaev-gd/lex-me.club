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
// How many columns stand — in a tile, by its columns on the board (Gennady 07.12.2026, LexBlocks.levels: floor(w / 2),
// three at most — 2–3 columns one, 4–5 two, 6 and 8 three; o.parts of layoutOf), the same on any screen; in a place that is
// no tile (the window's own chat) by its pixels, one pair of numbers (a list 260 and more, what stands open 320 and more):
// the last levels that fit, each list 260, each open thing (a chat, a page, a screen) 320, the last one 320 whatever it
// is. So the place of a screen follows: every level that stands — all; no room for the list — the chat and the screen; no
// room for both — the screen alone in the chat's place. Alone it has «‹» and no ✕, beside — ✕. How wide each column that
// stands is — widthsOf (every column keeps its share of the tile: the parts grow with it); the border itself — splitter,
// one part for every tile.
//
// Pure (node, dev-tools/test-lex-today.mjs): fit, columns, place, screenWidth, colWidths, widthsOf, sideRange, levelsOf, layoutOf, cleanPath,
// isLeaf, pullOf, create.
// create(o) — o: keep(path) a press moved the path; changed() something of it changed (the board draws again); gone() the
// card of the screen was deleted in it. gives { path, screen, refs, ops above }; entity(make) → the screen's own node, made
// once by make(screen) and closed with it (wc-board-chat.js entity).
// On the screen: pressBack(button, back, hold) — «‹»: a press goes back, held — the menu of the whole path.
(function (global) {
  'use strict';

  const { LIST_MIN, LEAF_MIN, LEVELS_MAX } = global.LexBlocks;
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
  // parts — the columns a tile may show (LexBlocks.levels of its columns on the board); none — by the width (px).
  const fit = (width, parts) => (parts > 0 ? Math.min(LEVELS_MAX, parts) : global.LexBlocks.levelsPx(width));
  const opens = (L) => isLeaf(L.kind) || L.kind === 'ent';
  // How many of the last levels stand at this width (or, in a tile, as many as its parts), one at least.
  function columns(levels, width, parts) {
    if (parts > 0) return Math.max(1, Math.min(LEVELS_MAX, parts, levels.length));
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
  // o.preview(level) → the key a list shows with nothing picked (a letter of News, a page of Pages), or null; o.blank(level)
  // → true: nothing picked in that list leaves the next column empty (a list of chats, Agents — Gennady 11.12.2026: no chat
  // opens by itself), a level { kind, lv, key: null, pv: true, blank: true } that takes the leaf's room; o.ent — a screen
  // stands open over the last level: 'chat' (inside the column of its chat) or 'agent' (a column of its own); o.parts — the
  // columns of a tile (LexBlocks.levels of its columns on the board), none — by the width.
  // → { all, vis, folded, crumbs, tabs, k, pv, screen: 'beside' | 'alone' | null, inside } — crumbs: the path above what
  // stands in the first column.
  function layoutOf(levels, width, o) {
    const opt = o || {};
    const k = fit(width, opt.parts);
    const all = levels.map((L) => Object.assign({}, L));
    const last = () => all[all.length - 1];
    // The groups of Messengers are never a column (Gennady 30.11.2026: «вкладки только наверху», as the folders of
    // Telegram): they stand as tabs over the chats and take no room of their own.
    const groups = all.length > 0 && all[0].kind === 'groups';
    const room = groups ? k + 1 : k;
    const inside = !!opt.ent && all.length > 0 && isLeaf(last().kind);
    // The screen of whom a chat is with stands in the chat's place (Gennady 05.12.2026, the canvas «Карточка на месте
    // чата»: what is pressed inside a block opens in it as the next level): it takes no column, the levels left of the chat
    // stand as they stood. A screen of an agent over its list (its passport) is still a column of its own.
    if (opt.ent && all.length && !inside) all.push({ kind: 'ent', lv: all.length, of: last().lv });
    let pv = 0;
    while (all.length < room && all.length && !opens(last()) && (opt.preview || opt.blank)) {
      const P = last();
      const kind = CHILD[P.kind];
      if (!kind) break;
      // Nothing picked in a list of chats (or of agents): its place on the right stands empty until a row is pressed.
      if (opt.blank && opt.blank(P)) { all.push({ kind, lv: all.length, key: null, pv: true, blank: true }); pv += 1; break; }
      const key = opt.preview ? opt.preview(P) : null;
      if (!key) break;
      P.pvKey = key;
      all.push({ kind, lv: all.length, key, pv: true });
      pv += 1;
    }
    const list = groups ? all.slice(1) : all;
    const start = Math.max(0, list.length - columns(list, width, opt.parts));
    let vis = list.slice(start);
    // The chats folded too (one column with a chat open): no tabs stand on the screen, the groups are a level of the path
    // again («Messengers › All»).
    let folded = groups && start > 0 ? [all[0]].concat(list.slice(0, start)) : list.slice(0, start);
    const crumbs = folded;
    // The screen of a chat stands inside the chat's column, in its place: the chat is hidden, not let go.
    const screen = !opt.ent || !all.length ? null : inside ? 'alone' : vis.length > 1 ? 'beside' : 'alone';
    return { all, vis, folded, crumbs, tabs: groups && start === 0, k, pv, screen, inside };
  }
  // The widths of the visible columns (Gennady 02.12.2026, «Границы колонок»; the model of Telegram Desktop and of the
  // window splitter of WAI-ARIA; 07.12.2026 — by shares): the open thing (a chat, a page, the chat of a letter) flexes — it
  // takes what is left; the columns beside it (the lists, the screen of whom a chat is with) keep their SHARE of the tile's
  // width (o.split: the kind of a column → a share 0–1 set by its border; the screen — 'ent'; a px of before, ≥ 1, is px),
  // else the default share — a list 0.4 of two columns, 0.3 of three; the screen 0.3. So every column grows with the tile
  // (Gennady 07.12.2026: «части внутри растут пропорционально»). A unit of chats is the one exception (o.listPx, Gennady
  // 08.12.2026, «Вариант 3»): its list of two columns stands at 320 until its border is moved. The minimums of the columns (a list 260, the open thing
  // 320) are floors while they fit: when the tile cannot hold what is set, the side columns give way toward their minimums
  // together, each by its share of what it has over its minimum; when not even the minimums fit (a tile of 4 columns on
  // a narrow window), every column keeps its share and no floor. No leaf — the last list flexes (a passport beside its
  // agent: the agent's list). o.ent — a screen stands beside the chat inside the leaf (its width is `ent` of the result).
  // → { ws: [px | null (flex)], ent: px | null, flex: the index of the column that flexes, sides: [{ i, key, px, min, want }],
  //     room: the least the flexing column keeps (320; a list — 260) } — sides: the columns of px in order, the screen inside
  // the leaf last (i: 'ent').
  const LIST_DEF = 0.4;
  const LIST_DEF3 = 0.3;
  const ENT_DEF = 0.3;
  function widthsOf(vis, width, o) {
    const opt = o || {};
    const W = Math.max(0, Number(width) || 0);
    const ws = vis.map(() => null);
    const leafI = vis.findIndex((L) => isLeaf(L.kind));
    const entI = vis.findIndex((L) => L.kind === 'ent');
    const inside = !!opt.ent && entI < 0 && leafI >= 0;
    const flex = !vis.length ? -1 : leafI >= 0 ? leafI : (entI > 0 ? entI - 1 : vis.length - 1);
    const out = { ws, ent: null, flex, sides: [], room: flex >= 0 && !isLeaf(vis[flex].kind) && vis[flex].kind !== 'ent' ? LIST_MIN : LEAF_MIN };
    if (flex < 0) return out;
    const set = opt.split && typeof opt.split === 'object' ? opt.split : {};
    const listDef = vis.length + (inside ? 1 : 0) >= 3 ? LIST_DEF3 : LIST_DEF;
    // o.listPx — a list of two columns that stands at so many px by default, not at its share (a unit of chats: 320, В7.140).
    const listPx = Number(opt.listPx) > 0 && vis.length + (inside ? 1 : 0) === 2 ? Number(opt.listPx) : 0;
    // What a column wants, in px: its share of W (or a px of before), else its default share (or the default px of a list).
    const want = (key, def) => { const v = Number(set[key]); return v > 0 && v < 1 ? v * W : v >= 1 ? v : def === 'px' ? listPx : def * W; };
    vis.forEach((L, i) => {
      if (i === flex) return;
      const ent = L.kind === 'ent';
      const min = ent ? LEAF_MIN : LIST_MIN;
      const key = ent ? 'ent' : L.kind;
      const w0 = want(key, ent ? ENT_DEF : listPx ? 'px' : listDef);
      out.sides.push({ i, key, min, px: Math.max(min, w0), want: Math.max(min, w0), raw: w0 });
    });
    if (inside) { const w0 = want('ent', ENT_DEF); out.sides.push({ i: 'ent', key: 'ent', min: LEAF_MIN, px: Math.max(LEAF_MIN, w0), want: Math.max(LEAF_MIN, w0), raw: w0 }); }
    const mins = out.sides.reduce((a, x) => a + x.min, 0) + out.room;
    if (mins > W) {
      // Not even the minimums fit: every side column at its share, the open thing the rest.
      for (const x of out.sides) { x.px = Math.min(x.raw, W); x.want = x.px; x.min = Math.min(x.min, x.px); }
      out.room = Math.max(0, W - out.sides.reduce((a, x) => a + x.px, 0));
    } else {
      const over = out.sides.reduce((a, x) => a + x.px, 0) + out.room - W;
      const slack = out.sides.reduce((a, x) => a + x.px - x.min, 0);
      if (over > 0 && slack > 0) {
        const k = Math.min(1, over / slack);
        for (const x of out.sides) x.px = x.min + (x.px - x.min) * (1 - k);
      }
    }
    for (const x of out.sides) {
      delete x.raw;
      x.px = Math.floor(x.px);
      if (x.i === 'ent') out.ent = x.px; else ws[x.i] = x.px;
    }
    return out;
  }
  // The share a column's width in px is of a tile this wide (what a border writes: LexBlocks.cleanSplit keeps it).
  const shareOf = (px, width) => (Number(width) > 0 ? Math.round(Math.min(0.95, Math.max(0.05, Number(px) / Number(width))) * 10000) / 10000 : null);
  // The widths alone: [px | null (flex)] (the screen inside the leaf — widthsOf(…).ent).
  const colWidths = (vis, width, o) => widthsOf(vis, width, o).ws;
  // The px a side column may take by its border now: its minimum, and what leaves the others where they stand and the
  // flexing column its least (so a border never takes a column away).
  function sideRange(w, key, width) {
    const x = w.sides.find((s) => s.key === key);
    if (!x) return null;
    const others = w.sides.reduce((a, s) => a + (s === x ? 0 : s.px), 0);
    return { px: x.px, min: x.min, max: Math.max(x.min, Math.floor((Number(width) || 0) - others - w.room)) };
  }

  // ── the border of two columns (Gennady 02.12.2026: «двигать границы колонок внутри блока») ─────────────────────────
  // One part for every border of every tile: between a list and the column right of it, between a chat and the screen of
  // whom it is with. A line of 1 px (the line of the columns), lit under the hand; the hand takes it in a zone of 8 px that
  // lies over the column it widens (never over a chat: the live chat is a frame over its column and would take the
  // pointer). Dragged — the column follows the hand live (o.set), the board is written once, on release (o.done); a
  // double click — the default width back (o.done(null)); the keys of the window splitter of WAI-ARIA: ← → by 10 px (with
  // ⇧ by 50), Home and End — the least and the most, written 600 ms after the last key. Escape, a cancel of the pointer, a
  // lost capture, the window left — the width it had before the hand. While it is dragged the board's gesture stands
  // (html.lex-board-gesture: no text is selected, the frames of the chats take no pointer) and no tile moves under it
  // (data-no-drag).
  //   splitter(o) → { el, update(o) }; o: { label, zone: 'left' | 'right' — the side the zone lies on (the column it
  //   widens), sign: +1 — dragged right the column grows (it stands left of the border), −1 — dragged left;
  //   range() → { px, min, max }, set(px) — the width while the hand goes, done(px | null) — the width taken (null — the
  //   default), clear() — nothing taken: what set() kept for the drawings meanwhile goes }
  const SASH_KEY = 600;
  function splitter(o0) {
    let o = o0;
    const el = document.createElement('div');
    el.className = 'lex-split';
    el.setAttribute('role', 'separator');
    el.setAttribute('aria-orientation', 'vertical');
    el.tabIndex = 0;
    el.dataset.noDrag = '1';
    let drag = null;          // { pid, x0, px0, px }
    let keyTimer = 0;
    let keyPx = null;
    const root = () => document.documentElement;
    function paint() {
      const r = o.range ? o.range() : null;
      el.classList.toggle('is-left', o.zone !== 'right');
      el.classList.toggle('is-right', o.zone === 'right');
      el.setAttribute('aria-label', o.label || 'Resize the column');
      el.title = 'Drag to resize · double-click to reset';
      if (!r) return;
      el.setAttribute('aria-valuenow', String(Math.round(keyPx != null ? keyPx : r.px)));
      el.setAttribute('aria-valuemin', String(Math.round(r.min)));
      el.setAttribute('aria-valuemax', String(Math.round(r.max)));
    }
    const clamp = (px, r) => Math.round(Math.max(r.min, Math.min(r.max, px)));
    function end(take) {
      const d = drag;
      if (!d) return;
      drag = null;
      try { if (el.hasPointerCapture && el.hasPointerCapture(d.pid)) el.releasePointerCapture(d.pid); } catch (_) { /* gone */ }
      el.classList.remove('is-dragging');
      root().classList.remove('lex-board-gesture', 'lex-split-drag');
      global.removeEventListener('blur', quit);
      document.removeEventListener('keydown', esc, true);
      if (take && d.px !== d.px0) o.done(d.px);
      else { o.set(d.px0); if (o.clear) o.clear(); }
      paint();
    }
    const quit = () => end(false);
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); quit(); } };
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || drag) return;
      const r = o.range ? o.range() : null;
      if (!r) return;
      e.preventDefault();
      e.stopPropagation();
      drag = { pid: e.pointerId, x0: e.clientX, px0: r.px, px: r.px, r };
      try { el.setPointerCapture(e.pointerId); } catch (_) { /* a pointer already up */ }
      el.classList.add('is-dragging');
      root().classList.add('lex-board-gesture', 'lex-split-drag');
      try { const sel = global.getSelection && global.getSelection(); if (sel && sel.rangeCount) sel.removeAllRanges(); } catch (_) { /* none */ }
      global.addEventListener('blur', quit);
      document.addEventListener('keydown', esc, true);
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pid) return;
      if (e.buttons === 0) { end(true); return; }
      const px = clamp(drag.px0 + (o.sign < 0 ? -1 : 1) * (e.clientX - drag.x0), drag.r);
      if (px === drag.px) return;
      drag.px = px;
      o.set(px);
      el.setAttribute('aria-valuenow', String(px));
    });
    el.addEventListener('pointerup', (e) => { if (drag && e.pointerId === drag.pid) end(true); });
    el.addEventListener('pointercancel', quit);
    el.addEventListener('lostpointercapture', () => { if (drag) end(true); });
    // A double click on the border (not on the head of the tile: that puts the tile on the whole board).
    el.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); clearTimeout(keyTimer); keyPx = null; o.done(null); });
    el.addEventListener('click', (e) => e.stopPropagation());
    el.addEventListener('keydown', (e) => {
      const r = o.range ? o.range() : null;
      if (!r || drag) return;
      const was = keyPx != null ? keyPx : r.px;
      const step = e.shiftKey ? 50 : 10;
      const dir = o.sign < 0 ? -1 : 1;
      let px = null;
      if (e.key === 'ArrowRight') px = was + dir * step;
      else if (e.key === 'ArrowLeft') px = was - dir * step;
      else if (e.key === 'Home') px = r.min;
      else if (e.key === 'End') px = r.max;
      if (px == null) return;
      e.preventDefault();
      e.stopPropagation();
      keyPx = clamp(px, r);
      o.set(keyPx);
      el.setAttribute('aria-valuenow', String(keyPx));
      clearTimeout(keyTimer);
      keyTimer = setTimeout(() => { const v = keyPx; keyPx = null; if (v != null && v !== r.px) o.done(v); else { o.set(r.px); if (o.clear) o.clear(); } }, SASH_KEY);
    });
    paint();
    return {
      el,
      get dragging() { return !!drag || keyPx != null; },
      update(next) { o = next; paint(); },
    };
  }

  // ── what is open in one place ────────────────────────────────────────────────────────────────────────────────────
  function create(o) {
    const d = o || {};
    let path = [];
    let screen = null;        // { kind, key, lv, who, node }
    const refs = new Map();   // a key of the path → what it opens (a chat's ref), this window's only
    let back = null;          // { path, on }: what stood before a thing from outside replaced it (came), while `on` stands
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
      if (moved && back && !same(p, back.on)) back = null;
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
      up: (lv) => {
        if (inner() && inner().up()) { nav.moved(); return true; }
        if (screen) return nav.close();
        // A thing from outside replaced what stood open here: «‹» brings that back first (Gennady 07.12.2026).
        if (back && (lv == null || lv >= path.length) && same(path, back.on)) { const p = back.path; back = null; return put(p, null, true); }
        return put(path.slice(0, Math.max(0, (lv == null ? path.length : lv) - 1)), null, true);
      },
      // A thing from outside (a notification, a link) replaced the path `was` (wc-board-unit.js openIn): «‹» leads back to it.
      came: (was) => { const p = cleanPath(was); back = p.length && !same(p, path) ? { path: p, on: path.slice() } : null; },
      get cameFrom() { return back ? back.path.slice() : null; },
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

  global.WcBoardNav = { create, fit, columns, place, screenWidth, colWidths, widthsOf, shareOf, sideRange, splitter, LIST_DEF, levelsOf, layoutOf, cleanPath, isLeaf, pullOf, pressBack, holdBack, wordOf, WORD };
})(typeof window !== 'undefined' ? window : globalThis);
