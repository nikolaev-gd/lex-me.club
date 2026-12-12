// lex-board.js — the board of tiles of a wide window: a screen as an iPad's (docs/PLAN-HOME-BLOCKS.md, «Экран 8 × 6
// (07.12.2026)»; ios/Lex/STANDARD.md В7.97; docs/spec/20-chat.md, «Главная на компьютере», «Сетка плиток»). The page and
// the Mac app only, the window of 1100 and wider; the iPhone and the extension have no board.
//
// Gennady, 07.12.2026 (the screen of 04.12.2026 made finer): the board of a space is ONE screen — 8 columns × 6 rows,
// exactly the window, no scroll down. A cell is an eighth of the width and a sixth of the height of the board (8 between
// the tiles and 8 around): a bigger window — bigger cells, never more of them. The allowed sizes are two lists (WIDTHS 2 3 4
// 5 6 8, HEIGHTS 2 3 4 6 — no 7, no 5; any width with any height, SIZES; the explicit list of Gridstack's columns and of the
// grid_options of Home Assistant); a tile 8 wide stands only at x 0, 6 high only at y 0. Any block may take any of them
// and draws what that many pixels hold (dims); the parts inside it go by its columns (levels: 2–3 one, 4–5 two, 6 and 8
// up to three). The place is fixed: the board moves NOTHING by itself — no push, no rise, no return home (preventCollision
// of react-grid-layout, no compaction); a tile made smaller or taken off leaves its cells empty. A move goes only onto
// free cells (or swaps with a tile of the same size); a size grows only into free cells — a neighbour in the way stops it
// («Blocked by …»). Every change goes through ONE function (planLayout) and its check (check: no overlap, inside 8 × 6,
// only the allowed sizes); a change that does not pass is not made. (Replaces the 4 × 2 of 04.12 with its four sizes Small,
// Tall, Wide, Large, and before it 29.11 «any size by cells», 30.11 «blocks keep their size», 02.12 «wider than 16».)
//
// THE CORNER OF LEX (Gennady 07.12.2026, replaces the cell of 04.12.2026): the main chat of Lex holds NO cell of the board —
// on every space and at every layout it is the button L, 44 at the bottom right of the board, 8 from its right and bottom
// edges; its cells are the board's for the other tiles. The layout keeps what it shows apart from the tiles — `lex: { chat? }`
// (lexOf; a board whose owner knows `lexmain` always has it, check({ corner })). A press on L raises the chat as a window of
// 2 × 3 cells (LEX_WIN) over the bottom right of the board, just above the button (raiseLex); L again or Escape folds it. Its head pulls
// its conversation out onto a free cell as a chat tile — the corner keeps that chat, so L then lights that tile and gives it
// the cursor instead of a second frame of the same chat (lexTile). The tile whose bottom right corner is the board's goes
// round the button (notchPath: its clip, its line, the clip of its live frame, its zones of the hand); so does an empty cell
// there, and the tile on the whole board.
//
// What a person does (create):
//   • a tile dragged by its HEAD only (after 6 px): it follows the mouse see-through (0.85, the far shadow), its place
//     pales (0.35); over free cells where it fits at its size — the frame of the slot; over a tile of the same size — that
//     tile is framed in --lex-reply with «Swap», let go — they change places; over a tile of another size — nothing, let go
//     — it goes back. Over the middle of a chat tile — a chat dropped joins it (merge, tabs); over the entry of another
//     space in the rail — that entry lights only when it has a free place for that size, let go — it goes there (outside);
//     beyond the edge of the window — its own window (window);
//   • ANY edge (left, right, top, bottom) and any corner dragged (a zone of 8 at an edge, 22 at a corner; under the mouse a
//     line of 2 --line-strong, the cursor ew/ns/nwse/nesw): the border goes one column or one row a step, to the allowed
//     span nearest to the hand (edgeRect: 6 → 8 and 4 → 6 in one jump); it grows only into free cells — against a
//     neighbour the border stands at the largest allowed span short of it and a pill says «Blocked by <name>» (edgeStep);
//     the pill by the corner says the size («3/8 × 2/6», sizeName); the layout is written once, on release;
//   • an empty cell under the mouse shows a dashed outline and «+» — only where a tile 2 × 2 (NEW) fits over it (freeOver);
//     a press — the catalog aimed at that place (o.addAt);
//   • a row of any level of a list (a chat, a page, a row of an agent — any row that carries what it is) pressed and moved
//     6 px with a mouse comes off at once as a see-through card under the hand (on a touch screen — held 420 ms first);
//     the row pales and stays, the board does not change a frame. Over a free cell — a slot «Release to place here»; let go
//     there — a tile 2 × 2 stands over it and its frame lights for a moment; let go anywhere else or Escape — the card flies
//     back. Over the middle of a chat tile — a tab of it; over the middle of a unit that holds the chat (o.dockable) — it
//     opens there (o.dock); the thing on this screen already — that tile is lit, no second one. A right click or the key
//     of the menu — «Open as a block» (o.place);
//   • no ⋯ and no menu of a tile (Gennady 05.12.2026, «Плитка без меню ⋯»): a press in a tile (anywhere but a field) makes
//     it the active one — its frame 2 of --fg; Delete or Backspace then takes it off (the owner's o.remove, onKey), ⌘Z
//     brings it back to the same cells at the same size; a press elsewhere or Escape — none is active;
//   • a double click on the head: the tile on the whole board (a view of the moment, the layout unchanged); its exit
//     button, Escape or a double click — back. 8 × 6 is a size of its own, not the whole board.
// A gesture ends on release (or a move with no button: the release came unseen); a cancel of the pointer, a lost capture,
// Escape, the window left — end it with nothing changed. While it goes no tile but the one in the hand moves. Every
// change goes to onChange(layout, label, delta) then. No message pops up after a change (Gennady, 28.11.2026): undo is
// ⌘Z and «Undo» in ⋯ of the thin bar. setLocked(true) — no gesture until the layout is read.
//
// THE LIVE NODES. A tile whose render gives the same node as the last time keeps its wrap, and the wraps are absolutely
// placed children of one grid that are never reordered: a move is new coordinates, not a move in the page — the live chat
// (the window's one thread and field), a live document keep their scroll, focus and caret.
//
// The layout (the account keeps it, user_settings.data.homeLayout.<space>-g7, supabase/migrations/home_layout.sql — the
// door wants an object with `cols`, so `cols: []` is written beside):
//   { v: 2, cols: [], g: 7, lex?: { chat?: ref }, tiles: [{ id, x, y, w, h, chats?: [ref], ref?: { … }, path?: [key],
//     split?: { <kind>: share }, hide?: true }] }
// x 0…7, y 0…5, w of WIDTHS, h of HEIGHTS. `split` — the shares of the tile's width (0.05–0.95) set by the borders of its
// columns: every column keeps its share as the tile grows or shrinks, the least widths 260 | 320 stay floors while they
// fit (webchat/wc-board-nav.js widthsOf, cleanSplit); `hide` — the list of the unit hidden, the open thing the whole width
// (В7.120, wc-board-unit.js); `lex` — the corner of Lex (lexOf). The key is its own (keyOf): the layouts of before —
// `<space>-g6` (the 4 × 2), `<space>-g5` (the 4 × 2 with the corner in a cell), `<space>-g4` (any size in 16 columns),
// `<space>` (the designer's grid, the columns) — are read once, never written (store, `legacy`), and laid into the 8 × 6
// (convert): a 4 × 2 rect × 2 across, × 3 down (scaled: Small → 2 × 3, Tall → 2 × 6, Wide → 4 × 3, Large → 4 × 6), its
// split of px made a share of the tile's width at the moment of reading (o.size — the board as it is); the 16 columns
// first to the nearest of the four sizes of the 4 × 2 (≤ 6 of 16 columns — 1, else 2; ≤ 4 rows — 1, else 2), by its old
// order (y, x) to the first free places, then the same × 2, × 3; what does not fit goes to a space of its own «<name> 2»
// (o.overflow).
// A tile is a block of the board's owner (`known`: its id or the kind of its id, lex-today.js) — one of its own blocks by
// its id ('waiting', 'day', …), or a tile of a kind that may stand many times, by the prefix of its id: a chat tile
// 'c…' (`chats`: what reopens each chat, chatRef; merged — a tab per chat), and the owner's kinds with a `ref` (a folder of
// chats 'f…', a document 'd…', …: KIND_OF). The STORED layout is the truth: the default stands only when nothing is
// stored, and a block taken off never comes back by itself.
//
//   LexBoard.COLS (8), ROWS (6), WIDTHS, HEIGHTS, NEW (2 × 2), LEX_WIN (2 × 3), GAP, PAD, ADD_BUTTON (the corner button of
//            an empty cell), SIZES, sizeName(w, h) («3/8 × 2/6»), sizeTitle, isUsual(w, h), snapTo(list, v, hi), fitSize,
//            sizesFor, minOf, levels(cols) (the parts of a tile of that many columns), levelsPx(width) (of a place that is
//            no tile), sizeOf(w, h) (of the cells of before: what dims.size says), cellsOf(width, height),
//            metrics(width, height) → { cw, rh, sx, sy, cols, rows }, spanPx(n, c), keyOf(space),
//            edgeRect(rect, edge, X, Y), edgeStep(l, id, edge, X, Y) → { rect, by } — a border in the hand (pure)
//   LexBoard.planLayout(l, op) → { layout, why } — the one function: op { place: id, x, y } | { resize: id, rect } |
//            { swap: [a, b] } | { add: tile, x?, y? } | { remove: id }; layout null when it cannot be (why says why);
//            check(before, after, { delta, size, corner }) → '' or why not (corner: the corner of Lex must stand);
//            textSize(l) — as the server counts
//   LexBoard.FIXED ({ lexmain: 'br' }), CORNER, isFixed(t), lexOf(l) — the corner of Lex ({ id: CORNER, chat? } or null),
//            lexTileOf(l) — the chat tile holding the corner's chat, atCorner(rect) — its bottom right is the board's
//   LexBoard.normalize(raw, def, known, size) → a valid layout; convert(raw, def, known, size) → { layout, rest } (rest — what
//            did not fit; size { width, height } — the board now, for a split of px of before), scaled(raw, size)
//   LexBoard.place(l, id, x, y), resize(l, id, w, h), resizeTo(l, id, rect), swap(l, a, b), add(l, tile, x?, y?),
//            remove(l, id), merge(l, from, to), mergeRef(l, ref, to), unmerge(l, id), take(l, id), append(l, tile),
//            addFit(l, tile), fits(l, rect, except), freeSpot(l, w, h), freeCells(l), freeNear(l, w, h, near),
//            freeOver(l, w, h, cell) (the place of that size over a cell), same(a, b)
//                                  — pure: a new layout, or null when the change cannot be made
//   LexBoard.chatRef(c), refKey(ref), chatBlock(refs), tile(kind, ref), blockOf(l, id), isChat(t), kindOf(id), ids(l)
//   LexBoard.pullBlock(pull), descOf(tile), pullKey(pull), standingOf(l, pull), landingOf(pull, { merge, dock, list }, mid),
//            withPath(l, id, path) — what a row or a head pulled out becomes, what stands once, where it lands
//   LexBoard.held(node), putRows(box, nodes), pullFrom(node, ev), leaving(l, pull) — as before (the press of a row, a tab
//            carried out of its row, the chat a tab of a chat tile carries out)
//   LexBoard.create({ render(id, dims, tile), onChange(layout, label, delta, pull), more(id, anchor, { full }), known, nameOf(id),
//            addAt({ x, y }), levelsAt(id, dims, tile), rowSel, outside, pulled(id, on, pull), dockable(id, ref),
//            dock(id, spec), place(pull, fromId), pullMenu(at, items, node), contentMenu(id) → the items of a right click on the
//            tile's content, window, lexRaised(id), lexFolded(id) })
//        render(id, { w, h, key, size, width, height, full, cells: { w, h }, name }, tile) → the node of the tile, or null —
//          not drawn (it keeps its cells). w, h, key and size are counted from the pixels in the cells of before (a column
//          of 72, a row of 118, cellsOf): what a block draws follows its pixels, as it did; cells — its cells of the 8 × 6
//          (the parts it shows: levels(cells.w))
//        rowSel — a row of a list that can be pulled out (default [data-board-row]); its ref is el.__boardRef
//        outside — { over(x, y, el, kind, size) → a key or null, clear(), drop({ kind, id, block }, key) }
//        window — a block or a row let go beyond the edge of the window: window({ kind, id, block, ref }, { x, y } on the
//          screen) → true when it opened a window of its own (the board does not change)
//        → { el, layout, setLayout(l, still), refresh(), still(render), focus(id), unfocus(), focused, busy, carry(e, spec),
//            dropAt(block, x, y), setLocked(on), hidden, cols, aim(cell | null), free, reveal, light, pullItems,
//            lexUp, raiseLex(on) (it grows out of the button), swapLex() (a new thing in it dissolves in), fold(), lexAnswered() }
//        THE WHOLE BOARD (04.12.2026, docs/spec/20-chat.md, «Полный экран плитки»): a tile stands over the board with its ⋯
//          (more(id, anchor, { full: true })) and the exit button on the right of its head; the corner of Lex folds into a
//          button 44 at the bottom right of the board (a dot when Lex answered meanwhile — lexAnswered) and is raised over
//          the tile as a window of 2 × 3 cells: the same tile of the grid and its frame, only placed elsewhere (raiseLex). The
//          tile fills the board and goes round the button (05.12.2026): notchPath(w, h, o) — its outline, the one geometry
//          of its clip, its line and the clip of its live frame (wc-board-live.js)
//   LexBoard.store({ space, def, known, read(show, key), put(body), hidden(), signals, onLayout(layout), overflow(rest) })
//        → { layout, def, key, legacy, watch(), unwatch(), load(), change(l, label, delta), undo(), canUndo, versions(), pick(i),
//            reset(), isDefault, ready (the account's layout read), by }; onReady() once it is
(function (global) {
  'use strict';

  // The screen 8 × 6 (Gennady 07.12.2026, replaces the 4 × 2 of 04.12.2026): a cell is an eighth of the width and a sixth
  // of the height of the board; a bigger window — bigger cells, never more of them.
  const COLS = 8;
  const ROWS = 6;
  // The spans a tile may take: its width in columns, its height in rows (as Home Assistant's grid_options: a list of what is
  // allowed). No 7 (the one column left beside it is narrower than the narrowest tile) and no 5 rows (the same): a border
  // dragged jumps 6 → 8 and 4 → 6. Any width with any height; 8 stands only at x 0, 6 only at y 0 (inside the board).
  const WIDTHS = Object.freeze([2, 3, 4, 5, 6, 8]);
  const HEIGHTS = Object.freeze([2, 3, 4, 6]);
  const GAP = 8;            // between the tiles, and the margin of the board (Gennady 29.11.2026: «уже»)
  const PAD = 8;
  // The button «Add block here» in the top-left corner of an empty cell (Gennady 05.12.2026): a zone of 44 at 6 from the
  // cell's left and top, its face 42 in the middle of it. The menu «Add block» stands under the face (wc-board-add.js).
  const ADD_BUTTON = { inset: 6, zone: 44, face: 42 };
  const GRID = 7;           // the mark of a layout of the screen 8×6 (07.12.2026); 6 — the screen 4×2 with the corner of Lex
                            // as a button; 5 — the same screen with the corner in its bottom right cell; 4 — any size in 16
                            // columns, 3 — seven sizes
  // A layout of the screen 4 × 2 (g 6, g 5, and what the layouts of 16 columns are laid into) comes onto the 8 × 6 by its
  // cells multiplied (as Gridstack's column(n, 'moveScale')): x and w × 2, y and h × 3 — Small 1×1 → 2×3, Tall 1×2 → 2×6,
  // Wide 2×1 → 4×3, Large 2×2 → 4×6, all of them allowed; no nearest size is looked for.
  const OLD_W = 2;
  const OLD_H = 3;
  const OLD_COLS = 16;      // the layouts of before (g 3, g 4, none): 16 columns
  // The cell of before with its gap, in px (64 × 110, 8 between): what a block draws is still told in those cells, counted
  // from its pixels (cellsOf) — every kind keeps its own rules of what fits (a list's lines, a chat's field).
  const OLD_SX = 72;
  const OLD_SY = 118;
  // Every new tile (a row pulled out, «Add block», a chat from the iPhone, a merged tile taken apart) stands at the smallest
  // size, 2 × 2; «+» of an empty place opens the catalog only where a 2 × 2 fits.
  const NEW = Object.freeze({ w: 2, h: 2 });
  // The window of the corner of Lex over the button L: one cell of the 4 × 2 of before, 2 × 3.
  const LEX_WIN = Object.freeze({ w: 2, h: 3 });
  const MAX_TILES = (COLS / NEW.w) * (ROWS / NEW.h);
  const SLOP = 6;
  const UNDO_MAX = 50;
  const MAX_TEXT = 20000;   // the door of the server: length(p_layout::text) (home_layout.sql)
  // Every allowed size, the smallest first (Gennady 07.12.2026: no names — a size is told by its shares, «3/8 × 2/6»).
  const SIZES = Object.freeze([].concat(...HEIGHTS.map((h) => WIDTHS.map((w) => Object.freeze({ w, h })))));
  const ICON = SIZES[0];
  const MAX_CHAT_TILES = MAX_TILES;
  const MAX_MEMBERS = 6;
  // The kinds of the tiles that may stand many times: the prefix of the id → the kind. An entity — the screen of whom a
  // chat is with (a person, a group, an agent's passport) pulled out of a unit by its head (wave 4 of the unit).
  const KIND_OF = Object.freeze({ c: 'chat', f: 'folder', d: 'doc', p: 'pages', s: 'section', e: 'entity' });
  // «Pinned» and «Shopping list» stand once: their ids are their kinds, though their letters read as a made id (the
  // block Pinned drew the pages of Docs from 4×3 up, the check of 30.11.2026).
  const MANY_ID = /^(?!(?:pinned|shopping)$)([cfdpse])[a-z0-9]{4,24}$/;
  // The corner of Lex (Gennady 07.12.2026: «угол Lex на доске всегда свёрнут в кнопку L … клетки под угол в сетке больше
  // нет»): «lexmain», the main chat of Lex, of EVERY space, folded into the button L at the bottom right of the board. It is
  // no tile of the grid: the layout keeps what it shows in `lex` ({ chat? } — a chatRef; none — a new chat), never in
  // `tiles`. A board whose owner knows it (`known.lexmain`) always has it (convert gives `lex`, the store writes none
  // without it — check, `corner`); a layout of before that had it in its bottom right cell gives that cell up (readScreen).
  const FIXED = Object.freeze({ lexmain: 'br' });
  const CORNER = 'lexmain';
  const isFixed = (t) => !!(t && Object.prototype.hasOwnProperty.call(FIXED, t.id));
  // The corner of a layout as a block (lex-today.js block(id), wc-board-chat.js live): { id, chat? }, or null.
  const lexOf = (l) => (l && l.lex && typeof l.lex === 'object' ? Object.assign({ id: CORNER }, clone(l.lex)) : null);
  // A rect whose bottom right corner is the board's: it goes round the button L (notchPath).
  const atCorner = (r) => !!r && r.x + r.w === COLS && r.y + r.h === ROWS;

  const int = (v, lo, hi, d) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  const clone = (l) => JSON.parse(JSON.stringify(l));
  const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; } };
  const sizeAt = (w, h) => SIZES.find((s) => s.w === w && s.h === h) || null;
  const isUsual = (w, h) => WIDTHS.includes(w) && HEIGHTS.includes(h);
  const sizesAt = () => SIZES.slice();
  // A size told by its shares of the board: «3/8 × 2/6» (the pill of a border dragged; there are no names any more).
  const sizeName = (w, h) => `${w}/${COLS} × ${h}/${ROWS}`;
  const sizeTitle = sizeName;
  // The allowed span nearest to v (a real number of columns or rows) and not over `hi`: a border dragged takes it (6 → 8
  // past 7, 4 → 6 past 5). A tie goes to the smaller one.
  function snapTo(list, v, hi) {
    let best = null;
    let bd = Infinity;
    for (const s of list) {
      if (hi != null && s > hi) continue;
      const d = Math.abs(s - Number(v));
      if (d < bd) { bd = d; best = s; }
    }
    return best == null ? list[0] : best;
  }
  // The allowed span not over v (a size read that is none of them: 7 → 6, 5 → 4, 1 → 2).
  const downTo = (list, v) => { const n = Math.round(Number(v)); const ok = list.filter((s) => s <= n); return ok.length ? ok[ok.length - 1] : list[0]; };
  const fitW = (w) => downTo(WIDTHS, w);
  const fitH = (h) => downTo(HEIGHTS, h);
  // The key of a space's layout in the account (homeLayout.<key>, home_layout.sql). The screen 8×6 lives under a key of
  // its own: a client of before reads and writes `<space>-g6` and can never touch this one; the first reading takes the
  // old keys once (store, `legacy`) and writes none of them (the way back stays).
  const keyOf = (space) => `${space || 'today'}-g${GRID}`;
  const legacyKeys = (space) => [`${space || 'today'}-g6`, `${space || 'today'}-g5`, `${space || 'today'}-g4`, space || 'today'];
  // The parts a tile shows side by side (Gennady 07.12.2026): by its columns, not by its pixels — floor(w / 2), three at
  // most: 2–3 columns — one, 4–5 — two (a list and a chat), 6 and 8 — up to three; the same on any screen. The one pair
  // of numbers of px stays as the floor of each part where it fits (webchat/wc-board-nav.js widthsOf): a list 260, what
  // stands open 320.
  const LIST_MIN = 260;
  const LEAF_MIN = 320;
  const LEVELS_MAX = 3;
  const levels = (cols) => Math.max(1, Math.min(LEVELS_MAX, Math.floor((Number(cols) || 0) / 2)));
  // A place that is no tile (the window's own chat, a list without the board) still counts by its pixels: k fit when
  // 260·(k−1) + 320 ≤ width.
  const levelsPx = (width) => Math.max(1, Math.min(LEVELS_MAX, Math.floor((Number(width) - LEAF_MIN) / LIST_MIN) + 1 || 1));
  // No block has a smallest size of its own (Gennady 04.12.2026: «любой блок бывает любого размера»); what it is still
  // says whether it is a list (`known`: { id or kind: true | { list, rows } }).
  function minOf(known, id) {
    const k = known && typeof known === 'object' ? (Object.prototype.hasOwnProperty.call(known, id) ? known[id] : known[kindOf(id)]) : null;
    return { w: NEW.w, h: NEW.h, why: '', icon: false, list: !!(k && k.list) };
  }
  // The allowed size not over w×h.
  const fitSize = (known, id, w, h) => ({ w: fitW(w), h: fitH(h) });
  const sizesFor = () => SIZES.slice();
  // What a tile says by its size, in the cells of before (cellsOf): an icon — its mark and a number; small — a big number
  // or one line; medium — the lines that fit; large — everything, scrolling inside.
  function sizeOf(w, h) {
    if (w <= 1 || h <= 1) return 'icon';
    if (w <= 2 || h <= 2) return w >= 4 ? 'M' : 'S';
    return 'L';
  }
  // The pixels of a tile told in the cells of before (64 × 110 with 8 between): what each kind draws follows them.
  const cellsOf = (width, height) => ({ w: Math.max(1, Math.round((Number(width) + GAP) / OLD_SX)), h: Math.max(1, Math.round((Number(height) + GAP) / OLD_SY)) });
  // The board this big: 8 × 6 cells of one size that fill it (Gennady 04.12.2026: «окно больше — клетки больше, число то же»).
  function metrics(width, height) {
    const W = Number(width) > 0 ? Number(width) : 1200;
    const H = Number(height) > 0 ? Number(height) : 760;
    const cw = Math.max(20, (W - 2 * PAD - (COLS - 1) * GAP) / COLS);
    const rh = Math.max(20, (H - 2 * PAD - (ROWS - 1) * GAP) / ROWS);
    return { cw, rh, sx: cw + GAP, sy: rh + GAP, cols: COLS, rows: ROWS };
  }
  // The pixels of a span of n cells (with the gaps inside it).
  const spanPx = (n, c) => n * c + (n - 1) * GAP;
  // A border of a tile dragged (pure: dev-tools/test-lex-board.mjs): t — the tile's rect, edge — 'n' 's' 'e' 'w' or a
  // corner, X and Y — where the hand is, in columns and rows of the board from its top left (real numbers: the border
  // between column k−1 and k is at k). → the allowed rect it gives — the span of the allowed ones nearest to the hand, one
  // column or one row a step, 6 → 8 and 4 → 6 in one jump; the opposite border stays.
  function edgeRect(t, edge, X, Y) {
    let { x, y, w, h } = t;
    const right = x + w;
    const bottom = y + h;
    if (edge.includes('e')) w = snapTo(WIDTHS, X - x, COLS - x);
    if (edge.includes('w')) { w = snapTo(WIDTHS, right - X, right); x = right - w; }
    if (edge.includes('s')) h = snapTo(HEIGHTS, Y - y, ROWS - y);
    if (edge.includes('n')) { h = snapTo(HEIGHTS, bottom - Y, bottom); y = bottom - h; }
    return { x, y, w, h };
  }
  // The rect a border dragged gives on layout l (pure): it grows only into free cells — a neighbour in the way, the border
  // stands at the largest allowed span short of it (each way on its own; preventCollision of react-grid-layout: no
  // neighbour is pushed). → { rect, by } — by: the tile in the way of the wanted rect, or null.
  function edgeStep(l, id, edge, X, Y) {
    const t = l && Array.isArray(l.tiles) ? find(l, id) : null;
    if (!t) return { rect: null, by: null };
    const r0 = rectOf(t);
    const want = edgeRect(r0, edge, X, Y);
    if (fits(l, want, id)) return { rect: want, by: null };
    const by = blockers(l, want, id)[0] || null;
    const between = (list, a, b) => list.filter((s) => s >= Math.min(a, b) && s <= Math.max(a, b));
    const ws = between(WIDTHS, r0.w, want.w);
    const hs = between(HEIGHTS, r0.h, want.h);
    const all = [];
    for (const w of ws) {
      for (const h of hs) {
        all.push({ x: edge.includes('w') ? r0.x + r0.w - w : r0.x, y: edge.includes('n') ? r0.y + r0.h - h : r0.y, w, h, d: Math.abs(w - want.w) + Math.abs(h - want.h) });
      }
    }
    all.sort((a, b) => a.d - b.d);
    const got = all.find((r) => fits(l, r, id));
    return { rect: got ? { x: got.x, y: got.y, w: got.w, h: got.h } : r0, by };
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
  // The ids of tiles of the key of before (`<space>-g4`) this screen took already (`seen4` of the layout): the iPhone's
  // «Add to Today» still writes that key, and a chat tile it puts there later is brought onto the screen once (store,
  // `bridge`). The newest 80 kept.
  const SEEN_MAX = 80;
  const seenOf = (l) => {
    const out = [];
    for (const x of (l && Array.isArray(l.seen4) ? l.seen4 : [])) {
      const id = typeof x === 'string' ? x.slice(0, 40) : '';
      if (id && !out.includes(id)) out.push(id);
    }
    return out.slice(-SEEN_MAX);
  };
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
    return chats.length ? { id: newId('c'), x: 0, y: 0, w: w == null ? NEW.w : fitW(w), h: h == null ? NEW.h : fitH(h), chats } : null;
  }
  // A tile of a kind that may stand many times, with its ref (a folder, a document, a section): its id is new.
  function tile(kind, ref, w, h) {
    const p = Object.keys(KIND_OF).find((k) => KIND_OF[k] === kind);
    if (!p || p === 'c') return null;
    return { id: newId(p), x: 0, y: 0, w: w == null ? NEW.w : fitW(w), h: h == null ? NEW.h : fitH(h), ref: cleanRef(ref) };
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
  // The widths of the columns of a unit Gennady set by their borders (webchat/wc-board-nav.js widthsOf, «Границы колонок»):
  // the kind of a column → its SHARE of the width of the tile (Gennady 07.12.2026: the parts grow with the tile, a border
  // keeps its share), 0.05–0.95, four digits. A few short keys; nothing set — none. A width of before (px, 200–4000: the
  // layouts of the 4 × 2) becomes a share once, by the width of its tile when it is read (px — that width; none known —
  // it goes, the column takes its default).
  const SPLIT_KEYS = /^[a-z]{1,12}$/;
  const share = (v) => Math.round(Math.min(0.95, Math.max(0.05, v)) * 10000) / 10000;
  function cleanSplit(v, px) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    const out = {};
    let n = 0;
    for (const k of Object.keys(v)) {
      const x = Number(v[k]);
      if (n >= 8 || !SPLIT_KEYS.test(k) || !Number.isFinite(x) || x <= 0) continue;
      if (x < 1) out[k] = share(x);
      else if (x >= 200 && x <= 4000 && Number(px) > 0) out[k] = share(x / Number(px));
      else continue;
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
  //   { ref }                      a chat → a chat tile, 2 × 2 (Gennady 04.12.2026: «всё новое встаёт» the smallest)
  //   { tile: { kind, ref }, list } a folder of chats, the folder of an agent, a page, a screen → a tile of that kind,
  //                                2 × 2
  //   from: { id, path, leave() }   pulled by the head: the tile it leaves, the path that tile's unit takes then (the
  //                                level above, as Finder), leave() — done once it landed → a function that undoes it;
  //                                chat — the key of the chat a tab of a chat tile carries: it leaves that tile
  //   wait: true                   not known yet (the chat of a letter being opened): no pull for now
  // What it is, as a word of one: «chat:<key>», «folder:<id>», «agent:<key>», «page:<id>», «ent:<screen>:<key>», «id:<id>» —
  // a thing stands once per board (`descOf` of each tile: no second copy, the row of one there says «on board»).
  const PULL_LIST = [NEW.w, NEW.h];
  const PULL_LEAF = [NEW.w, NEW.h];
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
    // A section with `at` is its own thing (2026-12-09: the calendar showing only Calendar or only Reminders, pulled out of
    // its switcher): not the same block as the whole section.
    if (k === 'section') return r.section ? [`section:${r.section}${r.at ? `:${r.at}` : ''}`] : [];
    if (!MANY_ID.test(t.id)) return [`id:${t.id}`];
    return [];
  }
  // The layout without the chat that a tab of a chat tile carries out (`from.chat`): the tile keeps the others, at its
  // place and size. Nothing to leave — the layout as it is.
  // The corner of Lex its conversation is pulled out of keeps that chat (07.12.2026): the tile stands for it on the board
  // from now on (lexTileOf), the button L lights it.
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
  const blockOf = (l, id) => {
    if (id === CORNER) return lexOf(l);
    const t = l && Array.isArray(l.tiles) ? find(l, id) : null;
    return t ? clone(t) : null;
  };
  // The chat tile of the board that holds the chat of the corner of Lex (pulled out of it, or put there from a list), or null.
  function lexTileOf(l) {
    const c = lexOf(l);
    const k = c && c.chat ? refKey(c.chat) : '';
    return k && Array.isArray(l.tiles) ? l.tiles.find((t) => isChat(t) && t.chats.some((x) => refKey(x) === k)) || null : null;
  }

  // ── the placing: one function for every change of the board (Gennady 04.12.2026: «место фиксированное») ──
  // planLayout(l, op) never changes what it is given. It makes the one change asked — and nothing else moves:
  //   { place: id, x, y }        the tile to its cells x, y at its size: only onto free cells (its own count as free);
  //   { resize: id, rect }       the tile to rect (an allowed size): only over free cells;
  //   { swap: [a, b] }           two tiles of the same size change places;
  //   { add: tile, x?, y? }      a new tile at x, y — or, not given, the first free place in reading order (row 0 left to
  //                              right, then row 1 …); none — it cannot;
  //   { remove: id }             the tile off the board, its cells stay empty;
  // then the check (check). → { layout, why }: layout null when the change cannot be made, why — one line.
  // A tile the board does not draw (its owner gave no node: a folder deleted) keeps its cells all the same: nothing can be
  // put there, and it comes back where it stood.
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const byPlace = (a, b) => a.y - b.y || a.x - b.x;
  const rectOf = (t) => ({ x: t.x, y: t.y, w: t.w, h: t.h });
  const inside = (r) => [r.x, r.y, r.w, r.h].every(Number.isInteger) && r.x >= 0 && r.y >= 0 && r.x + r.w <= COLS && r.y + r.h <= ROWS;
  // The rect is of an allowed size, inside the board, and over no tile but those of `except` (an id, or a Set of ids).
  function fits(l, r, except) {
    if (!r || !isUsual(r.w, r.h) || !inside(r)) return false;
    const skip = except instanceof Set ? except : new Set(except ? [except] : []);
    return !(l && Array.isArray(l.tiles) ? l.tiles : []).some((t) => !skip.has(t.id) && overlap(t, r));
  }
  // The tiles in the way of rect (but those of `except`).
  const blockers = (l, r, except) => l.tiles.filter((t) => t.id !== except && overlap(t, r));
  // The first free place for a w×h tile in reading order (row 0 left to right, then row 1 …), or null.
  function freeSpot(l, w = NEW.w, h = NEW.h) {
    for (let y = 0; y <= ROWS - h; y++) for (let x = 0; x <= COLS - w; x++) if (fits(l, { x, y, w, h })) return { x, y };
    return null;
  }
  // The free cells (one column × one row each), in reading order.
  function freeCells(l) {
    const out = [];
    const ts = l && Array.isArray(l.tiles) ? l.tiles : [];
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (!ts.some((t) => overlap(t, { x, y, w: 1, h: 1 }))) out.push({ x, y });
    return out;
  }
  // The free place for a w×h tile nearest to `near` (its top left), or null.
  function freeNear(l, w = NEW.w, h = NEW.h, near) {
    const n = near || { x: 0, y: 0 };
    let best = null;
    let bd = Infinity;
    for (let y = 0; y <= ROWS - h; y++) {
      for (let x = 0; x <= COLS - w; x++) {
        if (!fits(l, { x, y, w, h })) continue;
        const d = Math.abs(x - n.x) + Math.abs(y - n.y) * 1.2;
        if (d < bd) { bd = d; best = { x, y }; }
      }
    }
    return best;
  }
  // The free place of a w×h tile that covers the cell c (the cell under the hand, an empty cell pressed): c its top left
  // if it fits there, else the nearest one that still covers c; null — none.
  function freeOver(l, w, h, c) {
    if (!c) return null;
    let best = null;
    let bd = Infinity;
    for (let y = c.y - h + 1; y <= c.y; y++) {
      for (let x = c.x - w + 1; x <= c.x; x++) {
        if (!fits(l, { x, y, w, h })) continue;
        const d = (c.x - x) + (c.y - y) * 1.2;
        if (d < bd) { bd = d; best = { x, y }; }
      }
    }
    return best;
  }
  function planLayout(l, op) {
    const no = (why) => ({ layout: null, why });
    if (!l || !Array.isArray(l.tiles) || !op) return no('no layout');
    const out = clone(l);
    let delta = 0;
    if (op.place != null || op.resize != null) {
      const id = op.place != null ? op.place : op.resize;
      const t = find(out, id);
      if (!t) return no(`${id}: no such tile`);
      const r = op.place != null ? { x: op.x, y: op.y, w: t.w, h: t.h } : rectOf(op.rect || {});
      if (same(r, rectOf(t))) return no('nothing to change');
      if (isFixed(t)) return no(`${id}: the corner of Lex holds no cell`);
      if (!fits(out, r, id)) {
        const b = inside(r) ? blockers(out, r, id)[0] : null;
        return no(b ? `${id}: ${b.id} is in the way` : `${id}: no such place`);
      }
      Object.assign(t, r);
    } else if (op.swap) {
      const [a, b] = op.swap.map((id) => find(out, id));
      if (!a || !b || a === b) return no('no such tiles');
      if (isFixed(a) || isFixed(b)) return no(`${isFixed(a) ? a.id : b.id}: fixed to its corner`);
      if (a.w !== b.w || a.h !== b.h) return no(`${a.id} and ${b.id} are not of one size`);
      [a.x, b.x] = [b.x, a.x];
      [a.y, b.y] = [b.y, a.y];
    } else if (op.add) {
      const n = clone(op.add);
      if (!n || !n.id || find(out, n.id)) return no('a tile twice');
      if (out.tiles.length >= MAX_TILES) return no('the board is full');
      if (isChat(n) && out.tiles.filter(isChat).length >= MAX_CHAT_TILES) return no('too many chats');
      n.w = n.w == null ? NEW.w : fitW(n.w);
      n.h = n.h == null ? NEW.h : fitH(n.h);
      const at = op.x != null && op.y != null ? { x: op.x, y: op.y } : freeSpot(out, n.w, n.h);
      if (!at || !fits(out, { x: at.x, y: at.y, w: n.w, h: n.h })) return no('no free cell');
      n.x = at.x;
      n.y = at.y;
      out.tiles.push(n);
      delta = 1;
    } else if (op.remove != null) {
      const i = out.tiles.findIndex((t) => t.id === op.remove);
      if (i < 0) return no(`${op.remove}: no such tile`);
      if (isFixed(out.tiles[i])) return no(`${op.remove}: fixed to its corner`);
      out.tiles.splice(i, 1);
      delta = -1;
    } else return no('no such change');
    const why = check(l, out, { delta });
    return why ? no(why) : { layout: out, why: '' };
  }
  const settle = (l, op) => planLayout(l, op).layout;
  // jsonb as text (Postgres writes «, » and «: »): the length the door of the server counts.
  function pgText(v) {
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v)) return `[${v.map(pgText).join(', ')}]`;
    if (typeof v === 'object') return `{${Object.keys(v).filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}: ${pgText(v[k])}`).join(', ')}}`;
    return JSON.stringify(v);
  }
  const textSize = (l) => pgText(l).length;
  // The check before a layout is written and after every change (Lex's rule: a rule broken is pinned by a check): every
  // id once, the number of tiles the one expected (`delta`: +1 a row pulled out, −1 a tile removed), every tile on whole
  // cells inside the 8 × 6, of an allowed size (no width 7, no height 5), no two over each other (a tile not drawn too: it keeps its cells),
  // the text fits the door; no tile of the corner of Lex in a cell (and, with `corner`, the corner of Lex kept). → '' when it holds,
  // else why not (one line).
  function check(before, after, opt) {
    const o = opt || {};
    if (!after || !Array.isArray(after.tiles)) return 'no layout';
    const ts = after.tiles;
    if (new Set(ts.map((t) => t.id)).size !== ts.length) return 'a tile twice';
    if (ts.length > MAX_TILES) return `${ts.length} tiles, the screen holds ${MAX_TILES}`;
    if (before && Array.isArray(before.tiles) && typeof o.delta === 'number' && ts.length !== before.tiles.length + o.delta) {
      return `${ts.length} tiles, ${before.tiles.length + o.delta} expected`;
    }
    for (const t of ts) {
      if (isFixed(t)) return `${t.id}: the corner of Lex holds no cell`;
      if (!inside(t)) return `${t.id}: off the ${COLS} × ${ROWS}`;
      if (!isUsual(t.w, t.h)) return `${t.id}: ${t.w} × ${t.h} is no allowed size (widths ${WIDTHS.join(', ')}; heights ${HEIGHTS.join(', ')})`;
    }
    // A board whose owner has the corner of Lex never loses it (the store's change: o.corner).
    if (o.corner && !lexOf(after)) return `no corner of Lex (${CORNER})`;
    for (let i = 0; i < ts.length; i++) {
      for (let j = i + 1; j < ts.length; j++) if (overlap(ts[i], ts[j])) return `${ts[i].id} over ${ts[j].id}`;
    }
    if (o.size && textSize(after) > MAX_TEXT) return `${textSize(after)} characters, the server takes ${MAX_TEXT}`;
    return '';
  }
  // The tile to the cells x, y: only onto free cells.
  const place = (l, id, x, y) => settle(l, { place: id, x, y });
  // A new size (⋯ → Size): the top left kept; no room there — the same size grown to the left or up, so that it still
  // covers the cells it stands on. null — no room for it anywhere around.
  function resize(l, id, w, h) {
    const t = l && Array.isArray(l.tiles) ? find(l, id) : null;
    if (!t || !isUsual(w, h) || (t.w === w && t.h === h)) return null;
    const dw = Math.max(0, w - t.w);
    const dh = Math.max(0, h - t.h);
    for (const [x, y] of [[t.x, t.y], [t.x - dw, t.y], [t.x, t.y - dh], [t.x - dw, t.y - dh]]) {
      const n = settle(l, { resize: id, rect: { x, y, w, h } });
      if (n) return n;
    }
    return null;
  }
  // The tile to exactly that rect (an edge or a corner dragged).
  const resizeTo = (l, id, r) => settle(l, { resize: id, rect: r });
  const swap = (l, a, b) => settle(l, { swap: [a, b] });
  // A new tile: at the cell x, y, or the first free place. null — it stands here already, or no free cell.
  function add(l, t, x, y) {
    if (!t || !t.id || !l || find(l, t.id)) return null;
    const n = clone(t);
    delete n.home;
    delete n.wide;
    return settle(l, x != null && y != null ? { add: n, x, y } : { add: n });
  }
  const append = (l, t) => add(l, t);
  const addFit = append;
  // Any tile off the board: what it showed stays in the base (Gennady, 29.11.2026: убрал блок — чат остаётся). Its cells
  // stay empty (04.12.2026).
  const remove = (l, id) => settle(l, { remove: id });
  function take(l, id) {
    const t = l && Array.isArray(l.tiles) ? find(l, id) : null;
    const next = t ? remove(l, id) : null;
    return next ? { layout: next, block: clone(t) } : null;
  }
  // One chat tile dropped on another: one tile with the chats of both (the target's place and size); the cells of the one
  // carried stay empty.
  function merge(l, fromId, toId) {
    if (fromId === toId) return null;
    const out = clone(l);
    const a = find(out, fromId);
    const b = find(out, toId);
    if (!a || !b || !isChat(a) || !isChat(b)) return null;
    const chats = members(b.chats.concat(a.chats));
    if (chats.length > MAX_MEMBERS || chats.length === b.chats.length) return null;
    b.chats = chats;
    out.tiles.splice(out.tiles.indexOf(a), 1);
    return check(l, out, { delta: -1 }) ? null : out;
  }
  function mergeRef(l, ref, toId) {
    const out = clone(l);
    const b = find(out, toId);
    const r = chatRef(ref);
    if (!b || !r || !isChat(b) || b.chats.some((c) => refKey(c) === refKey(r)) || b.chats.length >= MAX_MEMBERS) return null;
    b.chats.push(r);
    return out;
  }
  // A merged tile into one tile per chat: the first keeps its place and size, each other one 2 × 2 in the next free place.
  // Not cells enough for all of them — null (nothing is lost, nothing moves).
  function unmerge(l, id) {
    const t = l && Array.isArray(l.tiles) ? find(l, id) : null;
    if (!t || !isChat(t) || t.chats.length < 2) return null;
    let next = clone(l);
    const rest = t.chats.slice(1);
    find(next, id).chats = [t.chats[0]];
    for (const c of rest) {
      next = add(next, { id: newId('c'), x: 0, y: 0, w: NEW.w, h: NEW.h, chats: [c] });
      if (!next) return null;
    }
    return next;
  }
  // Of before: the board without holes, the view of a window of another width, a change made on it. A screen of 8 × 6 has
  // none of them: the layout is what every window shows.
  const compact = (l) => clone(l);
  const wideOf = (t) => t.w;
  const viewOf = (l) => l;
  const changeIn = (l, cols, hide, fn) => fn(l, COLS);

  // ── a layout read from the account ──
  // known — { id or kind: true | { list, rows } } — what may stand on this board.
  function knows(known, t) {
    if (!known || typeof known !== 'object') return false;
    return Object.prototype.hasOwnProperty.call(known, t.id) || (MANY_ID.test(t.id) && Object.prototype.hasOwnProperty.call(known, kindOf(t.id)));
  }
  // A tile rebuilt of what it may keep — its id, its chats or its ref, its path and the widths of its columns — or null
  // (a kind this board does not know, a chat tile with no chat). `seen` — the ids taken already.
  function bare(t, known, seen) {
    if (!t || typeof t !== 'object') return null;
    const id = String(t.id || '');
    if (!id || seen.has(id)) return null;
    const n = { id };
    if (kindOf(id) === 'chat') {
      const chats = members(t.chats).slice(0, MAX_MEMBERS);
      if (!chats.length) return null;
      n.chats = chats;
    } else if (MANY_ID.test(id)) {
      if (!knows(known, n)) return null;
      n.ref = cleanRef(t.ref);
    } else if (!knows(known, n)) return null;
    if (!n.chats && Array.isArray(t.path) && t.path.length) n.path = cleanPath(t.path);
    const split = cleanSplit(t.split);
    if (split) n.split = split;
    if (t.hide === true) n.hide = true;
    seen.add(id);
    return n;
  }
  // Tiles laid on an empty screen one by one, each at `placeOf(tile, layout)` → { x, y, w, h } or null (no room): what has
  // no room goes to `rest` (its size kept).
  // corner — the corner of Lex of the layout ({ chat? }), kept beside the tiles (`lex`); none — this board has none.
  function lay(list, placeOf, corner) {
    const out = { v: 2, cols: [], g: GRID, tiles: [] };
    if (corner) out.lex = corner;
    const rest = [];
    for (const t of list) {
      const r = placeOf(t, out);
      if (r && fits(out, r) && out.tiles.length < MAX_TILES && !(isChat(t) && out.tiles.filter(isChat).length >= MAX_CHAT_TILES)) out.tiles.push(Object.assign(t, r));
      else rest.push(t);
    }
    return { layout: out, rest };
  }
  // A layout of the screen (g: 7; g 6 and 5 of before multiplied onto it, scaled): every tile where it stands. One that
  // cannot stand so (a size that is none of the allowed: 7 → 6, 5 → 4) takes the allowed size under it at its place, else
  // the first free place at that size, else 2 × 2 in the first free place; no place — `rest`.
  // The corner of Lex, when the owner has it: { chat? } — the chat the layout keeps for it (`lex`, or the tile `lexmain` of
  // a layout of before, 04–07.12.2026, which gives its cells up), else {} — a new chat. null — this board has none. Its id
  // is taken (`seen`): no tile of it is read.
  function cornerOf(raw, list, known, seen) {
    if (!known || typeof known !== 'object' || !Object.prototype.hasOwnProperty.call(known, CORNER)) return null;
    seen.add(CORNER);
    const own = raw && raw.lex && typeof raw.lex === 'object' ? raw.lex : null;
    const t = own || (Array.isArray(list) ? list : []).find((x) => x && x.id === CORNER) || null;
    const c = t ? chatRef(t.chat) : null;
    return c ? { chat: c } : {};
  }
  function readScreen(raw, known) {
    const seen = new Set();
    const corner = cornerOf(raw, raw.tiles, known, seen);
    const tiles = [];
    for (const t of Array.isArray(raw.tiles) ? raw.tiles : []) {
      const n = bare(t, known, seen);
      if (n) tiles.push({ n, x: Number(t.x), y: Number(t.y), w: fitW(t.w), h: fitH(t.h) });
    }
    // Every tile that can stand where it stood stands there first; only then the others — a wrong one, one over another —
    // go to the first free places, so that none of them ever takes the cells of one that stood right.
    const good = (r) => inside(r) && isUsual(r.w, r.h);
    const probe = { tiles: [] };
    const first = [];
    const later = [];
    for (const r of tiles) {
      const here = { x: r.x, y: r.y, w: r.w, h: r.h };
      if (good(r) && fits(probe, here)) { probe.tiles.push(Object.assign({ id: r.n.id }, here)); first.push(r); } else later.push(r);
    }
    const order = first.concat(later);
    const at = new Map(order.map((r) => [r.n, r]));
    const res = lay(order.map((r) => r.n), (n, out) => {
      const r = at.get(n);
      const here = { x: r.x, y: r.y, w: r.w, h: r.h };
      if (fits(out, here)) return here;
      const f = freeSpot(out, r.w, r.h);
      if (f) return { x: f.x, y: f.y, w: r.w, h: r.h };
      const g = freeSpot(out, NEW.w, NEW.h);
      return g ? { x: g.x, y: g.y, w: NEW.w, h: NEW.h } : null;
    }, corner);
    // What has no cell keeps its size.
    for (const n of res.rest) { const r = at.get(n); n.w = r.w; n.h = r.h; }
    return res;
  }
  // A layout of 16 columns (g: 4 any size, g: 3 the designer's seven sizes, no g — the grid before it): every block to the
  // nearest of the four sizes of the 4 × 2 (Gennady 04.12.2026, «старые раскладки — ближайший размер»: ≤ 6 of 16 columns —
  // 1 column, else 2; ≤ 4 rows — 1 row, else 2), multiplied onto the 8 × 6 (× 2, × 3), by its old order (y, x) to the
  // first free place at that size; no room — `rest`.
  const nearW = (w) => (int(w, 1, 400, 4) <= 6 ? 1 : 2) * OLD_W;
  const nearH = (h) => (int(h, 1, 400, 4) <= 4 ? 1 : 2) * OLD_H;
  function readOld(list, known) {
    const seen = new Set();
    const corner = cornerOf(null, list, known, seen);
    const tiles = [];
    for (const t of (Array.isArray(list) ? list : []).filter((x) => x && typeof x === 'object').slice().sort((a, b) => (Number(a.y) || 0) - (Number(b.y) || 0) || (Number(a.x) || 0) - (Number(b.x) || 0))) {
      const n = bare(t, known, seen);
      if (n) tiles.push(Object.assign(n, { w: nearW(Math.max(Number(t.w) || 0, Number(t.wide) || 0)), h: nearH(t.h) }));
    }
    return layRest(tiles, corner);
  }
  // Tiles of their own sizes laid by their order to the first free places (the corner first); what has no room — `rest`.
  function layRest(tiles, corner) {
    return lay(tiles, (t, out) => { const f = freeSpot(out, t.w, t.h); return f ? { x: f.x, y: f.y, w: t.w, h: t.h } : null; }, corner);
  }
  // What a layout of the account becomes on this screen → { layout, rest }: rest — the tiles that have no cell here (the
  // owner puts them into a space of their own, «<name> 2», store's `overflow`). The default of the space when nothing is
  // stored.
  // o: { width, height } — the board on the screen (its pixels): a width of a column of before (px) becomes a share of its
  // tile by it (scaled); none — a board of 1200 × 760.
  function convert(raw, def, known, o) {
    const d = def && Array.isArray(def.tiles) ? def : { v: 2, cols: [], tiles: [] };
    const k = Object.assign({}, known || {});
    for (const id of ids(d)) if (!MANY_ID.test(id)) k[id] = k[id] || true;
    const mine = (r, seen) => {
      const s = seenOf({ seen4: seen });
      if (s.length) r.layout.seen4 = s;
      return { layout: r.layout, rest: r.rest };
    };
    if (!raw || typeof raw !== 'object') return mine(readScreen(d, k));
    // A layout of before: every id it had is «seen» — a chat the iPhone puts under that key later is new (store, `bridge`).
    // The screen 4 × 2 (g: 6) is the screen multiplied (scaled); with the corner in its bottom right cell (g: 5) too, and the
    // corner gives its cells up.
    if (Array.isArray(raw.tiles)) {
      if (raw.g === GRID) return mine(readScreen(raw, k), raw.seen4);
      if (raw.g === 6) return mine(readScreen(scaled(raw, o), k), raw.seen4);
      if (raw.g === 5) {
        const s5 = scaled(raw, o);
        const r = readScreen(s5, k);
        giveCorner(r.layout, s5.tiles.find((t) => t && t.id === CORNER));
        return mine(r, raw.seen4);
      }
      return mine(readOld(raw.tiles, k), raw.tiles.map((t) => t && t.id));
    }
    // The columns of 28.11.2026: the default of its space, its chat blocks after it.
    if (Array.isArray(raw.cols)) {
      const chats = [];
      for (const c of raw.cols) for (const b of (c && Array.isArray(c.blocks) ? c.blocks : [])) if (b && /^c[a-z0-9]{4,24}$/.test(String(b.id)) && Array.isArray(b.chats)) chats.push({ id: String(b.id), x: 99, y: 99, w: 4, h: 4, chats: b.chats });
      const base = readScreen(d, k);
      const more = readOld(chats, k);
      let out = base.layout;
      const rest = base.rest.slice();
      for (const t of more.layout.tiles.concat(more.rest).filter((x) => !isFixed(x))) { const n = add(out, Object.assign({}, t, { w: OLD_W, h: OLD_H })); if (n) out = n; else rest.push(t); }
      return { layout: out, rest };
    }
    return mine(readScreen(d, k));
  }
  const normalize = (raw, def, known, o) => convert(raw, def, known, o).layout;
  // A layout of the 4 × 2 (g 6, g 5) on the 8 × 6: every rect multiplied (x, w × 2; y, h × 3; a size of none of the four
  // — the nearest of them first, as the 4 × 2 read it), the widths of the columns of a unit (px) to shares of the tile's
  // width on this board (o: { width, height }; none — 1200 × 760). The corner of Lex of g 5 (a tile `lexmain`) too.
  function scaled(raw, o) {
    const m = metrics(o && o.width, o && o.height);
    const tiles = (Array.isArray(raw.tiles) ? raw.tiles : []).map((t) => {
      if (!t || typeof t !== 'object') return t;
      const w = int(t.w, 1, 2, 1) * OLD_W;
      const n = Object.assign({}, t, { x: Number(t.x) * OLD_W, y: Number(t.y) * OLD_H, w, h: int(t.h, 1, 2, 1) * OLD_H });
      const sp = cleanSplit(t.split, spanPx(w, m.cw));
      if (sp) n.split = sp; else delete n.split;
      return n;
    });
    return Object.assign({}, raw, { g: GRID, tiles });
  }
  // The cells the corner of a layout of before (g: 5, scaled) gives up go to the tile right above them (it grows down) or
  // right left of them (it grows to the right), when it is as wide (as high) and stays an allowed size; else they stay
  // empty (Gennady 07.12.2026: «это место отдаётся другим плиткам»).
  function giveCorner(l, c) {
    if (!c) return;
    const r = { x: Number(c.x), y: Number(c.y), w: Number(c.w), h: Number(c.h) };
    if (!inside(r) || !fits(l, r)) return;
    const up = l.tiles.find((t) => t.x === r.x && t.w === r.w && t.y + t.h === r.y && isUsual(t.w, t.h + r.h));
    if (up) { up.h += r.h; return; }
    const left = l.tiles.find((t) => t.y === r.y && t.h === r.h && t.x + t.w === r.x && isUsual(t.w + r.w, t.h));
    if (left) left.w += r.w;
  }

  // ── The board on the screen ──────────────────────────────────────────────────────────────────────────────────────
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  // «Exit full screen»: two arrows in (the same drawing as `collapse` of WcUI's menu).
  const COLLAPSE_D = 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7';
  const LEX_BTN = 44;       // the button of the folded corner of Lex (a zone of 44, В5)
  // ── the notch round the Lex button (Gennady 05.12.2026: «Пускай этот блок таким же образом окружает и с верхней стороны
  // кнопочку Lex. И заполняет во всю ширину поля.»; docs/spec/20-chat.md, «Плитка на всю доску и Lex в ней», В7.123) ──
  // The tile on the whole board fills the board; while the button stands, its outline goes round it at the bottom right,
  // GAP from it on the left and on the top: the right edge comes down to the notch and turns left (convex), goes left to
  // the button's left GAP away and turns down (concave, concentric with the button: its radius 10 + GAP), down to the
  // bottom edge (convex). The two convex corners at the notch have the button's own radius, 10 (Gennady 07.12.2026: they
  // mirror the button's top right and bottom left corners across the gap); the tile's other corners stay 18. The one
  // owner of that geometry: the tile's clip, its line and the clip of its live frame (wc-board-live.js) all take it from
  // here.
  const TILE_R = 18;                    // the radius of a tile
  const BTN_R = 10;                     // the radius of the button L (lex-section.css .lex-board-lexbtn)
  const NOTCH = LEX_BTN + GAP;          // the notch from the tile's right and bottom edges (the button + the gap)
  // notchPath(w, h, o) → the SVG path data of the outline of a tile w × h (its own pixels), o: { inset — the outline moved in
  // (the line: 0.5, a frame over the tile: 1), notch — round the button or a plain rounded rect, left / top — the box starts
  // there (in the tile's pixels; a frame under the head: its corners there are square), dx / dy — the result in the pixels of
  // a box at dx, dy of the tile }. The same outline goes round another square in another corner block (09.12.2026, the
  // bottom block of the drawer of a narrow window and of the iPhone: the gear 44 with a gap 6): o.button — the square's side
  // (LEX_BTN), o.gap — the gap round it (GAP), o.radius — the block's own corners (TILE_R), o.notchRadius — the square's
  // radius, the convex corners at the notch (BTN_R); the concave corner is notchRadius + gap, concentric with the square's.
  function notchPath(w, h, o = {}) {
    const i = Number(o.inset) || 0;
    const B = o.button != null ? Number(o.button) : LEX_BTN;
    const G = o.gap != null ? Number(o.gap) : GAP;
    const R = o.radius != null ? Number(o.radius) : TILE_R;
    const BR = o.notchRadius != null ? Number(o.notchRadius) : BTN_R;
    const dx = Number(o.dx) || 0;
    const dy = Number(o.dy) || 0;
    const n = (v) => +v.toFixed(2);
    const X = (v) => n(v - dx);
    const Y = (v) => n(v - dy);
    const l = Math.max(i, Number(o.left) || 0);
    const t = Math.max(i, Number(o.top) || 0);
    const r = w - i;
    const b = h - i;
    const cv = Math.max(0, R - i);        // a convex corner moved in is smaller, a concave one larger: the same centres
    const cn = Math.max(0, BR - i);       // the convex corners at the notch: the button's radius
    const cc = BR + G + i;                // the concave one: concentric with the button's corner
    const sqL = l > i + 0.5;
    const sqT = t > i + 0.5;
    const tl = sqL || sqT ? 0 : cv;
    const tr = sqT ? 0 : cv;
    const bl = sqL ? 0 : cv;
    // A square corner (radius 0) ends where it starts: nothing to draw.
    const arc = (rad, x, y, sweep) => (rad ? ` A ${n(rad)} ${n(rad)} 0 0 ${sweep} ${X(x)} ${Y(y)}` : '');
    let d = `M ${X(l + tl)} ${Y(t)} H ${X(r - tr)}${arc(tr, r, t + tr, 1)}`;
    if (o.notch) {
      const nx = w - (B + G) - i;
      const ny = h - (B + G) - i;
      d += ` V ${Y(ny - cn)}${arc(cn, r - cn, ny, 1)} H ${X(nx + cc)}${arc(cc, nx, ny + cc, 0)} V ${Y(b - cn)}${arc(cn, nx - cn, b, 1)}`;
    } else {
      d += ` V ${Y(b - cv)}${arc(cv, r - cv, b, 1)}`;
    }
    d += ` H ${X(l + bl)}${arc(bl, l, b - bl, 1)} V ${Y(t + tl)}${arc(tl, l + tl, t, 1)} Z`;
    return d;
  }
  // pocketPath(w, h, o) → the SVG path data of the pocket at the bottom of the drawer (09.12.2026, Gennady, canvas «Шторка»,
  // board Live-Final; STANDARD.md В7.147): the whole width w, from its flat top (y 0) to the bottom of the screen (y h); at
  // the left and the right edges its sides rise by o.rise (18) with concave corners of that radius, as a pocket whose sides
  // go up (so the path starts at y −rise). At the right edge a cutout open to the right goes round the gear: o.button (44)
  // square, its right edge o.edge (6) from the drawer's edge, its top o.rowTop (the top of the last row); o.gap (6) on its
  // left, top and bottom; the concave corners o.notchRadius + gap (16), concentric with the square's left corners; the
  // convex corners where the cutout meets the edge o.notchRadius (10). The iPhone draws the same outline (`DrawerPocket`,
  // SidebarView.swift).
  function pocketPath(w, h, o = {}) {
    const R = o.rise != null ? Number(o.rise) : TILE_R;
    const B = o.button != null ? Number(o.button) : 44;
    const G = o.gap != null ? Number(o.gap) : 6;
    const E = o.edge != null ? Number(o.edge) : 6;
    const BR = o.notchRadius != null ? Number(o.notchRadius) : BTN_R;
    const y = Number(o.rowTop) || 0;
    const n = (v) => +v.toFixed(2);
    const cc = BR + G;                     // the concave corner: concentric with the square's left corners
    const nx = w - E - B - G;              // the cutout's left side
    const top = y - G;
    const bottom = y + B + G;
    let d = `M 0 ${n(-R)} A ${R} ${R} 0 0 0 ${R} 0 H ${n(w - R)} A ${R} ${R} 0 0 0 ${n(w)} ${n(-R)}`;
    if (o.notch !== false) {
      d += ` V ${n(top - BR)} A ${BR} ${BR} 0 0 1 ${n(w - BR)} ${n(top)} H ${n(nx + cc)} A ${cc} ${cc} 0 0 0 ${n(nx)} ${n(top + cc)}`;
      d += ` V ${n(bottom - cc)} A ${cc} ${cc} 0 0 0 ${n(nx + cc)} ${n(bottom)} H ${n(w - BR)} A ${BR} ${BR} 0 0 1 ${n(w)} ${n(bottom + BR)}`;
    }
    d += ` V ${n(h)} H 0 Z`;
    return d;
  }
  function iconOf(d) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    s.appendChild(p);
    return s;
  }
  // The «+» of the button of an empty cell: 20, a line of 1.5, round ends (the canvas «Пустая клетка: кнопка в углу»).
  function plusIcon() {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', '20');
    s.setAttribute('height', '20');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', 'M12 5v14M5 12h14');
    s.appendChild(p);
    return s;
  }

  const HOLD = 420;         // ms a row is held on a touch screen before it comes out (a mouse pulls it at once, 04.12.2026)
  const LANDED_MS = 600;    // the frame of a tile just pulled out lights so long
  const BACK_MS = 200;      // the card of a row let go nowhere flies back so long
  // The zones of the hand at the borders of a tile (Gennady 04.12.2026: «зона руки у края 8, у угла 22»).
  const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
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
  // A row drawn again with the same content keeps its node (12.12.2026: the columns of a unit were drawn anew at every
  // drawing of the board — the motion check's «rerender» at each launch, and the live watcher's): what it carries for the
  // hands (`__boardRef`, `__boardPull`, … of it and of its parts) comes from the new drawing; only a row whose look changed
  // is put anew, in its place.
  const sameRow = (a, b) => !!a && !!b && a.nodeType === 1 && b.nodeType === 1 && a.outerHTML === b.outerHTML;
  function adoptOwn(from, to) {
    const take = (x, y) => { for (const k of Object.keys(x)) if (k.startsWith('__')) y[k] = x[k]; };
    take(from, to);
    const a = from.getElementsByTagName('*');
    const b = to.getElementsByTagName('*');
    if (a.length === b.length) for (let i = 0; i < a.length; i += 1) take(a[i], b[i]);
  }
  function putRows(box, nodes) {
    if (held(box)) return false;
    const was = [...box.childNodes];
    if (was.length === nodes.length && was.length && nodes.every((n, i) => sameRow(was[i], n))) {
      nodes.forEach((n, i) => adoptOwn(n, was[i]));
      return true;
    }
    // The same rows in their places stay; the rest are put anew in order.
    const out = nodes.map((n, i) => (sameRow(was[i], n) ? (adoptOwn(n, was[i]), was[i]) : n));
    if (out.some((n, i) => n === was[i])) {
      for (const x of was) if (!out.includes(x)) x.remove();
      out.forEach((n, i) => { if (box.childNodes[i] !== n) box.insertBefore(n, box.childNodes[i] || null); });
      while (box.childNodes.length > out.length) box.lastChild.remove();
      return true;
    }
    box.replaceChildren(...nodes);
    return true;
  }

  // What never starts a gesture of the tile under it: what is typed into, pressed, read and selected.
  const NO_DRAG = 'button, a, input, textarea, select, [contenteditable], [data-no-drag], .wc-thread, .wc-composer-wrap, .lex-board-tabs';
  // What is typed into: a press there makes no tile active, and Delete there is the field's (В7.97).
  const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
  // The head of a tile: the only place it is moved by (Gennady 04.12.2026: «перенос — только за шапку»).
  const HEAD = '.lex-today-head';
  // The head of an open column of a unit (a leaf, the right level, a screen): held 420 ms and moved, what it shows comes
  // out as a tile of its own; moved at once — the tile moves, as by any head.
  const HPULL = '[data-board-hpull]';
  // A button that is the press of a row or a head that can be pulled (its name): moved, it pulls; pressed — itself.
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
    const slotWords = make('span', 'lex-grid-slot-words');
    slot.appendChild(slotWords);
    let layout = { v: 2, cols: [], g: GRID, tiles: [] };
    let busy = null;          // 'drag' | 'corner' | 'carry'
    let wanted = false;
    let queued = null;
    let locked = false;       // the layout of the account not read yet: nothing can be moved (it would write the default)
    let focusId = null;
    let focusEl = null;
    let activeId = null;      // the tile a press made the active one (activate): Delete takes it off
    // The corner of Lex (07.12.2026): folded into its button L (lexBtn) on every layout, or raised over the bottom right of
    // the board as a window of 2 × 3 cells (lexUp) — a wrap of the grid with its live frame, hidden while folded (is-folded),
    // so its chat and the words in its field stay; lexDot — Lex answered while it was folded.
    let lexUp = false;
    let lexDot = false;
    let lexBtn = null;
    let wraps = new Map();
    const edgesOf = new Map();  // id → the zones of the hand at its borders
    const cells = new Map();    // 'x,y' → the empty cell
    let aimed = null;           // the cell the catalog will put its block in (aim), shown as the slot
    let m = metrics();
    // The tiles this board does not draw (their owner gave no node: a folder deleted): they keep their cells.
    const hidden = new Set();

    function measure() {
      const w = scroll.clientWidth || el.clientWidth;
      const h = scroll.clientHeight || el.clientHeight;
      if (w > 0 && h > 0 && !busy) m = metrics(w, h);
      return m;
    }
    const px = (t) => ({ left: PAD + t.x * m.sx, top: PAD + t.y * m.sy, width: t.w * m.cw + (t.w - 1) * GAP, height: t.h * m.rh + (t.h - 1) * GAP });
    // What a tile is asked to draw: its pixels, and the same told in the cells of before (cellsOf), so that every kind
    // keeps deciding by them what fits (Gennady 04.12.2026: «что рисовать — по фактическим пикселям плитки»).
    function dimsFor(width, height, cellsWH, full) {
      const v = cellsOf(width, height);
      return { w: v.w, h: v.h, key: full ? 'full' : `${v.w}x${v.h}`, wide: v.w >= 8, size: full ? 'L' : sizeOf(v.w, v.h), width: Math.round(width), height: Math.round(height), full: !!full, cols: OLD_COLS, cells: cellsWH, name: full ? 'Full screen' : sizeName(cellsWH.w, cellsWH.h) };
    }
    const dimsOf = (t) => { const p = px(t); return dimsFor(p.width, p.height, { w: t.w, h: t.h }, false); };
    // A place on the board is a transform (the compositor moves it: no layout of the page per frame); the size is the
    // width and height. Nothing on the board moves over time: a place changes at once (no tile ever crosses another).
    function put(n, t) {
      const p = px(t);
      const tr = `translate3d(${p.left}px, ${p.top}px, 0)`;
      if (n.style.transform !== tr) n.style.transform = tr;
      const w = `${p.width}px`;
      const h = `${p.height}px`;
      if (n.style.width !== w) n.style.width = w;
      if (n.style.height !== h) n.style.height = h;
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
        for (const [n, top, keep] of scrolls) {
          if (!n.isConnected || Math.abs(n.scrollTop - top) <= 1) continue;
          if (keep) keep(); else n.scrollTop = top;
        }
        if (field && field.isConnected && document.activeElement !== field) {
          try { field.focus({ preventScroll: true }); if (caret) field.setSelectionRange(caret[0], caret[1]); } catch (_) { /* gone */ }
        }
      };
    }
    // What the board puts into a wrap of its own besides the tile's node: the line round the button L of the tile in the
    // bottom right corner (notchOn; ⋯ is gone, 05.12.2026).
    const own = (x) => !!(x && x.classList && x.classList.contains('lex-board-notch-line'));
    function chrome(wrap, t, dims) {
      // A tile lit (lightUp, a landing) stays lit when the board is drawn again meanwhile; so does the mouse over its chat,
      // its outline round the button L, the corner's window on its way up or down.
      const keep = ['is-found', 'is-landed', 'is-lifting', 'is-pointed', 'has-notch'].filter((c) => wrap.classList.contains(c));
      if (t.id === activeId) keep.push('is-active');
      wrap.className = ['lex-board-block'].concat(keep).join(' ');
      wrap.dataset.id = t.id;
      wrap.dataset.size = dims.size;
      wrap.dataset.cells = `${t.w}x${t.h}`;
      if (isChat(t)) wrap.dataset.chat = '1'; else delete wrap.dataset.chat;
      // The corner of Lex: its window raised (lex-section.css .is-float), else folded into its button (.is-folded).
      if (isFixed(t)) {
        wrap.classList.toggle('is-float', lexUp);
        wrap.classList.toggle('is-folded', !lexUp);
      }
    }
    // The zones of the hand at the borders of a tile: a layer of their own over the tiles and the live chats (z-index 7,
    // the scale of wc-board-live.js), as big as the tile; only its eight zones take the pointer.
    // The tile in the bottom right corner: its zones go round the button L too (nothing to press in the notch).
    function edgesFor(t) {
      let n = edgesOf.get(t.id);
      if (!n) {
        n = make('div', 'lex-board-edges');
        n.dataset.id = t.id;
        n.setAttribute('aria-hidden', 'true');
        for (const e of EDGES) { const z = make('span', 'lex-board-edge'); z.dataset.edge = e; n.appendChild(z); }
        edgesOf.set(t.id, n);
      }
      if (n.parentNode !== grid) grid.appendChild(n);
      put(n, t);
      clipNotch(n, atCorner(t) ? px(t) : null);
      return n;
    }
    // A box of the grid at the bottom right corner (an empty cell, the zones of a tile, the slot): clipped round the button L
    // while it stands (notchPath); p — its pixels, or null — none. Written only when it changed.
    function clipNotch(n, p) {
      const k = p && lexShown() ? `${n2(p.width)}x${n2(p.height)}` : '';
      if ((n.__notch || '') === k) return;
      n.__notch = k;
      n.style.clipPath = k ? `path('${notchPath(p.width, p.height, { notch: true })}')` : '';
    }
    const n2 = (v) => Math.round(v * 100) / 100;
    // The tile of the grid whose bottom right corner is the board's (В7.123, 07.12.2026): its clip and its line (an SVG: a
    // border cannot follow the notch) go round the button L, as the tile on the whole board does (paintNotch); its frame
    // over it takes the same outline (wc-board-live.js, .has-notch). The others — their own rounded frame (::before).
    function notchOn(wrap, t) {
      const p = t && lexShown() ? px(t) : null;
      const k = p ? `${n2(p.width)}x${n2(p.height)}` : '';
      if ((wrap.__notch || '') === k) return;
      wrap.__notch = k;
      wrap.classList.toggle('has-notch', !!p);
      if (!p) {
        wrap.style.clipPath = '';
        if (wrap.__line) { wrap.__line.parentNode.remove(); wrap.__line = null; }
        return;
      }
      if (!wrap.__line) wrap.__line = notchLine(wrap);
      wrap.style.clipPath = `path('${notchPath(p.width, p.height, { notch: true })}')`;
      wrap.__line.setAttribute('d', notchPath(p.width, p.height, { inset: 0.5, notch: true }));
    }
    // The line of a tile's outline round the button: an SVG over the tile, its path written by notchOn / paintNotch.
    function notchLine(wrap) {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      line.setAttribute('class', 'lex-board-notch-line');
      line.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      line.appendChild(path);
      wrap.appendChild(line);
      return path;
    }
    // The empty cells (Gennady 05.12.2026, the board «Пустая клетка: кнопка в углу»): a still grid of faint dots that
    // takes no press, one column × one row each. In its top-left corner — the button «Add block here» (a zone of 44 at 6
    // from the cell's edges, a face of 42 with a «+» of 20) when a new block (2 × 2) fits over that cell (Gennady
    // 07.12.2026): seen with the mouse in the cell, in focus and always on a touch screen (lex-section.css); a press — the
    // catalog aimed at the place of that 2 × 2 (o.addAt: its top left). The menu stands under the face (ADD_BUTTON).
    function paintCells() {
      const next = new Set();
      if (o.addAt) {
        for (const c of freeCells(layout)) {
          const k = `${c.x},${c.y}`;
          next.add(k);
          let n = cells.get(k);
          if (!n) {
            n = make('div', 'lex-grid-cell');
            const b = make('button', 'lex-grid-add');
            b.type = 'button';
            b.setAttribute('aria-label', 'Add block here');
            b.setAttribute('aria-haspopup', 'menu');
            b.setAttribute('aria-expanded', 'false');
            const face = make('span', 'lex-grid-add-face');
            face.appendChild(plusIcon());
            b.appendChild(face);
            b.addEventListener('click', () => { const a = n.__at; if (!busy && !locked && a) o.addAt({ x: a.x, y: a.y }); });
            n.appendChild(b);
            cells.set(k, n);
          }
          // Where a 2 × 2 over this cell would stand (its top left), or none: no button.
          const at = freeOver(layout, NEW.w, NEW.h, c);
          n.__at = at;
          const btn = n.firstChild;
          if (btn && btn.hidden !== !at) btn.hidden = !at;
          if (n.parentNode !== grid) grid.insertBefore(n, grid.firstChild);
          const r = { x: c.x, y: c.y, w: 1, h: 1 };
          put(n, r);
          clipNotch(n, atCorner(r) ? px(r) : null);
        }
      }
      for (const [k, n] of cells) if (!next.has(k)) { n.remove(); cells.delete(k); }
      markAim();
    }
    // The cell of the open catalog: its button stays seen and pressed while the menu is open, from whichever entry it came
    // (the cell, ⋯ «Add block», the empty space, «New space»), and the cell stands over its slot (lex-section.css).
    function markAim() {
      const k = aimed && !busy ? `${aimed.x},${aimed.y}` : '';
      for (const [key, n] of cells) {
        const on = key === k;
        if (n.classList.contains('is-aimed') !== on) {
          n.classList.toggle('is-aimed', on);
          const b = n.firstChild;
          if (b) b.setAttribute('aria-expanded', on ? 'true' : 'false');
        }
      }
    }
    // The whole board: every tile asked for its node (the owner gives the same node when nothing of it changed — the
    // wrap then stays as it is), every tile to its place.
    // The board has no size yet (not on the screen, or its place not laid out): nothing is placed — tiles placed by the
    // cells of a board of another size stood there for the first frames and went 200–380 px when it got its own (12.12.2026,
    // the launch: the motion check's boot-new-version); the first size it gets paints it (the ResizeObserver below).
    let unsized = false;
    function paint() {
      if (typeof global.ResizeObserver === 'function' && !(scroll.clientWidth || el.clientWidth)) { unsized = true; return; }
      measure();
      const restore = keepState();
      const next = new Map();
      const nodes = [];
      const fullNode = focusId && focusEl && wraps.has(focusId) && !hidden.has(focusId) && find(layout, focusId) ? focusNode() : null;
      if (focusId && focusEl && !fullNode && !hidden.has(focusId) && wraps.has(focusId)) focusId = null;
      for (const t of layout.tiles) {
        // The tile that stands on the whole board is drawn there (paintFocus), not in its cells too.
        if (fullNode && t.id === focusId) { nodes.push([t.id, null]); continue; }
        const node = o.render(t.id, dimsOf(t), t);
        if (!node) { hidden.add(t.id); continue; }
        hidden.delete(t.id);
        nodes.push([t.id, node]);
      }
      for (const id of [...hidden]) if (!find(layout, id)) hidden.delete(id);
      // The corner of Lex: a window of 2 × 3, raised or folded — not drawn while its chat stands as a tile here (lexTile:
      // the button lights that tile, no second frame of the same chat).
      const lc = lexBlock();
      const lcNode = lc ? o.render(CORNER, cornerDims(), lc) : null;
      if (lcNode) nodes.push([CORNER, lcNode]);
      const drawn = new Set();
      for (const [id, node] of nodes) {
        const t = id === CORNER ? lc : find(layout, id);
        if (!t) continue;
        const dims = id === CORNER ? cornerDims() : dimsOf(t);
        let wrap = wraps.get(t.id);
        if (!node) {
          // On the whole board now: its cells keep what they hold.
        } else if (wrap && wrap.firstChild === node) {
          for (const x of [...wrap.children]) if (x !== node && !own(x)) x.remove();
        } else if (wrap && held(wrap.firstChild)) {
          // The tile under a press is drawn anew once the press ends.
        } else {
          if (!wrap) wrap = make('div', 'lex-board-block');
          for (const x of [...wrap.children]) if (!own(x)) x.remove();
          wrap.insertBefore(node, wrap.firstChild);
        }
        chrome(wrap, t, dims);
        next.set(t.id, wrap);
        if (wrap.parentNode !== grid) grid.appendChild(wrap);
        if (id === CORNER) { putFloat(wrap); continue; }
        put(wrap, t);
        notchOn(wrap, node && atCorner(t) ? t : null);
        edgesFor(t);
        drawn.add(t.id);
      }
      for (const [id, w] of wraps) if (!next.has(id) && w.parentNode === grid) w.remove();
      for (const [id, n] of edgesOf) if (!drawn.has(id)) { n.remove(); edgesOf.delete(id); }
      wraps = next;
      // Its chat pulled out onto the board (or its window gone): only the button stands.
      if (lexUp && !wraps.has(CORNER)) { lexUp = false; el.classList.remove('has-lex-up'); }
      if (activeId && !wraps.has(activeId)) activeId = null;
      paintCells();
      if (aimed && !busy) showAim();
      paintFocus(fullNode);
      restore();
    }
    function focusNode() {
      // The whole board, GAP in on every side; the Lex button stands in the tile's notch (notchPath), not in a column.
      const height = Math.max(200, el.clientHeight - 2 * GAP);
      const width = el.clientWidth - 2 * GAP;
      fullW = width;
      fullH = height;
      return o.render(focusId, dimsFor(width, height, { w: COLS, h: ROWS }, true), find(layout, focusId));
    }
    let fullW = 0;            // the size of the tile on the whole board, as its node was asked for (focusNode)
    let fullH = 0;
    // given — its node when the drawing of the board asked for it already. Its outline follows at once (paintNotch).
    function paintFocus(given) {
      paintFull(given);
      paintNotch();
    }
    function paintFull(given) {
      el.classList.toggle('has-focus', !!focusId);
      paintLex();
      if (!focusId) { if (focusEl) { focusEl.remove(); focusEl = null; } return; }
      const t = find(layout, focusId);
      if (!t) { focusId = null; paintFocus(); return; }
      const node = given || focusNode();
      if (!node) { focusId = null; paintFocus(); return; }
      // A row under a press stays where it is: the tile is drawn anew once the press ends (held).
      if (focusEl && focusEl.firstChild && focusEl.firstChild.dataset.id === focusId && held(focusEl.firstChild)) return;
      // The same node, standing there already: nothing to move.
      if (focusEl && focusEl.firstChild && focusEl.firstChild.dataset.id === focusId && focusEl.firstChild.firstChild === node) return;
      if (!focusEl) focusEl = make('div', 'lex-board-focus');
      const wrap = make('div', 'lex-board-block is-full');
      wrap.dataset.id = focusId;
      wrap.dataset.size = 'L';
      wrap.dataset.cells = 'full';
      wrap.appendChild(node);
      // On the right of its head: the exit button (В7.122). Its line: the outline of the tile, round the Lex button while it stands (::before cannot follow the notch).
      wrap.__line = notchLine(wrap);
      const exit = make('button', 'wc-icon-btn lex-board-exit');
      exit.type = 'button';
      exit.title = 'Exit full screen';
      exit.setAttribute('aria-label', 'Exit full screen');
      exit.appendChild(iconOf(COLLAPSE_D));
      exit.addEventListener('click', (e) => { e.stopPropagation(); unfocus(); });
      wrap.appendChild(exit);
      focusEl.replaceChildren(wrap);
      if (!focusEl.parentNode) el.appendChild(focusEl);
    }
    // The outline of the tile on the whole board (notchPath): its clip and its line, written only when its size or the
    // button changed (a resize, the panel from outside, the button shown or gone) — a write of its style wakes the layer
    // of the live frames, which takes the same outline for the frame over the tile.
    function paintNotch() {
      const wrap = focusEl && focusEl.firstChild;
      if (!wrap || !wrap.__line) return;
      const w = Math.round(fullW);
      const h = Math.round(fullH);
      if (!(w > 0 && h > 0)) return;
      const cut = lexShown();
      const key = `${w}x${h}${cut ? ' notch' : ''}`;
      if (wrap.__notch === key) return;
      wrap.__notch = key;
      wrap.classList.toggle('has-notch', cut);
      wrap.style.clipPath = `path('${notchPath(w, h, { notch: cut })}')`;
      wrap.__line.setAttribute('d', notchPath(w, h, { inset: 0.5, notch: cut }));
    }
    // ── the corner of Lex: the button L, its window ──
    const cornerTile = () => lexOf(layout);
    // The tile of the grid that holds the corner's chat (pulled out of it, or from a list): L lights it.
    const lexTile = () => { const t = lexTileOf(layout); return t && !hidden.has(t.id) ? t : null; };
    // The corner as the board draws it — a window of 2 × 3 (a cell of the 4 × 2 of before) — or null: none on this board,
    // or its chat stands as a tile.
    const lexBlock = () => { const c = cornerTile(); return c && !lexTile() ? Object.assign(c, { w: LEX_WIN.w, h: LEX_WIN.h }) : null; };
    const cornerDims = () => dimsFor(spanPx(LEX_WIN.w, m.cw), spanPx(LEX_WIN.h, m.rh), { w: LEX_WIN.w, h: LEX_WIN.h }, false);
    // The button stands on every board that has the corner of Lex, at every layout (07.12.2026).
    const lexShown = () => !!cornerTile();
    // Its window: 2 × 3, anchored at the bottom right of the board just above the button (GAP over it) — a window of its
    // own over the board, the tile under it seen round it; no notch of its own. Its place is its left and top.
    function putFloat(n) {
      const W = scroll.clientWidth || el.clientWidth;
      const H = scroll.clientHeight || el.clientHeight;
      const fw = spanPx(LEX_WIN.w, m.cw);
      const fh = spanPx(LEX_WIN.h, m.rh);
      const x = `${W - PAD - fw}px`;
      const y = `${H - PAD - LEX_BTN - GAP - fh}px`;
      if (n.style.transform) n.style.transform = '';
      if (n.style.left !== x) n.style.left = x;
      if (n.style.top !== y) n.style.top = y;
      const w = `${fw}px`;
      const h = `${fh}px`;
      if (n.style.width !== w) n.style.width = w;
      if (n.style.height !== h) n.style.height = h;
    }
    // Raised it grows out of the button L (Gennady 09.12.2026: «раскрывается плавно, вырастая из кнопки L», as the launchers
    // of chat do; it stood at once 07.12–09.12.2026), folded it goes at once.
    function moveLex(wrap, on) {
      putFloat(wrap);
      wrap.classList.toggle('is-float', !!on);
      wrap.classList.toggle('is-folded', !on);
    }
    // Called by every paint: it writes only what changed (a write of class or hidden, even the same, wakes the layer of the
    // live frames — wc-board-live.js — to measure every frame again).
    function paintLex() {
      const on = lexShown();
      if (!on) {
        if (lexUp) raiseLex(false, true);
        lexDot = false;
        if (lexBtn && lexBtn.parentNode) lexBtn.remove();
        if (el.classList.contains('has-lexbtn')) el.classList.remove('has-lexbtn');
        return;
      }
      if (!lexBtn) {
        lexBtn = make('button', 'lex-board-lexbtn');
        lexBtn.type = 'button';
        lexBtn.title = 'Lex';
        lexBtn.setAttribute('aria-label', 'Lex');
        const mark = global.LexBrandMark && typeof global.LexBrandMark.svgMarkup === 'function' ? global.LexBrandMark.svgMarkup(28) : '';
        if (mark) lexBtn.insertAdjacentHTML('beforeend', mark); else lexBtn.textContent = 'L';
        // The dot of the unread (В7.48): Lex answered while it was folded.
        const dot = make('span', 'lex-section-count is-dot');
        dot.setAttribute('aria-label', 'Lex answered');
        lexBtn.appendChild(dot);
        lexBtn.addEventListener('click', (e) => { e.stopPropagation(); if (!lexUp && showLexTile()) return; raiseLex(!lexUp); });
      }
      const ex = lexUp ? 'true' : 'false';
      if (lexBtn.getAttribute('aria-expanded') !== ex) lexBtn.setAttribute('aria-expanded', ex);
      if (lexBtn.lastChild.hidden !== !lexDot) lexBtn.lastChild.hidden = !lexDot;
      if (!el.classList.contains('has-lexbtn')) el.classList.add('has-lexbtn');
      if (lexBtn.parentNode !== el) el.appendChild(lexBtn);
    }
    // Raised: the corner's wrap of the grid stands over the bottom right of the board (over the tile on the whole board
    // too: visible in the hidden grid), its frame follows it there (wc-board-live.js follows its place) — nothing is drawn
    // anew, no frame moves in the page or loads again. Folded: hidden, only the button is drawn. quiet — no keys moved
    // (leaving the board).
    // The motion of the window of Lex (ios/Lex/STANDARD.md, В6): it grows out of the button — scale 0.6 → 1 and opacity
    // 0 → 1 from the middle of the button, 200 ms ease-out; raised already, a new thing in it comes by a dissolve of 120 ms.
    // Only transform and opacity (the compositor). The live frame of its chat is in a layer of its own (wc-board-live.js):
    // html.lex-corner-moves makes the layer follow the window in every frame of it and take its opacity. Less motion asked
    // — at once, nothing moves.
    const GROW_MS = 200;
    const SWAP_MS = 120;
    const EASE_OUT = 'cubic-bezier(0.2, 0, 0, 1)';
    const lessMotion = () => !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    let moving = 0;
    function lexMoves(anim) {
      const de = document.documentElement;
      moving += 1;
      de.classList.add('lex-corner-moves');
      const end = () => { moving -= 1; if (!moving) de.classList.remove('lex-corner-moves'); };
      anim.finished.then(end, end);
    }
    function growLex(wrap) {
      if (!wrap || typeof wrap.animate !== 'function' || lessMotion() || !lexBtn) return;
      const w = wrap.getBoundingClientRect();
      const b = lexBtn.getBoundingClientRect();
      if (!w.width || !b.width) return;
      wrap.style.transformOrigin = `${Math.round(b.left + b.width / 2 - w.left)}px ${Math.round(b.top + b.height / 2 - w.top)}px`;
      const a = wrap.animate([{ transform: 'scale(0.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: GROW_MS, easing: EASE_OUT });
      const done = () => { if (wrap.style.transformOrigin) wrap.style.transformOrigin = ''; };
      a.finished.then(done, done);
      lexMoves(a);
    }
    // A new thing in the raised window (wc-board-corner.js): its content dissolves in, the window stays.
    function swapLex() {
      const wrap = wraps.get(CORNER) || null;
      if (!lexUp || !wrap || lessMotion()) return false;
      // Its content is the first child of the wrap (paint: the node of the tile), the rest is the wrap's own.
      const el = wrap.firstElementChild || wrap;
      if (typeof el.animate !== 'function') return false;
      lexMoves(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SWAP_MS, easing: 'ease-out' }));
      return true;
    }
    function raiseLex(on, quiet) {
      on = !!on && lexShown();
      if (on && showLexTile()) return false;
      if (on === lexUp) return false;
      const c = cornerTile();
      const wrap = wraps.get(CORNER) || null;
      // The keys in the corner: in its wrap, or in its frame (the frame over its wrap).
      const ae = document.activeElement;
      const wr = wrap && wrap.getBoundingClientRect();
      const fr = ae && ae.tagName === 'IFRAME' ? ae.getBoundingClientRect() : null;
      const had = !!(wrap && ae && (wrap.contains(ae) || (fr && wr && fr.left >= wr.left - 1 && fr.right <= wr.right + 1 && fr.top >= wr.top - 1 && fr.bottom <= wr.bottom + 1)));
      moved();
      lexUp = on;
      if (on) lexDot = false;
      el.classList.toggle('has-lex-up', on);
      if (wrap) moveLex(wrap, on);
      if (on && wrap && !quiet) growLex(wrap);
      if (lexBtn) { lexBtn.setAttribute('aria-expanded', on ? 'true' : 'false'); lexBtn.lastChild.hidden = !lexDot; }
      if (on && o.lexRaised) o.lexRaised(c.id);
      // Folded: what came into it from outside goes (wc-board-corner.js clear) — L raises the chat of Lex again.
      if (!on && o.lexFolded) o.lexFolded(c.id);
      // Folded with the keys in it: they come back to the button (a hidden frame would keep them, Escape lost there).
      if (!on && !quiet && had && lexBtn && lexBtn.isConnected) { try { lexBtn.focus({ preventScroll: true }); } catch (_) { /* gone */ } }
      return true;
    }
    // L pressed while the corner's chat stands as a tile of this board: that tile is lit and takes the cursor (its tab
    // picked) — no second frame of the same chat. A tile hidden under the one on the whole board: the board comes back
    // first. → true when there is such a tile.
    function showLexTile() {
      const t = lexTile();
      if (!t) return false;
      if (focusId && focusId !== t.id) unfocus();
      if (!focusId) lightUp(t.id);
      const c = cornerTile();
      if (o.lexRaised) o.lexRaised(t.id, c && c.chat ? clone(c.chat) : null);
      return true;
    }
    // still — no animation (a board just put on the screen: measured only now). Nothing on the board animates its place
    // any more; the class stays for the owners that ask for it.
    function refresh(still) {
      if (busy) { wanted = true; return; }
      if (still) grid.classList.add('is-still-anim');
      paint();
    }
    // The first drawing of a layout (a board shown, a space switched to).
    function setLayout(l, still) {
      if (busy) { queued = clone(l); return; }
      layout = clone(l);
      paint();
    }
    // The end of a gesture: the board changes once, here — if the check holds; else nothing is written and the board stands
    // as it stood before the gesture. pull — what was pulled out (its `from`: the unit it left goes to the level above in
    // the same change, one step of undo).
    function done(next, label, delta, pull) {
      busy = null;
      let changed = !!next && !same(next, layout);
      if (changed) {
        const why = check(layout, next, { delta });
        if (why) { console.warn(`[board] ${label || 'change'} not made: ${why}`); changed = false; }
      }
      if (changed) layout = clone(next);
      else if (queued) layout = queued;
      queued = null;
      wanted = false;
      paint();
      if (changed && o.onChange) o.onChange(clone(layout), label, delta, pull || null);
      return changed;
    }
    // The board follows its size: the cells follow the window (Gennady 04.12.2026: «окно больше — клетки больше»).
    if (typeof global.ResizeObserver === 'function') {
      let was = '';
      let raf = 0;
      new global.ResizeObserver(() => {
        const k = `${scroll.clientWidth}x${scroll.clientHeight}`;
        if ((k === was && !unsized) || !scroll.clientWidth) return;
        const first = !was || unsized;
        unsized = false;
        was = k;
        const go = () => { raf = 0; if (busy) { wanted = true; return; } paint(); };
        if (first) { go(); return; }
        if (!raf) raf = global.requestAnimationFrame ? global.requestAnimationFrame(go) : (go(), 0);
      }).observe(scroll);
    }

    // ── the cells under the pointer ──
    const gridXY = (clientX, clientY) => { const r = grid.getBoundingClientRect(); return { X: clientX - r.left - PAD, Y: clientY - r.top - PAD }; };
    // The top left cell of a w×h tile held at ox, oy of it, the hand at clientX, clientY.
    function cellAt(clientX, clientY, w, h, ox, oy) {
      const { X, Y } = gridXY(clientX - ox, clientY - oy);
      return { x: int(Math.round(X / m.sx), 0, COLS - w, 0), y: int(Math.round(Y / m.sy), 0, ROWS - h, 0) };
    }
    // The cell the hand is over (not the gap between cells), or null.
    function cellUnder(clientX, clientY) {
      const { X, Y } = gridXY(clientX, clientY);
      const x = Math.floor(X / m.sx);
      const y = Math.floor(Y / m.sy);
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS || X - x * m.sx > m.cw || Y - y * m.sy > m.rh) return null;
      return { x, y };
    }
    function showSlot(r, words) {
      if (slot.parentNode !== grid) grid.appendChild(slot);
      slotWords.textContent = words || '';
      slot.classList.toggle('has-words', !!words);
      put(slot, r);
      clipNotch(slot, atCorner(r) ? px(r) : null);
    }
    const hideSlot = () => { slot.remove(); slotWords.textContent = ''; };
    // The catalog's place (aim, its top left): where its block (2 × 2) will stand.
    function showAim() { const r = aimed ? { x: aimed.x, y: aimed.y, w: NEW.w, h: NEW.h } : null; if (r && fits(layout, r)) showSlot(r); else hideSlot(); }
    function clearMarks() {
      if (o.outside && o.outside.clear) o.outside.clear();
      grid.querySelectorAll('.lex-board-block.is-merge, .lex-board-block.is-drop, .lex-board-block.is-swap').forEach((b) => b.classList.remove('is-merge', 'is-drop', 'is-swap'));
    }
    // The name of a tile («Blocked by …»): the owner's word, else the title its head shows.
    function nameOf(id) {
      try { const n = o.nameOf ? o.nameOf(id) : ''; if (n) return n; } catch (_) { /* the owner's */ }
      const w = wraps.get(id);
      const h = w && w.querySelector('.lex-today-title, .lex-profi-person-name, .wc-tab, h3');
      return (h && h.textContent.trim()) || (w && w.querySelector('.lex-today') && w.querySelector('.lex-today').getAttribute('aria-label')) || 'a block';
    }
    // One gesture of the board (a move, an edge, a pull, a carry) from its press to its end. While it lasts no text is
    // selected anywhere on the page; the pointer is captured once the gesture is on; and it always ends. A release, and a
    // move with no button down (the release came outside the window, unseen), call `end(event)`. A cancel of the pointer,
    // Escape or the page going hidden call `end(null)`: nothing changes. A blur and a lost capture end nothing. While it lasts
    // (html.lex-board-press from the press, html.lex-board-gesture once it is on) the live chats of the tiles stay live and
    // only take no pointer (wc-board-live.js).
    function gesture(e, end) {
      const root = document.documentElement;
      const pid = e.pointerId;
      let hold = null;
      let over = false;
      const clearSel = () => { try { const s = global.getSelection && global.getSelection(); if (s && s.rangeCount) s.removeAllRanges(); } catch (_) { /* none */ } };
      const noSel = (ev) => ev.preventDefault();
      const quit = () => { if (!over) end(null); };
      const gone = () => { if (document.hidden) quit(); };
      // A blur of the window and a lost capture of the pointer end nothing (as dnd-kit's pointer sensor): the listeners
      // of the window still get the moves and the release (the frames of the chats take no pointer during a press), and
      // a release the window did not see comes as `unseen`. What the board shows under the hand is what the hand puts
      // down (Gennady 07.12.2026: «фон появился в новом окне — значит, там должно зафиксироваться»). Before, either took
      // the tile back with its slot shown — in the Mac app two or three times a move. A frame of this page taking the
      // focus: the board takes it back (Escape stays with the gesture).
      const blurred = () => {
        let mine = false;
        try { mine = document.hasFocus() && !!document.activeElement && document.activeElement.tagName === 'IFRAME'; } catch (_) { mine = false; }
        if (!mine) return;
        try { el.focus({ preventScroll: true }); } catch (_) { /* not focusable */ }
      };
      const unseen = (ev) => { if (!over && ev.pointerId === pid && ev.buttons === 0) end(ev); };
      const esc = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); quit(); } };
      // The press alone: only the frames of the chats stop taking the pointer (html.lex-board-press — a rule that names
      // them, so nothing else on the page is styled anew). The gesture's own class, whose rules name every element of the
      // page (no selection, the cursor of an edge), stands only once the gesture is really on (`capture`): put at every
      // press, it had the whole page styled anew twice a click — at the press and at the release — and every change of
      // the page in between laid out by force (wc-board-live.js sync). Live, 05.12.2026: 426 ms a press on a chat, 792
      // the longest, the old chat standing all that time.
      root.classList.add('lex-board-press');
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      try { el.focus({ preventScroll: true }); } catch (_) { /* not focusable */ }
      clearSel();
      document.addEventListener('selectstart', noSel, true);
      document.addEventListener('dragstart', noSel, true);
      document.addEventListener('keydown', esc, true);
      global.addEventListener('blur', blurred);
      document.addEventListener('visibilitychange', gone);
      global.addEventListener('pointermove', unseen, true);
      return {
        capture(node) {
          if (over || !node || hold) return;
          root.classList.add('lex-board-gesture');
          try { node.setPointerCapture(pid); hold = node; } catch (_) { /* a pointer already up */ }
        },
        stop() {
          if (over) return;
          over = true;
          root.classList.remove('lex-board-press', 'lex-board-gesture');
          document.removeEventListener('selectstart', noSel, true);
          document.removeEventListener('dragstart', noSel, true);
          document.removeEventListener('keydown', esc, true);
          global.removeEventListener('blur', blurred);
          document.removeEventListener('visibilitychange', gone);
          global.removeEventListener('pointermove', unseen, true);
          // The capture is let go by the browser when the button comes up (released while it is still down, WebKit sends
          // the next click to the node that held it).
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

    // ── move a tile by its head, or pull a row of a list out ──
    let drag = null;
    let frame = 0;
    // The card under the hand: the tile carried (its size, its head) or the row pulled (its face, name and line).
    function follow() {
      frame = 0;
      if (!drag || !drag.on || !drag.card) return;
      drag.card.style.transform = `translate3d(${Math.round(drag.cx - drag.ox)}px, ${Math.round(drag.cy - drag.oy)}px, 0)`;
    }
    // The tile under the point, as the layout stands (the board never moves under the hand). → { t, rx, ry } — the point
    // inside it, 0…1 — or null.
    function tileAt(x, y, l) {
      const { X, Y } = gridXY(x, y);
      for (const t of l.tiles) {
        if (t.id === drag.id || hidden.has(t.id)) continue;
        const p = px(t);
        const L = p.left - PAD;
        const T = p.top - PAD;
        if (X >= L && X < L + p.width && Y >= T && Y < T + p.height) return { t, rx: (X - L) / p.width, ry: (Y - T) / p.height };
      }
      return null;
    }
    // A chat (the tile carried, or a row pulled out) can join that tile.
    function canMerge(target) {
      if (!target || !isChat(target) || target.id === drag.from) return false;
      if (drag.kind === 'row') return !!drag.ref && !!mergeRef(drag.base, drag.ref, target.id);
      const a = find(drag.base, drag.id);
      if (!a || !isChat(a)) return false;
      const n = members(target.chats.concat(a.chats)).length;
      return n <= MAX_MEMBERS && n > target.chats.length;
    }
    // The chat carried: a row or a head pulled out, or a chat tile of one chat moved.
    function carriedChat() {
      if (drag.kind === 'row') return drag.ref || null;
      const a = find(drag.base, drag.id);
      return a && isChat(a) && a.chats.length === 1 ? a.chats[0] : null;
    }
    // A unit that holds the chat carried (o.dockable): let go over its middle, the chat opens there.
    function canDock(target) {
      if (!target || isChat(target) || !o.dockable || target.id === drag.from) return false;
      const ref = carriedChat();
      if (!ref) return false;
      try { return !!o.dockable(target.id, ref); } catch (_) { return false; }
    }
    // Where the thing in the hand would land: another space in the rail, into a chat tile (merge), a unit (dock), the
    // place of a tile of its size (swap), free cells (cell) — or nowhere (none: let go, it goes back).
    function aim(x, y) {
      clearMarks();
      // The conversation of the corner of Lex lands on a free cell only (Gennady 04.12.2026): anywhere else it stays there.
      // Its window over the cell does not count: the cell under it is what is free or taken.
      if (drag.corner) {
        const c = scroll.contains(document.elementFromPoint(x, y)) && !tileAt(x, y, drag.base) ? cellUnder(x, y) : null;
        landOver(c);
        return;
      }
      const all = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [document.elementFromPoint(x, y)];
      const t = all.find((n) => n && !(drag.card && drag.card.contains(n))) || null;
      const me = drag.kind === 'row' ? drag.block : find(drag.base, drag.id);
      // The left edge of the window asks the rail too (it slides out there).
      if (!t || !scroll.contains(t) || (o.outside && x <= 4)) {
        hideSlot();
        const key = o.outside ? o.outside.over(x, y, t, drag.kind, { w: me.w, h: me.h }) : null;
        drag.drop = key ? { kind: 'out', key } : { kind: 'none' };
        return;
      }
      const over = tileAt(x, y, drag.base);
      if (over) {
        const mid = over.rx > 0.25 && over.rx < 0.75 && over.ry > 0.3 && over.ry < 0.8;
        const chat = carriedChat();
        const what = drag.pull || (chat ? { ref: chat } : {});
        const joinable = canMerge(over.t);
        const into = landingOf(what, { merge: joinable, dock: mid && !joinable && canDock(over.t), list: false, row: drag.kind === 'row' }, mid);
        const w = wraps.get(over.t.id);
        hideSlot();
        if (into === 'merge' || into === 'dock') {
          if (w) w.classList.add('is-merge');
          drag.drop = { kind: into, target: over.t.id };
          return;
        }
        // A tile of the same size: they change places (a row pulled out swaps with nothing).
        if (drag.kind === 'block' && over.t.w === me.w && over.t.h === me.h && !isFixed(over.t)) {
          if (w) w.classList.add('is-swap');
          drag.drop = { kind: 'swap', target: over.t.id };
          return;
        }
        drag.drop = { kind: 'none' };
        return;
      }
      if (drag.kind === 'row') {
        landOver(cellUnder(x, y));
        return;
      }
      const c = cellAt(x, y, me.w, me.h, drag.ox, drag.oy);
      const next = c.x === me.x && c.y === me.y ? null : place(drag.base, drag.id, c.x, c.y);
      if (next) { showSlot({ x: c.x, y: c.y, w: me.w, h: me.h }); drag.drop = { kind: 'cell', layout: next }; } else { hideSlot(); drag.drop = { kind: 'none' }; }
    }
    // A thing pulled out lands over the free cell under the hand: its tile (2 × 2) at the place that covers that cell
    // (freeOver), the slot shows it; none — nowhere.
    function landOver(c) {
      const b = drag.block;
      const at = c && b ? freeOver(drag.base, b.w || NEW.w, b.h || NEW.h, c) : null;
      const next = at ? add(drag.base, b, at.x, at.y) : null;
      if (next) { showSlot({ x: at.x, y: at.y, w: b.w || NEW.w, h: b.h || NEW.h }, 'Release to place here'); drag.drop = { kind: 'cell', layout: next }; } else { hideSlot(); drag.drop = { kind: 'none' }; }
    }
    // The tile carried: a card of its size with its head under the hand (no copy of a live chat or document — the head
    // says what it is), its place pales.
    function tileCard(wrap, t) {
      const p = px(t);
      const card = make('div', 'lex-board-ghost is-tile');
      card.setAttribute('aria-hidden', 'true');
      card.style.width = `${Math.round(p.width)}px`;
      card.style.height = `${Math.round(p.height)}px`;
      const head = wrap.querySelector(HEAD);
      if (head) {
        const h = head.cloneNode(true);
        h.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
        h.removeAttribute('id');
        card.appendChild(h);
      }
      return card;
    }
    // The row pulled: a card with its face, its name and its line (the designer's «полупрозрачная карточка»).
    function rowCard(src) {
      const card = make('div', 'lex-board-ghost is-row');
      card.setAttribute('aria-hidden', 'true');
      const face = src && src.querySelector('.lex-avatar, .lex-face, .lex-section-face');
      if (face) card.appendChild(face.cloneNode(true));
      const words = make('div', 'lex-board-ghost-words');
      const name = src && src.querySelector('.lex-section-row-title, .lex-today-title, .lex-profi-person-name, .lex-board-tab-name');
      words.appendChild(make('span', 'lex-board-ghost-name', ((name && name.textContent) || (src && src.textContent) || '').replace(/\s+/g, ' ').trim().slice(0, 80)));
      const line = src && src.querySelector('.lex-section-row-subline, .lex-section-row-sub');
      if (line && line.textContent.trim()) words.appendChild(make('span', 'lex-board-ghost-line', line.textContent.replace(/\s+/g, ' ').trim().slice(0, 120)));
      card.appendChild(words);
      return card;
    }
    function beginMove() {
      freeRows(true);
      drag.on = true;
      clearTimeout(drag.timer);
      busy = 'drag';
      const t = find(drag.base, drag.id);
      const wrap = wraps.get(drag.id);
      if (wrap) wrap.classList.add('is-lifting');
      el.classList.add('is-dragging');
      try { const s = global.getSelection && global.getSelection(); if (s) s.removeAllRanges(); } catch (_) { /* none */ }
      if (drag.g) drag.g.capture(el);
      drag.card = wrap && t ? tileCard(wrap, t) : make('div', 'lex-board-ghost is-tile');
      el.appendChild(drag.card);
      follow();
    }
    // A tile lit for a moment: the thing asked for stands here already (is-found), or it just landed (is-landed).
    function lightUp(id, cls) {
      const w = wraps.get(id);
      if (!w) return;
      const c = cls || 'is-found';
      w.classList.remove(c);
      void w.offsetWidth;   // the light starts again on a second pull of the same chat
      w.classList.add(c);
      const off = () => w.classList.remove(c);
      w.addEventListener('animationend', off, { once: true });
      setTimeout(off, c === 'is-landed' ? LANDED_MS + 100 : 1400);
    }
    // What a row or a head carries (its `__boardPull`, or a function giving it; a row of a chat — its `__boardRef`).
    function specOf(n) {
      if (!n) return null;
      let p = n.__boardPull;
      if (typeof p === 'function') { try { p = p(); } catch (_) { p = null; } }
      if (p && typeof p === 'object') return p;
      return n.__boardRef ? { ref: n.__boardRef } : null;
    }
    // A row (or a head) pulled: a card under the hand; the board stays as it is until the hand lets go.
    function pullOut(spec, src) {
      // A chat of a tab leaves its tile in the same change.
      const rest = leaving(layout, spec);
      const there = standingOf(rest, spec);
      if (there) { drag = null; lightUp(there.id); return; }
      const block = pullBlock(spec);
      if (!block) { drag = null; return; }
      freeRows(true);
      drag.from = drag.id;
      drag.corner = drag.id === CORNER;
      drag.kind = 'row';
      drag.pull = spec;
      drag.ref = block.chats ? block.chats[0] : null;
      drag.id = block.id;
      drag.block = block;
      drag.base = rest;
      drag.on = true;
      busy = 'drag';
      el.classList.add('is-dragging');
      drag.src = src && src.isConnected ? src : null;
      if (drag.src) drag.src.classList.add('lex-board-pulled');
      drag.card = rowCard(src);
      drag.ox = 20;
      drag.oy = 20;
      el.appendChild(drag.card);
      if (drag.g) drag.g.capture(el);
      follow();
    }
    // The card of a row let go nowhere goes back to its row (200 ms), then away.
    function flyBack(card, src) {
      const reduce = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const r = src && src.isConnected ? src.getBoundingClientRect() : null;
      if (!r || reduce || !card.isConnected) { card.remove(); if (src) src.classList.remove('lex-board-pulled'); return; }
      card.style.transition = `transform ${BACK_MS}ms ease, opacity ${BACK_MS}ms ease`;
      void card.offsetWidth;
      card.style.transform = `translate3d(${Math.round(r.left)}px, ${Math.round(r.top)}px, 0)`;
      card.style.opacity = '0';
      setTimeout(() => { card.remove(); src.classList.remove('lex-board-pulled'); }, BACK_MS + 20);
    }
    // from — the node pulled, when the press was another's (pullFrom): armed at once. → { move(ev), cancel() }, or null.
    // at — the node pressed when the press came through the invisible head of a live chat (wc-board-live.js, its grip
    // over the frame): the head itself, not armed as a pull from another's gesture is.
    function startDrag(e, wrap, from, at) {
      const t = wrap.dataset.id === CORNER ? cornerTile() : find(layout, wrap.dataset.id);
      if (!t) return null;
      e.preventDefault();   // no text selection starts from the press
      const r = wrap.getBoundingClientRect();
      const target = from || at || e.target;
      const pull = target.closest(rowSel);
      // The head of an open column (a leaf, the right level, a screen): its thing comes out by a hold and a move.
      const hp = !pull ? target.closest(HPULL) : null;
      const src = pull || (hp && wrap.contains(hp) ? hp : null);
      const head = target.closest(HEAD);
      // The window of the corner of Lex is never carried: its head only pulls out what it shows (the conversation of Lex).
      const viaHead = !pull && !!head && wrap.contains(head) && !isFixed(t);
      // What it carries is known from the press: the row may be drawn anew before the hand moves.
      const carried = src ? specOf(src) : null;
      const touch = e.pointerType === 'touch';
      drag = {
        kind: 'block', id: t.id, ref: null, pull: null, sx: e.clientX, sy: e.clientY, cx: e.clientX, cy: e.clientY,
        ox: e.clientX - r.left, oy: e.clientY - r.top, on: false, touch, base: clone(layout), drop: null, timer: 0, card: null,
        // A row with a mouse comes out at once (Gennady 04.12.2026: «нажал и сразу вытащил»); a finger holds it first, so a
        // swipe still scrolls the list; the head of a column comes out held (moved at once, it moves its tile).
        armed: !!from || (!!pull && !touch) || (!!src && !touch && !!src.dataset && !!src.dataset.boardPullNow),
      };
      const g = gesture(e, (ev) => upFn(ev));
      drag.g = g;
      if (src && !drag.armed) {
        drag.timer = setTimeout(() => {
          if (!drag || drag.on) return;
          drag.armed = true;
          // What is not known yet may be asked for now (a source's own __boardArm): it comes out with the first move after it.
          if (typeof src.__boardArm === 'function') { try { src.__boardArm(); } catch (_) { /* its own */ } }
        }, HOLD);
      }
      if (src && drag.armed && typeof src.__boardArm === 'function' && carried && carried.wait) { try { src.__boardArm(); } catch (_) { /* its own */ } }
      const moveFn = (ev) => {
        if (!drag) return;
        drag.cx = ev.clientX;
        drag.cy = ev.clientY;
        if (!drag.on) {
          if (Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) <= SLOP) return;
          const spec = drag.armed && src ? (grid.contains(src) || (focusEl && focusEl.contains(src)) ? specOf(src) : carried) : null;
          if (spec && spec.wait) return;
          if (spec && pullBlock(spec)) {
            pullOut(spec, src);
            if (!drag || !drag.on) { off(); g.stop(); drag = null; return; }
          } else if (viaHead && !focusId) {
            clearTimeout(drag.timer);
            beginMove();
          } else {
            // A row moved before it was held (a finger: the list scrolls), or a row that carries nothing: no gesture.
            clearTimeout(drag.timer);
            off(); g.stop(); drag = null; return;
          }
        }
        if (!frame) frame = (global.requestAnimationFrame || ((f) => setTimeout(f, 16)))(follow);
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
        if (!d.on) { drag = null; return; }
        clearMarks();
        hideSlot();
        el.classList.remove('is-dragging');
        const wrap0 = d.kind === 'block' ? wraps.get(d.id) : null;
        if (wrap0) wrap0.classList.remove('is-lifting');
        swallowClick();
        drag = null;
        const row = d.kind === 'row';
        // The card goes: a row let go nowhere — back to its row; anything else — at once.
        let flown = false;
        const back = () => { if (flown) return; flown = true; if (row) flyBack(d.card, d.src); else if (d.card) d.card.remove(); };
        const away = () => { if (flown) return; flown = true; if (d.card) d.card.remove(); if (d.src) d.src.classList.remove('lex-board-pulled'); };
        // A cancel (the pointer cancelled by the browser, Escape, the page hidden): nothing changes.
        if (!ev || ev.type === 'pointercancel') { back(); done(null, ''); return; }
        const drop = d.drop || { kind: 'none' };
        const spec = { kind: d.kind, id: row ? null : d.id, block: row ? d.block : null, ref: d.ref, pull: d.pull || null };
        // Let go beyond the edge of the window: the block in a window of its own (the Mac app), the board as it was.
        const beyond = ev.type === 'pointerup' && (ev.clientX < 0 || ev.clientY < 0 || ev.clientX > (global.innerWidth || 0) || ev.clientY > (global.innerHeight || 0));
        if (beyond && !d.corner && o.window && o.window(spec, { x: ev.screenX, y: ev.screenY })) { away(); done(null, ''); return; }
        // Dropped on another space: the owner carries it there; this board changes through its store.
        if (drop.kind === 'out' && o.outside) { away(); done(null, ''); o.outside.drop(spec, drop.key); return; }
        // A chat over a unit that holds it: it opens there (its path), the tile carried goes (the owner's one change).
        if (drop.kind === 'dock') { away(); done(null, ''); if (o.dock) o.dock(drop.target, spec); return; }
        let next = null;
        let label = row ? (d.ref ? 'Pulled a chat out' : 'Pulled a block out') : 'Moved a block';
        let delta = row ? 1 : 0;
        if (drop.kind === 'merge') {
          next = row ? mergeRef(d.base, d.ref, drop.target) : merge(d.base, d.id, drop.target);
          label = 'Merged chats';
          delta = row ? 0 : -1;
        } else if (drop.kind === 'swap') {
          next = swap(d.base, d.id, drop.target);
          label = 'Swapped blocks';
        } else if (drop.kind === 'cell') next = drop.layout;
        if (!next) { back(); done(null, ''); return; }
        // A chat pulled out loads before its tile is drawn (its slot, the owner's pulled).
        const landsAsItself = row && drop.kind === 'cell';
        if (landsAsItself && o.pulled) { try { o.pulled(d.id, true, d.pull); } catch (_) { /* the owner's */ } }
        away();
        const landed = done(next, label, delta, d.pull);
        if (landsAsItself && !landed && o.pulled) { try { o.pulled(d.id, false, d.pull); } catch (_) { /* the owner's */ } }
        if (landed && landsAsItself) lightUp(d.id, 'is-landed');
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
      if (drag) drag.sx -= 4 * SLOP;
      c.move(ev);
      return { cancel: c.cancel };
    };
    // «Open as a block» (no mouse): the menu of a row, the head of a column — the thing as a tile of its own (o.place), or
    // the tile it stands in lit. → [] when that node carries nothing.
    function pullItems(n) {
      const src = n && n.closest ? n.closest(`${rowSel}, ${HPULL}`) : null;
      const wrap = src && src.closest('.lex-board-block');
      if (!src || !wrap || !(grid.contains(wrap) || (focusEl && focusEl.contains(wrap))) || !o.place) return [];
      const spec = specOf(src);
      if (!spec || (!spec.wait && !pullBlock(spec))) return [];
      const from = wrap.dataset.id;
      const run = () => {
        unfocus();
        if (!spec.wait) { o.place(spec, from); return; }
        Promise.resolve(typeof src.__boardArm === 'function' ? src.__boardArm() : null).then(() => {
          const s = specOf(src);
          if (s && !s.wait && pullBlock(s)) o.place(s, from);
        }).catch(() => {});
      };
      return [{ label: 'Open as a block', icon: 'open', run, onSelect: run }];
    }
    // A right click in a tile: the menu of its content (o.contentMenu — its section, its chat; never its size, place or
    // removal, 05.12.2026), under «Open as a block» of a row. A field, a link and a word picked keep the browser's menu.
    const contentAt = (n) => {
      if (!o.contentMenu || !n || !n.closest) return [];
      if (n.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), a[href], .lex-board-edges')) return [];
      try { const sel = global.getSelection && global.getSelection(); if (sel && !sel.isCollapsed && String(sel).trim()) return []; } catch (_) { /* nothing picked */ }
      const wrap = n.closest('.lex-board-block');
      if (!wrap || !(grid.contains(wrap) || (focusEl && focusEl.contains(wrap))) || !wrap.dataset.id) return [];
      return o.contentMenu(wrap.dataset.id) || [];
    };
    // A row's «Open as a block» first, the content's items under it (a line between).
    const withContent = (pull, n) => { const more = contentAt(n); return pull.length && more.length ? pull.concat([{ separator: true }], more) : pull.length ? pull : more; };
    el.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented || busy || !o.pullMenu || e.shiftKey) return;
      const items = withContent(pullItems(e.target), e.target);
      if (!items.length) return;
      e.preventDefault();
      o.pullMenu({ x: e.clientX, y: e.clientY }, items, e.target);
    });
    el.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || busy || !o.pullMenu || !(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;
      const items = withContent(pullItems(e.target), e.target);
      if (!items.length) return;
      e.preventDefault();
      const r = e.target.getBoundingClientRect();
      o.pullMenu({ x: r.left + 16, y: r.bottom - 6 }, items, e.target);
    });

    // ── the size: any edge or corner, a column or a row a step, the allowed spans only, into free cells only; the board is
    // written once, when the hand lets go ──
    let corner = null;
    function startEdge(e, id, edge) {
      const t0 = find(layout, id);
      const wrap = wraps.get(id);
      if (!t0 || !wrap || !EDGES.includes(edge)) return;
      e.preventDefault();
      busy = 'corner';
      let g = null;
      corner = { id, edge, base: clone(layout), rect: rectOf(t0), raf: 0, cx: e.clientX, cy: e.clientY };
      el.classList.add('is-corner');
      wrap.classList.add('is-resizing');
      const zones = edgesOf.get(id);
      if (zones) { zones.classList.add('is-on'); zones.dataset.on = edge; }
      // The pills stand in the grid (over the live chats): the size by the corner, the neighbour in the way by the edge.
      const label = make('span', 'lex-board-size');
      const blocked = make('span', 'lex-board-blocked');
      blocked.hidden = true;
      grid.append(label, blocked);
      const labelAt = (r) => {
        const p = px(r);
        label.textContent = sizeName(r.w, r.h);
        label.style.transform = `translate(${p.left + p.width - 12}px, ${p.top + p.height - 12}px) translate(-100%, -100%)`;
      };
      const blockedAt = (r, by) => {
        blocked.hidden = !by;
        if (!by) return;
        blocked.textContent = `Blocked by ${nameOf(by.id)}`;
        const p = px(r);
        const x = edge.includes('e') ? p.left + p.width - 12 : edge.includes('w') ? p.left + 12 : p.left + p.width / 2;
        const y = edge.includes('s') ? p.top + p.height - 44 : edge.includes('n') ? p.top + 12 : p.top + p.height / 2;
        const ax = edge.includes('e') ? '-100%' : edge.includes('w') ? '0' : '-50%';
        const ay = edge.includes('n') ? '0' : edge.includes('s') ? '-100%' : '-50%';
        blocked.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(${ax}, ${ay})`;
      };
      labelAt(t0);
      // What the tile says at its new size, drawn while the hand goes (the same node — nothing to do).
      const redraw = (r) => {
        let node = null;
        try { node = o.render(id, dimsOf(Object.assign({}, t0, r)), Object.assign({}, t0, r)); } catch (_) { node = null; }
        if (!node || wrap.firstChild === node) return;
        for (const x of [...wrap.children]) if (!own(x)) x.remove();
        wrap.insertBefore(node, wrap.firstChild);
      };
      const step = () => {
        if (!corner) return;
        corner.raf = 0;
        // The hand in columns and rows of the board (the border between column k−1 and k at k): the allowed span nearest
        // to it, a column or a row a step; it grows into free cells only — a neighbour in the way, the border stands short
        // of it (edgeStep). The whole board is no size of a border: a tile 8 × 6 is a size like any other.
        const { X, Y } = gridXY(corner.cx, corner.cy);
        const st = edgeStep(corner.base, id, edge, (X + GAP / 2) / m.sx, (Y + GAP / 2) / m.sy);
        const got = st.rect || rectOf(t0);
        const stop = st.by;
        blockedAt(got, stop);
        if (same(got, corner.rect)) return;
        corner.rect = got;
        put(wrap, got);
        if (zones) put(zones, got);
        labelAt(got);
        redraw(got);
      };
      const moveFn = (ev) => {
        if (!corner) return;
        corner.cx = ev.clientX;
        corner.cy = ev.clientY;
        if (!corner.raf) corner.raf = (global.requestAnimationFrame || ((f) => setTimeout(f, 16)))(step);
      };
      const upFn = (ev) => {
        global.removeEventListener('pointermove', moveFn);
        global.removeEventListener('pointerup', upFn);
        global.removeEventListener('pointercancel', upFn);
        if (g) g.stop();
        if (!corner) return;
        // The size is where the hand lets go, not where the last frame drew it (WebKit holds frames back at the start).
        const take = !!ev && ev.type !== 'pointercancel';
        if (take && Number.isFinite(ev.clientX)) { corner.cx = ev.clientX; corner.cy = ev.clientY; step(); }
        if (corner.raf && global.cancelAnimationFrame) global.cancelAnimationFrame(corner.raf);
        el.classList.remove('is-corner');
        wrap.classList.remove('is-resizing');
        if (zones) { zones.classList.remove('is-on'); delete zones.dataset.on; }
        label.remove();
        blocked.remove();
        swallowClick();
        const c = corner;
        corner = null;
        done(take ? resizeTo(c.base, id, c.rect) : null, 'Block size', 0);
      };
      global.addEventListener('pointermove', moveFn);
      global.addEventListener('pointerup', upFn);
      global.addEventListener('pointercancel', upFn);
      g = gesture(e, upFn);
      g.capture(e.target);
    }

    // The press of a row (or of a head that can be pulled) holds the rows of its list where they are (putRows).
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
      if (pressOff) pressOff();
      pressed = { el, node, late: false };
      const over = () => { if (pressOff === off) freeRows(false); };
      const end = () => setTimeout(over, 0);
      const key = (ev) => { if (ev.key === 'Escape') end(); };
      const gone = () => { if (document.hidden) end(); };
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

    // ── the active tile (Gennady 05.12.2026, «Плитка без меню ⋯», В7.97) ──
    // A press in a tile of the grid — its feed, its head, a row, a border — makes it the active one: its frame 2 of --fg
    // (lex-section.css .is-active). Delete or Backspace then takes it off (the page's key: wc-app.js → lex-today.js
    // removeActive), ⌘Z brings it back to the same cells at the same size. A press in a field, a press anywhere else, Escape,
    // the whole board — none is active. The corner of Lex is never taken off, so it is never active. A press in a live chat
    // (a frame: its events never reach this page) is told by the frame (wc-app.js 'press' → lex-today.js activate).
    function activate(id) {
      let next = id && !focusId && wraps.has(id) ? id : null;
      const t = next ? find(layout, next) : null;
      if (!t || isFixed(t)) next = null;
      if (next === activeId) return false;
      const was = activeId ? wraps.get(activeId) : null;
      if (was) was.classList.remove('is-active');
      activeId = next;
      const w = next ? wraps.get(next) : null;
      if (w) w.classList.add('is-active');
      return true;
    }
    // A press outside this board (the rail, the bar, a menu) or Escape: none is active.
    document.addEventListener('pointerdown', (e) => { if (activeId && !el.contains(e.target)) activate(null); }, true);
    // The cursor came into a field of the active tile (its own, not a frame's — that one says `field`): no active tile.
    el.addEventListener('focusin', (e) => {
      const w = activeId ? wraps.get(activeId) : null;
      if (w && w.contains(e.target) && e.target.closest && e.target.closest(FIELD)) activate(null);
    });
    document.addEventListener('keydown', (e) => { if (activeId && e.key === 'Escape') activate(null); });
    // Delete took the tile off: the keys come to the board (a frame of a chat kept hidden would keep them, and ⌘Z with them).
    function keysHome() {
      if (!el.isConnected) return;
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      try { el.focus({ preventScroll: true }); } catch (_) { /* not focusable */ }
    }
    // A press on the board, or on the invisible head of a live chat (wc-board-live.js: its grip over the top of the frame
    // gives the head it lies over as `at`) — one path for every tile and the window of Lex in the corner.
    function press(e, at) {
      if (e.button === 0 && !busy) {
        const n = at.closest(`${rowSel}, ${HPULL}, .lex-section-row, .lex-press`);
        if (n && el.contains(n)) holdRows(n);
      }
      if (!busy) {
        const z0 = at.closest('.lex-board-edge');
        const w0 = z0 && grid.contains(z0) ? wraps.get(z0.parentNode.dataset.id) : at.closest('.lex-board-block');
        activate(w0 && grid.contains(w0) && !at.closest(FIELD) ? w0.dataset.id : null);
      }
      if (e.button !== 0 || busy || locked) return;
      // A border of a tile: its size.
      const z = at.closest('.lex-board-edge');
      if (z && grid.contains(z) && !focusId) { startEdge(e, z.parentNode.dataset.id, z.dataset.edge); return; }
      const wrap = at.closest('.lex-board-block');
      if (!wrap || !(grid.contains(wrap) || (focusEl && focusEl.contains(wrap)))) return;
      // The press of a line of a list (its own button) pulls the line out; any other control is its own.
      const nd = at.closest(NO_DRAG);
      const row = at.closest(rowSel);
      const host = row || at.closest(HPULL);
      // The pill «who is it» of a chat's head carries its tile (05.12.2026: the head has no empty place of its own any more —
      // the feed runs under it); pressed without a move it is itself (the screen of whom the chat is with).
      const pill = nd && nd.matches('.lex-board-pill') && nd.closest(HEAD) && !host;
      if (nd && !pill && !(host && host.contains(nd) && (nd.matches(PULL_MAIN) || nd === host))) return;
      // Only the head moves a tile; only a row (or the head of an open column) comes out. On the whole board only a row.
      const head = at.closest(HEAD);
      if (!host && !(head && grid.contains(wrap))) return;
      if (focusId && !host) return;
      // The corner of Lex raised over the tile on the whole board: its head pulls nothing out (no grid to drop onto).
      if (focusId && grid.contains(wrap)) return;
      startDrag(e, wrap, null, at);
    }
    el.addEventListener('pointerdown', (e) => press(e, e.target));
    el.__boardPress = (e, at) => { if (at && el.contains(at)) press(e, at); };
    // A double click on the empty place of a head (not its buttons, not the name of a chat): the tile on the whole board;
    // the same on the head of the tile there, its exit button, Escape or ‹ — back (the corner raised over it: nothing).
    function twice(at) {
      const wrap = at.closest('.lex-board-block');
      if (!wrap || !at.closest(HEAD) || at.closest('.lex-board-icon-head')) return;
      if (at.closest(NO_DRAG)) return;
      if (focusId) { if (focusEl && focusEl.contains(wrap)) unfocus(); return; }
      focus(wrap.dataset.id);
    }
    el.addEventListener('dblclick', (e) => twice(e.target));
    el.__boardTwice = (at) => { if (at && el.contains(at)) twice(at); };
    // The whole board laid anew by the user's own move (the live watcher of jumps hears it as a resize of the window).
    const moved = () => { if (global.LexMotionWatch && global.LexMotionWatch.whole) global.LexMotionWatch.whole(); };
    function focus(id) {
      if (!find(layout, id)) return;
      moved();
      activate(null);
      focusId = id;
      const restore = keepState();
      paintFocus();
      restore();
    }
    function unfocus() {
      if (!focusId) return false;
      moved();
      if (lexUp) raiseLex(false, true);
      focusId = null;
      paint();
      return true;
    }
    // A chat dropped onto the board from outside it (a row of the panel «Chats»): a 2 × 2 tile over the free cell under it.
    function dropAt(block, clientX, clientY) {
      if (locked || busy || !block || focusId) return false;
      const c = cellUnder(clientX, clientY);
      const at = c ? freeOver(layout, NEW.w, NEW.h, c) : null;
      const next = at ? add(layout, Object.assign({}, block, { w: NEW.w, h: NEW.h }), at.x, at.y) : null;
      if (!next) return false;
      const ok = done(next, 'Pulled a chat out', 1);
      if (ok) lightUp(block.id, 'is-landed');
      return ok;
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
          st.g = gesture(e, () => { st.target = null; upFn(); });
          st.g.capture(el);
        }
        st.ghost.style.transform = `translate3d(${ev.clientX - 16}px, ${ev.clientY - 16}px, 0)`;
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
      for (const t of layout.tiles) {
        const node = render(t.id, dimsOf(t), t);
        if (!node) continue;
        const w = make('div', 'lex-board-block');
        w.dataset.id = t.id;
        put(w, t);
        w.appendChild(node);
        g.appendChild(w);
      }
      s.appendChild(g);
      n.appendChild(s);
      return n;
    }

    return {
      el,
      get layout() { return clone(layout); },
      get cols() { return COLS; },
      setLayout,
      refresh,
      still,
      focus,
      unfocus,
      dropAt,
      setLocked(on) { locked = !!on; el.classList.toggle('is-locked', locked); },
      // The active tile (a press in it): its id, or null; activate(id | null) — a press told by a live chat; keysHome() —
      // the keys back to the board (the tile they were in was taken off).
      get active() { return activeId; },
      activate,
      keysHome,
      get focused() { return focusId; },
      get busy() { return !!busy; },
      get hidden() { return new Set(hidden); },
      // Of before (a board that scrolled down): nothing is ever below the screen now.
      get below() { return 0; },
      toBelow() { return false; },
      carry,
      get topRow() { return 0; },
      // The cell the catalog will put its block in, shown as the slot (null — none).
      aim(cell) { aimed = cell && Number.isInteger(cell.x) && Number.isInteger(cell.y) ? { x: cell.x, y: cell.y } : null; if (busy) return; markAim(); if (aimed) showAim(); else hideSlot(); },
      // Every tile stands on the screen: nothing to bring into view.
      reveal: (id) => wraps.has(id),
      // A tile lit for a moment (the thing asked for stands here already).
      light: (id) => lightUp(id),
      // «Open as a block» of the menu of a row or a head (the common menu of a chat asks it, lex-chat-menu.js).
      pullItems,
      // The corner of Lex over the tile on the whole board: raised or not; raise or fold it; fold it (Escape: true when
      // it was up); Lex answered (the dot on its button while it is folded).
      get lexUp() { return lexUp; },
      raiseLex: (on) => raiseLex(on),
      swapLex: () => swapLex(),
      fold: () => raiseLex(false),
      lexAnswered() { if (!lexShown() || lexUp) return false; lexDot = true; paintLex(); return true; },
    };
  }


  // ── The layout in the account ────────────────────────────────────────────────────────────────────────────────────
  // o: { space, def, known, read(show, key), peek(key) → Promise of the device's copy only (or null), put(body), signals,
  //      onLayout(l), onReady(), overflow(tiles) → Promise, bridge }. bridge — the iPhone's «Add to Today» writes the key of before (`<space>-g4`, ios/Lex/Lex/TodayBoardAdd.swift,
  //      dev-tools/ios-composer-box.mjs): once this key is written, a chat tile that appears there later (an id not in
  //      `seen4`) comes onto the screen 2 × 2 in the first free place; no free place — it waits for one.
  // The screen 8 × 6 lives under a key of its own (keyOf, `<space>-g7`); the keys of before (`<space>-g6`, `<space>-g5`, `<space>-g4`,
  // `<space>`) are read while it was never written, and never written nor deleted (Gennady 04.12.2026: «старый ключ не удалять»).
  // A layout read from a key of before is written once under the screen's own key, as the server gave it (12.12.2026,
  // Gennady: «ничего не показывает заглушку, которая выглядит иначе»): the next launch reads it at once, no conversion and no
  // three more answers of the server first. Before that a launch drew the default, waited for the server's «never written»,
  // then read the keys of before one by one — every launch, for good (the owner's News and four own spaces, 11.12.2026).
  // Nothing is shown before the layout of the account is known (`ready`): the copy of the key on the device, else the copy
  // of a key of before on the device — read at once beside the server's answer, not after it — else the server's answer.
  // The owner draws nothing of the board until then (lex-today.js paintBoard): the default is never a stand-in.
  function store(o) {
    const space = o.space || 'today';
    const key = keyOf(space);
    const olds = legacyKeys(space);
    const bridgeKey = o.bridge ? `${space}-g4` : null;
    const known = o.known || null;
    // The corner of Lex stands on this board (lex-today.js KNOWN): no layout is written without it.
    const corner = !!(known && Object.prototype.hasOwnProperty.call(known, CORNER));
    // The default is a layout of the screen (its tiles stand where it says).
    const def = convert(null, o.def, known).layout;
    // The board's pixels now (o.size → { width, height } or null): a layout of the 4 × 2 read takes the widths of its
    // columns as shares of its tiles by them.
    const sizeNow = () => { try { return o.size ? o.size() : null; } catch (_) { return null; } };
    const by = `w${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    let cur = clone(def);
    let stored = null;        // what the door gave for `key`
    let rev = 0;
    let old = null;           // what the door gave for a key of before, while `key` was never written (`legacy`)
    const undoList = [];
    let dirty = null;
    let putting = null;
    let reading = null;
    let moving = false;       // the blocks that had no cell are being carried to a space of their own
    let ready = false;        // the layout of the account known (its copy on the device or the server's answer)
    const isReady = () => { if (!ready) { ready = true; if (o.onReady) o.onReady(); } };
    // Written under the key at least once (a reset writes `layout: null` with its rev — that is written too).
    const written = (v) => !!(v && typeof v === 'object' && v.rev != null);

    function show(next) {
      if (same(next, cur)) return;
      cur = next;
      if (o.onLayout) o.onLayout(clone(cur));
    }
    // A layout of before that does not all fit the screen (a layout of 16 columns, or a client that knows not the four
    // sizes): what fits is written under the key now, the rest goes to a space of its own («<name> 2», the owner's
    // `overflow`) — once the write is through, and only by the window whose write was the first one of the key (rev 1): two
    // windows that open together never make that space twice. Only on the server's answer.
    // first — the rev the write must come back with for this window to carry them: 1 for a key of before (the first write
    // of the key); for the screen's own key laid anew (the corner of Lex took a cell: a layout written before it, 04.12.2026)
    // — the rev read, plus one: of two windows that read the same layout, only the one whose write came first carries them.
    function spill(r, fresh, first, label) {
      show(r.layout);
      if (!r.rest.length || !fresh || moving || dirty || !o.overflow) return;
      moving = true;
      dirty = { layout: clone(r.layout), label: label || 'Screen 8 × 6', rest: clone(r.rest), first: first || 1 };
      Promise.resolve(flush()).finally(() => { moving = false; });
    }
    function take(v, fresh) {
      if (!written(v)) return;
      if (dirty) return;
      const n = Number(v.rev) || 0;
      if (fresh && written(stored) && n < rev) return;
      stored = v;
      rev = n;
      old = null;
      // The screen's own key: shown as it reads. What has no cell there any more (a layout written before the corner of Lex,
      // a tile on its cell) goes to a space of its own, as from a key of before — once, by the server's answer.
      const r = convert(v.layout, def, known, sizeNow());
      if (r.rest.length && fresh) spill(r, true, n + 1, 'The corner of Lex');
      else show(r.layout);
    }
    function takeOld(v, fresh) {
      if (!v || typeof v !== 'object' || dirty || written(stored)) return;
      old = v;
      const r = convert(v.layout, def, known, sizeNow());
      spill(r, fresh);
      // The server's own answer: what fits is written under the screen's key now (what does not fit went with spill).
      if (fresh && !r.rest.length && !dirty && !moving) { dirty = { layout: clone(r.layout), label: 'The layout of before' }; flush(); }
    }
    // Does a key of before hold a layout (the bare key — any layout; the others — written with one)?
    const oldOk = (i, v) => (i === olds.length - 1 ? !!(v && typeof v === 'object' && v.layout) : written(v) && !!v.layout);
    // The device's copies at the launch, read at once (o.peek): the screen's key; none written — the keys of before, newest
    // first. What they hold stands at once; the server's answers follow as before.
    function peekAll() {
      if (!o.peek) return Promise.resolve();
      return Promise.resolve(o.peek(key)).then((v) => {
        if (written(v) || written(stored)) return null;
        return Promise.all(olds.map((k) => Promise.resolve(o.peek(k)).catch(() => null))).then((list) => {
          if (written(stored) || old) return;
          const i = list.findIndex((v2, j) => oldOk(j, v2));
          if (i < 0) return;
          takeOld(list[i], false);
          isReady();
        });
      }).catch((e) => console.warn('[board] layout copy:', e && e.message));
    }
    // The keys of before, newest first: the first one written is read (`<space>-g4`, then `<space>`).
    function readOld(i) {
      if (i >= olds.length || written(stored)) return Promise.resolve();
      let got = false;
      return Promise.resolve(o.read((v, isFresh) => {
        if (written(stored)) return;
        if (oldOk(i, v)) { got = true; takeOld(v, !!isFresh); isReady(); }
      }, olds[i])).catch((e) => console.warn('[board] old layout read:', e && e.message)).then(() => (got ? null : readOld(i + 1)));
    }
    // The chat tiles the iPhone put under the key of before since this screen took it (o.bridge): 2 × 2, first free place.
    function fromBridge(v) {
      const list = v && typeof v === 'object' && v.layout && Array.isArray(v.layout.tiles) ? v.layout.tiles : null;
      if (!list || dirty || !written(stored)) return;
      const seen = seenOf(cur);
      let next = clone(cur);
      let added = 0;
      for (const t of list) {
        const id = t && typeof t.id === 'string' ? t.id : '';
        if (!id || seen.includes(id) || !isChat(t)) continue;
        const n = bare(t, known || {}, new Set(ids(next)));
        if (!n) continue;
        const key = refKey(n.chats[0]);
        if (next.tiles.some((x) => isChat(x) && x.chats.some((c) => refKey(c) === key))) { seen.push(id); continue; }
        const at = freeSpot(next, NEW.w, NEW.h);
        if (!at) continue;
        const m = add(next, Object.assign(n, { x: at.x, y: at.y, w: NEW.w, h: NEW.h }), at.x, at.y);
        if (!m) continue;
        next = m;
        seen.push(id);
        added++;
      }
      if (!added) return;
      next.seen4 = seenOf({ seen4: seen });
      change(next, 'A chat from the iPhone', added);
    }
    function readBridge() {
      if (!bridgeKey || !written(stored)) return Promise.resolve();
      return Promise.resolve(o.read((v, isFresh) => { if (isFresh) fromBridge(v); }, bridgeKey))
        .catch((e) => console.warn('[board] iPhone layout read:', e && e.message));
    }
    let fails = 0;
    function load() {
      if (reading) return reading;
      if (!ready) peekAll();
      reading = Promise.resolve(o.read((v, isFresh) => {
        if (!isFresh && written(stored)) return;
        if (written(v)) { take(v, !!isFresh); isReady(); } else if (isFresh && !written(stored)) stored = v && typeof v === 'object' ? v : null;
      }, key)).then(async (x) => { fails = 0; if (!written(stored)) await readOld(0); else await readBridge(); isReady(); return x; },
        (e) => {
          console.warn('[board] layout read:', e && e.message);
          // Nothing known (no copy, the server failed): asked again a few times before the default stands — a board that
          // never stands is worse than the default, a default drawn at the first failure is a stand-in.
          if (!ready && fails < 3) { fails += 1; setTimeout(() => { if (!ready) load().catch(() => null); }, 800 * fails); } else isReady();
          throw e;
        })
        .finally(() => { reading = null; });
      return reading;
    }
    function flush() {
      if (putting || !dirty) return putting;
      const d = dirty;
      putting = Promise.resolve(o.put({
        p_space: key, p_layout: same(d.layout, def) ? null : Object.assign({ g: GRID }, d.layout), p_label: d.label || '', p_by: by,
      })).then((v) => {
        if (dirty === d) dirty = null;
        if (v && typeof v === 'object') { stored = v; rev = Number(v.rev) || rev; old = null; }
        // Blocks with no cell on the screen (a layout of before, a version): to a space of their own, after the write.
        if (d.rest && d.rest.length && o.overflow && (!d.first || Number(v && v.rev) === d.first)) {
          Promise.resolve().then(() => o.overflow(clone(d.rest))).catch((e) => console.warn('[board] blocks to a new space:', e && e.message));
        }
      }, (e) => {
        console.warn('[board] layout write:', e && e.message);
      }).finally(() => {
        putting = null;
        if (dirty && dirty !== d) flush();
      });
      return putting;
    }
    // A change: checked before it is written (every id once, the tiles counted by `delta` when the caller knows it, inside
    // the 8 × 6, the allowed sizes, no overlap, the text fits the door). Not held — nothing is written, one line in the
    // console, false: the caller shows the layout as it was. Nothing is laid anew here: what the caller made is written.
    function change(next, label, delta, rest) {
      const before = cur;
      if (!next || !Array.isArray(next.tiles)) return false;
      next = Object.assign({}, clone(next), { v: 2, cols: [], g: GRID });
      // What the screen took from the key of before stays taken, whatever the change (a version, a reset, undo).
      const seen = seenOf({ seen4: seenOf(cur).concat(seenOf(next)) });
      if (seen.length) next.seen4 = seen; else delete next.seen4;
      if (same(next, cur)) return false;
      const why = check(before, next, { delta, size: true, corner });
      if (why) { console.warn(`[board] ${label || 'layout'} not written: ${why}`); return false; }
      undoList.push(clone(cur));
      if (undoList.length > UNDO_MAX) undoList.shift();
      show(next);
      dirty = { layout: clone(next), label };
      if (rest && rest.length) dirty.rest = clone(rest);
      flush();
      return true;
    }
    function undo() {
      const prev = undoList.pop();
      if (!prev) return false;
      const seen = seenOf({ seen4: seenOf(prev).concat(seenOf(cur)) });
      if (seen.length) prev.seen4 = seen;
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
    // A version kept by the server, read onto the screen (one of 16 columns too): what has no cell stays in that version.
    function pick(i) {
      const s = kept();
      const list = s && Array.isArray(s.versions) ? s.versions : [];
      const v = list[i];
      if (!v) return false;
      // What has no cell on the screen goes to a space of its own, as at the first reading of a layout of before.
      const r = convert(v.layout, def, known, sizeNow());
      return change(r.layout, 'Version', undefined, r.rest);
    }
    const reset = () => change(clone(def), 'Reset layout');

    const S = global.LexSection;
    const frame = S && o.signals ? S.createFrame({
      title: 'Layout', signals: o.signals, events: ['home_layout'],
      check: (signal) => {
        if (dirty) flush();
        const p = signal && signal.payload;
        // Its own key; the ones of before only while this key was never written.
        if (p && p.id && p.id !== key && !(olds.includes(p.id) && !written(stored)) && !(p.id === bridgeKey && written(stored))) return null;
        if (p && p.id === key && p.by === by && Number(p.rev) <= rev) return null;
        return load();
      },
    }) : null;

    return {
      get layout() { return clone(cur); },
      get def() { return clone(def); },
      get isDefault() { const c = clone(cur); delete c.seen4; return same(c, def); },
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

  global.LexBoard = { COLS, ROWS, WIDTHS, HEIGHTS, NEW, LEX_WIN, OLD_W, OLD_H, GAP, PAD, ADD_BUTTON, SIZES, ICON, snapTo, edgeRect, edgeStep, freeOver, scaled, spanPx, levelsPx, MAX_CHAT_TILES, MAX_MEMBERS, MAX_TILES, MAX_TEXT, GRID, OLD_COLS, sizeName, sizeTitle,
    isUsual, sizesAt, sizeAt, cleanSplit, wideOf, LIST_MIN, LEAF_MIN, LEVELS_MAX, levels, minOf, fitSize, sizesFor, keyOf, legacyKeys, planLayout, settle, check, textSize, sizeOf, cellsOf, metrics, viewOf, changeIn,
    normalize, convert, fits, blockers, freeCells, place, resize, resizeTo, swap, add, addFit, remove, merge, mergeRef, unmerge, take, append, compact, freeSpot, freeNear, same, chatRef, refKey,
    chatBlock, tile, blockOf, isChat, kindOf, ids, create, store, cleanPath, pullBlock, descOf, pullKey, standingOf, landingOf, withPath,
    PULL_LIST, PULL_LEAF, held, putRows, leaving, pullFrom, FIXED, CORNER, isFixed, lexOf, lexTileOf, atCorner, notchPath, NOTCH, TILE_R, LEX_BTN, pocketPath };
})(typeof window !== 'undefined' ? window : globalThis);
