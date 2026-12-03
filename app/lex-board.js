// lex-board.js — the board of tiles of a wide window (docs/PLAN-HOME-BLOCKS.md, «Сетка плиток», 29.11.2026; ios/Lex/
// STANDARD.md В7.97; docs/spec/20-chat.md, «Главная на компьютере», «Сетка плиток»). The page and the Mac app only, the
// window of 900 and wider; the iPhone and the extension have no board.
//
// Gennady, 29.11.2026: «три размера — туповато»; the board is laid out as the widgets of an iPad. A grid of cells of one
// size, 64×110 px in every window (Gennady 30.11.2026: «блоки не меняют размер», inside they do not stretch; they only go
// down, the board scrolls up and down), 8 between the tiles and 8 around (29.11.2026: «уже»). The layout stands in 16
// columns; a window shows as many as fit — fewer (the tiles that do not fit go down) or more (free cells on the right) —
// and that view is always made from the layout, never written by the window (viewOf, below). A tile stands on whole
// cells: { id, x, y, w, h } — ANY size by cells (Gennady 29.11.2026, the third
// of three: «размер любой по клеткам, привычные прилипают»): width from 1 to all the columns of the window (Gennady
// 02.12.2026: a block as wide as the board — one wider than the 16 of the layout stands 16 there and keeps its own width in
// `wide`), height from 1 down, never under the smallest its
// kind may be (`known`, lex-today.js: a chat 4×3, a list 4×2, Day 2×2, an icon 1×1). The usual sizes (SIZES: 4×2, 4×4,
// 8×4, 4×8, 8×8, 12×4, 12×8 and the whole board — all the columns × 8, sizesAt) stick to the corner and are what ⋯ → Size
// offers.
// Nothing stands over anything and nothing is lost: every change goes through ONE function (planLayout, the designer's
// «Сетка — финал»): the tile placed stands, who it covers moves right then down, the ones it pushed before go back, the
// whole board rises (gravity), the guard. Every frame of a gesture is planned from the layout at its start and only
// shown; the layout changes once, on release, and only if the check holds (check: no overlap, the tiles counted, inside
// the columns, none can rise). The size of a tile changes what it says, never its scale (dims.size — 'icon', 'S', 'M',
// 'L'; what each block says is its owner's).
//
// What a person does (create):
//   • a tile dragged by any place but its controls (after 6 px): it follows the mouse lifted (scale 1.035), a frame
//     shows its cells, the others step aside as the hand goes; the release puts it there. Over the middle of a chat tile
//     — a chat dropped joins it (merge): a chat tile the hand comes onto does not step aside for 250 ms and never while
//     the hand is over its middle, and the target is found where it stood at the start (it never runs away); over the
//     entry of another space in the rail — it goes there (outside); beyond the edge of the window — its own window
//     (window). The board scrolls at its edges;
//   • the corner at the bottom right dragged: the tile follows the hand, its content drawn for each new size, the pill
//     by the corner says «10 × 6 · 2 levels» (yellow on a usual size, why at the smallest), the others step aside;
//   • a row of any level of a list held 420 ms (moving earlier cancels: the list scrolls), or the head of an open column
//     held so (moving earlier moves the tile), is pulled out as a new tile: a chat or a leaf 4×4, a list 4×8 (pullBlock);
//     let go over the middle of a chat tile — a tab of it; over the middle of a unit that holds the chat (o.dockable) —
//     it opens there (o.dock), the tile pulled goes; a list over a list — nothing, no frame; the thing on the board
//     already — that tile is lit, no second one. The head's unit goes to the level above in the same change
//     (onChange's `pull.from`, one step of undo). A right click or the key of the menu — «Open as a block» (o.place);
//   • ⋯ of a tile (o.more): the owner's menu — the sizes, the other spaces, full screen, remove;
//   • a double click on the head: the tile on the whole board, Escape — back.
// A gesture ends on release (or a move with no button: the release came unseen); a cancel of the pointer, a lost capture,
// Escape, the window left — end it with nothing changed. While it goes the tiles only move (transform, 360 ms). Every
// change goes to onChange(layout, label, delta) then. No message pops up after a change (Gennady, 28.11.2026): undo is
// ⌘Z and «Undo» in ⋯ of the thin bar. setLocked(true) — no gesture until the layout is read. «N blocks below ↓» — the
// tiles that do not fit at the bottom of the view (o.onBelow, below, toBelow()): the window draws it in its thin bar.
//
// THE LIVE NODES. A tile whose render gives the same node as the last time keeps its wrap, and the wraps are absolutely
// placed children of one grid that are never reordered: a move is new coordinates, not a move in the page — the live chat
// (the window's one thread and field), a live document keep their scroll, focus and caret.
//
// The layout (the account keeps it, user_settings.data.homeLayout.<space>-g4, supabase/migrations/home_layout.sql — the
// door wants an object with `cols`, so `cols: []` is written beside):
//   { v: 2, cols: [], g: 4, tiles: [{ id, x, y, w, h, wide?, home?: { x, y, by }, chats?: [ref], ref?: { … }, path?: [key],
//     split?: { <kind of a column>: px } }],
// `wide` — the own width of a block wider than 16 (w is then 16); `split` — the widths set by the borders of its columns
// (webchat/wc-board-nav.js widthsOf, cleanSplit).
//     views?: { '<columns>': { '<id>': [x, y] } }, viewed?: [columns, …] }
// `views` — the places Gennady gave the tiles in a window of another number of columns than 16, at most 6 of them, the
// newest first in `viewed` (jsonb keeps no order of keys); the sizes are common, x and y of the tiles are of 16 always. A
// client of before them reads and writes the layout without them: those places are then made anew. `home` — where a tile stood before the tile `by` pushed it (it goes back when that one gives the place back). The key
// of the free sizes is its own (keyOf): a client of the seven sizes reads and writes `<space>` and would snap every size
// back on its next change — it cannot touch `<space>-g4`. The first reading takes `<space>` once (the designer's grid,
// g: 3, as it stands; the columns, the grid before) and nothing is written until the next change, then under the new key.
// A tile is a block of the board's owner (`known`: its id or the kind of its id, lex-today.js) — one of its own blocks by
// its id ('waiting', 'day', …), or a tile of a kind that may stand many times, by the prefix of its id: a chat tile
// 'c…' (`chats`: what reopens each chat, chatRef; merged — a tab per chat), and the owner's kinds with a `ref` (a folder of
// chats 'f…', a document 'd…', …: KIND_OF). The STORED layout is the truth: the default stands only when nothing is
// stored, and a block taken off never comes back by itself.
//
//   LexBoard.COLS, ROWS, GAP, PAD, SIZES, ICON, sizeName(w, h), sizeTitle(w, h), isUsual(w, h), stick(fw, fh, sx, sy),
//            levels(width), minOf(known, id), fitSize(known, id, w, h), sizesFor(known, id), sizeOf(w, h),
//            metrics(width) → { cw, rh, sx, sy, cols }, keyOf(space)
//   LexBoard.planLayout(tiles, op, hide, cols = 16) → { pos, pushed, back }, commitPlan(l, plan), settle(l, op, hide, cols) —
//            the one function; check(before, after, { delta, hide, size, cols }) → '' or why not; textSize(l) — as the
//            server counts
//   LexBoard.viewOf(l, cols, hide) — the layout as that many columns show it (a layout of them; a tile wider than them has
//            its own width in `wide`); changeIn(l, cols, hide, fn) — fn(view, cols) → a new view, taken into the layout
//   LexBoard.normalize(raw, def, known, hide)   → a valid layout of the free sizes
//   LexBoard.place(l, id, x, y, hide), resize(l, id, w, h, hide), add(l, tile, x?, y?, hide), remove(l, id, hide),
//            merge(l, from, to, hide), mergeRef(l, ref, to), unmerge(l, id, hide), take(l, id, hide), append(l, tile, hide),
//            addFit(l, tile, hide), compact(l, hide), freeSpot(l, w, h, hide), same(a, b)
//                                  — pure: a new layout, or null when the change cannot be made; each takes the columns
//                                    last (16 when not given)
//   LexBoard.chatRef(c), refKey(ref), chatBlock(refs, w, h), tile(kind, ref, w, h), blockOf(l, id), isChat(t), kindOf(id), ids(l)
//   LexBoard.pullBlock(pull), descOf(tile), pullKey(pull), standingOf(l, pull), landingOf(pull, { merge, dock, list }, mid),
//            withPath(l, id, path) — what a row or a head pulled out becomes, what stands once, where it lands
//   LexBoard.held(node) — the press of a row stands in that node now; putRows(box, nodes) — the rows of a list drawn anew:
//            under a press they wait for its end (the board is drawn again then), else they stand at once;
//            pullFrom(node, ev) — a node of a tile carried out by a gesture of its own (a tab of a row of tabs): the pull
//            begins under the hand → { cancel() }, or null;
//            leaving(l, pull) — the layout without the chat a tab of a chat tile carries out (pull.from.chat)
//   LexBoard.create({ render(id, dims, tile), onChange(layout, label, delta, pull), more(id, anchor), known, onBelow(), levelsAt(id, dims, tile), rowSel, outside,
//            pulled(id, on, pull), dockable(id, ref), dock(id, spec), place(pull, fromId), pullMenu(at, items, node) })
//        render(id, { w, h, size, width, height, full }, tile) → the node of the tile, or null — not drawn (it takes no cells)
//        rowSel — a row of a list that can be pulled out (default [data-board-row]); its ref is el.__boardRef
//        outside — { over(x, y, el, kind) → a key or null, clear(), drop({ kind, id, block }, key) }
//        window — a block or a row let go beyond the edge of the window (docs/spec/20-chat.md, «Отдельное окно блока»): window({ kind, id,
//          block, ref }, { x, y } on the screen) → true when it opened a window of its own (the board does not change)
//        → { el, layout, topRow, setLayout(l, still), refresh(), still(render), focus(id), unfocus(), focused, busy, carry(e, spec),
//            dropAt(block, x, y), setLocked(on), hidden, cols, below, toBelow() }
//   LexBoard.store({ space, def, known, read(show, key), put(body), hidden(), signals, onLayout(layout) })
//        → { layout, def, key, legacy, watch(), unwatch(), load(), change(l, label, delta), undo(), canUndo, versions(), pick(i),
//            reset(), isDefault, ready (the account's layout read), by }; onReady() once it is
(function (global) {
  'use strict';

  const COLS = 16;
  const ROWS = 8;           // the height of «Tall» and «Whole board» (the sizes); no more the rows that fill the screen
  // The cell, in px, the same in every window (Gennady 30.11.2026: «блоки не меняют размер»): what his window of 1236×993
  // gave (1162×953 of the board: 64.1 and 110.1). The window changes how many columns there are, never the cell.
  const CELL_W = 64;
  const CELL_H = 110;
  const MAX_COLS = 400;     // the most columns a board is asked for (a window of 28 thousand)
  const VIEWS_MAX = 6;      // the widths whose own places the layout keeps (`views`), the newest first
  const GAP = 8;            // between the tiles, and the margin of the board (Gennady 29.11.2026: «уже»; was 12 and 12)
  const PAD = 8;
  const GRID = 4;          // the mark of a layout of the free sizes (normalize); 3 — the designer's grid of seven sizes
  const MAX_Y = 200;
  const MAX_H = 32;
  const MAX_TILES = 40;
  const SLOP = 6;
  const UNDO_MAX = 50;
  const STICK = 8;          // px of travel a usual size holds the corner for (the designer's)
  const MAX_TEXT = 20000;   // the door of the server: length(p_layout::text) (home_layout.sql)
  // Any size by cells (Gennady 29.11.2026: «размер любой по клеткам», the third of three): width from 1 to all the columns
  // of the board (02.12.2026), height from 1 down;
  // the usual sizes stick (the corner holds them for STICK px more) and are the ones ⋯ → Size offers. The whole board is
  // a size like the others; «Full screen» of ⋯ stays apart (for a while, Escape back).
  const SIZES = Object.freeze([
    Object.freeze({ w: 4, h: 2, name: 'Medium' }),
    Object.freeze({ w: 4, h: 4, name: 'Large' }),
    Object.freeze({ w: 8, h: 4, name: 'Extra large' }),
    Object.freeze({ w: 4, h: 8, name: 'Tall' }),
    Object.freeze({ w: 8, h: 8, name: 'Tall extra large' }),
    Object.freeze({ w: 12, h: 4, name: 'Wide' }),
    Object.freeze({ w: 12, h: 8, name: 'Wide tall' }),
    Object.freeze({ w: 16, h: 8, name: 'Whole board' }),
  ]);
  // The icon (1×1): a size of its own for the blocks that draw one (their known entry says `icon`).
  const ICON = Object.freeze({ w: 1, h: 1, name: 'Icon' });
  const CHAT_W = 4;
  const CHAT_H = 4;
  const MAX_CHAT_TILES = 24;
  const MAX_MEMBERS = 6;
  // The kinds of the tiles that may stand many times: the prefix of the id → the kind. An entity — the screen of whom a
  // chat is with (a person, a group, an agent's passport) pulled out of a unit by its head (wave 4 of the unit).
  const KIND_OF = Object.freeze({ c: 'chat', f: 'folder', d: 'doc', p: 'pages', s: 'section', e: 'entity' });
  // «Pinned» and «Shopping list» stand once: their ids are their kinds, though their letters read as a made id (the
  // block Pinned drew the pages of Docs from 4×3 up, the check of 30.11.2026).
  const MANY_ID = /^(?!(?:pinned|shopping)$)([cfdpse])[a-z0-9]{4,24}$/;

  const int = (v, lo, hi, d) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  const clone = (l) => JSON.parse(JSON.stringify(l));
  const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; } };
  // The usual sizes of a board of `cols` columns: «Whole board» is all of its columns (Gennady 02.12.2026: a block as wide
  // as the window), the others as they are while they fit (12 × 8 of a board of 12 is its whole board).
  function sizesAt(cols = COLS) {
    const n = Math.max(1, Math.min(MAX_COLS, Math.round(Number(cols)) || COLS));
    const out = SIZES.filter((s) => s.name !== 'Whole board' && s.w <= n && !(s.w === n && s.h === ROWS));
    out.push(Object.freeze({ w: n, h: ROWS, name: 'Whole board' }));
    return out;
  }
  const isUsual = (w, h, cols = COLS) => sizesAt(cols).some((s) => s.w === w && s.h === h);
  // «10 × 6», «Whole board» (all the columns of the board, as tall as «Tall»).
  const sizeName = (w, h, cols = COLS) => (w === cols && h === ROWS ? 'Whole board' : `${w} × ${h}`);
  const sizeTitle = (w, h, cols = COLS) => { const s = sizesAt(cols).find((x) => x.w === w && x.h === h) || (w === 1 && h === 1 ? ICON : null); return s && s.name !== 'Whole board' ? `${s.name} ${w} × ${h}` : sizeName(w, h, cols); };
  // The key of a space's layout in the account (homeLayout.<key>, home_layout.sql). The free sizes live under a key of
  // their own: a client of before them reads and writes `<space>` (and would snap every size back to its seven on its
  // next change), so it can never touch this one; the first reading takes the old key once (store, `legacy`).
  const keyOf = (space) => `${space || 'today'}-g${GRID}`;
  // The levels (columns) a list of this width shows: k fit when 260·(k−1) + 320 ≤ width (the designer's one rule). The one
  // pair of numbers of the app: a list is 260 and more, what stands open 320 (webchat/wc-board-nav.js lays the columns by it).
  const LIST_MIN = 260;
  const LEAF_MIN = 320;
  const LEVELS_MAX = 4;
  const levels = (width) => Math.max(1, Math.min(LEVELS_MAX, Math.floor((Number(width) - LEAF_MIN) / LIST_MIN) + 1 || 1));
  // The smallest a tile may be, by what it is (`known`: { id or kind: true | { min: [w, h], why, icon, list } }).
  function minOf(known, id) {
    const k = known && typeof known === 'object' ? (Object.prototype.hasOwnProperty.call(known, id) ? known[id] : known[kindOf(id)]) : null;
    const m = k && typeof k === 'object' && Array.isArray(k.min) ? k.min : [1, 1];
    return { w: int(m[0], 1, COLS, 1), h: int(m[1], 1, MAX_H, 1), why: (k && k.why) || '', icon: !!(k && k.icon), list: !!(k && k.list) };
  }
  // The size a tile of that kind takes for w×h on a board of `cols` columns: not under its minimum — but an icon stays an
  // icon when it draws one, and no tile is wider than the board.
  function fitSize(known, id, w, h, cols = COLS) {
    const m = minOf(known, id);
    let W = int(w, 1, MAX_COLS, CHAT_W);
    let H = int(h, 1, MAX_H, CHAT_H);
    if (m.icon && W === 1 && H === 1) return { w: 1, h: 1 };
    W = Math.min(Math.max(W, m.w), cols);
    H = Math.max(H, m.h);
    return { w: W, h: H };
  }
  // The usual sizes a tile of that kind may take on a board of `cols` columns (⋯ → Size, the catalog): not under its
  // minimum; the icon when it has one; «Whole board» — all the columns.
  function sizesFor(known, id, cols = COLS) {
    const m = minOf(known, id);
    const out = sizesAt(cols).filter((s) => s.w >= m.w && s.h >= m.h);
    return (m.icon ? [ICON] : []).concat(out);
  }
  // The size the corner draws: the cells nearest to the hand; a usual size within STICK px more holds it.
  // fw, fh — the cells the hand covers (fractions); sx, sy — the step of a cell in px; cols — the columns of the board
  // (a tile is never wider than them; «Whole board» is all of them). → { w, h, stuck }
  function stick(fw, fh, sx, sy, cols = COLS) {
    let best = null;
    let bd = Infinity;
    const ex = 0.5 + STICK / (sx || 80);
    const ey = 0.5 + STICK / (sy || 90);
    for (const s of sizesAt(cols)) {
      const dx = Math.abs(fw - s.w);
      const dy = Math.abs(fh - s.h);
      if (dx > ex || dy > ey) continue;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = s; }
    }
    if (best) return { w: best.w, h: best.h, stuck: true };
    const w = Math.max(1, Math.min(cols, MAX_COLS, Math.round(fw)));
    const h = Math.max(1, Math.min(MAX_H, Math.round(fh)));
    return { w, h, stuck: isUsual(w, h, cols) };
  }
  // What a tile says by its size: an icon — its mark and a number; small — a big number or one line; medium — the lines
  // that fit; large — everything, scrolling inside.
  function sizeOf(w, h) {
    if (w <= 1 || h <= 1) return 'icon';
    if (w <= 2 || h <= 2) return w >= 4 ? 'M' : 'S';
    return 'L';
  }
  // The board this wide: the cell never changes, the columns are as many as fit (may be more than 16: free cells on the
  // right). The height of the board changes nothing but how much of it is seen.
  function metrics(width) {
    const W = Number(width) > 0 ? Number(width) : 1200;
    const cols = Math.max(1, Math.min(MAX_COLS, Math.floor((W - 2 * PAD + GAP) / (CELL_W + GAP))));
    return { cw: CELL_W, rh: CELL_H, sx: CELL_W + GAP, sy: CELL_H + GAP, cols };
  }

  // ── chat tiles ──
  // What reopens a chat, and nothing more (the layout is written whole on every change, at most 20000 characters).
  const REF_KEYS = ['chatKey', 'order', 'source', 'tab', 'folder', 'title', 'client', 'kind', 'agent'];
  function chatRef(c) {
    if (!c || typeof c !== 'object') return null;
    const out = {};
    for (const k of REF_KEYS) {
      let v = c[k];
      if (typeof v === 'number' && Number.isFinite(v)) v = String(v);
      if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, k === 'title' ? 80 : 160);
    }
    if (!out.chatKey && !out.order) return null;
    if (!out.title) out.title = 'Chat';
    return out;
  }
  const refKey = (c) => (c && (c.chatKey || (c.order ? `profi:${c.order}` : ''))) || '';
  const isChat = (t) => !!(t && Array.isArray(t.chats) && t.chats.length);
  const newId = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  function kindOf(id) {
    const m = MANY_ID.exec(String(id || ''));
    return m ? KIND_OF[m[1]] : String(id || '');
  }
  function members(list) {
    const seen = new Set();
    const out = [];
    for (const c of Array.isArray(list) ? list : []) {
      const r = chatRef(c);
      const k = refKey(r);
      if (!r || seen.has(k)) continue;
      seen.add(k);
      out.push(r);
    }
    return out;
  }
  function chatBlock(refs, w, h) {
    const chats = members(refs).slice(0, MAX_MEMBERS);
    return chats.length ? { id: newId('c'), x: 0, y: 0, w: int(w, 1, COLS, CHAT_W), h: int(h, 1, MAX_H, CHAT_H), chats } : null;
  }
  // A tile of a kind that may stand many times, with its ref (a folder, a document, a section): its id is new.
  function tile(kind, ref, w, h) {
    const p = Object.keys(KIND_OF).find((k) => KIND_OF[k] === kind);
    if (!p || p === 'c') return null;
    return { id: newId(p), x: 0, y: 0, w: int(w, 1, COLS, 4), h: int(h, 1, MAX_H, 4), ref: cleanRef(ref) };
  }
  function cleanRef(ref) {
    const out = {};
    if (!ref || typeof ref !== 'object') return out;
    for (const k of Object.keys(ref).slice(0, 8)) {
      let v = ref[k];
      if (typeof v === 'number' && Number.isFinite(v)) v = String(v);
      if (typeof v === 'string' && /^[a-zA-Z]{1,16}$/.test(k)) out[k] = v.trim().slice(0, 120);
    }
    return out;
  }
  // The widths of the columns of a unit Gennady set by their borders (webchat/wc-board-nav.js, «Границы колонок»): the kind
  // of a column → px. A few short keys, whole px of 200–4000; nothing set — none.
  const SPLIT_KEYS = /^[a-z]{1,12}$/;
  function cleanSplit(v) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out = {};
    let n = 0;
    for (const k of Object.keys(v)) {
      const px = Math.round(Number(v[k]));
      if (n >= 8 || !SPLIT_KEYS.test(k) || !Number.isFinite(px) || px < 200 || px > 4000) continue;
      out[k] = px;
      n += 1;
    }
    return n ? out : null;
  }
  // The path of a unit «list + open» (webchat/wc-board-unit.js): what is picked, level by level — up to four keys of 160.
  function cleanPath(p) {
    const out = [];
    for (const v of Array.isArray(p) ? p : []) {
      const s = typeof v === 'number' && Number.isFinite(v) ? String(v) : (typeof v === 'string' ? v.trim() : '');
      if (!s || out.length >= 4) break;
      out.push(s.slice(0, 160));
    }
    return out;
  }
  // ── a thing pulled out of a unit (wave 4: «Вытаскивание», the designer's 29.11.2026) ──
  // A row of any level of any unit, or the open thing by the head of its column, carries what it is (`__boardPull` of the
  // node, or a function giving it; a row of a chat only — its `__boardRef`):
  //   { ref }                      a chat → a chat tile 4×4 (a leaf)
  //   { tile: { kind, ref }, list } a folder of chats, the folder of an agent, a page, a screen → a tile of that kind:
  //                                a list 4×8, a leaf 4×4
  //   from: { id, path, leave() }   pulled by the head: the tile it leaves, the path that tile's unit takes then (the
  //                                level above, as Finder), leave() — done once it landed → a function that undoes it;
  //                                chat — the key of the chat a tab of a chat tile carries: it leaves that tile
  //   wait: true                   not known yet (the chat of a letter being opened): no pull for now
  // What it is, as a word of one: «chat:<key>», «folder:<id>», «agent:<key>», «page:<id>», «ent:<screen>:<key>», «id:<id>» —
  // a thing stands once per board (`descOf` of each tile: no second copy, the row of one there says «on board»).
  const PULL_LIST = [4, 8];
  const PULL_LEAF = [4, 4];
  function pullBlock(p) {
    if (!p || typeof p !== 'object' || p.wait) return null;
    if (p.ref) return chatBlock([p.ref], PULL_LEAF[0], PULL_LEAF[1]);
    if (!p.tile || !p.tile.kind || p.tile.kind === 'chat') return null;
    const z = p.list ? PULL_LIST : PULL_LEAF;
    return tile(p.tile.kind, p.tile.ref || {}, z[0], z[1]);
  }
  function descOf(t) {
    if (!t || !t.id) return [];
    if (isChat(t)) return t.chats.map((c) => `chat:${refKey(c)}`).filter((s) => s.length > 5);
    const k = kindOf(t.id);
    const r = t.ref && typeof t.ref === 'object' ? t.ref : {};
    if (k === 'folder') return [r.agent ? `agent:${r.agent}` : `folder:${String(r.folder || 'all').replace(/^folder:/, '')}`];
    if (k === 'doc') return r.page ? [`page:${r.page}`] : [];
    if (k === 'entity') return r.screen && (r.agent || r.chatKey) ? [`ent:${r.screen}:${r.agent || r.chatKey}${r.at ? `:${r.at}` : ''}`] : [];
    if (k === 'section') return r.section ? [`section:${r.section}`] : [];
    if (!MANY_ID.test(t.id)) return [`id:${t.id}`];
    return [];
  }
  // The layout without the chat that a tab of a chat tile carries out (`from.chat`): the tile keeps the others, at its
  // place and size. Nothing to leave — the layout as it is.
  function leaving(l, p) {
    const f = p && p.from;
    const t = f && f.chat && l ? find(l, f.id) : null;
    if (!t || !isChat(t) || t.chats.length < 2) return l;
    const out = clone(l);
    const b = find(out, f.id);
    b.chats = b.chats.filter((c) => refKey(c) !== f.chat);
    return b.chats.length ? out : l;
  }
  const pullKey = (p) => { const b = pullBlock(p); return b ? descOf(b)[0] || '' : ''; };
  // The tile that stands for this thing on the board already (its own tile, not a unit that shows it), or null.
  function standingOf(l, p) {
    const k = pullKey(p);
    return k && l && Array.isArray(l.tiles) ? l.tiles.find((t) => descOf(t).includes(k)) || null : null;
  }
  // Where a thing let go over a tile lands (the designer's «Куда бросить»): a chat over the middle of a chat tile it can
  // join — 'merge' (tabs); a chat over the middle of a unit that holds it — 'dock' (it opens there, the pulled tile goes);
  // a list that stands on the board, carried over a list — 'none' (no place to land: no frame, nothing changes); anything
  // else — 'cell' (the cells under it). A list just pulled out of a row (o.row) lands under the hand wherever it is let go,
  // as a chat does (Gennady 30.11.2026: an agent pulled out of Agents vanished over every list of the board).
  // o: { merge, dock, list } — the target can take the chat as a tab, holds the chat, is a list; mid — over its middle.
  function landingOf(p, o, mid) {
    const q = o || {};
    if (p && p.ref && mid && q.merge) return 'merge';
    if (p && p.ref && mid && q.dock) return 'dock';
    if (p && p.list && q.list && !q.row) return 'none';
    return 'cell';
  }
  // The layout with the path of a tile set (a unit pulled from by its head goes to the level above; a unit a chat was
  // docked into opens it): a new layout, or the same one when the tile is gone.
  function withPath(l, id, path) {
    const out = clone(l);
    const t = find(out, id);
    if (!t || t.chats) return out;
    const p = cleanPath(path);
    if (p.length) t.path = p; else delete t.path;
    return out;
  }
  const chatCount = (l) => l.tiles.filter(isChat).length;
  const ids = (l) => (l && Array.isArray(l.tiles) ? l.tiles.map((t) => t.id) : []);
  const find = (l, id) => l.tiles.find((t) => t.id === id) || null;
  const blockOf = (l, id) => { const t = l && Array.isArray(l.tiles) ? find(l, id) : null; return t ? clone(t) : null; };

  // ── the placing: one function for every change of the board (the designer's «Сетка — финал», 29.11.2026) ──
  // planLayout(tiles, op, hide, cols) never changes what it is given; it returns where every tile stands, so that
  //   · no two tiles overlap, every tile lies inside the `cols` columns (16 — the layout itself; another number — how a
  //     window of that width shows it, viewOf), x ≥ 0, y ≥ 0; a tile wider than the columns is as wide as they are;
  //   0 a tile that stands past the last column (a window narrower than the layout) goes, after all that fit, top to
  //     bottom and left to right, to the first free place from its own row down;
  //   1 the tile the hand placed (op.id with op.rect, or the frame of a tile still to come, op.phantom) stands where it
  //     was put;
  //   2 the others, top to bottom and left to right: one it covers moves right to the first free place in its row, no
  //     room on the right — down to the first free row;
  //   3 the neighbours this same tile pushed before (their `home`, by its id) go back to where they stood, when free now;
  //   4 the whole board rises: every tile, top to bottom, left to right, goes up until it meets another (gravity, as the
  //     vertical compact of react-grid-layout; «nothing rises by itself» is gone with its check);
  //   5 the guard: what still overlaps goes under everything (never seen in the checks), and rises again.
  // A gesture plans every frame from the layout as it stood when the hand went down (its `base`) and shows the plan only;
  // the layout changes once, when the hand is let go. `hide` — the ids the board does not draw (their owner gave no node:
  // «News» with no news): they take no cells and keep their own place; one that comes back goes through here as the tile
  // placed (its cells), the others step aside.
  const NONE = new Set();
  const SLOT = '_slot';
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const byPlace = (a, b) => a.y - b.y || a.x - b.x;
  const rectOf = (t) => ({ x: t.x, y: t.y, w: t.w, h: t.h });
  function clampRect(r, cols = COLS) {
    const w = int(r.w, 1, cols, 1);
    const h = int(r.h, 1, MAX_H, 1);
    return { x: int(r.x, 0, cols - w, 0), y: int(r.y, 0, MAX_Y, 0), w, h };
  }
  const homeOf = (h) => (h && typeof h === 'object' && typeof h.by === 'string' && h.by && Number.isFinite(Number(h.x)) && Number.isFinite(Number(h.y))
    ? { x: int(h.x, 0, COLS - 1, 0), y: int(h.y, 0, MAX_Y, 0), by: h.by.slice(0, 32) } : null);
  function planLayout(tiles, op, hide, cols = COLS) {
    op = op || {};
    const off = hide || NONE;
    const list = Array.isArray(tiles) ? tiles : [];
    const items = list.filter((t) => !off.has(t.id)).map((t) => {
      const r = clampRect(t, cols);
      const x = int(t.x, 0, MAX_COLS, 0);
      return Object.assign({ id: t.id, home: homeOf(t.home), past: x > r.x ? x : -1 }, r);
    });
    if (op.phantom) items.push(Object.assign({ id: SLOT, home: null, past: -1 }, clampRect(op.phantom, cols)));
    const fixedId = op.phantom ? SLOT : op.id;
    const fx = items.find((it) => it.id === fixedId) || null;
    if (fx && op.rect) Object.assign(fx, clampRect(op.rect, cols), { past: -1 });
    // 0 · the tiles past the last column: each to the first free place from its row down, after all that fit
    const stands = items.filter((it) => it.past < 0);
    for (const it of items.filter((x) => x.past >= 0).sort((a, b) => a.y - b.y || a.past - b.past)) {
      const open = (x, y) => stands.every((o) => !overlap(o, { x, y, w: it.w, h: it.h }));
      let x = 0;
      let y = it.y;
      while (!open(x, y)) { if (x < cols - it.w) x++; else { x = 0; y++; } }
      it.x = x;
      it.y = y;
      stands.push(it);
    }
    const pushed = new Set();
    const back = new Set();
    // 1–2 · the push: what the placed tile (or a tile placed before it) covers moves right, or down when no room
    const placed = fx ? [fx] : [];
    const hits = (r) => placed.some((o) => o !== r && overlap(o, r));
    for (const it of items.filter((x) => x !== fx).sort(byPlace)) {
      if (hits(it)) {
        pushed.add(it.id);
        let x = it.x + 1;
        while (x <= cols - it.w && hits(Object.assign({}, it, { x }))) x++;
        if (x <= cols - it.w) it.x = x;
        else { let y = it.y + 1; while (hits(Object.assign({}, it, { y }))) y++; it.y = y; }
      }
      placed.push(it);
    }
    // 3 · the return: neighbours this tile pushed before go back where they stood, if that is free now
    const free = (r, self) => items.every((o) => o === self || !overlap(o, r));
    if (op.id) {
      for (let pass = 0; pass < 8; pass++) {
        let moved = false;
        for (const it of items) {
          if (it === fx || !it.home || it.home.by !== op.id) continue;
          const r = Object.assign({}, it, { x: it.home.x, y: it.home.y });
          if ((r.x !== it.x || r.y !== it.y) && r.x + r.w <= cols && free(r, it)) { it.x = r.x; it.y = r.y; back.add(it.id); moved = true; }
        }
        if (!moved) break;
      }
    }
    // 4 · gravity up, the whole board
    const rise = () => {
      for (let pass = 0; pass <= items.length; pass++) {
        let moved = false;
        for (const it of items.slice().sort(byPlace)) {
          while (it.y > 0 && free(Object.assign({}, it, { y: it.y - 1 }), it)) { it.y--; moved = true; }
        }
        if (!moved) break;
      }
    };
    rise();
    // 5 · the guard: anything still overlapping goes under everything, then the board rises again
    let guarded = false;
    for (const it of items.slice().sort(byPlace)) {
      if (free(it, it)) continue;
      it.y = Math.max(0, ...items.filter((o) => o !== it).map((o) => o.y + o.h));
      if (it.id !== SLOT) pushed.add(it.id);
      guarded = true;
    }
    if (guarded) rise();
    const pos = {};
    for (const it of items) pos[it.id] = rectOf(it);
    for (const t of list) if (off.has(t.id)) pos[t.id] = clampRect(t, cols);
    return { pos, pushed, back, op, guarded };
  }
  // The plan written into a layout (the only place a tile's place changes): a new layout. A neighbour pushed keeps where it
  // stood before (`home`, by the id of the tile that pushed it) until another tile is placed or it went back.
  function commitPlan(l, plan) {
    const out = clone(l);
    const op = plan.op || {};
    for (const t of out.tiles) {
      const r = plan.pos[t.id];
      if (!r) continue;
      const home = homeOf(t.home);
      if (plan.pushed.has(t.id) && op.id && !(home && home.by === op.id)) t.home = { x: t.x, y: t.y, by: op.id };
      if (plan.back.has(t.id) || t.id === op.id || (home && op.id && home.by !== op.id)) delete t.home;
      Object.assign(t, r);
    }
    return out;
  }
  // The layout through the one function: a new layout.
  const settle = (l, op, hide, cols = COLS) => commitPlan(l, planLayout(l.tiles, op, hide, cols));
  // jsonb as text (Postgres writes «, » and «: »): the length the door of the server counts.
  function pgText(v) {
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v)) return `[${v.map(pgText).join(', ')}]`;
    if (typeof v === 'object') return `{${Object.keys(v).filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}: ${pgText(v[k])}`).join(', ')}}`;
    return JSON.stringify(v);
  }
  const textSize = (l) => pgText(l).length;
  // The check before a layout is written and after every action (Lex's rule: a rule broken is pinned by a check):
  // no two tiles overlap, the number of tiles is the one expected (`delta`: +1 a row pulled out, −1 a tile removed), every
  // tile inside the columns (16, or `cols` of a view), none can rise a row, the text fits the door. → '' when it holds, else
  // why not (one line).
  function check(before, after, opt) {
    const o = opt || {};
    const off = o.hide || NONE;
    const cols = o.cols || COLS;
    if (!after || !Array.isArray(after.tiles)) return 'no layout';
    const ts = after.tiles;
    if (new Set(ts.map((t) => t.id)).size !== ts.length) return 'a tile twice';
    if (before && Array.isArray(before.tiles) && typeof o.delta === 'number' && ts.length !== before.tiles.length + o.delta) {
      return `${ts.length} tiles, ${before.tiles.length + o.delta} expected`;
    }
    for (const t of ts) {
      if (![t.x, t.y, t.w, t.h].every(Number.isInteger)) return `${t.id}: not whole cells`;
      if (t.x < 0 || t.y < 0 || t.w < 1 || t.h < 1 || t.x + t.w > cols) return `${t.id}: off the ${cols} columns`;
    }
    const vis = ts.filter((t) => !off.has(t.id));
    for (let i = 0; i < vis.length; i++) {
      for (let j = i + 1; j < vis.length; j++) if (overlap(vis[i], vis[j])) return `${vis[i].id} over ${vis[j].id}`;
    }
    for (const t of vis) {
      if (t.y > 0 && !vis.some((q) => q !== t && overlap(q, Object.assign({}, t, { y: t.y - 1 })))) return `${t.id} can rise from row ${t.y}`;
    }
    if (o.size && textSize(after) > MAX_TEXT) return `${textSize(after)} characters, the server takes ${MAX_TEXT}`;
    return '';
  }
  // The free place for a w×h tile nearest to `near` (its top left; the top left of the board when not given).
  function freeNear(l, w, h, near, hide, cols = COLS) {
    const off = hide || NONE;
    const rects = (l.tiles || []).filter((t) => !off.has(t.id));
    const n = near || { x: 0, y: 0 };
    const maxY = Math.max(0, ...rects.map((o) => o.y + o.h));
    let best = null;
    let bd = Infinity;
    for (let y = 0; y <= maxY; y++) {
      for (let x = 0; x <= cols - w; x++) {
        const c = { x, y, w, h };
        if (rects.some((o) => overlap(o, c))) continue;
        const d = Math.abs(x - n.x) + Math.abs(y - n.y) * 1.2;
        if (d < bd) { bd = d; best = c; }
      }
    }
    return best ? { x: best.x, y: best.y } : { x: 0, y: maxY };
  }
  // The first free place for a w×h tile in reading order: the highest row, then the leftmost (below the others when full).
  function freeSpot(l, w, h, hide, cols = COLS) {
    const off = hide || NONE;
    const rects = (l.tiles || []).filter((t) => !off.has(t.id));
    const maxY = Math.max(0, ...rects.map((o) => o.y + o.h));
    for (let y = 0; y <= maxY; y++) {
      for (let x = 0; x <= cols - w; x++) if (!rects.some((o) => overlap(o, { x, y, w, h }))) return { x, y };
    }
    return { x: 0, y: maxY };
  }
  // The board without holes at the top (every board is so: the callers of old).
  const compact = (l, hide) => settle(clone(l), {}, hide);
  // The tile to the cell x, y: it stands there, the ones it covers step aside, the board rises.
  function place(l, id, x, y, hide, cols = COLS) {
    const t = find(l, id);
    if (!t) return null;
    const out = settle(l, { id, rect: { x, y, w: t.w, h: t.h } }, hide, cols);
    return same(out, l) ? null : out;
  }
  // A new size (⋯ → Size): the top left kept, moved left only as far as the right edge asks; the whole board from 0, 0.
  // A tile wider than the columns (a block made as wide as a wider window) is drawn as wide as they are and keeps its own
  // width in `wide` (widen).
  function resize(l, id, w, h, hide, cols = COLS) {
    const t = find(l, id);
    if (!t) return null;
    const full = int(w, 1, MAX_COLS, wideOf(t));
    const W = Math.min(full, cols);
    const H = int(h, 1, MAX_H, t.h);
    const whole = W === cols && H >= ROWS;
    const out = widen(settle(l, { id, rect: { x: whole ? 0 : Math.min(t.x, cols - W), y: whole ? 0 : t.y, w: W, h: H } }, hide, cols), id, full);
    return same(out, l) ? null : out;
  }
  // A new tile: at the cell x, y (the ones it covers step aside), or the first free place. null — it stands here
  // already, or the board is full.
  function add(l, t, x, y, hide, cols = COLS) {
    if (!t || !t.id || find(l, t.id) || l.tiles.length >= MAX_TILES) return null;
    if (isChat(t) && chatCount(l) >= MAX_CHAT_TILES) return null;
    const out = clone(l);
    const n = clone(t);
    const full = int(wideOf(n), 1, MAX_COLS, 1);
    const r = clampRect(n, cols);
    n.w = Math.min(full, cols);
    n.h = r.h;
    delete n.home;
    delete n.wide;
    const at = x != null && y != null ? { x: int(x, 0, cols - n.w, 0), y: int(y, 0, MAX_Y, 0) } : freeSpot(out, n.w, n.h, hide, cols);
    n.x = at.x;
    n.y = at.y;
    out.tiles.push(n);
    return widen(settle(out, { id: n.id, rect: rectOf(n) }, hide, cols), n.id, full);
  }
  const append = (l, t, hide, cols = COLS) => add(l, t, null, null, hide, cols);
  // A tile from the catalog: the first free place (nobody is pushed), the board rises.
  const addFit = (l, t, hide, cols = COLS) => add(l, t, null, null, hide, cols);
  // Any tile off the board: what it showed stays in the base (Gennady, 29.11.2026: убрал блок — чат остаётся). The board
  // rises into its place.
  function remove(l, id, hide, cols = COLS) {
    const out = clone(l);
    const i = out.tiles.findIndex((t) => t.id === id);
    if (i < 0) return null;
    out.tiles.splice(i, 1);
    return settle(out, {}, hide, cols);
  }
  function take(l, id, hide, cols = COLS) {
    const t = find(l, id);
    const next = t ? remove(l, id, hide, cols) : null;
    return next ? { layout: next, block: clone(t) } : null;
  }
  // One chat tile dropped on another: one tile with the chats of both (the target's place and size).
  function merge(l, fromId, toId, hide, cols = COLS) {
    if (fromId === toId) return null;
    const out = clone(l);
    const a = find(out, fromId);
    const b = find(out, toId);
    if (!a || !b || !isChat(a) || !isChat(b)) return null;
    const chats = members(b.chats.concat(a.chats));
    if (chats.length > MAX_MEMBERS || chats.length === b.chats.length) return null;
    b.chats = chats;
    out.tiles.splice(out.tiles.indexOf(a), 1);
    return settle(out, {}, hide, cols);
  }
  function mergeRef(l, ref, toId) {
    const out = clone(l);
    const b = find(out, toId);
    const r = chatRef(ref);
    if (!b || !r || !isChat(b) || b.chats.some((c) => refKey(c) === refKey(r)) || b.chats.length >= MAX_MEMBERS) return null;
    b.chats.push(r);
    return out;
  }
  // A merged tile into one tile per chat: the first keeps its place, the others go to the first free places.
  function unmerge(l, id, hide, cols = COLS) {
    const out = clone(l);
    const t = find(out, id);
    if (!t || !isChat(t) || t.chats.length < 2) return null;
    if (chatCount(out) + t.chats.length - 1 > MAX_CHAT_TILES || out.tiles.length + t.chats.length - 1 > MAX_TILES) return null;
    const rest = t.chats.slice(1);
    t.chats = [t.chats[0]];
    let next = out;
    for (const c of rest) next = add(next, { id: newId('c'), x: 0, y: 0, w: wideOf(t), h: t.h, chats: [c] }, null, null, hide, cols) || next;
    return next;
  }

  // ── how a window shows the layout: `cols` columns (Gennady 30.11.2026: «блоки не меняют размер, они только перемещаются
  // вниз») ──
  // The layout stands in 16 columns; a window shows as many as fit (metrics). A view is the layout as that many columns
  // show it: the same tiles at the same sizes, their places by the one function (planLayout) — always made, never written
  // by a window that changes its size. A tile wider than the columns is drawn as wide as they are and keeps its own width
  // in `wide` (of the view only). Where its places come from: the places Gennady gave that width himself (`views`), else
  // the nearest wider width that has some (the layout itself is the one of 16), else the nearest narrower.
  //   l.views  { '<cols>': { '<id>': [x, y] } } — only the places, VIEWS_MAX widths; l.viewed — those widths, the newest first
  const wideOf = (t) => t.wide || t.w;
  function widen(l, id, full) {
    const t = find(l, id);
    if (t && full > t.w) t.wide = full; else if (t) delete t.wide;
    return l;
  }
  const viewsOf = (l) => (l && l.views && typeof l.views === 'object' ? l.views : {});
  function sourceOf(l, cols) {
    if (viewsOf(l)[cols]) return cols;
    const all = Object.keys(viewsOf(l)).map(Number).concat(COLS).sort((a, b) => a - b);
    return all.find((n) => n >= cols) || all[all.length - 1];
  }
  function viewOf(l, cols, hide) {
    if (cols === COLS) return l;
    const from = sourceOf(l, cols);
    const places = from === COLS ? null : viewsOf(l)[from];
    // Every tile laid at its own width (a block wider than 16 keeps it in `wide`), as wide as the columns let it.
    const bare = (t) => { const n = clone(t); delete n.home; n.w = wideOf(t); return n; };
    const own = (x, n) => { for (const t of x.tiles) { const b = find(l, t.id); if (b) t.w = Math.min(wideOf(b), n); } return x; };
    let v = { v: 2, cols: [], g: GRID, tiles: l.tiles.filter((t) => !places || places[t.id]).map((t) => {
      const n = bare(t);
      if (places) [n.x, n.y] = places[t.id];
      return n;
    }) };
    if (places) {
      v = settle(v, {}, hide, from);
      // A tile that came after these places were given: the first free place.
      for (const t of l.tiles) if (!places[t.id]) v = add(v, bare(t), null, null, hide, from) || v;
    }
    if (from !== cols || !places) v = settle(own(v, cols), {}, hide, cols);
    v.tiles = l.tiles.map((t) => find(v, t.id)).filter(Boolean);
    for (const t of l.tiles) widen(v, t.id, wideOf(t));
    return v;
  }
  // The places of a view kept for its width — the newest of VIEWS_MAX.
  function withView(l, v, cols) {
    const out = clone(l);
    const kept = Object.assign({}, viewsOf(l));
    kept[cols] = {};
    for (const t of v.tiles) if (find(out, t.id)) kept[cols][t.id] = [t.x, t.y];
    return setViews(out, kept, [cols].concat(Array.isArray(l.viewed) ? l.viewed : []));
  }
  // The views of a layout in their one order (the keys by number, the places by the order of the tiles: `same` compares the
  // text), no more than VIEWS_MAX, the oldest dropped. Anything broken — a width, a tile not here, a place not of whole
  // cells — is left out; with none left the layout has no such field.
  function setViews(l, views, viewed) {
    delete l.views;
    delete l.viewed;
    const good = {};
    for (const k of Object.keys(views && typeof views === 'object' ? views : {})) {
      const n = Number(k);
      const raw = views[k];
      if (!Number.isInteger(n) || String(n) !== k || n < 1 || n > MAX_COLS || n === COLS || !raw || typeof raw !== 'object') continue;
      const places = {};
      let any = false;
      for (const t of l.tiles) {
        const p = Object.prototype.hasOwnProperty.call(raw, t.id) ? raw[t.id] : null;
        if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isInteger) || p[0] < 0 || p[0] >= n || p[1] < 0 || p[1] > MAX_Y) continue;
        places[t.id] = [p[0], p[1]];
        any = true;
      }
      if (any) good[n] = places;
    }
    const order = [...new Set((Array.isArray(viewed) ? viewed : []).concat(Object.keys(good).map(Number)))].filter((n) => Number.isInteger(n) && good[n]).slice(0, VIEWS_MAX);
    if (!order.length) return l;
    l.views = {};
    for (const n of order.slice().sort((a, b) => a - b)) l.views[n] = good[n];
    l.viewed = order;
    return l;
  }
  // The layout with the oldest views dropped while its text does not fit the door of the server.
  function fitViews(l) {
    let out = l;
    while (out.views && textSize(out) > MAX_TEXT) out = setViews(clone(out), Object.fromEntries(out.viewed.slice(0, -1).map((n) => [n, out.views[n]])), out.viewed.slice(0, -1));
    return out;
  }
  // What was done on a view, taken into the layout (the layout of 16 changes by its own rules, its places never become
  // those of the view): a tile that came — the first free place; one that went — the board rises; a size — set where the
  // tile stands; the chats of a tile — as they are now; and the places of this width kept. null — it cannot be.
  function adopt(l, v, cols, hide) {
    if (cols === COLS) return v;
    let out = clone(l);
    out.tiles = out.tiles.filter((t) => find(v, t.id));
    if (out.tiles.length !== l.tiles.length) out = settle(out, {}, hide);
    for (const t of v.tiles) {
      const b = find(out, t.id);
      if (!b) {
        out = add(out, t, null, null, hide);
        if (!out) return null;
        continue;
      }
      if (t.chats) b.chats = clone(t.chats);
      if (wideOf(b) !== wideOf(t) || b.h !== t.h) out = resize(out, t.id, wideOf(t), t.h, hide) || out;
    }
    return withView(out, v, cols);
  }
  // A change of the board as it stands in `cols` columns: fn(layout, cols) → a new layout or null; → the layout of the
  // account with it, or null. In 16 columns it is the layout itself.
  function changeIn(l, cols, hide, fn) {
    const n = fn(viewOf(l, cols, hide), cols);
    return n ? adopt(l, n, cols, hide) : null;
  }

  // ── a layout read from the account ──
  // known — { id or kind: true | { min, why, icon, list } } — what may stand on this board, and how small.
  function knows(known, t) {
    if (!known || typeof known !== 'object') return false;
    return Object.prototype.hasOwnProperty.call(known, t.id) || (MANY_ID.test(t.id) && Object.prototype.hasOwnProperty.call(known, kindOf(t.id)));
  }
  // Every tile rebuilt of what it may keep — its place, its size (any by cells, not under its minimum), whom it was
  // pushed by (`home`), its chats or its ref — and the board through the one function.
  function valid(raw, known, hide) {
    const seen = new Set();
    const tiles = [];
    for (const t of Array.isArray(raw.tiles) ? raw.tiles : []) {
      if (!t || typeof t !== 'object' || tiles.length >= MAX_TILES) continue;
      const id = String(t.id || '');
      if (!id || seen.has(id)) continue;
      const n = { id, x: t.x, y: t.y, w: t.w, h: t.h };
      if (kindOf(id) === 'chat') {
        const chats = members(t.chats).slice(0, MAX_MEMBERS);
        if (!chats.length || tiles.filter(isChat).length >= MAX_CHAT_TILES) continue;
        n.chats = chats;
      } else if (MANY_ID.test(id)) {
        if (!knows(known, n)) continue;
        n.ref = cleanRef(t.ref);
      } else if (!knows(known, n)) continue;
      if (!n.chats && Array.isArray(t.path) && t.path.length) n.path = cleanPath(t.path);
      const split = cleanSplit(t.split);
      if (split) n.split = split;
      seen.add(id);
      // Its own width: a block wider than the 16 columns of the layout stands 16 here and keeps the rest in `wide`.
      const z = fitSize(known, id, Math.max(int(t.w, 1, MAX_COLS, 1), int(t.wide, 1, MAX_COLS, 1)), t.h, MAX_COLS);
      const r = clampRect({ x: t.x, y: t.y, w: z.w, h: z.h });
      Object.assign(n, r);
      if (z.w > r.w) n.wide = z.w;
      const home = homeOf(t.home);
      if (home) n.home = home;
      tiles.push(n);
    }
    return setViews(settle({ v: 2, cols: [], g: GRID, tiles }, {}, hide), raw.views, raw.viewed);
  }
  // A layout of the columns (28.11.2026): the default of its space, its chat blocks after it.
  function migrate(raw, def, known, hide) {
    let out = clone(def);
    for (const c of raw.cols) {
      for (const b of (c && Array.isArray(c.blocks) ? c.blocks : [])) {
        if (!b || !/^c[a-z0-9]{4,24}$/.test(String(b.id)) || !Array.isArray(b.chats)) continue;
        out = add(out, { id: String(b.id), x: 0, y: 0, w: CHAT_W, h: CHAT_H, chats: members(b.chats).slice(0, MAX_MEMBERS) }, null, null, hide) || out;
      }
    }
    return valid(out, known, hide);
  }
  // A layout of the grid before the designer's (v1.473–1.479, 29.11.2026: no mark `g`): it was laid out by the board
  // that pushed tiles down and under the screen. It is read as the default of its space with the tiles Gennady put on
  // it himself (chats, folders, pages: the kinds that stand many times) at the first free places; a space with no
  // default keeps its tiles where they stood. Nothing is written until the next change.
  function migrateGrid(raw, def, known, hide) {
    if (!def.tiles.length) return valid(raw, known, hide);
    let out = valid(def, known, hide);
    const have = new Set(ids(out));
    for (const t of raw.tiles) {
      const id = String((t && t.id) || '');
      if (!MANY_ID.test(id) || have.has(id) || Object.prototype.hasOwnProperty.call(known || {}, id)) continue;
      const one = valid({ tiles: [t] }, known).tiles[0];
      if (!one) continue;
      out = add(out, one, null, null, hide) || out;
      have.add(id);
    }
    return out;
  }
  // The layout of the free sizes (g: 4) and the designer's grid before them (g: 3, its seven sizes) are read as they
  // stand — every tile at its place and size, grown to its minimum — and laid through the one function.
  function normalize(raw, def, known, hide) {
    const d = def && Array.isArray(def.tiles) ? def : { v: 2, cols: [], tiles: [] };
    const k = Object.assign({}, known || {});
    for (const id of ids(d)) if (!MANY_ID.test(id)) k[id] = k[id] || true;
    if (!raw || typeof raw !== 'object') return valid(d, k, hide);
    if (Array.isArray(raw.tiles)) return raw.g === GRID || raw.g === 3 ? valid(raw, k, hide) : migrateGrid(raw, valid(d, k, hide), k, hide);
    if (Array.isArray(raw.cols)) return migrate(raw, valid(d, k, hide), k, hide);
    return valid(d, k, hide);
  }

  // ── The board on the screen ──────────────────────────────────────────────────────────────────────────────────────
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const MORE_D = 'M5 12h.01M12 12h.01M19 12h.01';
  function moreIcon() {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', MORE_D);
    s.appendChild(p);
    return s;
  }

  const AIM_HOLD = 1200;    // ms the hand rests over a chat tile, off its middle, before that tile steps aside: put, not joined
  const HOLD = 420;         // ms a row of a list is held before it comes out as a tile of its own
  const PULL_W = 4;         // a chat pulled out: a leaf 4×4 (the designer's; a chat is never under 4×3)
  const PULL_H = 4;
  // ── a press on a row ──
  // A row is the node the hand holds: drawn anew under the press, it is gone before the release (its press opened
  // nothing) and before the pull. So while a press lasts the rows of the list it stands in wait (putRows, held); the
  // rest of the board, the chats live in it and the other lists are drawn as ever. The end of the press — a release, a
  // cancel, Escape, the window left — or HOLD_ROWS ms, or the start of a carry, and the board is drawn again with what came.
  const HOLD_ROWS = 4000;
  let pressed = null;       // { el — the board pressed, node — the row, late — a drawing waits }
  const held = (node) => {
    if (!pressed || !node || !node.contains || !node.contains(pressed.node)) return false;
    pressed.late = true;
    return true;
  };
  // A node of a tile carried out onto its board by another's gesture → { cancel() }, or null (startDrag, from).
  function pullFrom(node, ev) {
    const b = node && node.closest ? node.closest('.lex-board') : null;
    return b && b.__boardPullFrom ? b.__boardPullFrom(node, ev) : null;
  }
  function putRows(box, nodes) {
    if (held(box)) return false;
    box.replaceChildren(...nodes);
    return true;
  }

  // What never starts a move of the tile under it: what is typed into, pressed, read and selected.
  const NO_DRAG = 'button, a, input, textarea, select, [contenteditable], [data-no-drag], .wc-thread, .wc-composer-wrap, .lex-board-grip, .lex-grid-more, .lex-board-tabs';
  // A row of a list: a press opens it; held 0.4 s it comes out (a row that can be pulled out) or moves the tile.
  // A tab of a merged chat tile is one too (the designer's: a click picks it, held and moved it moves the tile) — a small
  // merged tile has little else to take it by.
  const ROWISH = '.lex-section-list > *, [role="button"], .lex-tile-peek-msgs, .lex-board-tab';
  // The head of an open column of a unit (a leaf, the right level, a screen): held 420 ms and moved, what it shows comes
  // out as a tile of its own; moved at once — the tile moves, as by any head.
  const HPULL = '[data-board-hpull]';
  // A button that is the press of a row or a head that can be pulled (its name): held and moved it pulls, pressed — itself.
  const PULL_MAIN = '.lex-section-row-main, [data-board-main], .lex-board-who';

  function create(o) {
    const rowSel = o.rowSel || '[data-board-row]';
    const el = make('div', 'lex-board is-grid');
    const scroll = make('div', 'lex-board-scroll');
    const grid = make('div', 'lex-grid is-still-anim');
    scroll.appendChild(grid);
    el.appendChild(scroll);
    const slot = make('div', 'lex-grid-slot');
    slot.setAttribute('aria-hidden', 'true');
    let layout = { v: 2, cols: [], tiles: [] };
    let view = layout;        // the layout as the columns of this window show it (viewOf; in 16 — the layout itself)
    let shown = null;         // the view drawn while a gesture goes on (the others stepped aside), else null
    let busy = null;          // 'drag' | 'corner' | 'carry'
    let landing = null;       // the id of a tile just let go: the next paint puts it on its cells without the move
    let snap = false;         // a gesture just ended: the next paint puts every tile on its cells at once
    let wanted = false;
    let queued = null;
    let locked = false;       // the layout of the account not read yet: nothing can be moved (it would write the default)
    let focusId = null;
    let focusEl = null;
    let wraps = new Map();
    let m = metrics(1200);
    // The tiles this board does not draw (their owner gave no node: «News» with no news): they take no cells, and one
    // that comes back takes its own through the one function (planLayout). This board's only: a space of its own.
    const hidden = new Set();
    let laid = false;         // the layout drawn has been laid once through the one function
    // «N blocks below ↓» (the designer's): the tiles wholly under the view; a press scrolls to the first. Its owner draws
    // it in the thin bar of the window (wc-app.js paintThinBar, a common button): o.onBelow(n) when the number changes.
    let belowN = 0;
    let belowIds = [];

    // The width with the place of a classic scroll bar (lex-section.css keeps it, thin): the bar never takes a column.
    const widthNow = () => scroll.offsetWidth || el.clientWidth;
    function measure() {
      const w = widthNow();
      if (w > 0 && !busy) m = metrics(w);
      return m;
    }
    const px = (t) => ({ left: PAD + t.x * m.sx, top: PAD + t.y * m.sy, width: t.w * m.cw + (t.w - 1) * GAP, height: t.h * m.rh + (t.h - 1) * GAP });
    const dimsOf = (t) => { const p = px(t); return { w: t.w, h: t.h, key: `${t.w}x${t.h}`, wide: t.w >= 8, size: sizeOf(t.w, t.h), width: Math.round(p.width), height: Math.round(p.height), full: false, cols: m.cols }; };
    // A place on the board is a transform (the compositor moves it: no layout of the page per frame); the size is the
    // width and height, and they change only when the size of the tile does.
    function put(n, t, extra) {
      const p = px(t);
      n.style.transform = `translate3d(${p.left}px, ${p.top}px, 0)${extra || ''}`;
      const w = `${p.width}px`;
      const h = `${p.height}px`;
      if (n.style.width !== w) n.style.width = w;
      if (n.style.height !== h) n.style.height = h;
    }
    // Put without the animation (a tile that just came, a board drawn anew).
    function putNow(n, t) {
      n.style.transition = 'none';
      put(n, t);
      void n.offsetWidth;
      n.style.transition = '';
    }
    // What a paint could lose of a kept tile: the scroll of its lists and the focused field with its caret.
    function keepState() {
      // A scrolling node that knows its own place (__boardKeep → a function that puts it back: the thread of a chat keeps
      // its first message on the screen, or its end) is asked; the others keep their scrollTop.
      const scrolls = [...el.querySelectorAll('[data-board-scroll]')].map((n) => [n, n.scrollTop, typeof n.__boardKeep === 'function' ? n.__boardKeep() : null]);
      const f = document.activeElement;
      const field = f && el.contains(f) && f !== document.body ? f : null;
      let caret = null;
      try { if (field && typeof field.selectionStart === 'number') caret = [field.selectionStart, field.selectionEnd]; } catch (_) { caret = null; }
      return () => {
        // Only a node that really jumped (moved to another place, it starts at its top): a scroll going on is never touched.
        for (const [n, top, keep] of scrolls) {
          if (!n.isConnected || Math.abs(n.scrollTop - top) <= 1) continue;
          if (keep) keep(); else n.scrollTop = top;
        }
        if (field && field.isConnected && document.activeElement !== field) {
          try { field.focus({ preventScroll: true }); if (caret) field.setSelectionRange(caret[0], caret[1]); } catch (_) { /* gone */ }
        }
      };
    }
    function chrome(wrap, t, dims) {
      // A tile lit (lightUp) stays lit when the board is drawn again meanwhile.
      wrap.className = wrap.classList.contains('is-found') ? 'lex-board-block is-found' : 'lex-board-block';
      wrap.dataset.id = t.id;
      wrap.dataset.size = dims.size;
      wrap.dataset.cells = dims.key;
      if (isChat(t)) wrap.dataset.chat = '1'; else delete wrap.dataset.chat;
      if (!wrap.querySelector(':scope > .lex-board-grip')) {
        const grip = make('span', 'lex-board-grip');
        grip.setAttribute('aria-hidden', 'true');
        grip.title = 'Drag to resize';
        wrap.appendChild(grip);
      }
      if (o.more && !wrap.querySelector(':scope > .lex-grid-more')) {
        const more = make('button', 'wc-icon-btn lex-grid-more');
        more.type = 'button';
        more.title = 'Tile options';
        more.setAttribute('aria-label', 'Tile options');
        more.setAttribute('aria-haspopup', 'menu');
        more.appendChild(moreIcon());
        more.addEventListener('click', (e) => { e.stopPropagation(); o.more(wrap.dataset.id, more); });
        wrap.appendChild(more);
      }
    }
    // The whole board: every tile asked for its node (the owner gives the same node when nothing of it changed — the
    // wrap then stays as it is), every tile to its place.
    function paint() {
      measure();
      const restore = keepState();
      const next = new Map();
      // Every tile asked first: what is drawn and what is not decides where the others stand.
      const nodes = [];
      const came = [];
      let turned = false;
      // Nothing to draw on the whole board any more (a list switched off): it goes back to its cells, asked as the others.
      const fullNode = focusId && focusEl && wraps.has(focusId) && !hidden.has(focusId) && find(layout, focusId) ? focusNode() : null;
      if (focusId && focusEl && !fullNode && !hidden.has(focusId) && wraps.has(focusId)) focusId = null;
      for (const t of (shown || viewOf(layout, m.cols, hidden)).tiles) {
        // The tile that stands on the whole board is drawn there (paintFocus), not in its cells too: one node, and it would
        // leave the place it stands in (and a press in it would be lost) at every drawing.
        if (fullNode && t.id === focusId) { nodes.push([t.id, null]); continue; }
        const node = o.render(t.id, dimsOf(t), t);
        if (!node) { if (!hidden.has(t.id)) { hidden.add(t.id); turned = true; } continue; }
        if (hidden.has(t.id)) { hidden.delete(t.id); came.push(t.id); turned = true; }
        nodes.push([t.id, node]);
      }
      for (const id of [...hidden]) if (!find(shown || layout, id)) hidden.delete(id);
      // A tile that came or went (and the first drawing): the board laid again through the one function — the one that
      // came takes its own cells, the others step aside and the board rises. Not written: the next change writes it.
      if (!shown && (turned || !laid)) {
        laid = true;
        let l = layout;
        for (const id of came) l = settle(l, { id }, hidden);
        layout = settle(l, {}, hidden);
      }
      // The window shows the layout in the columns it has; nothing of it is written (a window that only changes its size
      // never changes the layout).
      if (!shown) view = viewOf(layout, m.cols, hidden);
      const now = shown || view;
      let rows = 1;
      // A tile that comes onto the board (one beside a small list, a chat put by a press) stands on its cells at once, so
      // the tiles it takes the place of go at once too, not over 360 ms under it (the reviewer's frames of 30.11.2026:
      // a 4×4 beside News lay over its neighbour for 200 ms). A gesture moves them as before.
      const jump = !busy && nodes.some(([id]) => !wraps.has(id)) && wraps.size > 0;
      for (const [id, node] of nodes) {
        const t = find(now, id);
        if (!t) continue;
        rows = Math.max(rows, t.y + t.h);
        const dims = dimsOf(t);
        let wrap = wraps.get(t.id);
        const fresh = !wrap;
        if (!node) {
          // On the whole board now: its cells keep what they hold.
        } else if (wrap && wrap.firstChild === node) {
          for (const x of [...wrap.children]) if (x !== node && !x.classList.contains('lex-grid-more') && !x.classList.contains('lex-board-grip')) x.remove();
        } else if (wrap && held(wrap.firstChild)) {
          // The tile under a press is drawn anew once the press ends.
        } else {
          if (!wrap) wrap = make('div', 'lex-board-block');
          for (const x of [...wrap.children]) if (!x.classList.contains('lex-grid-more') && !x.classList.contains('lex-board-grip')) x.remove();
          wrap.insertBefore(node, wrap.firstChild);
        }
        chrome(wrap, t, dims);
        next.set(t.id, wrap);
        if (wrap.parentNode !== grid) grid.appendChild(wrap);
        if (drag && drag.on && drag.id === t.id) wrap.classList.add('is-dragging');
        else if (fresh || jump || snap || t.id === landing) putNow(wrap, t);
        else put(wrap, t);
      }
      for (const [id, w] of wraps) if (!next.has(id) && w.parentNode === grid) w.remove();
      wraps = next;
      landing = null;
      snap = false;
      grid.style.height = `${PAD * 2 + rows * m.sy - GAP}px`;
      paintFocus(fullNode);
      restore();
      recheck();
      liftSoon();
      tellBelow();
    }
    function tellBelow() {
      const now = shown || view;
      // A tile whose bottom goes past the visible edge counts, not only one wholly under it (the designer's updatePill:
      // News pulled to 8×4 pushed Chats and Agents half under the edge — and no pill said so, the live pass 29.11.2026).
      const bottom = scroll.scrollTop + scroll.clientHeight - GAP;
      const under = scroll.clientHeight > 0 ? now.tiles.filter((t) => { const p = px(t); return !hidden.has(t.id) && p.top + p.height > bottom + 2; }).sort(byPlace) : [];
      const n = under.length > 0 && !focusId ? under.length : 0;
      belowIds = n ? under.map((t) => t.id) : [];
      if (n === belowN) return;
      belowN = n;
      if (o.onBelow) o.onBelow(n);
    }
    function toBelow() {
      const ps = belowIds.map((id) => find(shown || view, id)).filter(Boolean).map(px);
      if (!ps.length) return false;
      // The first such tile stands wholly in the view; one taller than the view — its top at the top of the view. A tall
      // one whose top stands there already (a «Tall» in a low window) gives the turn to the next; the last — its bottom.
      const low = (p) => p.top + p.height + PAD - scroll.clientHeight;
      const to = ps.map((p) => (p.height + 2 * PAD > scroll.clientHeight ? p.top - PAD : low(p))).find((y) => y > scroll.scrollTop + 1) || low(ps[0]);
      try { scroll.scrollTo({ top: to, behavior: 'smooth' }); } catch (_) { scroll.scrollTop = to; }
      return true;
    }
    // A board drawn in a passing size (the window rebuilding around a chat that comes into a tile: 44 px less for one
    // moment) and back to its size within a frame — the observer sees no change, and every tile stayed a row shorter (the
    // live pass of 29.11.2026: «соседние плитки подпрыгивают и чуть сжимаются»). The next frame measures again.
    // A tile taller than the visible board (a 4×8 at 1000×650): scrolled past its top, its head and ⋯ come down with the
    // view, so «‹» and the tile's menu stay reachable (the tester's pass of 29.11.2026). Only the head moves, the tile stays.
    let lifting = 0;
    function lift() {
      lifting = 0;
      const top = scroll.scrollTop;
      const seen = scroll.clientHeight;
      for (const [id, w] of wraps) {
        const t = busy ? null : find(shown || view, id);
        let v = 0;
        if (t && w.parentNode === grid) {
          const p = px(t);
          if (p.height > seen && top > p.top) v = Math.round(Math.min(top - p.top, Math.max(0, p.height - 120)));
        }
        const was = w.__lift || 0;
        if (v === was) continue;
        w.__lift = v;
        w.classList.toggle('is-lifted', v > 0);
        if (v > 0) w.style.setProperty('--lex-lift', `${v}px`); else w.style.removeProperty('--lex-lift');
      }
    }
    function liftSoon() {
      if (lifting || !global.requestAnimationFrame) return;
      lifting = global.requestAnimationFrame(lift);
    }
    scroll.addEventListener('scroll', () => { liftSoon(); tellBelow(); }, { passive: true });
    let checking = 0;
    function recheck() {
      if (checking || !global.requestAnimationFrame) return;
      checking = global.requestAnimationFrame(() => {
        checking = 0;
        const w = widthNow();
        if (!(w > 0) || metrics(w).cols === m.cols) return;
        if (busy) { wanted = true; return; }
        grid.classList.add('is-still-anim');
        paint();
        global.requestAnimationFrame(() => grid.classList.remove('is-still-anim'));
      });
    }
    // A step of a gesture: the tiles only move to their places — nothing is drawn anew.
    function arrange() {
      const now = shown || view;
      let rows = 1;
      for (const t of now.tiles) {
        rows = Math.max(rows, t.y + t.h);
        const wrap = wraps.get(t.id);
        if (!wrap) continue;
        if (drag && drag.on && drag.id === t.id) continue;
        if (corner && corner.id === t.id) continue;
        put(wrap, t);
      }
      grid.style.height = `${PAD * 2 + rows * m.sy - GAP}px`;
      tellBelow();
    }
    function focusNode() {
      const height = Math.max(200, el.clientHeight - 2 * GAP);
      const width = el.clientWidth - 2 * GAP;
      return o.render(focusId, { w: m.cols, h: ROWS, key: 'full', wide: true, size: 'L', width, height, full: true, cols: m.cols }, find(layout, focusId));
    }
    // given — its node when the drawing of the board asked for it already.
    function paintFocus(given) {
      el.classList.toggle('has-focus', !!focusId);
      if (!focusId) { if (focusEl) { focusEl.remove(); focusEl = null; } tellBelow(); return; }
      const t = find(layout, focusId);
      if (!t) { focusId = null; paintFocus(); return; }
      const node = given || focusNode();
      if (!node) { focusId = null; paintFocus(); return; }
      // A row under a press stays where it is: the tile is drawn anew once the press ends (held).
      if (focusEl && focusEl.firstChild && focusEl.firstChild.dataset.id === focusId && held(focusEl.firstChild)) { tellBelow(); return; }
      // The same node, standing there already: nothing to move.
      if (focusEl && focusEl.firstChild && focusEl.firstChild.dataset.id === focusId && focusEl.firstChild.firstChild === node) { tellBelow(); return; }
      if (!focusEl) focusEl = make('div', 'lex-board-focus');
      const wrap = make('div', 'lex-board-block is-full');
      wrap.dataset.id = focusId;
      wrap.dataset.size = 'L';
      wrap.dataset.cells = 'full';
      wrap.appendChild(node);
      focusEl.replaceChildren(wrap);
      if (!focusEl.parentNode) el.appendChild(focusEl);
      tellBelow();
    }
    // still — the tiles stand where they are drawn, no animation (a board just put on the screen: measured only now).
    function refresh(still) {
      if (busy) { wanted = true; return; }
      if (still) grid.classList.add('is-still-anim');
      paint();
      if (still) {
        const raf = global.requestAnimationFrame || ((f) => setTimeout(f, 16));
        raf(() => raf(() => grid.classList.remove('is-still-anim')));
      }
    }
    // The first drawing of a layout (a board shown, a space switched to): the tiles stand at once, no animation.
    function setLayout(l, still) {
      if (busy) { queued = clone(l); return; }
      layout = clone(l);
      laid = false;
      if (still || !wraps.size) grid.classList.add('is-still-anim');
      paint();
      if (grid.classList.contains('is-still-anim')) {
        const raf = global.requestAnimationFrame || ((f) => setTimeout(f, 16));
        raf(() => raf(() => grid.classList.remove('is-still-anim')));
      }
    }
    // The end of a gesture: the board changes once, here — if the check holds (no overlap, the tiles counted, inside the
    // columns, none can rise); else nothing is written and the board stands as it stood before the gesture.
    // pull — what was pulled out (its `from`: the unit it left goes to the level above in the same change, one step of undo).
    // next — in the columns of this window; what it does is taken into the layout of 16 by its rules (adopt).
    function done(next, label, delta, pull) {
      busy = null;
      // The tiles that stepped aside for the hand go to their cells at once, as the tile let go does — a cancel (Escape)
      // or a drop that changes nothing sent them back over 360 ms through each other (the reviewer's frames of
      // 30.11.2026: Messengers lay over Your move and Docs for 21 frames after Escape).
      if (shown) snap = true;
      shown = null;
      let changed = !!next && !same(next, view);
      let base = null;
      if (changed) {
        base = adopt(layout, next, m.cols, hidden);
        const why = check(view, next, { delta, hide: hidden, cols: m.cols }) || (base ? check(layout, base, { delta, hide: hidden }) : 'no room');
        if (why) { console.warn(`[board] ${label || 'change'} not made: ${why}`); changed = false; }
      }
      if (changed) layout = base;
      else if (queued) { layout = queued; laid = false; }
      queued = null;
      wanted = false;
      paint();
      if (changed && o.onChange) o.onChange(clone(layout), label, delta, pull || null);
      return changed;
    }
    // The board follows its size: the cells follow the window (the tiles drawn for the new size, no animation).
    if (typeof global.ResizeObserver === 'function') {
      let was = '';
      let raf = 0;
      new global.ResizeObserver(() => {
        const k = `${scroll.clientWidth}x${scroll.clientHeight}`;
        if (k === was || !scroll.clientWidth) return;
        const first = !was;
        was = k;
        if (raf) return;
        const go = () => { raf = 0; if (busy) { wanted = true; return; } grid.classList.add('is-still-anim'); paint(); global.requestAnimationFrame(() => grid.classList.remove('is-still-anim')); };
        // The first size seen: a board drawn before it stood on the screen (the cells of 1200×760) is drawn again at once.
        if (first) { const before = m; measure(); if (before.cols === m.cols) { tellBelow(); return; } go(); return; }
        raf = global.requestAnimationFrame ? global.requestAnimationFrame(go) : (go(), 0);
      }).observe(scroll);
    }

    // ── the cell under the pointer ──
    function cellAt(clientX, clientY, w, h, ox, oy) {
      const r = grid.getBoundingClientRect();
      const x = Math.round((clientX - ox - r.left - PAD) / m.sx);
      const y = Math.round((clientY - oy - r.top - PAD) / m.sy);
      return { x: Math.max(0, Math.min(m.cols - w, x)), y: Math.max(0, Math.min(MAX_Y, y)) };
    }
    function showSlot(t) {
      const fresh = slot.parentNode !== grid;
      if (fresh) { grid.insertBefore(slot, grid.firstChild); putNow(slot, t); } else put(slot, t);
    }
    function clearMarks() {
      if (o.outside && o.outside.clear) o.outside.clear();
      grid.querySelectorAll('.lex-board-block.is-merge, .lex-board-block.is-drop').forEach((b) => b.classList.remove('is-merge', 'is-drop'));
    }
    function autoscroll(y) {
      const r = scroll.getBoundingClientRect();
      if (y < r.top + 30) scroll.scrollTop -= 14;
      else if (y > r.bottom - 40) scroll.scrollTop += 14;
    }
    // One gesture of the board (a move, the corner, a carry) from its press to its end (the live pass of 29.11.2026: the
    // whole page went blue and a tile hung in mid-move). While it lasts no text is selected anywhere on the page; the
    // pointer is captured once the gesture is on; and it always ends. A release, and a move with no button down (the
    // release came outside the window, unseen), call `end(event)`: the tile is put down. A cancel of the pointer, a lost
    // capture, Escape, the window losing focus or going hidden call `end(null)`: nothing changes, the board stands as it
    // stood (the model is never touched during a gesture). While it lasts (html.lex-board-gesture) the live chats of the
    // tiles stay live and only take no pointer (wc-board-live.js): nothing is put in their place. → { capture(node), stop() }; stop() is safe more than once.
    function gesture(e, end) {
      const root = document.documentElement;
      const pid = e.pointerId;
      let held = null;
      let over = false;
      const clearSel = () => { try { const s = global.getSelection && global.getSelection(); if (s && s.rangeCount) s.removeAllRanges(); } catch (_) { /* none */ } };
      const noSel = (ev) => ev.preventDefault();
      const quit = () => { if (!over) end(null); };
      const hidden = () => { if (document.hidden) quit(); };
      // The window left (another app, another window) ends the gesture. A frame of this page taking the focus does not:
      // a chat pulled out stands 4×4, its live frame comes up under the hand and its field takes the focus (the run of
      // 29.11.2026: every pull out of a list ended 150 ms after it began) — the board takes it back and the hand goes on.
      const blurred = () => {
        let mine = false;
        try { mine = document.hasFocus() && !!document.activeElement && document.activeElement.tagName === 'IFRAME'; } catch (_) { mine = false; }
        if (!mine) { quit(); return; }
        try { el.focus({ preventScroll: true }); } catch (_) { /* not focusable */ }
      };
      const unseen = (ev) => { if (!over && ev.pointerId === pid && ev.buttons === 0) end(ev); };
      const esc = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); quit(); } };
      root.classList.add('lex-board-gesture');
      // The keys go to the board for the gesture: Escape must reach it even when the keyboard was in the window of a chat
      // on the board (a frame of its own swallows it). The board keeps the focus after: ⌘Z then undoes on the board.
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      try { el.focus({ preventScroll: true }); } catch (_) { /* not focusable */ }
      clearSel();
      document.addEventListener('selectstart', noSel, true);
      // The browser's own drag of a text or an element would swallow the release (WebKit): the gesture owns the pointer.
      document.addEventListener('dragstart', noSel, true);
      document.addEventListener('keydown', esc, true);
      global.addEventListener('blur', blurred);
      document.addEventListener('visibilitychange', hidden);
      global.addEventListener('pointermove', unseen, true);
      return {
        capture(node) {
          if (over || !node || held) return;
          try { node.setPointerCapture(pid); held = node; node.addEventListener('lostpointercapture', quit); } catch (_) { /* a pointer already up */ }
        },
        stop() {
          if (over) return;
          over = true;
          root.classList.remove('lex-board-gesture');
          document.removeEventListener('selectstart', noSel, true);
          document.removeEventListener('dragstart', noSel, true);
          document.removeEventListener('keydown', esc, true);
          global.removeEventListener('blur', blurred);
          document.removeEventListener('visibilitychange', hidden);
          global.removeEventListener('pointermove', unseen, true);
          // The capture is not released here: the browser lets it go itself when the button comes up. Released while the
          // button is still down (a gesture cancelled by Escape), WebKit sends the next click to the grip, not to what is
          // pressed (the stand 29.11.2026: ⋯ after Escape opened nothing).
          if (held) held.removeEventListener('lostpointercapture', quit);
          clearSel();
        },
      };
    }
    function swallowClick() {
      const eat = (ev) => { ev.preventDefault(); ev.stopPropagation(); off(); };
      const off = () => { global.removeEventListener('click', eat, true); global.removeEventListener('pointerdown', off, true); };
      global.addEventListener('click', eat, true);
      global.addEventListener('pointerdown', off, true);
      setTimeout(off, 400);
    }

    // ── move a tile (anywhere on it but what is pressed or typed into), or pull a row of a list out ──
    let drag = null;
    let frame = 0;
    function follow() {
      frame = 0;
      if (!drag || !drag.on) return;
      const g = grid.getBoundingClientRect();
      const n = wraps.get(drag.id);
      if (!n) return;
      n.style.transform = `translate3d(${drag.cx - drag.ox - g.left}px, ${drag.cy - drag.oy - g.top}px, 0) scale(1.035)`;
    }
    // The tile under the point as it stood when the hand went down (not where the plan moved it): a target never runs away
    // from the hand (the open fault of 29.11.2026: a chat tile stepped aside before the hand reached its middle, and two
    // chats never merged at a human pace). → { t, rx, ry } — the point inside it, 0…1 — or null.
    function baseAt(x, y) {
      const g = grid.getBoundingClientRect();
      const X = x - g.left;
      const Y = y - g.top;
      for (const t of drag.base.tiles) {
        if (t.id === drag.id || hidden.has(t.id)) continue;
        const p = px(t);
        if (X >= p.left && X < p.left + p.width && Y >= p.top && Y < p.top + p.height) return { t, rx: (X - p.left) / p.width, ry: (Y - p.top) / p.height };
      }
      return null;
    }
    // A chat (the tile carried, or a row pulled out) can join that tile.
    function canMerge(target) {
      if (!target || !isChat(target) || target.id === drag.from) return false;
      if (drag.kind === 'row') return !!drag.ref && !!mergeRef(view, drag.ref, target.id);
      const a = find(view, drag.id);
      if (!a || !isChat(a)) return false;
      const n = members(target.chats.concat(a.chats)).length;
      return n <= MAX_MEMBERS && n > target.chats.length;
    }
    // The chat carried: a row or a head pulled out, or a chat tile of one chat moved.
    function carriedChat() {
      if (drag.kind === 'row') return drag.ref || null;
      const a = find(view, drag.id);
      return a && isChat(a) && a.chats.length === 1 ? a.chats[0] : null;
    }
    // A unit that holds the chat carried (o.dockable — its own lists say so): let go over its middle, the chat opens there
    // and the tile carried goes. Not the unit it was pulled from: a row let go over its own list comes out as anywhere else,
    // and the thing of a head stands open there already.
    function canDock(target) {
      if (!target || isChat(target) || !o.dockable) return false;
      if (target.id === drag.from) return false;
      const ref = carriedChat();
      if (!ref) return false;
      try { return !!o.dockable(target.id, ref); } catch (_) { return false; }
    }
    // A list of levels (its `list`) or of rows (its `rows`: Your move) — a list carried over it lands nowhere.
    const isListTile = (t) => {
      if (!t || isChat(t)) return false;
      const k = o.known && typeof o.known === 'object' ? (Object.prototype.hasOwnProperty.call(o.known, t.id) ? o.known[t.id] : o.known[kindOf(t.id)]) : null;
      return !!(k && (k.list || k.rows));
    };
    // Where the tile would land: on another space in the rail, into a chat tile (merge), or at a cell — planned anew from
    // the layout at the start of the gesture on every cell the hand comes to.
    // A chat tile the carried chat can join never runs from the hand (Gennady 29.11.2026, the reviewer's frames: the target
    // went 4→11→10→9 while a slow hand paused on its way, and over its edge). It steps aside only when the tile is plainly
    // put in its place, not joined: the hand has rested AIM_HOLD ms (a deliberate hold, longer than any pause on the way)
    // over that tile, off its middle. Over its middle — a merge. Anywhere else,
    // while the plan would push it, the board stays as it was, and a release there changes nothing.
    function restLater() {
      clearTimeout(drag.hold);
      drag.hold = setTimeout(() => { if (drag) { drag.hold = 0; if (drag.on) aim(drag.cx, drag.cy); } }, AIM_HOLD + 10);
    }
    function aim(x, y) {
      clearMarks();
      // What lies under the hand, past the carried tile itself: the board, or something outside it (the rail).
      const me0 = drag.id ? wraps.get(drag.id) : null;
      const all = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [document.elementFromPoint(x, y)];
      const t = all.find((n) => n && !(me0 && me0.contains(n))) || null;
      // The left edge of the window asks the rail too (it slides out there; the press of a gesture keeps the mouse's own
      // moves from the page, so only the gesture can tell it).
      if (!t || !scroll.contains(t) || (o.outside && x <= 4)) {
        const key = o.outside ? o.outside.over(x, y, t, drag.kind) : null;
        drag.drop = key ? { kind: 'out', key } : drag.cell;
        return;
      }
      const now = Date.now();
      // The hand is still when it has not gone 4 px from where it last stopped.
      if (!drag.still || Math.abs(x - drag.still.x) > 4 || Math.abs(y - drag.still.y) > 4) { drag.still = { x, y, at: now }; restLater(); }
      const rested = now - drag.still.at >= AIM_HOLD;
      const over = baseAt(x, y);
      const me = find(drag.base, drag.id);
      const c = cellAt(x, y, me.w, me.h, drag.ox, drag.oy);
      const key = `${c.x},${c.y}`;
      const plan = () => {
        if (drag.cellKey !== key) {
          drag.cellKey = key;
          drag.cell = { kind: 'cell', layout: settle(drag.base, { id: drag.id, rect: { x: c.x, y: c.y, w: me.w, h: me.h } }, hidden, m.cols) };
        }
        return drag.cell;
      };
      const stay = () => {
        if (shown !== drag.base) { shown = drag.base; showSlot(find(drag.base, drag.id)); arrange(); }
        drag.last = null;
        drag.drop = { kind: 'cell', layout: drag.base };
      };
      const joinable = over && canMerge(over.t);
      const mid = !!over && over.rx > 0.25 && over.rx < 0.75 && over.ry > 0.3 && over.ry < 0.8;
      const chat = carriedChat();
      const what = drag.pull || (chat ? { ref: chat } : {});
      const into = over ? landingOf(what, { merge: joinable, dock: mid && !joinable && canDock(over.t), list: isListTile(over.t), row: drag.kind === 'row' }, mid) : 'cell';
      if (into === 'merge' || into === 'dock') {
        stay();
        const w = wraps.get(over.t.id);
        if (w) w.classList.add('is-merge');
        drag.drop = { kind: into, target: over.t.id };
        return;
      }
      // A list over a list: no place to land — no frame, the board as it stood; let go here, nothing changes.
      if (into === 'none') {
        if (shown !== drag.base) { shown = drag.base; arrange(); }
        slot.remove();
        drag.last = null;
        drag.drop = { kind: 'none' };
        return;
      }
      plan();
      const pushes = drag.cell.layout.tiles.some((q) => {
        if (q.id === drag.id || hidden.has(q.id)) return false;
        const b = find(drag.base, q.id);
        return b && (b.x !== q.x || b.y !== q.y) && canMerge(b);
      });
      if (pushes && !(joinable && rested)) { stay(); return; }
      drag.drop = drag.cell;
      if (drag.last === key) return;
      drag.last = key;
      shown = drag.cell.layout;
      showSlot(find(shown, drag.id));
      arrange();
    }
    function beginDrag() {
      freeRows(true);
      drag.on = true;
      clearTimeout(drag.timer);
      busy = 'drag';
      const n = wraps.get(drag.id);
      if (n) n.classList.add('is-dragging');
      el.classList.add('is-dragging');
      try { const s = global.getSelection && global.getSelection(); if (s) s.removeAllRanges(); } catch (_) { /* none */ }
      if (drag.g) drag.g.capture(el);
      showSlot(find(drag.base, drag.id));
      follow();
    }
    // A row held: it becomes a chat tile of its own (4×4) under the pointer, and the others step aside.
    // The thing pulled stands on the board already (its own tile): no second tile of it — that tile is shown and lit.
    function showTile(id) {
      const w = wraps.get(id);
      const t = find(shown || view, id);
      if (!w || !t) return false;
      const p = px(t);
      const top = scroll.scrollTop;
      if (!(p.top >= top && p.top + p.height <= top + scroll.clientHeight)) {
        // At once, not smoothly: the live chats of the tiles follow the board by the page's own scroll events, and a smooth
        // scroll (WebKit scrolls it off the page's thread) left a chat over two tiles for 9 frames (the reviewer's 30.11.2026).
        scroll.scrollTop = Math.max(0, p.top - PAD);
      }
      return true;
    }
    function lightUp(id) {
      const w = wraps.get(id);
      if (!w) return;
      w.classList.remove('is-found');
      void w.offsetWidth;   // the light starts again on a second pull of the same chat
      w.classList.add('is-found');
      w.addEventListener('animationend', () => w.classList.remove('is-found'), { once: true });
      showTile(id);
    }
    // What a row or a head carries (its `__boardPull`, or a function giving it; a row of a chat — its `__boardRef`).
    function specOf(n) {
      if (!n) return null;
      let p = n.__boardPull;
      if (typeof p === 'function') { try { p = p(); } catch (_) { p = null; } }
      if (p && typeof p === 'object') return p;
      return n.__boardRef ? { ref: n.__boardRef } : null;
    }
    function pullOut(spec) {
      // A chat of a tab leaves its tile in the same change.
      const rest = leaving(view, spec);
      const there = standingOf(rest, spec);
      if (there) { drag = null; lightUp(there.id); return; }
      const block = pullBlock(spec);
      if (!block || layout.tiles.length >= MAX_TILES) { drag = null; return; }
      // It comes out on the free cells nearest to the hand (beside the list), never on top of the list: a tile set over
      // it would push the list and its neighbours across the board (the live pass of 29.11.2026).
      const c = cellAt(drag.cx, drag.cy, block.w, block.h, 0, 0);
      const w = Math.min(block.w, m.cols);
      const free = freeNear(rest, w, block.h, { x: Math.max(0, c.x - 1), y: Math.max(0, c.y - 1) }, hidden, m.cols);
      const base = add(rest, block, free.x, free.y, hidden, m.cols);
      if (!base) { drag = null; return; }
      drag.from = drag.id;
      drag.kind = 'row';
      drag.pull = spec;
      drag.ref = block.chats ? block.chats[0] : null;
      drag.id = block.id;
      drag.base = base;
      drag.cell = { kind: 'cell', layout: base };
      shown = base;
      busy = 'drag';
      // The owner hears of it before the tile is drawn: a chat pulled out loads at once (its slot, L.show { now }).
      if (o.pulled) { try { o.pulled(block.id, true, spec); } catch (_) { /* the owner's */ } }
      paint();   // the one new tile is drawn; the others are the owner's same nodes
      drag.ox = (block.w * m.cw + (block.w - 1) * GAP) / 2;
      // A tall list is held by its head, a leaf by its middle.
      const hh = (block.h * m.rh + (block.h - 1) * GAP) / 2;
      drag.oy = block.h > PULL_H ? Math.min(hh, 40) : hh;
      beginDrag();
    }
    // from — the node pulled, when the press was another's (pullFrom): armed at once. → { move(ev), cancel() }, or null.
    function startDrag(e, wrap, from) {
      const t = find(view, wrap.dataset.id);
      if (!t) return null;
      e.preventDefault();   // no text selection starts from the press
      const r = wrap.getBoundingClientRect();
      const target = from || e.target;
      const row = target.closest(ROWISH + ', ' + rowSel);
      const pull = target.closest(rowSel);
      // The head of an open column (a leaf, the right level, a screen): its thing comes out by a hold and a move.
      const head = !pull ? target.closest(HPULL) : null;
      const src = pull || (head && wrap.contains(head) ? head : null);
      // What it carries is known from the press: the row may be drawn anew before the hand moves.
      const carried = src ? specOf(src) : null;
      // The name of a head held: as a row (moved at once — nothing, it is a button; held — the pull).
      const onName = !!(head && target.closest('.lex-board-who, [data-board-main]'));
      drag = {
        kind: 'block', id: t.id, ref: null, pull: null, sx: e.clientX, sy: e.clientY, cx: e.clientX, cy: e.clientY,
        ox: e.clientX - r.left, oy: e.clientY - r.top, on: false, onRow: !!row || onName, touch: e.pointerType === 'touch', base: clone(view),
        cell: null, drop: null, last: null, hold: 0, timer: 0, still: null,
      };
      drag.cell = { kind: 'cell', layout: drag.base };
      const g = gesture(e, (ev) => upFn(ev));
      drag.g = g;
      // A row held HOLD ms is only armed: it comes out (or moves its tile) on the first move past SLOP after that. Let go
      // without a move — a click, however long the press: it opens the chat (Gennady 29.11.2026, a slow click pulled a
      // chat out of Messengers). A head the same, but moved at once it moves its tile as before.
      // A tab that is a list of its own (the tabs of «Messengers», `data-board-pull-now`) comes out at once with the first
      // move, as a tab is torn off a browser's row (Gennady 30.11.2026: «нажал, вытащил»); a finger first holds it, so a
      // swipe still scrolls the row.
      if (src && (from || (!drag.touch && src.dataset && src.dataset.boardPullNow))) drag.armed = true;
      if (row || src) {
        drag.timer = setTimeout(() => {
          if (!drag || drag.on) return;
          drag.armed = true;
          // What is not known yet may be asked for now (a source's own __boardArm): it comes out with the first move after it.
          if (src && typeof src.__boardArm === 'function') { try { src.__boardArm(); } catch (_) { /* its own */ } }
        }, HOLD);
      }
      const moveFn = (ev) => {
        if (!drag) return;
        drag.cx = ev.clientX;
        drag.cy = ev.clientY;
        if (!drag.on) {
          if (Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) <= SLOP) return;
          // A row moved before it was held: the tile moves, as by its head (the designer's rule: «at once a move — move the
          // tile»); the wheel and the trackpad scroll the list as before. A finger scrolls it (touch: no move of the tile).
          if (drag.onRow && !drag.armed) {
            clearTimeout(drag.timer);
            if (drag.touch) { off(); g.stop(); drag = null; return; }
          }
          const spec = drag.armed && src ? (grid.contains(src) ? specOf(src) : carried) : null;
          if (spec && spec.wait) return;
          if (spec && pullBlock(spec)) {
            pullOut(spec);
            if (!drag || !drag.on) { off(); g.stop(); drag = null; return; }
          } else beginDrag();
        }
        if (!frame) frame = (global.requestAnimationFrame || ((f) => setTimeout(f, 16)))(follow);
        autoscroll(ev.clientY);
        aim(ev.clientX, ev.clientY);
      };
      const off = () => {
        global.removeEventListener('pointermove', moveFn);
        global.removeEventListener('pointerup', upFn);
        global.removeEventListener('pointercancel', upFn);
      };
      const upFn = (ev) => {
        off();
        g.stop();
        const d = drag;
        if (!d || d.g !== g) return;
        clearTimeout(d.timer);
        clearTimeout(d.hold);
        if (!d.on) { drag = null; return; }
        clearMarks();
        slot.remove();
        el.classList.remove('is-dragging');
        const n = wraps.get(d.id);
        if (n) n.classList.remove('is-dragging');
        // Let go: the tile lands on its cells at once — a flight from the hand to them would cross the tiles that made
        // room (the reviewer's frames of 30.11.2026: a pulled chat lay over Messengers for 5 frames after the release).
        landing = d.id;
        swallowClick();
        drag = null;
        // The tile of a thing pulled out that did not land as itself (cancelled, merged, docked, carried away): the owner
        // lets its live chat go.
        const gone = () => { if (d.kind === 'row' && o.pulled) { try { o.pulled(d.id, false, d.pull); } catch (_) { /* the owner's */ } } };
        // A cancel (the pointer cancelled, the capture lost, Escape, the window left): nothing changes.
        if (!ev || ev.type === 'pointercancel') { done(null, ''); gone(); return; }
        const drop = d.drop || d.cell;
        const spec = { kind: d.kind, id: d.kind === 'row' ? null : d.id, block: d.kind === 'row' ? find(d.base, d.id) : null, ref: d.ref, pull: d.pull || null };
        // Let go beyond the edge of the window: the block in a window of its own (the Mac app), the board as it was.
        const beyond = !!ev && ev.type === 'pointerup' && (ev.clientX < 0 || ev.clientY < 0
          || ev.clientX > (global.innerWidth || 0) || ev.clientY > (global.innerHeight || 0));
        if (beyond && o.window && o.window(spec, { x: ev.screenX, y: ev.screenY })) { done(null, ''); gone(); return; }
        // Dropped on another space: the owner carries it there; this board changes through its store.
        if (drop && drop.kind === 'out' && o.outside) {
          done(null, '');
          gone();
          o.outside.drop(spec, drop.key);
          return;
        }
        // A list over a list: nothing.
        if (drop && drop.kind === 'none') { done(null, ''); gone(); return; }
        // A chat over a unit that holds it: it opens there (its path), the tile carried goes (the owner's one change).
        if (drop && drop.kind === 'dock') {
          done(null, '');
          gone();
          if (o.dock) o.dock(drop.target, spec);
          return;
        }
        let next = null;
        let label = d.kind === 'row' ? (d.ref ? 'Pulled a chat out' : 'Pulled a block out') : 'Moved a block';
        let delta = d.kind === 'row' ? 1 : 0;
        if (drop && drop.kind === 'merge') {
          next = d.kind === 'row' ? mergeRef(leaving(view, d.pull), d.ref, drop.target) : merge(view, d.id, drop.target, hidden, m.cols);
          label = 'Merged chats';
          delta = d.kind === 'row' ? 0 : -1;
        } else if (drop && drop.kind === 'cell') next = drop.layout;
        const landed = done(next, label, delta, d.pull);
        if (!landed || !drop || drop.kind !== 'cell') gone();
      };
      global.addEventListener('pointermove', moveFn);
      global.addEventListener('pointerup', upFn);
      global.addEventListener('pointercancel', upFn);
      return { move: moveFn, cancel: () => { if (drag && drag.g === g) upFn(null); } };
    }
    // A thing carried to the board by a gesture of another (a tab out of its row, webchat/wc-tab-row.js): it comes out now,
    // under the hand, and goes on as any pull. → { cancel() }, or null — the board takes none now.
    el.__boardPullFrom = (node, ev) => {
      const wrap = node.closest('.lex-board-block');
      if (busy || focusId || locked || !wrap || !grid.contains(wrap)) return null;
      const c = startDrag(ev, wrap, node);
      if (!c) return null;
      // The hand has gone far enough already.
      if (drag) drag.sx -= 4 * SLOP;
      c.move(ev);
      return { cancel: c.cancel };
    };
    // «Open as a block» (no mouse): the menu of a row, the head of a column — the thing as a tile of its own beside its
    // tile (o.place), or the tile it stands in lit. → [] when that node carries nothing.
    function pullItems(n) {
      const src = n && n.closest ? n.closest(`${rowSel}, ${HPULL}`) : null;
      const wrap = src && src.closest('.lex-board-block');
      if (!src || !wrap || !(grid.contains(wrap) || (focusEl && focusEl.contains(wrap))) || !o.place) return [];
      const spec = specOf(src);
      if (!spec || (!spec.wait && !pullBlock(spec))) return [];
      const from = wrap.dataset.id;
      const run = () => {
        // From a tile on the whole board: the board again, the thing beside that tile.
        unfocus();
        if (!spec.wait) { o.place(spec, from); return; }
        Promise.resolve(typeof src.__boardArm === 'function' ? src.__boardArm() : null).then(() => {
          const s = specOf(src);
          if (s && !s.wait && pullBlock(s)) o.place(s, from);
        }).catch(() => {});
      };
      return [{ label: 'Open as a block', icon: 'open', run, onSelect: run }];
    }
    // A right click or the key of the menu on a row or a head that has no menu of its own: «Open as a block».
    el.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented || busy || !o.pullMenu) return;
      const items = pullItems(e.target);
      if (!items.length) return;
      e.preventDefault();
      o.pullMenu({ x: e.clientX, y: e.clientY }, items, e.target);
    });
    el.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || busy || !o.pullMenu || !(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;
      const items = pullItems(e.target);
      if (!items.length) return;
      e.preventDefault();
      const r = e.target.getBoundingClientRect();
      o.pullMenu({ x: r.left + 16, y: r.bottom - 6 }, items, e.target);
    });

    // ── the corner: any size by cells (Gennady 29.11.2026), the usual ones stick; the others make room as the hand goes ──
    // The tile follows the hand; on every new size the plan is made anew from the layout at the start of the gesture and
    // shown (the others pushed right, then down; those it pushed before come back), its content drawn for that size. The
    // pill by the corner says the size and the levels a list shows there («10 × 6 · 2 levels»), yellow on a usual size; at
    // the smallest the tile may be it stops and says why. The board changes once, on release.
    let corner = null;
    function startCorner(e, wrap) {
      e.preventDefault();
      const id = wrap.dataset.id;
      const t0 = find(view, id);
      if (!t0) return;
      busy = 'corner';
      let g = null;
      const p0 = px(t0);
      const least = minOf(o.known, id);
      corner = { id, base: clone(view), sx: e.clientX, sy: e.clientY, w0: p0.width, h0: p0.height, w: t0.w, h: t0.h, next: null, raf: 0, cx: e.clientX, cy: e.clientY };
      el.classList.add('is-corner');
      wrap.classList.add('is-resizing');
      // The pill stands in the grid, by the corner of the tile: inside the tile its live chat would cover it.
      const label = make('span', 'lex-board-size');
      grid.appendChild(label);
      const labelAt = (t) => {
        const p = px(t);
        label.style.maxWidth = `${Math.max(0, p.width - 36)}px`;
        label.style.transform = `translate(${p.left + p.width - 26}px, ${p.top + p.height - 26}px) translate(-100%, -100%)`;
      };
      labelAt(t0);
      // The levels: as many columns as the tile draws at that size (o.levelsAt — the owner counts them as it draws them:
      // Messengers has three levels, a folder two), else as many as the width holds.
      const levelsAt = (w, h) => {
        const t = Object.assign({}, find(view, id) || t0, { w, h });
        let n = null;
        try { n = o.levelsAt ? o.levelsAt(id, dimsOf(t), t) : null; } catch (_) { n = null; }
        return Number.isFinite(n) && n > 0 ? n : levels(w * m.cw + (w - 1) * GAP);
      };
      const tell = (w, h, low) => {
        // At the smallest a list says its levels too, then why it stops («4 × 6 · 1 level · a list can’t be smaller»).
        const n = least.list ? levelsAt(w, h) : 0;
        const lv = n ? ` · ${n} level${n === 1 ? '' : 's'}` : '';
        label.textContent = `${sizeName(w, h, m.cols)}${lv}${low ? ` · ${least.why || 'it can’t be smaller'}` : ''}`;
        label.classList.toggle('is-stuck', !low && isUsual(w, h, m.cols));
        label.classList.toggle('is-least', !!low);
      };
      tell(t0.w, t0.h, false);
      showSlot(t0);
      // What the tile says at its new size, drawn while the hand goes (the same node — nothing to do).
      const redraw = (t) => {
        let node = null;
        try { node = o.render(id, dimsOf(t), t); } catch (_) { node = null; }
        if (!node || wrap.firstChild === node) return;
        for (const x of [...wrap.children]) if (!x.classList.contains('lex-grid-more') && !x.classList.contains('lex-board-grip')) x.remove();
        wrap.insertBefore(node, wrap.firstChild);
        wrap.dataset.cells = `${t.w}x${t.h}`;
        wrap.dataset.size = sizeOf(t.w, t.h);
      };
      const step = () => {
        if (!corner) return;
        corner.raf = 0;
        const W = Math.max(m.cw, corner.w0 + (corner.cx - corner.sx));
        const H = Math.max(m.rh, corner.h0 + (corner.cy - corner.sy));
        // Under the hand only a thin outline (the slot); the tile itself stands on the cells of the plan, so it never lies
        // over its neighbours (Gennady: tiles never overlap; the reviewer's frames 29.11.2026).
        slot.style.transform = `translate3d(${p0.left}px, ${p0.top}px, 0)`;
        slot.style.width = `${W}px`;
        slot.style.height = `${H}px`;
        const s = stick((W + GAP) / m.sx, (H + GAP) / m.sy, m.sx, m.sy, m.cols);
        let w = s.w;
        let h = s.h;
        let low = false;
        // An icon stays an icon while the hand keeps it at one cell; else the tile never goes under its smallest.
        if (!(least.icon && w === 1 && h === 1)) {
          if (w < least.w) { w = least.w; low = true; }
          if (h < least.h) { h = least.h; low = true; }
        }
        // As wide as the board, no wider (Gennady 02.12.2026: «блок шириной во всю доску»): grown past its right edge, the
        // tile moves left as far as it must, so the hand can make it as wide as all the columns from any place.
        w = Math.min(w, m.cols);
        h = Math.min(h, MAX_H);
        const x = Math.max(0, Math.min(t0.x, m.cols - w));
        tell(w, h, low);
        if (w === corner.w && h === corner.h && corner.next) return;
        corner.w = w;
        corner.h = h;
        // A tile drawn narrower than it is (wider than the columns) keeps its own width until the hand changes it.
        const next = widen(settle(corner.base, { id, rect: { x, y: t0.y, w, h } }, hidden, m.cols), id, w === t0.w ? wideOf(t0) : w);
        corner.next = next;
        shown = next;
        put(wrap, find(next, id));
        labelAt(find(next, id));
        arrange();
        redraw(find(next, id));
      };
      const moveFn = (ev) => {
        if (!corner) return;
        corner.cx = ev.clientX;
        corner.cy = ev.clientY;
        if (!corner.raf) corner.raf = (global.requestAnimationFrame || ((f) => setTimeout(f, 16)))(step);
      };
      // ev — a release (seen, or a move with no button: unseen): the size is taken; null or a cancel — nothing changes.
      const upFn = (ev) => {
        global.removeEventListener('pointermove', moveFn);
        global.removeEventListener('pointerup', upFn);
        global.removeEventListener('pointercancel', upFn);
        if (g) g.stop();
        if (!corner) return;
        // The size is where the hand lets go, not where the last frame drew it. WebKit (the Mac app) holds frames back for
        // up to half a second after the first step of a gesture, the tile redrawn at its new size: a hand let go in that
        // time took the size of that one frame (the stand 03.12.2026: carried to 25 columns, put down at 12).
        const take = !!ev && ev.type !== 'pointercancel';
        if (take && Number.isFinite(ev.clientX) && (ev.clientX !== corner.cx || ev.clientY !== corner.cy)) {
          corner.cx = ev.clientX;
          corner.cy = ev.clientY;
          if (!corner.raf) corner.raf = -1;
        }
        if (corner.raf && corner.raf !== -1 && global.cancelAnimationFrame) global.cancelAnimationFrame(corner.raf);
        if (take && corner.raf) step();
        el.classList.remove('is-corner');
        wrap.classList.remove('is-resizing');
        label.remove();
        slot.remove();
        swallowClick();
        const c = corner;
        corner = null;
        const cancel = !ev || ev.type === 'pointercancel';
        done(cancel ? null : c.next, 'Block size', 0);
      };
      global.addEventListener('pointermove', moveFn);
      global.addEventListener('pointerup', upFn);
      global.addEventListener('pointercancel', upFn);
      g = gesture(e, upFn);
      g.capture(e.target.closest('.lex-board-grip') || wrap);
    }

    // The press of a row (or of a head that can be pulled) holds the rows of its list where they are (putRows). Its own
    // listeners, not the gesture's: a row pressed on the whole board, or before the layout is known, is held too.
    let pressOff = null;
    // now — a carry starts (the board is busy and is drawn at its end); else once the click of this release has gone.
    function freeRows(now) {
      const p = pressed;
      if (pressOff) { pressOff(); pressOff = null; }
      if (!p || p.el !== el) return;
      pressed = null;
      if (!p.late) return;
      if (now) wanted = true; else refresh();
    }
    function holdRows(node) {
      const late = !!(pressed && pressed.el === el && pressed.late);
      if (pressOff) pressOff();
      pressed = { el, node, late };
      const over = () => { if (pressOff === off) freeRows(false); };
      const end = () => setTimeout(over, 0);
      const key = (ev) => { if (ev.key === 'Escape') end(); };
      const gone = () => { if (document.hidden) end(); };
      // A release outside the window is not heard: the first move with no button down is it.
      const unseen = (ev) => { if (ev.buttons === 0) end(); };
      const most = setTimeout(over, HOLD_ROWS);
      global.addEventListener('pointerup', end, true);
      global.addEventListener('pointercancel', end, true);
      global.addEventListener('pointermove', unseen, true);
      global.addEventListener('blur', end);
      document.addEventListener('keydown', key, true);
      document.addEventListener('visibilitychange', gone);
      const off = () => {
        clearTimeout(most);
        global.removeEventListener('pointerup', end, true);
        global.removeEventListener('pointercancel', end, true);
        global.removeEventListener('pointermove', unseen, true);
        global.removeEventListener('blur', end);
        document.removeEventListener('keydown', key, true);
        document.removeEventListener('visibilitychange', gone);
      };
      pressOff = off;
    }

    el.addEventListener('pointerdown', (e) => {
      if (e.button === 0 && !busy) {
        const n = e.target.closest(`${rowSel}, ${HPULL}, .lex-section-row, .lex-press`);
        if (n && el.contains(n)) holdRows(n);
      }
      if (e.button !== 0 || busy || focusId || locked) return;
      const wrap = e.target.closest('.lex-board-block');
      if (!wrap || !grid.contains(wrap)) return;
      const grip = e.target.closest('.lex-board-grip');
      if (grip) { startCorner(e, wrap); return; }
      // The press of a line of a list (its own button) is held to pull the line out; any other control is its own.
      const nd = e.target.closest(NO_DRAG);
      const row = e.target.closest(ROWISH + ', ' + rowSel);
      // The name of a row (its main button) or of the head of an open column is held to pull it out.
      const host = row || e.target.closest(HPULL);
      if (nd && !(host && host.contains(nd) && (nd.matches(PULL_MAIN) || nd === host))) return;
      startDrag(e, wrap);
    });
    // A double click on the empty place of a head (not its buttons, not the name of a chat, not a one-cell icon): the
    // tile on the whole board; Escape or ‹ — back. Anywhere else (a feed, a list, a tile on the whole board) it does
    // nothing: it never closes a chat (Gennady 29.11.2026, docs/spec/20-chat.md, «Выделение мышью, двойное нажатие»).
    el.addEventListener('dblclick', (e) => {
      const wrap = e.target.closest('.lex-board-block');
      if (!wrap || focusId || !e.target.closest('.lex-today-head') || e.target.closest('.lex-board-icon-head')) return;
      if (e.target.closest(NO_DRAG) || e.target.closest(ROWISH)) return;
      focus(wrap.dataset.id);
    });
    // The whole board laid anew by the user's own move (the live watcher of jumps hears it as a resize of the window).
    const moved = () => { if (global.LexMotionWatch && global.LexMotionWatch.whole) global.LexMotionWatch.whole(); };
    function focus(id) {
      if (!find(layout, id)) return;
      moved();
      focusId = id;
      // The tile's node moves onto the whole board: what scrolls in it keeps its place (a chat stays where it was read).
      const restore = keepState();
      paintFocus();
      restore();
    }
    function unfocus() {
      if (!focusId) return false;
      moved();
      focusId = null;
      paint();
      return true;
    }
    // A chat dropped onto the board from outside it (a row of the Chats panel): a chat tile of its own where it fell.
    function dropAt(block, clientX, clientY) {
      if (locked || busy || !block) return false;
      const r = scroll.getBoundingClientRect();
      if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return false;
      const c = cellAt(clientX, clientY, block.w, block.h, 0, 0);
      const next = add(view, block, Math.max(0, c.x - 1), Math.max(0, c.y - 1), hidden, m.cols);
      if (!next) return false;
      done(next, 'Pulled a chat out', 1);
      return true;
    }
    // A message or a file carried onto a chat tile (forwarding): no layout change.
    function carry(e, spec) {
      if (busy || focusId || e.button !== 0 || !spec) return false;
      const st = { sx: e.clientX, sy: e.clientY, started: false, target: null, ghost: null, g: null };
      const moveFn = (ev) => {
        if (!st.started) {
          if (Math.hypot(ev.clientX - st.sx, ev.clientY - st.sy) < SLOP) return;
          st.started = true;
          busy = 'carry';
          st.ghost = make('div', 'lex-board-ghost is-carry');
          if (spec.ghost) st.ghost.appendChild(spec.ghost);
          st.ghost.setAttribute('aria-hidden', 'true');
          el.appendChild(st.ghost);
          el.classList.add('is-dragging');
          try { const s = global.getSelection && global.getSelection(); if (s) s.removeAllRanges(); } catch (_) { /* none */ }
          // From here on, not before: a press on a message that never moves keeps selecting its text.
          st.g = gesture(e, () => { st.target = null; upFn(); });   // ended unseen: nothing is carried anywhere
          st.g.capture(el);
        }
        st.ghost.style.left = `${ev.clientX - 16}px`;
        st.ghost.style.top = `${ev.clientY - 16}px`;
        autoscroll(ev.clientY);
        clearMarks();
        st.target = null;
        const t = document.elementFromPoint(ev.clientX, ev.clientY);
        const wrap = t && t.closest ? t.closest('.lex-board-block') : null;
        if (wrap && grid.contains(wrap) && spec.accepts(wrap.dataset.id)) { wrap.classList.add('is-drop'); st.target = wrap.dataset.id; }
      };
      const upFn = () => {
        global.removeEventListener('pointermove', moveFn);
        global.removeEventListener('pointerup', upFn);
        global.removeEventListener('pointercancel', upFn);
        if (st.g) st.g.stop();
        if (!st.started || st.over) return;
        st.over = true;
        if (st.ghost) st.ghost.remove();
        clearMarks();
        el.classList.remove('is-dragging');
        swallowClick();
        busy = null;
        const target = st.target;
        if (wanted || queued) done(null, '');
        if (target) spec.drop(target);
      };
      global.addEventListener('pointermove', moveFn);
      global.addEventListener('pointerup', upFn);
      global.addEventListener('pointercancel', upFn);
      return true;
    }

    // A static copy of the board at this layout (no handles): the skeleton stands where the tiles will stand.
    function still(render) {
      const n = make('div', 'lex-board is-grid is-still');
      const s = make('div', 'lex-board-scroll');
      const g = make('div', 'lex-grid is-still-anim');
      measure();
      let rows = 1;
      for (const t of viewOf(layout, m.cols, hidden).tiles) {
        rows = Math.max(rows, t.y + t.h);
        const node = render(t.id, dimsOf(t), t);
        if (!node) continue;
        const w = make('div', 'lex-board-block');
        w.dataset.id = t.id;
        put(w, t);
        w.appendChild(node);
        g.appendChild(w);
      }
      g.style.height = `${PAD * 2 + rows * m.sy - GAP}px`;
      s.appendChild(g);
      n.appendChild(s);
      return n;
    }

    return {
      el,
      get layout() { return clone(layout); },
      // How many columns this window shows (changeIn: a change made outside a gesture is made on that view).
      get cols() { return m.cols; },
      setLayout,
      refresh,
      still,
      focus,
      unfocus,
      dropAt,
      setLocked(on) { locked = !!on; el.classList.toggle('is-locked', locked); },
      get focused() { return focusId; },
      get busy() { return !!busy; },
      // The tiles this board does not draw now (planLayout `hide`): a change made outside a gesture is laid with them.
      get hidden() { return new Set(hidden); },
      // «N blocks below ↓»: how many tiles stand wholly under the view, and the board scrolled to the first of them.
      get below() { return belowN; },
      toBelow,
      carry,
      // The first row of cells in view (a tile put by a press is not put above it).
      get topRow() { return Math.max(0, Math.round((scroll.scrollTop - PAD) / m.sy)); },
      // The tile brought into view (a tile added below the screen, the catalog «Add block»).
      reveal: showTile,
      // A tile lit for a moment (the thing asked for stands here already).
      light: lightUp,
      // «Open as a block» of the menu of a row or a head (the common menu of a chat asks it, lex-chat-menu.js).
      pullItems,
    };
  }

  // ── The layout in the account ────────────────────────────────────────────────────────────────────────────────────
  function store(o) {
    const space = o.space || 'today';
    // The layout lives under a key of its own (keyOf): the client of the seven sizes keeps `space` and cannot touch it.
    const key = keyOf(space);
    const known = o.known || null;
    const hide = () => (o.hidden ? o.hidden() : null);
    const def = normalize(o.def, o.def, known);
    const by = `w${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    let cur = clone(def);
    let stored = null;        // what the door gave for `key`
    let rev = 0;
    let old = null;           // what the door gave for the old key `space`, while `key` was never written (`legacy`)
    const undoList = [];
    let dirty = null;
    let putting = null;
    let reading = null;
    let ready = false;        // the layout of the account known (its copy on the device or the server's answer)
    const isReady = () => { if (!ready) { ready = true; if (o.onReady) o.onReady(); } };
    // Written under the key at least once (a reset writes `layout: null` with its rev — that is written too).
    const written = (v) => !!(v && typeof v === 'object' && v.rev != null);

    function show(next) {
      if (same(next, cur)) return;
      cur = next;
      if (o.onLayout) o.onLayout(clone(cur));
    }
    function take(v, fresh) {
      if (!written(v)) return;
      if (dirty) return;
      const n = Number(v.rev) || 0;
      if (fresh && written(stored) && n < rev) return;
      stored = v;
      rev = n;
      old = null;
      show(normalize(v.layout, def, known, hide()));
    }
    // The first reading of the free sizes: the space's layout under its old key, read as it stands (the designer's grid,
    // the columns), shown — and written under the new key only with the next change. The old key is never written.
    function takeOld(v) {
      if (!v || typeof v !== 'object' || dirty || written(stored)) return;
      old = v;
      show(normalize(v.layout, def, known, hide()));
    }
    function readOld() {
      return Promise.resolve(o.read((v, isFresh) => {
        if (written(stored)) return;
        if (v && typeof v === 'object') { takeOld(v); isReady(); } else if (isFresh) isReady();
      }, space)).catch((e) => console.warn('[board] old layout read:', e && e.message));
    }
    function load() {
      if (reading) return reading;
      reading = Promise.resolve(o.read((v, isFresh) => {
        if (!isFresh && written(stored)) return;
        if (written(v)) { take(v, !!isFresh); isReady(); } else if (isFresh && !written(stored)) stored = v && typeof v === 'object' ? v : null;
      }, key)).then(async (x) => { if (!written(stored)) await readOld(); isReady(); return x; },
        (e) => { isReady(); console.warn('[board] layout read:', e && e.message); throw e; })
        .finally(() => { reading = null; });
      return reading;
    }
    function flush() {
      if (putting || !dirty) return putting;
      const d = dirty;
      putting = Promise.resolve(o.put({
        p_space: key, p_layout: same(d.layout, def) ? null : d.layout, p_label: d.label || '', p_by: by,
      })).then((v) => {
        if (dirty === d) dirty = null;
        if (v && typeof v === 'object') { stored = v; rev = Number(v.rev) || rev; old = null; }
      }, (e) => {
        console.warn('[board] layout write:', e && e.message);
      }).finally(() => {
        putting = null;
        if (dirty && dirty !== d) flush();
      });
      return putting;
    }
    // A change: laid through the one function and checked before it is written (no overlap, the tiles counted by
    // `delta` when the caller knows it, inside the columns, none can rise, the text fits the door). Not held — nothing is
    // written, one line in the console, false: the caller shows the layout as it was.
    function change(next, label, delta) {
      const before = cur;
      next = fitViews(normalize(next, def, known, hide()));
      if (same(next, cur)) return false;
      const why = check(before, next, { delta, hide: hide(), size: true });
      if (why) { console.warn(`[board] ${label || 'layout'} not written: ${why}`); return false; }
      undoList.push(clone(cur));
      if (undoList.length > UNDO_MAX) undoList.shift();
      show(next);
      dirty = { layout: clone(next), label };
      flush();
      return true;
    }
    function undo() {
      const prev = undoList.pop();
      if (!prev) return false;
      show(prev);
      dirty = { layout: clone(prev), label: 'Undo' };
      flush();
      return true;
    }
    const kept = () => (written(stored) ? stored : old);
    function versions() {
      const s = kept();
      const list = s && Array.isArray(s.versions) ? s.versions : [];
      return list.filter((v) => v && typeof v === 'object').map((v) => ({ label: String(v.label || 'Layout'), at: v.at || null }));
    }
    // A version kept by the server — of the seven sizes and of the columns too (read as they stand).
    function pick(i) {
      const s = kept();
      const list = s && Array.isArray(s.versions) ? s.versions : [];
      const v = list[i];
      if (!v) return false;
      return change(normalize(v.layout, def, known, hide()), 'Version');
    }
    const reset = () => change(clone(def), 'Reset layout');

    const S = global.LexSection;
    const frame = S && o.signals ? S.createFrame({
      title: 'Layout', signals: o.signals, events: ['home_layout'],
      check: (signal) => {
        if (dirty) flush();
        const p = signal && signal.payload;
        // Its own key; the old one only while this key was never written (a change of the old client then still shows).
        if (p && p.id && p.id !== key && !(p.id === space && !written(stored))) return null;
        if (p && p.id === key && p.by === by && Number(p.rev) <= rev) return null;
        return load();
      },
    }) : null;

    return {
      get layout() { return clone(cur); },
      get def() { return clone(def); },
      get isDefault() { return same(cur, def); },
      get canUndo() { return undoList.length > 0; },
      get by() { return by; },
      get ready() { return ready; },
      get key() { return key; },
      get legacy() { return !written(stored); },
      watch() { if (frame) frame.watch(); },
      unwatch() { if (frame) frame.unwatch(); },
      load,
      change,
      undo,
      versions,
      pick,
      reset,
    };
  }

  global.LexBoard = { COLS, ROWS, GAP, PAD, SIZES, ICON, MAX_CHAT_TILES, MAX_MEMBERS, MAX_TILES, MAX_TEXT, GRID, sizeName, sizeTitle,
    isUsual, sizesAt, cleanSplit, wideOf, stick, LIST_MIN, LEAF_MIN, LEVELS_MAX, levels, minOf, fitSize, sizesFor, keyOf, planLayout, commitPlan, settle, check, textSize, sizeOf, metrics, viewOf, changeIn,
    normalize, place, resize, add, addFit, remove, merge, mergeRef, unmerge, take, append, compact, freeSpot, freeNear, same, chatRef, refKey,
    chatBlock, tile, blockOf, isChat, kindOf, ids, create, store, cleanPath, pullBlock, descOf, pullKey, standingOf, landingOf, withPath,
    PULL_LIST, PULL_LEAF, held, putRows, leaving, pullFrom };
})(typeof window !== 'undefined' ? window : globalThis);
