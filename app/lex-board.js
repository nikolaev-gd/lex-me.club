// lex-board.js — the board of blocks of a wide window (zahod 2 of docs/PLAN-HOME-BLOCKS.md; ios/Lex/STANDARD.md В7.89,
// В7.97; docs/spec/20-chat.md, «Главная на компьютере», «Раскладка доски»). The page and the Mac app only, the window of
// 900 and wider; the iPhone and the extension have no board.
//
// A layout is columns of blocks: { cols: [{ w, blocks: [{ id, r }] }] }. A column's width `w` is in twelfths of the
// board, the widths add up to 12, at most 4 columns, none narrower than 2. A block's height `r` is in rows: a row is
// 52 and 12 lie between two rows, so a block of r rows is PX(r) = r·52 + (r−1)·12 high. The blocks of a column stand one
// under another, 12 apart: no holes, nothing over anything. The size of a block changes what it says, never its scale
// (sizeOf: a strip, small, medium, large) — what each block says at each size is its owner's (lex-today.js).
//
// What a person does (create):
//   • the head of a block dragged: a yellow line shows the place — between the blocks of a column, or at the edge of a
//     column or on the line between two columns: a new column (up to 4), which takes half the width of its wider
//     neighbour. A column left empty goes, its width to its neighbour;
//   • the line between two columns dragged: their widths, by a twelfth;
//   • the corner at the bottom right of a block dragged: its width (its column's, against the neighbour) by a twelfth
//     and its height by a row; a label «N of 12 × R» stands in the block while it is dragged;
//   • a double click on the head: the block on the whole board (always large), Escape — back.
// Every change is handed to onChange(layout, label) when the hand is lifted: nothing is written while the mouse moves.
// No message pops up after a change (Gennady, 28.11.2026): undo is ⌘Z and «Undo» in ⋯ of the thin bar (store, below).
//
// The store (store) keeps the layout of a space in the account (user_settings.data.homeLayout, supabase/migrations/
// home_layout.sql: lex_home_layout, lex_home_layout_put): the copy on the device draws the first frame, the server's
// answer takes its place; a change is written at once; the signal «home_layout» of another window reads it again (its
// own echo — its `by` and `rev` — reads nothing). Undo is this window's: up to 50 layouts it stood in; the versions are
// the account's: up to 8 layouts that stood before, kept by the server.
//
// Chat blocks (zahod 3): a block can be a chat — `{ id: 'c…', r, chats: [ref, …] }`, a ref being what reopens that chat
// (chatRef: chatKey or order, source, tab, folder, title, client, photo, kind). A row of a list block dragged out onto
// the board becomes one (insert, insertSplit), a chat block or a row dropped on a chat block joins it (merge, mergeRef:
// one block, a tab per chat), «Unmerge» splits it again (unmerge), «Remove» takes it off the board (remove). The tab a
// merged block shows is the window's, not the layout's. At most 12 chat blocks, at most 6 chats in one.
// The live chat (the one shared chat view and field of the window, wc-app.js) stands in a chat block: a block whose
// render gives the same node as the last time keeps its wrap, and a paint never takes it out of the page unless the
// layout moved it (then its scroll and its focus are put back: `[data-board-scroll]` inside it, the focused field).
// A message or a file of a chat is carried onto another chat block by `carry` (no layout change: the owner fills the
// target's field — nothing is sent).
//
// Spaces (zahod 4): every space of the main page is a board of its own — its own layout (a key of homeLayout), its own
// store. A block carried onto the entry of another space in the rail (create's `outside`) leaves this board (take) and
// stands at the end of the first column of that one (append). A space may hold any block its owner knows (`known`, not
// only its default), and a block of its default carried away is written in the layout's `away` so that normalize does
// not put it back.
//
//   LexBoard.PX(r), ROW, GAP, UNITS, MAX_COLS, MIN_W, MIN_R, MAX_R
//   LexBoard.sizeOf(w, r)          → 'strip' | 'S' | 'M' | 'L'
//   LexBoard.normalize(raw, def, known)
//                                  → a valid layout: unknown and repeated blocks out (known — { id: rows } of the blocks
//                                    that may stand here besides the default's), the missing ones of the default into the
//                                    last column unless `away`, at most 4 columns, widths 2…12 adding up to 12, heights 1…16
//   LexBoard.tidy(l), move(l, id, ci, idx), split(l, id, at), setWidth(l, i, w), resize(l, id, w, r), same(a, b),
//            insert(l, block, ci, idx), insertSplit(l, block, at), merge(l, fromId, toId), mergeRef(l, ref, toId),
//            unmerge(l, id), remove(l, id), append(l, block)
//                                  — pure: a new layout, or null when the change cannot be made
//   LexBoard.take(l, id, def)      → { layout, block } — any block off the board (one of the default goes `away`), or null
//   LexBoard.chatRef(c), refKey(ref), chatBlock(refs, r), blockOf(l, id), isChat(block)
//   LexBoard.create({ render(id, dims, block), onChange(layout, label), handle, rowSel, outside })
//        render(id, { w, r, size, height, full }, block) → the node of the block, or null — not drawn
//        rowSel — a row of a list that can be pulled out (default [data-board-row]); its ref is el.__boardRef
//        outside — a place off the board a block or a row can be dropped on (the entry of another space in the rail):
//          { over(x, y, el, kind) → a key or null (it lights its place), clear(), drop({ kind, id, block }, key) }
//        → { el, layout, setLayout(l), refresh(), still(render) → a static copy, focus(id), unfocus(), focused, busy,
//            carry(pointerEvent, { ghost, accepts(id), drop(id) }) → true when the gesture is taken }
//   LexBoard.store({ space, def, known, read(show), put(body), signals, onLayout(layout) })
//        → { layout, watch(), unwatch(), load(), change(l, label), undo(), canUndo, versions(), pick(i), reset(),
//            isDefault }
(function (global) {
  'use strict';

  const UNITS = 12;
  const MAX_COLS = 4;
  const MIN_W = 2;
  const MIN_R = 1;
  const MAX_R = 16;
  const ROW = 52;
  const GAP = 12;
  const STEP_Y = ROW + GAP;
  // How close to the edge of a column a block dropped makes a new column there.
  const EDGE = 24;
  // How far the mouse goes before a press on the head becomes a drag.
  const SLOP = 6;
  const UNDO_MAX = 50;
  const PX = (r) => r * ROW + (r - 1) * GAP;
  // Chat blocks: their ids, how many, how many chats in one, the height a pulled-out chat gets.
  const CHAT_ID = /^c[a-z0-9]{4,24}$/;
  const MAX_CHAT_BLOCKS = 12;
  const MAX_MEMBERS = 6;
  const CHAT_R = 6;

  const int = (v, lo, hi, d) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  const clone = (l) => JSON.parse(JSON.stringify(l));
  const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; } };

  // The size of a block by its width and height: one row — a strip (the head alone); two rows, or two twelfths up to
  // three rows — small (a number, faces, one line); four twelfths and five rows — large (everything, as the board was
  // before); between — medium (the lines that fit). A narrow block that is tall is a list (zahod 3: a «Day» of two
  // twelfths and eight rows said one line, the all-day event alone).
  function sizeOf(w, r) {
    if (r <= 1) return 'strip';
    if (r <= 2 || (w <= 2 && r <= 3)) return 'S';
    if (w >= 4 && r >= 5) return 'L';
    return 'M';
  }

  // The widths add up to 12, none under 2: what is missing goes to the last column, what is too much comes off the widest.
  function fixWidths(cols) {
    if (!cols.length) return;
    for (const c of cols) c.w = int(c.w, MIN_W, UNITS, MIN_W);
    let sum = cols.reduce((a, c) => a + c.w, 0);
    if (sum < UNITS) cols[cols.length - 1].w += UNITS - sum;
    while (sum > UNITS) {
      const widest = cols.reduce((m, c) => (c.w > m.w ? c : m), cols[0]);
      if (widest.w <= MIN_W) break;
      widest.w -= 1;
      sum -= 1;
    }
  }
  // An empty column goes, its width to the neighbour on its left (the first one's — to the right).
  function tidy(l) {
    const cols = l.cols;
    for (let i = cols.length - 1; i >= 0; i--) {
      if (cols[i].blocks.length) continue;
      const w = cols[i].w;
      cols.splice(i, 1);
      const n = cols[i - 1] || cols[i];
      if (n) n.w += w;
    }
    fixWidths(cols);
    return l;
  }
  const idsOf = (l) => l.cols.flatMap((c) => c.blocks.map((b) => b.id));

  // ── chat blocks ──
  // What reopens a chat, and nothing more (the layout is written whole on every change, at most 20000 characters).
  const REF_KEYS = ['chatKey', 'order', 'source', 'tab', 'folder', 'title', 'client', 'photo', 'kind'];
  function chatRef(c) {
    if (!c || typeof c !== 'object') return null;
    const out = {};
    for (const k of REF_KEYS) {
      let v = c[k];
      if (typeof v === 'number' && Number.isFinite(v)) v = String(v);
      if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, k === 'photo' ? 300 : 160);
    }
    if (!out.chatKey && !out.order) return null;
    if (!out.title) out.title = 'Chat';
    return out;
  }
  const refKey = (c) => (c && (c.chatKey || (c.order ? `profi:${c.order}` : ''))) || '';
  const isChat = (b) => !!(b && Array.isArray(b.chats) && b.chats.length);
  const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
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
  function chatBlock(refs, r) {
    const chats = members(refs).slice(0, MAX_MEMBERS);
    return chats.length ? { id: newId(), r: int(r, MIN_R, MAX_R, CHAT_R), chats } : null;
  }
  const chatCount = (l) => l.cols.reduce((n, c) => n + c.blocks.filter(isChat).length, 0);

  // A block that may stand on a board without being one of its default: the rows it gets when it comes (known[id]).
  const DEF_R = 6;
  function normalize(raw, def, known) {
    const ids = idsOf(def);
    const rOf = Object.fromEntries(def.cols.flatMap((c) => c.blocks.map((b) => [b.id, b.r])));
    const extra = known && typeof known === 'object' ? known : {};
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.cols)) return clone(def);
    const seen = new Set();
    const cols = [];
    let nChats = 0;
    for (const c of raw.cols) {
      if (!c || typeof c !== 'object' || !Array.isArray(c.blocks)) continue;
      const blocks = [];
      for (const b of c.blocks) {
        const id = b && typeof b === 'object' ? String(b.id) : '';
        if (seen.has(id)) continue;
        if (CHAT_ID.test(id) && Array.isArray(b.chats)) {
          const chats = members(b.chats).slice(0, MAX_MEMBERS);
          if (!chats.length || nChats >= MAX_CHAT_BLOCKS) continue;
          nChats++;
          seen.add(id);
          blocks.push({ id, r: int(b.r, MIN_R, MAX_R, CHAT_R), chats });
          continue;
        }
        const mine = ids.includes(id);
        if (!mine && !Object.prototype.hasOwnProperty.call(extra, id)) continue;
        seen.add(id);
        blocks.push({ id, r: int(b.r, MIN_R, MAX_R, mine ? rOf[id] : int(extra[id], MIN_R, MAX_R, DEF_R)) });
      }
      cols.push({ w: int(c.w, MIN_W, UNITS, MIN_W), blocks });
    }
    while (cols.length > MAX_COLS) {
      const x = cols.pop();
      cols[cols.length - 1].blocks.push(...x.blocks);
    }
    const out = { cols };
    // The blocks of the default carried away to another space: not put back.
    const away = new Set((Array.isArray(raw.away) ? raw.away : []).map(String).filter((id) => ids.includes(id) && !seen.has(id)));
    for (const id of ids) {
      if (seen.has(id) || away.has(id)) continue;
      if (!out.cols.length) out.cols.push({ w: UNITS, blocks: [] });
      out.cols[out.cols.length - 1].blocks.push({ id, r: rOf[id] });
    }
    if (away.size) out.away = ids.filter((id) => away.has(id));
    return tidy(out);
  }
  function locate(l, id) {
    for (let ci = 0; ci < l.cols.length; ci++) {
      const bi = l.cols[ci].blocks.findIndex((b) => b.id === id);
      if (bi >= 0) return { ci, bi, col: l.cols[ci], b: l.cols[ci].blocks[bi] };
    }
    return null;
  }
  // The block into column ci at the place idx among the other blocks of that column.
  function move(l, id, ci, idx) {
    const out = clone(l);
    const at = locate(out, id);
    const col = out.cols[ci];
    if (!at || !col) return null;
    at.col.blocks.splice(at.bi, 1);
    col.blocks.splice(Math.max(0, Math.min(idx, col.blocks.length)), 0, at.b);
    return tidy(out);
  }
  // The block into a new column at the place `at` (0 — left of the first): the new column takes half of its wider
  // neighbour; no room (4 columns, a neighbour narrower than 4) — null.
  function split(l, id, at) {
    const out = clone(l);
    const src = locate(out, id);
    if (!src) return null;
    const lone = src.col.blocks.length === 1;
    if (out.cols.length - (lone ? 1 : 0) >= MAX_COLS) return null;
    const donor = [out.cols[at - 1], out.cols[at]].filter((c) => c && !(lone && c === src.col)).sort((a, b) => b.w - a.w)[0];
    if (!donor || donor.w < 2 * MIN_W) return null;
    const w = Math.floor(donor.w / 2);
    donor.w -= w;
    const nc = { w, blocks: [] };
    out.cols.splice(at, 0, nc);
    src.col.blocks.splice(src.bi, 1);
    nc.blocks.push(src.b);
    const next = tidy(out);
    return same(next, l) ? null : next;
  }
  // The line between the columns i and i+1: the left one becomes w twelfths, the right one takes the rest.
  function setWidth(l, i, w) {
    const out = clone(l);
    const a = out.cols[i];
    const b = out.cols[i + 1];
    if (!a || !b) return null;
    const total = a.w + b.w;
    a.w = int(w, MIN_W, total - MIN_W, a.w);
    b.w = total - a.w;
    return out;
  }
  // The corner of a block: its column becomes w twelfths against the neighbour on its right (the last one's — on its
  // left), the block r rows.
  function resize(l, id, w, r) {
    const out = clone(l);
    const at = locate(out, id);
    if (!at) return null;
    at.b.r = int(r, MIN_R, MAX_R, at.b.r);
    const ni = out.cols[at.ci + 1] ? at.ci + 1 : at.ci - 1;
    if (ni >= 0 && out.cols[ni]) {
      const total = at.col.w + out.cols[ni].w;
      at.col.w = int(w, MIN_W, total - MIN_W, at.col.w);
      out.cols[ni].w = total - at.col.w;
    }
    return out;
  }

  const blockOf = (l, id) => { const at = locate(l, id); return at ? clone(at.b) : null; };
  // A new block (a chat pulled out of a list) into column ci at the place idx.
  function insert(l, block, ci, idx) {
    if (!isChat(block) || chatCount(l) >= MAX_CHAT_BLOCKS || locate(l, block.id)) return null;
    const out = clone(l);
    const col = out.cols[ci];
    if (!col) return null;
    col.blocks.splice(Math.max(0, Math.min(idx, col.blocks.length)), 0, clone(block));
    return tidy(out);
  }
  // A new block into a new column at `at`: half of its wider neighbour, as split.
  function insertSplit(l, block, at) {
    if (!isChat(block) || chatCount(l) >= MAX_CHAT_BLOCKS || locate(l, block.id)) return null;
    const out = clone(l);
    if (out.cols.length >= MAX_COLS) return null;
    const donor = [out.cols[at - 1], out.cols[at]].filter(Boolean).sort((a, b) => b.w - a.w)[0];
    if (!donor) { out.cols.push({ w: UNITS, blocks: [clone(block)] }); return tidy(out); }
    if (donor.w < 2 * MIN_W) return null;
    const w = Math.floor(donor.w / 2);
    donor.w -= w;
    out.cols.splice(Math.max(0, Math.min(at, out.cols.length)), 0, { w, blocks: [clone(block)] });
    return tidy(out);
  }
  // One chat block dropped on another: one block with the chats of both (the target's place and height).
  function merge(l, fromId, toId) {
    if (fromId === toId) return null;
    const out = clone(l);
    const a = locate(out, fromId);
    const b = locate(out, toId);
    if (!a || !b || !isChat(a.b) || !isChat(b.b)) return null;
    const chats = members(b.b.chats.concat(a.b.chats));
    if (chats.length > MAX_MEMBERS || chats.length === b.b.chats.length) return null;
    b.b.chats = chats;
    a.col.blocks.splice(a.col.blocks.indexOf(a.b), 1);
    return tidy(out);
  }
  // A chat of a list dropped on a chat block: it joins that block.
  function mergeRef(l, ref, toId) {
    const out = clone(l);
    const b = locate(out, toId);
    const r = chatRef(ref);
    if (!b || !r || !isChat(b.b) || b.b.chats.some((c) => refKey(c) === refKey(r)) || b.b.chats.length >= MAX_MEMBERS) return null;
    b.b.chats.push(r);
    return out;
  }
  // A merged block into one block per chat, one under another in its column, each as high as it was.
  function unmerge(l, id) {
    const out = clone(l);
    const at = locate(out, id);
    if (!at || !isChat(at.b) || at.b.chats.length < 2) return null;
    if (chatCount(out) + at.b.chats.length - 1 > MAX_CHAT_BLOCKS) return null;
    const parts = at.b.chats.map((c, i) => ({ id: i ? newId() : at.b.id, r: at.b.r, chats: [c] }));
    at.col.blocks.splice(at.bi, 1, ...parts);
    return out;
  }
  // A chat block off the board (the blocks of the default stay: they are the board's).
  function remove(l, id) {
    const out = clone(l);
    const at = locate(out, id);
    if (!at || !isChat(at.b)) return null;
    at.col.blocks.splice(at.bi, 1);
    return tidy(out);
  }

  // Any block off the board (it goes to another space): the layout without it and the block. A block of the default
  // is written `away`, so that normalize does not put it back. null — no such block.
  function take(l, id, def) {
    const out = clone(l);
    const at = locate(out, id);
    if (!at) return null;
    at.col.blocks.splice(at.bi, 1);
    if (def && Array.isArray(def.cols) && idsOf(def).includes(id)) out.away = [...new Set([...(Array.isArray(out.away) ? out.away : []), id])];
    return { layout: tidy(out), block: clone(at.b) };
  }
  // A block that came from another space: at the end of the first column (an empty board gets its one column of 12).
  // null — it stands here already, or the board has its 12 chat blocks.
  function append(l, block) {
    if (!block || typeof block !== 'object' || !block.id || locate(l, block.id)) return null;
    if (isChat(block) && chatCount(l) >= MAX_CHAT_BLOCKS) return null;
    const out = clone(l);
    if (!out.cols.length) out.cols.push({ w: UNITS, blocks: [] });
    out.cols[0].blocks.push(clone(block));
    if (Array.isArray(out.away)) {
      out.away = out.away.filter((x) => x !== block.id);
      if (!out.away.length) delete out.away;
    }
    return tidy(out);
  }

  // ── The board on the screen ──────────────────────────────────────────────────────────────────────────────────────
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function create(o) {
    const handleSel = o.handle || '.lex-today-head';
    const rowSel = o.rowSel || '[data-board-row]';
    const el = make('div', 'lex-board is-blocks');
    const scroll = make('div', 'lex-board-scroll');
    const cols = make('div', 'lex-board-cols');
    scroll.appendChild(cols);
    el.appendChild(scroll);
    const ins = make('div', 'lex-board-ins');
    ins.setAttribute('aria-hidden', 'true');
    let layout = { cols: [] };
    let busy = null;          // the gesture under way: 'drag' | 'width' | 'corner'
    let wanted = false;       // a refresh asked while a gesture was under way
    let queued = null;        // a layout from outside that came while a gesture was under way
    let focusId = null;
    let focusEl = null;
    let tag = null;           // { id, text } — the label of the size while the corner is dragged

    function blockEl(b, w, render) {
      const r = b.r;
      const dims = { w, r, size: sizeOf(w, r), height: PX(r), full: false };
      const node = render(b.id, dims, b);
      if (!node) return null;
      const wrap = make('div', 'lex-board-block');
      wrap.dataset.id = b.id;
      wrap.dataset.size = dims.size;
      wrap.style.height = `${dims.height}px`;
      wrap.appendChild(node);
      return wrap;
    }
    // The wraps of the last paint, by id: a block whose render gives the same node keeps its wrap (the live chat).
    let wraps = new Map();
    const colEls = [];
    const gutEls = [];
    // The children of `parent` become `kids` in this order, with as few moves as can be: a child that stays where it
    // stands is never taken out of the page (its scroll, its focus, its caret stay).
    function sync(parent, kids) {
      const want = new Set(kids);
      for (const ch of [...parent.children]) if (!want.has(ch) && ch !== ins) ch.remove();
      let at = parent.firstElementChild;
      for (const k of kids) {
        while (at === ins) at = at.nextElementSibling;
        if (k === at) { at = at.nextElementSibling; continue; }
        parent.insertBefore(k, at);
      }
    }
    // What a move of a kept block would lose: the scroll of its lists and the focused field with its caret.
    function keepState() {
      const scrolls = [...el.querySelectorAll('[data-board-scroll]')].map((n) => [n, n.scrollTop]);
      const f = document.activeElement;
      const field = f && el.contains(f) && f !== document.body ? f : null;
      let caret = null;
      try { if (field && typeof field.selectionStart === 'number') caret = [field.selectionStart, field.selectionEnd]; } catch (_) { caret = null; }
      return () => {
        for (const [n, top] of scrolls) if (n.isConnected && Math.abs(n.scrollTop - top) > 1) n.scrollTop = top;
        if (field && field.isConnected && document.activeElement !== field) {
          try { field.focus({ preventScroll: true }); if (caret) field.setSelectionRange(caret[0], caret[1]); } catch (_) { /* gone */ }
        }
      };
    }
    function paint() {
      const restore = keepState();
      const next = new Map();
      const top = [];
      layout.cols.forEach((c, ci) => {
        if (ci > 0) {
          const g = gutEls[ci - 1] || (gutEls[ci - 1] = make('div', 'lex-board-gutter'));
          g.dataset.i = String(ci - 1);
          g.classList.remove('is-new');
          g.setAttribute('aria-hidden', 'true');
          top.push(g);
        }
        const col = colEls[ci] || (colEls[ci] = make('div', 'lex-board-col'));
        col.dataset.ci = String(ci);
        col.style.flex = `${c.w} 1 0`;
        const kids = [];
        for (const b of c.blocks) {
          const dims = { w: c.w, r: b.r, size: sizeOf(c.w, b.r), height: PX(b.r), full: false };
          const node = o.render(b.id, dims, b);
          if (!node) continue;
          let wrap = wraps.get(b.id);
          if (wrap && wrap.firstChild === node && !next.has(b.id)) {
            for (const x of [...wrap.children]) if (x !== node) x.remove();
            wrap.className = 'lex-board-block';
          } else {
            wrap = make('div', 'lex-board-block');
            wrap.appendChild(node);
          }
          wrap.dataset.id = b.id;
          wrap.dataset.size = dims.size;
          wrap.style.height = `${dims.height}px`;
          if (isChat(b)) wrap.dataset.chat = '1'; else delete wrap.dataset.chat;
          const grip = make('span', 'lex-board-grip');
          grip.setAttribute('aria-hidden', 'true');
          wrap.appendChild(grip);
          if (busy === 'drag' && drag && drag.id === b.id) wrap.classList.add('is-dragging');
          if (tag && tag.id === b.id) {
            wrap.classList.add('is-resizing');
            wrap.appendChild(make('span', 'lex-board-size', tag.text));
          }
          next.set(b.id, wrap);
          kids.push(wrap);
        }
        sync(col, kids);
        top.push(col);
      });
      colEls.length = layout.cols.length;
      gutEls.length = Math.max(0, layout.cols.length - 1);
      sync(cols, top);
      wraps = next;
      paintFocus();
      restore();
    }
    function paintFocus() {
      el.classList.toggle('has-focus', !!focusId);
      if (!focusId) { if (focusEl) { focusEl.remove(); focusEl = null; } return; }
      const at = locate(layout, focusId);
      if (!at) { focusId = null; paintFocus(); return; }
      const height = Math.max(PX(MIN_R), el.clientHeight - 2 * GAP);
      const node = o.render(focusId, { w: UNITS, r: MAX_R, size: 'L', height, full: true }, at.b);
      if (!node) { focusId = null; paintFocus(); return; }
      if (!focusEl) focusEl = make('div', 'lex-board-focus');
      const wrap = make('div', 'lex-board-block is-full');
      wrap.dataset.id = focusId;
      wrap.dataset.size = 'L';
      wrap.appendChild(node);
      focusEl.replaceChildren(wrap);
      if (!focusEl.parentNode) el.appendChild(focusEl);
    }
    function refresh() {
      if (busy) { wanted = true; return; }
      paint();
    }
    function setLayout(l) {
      if (busy) { queued = clone(l); return; }
      layout = clone(l);
      paint();
    }
    function done(next, label) {
      busy = null;
      tag = null;
      const changed = next && !same(next, layout);
      if (changed) layout = next;
      else if (queued) layout = queued;
      queued = null;
      wanted = false;
      paint();
      if (changed && o.onChange) o.onChange(clone(layout), label);
    }

    // ── drag a block by its head ──
    let drag = null;
    function clearMarks() {
      if (o.outside && o.outside.clear) o.outside.clear();
      cols.querySelectorAll('.lex-board-gutter.is-new').forEach((g) => g.classList.remove('is-new'));
      cols.querySelectorAll('.lex-board-block.is-merge, .lex-board-block.is-drop').forEach((b) => b.classList.remove('is-merge', 'is-drop'));
      ins.remove();
    }
    // A chat block under the pointer, near its middle: the place to merge into (not the block dragged, not the list a
    // row comes from, not a block that already has that chat).
    function mergeAt(t, x, y) {
      const wrap = t.closest('.lex-board-block');
      if (!wrap || !cols.contains(wrap) || wrap.dataset.id === drag.id || wrap.dataset.id === drag.from) return null;
      const at = locate(layout, wrap.dataset.id);
      if (!at || !isChat(at.b)) return null;
      const ok = drag.kind === 'row' ? !!mergeRef(layout, drag.ref, at.b.id) : !!merge(layout, drag.id, at.b.id);
      if (!ok) return null;
      const r = wrap.getBoundingClientRect();
      const cx = (x - r.left) / r.width;
      const cy = (y - r.top) / r.height;
      return cx > 0.15 && cx < 0.85 && cy > 0.2 && cy < 0.85 ? wrap : null;
    }
    // What a drop at the place would make of the layout, for the block dragged or the row pulled out.
    const canSplit = (at) => (drag.kind === 'row' ? !!insertSplit(layout, drag.block, at) : !!split(layout, drag.id, at));
    function showIns(x, y, w, h) {
      const cr = cols.getBoundingClientRect();
      Object.assign(ins.style, { left: `${x - cr.left}px`, top: `${y - cr.top}px`, width: `${w}px`, height: `${h}px` });
      cols.appendChild(ins);
    }
    function dropAt(x, y) {
      clearMarks();
      drag.drop = null;
      const t = document.elementFromPoint(x, y);
      if (!t || !cols.contains(t)) {
        // Off the board: the entry of another space in the rail takes the block (or the row) there.
        const key = o.outside ? o.outside.over(x, y, t, drag.kind) : null;
        if (key) drag.drop = { kind: 'out', key };
        return;
      }
      const into = mergeAt(t, x, y);
      if (into) { into.classList.add('is-merge'); drag.drop = { kind: 'merge', target: into.dataset.id }; return; }
      // A row over the list it comes from: nothing yet (a press that moved a little is not a new block).
      if (drag.kind === 'row') {
        const own = t.closest('.lex-board-block');
        if (own && own.dataset.id === drag.from) return;
      }
      const gut = t.closest('.lex-board-gutter');
      if (gut) {
        const at = Number(gut.dataset.i) + 1;
        if (canSplit(at)) { gut.classList.add('is-new'); drag.drop = { kind: 'split', at }; }
        return;
      }
      const colEl = t.closest('.lex-board-col');
      if (!colEl) return;
      const ci = Number(colEl.dataset.ci);
      const cr = colEl.getBoundingClientRect();
      if (x < cr.left + EDGE || x > cr.right - EDGE) {
        const at = x < cr.left + EDGE ? ci : ci + 1;
        if (canSplit(at)) {
          drag.drop = { kind: 'split', at };
          showIns(at === ci ? cr.left - 8 : cr.right + 5, cr.top, 3, Math.max(120, Math.min(cr.height, 600)));
          return;
        }
      }
      const others = [...colEl.querySelectorAll(':scope > .lex-board-block')].filter((b) => b.dataset.id !== drag.id);
      let idx = others.findIndex((b) => { const r = b.getBoundingClientRect(); return y < r.top + r.height / 2; });
      if (idx < 0) idx = others.length;
      drag.drop = { kind: 'slot', ci, idx };
      if (!others.length) showIns(cr.left, cr.top, cr.width, 3);
      else if (idx < others.length) { const r = others[idx].getBoundingClientRect(); showIns(r.left, r.top - 8, r.width, 3); }
      else { const r = others[others.length - 1].getBoundingClientRect(); showIns(r.left, r.bottom + 5, r.width, 3); }
    }
    function autoscroll(y) {
      const r = scroll.getBoundingClientRect();
      if (y < r.top + 40) scroll.scrollTop -= 14;
      else if (y > r.bottom - 40) scroll.scrollTop += 14;
    }
    // The click the browser sends right after a gesture ends — eaten once; the next press clears it if no click came.
    function swallowClick() {
      const eat = (ev) => { ev.preventDefault(); ev.stopPropagation(); off(); };
      const off = () => { global.removeEventListener('click', eat, true); global.removeEventListener('pointerdown', off, true); };
      global.addEventListener('click', eat, true);
      global.addEventListener('pointerdown', off, true);
    }
    // The copy under the mouse: the block as it is, or — a block that holds the live chat — its head alone (a copy of the
    // chat would copy the field and its ids).
    function ghostOf(src) {
      if (!src.querySelector('[data-board-scroll]')) return src.cloneNode(true);
      const g = make('div', 'lex-board-block');
      const head = src.querySelector(handleSel);
      const card = make('div', 'lex-today');
      if (head) card.appendChild(head.cloneNode(true));
      g.appendChild(card);
      return g;
    }
    function startDrag(e, wrap, row) {
      const r = (row || wrap).getBoundingClientRect();
      drag = { kind: row ? 'row' : 'block', id: row ? null : wrap.dataset.id, from: row ? wrap.dataset.id : null,
        ref: row ? row.__boardRef : null, block: row ? chatBlock([row.__boardRef]) : null,
        sx: e.clientX, sy: e.clientY, ox: row ? 24 : e.clientX - r.left, oy: row ? 24 : Math.min(e.clientY - r.top, 40),
        w: row ? Math.min(r.width, 320) : r.width, h: row ? r.height : Math.min(r.height, 260), started: false, drop: null, ghost: null };
      if (row && !drag.block) { drag = null; return; }
      const moveFn = (ev) => {
        if (!drag) return;
        if (!drag.started) {
          if (Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) < SLOP) return;
          drag.started = true;
          busy = 'drag';
          const src = drag.id ? cols.querySelector(`.lex-board-block[data-id="${drag.id}"]`) : null;
          if (row) {
            drag.ghost = make('div', 'lex-board-ghost is-row');
            drag.ghost.appendChild(row.cloneNode(true));
          } else {
            drag.ghost = ghostOf(src || wrap);
            drag.ghost.className = 'lex-board-block lex-board-ghost';
          }
          drag.ghost.setAttribute('aria-hidden', 'true');
          Object.assign(drag.ghost.style, { width: `${drag.w}px`, height: `${drag.h}px` });
          el.appendChild(drag.ghost);
          if (src) src.classList.add('is-dragging');
          el.classList.add('is-dragging');
          try { const s = global.getSelection && global.getSelection(); if (s) s.removeAllRanges(); } catch (_) { /* none */ }
        }
        drag.ghost.style.left = `${ev.clientX - drag.ox}px`;
        drag.ghost.style.top = `${ev.clientY - drag.oy}px`;
        autoscroll(ev.clientY);
        dropAt(ev.clientX, ev.clientY);
      };
      const upFn = () => {
        global.removeEventListener('pointermove', moveFn);
        global.removeEventListener('pointerup', upFn);
        global.removeEventListener('pointercancel', upFn);
        const d = drag;
        drag = null;
        if (!d) return;
        if (d.ghost) d.ghost.remove();
        clearMarks();
        el.classList.remove('is-dragging');
        if (!d.started) return;
        // The click that ends a drag is not a press: a link of the head the drag began on stays where it is.
        swallowClick();
        const drop = d.drop;
        // Dropped on another space: the owner carries it there; this board changes through its store.
        if (drop && drop.kind === 'out' && o.outside) {
          done(null, '');
          o.outside.drop({ kind: d.kind, id: d.id, block: d.block }, drop.key);
          return;
        }
        let next = null;
        let label = 'Moved a block';
        if (d.kind === 'row') {
          label = 'Pulled a chat out';
          if (drop && drop.kind === 'slot') next = insert(layout, d.block, drop.ci, drop.idx);
          else if (drop && drop.kind === 'split') next = insertSplit(layout, d.block, drop.at);
          else if (drop && drop.kind === 'merge') { next = mergeRef(layout, d.ref, drop.target); label = 'Merged chats'; }
        } else if (drop && drop.kind === 'slot') next = move(layout, d.id, drop.ci, drop.idx);
        else if (drop && drop.kind === 'split') { next = split(layout, d.id, drop.at); label = 'New column'; }
        else if (drop && drop.kind === 'merge') { next = merge(layout, d.id, drop.target); label = 'Merged chats'; }
        done(next, label);
      };
      global.addEventListener('pointermove', moveFn);
      global.addEventListener('pointerup', upFn);
      global.addEventListener('pointercancel', upFn);
    }

    // ── the line between two columns, the corner of a block ──
    const unitPx = () => (cols.clientWidth - Math.max(0, layout.cols.length - 1) * GAP) / UNITS;
    function gesture(e, kind, step, label) {
      e.preventDefault();
      busy = kind;
      const sx = e.clientX;
      const sy = e.clientY;
      const unit = Math.max(1, unitPx());
      const base = layout;
      let last = layout;
      el.classList.add(kind === 'width' ? 'is-widths' : 'is-corner');
      const moveFn = (ev) => {
        const next = step(base, Math.round((ev.clientX - sx) / unit), Math.round((ev.clientY - sy) / STEP_Y));
        if (!next) return;
        const changed = !same(next, last);
        last = next;
        layout = next;
        if (changed || kind === 'corner') paint();
      };
      const upFn = () => {
        global.removeEventListener('pointermove', moveFn);
        global.removeEventListener('pointerup', upFn);
        global.removeEventListener('pointercancel', upFn);
        el.classList.remove('is-widths', 'is-corner');
        layout = base;
        done(same(last, base) ? null : last, label);
      };
      global.addEventListener('pointermove', moveFn);
      global.addEventListener('pointerup', upFn);
      global.addEventListener('pointercancel', upFn);
      moveFn(e);
    }
    function startWidth(e, gut) {
      const i = Number(gut.dataset.i);
      const w0 = layout.cols[i] && layout.cols[i].w;
      if (w0 == null) return;
      gesture(e, 'width', (base, dx) => setWidth(base, i, w0 + dx), 'Column widths');
    }
    function startCorner(e, wrap) {
      const id = wrap.dataset.id;
      const at = locate(layout, id);
      if (!at) return;
      const w0 = at.col.w;
      const r0 = at.b.r;
      gesture(e, 'corner', (base, dx, dy) => {
        const next = resize(base, id, w0 + dx, r0 + dy);
        const now = next && locate(next, id);
        if (now) tag = { id, text: `${now.col.w} of ${UNITS} × ${now.b.r}` };
        return next;
      }, 'Block size');
    }

    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || busy || focusId) return;
      const grip = e.target.closest('.lex-board-grip');
      if (grip && cols.contains(grip)) { startCorner(e, grip.closest('.lex-board-block')); return; }
      const gut = e.target.closest('.lex-board-gutter');
      if (gut && cols.contains(gut)) { startWidth(e, gut); return; }
      const head = e.target.closest(handleSel);
      if (head && !e.target.closest('button, a, input, textarea, [contenteditable]')) {
        const wrap = head.closest('.lex-board-block');
        if (wrap && cols.contains(wrap)) startDrag(e, wrap);
        return;
      }
      // A row of a list that holds a chat: pulled out onto the board it is a block of its own (a press stays a press).
      const row = e.target.closest(rowSel);
      if (row && row.__boardRef && !e.target.closest('input, textarea, [contenteditable], .lex-chat-more, .lex-row-more')) {
        const wrap = row.closest('.lex-board-block');
        if (wrap && cols.contains(wrap)) startDrag(e, wrap, row);
      }
    });
    el.addEventListener('dblclick', (e) => {
      const head = e.target.closest(handleSel);
      if (!head || e.target.closest('button, a, input, textarea, [contenteditable]')) return;
      const wrap = head.closest('.lex-board-block');
      if (!wrap) return;
      if (focusId) unfocus(); else focus(wrap.dataset.id);
    });
    function focus(id) {
      if (!locate(layout, id)) return;
      focusId = id;
      paintFocus();
    }
    function unfocus() {
      if (!focusId) return false;
      focusId = null;
      paint();
      return true;
    }
    // A message or a file carried onto a chat block (forwarding, decision 13): no layout change. The pointer is taken
    // once it moved SLOP; the block under it that `accepts` is lit (is-drop); a release over it is `drop(id)`.
    function carry(e, spec) {
      if (busy || focusId || e.button !== 0 || !spec) return false;
      const st = { sx: e.clientX, sy: e.clientY, started: false, target: null, ghost: null };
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
        }
        st.ghost.style.left = `${ev.clientX - 16}px`;
        st.ghost.style.top = `${ev.clientY - 16}px`;
        autoscroll(ev.clientY);
        clearMarks();
        st.target = null;
        const t = document.elementFromPoint(ev.clientX, ev.clientY);
        const wrap = t && t.closest ? t.closest('.lex-board-block') : null;
        if (wrap && cols.contains(wrap) && spec.accepts(wrap.dataset.id)) { wrap.classList.add('is-drop'); st.target = wrap.dataset.id; }
      };
      const upFn = () => {
        global.removeEventListener('pointermove', moveFn);
        global.removeEventListener('pointerup', upFn);
        global.removeEventListener('pointercancel', upFn);
        if (!st.started) return;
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

    // A static copy of the board at this layout (no handles): the skeleton and the empty places stand where the blocks
    // will stand, so nothing moves when they come.
    function still(render) {
      const n = make('div', 'lex-board is-blocks is-still');
      const s = make('div', 'lex-board-scroll');
      const c = make('div', 'lex-board-cols');
      layout.cols.forEach((col, ci) => {
        if (ci > 0) c.appendChild(make('div', 'lex-board-gutter'));
        const ce = make('div', 'lex-board-col');
        ce.style.flex = `${col.w} 1 0`;
        for (const b of col.blocks) { const w = blockEl(b, col.w, render); if (w) ce.appendChild(w); }
        c.appendChild(ce);
      });
      s.appendChild(c);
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
      get focused() { return focusId; },
      get busy() { return !!busy; },
      carry,
    };
  }

  // ── The layout in the account ────────────────────────────────────────────────────────────────────────────────────
  function store(o) {
    const space = o.space || 'today';
    const known = o.known || null;
    const def = normalize(o.def, o.def);
    const by = `w${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    let cur = clone(def);
    let stored = null;       // what the server keeps: { layout, rev, by, at, label, versions }
    let rev = 0;
    let undoList = [];
    let dirty = null;        // { layout, label } not written yet
    let putting = null;
    let reading = null;

    function show(next) {
      if (same(next, cur)) return;
      cur = next;
      if (o.onLayout) o.onLayout(clone(cur));
    }
    function take(v, fresh) {
      if (!v || typeof v !== 'object') return;
      if (dirty) return;   // a change of this window not written yet stands over everything read
      const n = Number(v.rev) || 0;
      if (fresh && stored && n < rev) return;
      stored = v;
      rev = n;
      show(normalize(v.layout, def, known));
    }
    function load() {
      if (reading) return reading;
      reading = Promise.resolve(o.read((v, isFresh) => {
        // The copy draws only the first frame.
        if (!isFresh && stored) return;
        take(v, !!isFresh);
      })).catch((e) => { console.warn('[board] layout read:', e && e.message); throw e; })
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
    function pick(i) {
      const list = stored && Array.isArray(stored.versions) ? stored.versions : [];
      const v = list[i];
      if (!v) return false;
      return change(normalize(v.layout, def, known), 'Version');
    }
    const reset = () => change(clone(def), 'Reset layout');

    // The signal of another window: read again. This window's own write comes back with its `by` and a `rev` it knows.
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

  global.LexBoard = { PX, ROW, GAP, UNITS, MAX_COLS, MIN_W, MIN_R, MAX_R, MAX_CHAT_BLOCKS, MAX_MEMBERS, sizeOf, normalize, tidy,
    move, split, setWidth, resize, same, insert, insertSplit, merge, mergeRef, unmerge, remove, take, append, chatRef, refKey,
    chatBlock, blockOf, isChat, create, store };
})(typeof window !== 'undefined' ? window : globalThis);
