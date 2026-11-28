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
//   LexBoard.PX(r), ROW, GAP, UNITS, MAX_COLS, MIN_W, MIN_R, MAX_R
//   LexBoard.sizeOf(w, r)          → 'strip' | 'S' | 'M' | 'L'
//   LexBoard.normalize(raw, def)   → a valid layout: unknown and repeated blocks out, the missing ones into the last
//                                    column, at most 4 columns, widths 2…12 adding up to 12, heights 1…16
//   LexBoard.tidy(l), move(l, id, ci, idx), split(l, id, at), setWidth(l, i, w), resize(l, id, w, r), same(a, b)
//                                  — pure: a new layout, or null when the change cannot be made
//   LexBoard.create({ render(id, dims), onChange(layout, label), handle })
//        render(id, { w, r, size, height, full }) → the node of the block, or null — not drawn
//        → { el, layout, setLayout(l), refresh(), still(render) → a static copy, focus(id), unfocus(), focused, busy }
//   LexBoard.store({ space, def, read(show), put(body), signals, onLayout(layout) })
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

  const int = (v, lo, hi, d) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  const clone = (l) => JSON.parse(JSON.stringify(l));
  const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; } };

  // The size of a block by its width and height: one row — a strip (the head alone); two rows or two twelfths — small
  // (a number, faces, one line); four twelfths and five rows — large (everything, as the board was before); between —
  // medium (the lines that fit).
  function sizeOf(w, r) {
    if (r <= 1) return 'strip';
    if (r <= 2 || w <= 2) return 'S';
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
  function normalize(raw, def) {
    const ids = idsOf(def);
    const rOf = Object.fromEntries(def.cols.flatMap((c) => c.blocks.map((b) => [b.id, b.r])));
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.cols)) return clone(def);
    const seen = new Set();
    const cols = [];
    for (const c of raw.cols) {
      if (!c || typeof c !== 'object' || !Array.isArray(c.blocks)) continue;
      const blocks = [];
      for (const b of c.blocks) {
        const id = b && typeof b === 'object' ? String(b.id) : '';
        if (!ids.includes(id) || seen.has(id)) continue;
        seen.add(id);
        blocks.push({ id, r: int(b.r, MIN_R, MAX_R, rOf[id]) });
      }
      cols.push({ w: int(c.w, MIN_W, UNITS, MIN_W), blocks });
    }
    while (cols.length > MAX_COLS) {
      const x = cols.pop();
      cols[cols.length - 1].blocks.push(...x.blocks);
    }
    const out = { cols };
    for (const id of ids) {
      if (seen.has(id)) continue;
      if (!out.cols.length) out.cols.push({ w: UNITS, blocks: [] });
      out.cols[out.cols.length - 1].blocks.push({ id, r: rOf[id] });
    }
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

  // ── The board on the screen ──────────────────────────────────────────────────────────────────────────────────────
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function create(o) {
    const handleSel = o.handle || '.lex-today-head';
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
      const node = render(b.id, dims);
      if (!node) return null;
      const wrap = make('div', 'lex-board-block');
      wrap.dataset.id = b.id;
      wrap.dataset.size = dims.size;
      wrap.style.height = `${dims.height}px`;
      wrap.appendChild(node);
      return wrap;
    }
    function paint() {
      cols.replaceChildren();
      layout.cols.forEach((c, ci) => {
        if (ci > 0) {
          const g = make('div', 'lex-board-gutter');
          g.dataset.i = String(ci - 1);
          g.setAttribute('aria-hidden', 'true');
          cols.appendChild(g);
        }
        const col = make('div', 'lex-board-col');
        col.dataset.ci = String(ci);
        col.style.flex = `${c.w} 1 0`;
        for (const b of c.blocks) {
          const wrap = blockEl(b, c.w, o.render);
          if (!wrap) continue;
          const grip = make('span', 'lex-board-grip');
          grip.setAttribute('aria-hidden', 'true');
          wrap.appendChild(grip);
          if (busy === 'drag' && drag && drag.id === b.id) wrap.classList.add('is-dragging');
          if (tag && tag.id === b.id) {
            wrap.classList.add('is-resizing');
            wrap.appendChild(make('span', 'lex-board-size', tag.text));
          }
          col.appendChild(wrap);
        }
        cols.appendChild(col);
      });
      paintFocus();
    }
    function paintFocus() {
      el.classList.toggle('has-focus', !!focusId);
      if (!focusId) { if (focusEl) { focusEl.remove(); focusEl = null; } return; }
      if (!locate(layout, focusId)) { focusId = null; paintFocus(); return; }
      const height = Math.max(PX(MIN_R), el.clientHeight - 2 * GAP);
      const node = o.render(focusId, { w: UNITS, r: MAX_R, size: 'L', height, full: true });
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
      cols.querySelectorAll('.lex-board-gutter.is-new').forEach((g) => g.classList.remove('is-new'));
      ins.remove();
    }
    function showIns(x, y, w, h) {
      const cr = cols.getBoundingClientRect();
      Object.assign(ins.style, { left: `${x - cr.left}px`, top: `${y - cr.top}px`, width: `${w}px`, height: `${h}px` });
      cols.appendChild(ins);
    }
    function dropAt(x, y) {
      clearMarks();
      drag.drop = null;
      const t = document.elementFromPoint(x, y);
      if (!t || !cols.contains(t)) return;
      const gut = t.closest('.lex-board-gutter');
      if (gut) {
        const at = Number(gut.dataset.i) + 1;
        if (split(layout, drag.id, at)) { gut.classList.add('is-new'); drag.drop = { kind: 'split', at }; }
        return;
      }
      const colEl = t.closest('.lex-board-col');
      if (!colEl) return;
      const ci = Number(colEl.dataset.ci);
      const cr = colEl.getBoundingClientRect();
      if (x < cr.left + EDGE || x > cr.right - EDGE) {
        const at = x < cr.left + EDGE ? ci : ci + 1;
        if (split(layout, drag.id, at)) {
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
    function startDrag(e, wrap) {
      const r = wrap.getBoundingClientRect();
      drag = { id: wrap.dataset.id, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: Math.min(e.clientY - r.top, 40),
        w: r.width, h: Math.min(r.height, 260), started: false, drop: null, ghost: null };
      const moveFn = (ev) => {
        if (!drag) return;
        if (!drag.started) {
          if (Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) < SLOP) return;
          drag.started = true;
          busy = 'drag';
          const src = cols.querySelector(`.lex-board-block[data-id="${drag.id}"]`);
          drag.ghost = (src || wrap).cloneNode(true);
          drag.ghost.className = 'lex-board-block lex-board-ghost';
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
        let next = null;
        if (drop && drop.kind === 'slot') next = move(layout, d.id, drop.ci, drop.idx);
        else if (drop && drop.kind === 'split') next = split(layout, d.id, drop.at);
        done(next, drop && drop.kind === 'split' ? 'New column' : 'Moved a block');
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
      if (!head || e.target.closest('button, a, input, textarea, [contenteditable]')) return;
      const wrap = head.closest('.lex-board-block');
      if (wrap && cols.contains(wrap)) startDrag(e, wrap);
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
      paintFocus();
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
    };
  }

  // ── The layout in the account ────────────────────────────────────────────────────────────────────────────────────
  function store(o) {
    const space = o.space || 'today';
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
      show(normalize(v.layout, def));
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
      next = normalize(next, def);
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
      return change(normalize(v.layout, def), 'Version');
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

  global.LexBoard = { PX, ROW, GAP, UNITS, MAX_COLS, MIN_W, MIN_R, MAX_R, sizeOf, normalize, tidy, move, split, setWidth, resize,
    same, create, store };
})(typeof window !== 'undefined' ? window : globalThis);
