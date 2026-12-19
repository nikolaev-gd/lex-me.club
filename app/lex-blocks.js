// lex-blocks.js — the blocks of a place on a wide window, as the split view of Claude (Gennady 18.12.2026, the canvas
// https://claude.ai/artifact/SG9NEok6JoZqVLVvGhPiUD; docs/spec/20-chat.md, «Главная на компьютере: боковая панель и блоки»;
// ios/Lex/STANDARD.md, «Блоки рядом и снизу»). The page and the Mac app only, the window of 1100 and wider; the iPhone and a
// narrow window have no blocks. It replaces the board of tiles 8 × 6 (lex-board.js, 29.11–18.12.2026).
//
// A place (Main, People, Agents, Docs, «Ждёт тебя», Gennady's own spaces) holds its own blocks: up to 3 columns, in a
// column up to 2 blocks one under the other. 8 between them and round them; a border between two columns or two blocks
// of a column is a sash of 8 (VS Code's sash is 4, Zed's handle 6 — ours is the gap itself), dragged — the two sides share
// the pixels (a block no smaller than 240 × 160, VS Code's editor 220 × 70), a double click — even (VS Code grid.ts
// 725–756, Zed a reset). The last column ends 52 above the bottom of the window: the button of the window of Lex stands
// in that corner (44, 8 from the edges). No block holds a frame of selection and none is taken off by Delete (Gennady
// 18.12.2026: «синюю окантовку убрать, визуальную блочность оставить»): the block picked has only its name brighter.
//
// Every block has the head of a chat (В7.140): left — the pill 36 of its name (the content's own for a chat and a page,
// the engine's for the others — `o.headOf`), right — ⋯ (the menu of the block, `o.menu`) and × (`o.close`), 36 each,
// through 6. No band and no line under it.
//
// A thing carried onto a block (a row of the sidebar, a place of the sidebar, a row of a list in a block): the right third
// of the block — a new block right of it (a new column), the bottom third — under it; the middle — in its place; past the
// limit (3 columns, 2 in a column) — in its place. Zones as VS Code editorDropTarget.ts (10 %) and Zed pane.rs (20 %), wider:
// three targets only. The zone lights as the block will stand: the right or the bottom half, or the whole block —
// `--bg-hover` with a line of `--line-strong`, 120 ms. A place with no blocks — the whole area. Under the hand — the pill
// 36 of its face and name. It starts after 6 px. Let go elsewhere — nothing changes.
//
// THE LIVE NODES. A block whose render gives the same node keeps its wrap, and the wraps are absolutely placed children of
// one element that are never reordered: a change of the layout is new coordinates, not a move in the page — the live chat
// (its frame in the layer of webchat/wc-board-live.js) and a live document keep their scroll, focus and caret.
//
// The layout (the account keeps it: user_settings.data.homeLayout.<place>-v1 through lex_home_layout_put, supabase/
// migrations/home_layout.sql — the door wants an object with `cols`, so `cols: []` stands beside):
//   { v: 1, cols: [], blocks: [[block, block?], …], widths?: [share…], active: id | null, lex: { chat? }, more?: [tile…],
//     from?: { key, rev } }
//   block = { id, kind, ref?, chats?, path?, split?, hide?, share? } — share: of the height of its column (two in it)
// The first time a place has no `-v1`, the layout of the board of before is carried once (lex-blocks-migrate.js plan), checked «nothing is lost» before it is written; the keys of before are never written nor deleted.
//
//   LexBlocks.KEY(place), MIN_W, MIN_H, MAX_COLS, MAX_ROWS, GAP, CORNER_ROOM, SLOP, LIST_MIN, LEAF_MIN, LEVELS_MAX,
//            levelsPx(width) — the parts a place of that width shows side by side, cellsOf(width, height), sizeOf(w, h)
//   LexBlocks.chatRef(c), refKey(ref), isChat(b), kindOf(id), newId(prefix), cleanRef, cleanPath, cleanSplit, members
//   LexBlocks.clean(raw) → a valid layout; flat(l) → the blocks in reading order; blockOf(l, id) → a copy; ids(l), where(l, id)
//   LexBlocks.put(l, block, target, zone) — zone 'right' | 'bottom' | 'center' | 'empty' (past the limit → center);
//            openHere(l, block), openRight(l, block), openBelow(l, block), close(l, id), even(l, col | null), setActive(l, id),
//            edit(l, id, fn) — pure: a new layout (null: nothing to do)
//   LexBlocks.pullBlock(spec), descOf(block), pullKey(spec), standingOf(l, spec), leaving(l, spec), withPath(l, id, path)
//   LexBlocks.held(node), putRows(box, nodes), pullFrom(node, ev) — a row pressed waits; a tab carried out of its row
//   LexBlocks.pocketPath(w, h, o) — the outline of the pocket of the drawer (В7.147)
//   LexBlocks.notchPath(w, h, o), NOTCH — the outline of the corner block round the button of Lex (its pocket)
//   LexBlocks.create(o) — the engine of a place on the screen:
//        o.render(id, dims, block) → its node (dims { width, height, w, h, key, size }); o.headOf(id, block) → { name, face }
//        (the engine draws the pill) or null (the content has its own); o.menu(id, anchor); o.close(id); o.change(l, label)
//        (a border moved, a block picked); o.hasMenu(block, layout) → false: its ⋯ has nothing, none is drawn; o.markOf(block) → the mark of the pill of its head or ''; o.drop(spec, target | null, zone) — a thing let go; o.ghostOf(spec, node) →
//        { name, face }; o.specOf(node) → what a row carries; o.lex → { shown(), block(), raised(on), answered() };
//        o.emptyText; o.pulled(id, on, spec)
//      → { el, layout, setLayout(l), refresh(), light(id), activate(id), active, press(e, spec, src), busy, setLocked(on),
//          lexUp, raiseLex(on), swapLex(), fold(), lexAnswered(), unfocus(), keysHome() }
//   LexBlocks.store({ place, def, home(), read(show, key), peek(key), put(body), signals, dry, onLayout(l), onReady(), refused(why) })
//        → { layout, ready, key, load(), change(l, label), watch(), unwatch() }
(function (global) {
  'use strict';

  const GAP = 8;              // between the blocks and round them (the sash is the gap itself)
  const MIN_W = 240;
  const MIN_H = 160;
  const MAX_COLS = 3;
  const MAX_ROWS = 2;
  const CORNER_ROOM = 44;     // the last column ends this much higher: the button of Lex (44) at 8 from the bottom
  // The pocket round the button of Lex (Gennady 18.12.2026, after the first release: «Буковка L не обыгрывается внизу… она
  // просто поднимает выше её»): every column goes to the bottom of the window (8 from it); the block in the bottom right
  // corner goes round the button — 8 from it as between the blocks, the concave corner concentric with the button
  // (BTN_R + GAP), the convex ones where the cutout meets the edges as a block's (BLOCK_R). notchPath, the way of
  // pocketPath (В7.147).
  const LEX_BTN = 44;         // the button (a zone of 44, В5)
  const BTN_R = 12;           // its radius (lex-blocks.css .lex-blocks-lexbtn)
  const BLOCK_R = 12;         // the radius of a block
  const SLOP = 6;             // a carry starts after this many px
  const ZONE = 1 / 3;         // the right third and the bottom third of a block
  const HOLD = 420;           // a finger holds a row this long before it comes out (a mouse pulls it at once)
  const BACK_MS = 200;        // a card let go nowhere flies back so long
  const MAX_TEXT = 20000;     // the door: length(p_layout::text)
  const CORNER = 'lexmain';   // the window of Lex of the place: its wrap in the engine, its chat in `lex`
  const KEY = (place) => `${place || 'today'}-v1`;
  // The parts a place of that width shows side by side (a list 260, what stands open 320; three at most).
  const LIST_MIN = 260;
  const LEAF_MIN = 320;
  const LEVELS_MAX = 3;
  // a level beside the open thing counts 300 (a list of 260 with the room of its names): a block of 860 (a window of 1200)
  // shows two levels, not three cut to «Аге…» (QA 19.12.2026, 14)
  const LEVEL_ROOM = 300;
  const levelsPx = (width) => Math.max(1, Math.min(LEVELS_MAX, Math.floor((Number(width) - LEAF_MIN) / LEVEL_ROOM) + 1 || 1));
  // What a block draws is told in the cells of before (72 × 118 with the gap): every kind keeps its rules of what fits.
  const cellsOf = (width, height) => ({ w: Math.max(1, Math.round((Number(width) + GAP) / 72)), h: Math.max(1, Math.round((Number(height) + GAP) / 118)) });
  function sizeOf(w, h) {
    if (w <= 1 || h <= 1) return 'icon';
    if (w <= 2 || h <= 2) return w >= 4 ? 'M' : 'S';
    return 'L';
  }

  const clone = (v) => JSON.parse(JSON.stringify(v));
  const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; } };
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const round4 = (v) => Math.round(v * 10000) / 10000;

  // ── what a block holds ──
  // The kinds that may stand many times: the prefix of the id → the kind (a chat, a folder of chats, a page, the pages, a
  // section, the screen of whom a chat is with). «Pinned» and «Shopping list» stand once: their ids are their kinds.
  const KIND_OF = Object.freeze({ c: 'chat', f: 'folder', d: 'doc', p: 'pages', s: 'section', e: 'entity' });
  const MANY_ID = /^(?!(?:pinned|shopping)$)([cfdpse])[a-z0-9]{4,24}$/;
  function kindOf(id) {
    const m = MANY_ID.exec(String(id || ''));
    return m ? KIND_OF[m[1]] : String(id || '');
  }
  const newId = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // The id of a block of a chat is the chat's own (a hash of its key): the same chat opened again — closed and opened, from
  // the sidebar, from outside — takes the same slot, and its live frame (webchat/wc-board-live.js keeps it a while) stands at
  // once instead of loading anew. A chat stands once in a place, so two blocks never share it.
  const fnv = (k) => { let h = 2166136261; for (let i = 0; i < k.length; i += 1) { h ^= k.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36).padStart(7, '0'); };
  function chatId(ref) { return `c${fnv(refKey(ref))}`; }
  // The same for a block of a section, a folder, a page (19.12.2026: New orders and Calendar took a new id on every press,
  // and what the device keeps by the id of a block piled up): the id is a hash of what the block is.
  const thingId = (pre, kind, ref) => `${pre}${fnv(`${kind}|${JSON.stringify(ref || {})}`)}`;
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
  const isChat = (b) => !!(b && Array.isArray(b.chats) && b.chats.length);
  const MAX_MEMBERS = 6;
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
    return out.slice(0, MAX_MEMBERS);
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
  // The shares of the width of a unit's columns Gennady set by their borders (webchat/wc-board-nav.js widthsOf): the kind of
  // a column → its share of the block's width, 0.05–0.95. A width of px of before (200–4000) becomes a share by px.
  const SPLIT_KEYS = /^[a-z]{1,12}$/;
  const share = (v) => round4(Math.min(0.95, Math.max(0.05, v)));
  function cleanSplit(v, px) {
    if (!isObj(v)) return null;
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
  function cleanBlock(b, seen) {
    if (!isObj(b) || typeof b.id !== 'string' || !b.id || seen.has(b.id)) return null;
    const out = { id: b.id.slice(0, 40), kind: typeof b.kind === 'string' && b.kind ? b.kind.slice(0, 24) : kindOf(b.id) };
    if (Array.isArray(b.chats)) { const c = members(b.chats); if (!c.length) return null; out.chats = c; out.kind = 'chat'; }
    if (isObj(b.ref)) { const r = cleanRef(b.ref); if (Object.keys(r).length) out.ref = r; }
    const p = cleanPath(b.path);
    if (p.length) out.path = p;
    const s = cleanSplit(b.split);
    if (s) out.split = s;
    if (b.hide) out.hide = true;
    const sh = Number(b.share);
    if (Number.isFinite(sh) && sh > 0 && sh < 1) out.share = round4(sh);
    seen.add(out.id);
    return out;
  }
  // Shares of n parts: the given ones where they are numbers, the rest even; summed to 1, four digits.
  function shares(list, n) {
    const xs = [];
    for (let i = 0; i < n; i++) { const v = Number(list && list[i]); xs.push(Number.isFinite(v) && v > 0 ? v : 1 / n); }
    const sum = xs.reduce((a, b) => a + b, 0) || 1;
    const out = xs.map((x) => round4(x / sum));
    const rest = round4(1 - out.reduce((a, b) => a + b, 0));
    if (out.length) out[out.length - 1] = round4(out[out.length - 1] + rest);
    return out;
  }
  const EMPTY = Object.freeze({ v: 1, cols: [], blocks: [], active: null });
  // Any raw layout → a valid one: ≤ 3 columns of 1–2 blocks, every id once, the shares summed to 1, active one of the blocks.
  function clean(raw) {
    const out = { v: 1, cols: [], blocks: [], active: null };
    if (!isObj(raw)) return out;
    const seen = new Set();
    for (const col of Array.isArray(raw.blocks) ? raw.blocks : []) {
      if (out.blocks.length >= MAX_COLS) break;
      const c = (Array.isArray(col) ? col : []).map((b) => cleanBlock(b, seen)).filter(Boolean).slice(0, MAX_ROWS);
      if (!c.length) continue;
      if (c.length === 2) { const s = shares([c[0].share, c[1].share], 2); c[0].share = s[0]; c[1].share = s[1]; } else delete c[0].share;
      out.blocks.push(c);
    }
    if (out.blocks.length > 1) out.widths = shares(Array.isArray(raw.widths) && raw.widths.length === out.blocks.length ? raw.widths : null, out.blocks.length);
    const ids = flat(out).map((b) => b.id);
    out.active = ids.includes(raw.active) ? raw.active : (ids[0] || null);
    if (isObj(raw.lex)) { const r = chatRef(raw.lex.chat); out.lex = r ? { chat: r } : {}; }
    if (Array.isArray(raw.more) && raw.more.length) out.more = clone(raw.more);
    if (isObj(raw.from) && typeof raw.from.key === 'string') out.from = { key: raw.from.key, rev: Number(raw.from.rev) || 0 };
    return out;
  }
  const flat = (l) => (l && Array.isArray(l.blocks) ? [].concat(...l.blocks) : []);
  const ids = (l) => flat(l).map((b) => b.id);
  function where(l, id) {
    const B = l && Array.isArray(l.blocks) ? l.blocks : [];
    for (let c = 0; c < B.length; c++) for (let r = 0; r < B[c].length; r++) if (B[c][r].id === id) return { c, r };
    return null;
  }
  const findIn = (l, id) => { const w = where(l, id); return w ? l.blocks[w.c][w.r] : null; };
  // A block of the layout (a copy); the window of Lex is a block too, for its live chat: { id: CORNER, chat? }.
  function blockOf(l, id) {
    if (id === CORNER) {
      const c = l && isObj(l.lex) ? Object.assign({ id: CORNER, kind: 'lex' }, clone(l.lex)) : { id: CORNER, kind: 'lex' };
      // its chat stands in a block of the place (Main with no blocks shows it there): the window of Lex is a new chat of its
      // own — never two frames of one chat (19.12.2026)
      const k = c.chat && c.chat.chatKey;
      if (k && flat(l).some((b) => (b.chats || []).some((x) => x && x.chatKey === k))) delete c.chat;
      return c;
    }
    const b = findIn(l, id);
    return b ? clone(b) : null;
  }

  // ── the changes (pure: a new layout, or null when nothing changes) ──
  // A block put at a block: right — a new column right of the target's column (3 columns — in its place); bottom — under
  // it in its column (2 there — in its place); center — in its place (it takes the target's share); empty — the only one.
  function put(l, block, target, zone) {
    const next = clean(l);
    const b = cleanBlock(block, new Set(ids(next).filter((x) => x !== target)));
    if (!b) return null;
    delete b.share;
    let z = zone;
    const at = target ? where(next, target) : null;
    if (!next.blocks.length) { next.blocks = [[b]]; delete next.widths; next.active = b.id; return clean(next); }
    if (!at) return null;
    // the columns are full: a carry onto the right third goes below in that column while it has room (Gennady 19.12.2026:
    // «Только если я перетаскиваю, у меня должна открываться там 4 штуки» — 4 and more, not a replace at the third)
    if (z === 'right' && next.blocks.length >= MAX_COLS) z = next.blocks[at.c].length < MAX_ROWS ? 'bottom' : 'center';
    if (z === 'bottom' && next.blocks[at.c].length >= MAX_ROWS) z = 'center';
    if (z === 'center') {
      const old = next.blocks[at.c][at.r];
      if (old.share) b.share = old.share;
      next.blocks[at.c][at.r] = b;
    } else if (z === 'bottom') {
      const col = next.blocks[at.c];
      col.splice(at.r + 1, 0, b);
      col[0].share = 0.5; col[1].share = 0.5;
    } else {
      const w = next.widths ? next.widths.slice() : [1];
      const half = round4(w[at.c] / 2);
      w.splice(at.c, 1, half, round4(w[at.c] - half));
      next.blocks.splice(at.c + 1, 0, [b]);
      next.widths = w;
    }
    next.active = b.id;
    return clean(next);
  }
  // A press on a chat of the sidebar (as in Claude): in the block picked; no block — the first one.
  function openHere(l, block) {
    const n = clean(l);
    return n.blocks.length ? put(n, block, n.active || ids(n)[0], 'center') : put(n, block, null, 'empty');
  }
  // «Open on the right»: a new column at the end (3 columns — in the place of the last column's first block).
  function openRight(l, block) {
    const n = clean(l);
    if (!n.blocks.length) return put(n, block, null, 'empty');
    const last = n.blocks[n.blocks.length - 1];
    return put(n, block, last[0].id, 'right');
  }
  // «Open below»: under the block picked (2 in its column — in its place).
  function openBelow(l, block) {
    const n = clean(l);
    if (!n.blocks.length) return put(n, block, null, 'empty');
    return put(n, block, n.active || ids(n)[0], 'bottom');
  }
  function close(l, id) {
    const n = clean(l);
    const at = where(n, id);
    if (!at) return null;
    const w = n.widths ? n.widths.slice() : null;
    n.blocks[at.c].splice(at.r, 1);
    if (!n.blocks[at.c].length) {
      n.blocks.splice(at.c, 1);
      if (w) { const gone = w.splice(at.c, 1)[0]; if (w.length) w[Math.max(0, at.c - 1)] += gone; }
    }
    n.widths = w;
    if (n.active === id) n.active = null;
    return clean(n);
  }
  // Even shares: the widths of the columns (col null), or the heights in one column.
  function even(l, col) {
    const n = clean(l);
    if (col == null) { if (n.blocks.length > 1) n.widths = shares(null, n.blocks.length); } else if (n.blocks[col] && n.blocks[col].length === 2) { n.blocks[col][0].share = 0.5; n.blocks[col][1].share = 0.5; }
    return clean(n);
  }
  function setActive(l, id) {
    const n = clean(l);
    if (!where(n, id) || n.active === id) return null;
    n.active = id;
    return n;
  }
  // fn(block) changes the block in place (its path, its split, its ref…); → the new layout, null when nothing changed.
  function edit(l, id, fn) {
    const n = clone(l);
    const b = id === CORNER ? (n.lex = isObj(n.lex) ? n.lex : {}) : findIn(n, id);
    if (!b) return null;
    if (fn(b) === false) return null;
    const out = clean(n);
    return same(out, clean(l)) ? null : out;
  }

  // ── a thing pulled out (a row of a list in a block, a row of the sidebar, a place) ──
  //   { ref }                          a chat → a chat block
  //   { tile: { kind, ref }, list }    a folder of chats, the folder of an agent, a page, a screen, a section → a block of it
  //   { block }                        a block as it is (a place's main block)
  //   from: { id, path, leave() }      pulled by the head of a unit's column: the block it leaves goes to the level above
  //   wait: true                       not known yet: no pull for now
  function pullBlock(p) {
    if (!p || typeof p !== 'object' || p.wait) return null;
    if (p.block && p.block.id) return clone(p.block);
    if (p.ref) { const c = members([p.ref]); return c.length ? { id: chatId(c[0]), kind: 'chat', chats: c } : null; }
    if (!p.tile || !p.tile.kind || p.tile.kind === 'chat') return null;
    const pre = Object.keys(KIND_OF).find((k) => KIND_OF[k] === p.tile.kind);
    if (!pre) return { id: p.tile.kind, kind: p.tile.kind };
    const ref = cleanRef(p.tile.ref || {});
    return { id: thingId(pre, p.tile.kind, ref), kind: p.tile.kind, ref };
  }
  // What a block is, as words (a thing stands once per place: no second block of it).
  function descOf(b) {
    if (!b || !b.id) return [];
    if (isChat(b)) return b.chats.map((c) => `chat:${refKey(c)}`).filter((s) => s.length > 5);
    const k = b.kind || kindOf(b.id);
    const r = isObj(b.ref) ? b.ref : {};
    if (k === 'folder') return [r.agent ? `agent:${r.agent}` : `folder:${String(r.folder || 'all').replace(/^folder:/, '')}`];
    if (k === 'doc') return r.page ? [`page:${r.page}`] : [];
    if (k === 'entity') return r.screen && (r.agent || r.chatKey) ? [`ent:${r.screen}:${r.agent || r.chatKey}${r.at ? `:${r.at}` : ''}`] : [];
    if (k === 'section') return r.section ? [`section:${r.section}${r.at ? `:${r.at}` : ''}`] : [];
    if (!MANY_ID.test(b.id)) return [`id:${b.id}`];
    return [];
  }
  const pullKey = (p) => { const b = pullBlock(p); return b ? descOf(b)[0] || '' : ''; };
  // The block that stands for this thing in the place already, or null.
  function standingOf(l, p) {
    const k = pullKey(p);
    return k ? flat(l).find((b) => descOf(b).includes(k)) || null : null;
  }
  // The layout without the chat a tab of a merged chat block carries out (`from.chat`).
  function leaving(l, p) {
    const f = p && p.from;
    const b = f && f.chat && l ? findIn(l, f.id) : null;
    if (!b || !isChat(b) || b.chats.length < 2) return l;
    return edit(l, f.id, (x) => { x.chats = x.chats.filter((c) => refKey(c) !== f.chat); }) || l;
  }
  function withPath(l, id, path) {
    return edit(l, id, (b) => { if (b.chats) return false; const p = cleanPath(path); if (p.length) b.path = p; else delete b.path; return true; }) || clean(l);
  }

  // ── a press on a row ──
  // A row is the node the hand holds: drawn anew under the press, it is gone before the release. So while a press lasts the
  // rows of the list it stands in wait (putRows, held); the end of the press, or HOLD_ROWS ms, and the list is drawn again.
  const HOLD_ROWS = 4000;
  let pressed = null;       // { el — the place pressed, node — the row, late — a drawing waits }
  const held = (node) => {
    if (!pressed || !node || !node.contains || !node.contains(pressed.node)) return false;
    pressed.late = true;
    return true;
  };
  // A node of a block carried out by another's gesture (a tab out of its row, webchat/wc-tab-row.js) → { cancel() } or null.
  function pullFrom(node, ev) {
    const b = node && node.closest ? node.closest('.lex-blocks') : null;
    return b && b.__blocksPullFrom ? b.__blocksPullFrom(node, ev) : null;
  }
  // A row drawn again with the same content keeps its node: what it carries for the hands comes from the new drawing.
  const sameRow = (a, b) => !!a && !!b && a.nodeType === 1 && b.nodeType === 1 && a.outerHTML === b.outerHTML;
  function adoptOwn(from, to) {
    const take = (x, y) => { for (const k of Object.keys(x)) if (k.startsWith('__')) y[k] = x[k]; };
    take(from, to);
    const a = from.getElementsByTagName('*');
    const b = to.getElementsByTagName('*');
    if (a.length === b.length) for (let i = 0; i < a.length; i += 1) take(a[i], b[i]);
  }
  // A row whose look changed only in its words or its attributes (a draft typed, a number read, a time): the same tree, its
  // texts and attributes written in place — no node put anew (the motion check: no «recreate» of a row per key). Another
  // shape of tree — false (the row is put anew).
  function sameShape(a, b) {
    if (!a || !b || a.nodeType !== b.nodeType) return false;
    if (a.nodeType === 3) return true;
    if (a.nodeType !== 1 || a.tagName !== b.tagName || a.childNodes.length !== b.childNodes.length) return false;
    for (let i = 0; i < a.childNodes.length; i += 1) if (!sameShape(a.childNodes[i], b.childNodes[i])) return false;
    return true;
  }
  function morph(a, b) {
    if (a.nodeType === 3) { if (a.data !== b.data) a.data = b.data; return; }
    if (a.nodeType !== 1) return;
    for (const at of [...a.attributes]) if (!b.hasAttribute(at.name)) a.removeAttribute(at.name);
    for (const at of [...b.attributes]) if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value);
    for (let i = 0; i < a.childNodes.length; i += 1) morph(a.childNodes[i], b.childNodes[i]);
  }
  const keepRow = (was, n) => {
    if (sameRow(was, n)) { adoptOwn(n, was); return true; }
    if (was && was.nodeType === 1 && n.nodeType === 1 && sameShape(was, n)) { morph(was, n); adoptOwn(n, was); return true; }
    return false;
  };
  function putRows(box, nodes) {
    if (held(box)) return false;
    const was = [...box.childNodes];
    if (was.length === nodes.length && was.length && nodes.every((n, i) => sameRow(was[i], n))) {
      nodes.forEach((n, i) => adoptOwn(n, was[i]));
      return true;
    }
    // A row of a chat is kept only for the same chat (`data-flow-key`), wherever it stood: a row moved is moved, never
    // written over another chat's node in its place — the node keeps the handlers of the chat it was drawn for (19.12.2026:
    // Unpin on Юля unpinned Ирек, who stood there before). A row with no key keeps the node in its place, as before.
    const keyOf = (x) => (x && x.nodeType === 1 && x.dataset && x.dataset.flowKey) || '';
    const byKey = new Map();
    for (const x of was) if (keyOf(x) && !byKey.has(keyOf(x))) byKey.set(keyOf(x), x);
    const used = new Set();
    const out = nodes.map((n, i) => {
      const k = keyOf(n);
      const old = k ? byKey.get(k) : (keyOf(was[i]) ? null : was[i]);
      if (!old || used.has(old) || !keepRow(old, n)) return n;
      used.add(old);
      return old;
    });
    if (used.size) {
      for (const x of was) if (!out.includes(x)) x.remove();
      out.forEach((n, i) => { if (box.childNodes[i] !== n) box.insertBefore(n, box.childNodes[i] || null); });
      while (box.childNodes.length > out.length) box.lastChild.remove();
      return true;
    }
    box.replaceChildren(...nodes);
    return true;
  }

  // The outline of the pocket of the drawer (В7.147, webchat/wc-app.js paintDock): the whole width w, its flat top at y 0,
  // its sides rising by o.rise with concave corners; at the right a cutout open to the right round the gear (o.button
  // square, o.edge from the edge, its top o.rowTop, o.gap round it). The iPhone draws the same (`DrawerPocket`).
  function pocketPath(w, h, o = {}) {
    const R = o.rise != null ? Number(o.rise) : 18;
    const B = o.button != null ? Number(o.button) : 44;
    const G = o.gap != null ? Number(o.gap) : 6;
    const E = o.edge != null ? Number(o.edge) : 6;
    const BR = o.notchRadius != null ? Number(o.notchRadius) : 10;
    const y = Number(o.rowTop) || 0;
    const n = (v) => +v.toFixed(2);
    const cc = BR + G;
    const nx = w - E - B - G;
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

  // The outline of the block in the bottom right corner (the pocket round the button of Lex, above): a rounded box w × h;
  // with o.notch its bottom right corner goes round the button — LEX_BTN square at the corner, GAP round it on the left and
  // on the top. o.inset moves the outline in (its line, the frame of a chat over it): a convex corner moved in is smaller,
  // a concave one larger — the same centres. o.left / o.top — square corners there (a frame that starts inside the block);
  // o.dx / o.dy — the outline in the pixels of a box that starts there. NOTCH — how far the pocket reaches from the edges.
  const NOTCH = LEX_BTN + GAP;
  function notchPath(w, h, o = {}) {
    const i = Number(o.inset) || 0;
    const B = o.button != null ? Number(o.button) : LEX_BTN;
    const G = o.gap != null ? Number(o.gap) : GAP;
    const R = o.radius != null ? Number(o.radius) : BLOCK_R;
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
    const cv = Math.max(0, R - i);
    const cc = BR + G + i;
    const sqL = l > i + 0.5;
    const sqT = t > i + 0.5;
    const tl = sqL || sqT ? 0 : cv;
    const tr = sqT ? 0 : cv;
    const bl = sqL ? 0 : cv;
    const arc = (rad, x, y, sweep) => (rad ? ` A ${n(rad)} ${n(rad)} 0 0 ${sweep} ${X(x)} ${Y(y)}` : '');
    let d = `M ${X(l + tl)} ${Y(t)} H ${X(r - tr)}${arc(tr, r, t + tr, 1)}`;
    if (o.notch) {
      const nx = w - (B + G) - i;
      const ny = h - (B + G) - i;
      d += ` V ${Y(ny - cv)}${arc(cv, r - cv, ny, 1)} H ${X(nx + cc)}${arc(cc, nx, ny + cc, 0)} V ${Y(b - cv)}${arc(cv, nx - cv, b, 1)}`;
    } else {
      d += ` V ${Y(b - cv)}${arc(cv, r - cv, b, 1)}`;
    }
    d += ` H ${X(l + bl)}${arc(bl, l, b - bl, 1)} V ${Y(t + tl)}${arc(tl, l + tl, t, 1)} Z`;
    return d;
  }

  // ── the engine ──
  const SVG = 'http://www.w3.org/2000/svg';
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  function svgOf(paths, size, fill) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', String(size));
    s.setAttribute('height', String(size));
    s.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      if (typeof d === 'object') { const c = document.createElementNS(SVG, 'circle'); c.setAttribute('cx', d.cx); c.setAttribute('cy', d.cy); c.setAttribute('r', d.r); s.appendChild(c); continue; }
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('d', d);
      s.appendChild(p);
    }
    if (fill) s.classList.add('is-fill');
    return s;
  }
  const MORE_I = [{ cx: 5, cy: 12, r: 2 }, { cx: 12, cy: 12, r: 2 }, { cx: 19, cy: 12, r: 2 }];
  const CLOSE_I = ['M6 6l12 12', 'M18 6L6 18'];
  const lessMotion = () => !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  // What never starts a carry of a row under it: what is typed into.
  const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

  function create(o) {
    const el = make('div', 'lex-blocks');
    const empty = make('div', 'lex-blocks-empty', o.emptyText || 'Pick a chat on the left or drag it here');
    const drop = make('div', 'lex-blocks-drop');
    drop.hidden = true;
    el.append(empty, drop);
    const rowSel = o.rowSel || '[data-board-row]';
    let layout = clean(null);
    let locked = false;
    let busy = null;          // 'carry' | 'sash'
    const wraps = new Map();  // id → { wrap, body, head, node, block }
    const sashes = [];
    let lastSize = { w: 0, h: 0 };

    // The geometry: the box of every block in the element (px), from the layout and the element's size.
    function boxes(W, H) {
      const out = new Map();
      const cols = layout.blocks;
      const n = cols.length;
      if (!n) return { out, sash: [] };
      const inner = { x: GAP, y: 0, w: Math.max(0, W - 2 * GAP), h: Math.max(0, H - GAP) };
      const avail = inner.w - (n - 1) * GAP;
      const ws = n > 1 ? (layout.widths || shares(null, n)) : [1];
      let px = ws.map((s) => s * avail);
      // floors where they fit (a block no narrower than 240)
      if (avail >= n * MIN_W) {
        for (let k = 0; k < 3; k++) {
          const low = px.map((v) => v < MIN_W);
          if (!low.some(Boolean)) break;
          const need = px.reduce((a, v, i) => a + (low[i] ? MIN_W - v : 0), 0);
          const room = px.reduce((a, v, i) => a + (low[i] ? 0 : v - MIN_W), 0);
          px = px.map((v, i) => (low[i] ? MIN_W : v - (room > 0 ? (v - MIN_W) / room * need : 0)));
        }
      }
      const sash = [];
      let x = inner.x;
      cols.forEach((col, c) => {
        // the last column ends at the edge exactly (8 from the window): the roundings of the others do not push it over
        const w = c === n - 1 ? Math.round(inner.x + inner.w - x) : Math.round(px[c]);
        const h = inner.h;
        const hs = col.length === 2 ? [col[0].share || 0.5, col[1].share || 0.5] : [1];
        const ah = h - (col.length - 1) * GAP;
        let y = inner.y;
        col.forEach((b, r) => {
          let bh = col.length === 2 ? Math.round(ah * hs[r] / (hs[0] + hs[1])) : ah;
          if (col.length === 2 && ah >= 2 * MIN_H) bh = Math.max(MIN_H, Math.min(ah - MIN_H, bh));
          if (r === col.length - 1) bh = inner.y + h - y;
          out.set(b.id, { x, y, w, h: bh, c, r });
          if (r === 0 && col.length === 2) sash.push({ kind: 'row', c, x, y: y + bh, w, h: GAP });
          y += bh + GAP;
        });
        if (c < n - 1) sash.push({ kind: 'col', c, x: x + w, y: inner.y, w: GAP, h: inner.h });
        x += w + GAP;
      });
      return { out, sash };
    }
    const dimsOf = (box) => {
      const cells = cellsOf(box.w, box.h);
      return { width: box.w, height: box.h, w: cells.w, h: cells.h, key: `${cells.w}x${cells.h}`, size: sizeOf(cells.w, cells.h) };
    };

    function toolsFor(id) {
      const tools = make('div', 'lex-block-tools');
      const btn = (cls, label, paths, fn) => {
        const b = make('button', `lex-block-btn ${cls}`);
        b.type = 'button';
        b.title = label;
        b.setAttribute('aria-label', label);
        b.appendChild(svgOf(paths, 18, cls === 'is-more'));
        b.addEventListener('pointerdown', (e) => e.stopPropagation());
        b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); });
        return b;
      };
      tools.append(
        btn('is-more', 'Block menu', MORE_I, (b) => { if (o.menu) o.menu(id, b.getBoundingClientRect()); }),
        btn('is-close', 'Close the block', CLOSE_I, () => { holdPlaces(); if (o.close) o.close(id); }),
      );
      return tools;
    }
    function headFor(info) {
      const head = make('div', 'lex-block-head');
      const pill = make('div', 'lex-block-pill');
      if (info.face) { const f = make('span', 'lex-block-face'); f.appendChild(info.face); pill.appendChild(f); }
      pill.appendChild(make('span', 'lex-block-name', info.name || ''));
      head.appendChild(pill);
      return head;
    }
    // The pocket of the corner block: its clip and its line (an SVG: a border cannot follow the cutout) go round the button;
    // a live chat over it takes the same outline (webchat/wc-board-live.js notchOf, .has-notch). Written when its size changes.
    function notchOn(wrap, box) {
      const k = box ? `${Math.round(box.w)}x${Math.round(box.h)}` : '';
      if ((wrap.__notch || '') === k) return;
      wrap.__notch = k;
      wrap.classList.toggle('has-notch', !!box);
      if (!box) {
        wrap.style.clipPath = '';
        if (wrap.__line) { wrap.__line.parentNode.remove(); wrap.__line = null; }
        return;
      }
      if (!wrap.__line) {
        const svg = document.createElementNS(SVG, 'svg');
        svg.setAttribute('class', 'lex-block-notch-line');
        svg.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(SVG, 'path');
        svg.appendChild(path);
        wrap.appendChild(svg);
        wrap.__line = path;
      }
      const w = Math.round(box.w);
      const h = Math.round(box.h);
      wrap.style.clipPath = `path('${notchPath(w, h, { notch: true })}')`;
      wrap.__line.setAttribute('d', notchPath(w, h, { inset: 0.5, notch: true }));
    }
    let held = null;
    let heldTimer = 0;
    let lastBoxes = new Map();
    function holdPlaces() {
      held = new Map(lastBoxes);
      clearTimeout(heldTimer);
      heldTimer = setTimeout(letGo, 4000);
      const r = el.getBoundingClientRect();
      const onMove = (e) => { if (e.clientY > r.top + 56 || e.clientY < r.top || e.clientX < r.left || e.clientX > r.right) letGo(); };
      function letGo() {
        global.removeEventListener('pointermove', onMove, true);
        el.removeEventListener('pointerleave', letGo);
        clearTimeout(heldTimer);
        if (!held) return;
        held = null;
        draw(false);
      }
      global.addEventListener('pointermove', onMove, true);
      el.addEventListener('pointerleave', letGo);
    }
    function wrapOf(id) {
      let w = wraps.get(id);
      if (w) return w;
      const wrap = make('section', 'lex-block');
      wrap.dataset.id = id;
      const body = make('div', 'lex-block-body');
      wrap.appendChild(body);
      if (id !== CORNER) wrap.appendChild(toolsFor(id));
      w = { wrap, body, head: null, node: null, sig: '' };
      wraps.set(id, w);
      el.appendChild(wrap);
      return w;
    }
    // Draw every block into its box. fresh — the contents drawn again (a signal, a change of what they show).
    // A drawing asked while one goes (a block's module asks the place to draw again from inside its render): drawn once
    // more right after it, never inside it.
    let painting = false;
    let again = null;
    function paint(fresh) {
      if (painting) { again = again === null ? !!fresh : again || !!fresh; return; }
      painting = true;
      try { draw(fresh); } finally { painting = false; }
      if (again !== null) {
        const f = again;
        again = null;
        (global.requestAnimationFrame || ((fn) => setTimeout(fn, 16)))(() => paint(f));
      }
    }
    function draw(fresh) {
      el.__draws = (el.__draws || 0) + 1;
      // Off the screen nothing is drawn (a place not shown, a layout from another window): drawn when it comes back.
      if (!el.isConnected || !el.clientWidth) return;
      const W = el.clientWidth;
      const H = el.clientHeight;
      lastSize = { w: W, h: H };
      const { out, sash: sash0 } = boxes(W, H);
      // × pressed with the mouse on the heads: the blocks left keep their places until the mouse leaves the row of the heads
      // (as the tabs of Chrome) — a second × pressed at once is the next block's, not the one that slid under the mouse
      // (QA 19.12.2026: three quick × of the middle column closed two blocks)
      let sash = sash0;
      if (held) {
        for (const [id, b] of out) { const was = held.get(id); if (was) out.set(id, Object.assign({}, b, { x: was.x, y: was.y, w: was.w, h: was.h })); }
        sash = [];
      }
      lastBoxes = new Map(out);
      const live = new Set(out.keys());
      for (const [id, w] of wraps) {
        if (id === CORNER) continue;
        if (!live.has(id)) { w.wrap.remove(); wraps.delete(id); }
      }
      for (const b of flat(layout)) {
        const box = out.get(b.id);
        const w = wrapOf(b.id);
        const s = w.wrap.style;
        const px = (v) => `${Math.round(v)}px`;
        if (s.left !== px(box.x)) s.left = px(box.x);
        if (s.top !== px(box.y)) s.top = px(box.y);
        if (s.width !== px(box.w)) s.width = px(box.w);
        if (s.height !== px(box.h)) s.height = px(box.h);
        w.wrap.classList.toggle('is-active', layout.active === b.id);
        // the mark of the pill of its head (o.markOf: «agents», «calendar», … — lex-blocks.css draws it before the name)
        const mk = o.markOf ? (o.markOf(b) || '') : '';
        if ((w.wrap.dataset.mark || '') !== mk) { if (mk) w.wrap.dataset.mark = mk; else delete w.wrap.dataset.mark; }
        // the block in the bottom right corner goes round the button of Lex (the pocket, notchPath)
        // the main block of a place standing alone cannot be closed (it comes back): no × on it (QA 19.12.2026)
        const closable = !o.canClose || o.canClose(b, layout) !== false;
        if (w.wrap.classList.contains('no-close') === closable) w.wrap.classList.toggle('no-close', !closable);
        const cs = layout.blocks || [];
        notchOn(w.wrap, box.c === cs.length - 1 && box.r === (cs[box.c] || []).length - 1 && lexShown() ? box : null);
        const sig = `${box.w}x${box.h}|${JSON.stringify(b)}`;
        if (!fresh && w.sig === sig && w.node) continue;
        w.sig = sig;
        w.block = b;
        const info = o.headOf ? o.headOf(b.id, b) : null;
        if (info) {
          const h = headFor(info);
          if (!w.head || w.head.outerHTML !== h.outerHTML) { if (w.head) w.head.replaceWith(h); else w.wrap.insertBefore(h, w.body); w.head = h; }
          w.wrap.classList.add('has-head');
        } else if (w.head) { w.head.remove(); w.head = null; w.wrap.classList.remove('has-head'); }
        w.wrap.classList.toggle('is-list', !!(o.listy && o.listy(b)));
        let node = null;
        try { node = o.render ? o.render(b.id, dimsOf(info ? { w: box.w, h: box.h - 56 } : box), b) : null; } catch (e) { console.warn('[blocks] render:', b.id, e && e.message); }
        if (node !== w.node) {
          if (node) w.body.replaceChildren(node); else w.body.replaceChildren();
          w.node = node;
        }
      }
      // a block whose ⋯ has nothing to offer has no ⋯ (19.12.2026, the press pass of opis-desktop.mjs: the menu of Agents
      // with no agent picked opened empty). Asked after every block drew its content — what ⋯ offers is read from it (the
      // tester: asked before, a block back to a picked agent kept the state of before and stood with no ⋯)
      if (o.hasMenu) {
        for (const b of flat(layout)) {
          const w = wraps.get(b.id);
          if (!w) continue;
          const menu = o.hasMenu(b, layout) !== false;
          if (w.wrap.classList.contains('no-menu') === menu) w.wrap.classList.toggle('no-menu', !menu);
        }
      }
      // the sashes
      while (sashes.length > sash.length) sashes.pop().remove();
      sash.forEach((q, i) => {
        let n = sashes[i];
        if (!n) { n = make('div', 'lex-blocks-sash'); n.appendChild(make('i')); n.addEventListener('pointerdown', (e) => sashDown(e, n)); n.addEventListener('dblclick', () => sashEven(n)); sashes.push(n); el.appendChild(n); }
        n.__sash = q;
        n.className = `lex-blocks-sash is-${q.kind}`;
        n.title = 'Drag to resize · double-click to even';
        Object.assign(n.style, { left: `${q.x}px`, top: `${q.y}px`, width: `${q.w}px`, height: `${q.h}px` });
      });
      empty.hidden = !!layout.blocks.length || busy === 'carry';
      paintLex();
    }

    // ── the sashes ──
    function sashDown(e, n) {
      if (e.button || locked) return;
      e.preventDefault();
      e.stopPropagation();
      const q = n.__sash;
      const { out } = boxes(el.clientWidth, el.clientHeight);
      const base = clone(layout);
      const col = base.blocks[q.c];
      const sx = e.clientX;
      const sy = e.clientY;
      // the two sides' pixels at the start
      let a = 0;
      let bpx = 0;
      if (q.kind === 'col') { a = out.get(base.blocks[q.c][0].id).w; bpx = out.get(base.blocks[q.c + 1][0].id).w; } else { a = out.get(col[0].id).h; bpx = out.get(col[1].id).h; }
      const min = q.kind === 'col' ? MIN_W : MIN_H;
      busy = 'sash';
      document.documentElement.classList.add('lex-board-gesture');
      el.classList.add(q.kind === 'col' ? 'is-col-resize' : 'is-row-resize');
      n.classList.add('is-on');
      try { n.setPointerCapture(e.pointerId); } catch (_) { /* gone */ }
      let next = base;
      const move = (ev) => {
        const d = q.kind === 'col' ? ev.clientX - sx : ev.clientY - sy;
        const sum = a + bpx;
        const lo = Math.min(min, sum / 2);
        const na = Math.max(lo, Math.min(sum - lo, a + d));
        next = clone(base);
        if (q.kind === 'col') {
          const w = next.widths ? next.widths.slice() : shares(null, next.blocks.length);
          const pair = w[q.c] + w[q.c + 1];
          w[q.c] = round4(pair * na / sum);
          w[q.c + 1] = round4(pair - w[q.c]);
          next.widths = w;
        } else {
          next.blocks[q.c][0].share = round4(na / sum);
          next.blocks[q.c][1].share = round4(1 - na / sum);
        }
        layout = next;
        paint(false);
      };
      const up = () => {
        n.removeEventListener('pointermove', move);
        n.removeEventListener('pointerup', up);
        n.removeEventListener('pointercancel', up);
        busy = null;
        document.documentElement.classList.remove('lex-board-gesture');
        el.classList.remove('is-col-resize', 'is-row-resize');
        n.classList.remove('is-on');
        if (!same(next, base) && o.change) o.change(clean(next), 'Resized blocks');
      };
      n.addEventListener('pointermove', move);
      n.addEventListener('pointerup', up);
      n.addEventListener('pointercancel', up);
    }
    function sashEven(n) {
      const q = n.__sash;
      const next = even(layout, q.kind === 'col' ? null : q.c);
      if (next && !same(next, layout) && o.change) o.change(next, 'Even blocks');
    }

    // ── picking a block (a press anywhere in it; its name brighter, nothing else) ──
    function activate(id) {
      if (!id || id === CORNER || layout.active === id || !where(layout, id)) return false;
      layout = Object.assign(clone(layout), { active: id });
      for (const [k, w] of wraps) w.wrap.classList.toggle('is-active', k === id);
      if (o.change) o.change(layout, '');
      return true;
    }
    el.addEventListener('pointerdown', (e) => {
      const w = e.target.closest && e.target.closest('.lex-block');
      if (w && el.contains(w) && w.dataset.id) activate(w.dataset.id);
      // a row of a list inside a block: pulled out after 6 px (a finger — held first)
      const row = e.target.closest && e.target.closest(rowSel);
      if (row && w && !e.target.closest(FIELD) && !e.button) rowDown(e, row);
    }, true);
    // The frame of a live chat says its press (wc-board-live.js grip): the block is picked.
    el.__boardPress = (e, node) => { const w = node && node.closest ? node.closest('.lex-block') : null; if (w) activate(w.dataset.id); };

    // ── carrying a thing ──
    let carry = null;        // { spec, src, card, sx, sy, on, zone, timer }
    let eatClick = false;
    function specOf(n) {
      if (o.specOf) { const s = o.specOf(n); if (s) return s; }
      let p = n.__boardPull;
      if (typeof p === 'function') { try { p = p(); } catch (_) { p = null; } }
      if (p && typeof p === 'object') return p;
      return n.__boardRef ? { ref: n.__boardRef } : null;
    }
    function cardOf(spec, src) {
      const g = o.ghostOf ? o.ghostOf(spec, src) : null;
      const card = make('div', 'lex-blocks-ghost');
      const face = g && g.face ? g.face : null;
      if (face) { const f = make('span', 'lex-blocks-ghost-face'); f.appendChild(face); card.appendChild(f); }
      card.appendChild(make('span', 'lex-blocks-ghost-name', (g && g.name) || (src && src.textContent ? src.textContent.trim().split('\n')[0].slice(0, 40) : '') || 'Block'));
      return card;
    }
    // The zone under the hand: { target, zone, box } or null (outside the blocks).
    function zoneAt(x, y) {
      const r = el.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
      if (!layout.blocks.length) return { target: null, zone: 'empty', box: { x: GAP, y: 0, w: r.width - 2 * GAP, h: r.height - GAP } };
      const { out } = boxes(el.clientWidth, el.clientHeight);
      for (const [id, b] of out) {
        const px = x - r.left - b.x;
        const py = y - r.top - b.y;
        if (px < 0 || py < 0 || px > b.w || py > b.h) continue;
        const dr = 1 - px / b.w;
        const db = 1 - py / b.h;
        let zone = 'center';
        if (dr < ZONE || db < ZONE) zone = dr <= db ? 'right' : 'bottom';
        if (zone === 'right' && layout.blocks.length >= MAX_COLS) zone = layout.blocks[b.c].length < MAX_ROWS ? 'bottom' : 'center';
        if (zone === 'bottom' && layout.blocks[b.c].length >= MAX_ROWS) zone = 'center';
        const box = zone === 'right' ? { x: b.x + b.w / 2, y: b.y, w: b.w / 2, h: b.h }
          : zone === 'bottom' ? { x: b.x, y: b.y + b.h / 2, w: b.w, h: b.h / 2 } : { x: b.x, y: b.y, w: b.w, h: b.h };
        return { target: id, zone, box };
      }
      return null;
    }
    function showZone(z) {
      if (!z) { drop.hidden = true; return; }
      const was = drop.hidden;
      if (was) drop.style.transition = 'none';
      Object.assign(drop.style, { left: `${z.box.x}px`, top: `${z.box.y}px`, width: `${z.box.w}px`, height: `${z.box.h}px` });
      drop.hidden = false;
      if (was) { void drop.offsetWidth; drop.style.transition = ''; }
      empty.hidden = true;
    }
    function follow() {
      if (!carry || !carry.card) return;
      // right of the cursor; near the right edge of the window — left of it (the pill never goes past the window)
      const cw = carry.cardW || (carry.cardW = carry.card.offsetWidth || 160);
      const vw = (global.innerWidth || 0) || 1e9;
      const gx = carry.x + 12 + cw > vw - 8 ? carry.x - 12 - cw : carry.x + 12;
      carry.card.style.transform = `translate3d(${Math.round(Math.max(8, gx))}px, ${Math.round(carry.y - 18)}px, 0)`;
    }
    function flyBack(card, src) {
      const r = src && src.isConnected ? src.getBoundingClientRect() : null;
      if (!r || lessMotion() || !card.isConnected) { card.remove(); if (src) src.classList.remove('lex-blocks-pulled'); return; }
      card.style.transition = `transform ${BACK_MS}ms ease, opacity ${BACK_MS}ms ease`;
      void card.offsetWidth;
      card.style.transform = `translate3d(${Math.round(r.left)}px, ${Math.round(r.top)}px, 0)`;
      card.style.opacity = '0';
      setTimeout(() => { card.remove(); src.classList.remove('lex-blocks-pulled'); }, BACK_MS + 20);
    }
    function begin() {
      carry.on = true;
      busy = 'carry';
      document.documentElement.classList.add('lex-board-gesture', 'lex-blocks-carrying');
      if (carry.src && carry.src.isConnected) carry.src.classList.add('lex-blocks-pulled');
      carry.card = cardOf(carry.spec, carry.src);
      document.body.appendChild(carry.card);
      follow();
      if (o.carrying) o.carrying(true);
    }
    function end(ev) {
      const c = carry;
      carry = null;
      global.removeEventListener('pointermove', onMove, true);
      global.removeEventListener('pointerup', onUp, true);
      global.removeEventListener('pointercancel', onUp, true);
      global.removeEventListener('keydown', onKey, true);
      if (c.timer) clearTimeout(c.timer);
      if (pressed && pressed.el === el) { const late = pressed.late; pressed = null; if (late && o.rowsAgain) o.rowsAgain(); }
      if (!c.on) return;
      eatClick = true;
      setTimeout(() => { eatClick = false; }, 0);
      busy = null;
      document.documentElement.classList.remove('lex-board-gesture', 'lex-blocks-carrying');
      showZone(null);
      if (o.carrying) o.carrying(false);
      const z = ev && ev.type === 'pointerup' ? zoneAt(ev.clientX, ev.clientY) : null;
      if (!z || !o.drop) { flyBack(c.card, c.src); paintLex(); empty.hidden = !!layout.blocks.length; return; }
      c.card.remove();
      if (c.src) c.src.classList.remove('lex-blocks-pulled');
      o.drop(c.spec, z.target, z.zone);
    }
    function onMove(ev) {
      if (!carry) return;
      carry.x = ev.clientX;
      carry.y = ev.clientY;
      if (!carry.on) {
        if (Math.hypot(ev.clientX - carry.sx, ev.clientY - carry.sy) <= SLOP) return;
        if (!carry.armed) { end(null); return; }
        if (carry.spec && carry.spec.wait) return;
        begin();
      }
      follow();
      showZone(zoneAt(ev.clientX, ev.clientY));
    }
    function onUp(ev) { if (carry) end(ev); }
    function onKey(ev) { if (ev.key === 'Escape' && carry) { ev.preventDefault(); end(null); } }
    // A press that may become a carry: spec — what it carries (a function is asked at the start of the carry), src — the
    // node pressed (its card flies back to it). A press that never moves 6 px is the node's own click.
    function press(e, spec, src, opt) {
      if (locked || carry || (e.button != null && e.button !== 0)) return false;
      const touch = e.pointerType === 'touch';
      carry = { spec: null, src: src || null, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, on: false, armed: !touch || !!(opt && opt.now), timer: 0 };
      const take = () => { const s = typeof spec === 'function' ? spec() : spec; return s && (pullBlock(s) || s.place) ? s : null; };
      carry.spec = take();
      if (!carry.spec) { carry = null; return false; }
      if (!carry.armed) carry.timer = setTimeout(() => { if (carry && !carry.on) carry.armed = true; }, HOLD);
      global.addEventListener('pointermove', onMove, true);
      global.addEventListener('pointerup', onUp, true);
      global.addEventListener('pointercancel', onUp, true);
      global.addEventListener('keydown', onKey, true);
      return true;
    }
    function rowDown(e, row) {
      const spec = specOf(row);
      if (!spec) return;
      pressed = { el, node: row, late: false };
      setTimeout(() => { if (pressed && pressed.node === row && !carry) { const late = pressed.late; pressed = null; if (late && o.rowsAgain) o.rowsAgain(); } }, HOLD_ROWS);
      if (!press(e, spec, row)) pressed = null;
    }
    // A tab carried out of its row (webchat/wc-tab-row.js): it comes out now, under the hand.
    el.__blocksPullFrom = (node, ev) => {
      const spec = specOf(node);
      if (!spec || busy || locked) return null;
      if (!press(ev, spec, node, { now: true })) return null;
      carry.sx -= 4 * SLOP;
      onMove(ev);
      return { cancel: () => { if (carry) end(null); } };
    };
    global.addEventListener('click', (e) => { if (eatClick) { e.stopPropagation(); e.preventDefault(); eatClick = false; } }, true);

    // ── light: a thing asked for stands here already ──
    function light(id) {
      const w = wraps.get(id);
      if (!w) return false;
      w.wrap.classList.remove('is-found');
      void w.wrap.offsetWidth;
      w.wrap.classList.add('is-found');
      const off = () => w.wrap.classList.remove('is-found');
      w.wrap.addEventListener('animationend', off, { once: true });
      setTimeout(off, 1400);
      activate(id);
      return true;
    }

    // ── the window of Lex: the button in the bottom right corner of the window, the window grows out of it ──
    // (ios/Lex/STANDARD.md В6, «Кнопка Lex в углу»: scale 0.6 → 1 and opacity 0 → 1 from the middle of the button, 200 ms,
    // cubic-bezier(0.2, 0, 0, 1); a new thing in it dissolves in 120 ms; folded at once; less motion — at once.)
    const GROW_MS = 200;
    const SWAP_MS = 120;
    let lexBtn = null;
    let lexUp = false;
    let lexDot = false;
    const lexShown = () => !!(o.lex && o.lex.shown());
    function lexWrap() {
      const w = wrapOf(CORNER);
      w.wrap.classList.add('is-lex');
      return w;
    }
    function paintLex() {
      if (!lexShown()) {
        if (lexUp) raiseLex(false, true);
        if (lexBtn && lexBtn.parentNode) lexBtn.remove();
        const w = wraps.get(CORNER);
        if (w) { w.wrap.remove(); wraps.delete(CORNER); }
        return;
      }
      if (!lexBtn) {
        lexBtn = make('button', 'lex-blocks-lexbtn');
        lexBtn.type = 'button';
        lexBtn.title = 'Lex';
        lexBtn.setAttribute('aria-label', 'Lex');
        const mark = global.LexBrandMark && typeof global.LexBrandMark.svgMarkup === 'function' ? global.LexBrandMark.svgMarkup(28) : '';
        if (mark) lexBtn.insertAdjacentHTML('beforeend', mark); else lexBtn.textContent = 'L';
        const dot = make('span', 'lex-section-count is-dot');
        dot.setAttribute('aria-label', 'Lex answered');
        lexBtn.appendChild(dot);
        lexBtn.addEventListener('click', (e) => { e.stopPropagation(); raiseLex(!lexUp); });
      }
      if (lexBtn.lastChild.hidden !== !lexDot) lexBtn.lastChild.hidden = !lexDot;
      lexBtn.setAttribute('aria-expanded', lexUp ? 'true' : 'false');
      if (lexBtn.parentNode !== el) el.appendChild(lexBtn);
      // its wrap stands laid out at its size always (folded — not seen), so nothing in it moves when it rises
      const w = lexWrap();
      const b = o.lex.block ? o.lex.block() : blockOf(layout, CORNER);
      const H = el.clientHeight;
      const box = { w: Math.min(420, Math.max(320, Math.round(el.clientWidth * 0.3))), h: Math.max(320, Math.min(620, H - CORNER_ROOM - 2 * GAP)) };
      Object.assign(w.wrap.style, { right: `${GAP}px`, bottom: `${GAP + CORNER_ROOM + GAP}px`, left: '', top: '', width: `${box.w}px`, height: `${box.h}px` });
      w.wrap.classList.toggle('is-folded', !lexUp);
      w.wrap.classList.toggle('is-float', lexUp);
      const sig = `${box.w}x${box.h}|${JSON.stringify(b)}`;
      if (w.sig !== sig || !w.node) {
        w.sig = sig;
        let node = null;
        try { node = o.render ? o.render(CORNER, dimsOf(box), b) : null; } catch (e) { console.warn('[blocks] lex:', e && e.message); }
        if (node !== w.node) { if (node) w.body.replaceChildren(node); else w.body.replaceChildren(); w.node = node; }
      }
    }
    function lexMoves(anim) {
      const de = document.documentElement;
      de.classList.add('lex-corner-moves');
      const done = () => de.classList.remove('lex-corner-moves');
      anim.finished.then(done, done);
    }
    function growLex(wrap) {
      if (!wrap || typeof wrap.animate !== 'function' || lessMotion() || !lexBtn) return;
      const w = wrap.getBoundingClientRect();
      const b = lexBtn.getBoundingClientRect();
      if (!w.width || !b.width) return;
      wrap.style.transformOrigin = `${Math.round(b.left + b.width / 2 - w.left)}px ${Math.round(b.top + b.height / 2 - w.top)}px`;
      const a = wrap.animate([{ transform: 'scale(0.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: GROW_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
      const done = () => { wrap.style.transformOrigin = ''; };
      a.finished.then(done, done);
      lexMoves(a);
    }
    function swapLex() {
      const w = wraps.get(CORNER);
      if (!lexUp || !w || lessMotion()) return false;
      const n = w.body.firstElementChild || w.body;
      if (typeof n.animate !== 'function') return false;
      lexMoves(n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SWAP_MS, easing: 'ease-out' }));
      return true;
    }
    function raiseLex(on, quiet) {
      on = !!on && lexShown();
      if (on === lexUp) return false;
      const w = wraps.get(CORNER) || (on ? lexWrap() : null);
      const ae = document.activeElement;
      const had = !!(w && ae && (w.wrap.contains(ae) || ae.tagName === 'IFRAME'));
      lexUp = on;
      if (on) lexDot = false;
      el.classList.toggle('has-lex-up', on);
      paintLex();
      if (on && w && !quiet) growLex(w.wrap);
      if (o.lex && o.lex.raised) o.lex.raised(on);
      if (!on && !quiet && had && lexBtn && lexBtn.isConnected) { try { lexBtn.focus({ preventScroll: true }); } catch (_) { /* gone */ } }
      return true;
    }

    // The element's size changed (the window, the sidebar pinned or dragged): every block in its new box.
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => {
        if (!el.isConnected) return;
        if (el.clientWidth === lastSize.w && el.clientHeight === lastSize.h) return;
        paint(false);
      }).observe(el);
    }

    return {
      el,
      get layout() { return clone(layout); },
      setLayout(l, fresh) {
        const n = clean(l);
        const had = same(n, layout);
        layout = n;
        if (!had || fresh) paint(!!fresh);
      },
      refresh(fresh) { paint(fresh !== false); },
      light,
      activate,
      get active() { return layout.active; },
      press,
      get busy() { return busy; },
      setLocked(on) { locked = !!on; },
      get lexUp() { return lexUp; },
      raiseLex,
      swapLex,
      fold() { return raiseLex(false); },
      lexAnswered() { if (lexUp) return false; lexDot = true; if (lexBtn) lexBtn.lastChild.hidden = false; return true; },
      unfocus() { return lexUp ? raiseLex(false) : false; },
      keysHome() { try { el.focus({ preventScroll: true }); } catch (_) { /* gone */ } },
      wrapOf: (id) => { const w = wraps.get(id); return w ? w.wrap : null; },
      boxOf: (id) => { const w = wraps.get(id); return w ? w.wrap.getBoundingClientRect() : null; },
    };
  }

  // ── the store: the layout of a place in the account ──
  function store(o) {
    const place = o.place || 'today';
    const key = KEY(place);
    const by = `w${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    const def = clean(o.def || null);
    let cur = clone(def);
    let rev = 0;
    let stored = false;
    let ready = false;
    let dirty = null;
    let putting = null;
    let reading = null;
    let carried = false;      // the layout of before was carried (or tried) by this window
    const written = (v) => isObj(v) && v.rev != null;
    const dry = () => !!(o.dry && o.dry());
    const isReady = () => { if (!ready) { ready = true; if (o.onReady) o.onReady(); } };
    // A place is never empty (Gennady 18.12.2026, after the first release: Agents stood black, nothing to carry): a layout
    // with no blocks shows the main block of its place (o.home(): People — Messengers, Agents — the list of agents, an own
    // space — its first block as this device saw it), at once and not written; Main has none — its quiet line.
    function filled(l) {
      if (!l || (Array.isArray(l.blocks) && l.blocks.some((c) => Array.isArray(c) && c.length))) return l;
      let h = null;
      try { h = o.home ? o.home(l) : null; } catch (_) { h = null; }
      if (!h || !h.id) return l;
      const out = Object.assign({}, l, { blocks: [[Object.assign({}, h)]], active: h.id });
      delete out.widths;
      return out;
    }
    function show(next) {
      const n = clean(filled(next));
      if (same(n, cur)) return;
      cur = n;
      if (ready && o.onLayout) o.onLayout(clone(cur));
    }
    function take(v, fresh) {
      if (dirty) return;
      const n = Number(v.rev) || 0;
      if (fresh && stored && n < rev) return;
      stored = true;
      rev = n;
      show(v.layout && isObj(v.layout) ? v.layout : def);
    }
    // The fresh answer of the door for a key (the copy is not asked: the carry reads what the server holds).
    const readFresh = (k) => new Promise((resolve, reject) => {
      let got = false;
      Promise.resolve(o.read((v, isFresh) => { if (isFresh && !got) { got = true; resolve(v); } }, k)).then(() => { if (!got) resolve(null); }, reject);
    });
    // No layout of blocks yet: the layout of before, carried once (lex-blocks-migrate.js), checked before it is written.
    async function carry() {
      if (carried || stored) return;
      carried = true;
      const M = global.LexBlocksMigrate;
      if (!M || !M.plan) return;
      let p = null;
      try { p = await M.plan(readFresh, place); } catch (e) { console.warn('[blocks] carry:', e && e.message); return; }
      if (!p || stored) return;
      if (p.refusal) {
        console.warn(`[blocks] the layout of ${place} was not carried: ${p.refusal}`);
        if (o.refused) o.refused(p.refusal);
        return;
      }
      if (p.already && p.layout) { show(p.layout); return; }
      if (!p.layout) return;
      if (dry()) {
        console.info(`[blocks] carry of ${place} (not written)`, JSON.stringify(p.table));
        global.__lexBlocksCarried = Object.assign(global.__lexBlocksCarried || {}, { [place]: { from: p.from, table: p.table, layout: p.layout } });
        show(p.layout);
        return;
      }
      show(p.layout);
      dirty = { layout: clean(p.layout), label: 'Blocks from the board' };
      flush();
    }
    function peek() {
      if (!o.peek || ready) return Promise.resolve();
      return Promise.resolve(o.peek(key)).then((v) => { if (written(v) && !stored) { take(v, false); isReady(); } }).catch(() => null);
    }
    let fails = 0;
    function load() {
      if (reading) return reading;
      if (!ready) peek();
      reading = Promise.resolve(o.read((v, isFresh) => {
        if (!isFresh && stored) return;
        if (written(v)) { take(v, !!isFresh); isReady(); }
      }, key)).then(async () => {
        fails = 0;
        if (!stored) await carry();
        isReady();
      }, (e) => {
        console.warn('[blocks] layout read:', e && e.message);
        if (!ready && fails < 3) { fails += 1; setTimeout(() => { if (!ready) load().catch(() => null); }, 800 * fails); } else isReady();
        throw e;
      }).finally(() => { reading = null; });
      return reading;
    }
    function flush() {
      if (putting || !dirty) return putting;
      const d = dirty;
      if (dry()) { dirty = null; return null; }
      putting = Promise.resolve(o.put({ p_space: key, p_layout: d.layout, p_label: d.label || '', p_by: by })).then((v) => {
        if (dirty === d) dirty = null;
        if (v && typeof v === 'object' && v.rev != null) { stored = true; rev = Number(v.rev) || rev; }
      }, (e) => { console.warn('[blocks] layout write:', e && e.message); if (dirty === d) dirty = null; })
        .finally(() => { putting = null; if (dirty && dirty !== d) flush(); });
      return putting;
    }
    // later — a change that is no act on the layout (the block picked, a name known, the chat of the window of Lex got its
    // key): it stands at once and is written with the next change, or when the window goes to the background (flushLater) —
    // a press in a block writes nothing (as the paths of the units, 04.12.2026).
    let later = null;
    function change(next, label, opt) {
      const n = clean(filled(next));
      if (same(n, cur)) return false;
      if (JSON.stringify(n).length > MAX_TEXT) { console.warn(`[blocks] ${label || 'layout'} not written: too big`); return false; }
      cur = n;
      if (opt && opt.later) { later = { layout: clone(n), label: label || '' }; if (o.onLayout) o.onLayout(clone(cur)); return true; }
      later = null;
      dirty = { layout: clone(n), label: label || '' };
      flush();
      if (o.onLayout) o.onLayout(clone(cur));
      return true;
    }
    function flushLater() {
      if (!later) return null;
      dirty = later;
      later = null;
      return flush();
    }
    const S = global.LexSection;
    const frame = S && o.signals ? S.createFrame({
      title: 'Layout', signals: o.signals, events: ['home_layout'],
      check: (signal) => {
        if (dirty) flush();
        const p = signal && signal.payload;
        if (p && p.id && p.id !== key) return null;
        if (p && p.by === by) return null;   // its own write coming back (before or after the answer of the write)
        return load();
      },
    }) : null;
    return {
      get layout() { return clone(cur); },
      get ready() { return ready; },
      get key() { return key; },
      get by() { return by; },
      load,
      change,
      flush,
      flushLater,
      watch() { if (frame) frame.watch(); },
      unwatch() { if (frame) frame.unwatch(); },
    };
  }

  const api = {
    KEY, GAP, MIN_W, MIN_H, MAX_COLS, MAX_ROWS, CORNER_ROOM, CORNER, SLOP, LIST_MIN, LEAF_MIN, LEVELS_MAX, MAX_TEXT, EMPTY,
    levelsPx, cellsOf, sizeOf, chatRef, refKey, isChat, kindOf, newId, cleanRef, cleanPath, cleanSplit, members, clean, flat, ids,
    where, blockOf, put, openHere, openRight, openBelow, close, even, setActive, edit, pullBlock, descOf, pullKey, standingOf,
    leaving, withPath, held, putRows, pullFrom, pocketPath, notchPath, NOTCH, LEX_BTN, same, create, store,
  };
  global.LexBlocks = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
