// lex-board.js — the board of tiles of a wide window (docs/PLAN-HOME-BLOCKS.md, «Сетка плиток», 29.11.2026; ios/Lex/
// STANDARD.md В7.97; docs/spec/20-chat.md, «Главная на компьютере», «Сетка плиток»). The page and the Mac app only, the
// window of 900 and wider; the iPhone and the extension have no board.
//
// Gennady, 29.11.2026: «три размера — туповато»; the board is laid out as the widgets of an iPad. Since the designer's
// grid (29.11.2026, https://claude.ai/artifact/1Q2AErFrUjE7aFNiEQaaZ4, ported as it is): a grid of 16 columns, 8 rows
// fill the height of the board on the screen (more rows scroll). A tile stands on whole cells: { id, x, y, w, h }, its
// size one of SIZES — the widget sizes of iPadOS (1×1 an icon, 2×2 small, 4×2 medium, 4×4 large, 8×4 extra large) and
// two tall ones a column of the screen high (4×8, 8×8); the whole board is «Full screen» of ⋯. Nothing stands over
// anything, and there is NO gravity: a tile stays where it was put, a removed one leaves its place free. A tile put or
// grown takes its cells; the ones it covers step aside to the nearest free place (nearestFree), or — when that is
// worse by the score (scoreOf: off the screen, far, moved) — the whole board is laid again in reading order (resolve).
// Every step of a gesture is counted from the layout at its start, so moving back restores it. The size of a tile
// changes what it says, never its scale (dims.size — 'icon', 'S', 'M', 'L'; what each block says is its owner's).
//
// What a person does (create):
//   • a tile dragged by any place but its controls (after 6 px): it follows the mouse lifted (scale 1.035), a frame
//     shows its cells; held 70 ms over a cell the others step aside (dwell); the release puts it there. Over the middle
//     of a chat tile — a chat dropped joins it (merge); over the entry of another space in the rail — it goes there
//     (outside); beyond the edge of the window — its own window (window). The board scrolls at its edges;
//   • the corner at the bottom right dragged: the tile follows the hand smoothly, the frame and «w×h» show the nearest
//     size, the others step aside for it; on release it snaps;
//   • a row of a list held 420 ms (moving earlier cancels: the list scrolls) is pulled out as a new chat tile 2×2;
//   • ⋯ of a tile (o.more): the owner's menu — the sizes, the other spaces, full screen, remove;
//   • a double click on the head: the tile on the whole board, Escape — back.
// While a gesture goes the tiles only move (transform, 360 ms): nothing is drawn again; the content is drawn when the
// hand is lifted. Every change goes to onChange(layout, label) then. No message pops up after a change (Gennady,
// 28.11.2026): undo is ⌘Z and «Undo» in ⋯ of the thin bar. setLocked(true) — no gesture until the layout is read.
//
// THE LIVE NODES. A tile whose render gives the same node as the last time keeps its wrap, and the wraps are absolutely
// placed children of one grid that are never reordered: a move is new coordinates, not a move in the page — the live chat
// (the window's one thread and field), a live document keep their scroll, focus and caret.
//
// The layout (the account keeps it, user_settings.data.homeLayout, supabase/migrations/home_layout.sql — the door wants an
// object with `cols`, so `cols: []` is written beside):
//   { v: 2, cols: [], g: 3, tiles: [{ id, x, y, w, h, chats?: [ref], ref?: { … } }] }
// A tile is a block of the board's owner (`known`: its id or the kind of its id, lex-today.js) — one of its own blocks by
// its id ('waiting', 'day', …), or a tile of a kind that may stand many times, by the prefix of its id: a chat tile
// 'c…' (`chats`: what reopens each chat, chatRef; merged — a tab per chat), and the owner's kinds with a `ref` (a folder of
// chats 'f…', a document 'd…', …: KIND_OF). The STORED layout is the truth: the default stands only when nothing is
// stored, and a block taken off never comes back by itself. A layout of the columns (v1, 28.11.2026) is read as the
// default of its space with its chat blocks put after it (migrate); a layout of the grid before the designer's (no `g`)
// — as the new default of its space with Gennady's own tiles (chats, folders, pages…) at the nearest free places
// (migrateGrid); nothing is written until his next change.
//
//   LexBoard.COLS, ROWS, GAP, SIZES, sizeName(w, h), snap(w, h), sizeOf(w, h), metrics(width, height)
//   LexBoard.normalize(raw, def, known)   → a valid v2 layout
//   LexBoard.place(l, id, x, y), resize(l, id, w, h), add(l, tile, x?, y?), remove(l, id), merge(l, from, to),
//            mergeRef(l, ref, to), unmerge(l, id), take(l, id), append(l, tile), addFit(l, tile), compact(l),
//            freeSpot(l, w, h), same(a, b)
//                                  — pure: a new layout, or null when the change cannot be made
//   LexBoard.chatRef(c), refKey(ref), chatBlock(refs), tile(kind, ref, w, h), blockOf(l, id), isChat(t), kindOf(id), ids(l)
//   LexBoard.create({ render(id, dims, tile), onChange(layout, label), more(id, anchor), handle, rowSel, outside })
//        render(id, { w, h, size, width, height, full }, tile) → the node of the tile, or null — not drawn
//        rowSel — a row of a list that can be pulled out (default [data-board-row]); its ref is el.__boardRef
//        outside — { over(x, y, el, kind) → a key or null, clear(), drop({ kind, id, block }, key) }
//        window — a block or a row let go beyond the edge of the window (docs/spec/20-chat.md, «Отдельное окно блока»): window({ kind, id,
//          block, ref }, { x, y } on the screen) → true when it opened a window of its own (the board does not change)
//        → { el, layout, setLayout(l, still), refresh(), still(render), focus(id), unfocus(), focused, busy, carry(e, spec),
//            dropAt(block, x, y), setLocked(on) }
//   LexBoard.store({ space, def, known, read(show), put(body), signals, onLayout(layout) })
//        → { layout, def, watch(), unwatch(), load(), change(l, label), undo(), canUndo, versions(), pick(i), reset(),
//            isDefault, ready (the account's layout read), by }; onReady() once it is
(function (global) {
  'use strict';

  const COLS = 16;
  const ROWS = 8;           // the rows that fill the height of the board on the screen
  const GAP = 12;
  const PAD = 12;
  const MIN_ROW = 76;
  const GRID = 3;          // the mark of a layout of the designer's grid (normalize)
  const MAX_Y = 64;
  const MAX_TILES = 40;
  const SLOP = 6;
  const UNDO_MAX = 50;
  // The sizes a tile may have (Gennady, 29.11.2026: «как виджеты на айфоне и айпаде»): the four of iPadOS and its icon,
  // two tall ones (the sizes of the designer's grid, 29.11.2026; the whole board is «Full screen» of ⋯, not a size).
  const SIZES = Object.freeze([
    Object.freeze({ w: 1, h: 1, name: 'Icon' }),
    Object.freeze({ w: 2, h: 2, name: 'Small' }),
    Object.freeze({ w: 4, h: 2, name: 'Medium' }),
    Object.freeze({ w: 4, h: 4, name: 'Large' }),
    Object.freeze({ w: 8, h: 4, name: 'Extra large' }),
    Object.freeze({ w: 4, h: 8, name: 'Tall' }),
    Object.freeze({ w: 8, h: 8, name: 'Tall extra large' }),
  ]);
  const CHAT_W = 4;
  const CHAT_H = 4;
  const MAX_CHAT_TILES = 24;
  const MAX_MEMBERS = 6;
  // The kinds of the tiles that may stand many times: the prefix of the id → the kind.
  const KIND_OF = Object.freeze({ c: 'chat', f: 'folder', d: 'doc', p: 'pages', s: 'section' });
  const MANY_ID = /^([cfdps])[a-z0-9]{4,24}$/;

  const int = (v, lo, hi, d) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  const clone = (l) => JSON.parse(JSON.stringify(l));
  const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; } };
  const sizeName = (w, h) => { const s = SIZES.find((x) => x.w === w && x.h === h); return s ? `${s.name} ${w}×${h}` : `${w}×${h}`; };
  // The nearest size of SIZES to what the hand drew (the distance of the corners, in cells).
  function snap(w, h) {
    let best = SIZES[3];
    let d = Infinity;
    for (const s of SIZES) {
      const e = (s.w - w) ** 2 + (s.h - h) ** 2;
      if (e < d) { d = e; best = s; }
    }
    return { w: best.w, h: best.h };
  }
  // What a tile says by its size: an icon — its mark and a number; small — a big number or one line; medium — the lines
  // that fit; large — everything, scrolling inside.
  function sizeOf(w, h) {
    if (w <= 1 || h <= 1) return 'icon';
    if (w <= 2 || h <= 2) return w >= 4 ? 'M' : 'S';
    return 'L';
  }
  // The cell of a board this wide and high: 16 columns over the width, 8 rows over the height (at least MIN_ROW).
  function metrics(width, height) {
    const W = Math.max(320, Number(width) || 1200) - 2 * PAD;
    const H = Math.max(200, Number(height) || 760) - 2 * PAD;
    const cw = (W - (COLS - 1) * GAP) / COLS;
    const rh = Math.max(MIN_ROW, (H - (ROWS - 1) * GAP) / ROWS);
    return { cw, rh, sx: cw + GAP, sy: rh + GAP };
  }

  // ── chat tiles ──
  // What reopens a chat, and nothing more (the layout is written whole on every change, at most 20000 characters).
  const REF_KEYS = ['chatKey', 'order', 'source', 'tab', 'folder', 'title', 'client', 'kind'];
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
    const s = snap(Number(w) || CHAT_W, Number(h) || CHAT_H);
    return chats.length ? { id: newId('c'), x: 0, y: 0, w: s.w, h: s.h, chats } : null;
  }
  // A tile of a kind that may stand many times, with its ref (a folder, a document, a section): its id is new.
  function tile(kind, ref, w, h) {
    const p = Object.keys(KIND_OF).find((k) => KIND_OF[k] === kind);
    if (!p || p === 'c') return null;
    const s = snap(Number(w) || 4, Number(h) || 4);
    return { id: newId(p), x: 0, y: 0, w: s.w, h: s.h, ref: cleanRef(ref) };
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
  const chatCount = (l) => l.tiles.filter(isChat).length;
  const ids = (l) => (l && Array.isArray(l.tiles) ? l.tiles.map((t) => t.id) : []);
  const find = (l, id) => l.tiles.find((t) => t.id === id) || null;
  const blockOf = (l, id) => { const t = l && Array.isArray(l.tiles) ? find(l, id) : null; return t ? clone(t) : null; };

  // ── the placing (the designer's grid, plitki-maket 29.11.2026, taken as it is) ──
  // A tile keeps its own place (x, y): nothing rises by itself and nothing falls. A tile put or grown takes its cells;
  // the tiles it covers step aside to the nearest free place. Every step of a gesture is counted from the layout as it
  // stood when the hand went down (`base`), so a tile brought back puts everything back where it was. Two plans are
  // weighed — the covered ones to their nearest free places, and everyone in reading order to the free place nearest to
  // where it stood — and the one that pushes less below the screen and moves less wins.
  const hits = (a, b) => a !== b && a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const byPlace = (a, b) => a.y - b.y || a.x - b.x;
  const rectOf = (t) => ({ x: t.x, y: t.y, w: t.w, h: t.h });
  // The tiles a board does not draw (their owner gave no node: «News» with the section off) take no cells: nothing steps
  // aside for them and their cells are free (the pass of 29.11.2026: an invisible «news» pushed the tiles around it).
  // Every board sets it on its painting (create, paint).
  const hidden = new Set();
  const baseOf = (tiles) => { const o = {}; for (const t of tiles) if (!hidden.has(t.id)) o[t.id] = rectOf(t); return o; };
  // The free place for r (its size) nearest to where it stands; below the rows of the screen costs much.
  function nearestFree(out, id, r) {
    let best = null;
    let bd = Infinity;
    const rects = Object.keys(out).filter((k) => k !== id && out[k] && !hidden.has(k)).map((k) => out[k]);
    const maxY = Math.min(MAX_Y, Math.max(ROWS, ...rects.map((o) => o.y + o.h)) + r.h);
    for (let y = 0; y <= maxY; y++) {
      for (let x = 0; x <= COLS - r.w; x++) {
        const c = { x, y, w: r.w, h: r.h };
        if (rects.some((o) => overlap(o, c))) continue;
        const d = Math.abs(x - r.x) + Math.abs(y - r.y) * 1.2 + (y + r.h > ROWS ? 30 + (y + r.h - ROWS) * r.w * 4 : 0);
        if (d < bd) { bd = d; best = c; }
      }
    }
    return best || { x: 0, y: maxY, w: r.w, h: r.h };
  }
  const scoreOf = (o, base, id) => Object.keys(o).reduce((a, k) => {
    const r = o[k];
    const b = base[k] || r;
    return a + (r.y + r.h > ROWS ? (r.y + r.h - ROWS) * r.w * 30 + r.w * r.h * 12 : 0) + (k === id ? 0 : Math.abs(r.x - b.x) + Math.abs(r.y - b.y));
  }, 0);
  // Tile `id` at (nx, ny) with the size nw×nh; the ones it covers step aside. → { id: rect } for every tile.
  function resolve(tiles, base, id, nx, ny, nw, nh, near) {
    const D = { x: Math.max(0, Math.min(COLS - nw, nx)), y: Math.max(0, Math.min(MAX_Y, ny)), w: nw, h: nh };
    const out = { [id]: D };
    const hit = [];
    tiles = tiles.filter((t) => !hidden.has(t.id));
    for (const t of tiles) {
      if (t.id === id) continue;
      const r = Object.assign({}, base[t.id] || rectOf(t));
      if (overlap(r, D)) hit.push([t, r]); else out[t.id] = r;
    }
    hit.sort((a, b) => a[1].y - b[1].y || a[1].x - b[1].x);
    for (const [t, r] of hit) out[t.id] = nearestFree(out, t.id, r);
    // `near`: only the covered ones step aside (a tile grown) — no plan that sets everyone anew.
    if (!hit.length || near) return out;
    // the second plan: everyone in reading order takes the free place nearest to where it was
    const alt = { [id]: D };
    const rest = tiles.filter((q) => q.id !== id).sort((p, q) => byPlace(base[p.id] || p, base[q.id] || q));
    for (const t of rest) alt[t.id] = nearestFree(alt, t.id, base[t.id] || rectOf(t));
    return scoreOf(out, base, id) <= scoreOf(alt, base, id) ? out : alt;
  }
  // A new size: grown right and down, or left, or up — the plan that pushes the least off the screen. A tile made
  // smaller keeps its top left and nothing else moves: the cells it left stay empty (Gennady 29.11.2026: «когда
  // уменьшаю, пока не трогаем»).
  // A tile made larger stands where it stood and only the tiles it now covers step aside, each to the free place nearest
  // to it; nobody else moves (the pass of 29.11.2026: the grown tile and its neighbours jumped across the board, «day»
  // went left, «fprofi1» jumped). By the corner it grows after the hand — its top left stays (moved left only as far as
  // the right edge of the board asks); a size from ⋯ (`any`) grows from the corner of its own that moves the fewest:
  // right and down, left, up — one of its edges always stays.
  function resizeTo(tiles, base, id, nw, nh, any) {
    const b = base[id];
    if (nw <= b.w && nh <= b.h) return Object.assign(baseOf(tiles), base, { [id]: { x: b.x, y: b.y, w: nw, h: nh } });
    const x0 = Math.min(b.x, COLS - nw);
    if (!any) return resolve(tiles, base, id, x0, b.y, nw, nh, true);
    let best = null;
    let bs = Infinity;
    for (const y of [b.y, Math.max(0, b.y + b.h - nh)]) {
      for (const x of [x0, Math.max(0, b.x + b.w - nw)]) {
        const o = resolve(tiles, base, id, x, y, nw, nh, true);
        const sc = scoreOf(o, base, id) + (x === x0 ? 0 : 0.5) + (y === b.y ? 0 : 0.5);
        if (sc < bs) { bs = sc; best = o; }
      }
    }
    return best;
  }
  function applyOut(tiles, out) {
    for (const t of tiles) {
      const r = out[t.id];
      if (!r) continue;
      t.x = r.x; t.y = r.y; t.w = r.w; t.h = r.h;
    }
    return tiles;
  }
  // A layout read: every tile where it was put; one that would cover another (a layout of an older board, a hand-made
  // one) goes to its nearest free place. Nothing else moves.
  function seat(tiles) {
    const out = {};
    for (const t of tiles.slice().sort(byPlace)) {
      const r = rectOf(t);
      r.x = Math.max(0, Math.min(r.x, COLS - r.w));
      r.y = Math.max(0, Math.min(r.y, MAX_Y));
      out[t.id] = Object.values(out).some((o) => overlap(o, r)) ? nearestFree(out, t.id, r) : r;
    }
    return applyOut(tiles, out);
  }
  function fit(t) {
    const s = snap(t.w, t.h);
    t.w = s.w;
    t.h = s.h;
    t.x = int(t.x, 0, COLS - t.w, 0);
    t.y = int(t.y, 0, MAX_Y, 0);
    return t;
  }
  // The board without holes at the top: kept for the callers of old; the board itself never compacts.
  const compact = (l) => clone(l);
  // The free place for a w×h tile nearest to the top left of the board (below the screen only when it is full).
  function freeSpot(l, w, h) {
    const f = nearestFree(baseOf(l.tiles || []), '', { x: 0, y: 0, w, h });
    return { x: f.x, y: f.y };
  }
  // The tile to the cell x, y: it stands there, the ones it covers step aside (from the layout l).
  function place(l, id, x, y) {
    const out = clone(l);
    const t = find(out, id);
    if (!t) return null;
    applyOut(out.tiles, resolve(out.tiles, baseOf(l.tiles), id, int(x, 0, COLS - t.w, t.x), int(y, 0, MAX_Y, t.y), t.w, t.h));
    return same(out, l) ? null : out;
  }
  // The tile becomes the size of SIZES nearest to w×h (grown where it pushes least).
  function resize(l, id, w, h) {
    const out = clone(l);
    const t = find(out, id);
    if (!t) return null;
    const s = snap(w, h);
    const o = resizeTo(out.tiles, baseOf(l.tiles), id, s.w, s.h, true);
    if (!o) return null;
    applyOut(out.tiles, o);
    return same(out, l) ? null : out;
  }
  // A new tile: at the cell x, y (the ones it covers step aside), or the free place nearest to the top left. null — it
  // stands here already, or the board is full.
  function add(l, t, x, y) {
    if (!t || !t.id || find(l, t.id) || l.tiles.length >= MAX_TILES) return null;
    if (isChat(t) && chatCount(l) >= MAX_CHAT_TILES) return null;
    const out = clone(l);
    const n = fit(clone(t));
    if (x != null && y != null) {
      n.x = int(x, 0, COLS - n.w, 0);
      n.y = int(y, 0, MAX_Y, 0);
      out.tiles.push(n);
      applyOut(out.tiles, resolve(out.tiles, baseOf(out.tiles), n.id, n.x, n.y, n.w, n.h));
    } else {
      const at = freeSpot(out, n.w, n.h);
      n.x = at.x;
      n.y = at.y;
      out.tiles.push(n);
    }
    return out;
  }
  const append = (l, t) => add(l, t);
  // A tile from the catalog: the free place nearest to the top left — on the screen when there is one, else below it.
  function addFit(l, t) {
    if (!t || !t.id || find(l, t.id) || l.tiles.length >= MAX_TILES) return null;
    if (isChat(t) && chatCount(l) >= MAX_CHAT_TILES) return null;
    const n = fit(clone(t));
    const free = nearestFree(baseOf(l.tiles), n.id, { x: 0, y: 0, w: n.w, h: n.h });
    // The first free place — on the screen if there is one, else below it; nobody is pushed (the pass of 29.11.2026: an
    // 8×8 added to a full Today pushed «waiting» and «day» below the screen).
    return add(l, n, free.x, free.y);
  }
  // Any tile off the board: what it showed stays in the base (Gennady, 29.11.2026: убрал блок — чат остаётся). Its place
  // stays free — nothing jumps into it.
  function remove(l, id) {
    const out = clone(l);
    const i = out.tiles.findIndex((t) => t.id === id);
    if (i < 0) return null;
    out.tiles.splice(i, 1);
    return out;
  }
  function take(l, id) {
    const t = find(l, id);
    const next = t ? remove(l, id) : null;
    return next ? { layout: next, block: clone(t) } : null;
  }
  // One chat tile dropped on another: one tile with the chats of both (the target's place and size).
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
    return out;
  }
  function mergeRef(l, ref, toId) {
    const out = clone(l);
    const b = find(out, toId);
    const r = chatRef(ref);
    if (!b || !r || !isChat(b) || b.chats.some((c) => refKey(c) === refKey(r)) || b.chats.length >= MAX_MEMBERS) return null;
    b.chats.push(r);
    return out;
  }
  // A merged tile into one tile per chat: the first keeps its place, the others go to the nearest free places.
  function unmerge(l, id) {
    const out = clone(l);
    const t = find(out, id);
    if (!t || !isChat(t) || t.chats.length < 2) return null;
    if (chatCount(out) + t.chats.length - 1 > MAX_CHAT_TILES || out.tiles.length + t.chats.length - 1 > MAX_TILES) return null;
    const rest = t.chats.slice(1);
    t.chats = [t.chats[0]];
    let next = out;
    for (const c of rest) next = add(next, { id: newId('c'), x: 0, y: 0, w: t.w, h: t.h, chats: [c] }) || next;
    return next;
  }

  // ── a layout read from the account ──
  // known — { id or kind: { w, h } } — what may stand on this board.
  function knows(known, t) {
    if (!known || typeof known !== 'object') return false;
    return Object.prototype.hasOwnProperty.call(known, t.id) || (MANY_ID.test(t.id) && Object.prototype.hasOwnProperty.call(known, kindOf(t.id)));
  }
  function valid(raw, known) {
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
      seen.add(id);
      tiles.push(fit(n));
    }
    return { v: 2, cols: [], g: GRID, tiles: seat(tiles) };
  }
  // A layout of the columns (28.11.2026): the default of its space, its chat blocks after it.
  function migrate(raw, def, known) {
    let out = clone(def);
    for (const c of raw.cols) {
      for (const b of (c && Array.isArray(c.blocks) ? c.blocks : [])) {
        if (!b || !/^c[a-z0-9]{4,24}$/.test(String(b.id)) || !Array.isArray(b.chats)) continue;
        out = add(out, { id: String(b.id), x: 0, y: 0, w: CHAT_W, h: CHAT_H, chats: members(b.chats).slice(0, MAX_MEMBERS) }) || out;
      }
    }
    return valid(out, known);
  }
  // A layout of the grid before the designer's (v1.473–1.479, 29.11.2026: no mark `g`): it was laid out by the board
  // that pushed tiles down and under the screen. It is read as the default of its space with the tiles Gennady put on
  // it himself (chats, folders, pages: the kinds that stand many times) at the nearest free places; a space with no
  // default keeps its tiles where they stood. Nothing is written until the next change; the old layout stays among the
  // versions of the server.
  function migrateGrid(raw, def, known) {
    if (!def.tiles.length) return valid(raw, known);
    let out = valid(def, known);
    const have = new Set(ids(out));
    for (const t of raw.tiles) {
      const id = String((t && t.id) || '');
      if (!MANY_ID.test(id) || have.has(id) || Object.prototype.hasOwnProperty.call(known || {}, id)) continue;
      const one = valid({ tiles: [t] }, known).tiles[0];
      if (!one) continue;
      out = add(out, Object.assign({}, one, { x: undefined, y: undefined })) || out;
      have.add(id);
    }
    return out;
  }
  function normalize(raw, def, known) {
    const d = def && Array.isArray(def.tiles) ? def : { v: 2, cols: [], tiles: [] };
    const k = Object.assign({}, known || {});
    for (const id of ids(d)) if (!MANY_ID.test(id)) k[id] = k[id] || true;
    if (!raw || typeof raw !== 'object') return valid(d, k);
    if (Array.isArray(raw.tiles)) return raw.g === GRID ? valid(raw, k) : migrateGrid(raw, valid(d, k), k);
    if (Array.isArray(raw.cols)) return migrate(raw, valid(d, k), k);
    return valid(d, k);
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

  const DWELL = 70;         // ms the pointer stays on a cell before the others step aside (the designer's)
  const HOLD = 420;         // ms a row of a list is held before it comes out as a tile of its own
  const PULL_W = 2;
  const PULL_H = 2;
  // What never starts a move of the tile under it: what is typed into, pressed, read and selected.
  const NO_DRAG = 'button, a, input, textarea, select, [contenteditable], [data-no-drag], .wc-thread, .wc-composer-wrap, .lex-board-grip, .lex-grid-more, .lex-board-tabs';
  // A row of a list: a press opens it; held 0.4 s it comes out (a row that can be pulled out) or moves the tile.
  // A tab of a merged chat tile is one too (the designer's: a click picks it, held and moved it moves the tile) — a small
  // merged tile has little else to take it by.
  const ROWISH = '.lex-section-list > *, [role="button"], .lex-tile-peek-msgs, .lex-board-tab';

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
    let shown = null;         // the layout drawn while a gesture goes on (the others stepped aside), else null
    let busy = null;          // 'drag' | 'corner' | 'carry'
    let wanted = false;
    let queued = null;
    let locked = false;       // the layout of the account not read yet: nothing can be moved (it would write the default)
    let focusId = null;
    let focusEl = null;
    let wraps = new Map();
    let m = metrics(1200, 760);

    function measure() {
      const w = scroll.clientWidth || el.clientWidth;
      const h = scroll.clientHeight || el.clientHeight;
      if (w > 0 && h > 0) m = metrics(w, h);
      return m;
    }
    const px = (t) => ({ left: PAD + t.x * m.sx, top: PAD + t.y * m.sy, width: t.w * m.cw + (t.w - 1) * GAP, height: t.h * m.rh + (t.h - 1) * GAP });
    const dimsOf = (t) => { const p = px(t); return { w: t.w, h: t.h, key: `${t.w}x${t.h}`, wide: t.w >= 8, size: sizeOf(t.w, t.h), width: Math.round(p.width), height: Math.round(p.height), full: false, cols: COLS }; };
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
      wrap.className = 'lex-board-block';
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
      const view = shown || layout;
      let rows = ROWS;
      for (const t of view.tiles) {
        rows = Math.max(rows, t.y + t.h);
        const dims = dimsOf(t);
        const node = o.render(t.id, dims, t);
        if (!node) { hidden.add(t.id); continue; }
        hidden.delete(t.id);
        let wrap = wraps.get(t.id);
        const fresh = !wrap;
        if (wrap && wrap.firstChild === node) {
          for (const x of [...wrap.children]) if (x !== node && !x.classList.contains('lex-grid-more') && !x.classList.contains('lex-board-grip')) x.remove();
        } else {
          if (!wrap) wrap = make('div', 'lex-board-block');
          for (const x of [...wrap.children]) if (!x.classList.contains('lex-grid-more') && !x.classList.contains('lex-board-grip')) x.remove();
          wrap.insertBefore(node, wrap.firstChild);
        }
        chrome(wrap, t, dims);
        next.set(t.id, wrap);
        if (wrap.parentNode !== grid) grid.appendChild(wrap);
        if (drag && drag.on && drag.id === t.id) wrap.classList.add('is-dragging');
        else if (fresh) putNow(wrap, t);
        else put(wrap, t);
      }
      for (const [id, w] of wraps) if (!next.has(id) && w.parentNode === grid) w.remove();
      wraps = next;
      grid.style.height = `${PAD * 2 + rows * m.sy - GAP}px`;
      paintFocus();
      restore();
      recheck();
      liftSoon();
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
      const view = scroll.clientHeight;
      for (const [id, w] of wraps) {
        const t = busy ? null : find(shown || layout, id);
        let v = 0;
        if (t && w.parentNode === grid) {
          const p = px(t);
          if (p.height > view && top > p.top) v = Math.round(Math.min(top - p.top, Math.max(0, p.height - 120)));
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
    scroll.addEventListener('scroll', liftSoon, { passive: true });
    let checking = 0;
    function recheck() {
      if (checking || !global.requestAnimationFrame) return;
      checking = global.requestAnimationFrame(() => {
        checking = 0;
        const w = scroll.clientWidth;
        const h = scroll.clientHeight;
        if (!(w > 0 && h > 0)) return;
        const n = metrics(w, h);
        if (n.cw === m.cw && n.rh === m.rh) return;
        if (busy) { wanted = true; return; }
        grid.classList.add('is-still-anim');
        paint();
        global.requestAnimationFrame(() => grid.classList.remove('is-still-anim'));
      });
    }
    // A step of a gesture: the tiles only move to their places — nothing is drawn anew.
    function arrange() {
      const view = shown || layout;
      let rows = ROWS;
      for (const t of view.tiles) {
        rows = Math.max(rows, t.y + t.h);
        const wrap = wraps.get(t.id);
        if (!wrap) continue;
        if (drag && drag.on && drag.id === t.id) continue;
        if (corner && corner.id === t.id) continue;
        put(wrap, t);
      }
      grid.style.height = `${PAD * 2 + rows * m.sy - GAP}px`;
    }
    function paintFocus() {
      el.classList.toggle('has-focus', !!focusId);
      if (!focusId) { if (focusEl) { focusEl.remove(); focusEl = null; } return; }
      const t = find(layout, focusId);
      if (!t) { focusId = null; paintFocus(); return; }
      const height = Math.max(200, el.clientHeight - 2 * GAP);
      const width = el.clientWidth - 2 * GAP;
      const node = o.render(focusId, { w: COLS, h: ROWS, key: 'full', wide: true, size: 'L', width, height, full: true, cols: COLS }, t);
      if (!node) { focusId = null; paintFocus(); return; }
      if (!focusEl) focusEl = make('div', 'lex-board-focus');
      const wrap = make('div', 'lex-board-block is-full');
      wrap.dataset.id = focusId;
      wrap.dataset.size = 'L';
      wrap.dataset.cells = 'full';
      wrap.appendChild(node);
      focusEl.replaceChildren(wrap);
      if (!focusEl.parentNode) el.appendChild(focusEl);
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
      if (still || !wraps.size) grid.classList.add('is-still-anim');
      paint();
      if (grid.classList.contains('is-still-anim')) {
        const raf = global.requestAnimationFrame || ((f) => setTimeout(f, 16));
        raf(() => raf(() => grid.classList.remove('is-still-anim')));
      }
    }
    function done(next, label) {
      busy = null;
      shown = null;
      const changed = next && !same(next, layout);
      if (changed) layout = next;
      else if (queued) layout = queued;
      queued = null;
      wanted = false;
      paint();
      if (changed && o.onChange) o.onChange(clone(layout), label);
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
        if (first) { const before = m; measure(); if (before.cw === m.cw && before.rh === m.rh) return; go(); return; }
        raf = global.requestAnimationFrame ? global.requestAnimationFrame(go) : (go(), 0);
      }).observe(scroll);
    }

    // ── the cell under the pointer ──
    function cellAt(clientX, clientY, w, h, ox, oy) {
      const r = grid.getBoundingClientRect();
      const x = Math.round((clientX - ox - r.left - PAD) / m.sx);
      const y = Math.round((clientY - oy - r.top - PAD) / m.sy);
      return { x: Math.max(0, Math.min(COLS - w, x)), y: Math.max(0, Math.min(MAX_Y, y)) };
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
    // pointer is captured once the gesture is on; and it always ends: a release, a cancel, a lost capture, the window
    // losing focus or going hidden, a move with no button down (the release came outside the window, unseen) — each
    // calls `end`, which puts the tile down. → { capture(node), stop() }; stop() is safe to call more than once.
    function gesture(e, end) {
      const root = document.documentElement;
      const pid = e.pointerId;
      let held = null;
      let over = false;
      const clearSel = () => { try { const s = global.getSelection && global.getSelection(); if (s && s.rangeCount) s.removeAllRanges(); } catch (_) { /* none */ } };
      const noSel = (ev) => ev.preventDefault();
      const quit = () => { if (!over) end(null); };
      const hidden = () => { if (document.hidden) quit(); };
      const unseen = (ev) => { if (!over && ev.pointerId === pid && ev.buttons === 0) end(ev); };
      root.classList.add('lex-board-gesture');
      clearSel();
      document.addEventListener('selectstart', noSel, true);
      global.addEventListener('blur', quit);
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
          global.removeEventListener('blur', quit);
          document.removeEventListener('visibilitychange', hidden);
          global.removeEventListener('pointermove', unseen, true);
          if (held) {
            held.removeEventListener('lostpointercapture', quit);
            try { if (held.hasPointerCapture && held.hasPointerCapture(pid)) held.releasePointerCapture(pid); } catch (_) { /* gone */ }
          }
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
    function mergeAt(t, x, y) {
      const wrap = t && t.closest ? t.closest('.lex-board-block') : null;
      if (!wrap || !grid.contains(wrap) || wrap.dataset.id === drag.id) return null;
      const target = find(layout, wrap.dataset.id);
      if (!target || !isChat(target)) return null;
      const ok = drag.kind === 'row' ? !!mergeRef(layout, drag.ref, target.id) : !!merge(layout, drag.id, target.id);
      if (!ok) return null;
      const r = wrap.getBoundingClientRect();
      const cx = (x - r.left) / r.width;
      const cy = (y - r.top) / r.height;
      return cx > 0.25 && cx < 0.75 && cy > 0.3 && cy < 0.8 ? wrap : null;
    }
    // Where the tile would land: on another space in the rail, into a chat tile (merge), or at a cell — the cell takes
    // DWELL ms of stillness before the others step aside, counted from the layout at the start of the gesture.
    function aim(x, y) {
      clearMarks();
      // What lies under the hand, past the carried tile itself (it moves under the pointer: a tile dropped on a chat tile
      // never merged — the target was always the carried tile).
      const me0 = drag.id ? wraps.get(drag.id) : null;
      const all = document.elementsFromPoint ? document.elementsFromPoint(x, y) : [document.elementFromPoint(x, y)];
      const t = all.find((n) => n && !(me0 && me0.contains(n))) || null;
      if (!t || !scroll.contains(t)) {
        const key = o.outside ? o.outside.over(x, y, t, drag.kind) : null;
        drag.drop = key ? { kind: 'out', key } : drag.cell;
        return;
      }
      const into = mergeAt(t, x, y);
      if (into) {
        into.classList.add('is-merge');
        drag.drop = { kind: 'merge', target: into.dataset.id };
        return;
      }
      const me = find(drag.base, drag.id);
      const c = cellAt(x, y, me.w, me.h, drag.ox, drag.oy);
      const key = `${c.x},${c.y}`;
      drag.drop = drag.cell;
      if (drag.last === key) return;
      drag.last = key;
      drag.aimAt = c;
      clearTimeout(drag.dwell);
      drag.dwell = setTimeout(() => {
        if (!drag || drag.last !== key) return;
        const next = clone(drag.base);
        applyOut(next.tiles, resolve(next.tiles, baseOf(drag.base.tiles), drag.id, c.x, c.y, me.w, me.h));
        drag.cell = { kind: 'cell', layout: next };
        drag.cellKey = key;
        if (drag.drop && drag.drop.kind !== 'out' && drag.drop.kind !== 'merge') drag.drop = drag.cell;
        shown = next;
        showSlot(find(next, drag.id));
        arrange();
      }, DWELL);
    }
    function beginDrag() {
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
    // A row held: it becomes a chat tile of its own (2×2) under the pointer, and the others step aside.
    // The chat already stands on the board: no second tile of it — that tile is shown and lit (Gennady 29.11.2026, B08).
    function standing(ref) {
      const k = refKey(ref);
      if (!k) return null;
      return layout.tiles.find((t) => isChat(t) && (t.chats || []).some((c) => refKey(c) === k)) || null;
    }
    function showTile(id) {
      const w = wraps.get(id);
      const t = find(shown || layout, id);
      if (!w || !t) return false;
      const p = px(t);
      const top = scroll.scrollTop;
      if (!(p.top >= top && p.top + p.height <= top + scroll.clientHeight)) {
        const to = Math.max(0, p.top - PAD);
        try { scroll.scrollTo({ top: to, behavior: 'smooth' }); } catch (_) { scroll.scrollTop = to; }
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
    function pullOut(row) {
      const there = standing(row.__boardRef);
      if (there) { drag = null; lightUp(there.id); return; }
      const block = chatBlock([row.__boardRef], PULL_W, PULL_H);
      if (!block || layout.tiles.length >= MAX_TILES) { drag = null; return; }
      // It comes out on the free cells nearest to the hand (beside the list), never on top of the list: a tile set over
      // it would push the list and its neighbours across the board (the live pass of 29.11.2026).
      const c = cellAt(drag.cx, drag.cy, block.w, block.h, 0, 0);
      const free = nearestFree(baseOf(layout.tiles), block.id, { x: Math.max(0, c.x - 1), y: Math.max(0, c.y - 1), w: block.w, h: block.h });
      const base = add(layout, block, free.x, free.y);
      if (!base) { drag = null; return; }
      drag.kind = 'row';
      drag.ref = row.__boardRef;
      drag.id = block.id;
      drag.base = base;
      drag.cell = { kind: 'cell', layout: base };
      shown = base;
      busy = 'drag';
      paint();   // the one new tile is drawn; the others are the owner's same nodes
      drag.ox = (block.w * m.cw + (block.w - 1) * GAP) / 2;
      drag.oy = (block.h * m.rh + (block.h - 1) * GAP) / 2;
      beginDrag();
    }
    function startDrag(e, wrap) {
      const t = find(layout, wrap.dataset.id);
      if (!t) return;
      e.preventDefault();   // no text selection starts from the press
      const r = wrap.getBoundingClientRect();
      const row = e.target.closest(ROWISH + ', ' + rowSel);
      const pull = e.target.closest(rowSel);
      drag = {
        kind: 'block', id: t.id, ref: null, sx: e.clientX, sy: e.clientY, cx: e.clientX, cy: e.clientY,
        ox: e.clientX - r.left, oy: e.clientY - r.top, on: false, onRow: !!row, base: clone(layout),
        cell: null, drop: null, last: null, dwell: 0, timer: 0,
      };
      drag.cell = { kind: 'cell', layout: drag.base };
      const g = gesture(e, (ev) => upFn(ev));
      drag.g = g;
      // A row held HOLD ms is only armed: it comes out (or moves its tile) on the first move past SLOP after that. Let go
      // without a move — a click, however long the press: it opens the chat (Gennady 29.11.2026, a slow click pulled a
      // chat out of Messengers).
      if (row) {
        drag.timer = setTimeout(() => {
          if (!drag || drag.on) return;
          drag.armed = true;
        }, HOLD);
      }
      const moveFn = (ev) => {
        if (!drag) return;
        drag.cx = ev.clientX;
        drag.cy = ev.clientY;
        if (!drag.on) {
          if (Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) <= SLOP) return;
          // A row moved before it was held: a selection or a scroll, not a move of the tile.
          if (drag.onRow && !drag.armed) { clearTimeout(drag.timer); off(); g.stop(); drag = null; return; }
          if (drag.armed && pull && pull.__boardRef && grid.contains(pull)) {
            pullOut(pull);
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
        clearTimeout(d.dwell);
        if (!d.on) { drag = null; return; }
        clearMarks();
        slot.remove();
        el.classList.remove('is-dragging');
        const n = wraps.get(d.id);
        if (n) n.classList.remove('is-dragging');
        swallowClick();
        drag = null;
        let drop = d.drop || d.cell;
        // Let go before the cell under the hand was taken (DWELL): the tile still lands on that cell, on the grid.
        if (drop === d.cell && d.aimAt && d.last && d.cellKey !== d.last) {
          const me = find(d.base, d.id);
          const next = clone(d.base);
          applyOut(next.tiles, resolve(next.tiles, baseOf(d.base.tiles), d.id, d.aimAt.x, d.aimAt.y, me.w, me.h));
          drop = { kind: 'cell', layout: next };
        }
        const spec = { kind: d.kind, id: d.kind === 'row' ? null : d.id, block: d.kind === 'row' ? find(d.base, d.id) : null, ref: d.ref };
        // Let go beyond the edge of the window: the block in a window of its own (the Mac app), the board as it was.
        const beyond = !!ev && ev.type === 'pointerup' && (ev.clientX < 0 || ev.clientY < 0
          || ev.clientX > (global.innerWidth || 0) || ev.clientY > (global.innerHeight || 0));
        if (beyond && o.window && o.window(spec, { x: ev.screenX, y: ev.screenY })) { done(null, ''); return; }
        // Dropped on another space: the owner carries it there; this board changes through its store.
        if (drop && drop.kind === 'out' && o.outside) {
          done(null, '');
          o.outside.drop(spec, drop.key);
          return;
        }
        let next = null;
        let label = d.kind === 'row' ? 'Pulled a chat out' : 'Moved a block';
        if (drop && drop.kind === 'merge') {
          next = d.kind === 'row' ? mergeRef(layout, d.ref, drop.target) : merge(layout, d.id, drop.target);
          label = 'Merged chats';
        } else if (drop && drop.kind === 'cell') next = drop.layout;
        done(next, label);
      };
      global.addEventListener('pointermove', moveFn);
      global.addEventListener('pointerup', upFn);
      global.addEventListener('pointercancel', upFn);
    }

    // ── the corner: the frame follows the hand, the others make room for the nearest size, it snaps on release ──
    let corner = null;
    function startCorner(e, wrap) {
      e.preventDefault();
      const id = wrap.dataset.id;
      const t0 = find(layout, id);
      if (!t0) return;
      busy = 'corner';
      let g = null;
      const p0 = px(t0);
      corner = { id, base: clone(layout), sx: e.clientX, sy: e.clientY, w0: p0.width, h0: p0.height, w: t0.w, h: t0.h, next: null, raf: 0, cx: e.clientX, cy: e.clientY };
      el.classList.add('is-corner');
      wrap.classList.add('is-resizing');
      const label = make('span', 'lex-board-size', `${t0.w}×${t0.h}`);
      wrap.appendChild(label);
      showSlot(t0);
      const step = () => {
        if (!corner) return;
        corner.raf = 0;
        const W = Math.max(m.cw, corner.w0 + (corner.cx - corner.sx));
        const H = Math.max(m.rh, corner.h0 + (corner.cy - corner.sy));
        wrap.style.width = `${W}px`;
        wrap.style.height = `${H}px`;
        const s = snap((W + GAP) / m.sx, (H + GAP) / m.sy);
        if (s.w === corner.w && s.h === corner.h) return;
        corner.w = s.w;
        corner.h = s.h;
        label.textContent = `${s.w}×${s.h}`;
        const next = clone(corner.base);
        const out = resizeTo(next.tiles, baseOf(corner.base.tiles), id, s.w, s.h);
        if (!out) return;
        applyOut(next.tiles, out);
        corner.next = next;
        shown = next;
        showSlot(find(next, id));
        arrange();
      };
      const moveFn = (ev) => {
        if (!corner) return;
        corner.cx = ev.clientX;
        corner.cy = ev.clientY;
        if (!corner.raf) corner.raf = (global.requestAnimationFrame || ((f) => setTimeout(f, 16)))(step);
      };
      const upFn = () => {
        global.removeEventListener('pointermove', moveFn);
        global.removeEventListener('pointerup', upFn);
        global.removeEventListener('pointercancel', upFn);
        if (g) g.stop();
        if (!corner) return;
        if (corner.raf && global.cancelAnimationFrame) global.cancelAnimationFrame(corner.raf);
        el.classList.remove('is-corner');
        wrap.classList.remove('is-resizing');
        label.remove();
        slot.remove();
        swallowClick();
        const c = corner;
        corner = null;
        done(c.next && !same(c.next, layout) ? c.next : null, 'Block size');
      };
      global.addEventListener('pointermove', moveFn);
      global.addEventListener('pointerup', upFn);
      global.addEventListener('pointercancel', upFn);
      g = gesture(e, upFn);
      g.capture(e.target.closest('.lex-board-grip') || wrap);
    }

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || busy || focusId || locked) return;
      const wrap = e.target.closest('.lex-board-block');
      if (!wrap || !grid.contains(wrap)) return;
      const grip = e.target.closest('.lex-board-grip');
      if (grip) { startCorner(e, wrap); return; }
      // The press of a line of a list (its own button) is held to pull the line out; any other control is its own.
      const nd = e.target.closest(NO_DRAG);
      const row = e.target.closest(ROWISH + ', ' + rowSel);
      if (nd && !(row && row.contains(nd) && (nd.matches('.lex-section-row-main') || nd === row))) return;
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
    function focus(id) {
      if (!find(layout, id)) return;
      focusId = id;
      // The tile's node moves onto the whole board: what scrolls in it keeps its place (a chat stays where it was read).
      const restore = keepState();
      paintFocus();
      restore();
    }
    function unfocus() {
      if (!focusId) return false;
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
      const next = add(layout, block, Math.max(0, c.x - 1), Math.max(0, c.y - 1));
      if (!next) return false;
      done(next, 'Pulled a chat out');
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
      let rows = ROWS;
      for (const t of layout.tiles) {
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
      setLayout,
      refresh,
      still,
      focus,
      unfocus,
      dropAt,
      setLocked(on) { locked = !!on; el.classList.toggle('is-locked', locked); },
      get focused() { return focusId; },
      get busy() { return !!busy; },
      carry,
      // The tile brought into view (a tile added below the screen, the catalog «Add block»).
      reveal: showTile,
    };
  }

  // ── The layout in the account ────────────────────────────────────────────────────────────────────────────────────
  function store(o) {
    const space = o.space || 'today';
    const known = o.known || null;
    const def = normalize(o.def, o.def, known);
    const by = `w${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    let cur = clone(def);
    let stored = null;
    let rev = 0;
    const undoList = [];
    let dirty = null;
    let putting = null;
    let reading = null;
    let ready = false;        // the layout of the account known (its copy on the device or the server's answer)
    const isReady = () => { if (!ready) { ready = true; if (o.onReady) o.onReady(); } };

    function show(next) {
      if (same(next, cur)) return;
      cur = next;
      if (o.onLayout) o.onLayout(clone(cur));
    }
    function take(v, fresh) {
      if (!v || typeof v !== 'object') return;
      if (dirty) return;
      const n = Number(v.rev) || 0;
      if (fresh && stored && n < rev) return;
      stored = v;
      rev = n;
      show(normalize(v.layout, def, known));
    }
    function load() {
      if (reading) return reading;
      reading = Promise.resolve(o.read((v, isFresh) => {
        if (!isFresh && stored) return;
        take(v, !!isFresh);
        if (isFresh || (v && typeof v === 'object')) isReady();
      })).then((x) => { isReady(); return x; }, (e) => { isReady(); console.warn('[board] layout read:', e && e.message); throw e; })
        .finally(() => { reading = null; });
      return reading;
    }
    function flush() {
      if (putting || !dirty) return putting;
      const d = dirty;
      putting = Promise.resolve(o.put({
        p_space: space, p_layout: same(d.layout, def) ? null : d.layout, p_label: d.label || '', p_by: by,
      })).then((v) => {
        if (dirty === d) dirty = null;
        if (v && typeof v === 'object') { stored = v; rev = Number(v.rev) || rev; }
      }, (e) => {
        console.warn('[board] layout write:', e && e.message);
      }).finally(() => {
        putting = null;
        if (dirty && dirty !== d) flush();
      });
      return putting;
    }
    function change(next, label) {
      next = normalize(next, def, known);
      if (same(next, cur)) return false;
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
    function versions() {
      const list = stored && Array.isArray(stored.versions) ? stored.versions : [];
      return list.filter((v) => v && typeof v === 'object').map((v) => ({ label: String(v.label || 'Layout'), at: v.at || null }));
    }
    // A version kept by the server — of the columns too (it is read as the default with its chats).
    function pick(i) {
      const list = stored && Array.isArray(stored.versions) ? stored.versions : [];
      const v = list[i];
      if (!v) return false;
      return change(normalize(v.layout, def, known), 'Version');
    }
    const reset = () => change(clone(def), 'Reset layout');

    const S = global.LexSection;
    const frame = S && o.signals ? S.createFrame({
      title: 'Layout', signals: o.signals, events: ['home_layout'],
      check: (signal) => {
        if (dirty) flush();
        const p = signal && signal.payload;
        if (p && p.id && p.id !== space) return null;
        if (p && p.by === by && Number(p.rev) <= rev) return null;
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

  global.LexBoard = { COLS, ROWS, GAP, PAD, SIZES, MAX_CHAT_TILES, MAX_MEMBERS, MAX_TILES, sizeName, snap, sizeOf, metrics,
    normalize, place, resize, add, addFit, remove, merge, mergeRef, unmerge, take, append, compact, freeSpot, same, chatRef, refKey,
    chatBlock, tile, blockOf, isChat, kindOf, ids, create, store };
})(typeof window !== 'undefined' ? window : globalThis);
