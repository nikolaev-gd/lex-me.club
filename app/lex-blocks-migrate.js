// lex-blocks-migrate.js — the one carry of a space's layout from the board of tiles (lex-board.js: the screen 8 × 6 and
// every layout of before) to the layout of blocks (columns, up to 3; in a column up to 2 blocks, top to bottom). Pure: no
// page, no server, no DOM — the store of the blocks gives `read` and writes what `plan` returns; the checks are
// dev-tools/test-lex-blocks-migrate.mjs (offline) and dev-tools/blocks-migrate-dry.mjs (the owner's account, read only).
//
// Gennady's decision: the layout of blocks lives under a key of its own, `homeLayout.<space>-v1`; it is made ONCE from the
// newest layout of before, and is written only when the check «nothing is lost» holds (verify). The keys of before
// (`<space>-g7`, `-g6`, `-g5`, `-g4`, the bare `<space>`) are NEVER written and NEVER deleted — the way back stays (his
// rule for every key of before since 04.12.2026: «старый ключ не удалять»).
// This file reads them on its own (the reading of lex-board.js legacyKeys / convert / scaled / readOld / readScreen,
// carried here so that nothing depends on lex-board.js, which goes): nothing of before is dropped — a kind the board does
// not know, a chat beyond the six members, a tile that has no place among 3 × 2 — what cannot be a block goes to `more`
// exactly as it was (no space «<name> 2» any more).
//
// The layout of blocks (the door of the server wants an object with an array `cols`, so `cols: []` stands beside):
//   { v: 1, cols: [],
//     blocks: [[block, block?], [block], …],   up to 3 columns, 1–2 blocks each, top to bottom
//     widths?: [0.62, 0.38],                   the shares of the width of the columns (sum 1, 4 digits); none for one column
//     active: '<id of a block>' | null,        the first block of the first column
//     lex: { chat?: chatRef },                 the window of Lex of the space — the `lex` of before (or its tile `lexmain`)
//     more: [<a tile of before as it was>],    what has no place among 3 × 2
//     from: { key: '<the key of before>', rev: <its rev> } }
//   block = { id, kind, ref?, chats?, path?, split?, hide?, share? }
//     id     — the id of the tile of before, unchanged (the sets of the check meet by it; the record of what is open in it,
//              webchat/wc-board-kept.js, moves with it)
//     kind   — by the prefix of the id (KIND_OF: c chat, f folder, d doc, p pages, s section, e entity), else the id itself
//              (messenger, agents, pinned, chats, agentchats, lexchats, …); the blocks of Today that are no more: waiting
//              and notifications → wait; news → section { section: 'news' }; shopping → section { section: 'shopping' };
//              day, month, reminders, meeting → section { section: 'calendar' } (the id stays)
//     share  — the share of the height of the column, only when the column holds two
//   The columns: the tiles whose spans across (x … x + w, half open) meet are one column — transitively —, left to right;
//   inside one, by y. Their widths — the spans across, divided by the sum of the spans of the columns kept. The grid of
//   the layout of before is kept for this (8 columns of g 7; the 4 × 2 of g 6 and g 5 multiplied × 2, × 3 as lex-board's
//   `scaled`; 16 columns of g 4, g 3 and none as they were — no packing into free places: a packing moves x and mixes
//   the columns). The columns of 28.11.2026 (`cols: [{ blocks }]`) are columns already. More than 3 columns, or more than
//   2 tiles in a column — the rest to `more`, by (y, x). `seen4` (the bridge of the iPhone) goes.
//
// The order of reading (plan) — as the store of lex-board.js read it: `<space>-v1` written → nothing to carry (already);
// else `<space>-g7` written → it (written with no layout — the default stood: nothing to carry); else the first of
// `-g6`, `-g5`, `-g4` written with a layout, else the bare `<space>` with a layout. «Written» is the door's `rev`
// (lex_home_layout answers `{ space }` alone for a key never written): an empty layout written is a layout — the blocks
// taken off never come back from an older key. A read that fails stops it all (refusal): nothing is carried past a key
// not known.
//
// The check before the write (verify(old, v1)): the set of what the tiles of before hold — for each tile its id, the key
// of each of its chats (refKey), its ref, path and split as JSON (through the same cleaning: chatRef, cleanRef, cleanPath,
// cleanSplit, a width in px made a share by the tile's own width in its grid on a board of 1200 × 760) — and the chat of
// its window of Lex, counted straight from the layout of before (not from what fromOld made), equals the same of the blocks
// with `more` and `lex`; the ref a block of Today is given (news → section) is no ref of before and is not counted. Then
// the shape: v 1, `cols` an array, ≤ 3 columns of 1–2 blocks, every id once, the widths and shares sum to 1, active one of
// the blocks, the text within the door (20000, as jsonb text: textSize). Not held — `refusal` says why, layout null: nothing may be written.
//
//   LexBlocksMigrate.KEY(space) → '<space>-v1'; OLD_KEYS(space) → ['<space>-g7', '-g6', '-g5', '-g4', '<space>']
//   LexBlocksMigrate.fromOld(raw, from?, size?) → the layout of blocks (raw — the `layout` of the door's answer for a key of
//            before; from — { key, rev }; size — { width, height } of the board for a width in px, default 1200 × 760)
//   LexBlocksMigrate.verify(old, v1, size?) → '' or why not (old — the same raw layout of before)
//   LexBlocksMigrate.table(old, v1, size?) → [{ tile, kind, to, size, path?, share?, width? }] — where each tile of before
//            went: to 'кол N / блок M' | 'more' | 'окно Lex' | 'нет' (lost); size — its size in its own grid
//   LexBlocksMigrate.plan(read, space, size?) → Promise of { key, already, layout, from, table, refusal }
//            read(key) → Promise of the door's answer ({ layout, rev, … } | { space } | null)
//            already — the key of blocks is written: layout is what it holds, nothing to write;
//            else layout — write it under `key` (null: nothing to write — refusal says why, or there was nothing to carry)
//   LexBlocksMigrate.kindOf(id), chatRef(c), refKey(c), cleanRef(r), cleanPath(p), cleanSplit(v, px), textSize(v), MAX_TEXT
(function (global) {
  'use strict';

  const KEY = (space) => `${space || 'today'}-v1`;
  const OLD_KEYS = (space) => {
    const s = space || 'today';
    return [`${s}-g7`, `${s}-g6`, `${s}-g5`, `${s}-g4`, s];
  };
  const MAX_COLS = 3;
  const MAX_IN_COL = 2;
  const MAX_TEXT = 20000;      // the door of the server: length(p_layout::text) (home_layout.sql)
  const CORNER = 'lexmain';    // the main chat of Lex of before: the window of Lex (`lex`), no block

  // The kinds of the tiles that stand many times: the prefix of the id → the kind (lex-board.js KIND_OF). «Pinned»,
  // «Shopping list» and «Chats» stand once: their ids are their kinds, though their letters read as a made id.
  const KIND_OF = Object.freeze({ c: 'chat', f: 'folder', d: 'doc', p: 'pages', s: 'section', e: 'entity' });
  const MANY_ID = /^(?!(?:pinned|shopping|chats)$)([cfdpse])[a-z0-9]{4,24}$/;
  // The blocks of Today that are no more: what each becomes (its id stays).
  const TODAY = Object.freeze({
    waiting: { kind: 'wait' },
    notifications: { kind: 'wait' },
    news: { kind: 'section', ref: { section: 'news' } },
    shopping: { kind: 'section', ref: { section: 'shopping' } },
    day: { kind: 'section', ref: { section: 'calendar' } },
    month: { kind: 'section', ref: { section: 'calendar' } },
    reminders: { kind: 'section', ref: { section: 'calendar' } },
    meeting: { kind: 'section', ref: { section: 'calendar' } },
  });
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function kindOf(id) {
    const s = String(id || '');
    if (own(TODAY, s)) return TODAY[s].kind;
    const m = MANY_ID.exec(s);
    return m ? KIND_OF[m[1]] : s;
  }

  // ── the cleaning (lex-board.js chatRef, refKey, cleanRef, cleanPath, cleanSplit — the same rules) ──
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const REF_KEYS = ['chatKey', 'order', 'source', 'tab', 'folder', 'title', 'client', 'kind', 'agent'];
  function chatRef(c) {
    if (!isObj(c)) return null;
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
  // Every chat of a tile, once each — all of them (no cap of six members here: nothing is dropped).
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
  function cleanRef(ref) {
    const out = {};
    if (!isObj(ref)) return out;
    for (const k of Object.keys(ref).slice(0, 8)) {
      let v = ref[k];
      if (typeof v === 'number' && Number.isFinite(v)) v = String(v);
      if (typeof v === 'string' && /^[a-zA-Z]{1,16}$/.test(k)) out[k] = v.trim().slice(0, 120);
    }
    return out;
  }
  function cleanPath(p) {
    const out = [];
    for (const v of Array.isArray(p) ? p : []) {
      const s = typeof v === 'number' && Number.isFinite(v) ? String(v) : (typeof v === 'string' ? v.trim() : '');
      if (!s || out.length >= 4) break;
      out.push(s.slice(0, 160));
    }
    return out;
  }
  const SPLIT_KEYS = /^[a-z]{1,12}$/;
  const round4 = (v) => Math.round(v * 10000) / 10000;
  const share = (v) => round4(Math.min(0.95, Math.max(0.05, v)));
  // The shares of the width of a unit's columns (0.05–0.95, four digits); a width of before in px (200–4000) becomes a
  // share by the width of its tile, `px` (none known — it goes).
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

  // ── the layouts of before ──
  // What a raw layout is: 'g7' (the screen 8 × 6), 'g6' / 'g5' (the 4 × 2, the corner of Lex as a button / in a cell),
  // 'g16' (16 columns: g 4, g 3, none), 'cols' (the columns of 28.11.2026), '' (nothing).
  function formatOf(raw) {
    if (!isObj(raw)) return '';
    if (Array.isArray(raw.tiles)) return raw.g === 7 ? 'g7' : raw.g === 6 ? 'g6' : raw.g === 5 ? 'g5' : 'g16';
    if (Array.isArray(raw.cols) && raw.cols.some((c) => isObj(c) && Array.isArray(c.blocks))) return 'cols';
    return '';
  }
  const int = (v, lo, hi, d) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  // The board the widths in px were set on (lex-board.js metrics): 1200 × 760 unless told; 8 between and around.
  const GAP = 8;
  const PAD = 8;
  const colPx = (cols, size) => {
    const W = size && Number(size.width) > 0 ? Number(size.width) : 1200;
    return Math.max(20, (W - 2 * PAD - (cols - 1) * GAP) / cols);
  };
  const spanPx = (n, c) => n * c + (n - 1) * GAP;
  // Every tile of a raw layout, in its own grid: { t (the tile as it was), x, y, w, h, px (its width in px, for a split of
  // px), size (its size told in its grid) }. The 4 × 2 multiplied onto 8 × 6 (lex-board.js scaled); the columns of 28.11
  // as columns (x — the column, y — the place in it, w — its width if it had one).
  function tilesOf(raw, size) {
    const f = formatOf(raw);
    const out = [];
    if (f === 'cols') {
      raw.cols.forEach((c, ci) => {
        if (!isObj(c) || !Array.isArray(c.blocks)) return;
        const cw = num(c.w, 0) > 0 ? num(c.w, 1) : 1;
        c.blocks.forEach((t, bi) => {
          if (!isObj(t)) return;
          out.push({ t, x: ci, y: bi, w: cw, h: num(t.h, 0) > 0 ? num(t.h, 1) : 1, px: 0, size: `кол ${ci + 1}`, colX: true });
        });
      });
      // A column's own width is its span: the columns stand one next to the other, never across each other.
      let x = 0;
      const at = new Map();
      for (const it of out) { if (!at.has(it.x)) { at.set(it.x, x); x += it.w; } }
      for (const it of out) it.x = at.get(it.x);
      return out;
    }
    if (!f) return out;
    const c8 = colPx(8, size);
    const c16 = colPx(16, size);
    for (const t of raw.tiles) {
      if (!isObj(t)) continue;
      if (f === 'g7') {
        const w = int(t.w, 1, 8, 2);
        const h = int(t.h, 1, 6, 2);
        out.push({ t, x: num(t.x, 0), y: num(t.y, 0), w, h, px: spanPx(w, c8), size: `${w}/8 × ${h}/6` });
      } else if (f === 'g6' || f === 'g5') {
        const w0 = int(t.w, 1, 2, 1);
        const h0 = int(t.h, 1, 2, 1);
        out.push({ t, x: num(t.x, 0) * 2, y: num(t.y, 0) * 3, w: w0 * 2, h: h0 * 3, px: spanPx(w0 * 2, c8), size: `${w0}/4 × ${h0}/2` });
      } else {
        const w = int(Math.max(num(t.w, 0), num(t.wide, 0)), 1, 16, 4);
        const h = int(t.h, 1, 400, 4);
        out.push({ t, x: num(t.x, 0), y: num(t.y, 0), w, h, px: spanPx(w, c16), size: `${w}/16 × ${h}` });
      }
    }
    return out;
  }
  // The window of Lex of a layout of before: its own `lex` (any object, even {}), else its tile `lexmain` (g 5, 04–07.12)
  // → { chat?: chatRef, tile: the tile `lexmain` taken for it | null }.
  function cornerOf(raw) {
    if (isObj(raw) && isObj(raw.lex)) {
      const c = chatRef(raw.lex.chat);
      return { lex: c ? { chat: c } : {}, tile: null };
    }
    const list = isObj(raw) && Array.isArray(raw.tiles) ? raw.tiles : [];
    const t = list.find((x) => isObj(x) && x.id === CORNER) || null;
    const c = t ? chatRef(t.chat) : null;
    return { lex: c ? { chat: c } : {}, tile: t };
  }

  // A tile of before as a block, or null (it goes to `more` as it was): a chat tile with no chat that reopens, a tile with
  // no id.
  function blockOf(it) {
    const t = it.t;
    const id = typeof t.id === 'string' ? t.id.trim() : '';
    if (!id || id !== t.id || id === CORNER) return null;
    const kind = kindOf(id);
    const b = { id, kind };
    if (kind === 'chat') {
      const chats = members(t.chats);
      if (!chats.length) return null;
      b.chats = chats;
    }
    const ref = cleanRef(t.ref);
    if (Object.keys(ref).length) b.ref = ref;
    else if (own(TODAY, id) && TODAY[id].ref) b.ref = clone(TODAY[id].ref);
    else if (isObj(t.ref) || (MANY_ID.test(id) && kind !== 'chat')) b.ref = {};
    // A chat tile of before kept no path (the store dropped it); one that has it keeps it here — nothing is dropped.
    const path = cleanPath(t.path);
    if (path.length) b.path = path;
    const split = cleanSplit(t.split, it.px);
    if (split) b.split = split;
    if (t.hide === true) b.hide = true;
    return b;
  }
  const byPlace = (a, b) => a.y - b.y || a.x - b.x || a.i - b.i;

  // The layout of blocks of a raw layout of before (pure; no check — verify).
  function fromOld(raw, from, size) {
    const corner = cornerOf(raw);
    const items = tilesOf(raw, size).map((it, i) => Object.assign(it, { i }));
    const more = [];
    const placed = [];
    const seen = new Set();
    // In the order of before (y, x): of two tiles of one id the first is the block, the other goes to `more`.
    for (const it of items.slice().sort(byPlace)) {
      if (corner.tile && it.t === corner.tile) continue;
      const b = blockOf(it);
      if (!b || seen.has(b.id)) { more.push(it); continue; }
      seen.add(b.id);
      it.b = b;
      placed.push(it);
    }
    // The columns: spans across that meet (half open), transitively; left to right.
    const groups = [];
    for (const it of placed.slice().sort((a, b) => a.x - b.x || a.y - b.y || a.i - b.i)) {
      const g = groups[groups.length - 1];
      if (g && it.x < g.end) { g.items.push(it); g.end = Math.max(g.end, it.x + it.w); } else groups.push({ start: it.x, end: it.x + it.w, items: [it] });
    }
    const kept = [];
    groups.forEach((g, gi) => {
      g.items.sort(byPlace);
      if (gi >= MAX_COLS) { more.push(...g.items); return; }
      kept.push(g);
      more.push(...g.items.slice(MAX_IN_COL));
      g.items = g.items.slice(0, MAX_IN_COL);
    });
    const blocks = kept.map((g) => {
      const col = g.items.map((it) => it.b);
      if (col.length === 2) {
        const h0 = Math.max(0.0001, g.items[0].h);
        const h1 = Math.max(0.0001, g.items[1].h);
        col[0].share = round4(h0 / (h0 + h1));
        col[1].share = round4(1 - col[0].share);
      }
      return col;
    });
    const v1 = { v: 1, cols: [], blocks };
    if (kept.length > 1) {
      const spans = kept.map((g) => Math.max(0.0001, g.end - g.start));
      const sum = spans.reduce((a, b) => a + b, 0);
      const widths = spans.map((s) => round4(s / sum));
      widths[widths.length - 1] = round4(1 - widths.slice(0, -1).reduce((a, b) => a + b, 0));
      v1.widths = widths;
    }
    v1.active = blocks.length ? blocks[0][0].id : null;
    v1.lex = corner.lex;
    v1.more = more.sort(byPlace).map((it) => clone(it.t));
    v1.from = { key: from && typeof from.key === 'string' ? from.key : '', rev: from && from.rev != null ? from.rev : null };
    return v1;
  }

  // ── the check ──
  // What one tile holds, as words of a set: its id; per chat `<id>|chat|<key>`; `<id>|ref|`, `|path|`, `|split|` + JSON.
  function wordsOf(id, t, px, out) {
    out.push(`id|${id}`);
    for (const c of Array.isArray(t.chats) ? t.chats : []) { const k = refKey(chatRef(c)); if (k) out.push(`${id}|chat|${k}`); }
    const ref = cleanRef(t.ref);
    if (Object.keys(ref).length) out.push(`${id}|ref|${JSON.stringify(ref)}`);
    const path = cleanPath(t.path);
    if (path.length) out.push(`${id}|path|${JSON.stringify(path)}`);
    const split = cleanSplit(t.split, px);
    if (split) out.push(`${id}|split|${JSON.stringify(split)}`);
    return out;
  }
  const idOf = (t) => (typeof t.id === 'string' ? t.id : '');
  // The words of a layout of before, straight from its tiles (none dropped); the tile taken for the window of Lex is no tile.
  function oldWords(old, size) {
    const corner = cornerOf(old);
    const out = [];
    for (const it of tilesOf(old, size)) if (!(corner.tile && it.t === corner.tile)) wordsOf(idOf(it.t), it.t, it.px, out);
    return out;
  }
  function newWords(old, v1, size, had) {
    const out = [];
    for (const col of Array.isArray(v1.blocks) ? v1.blocks : []) {
      for (const b of Array.isArray(col) ? col : []) {
        if (!isObj(b)) continue;
        const w = wordsOf(String(b.id || ''), b, 0, []);
        // The ref a block of Today is given is no ref of before (unless the tile of before had that very ref).
        const given = own(TODAY, b.id) && TODAY[b.id].ref ? `${b.id}|ref|${JSON.stringify(TODAY[b.id].ref)}` : '';
        out.push(...w.filter((x) => !(given && x === given && !had.has(x))));
      }
    }
    // `more` holds the tiles of before as they were: their words are counted as the old ones are (the same grid).
    const f = formatOf(old);
    const probe = f === 'cols' ? null : Object.assign({}, old, { tiles: Array.isArray(v1.more) ? v1.more : [] });
    if (probe) for (const it of tilesOf(probe, size)) wordsOf(idOf(it.t), it.t, it.px, out);
    else for (const t of Array.isArray(v1.more) ? v1.more : []) if (isObj(t)) wordsOf(idOf(t), t, 0, out);
    return out;
  }
  const bag = (list) => { const m = new Map(); for (const x of list) m.set(x, (m.get(x) || 0) + 1); return m; };
  function diff(a, b) {
    const A = new Set(a);
    const B = new Set(b);
    return { lost: [...A].filter((x) => !B.has(x)), extra: [...B].filter((x) => !A.has(x)) };
  }
  // jsonb as text (Postgres writes «, » and «: »): the length the door of the server counts (lex-board.js pgText).
  function pgText(v) {
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v)) return `[${v.map(pgText).join(', ')}]`;
    if (typeof v === 'object') return `{${Object.keys(v).filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}: ${pgText(v[k])}`).join(', ')}}`;
    return JSON.stringify(v);
  }
  const textSize = (v) => pgText(v).length;
  // A flat object as text, its keys sorted (chatRef keeps its own order of keys, a second pass may give another).
  const flat = (o) => (o ? JSON.stringify(o, Object.keys(o).sort()) : 'null');
  const sumIs1 = (list) => Math.abs(list.reduce((a, b) => a + b, 0) - 1) < 0.00051;

  function verify(old, v1, size) {
    if (!isObj(v1)) return 'нет раскладки блоков';
    if (v1.v !== 1) return `v не 1 (${JSON.stringify(v1.v)})`;
    if (!Array.isArray(v1.cols)) return 'нет массива cols (дверь сервера его требует)';
    if (!Array.isArray(v1.blocks)) return 'нет массива blocks';
    if (v1.blocks.length > MAX_COLS) return `колонок ${v1.blocks.length}, можно до ${MAX_COLS}`;
    const ids = [];
    for (const [i, col] of v1.blocks.entries()) {
      if (!Array.isArray(col) || col.length < 1 || col.length > MAX_IN_COL) return `в колонке ${i + 1} блоков ${Array.isArray(col) ? col.length : '?'}, можно 1–${MAX_IN_COL}`;
      for (const b of col) {
        if (!isObj(b) || typeof b.id !== 'string' || !b.id || typeof b.kind !== 'string' || !b.kind) return `в колонке ${i + 1} блок без id или kind`;
        ids.push(b.id);
      }
      if (col.length === 2 && !(Number.isFinite(col[0].share) && Number.isFinite(col[1].share) && sumIs1([col[0].share, col[1].share]))) return `доли высоты в колонке ${i + 1} не дают 1`;
      if (col.length === 1 && col[0].share != null) return `доля высоты у одного блока в колонке ${i + 1}`;
    }
    if (new Set(ids).size !== ids.length) return `блок дважды: ${ids.filter((x, i) => ids.indexOf(x) !== i)[0]}`;
    if (v1.widths != null || v1.blocks.length > 1) {
      if (!Array.isArray(v1.widths) || v1.widths.length !== v1.blocks.length || !v1.widths.every((x) => Number.isFinite(x) && x > 0) || !sumIs1(v1.widths)) return 'доли ширины колонок не сходятся с колонками или не дают 1';
    }
    if (!(v1.active === null || ids.includes(v1.active))) return `active не блок: ${JSON.stringify(v1.active)}`;
    if (!isObj(v1.lex)) return 'нет lex';
    if (!Array.isArray(v1.more)) return 'нет массива more';
    if (!isObj(v1.from) || typeof v1.from.key !== 'string') return 'нет from';
    // Nothing lost, nothing made up.
    const was = oldWords(old, size);
    const d = diff(was, newWords(old, v1, size, new Set(was)));
    if (d.lost.length) return `потеряно: ${d.lost.slice(0, 4).join(', ')}${d.lost.length > 4 ? ` и ещё ${d.lost.length - 4}` : ''}`;
    if (d.extra.length) return `лишнее: ${d.extra.slice(0, 4).join(', ')}${d.extra.length > 4 ? ` и ещё ${d.extra.length - 4}` : ''}`;
    // Every tile of before is somewhere: as many of each id after as before.
    const before = bag(tilesOf(old, size).filter((it) => it.t !== cornerOf(old).tile).map((it) => idOf(it.t)));
    const after = bag(ids.concat((v1.more || []).filter(isObj).map(idOf)));
    for (const [k, n] of before) if ((after.get(k) || 0) !== n) return `плитка «${k}»: было ${n}, стало ${after.get(k) || 0}`;
    for (const [k, n] of after) if (!before.has(k)) return `блок «${k}» (${n}) не из старой раскладки`;
    const lexBefore = flat(cornerOf(old).lex.chat || null);
    const lexAfter = flat(chatRef(v1.lex.chat) || null);
    if (lexBefore !== lexAfter) return `окно Lex: было ${lexBefore}, стало ${lexAfter}`;
    const text = textSize(v1);
    if (text > MAX_TEXT) return `текст ${text} знаков, дверь берёт до ${MAX_TEXT}`;
    return '';
  }

  // Where each tile of before went, in its order of before (y, x) (by its id: the first of an id that is a block — that
  // block; the others — `more`).
  function table(old, v1, size) {
    const corner = cornerOf(old);
    const at = new Map();
    (isObj(v1) && Array.isArray(v1.blocks) ? v1.blocks : []).forEach((col, ci) => (Array.isArray(col) ? col : []).forEach((b, bi) => {
      if (isObj(b) && !at.has(b.id)) at.set(b.id, { to: `кол ${ci + 1} / блок ${bi + 1}`, b, width: Array.isArray(v1.widths) ? v1.widths[ci] : 1 });
    }));
    const inMore = bag((isObj(v1) && Array.isArray(v1.more) ? v1.more : []).filter(isObj).map(idOf));
    const used = new Set();
    const rows = [];
    for (const it of tilesOf(old, size).map((x, i) => Object.assign(x, { i })).sort(byPlace)) {
      const id = idOf(it.t);
      const path = cleanPath(it.t.path);
      const row = { tile: id || '(без id)', kind: kindOf(id), to: 'нет', size: it.size };
      if (path.length) row.path = path;
      if (corner.tile && it.t === corner.tile) row.to = 'окно Lex';
      else if (at.has(id) && !used.has(id)) {
        const p = at.get(id);
        used.add(id);
        row.to = p.to;
        row.kind = p.b.kind;
        if (p.b.share != null) row.share = p.b.share;
        row.width = p.width;
      } else if ((inMore.get(id) || 0) > 0) { inMore.set(id, inMore.get(id) - 1); row.to = 'more'; }
      rows.push(row);
    }
    return rows;
  }

  // Written under the key at least once: the door gives its rev (a key never written — `{ space }` alone).
  const written = (v) => isObj(v) && v.rev != null;
  async function plan(read, space, size) {
    const key = KEY(space);
    const out = (o) => Object.assign({ key, already: false, layout: null, from: null, table: [], refusal: '' }, o);
    const get = async (k) => {
      try { return { v: await read(k) }; } catch (e) { return { err: `не прочитан ${k}: ${String((e && e.message) || e).slice(0, 160)}` }; }
    };
    const cur = await get(key);
    if (cur.err) return out({ refusal: cur.err });
    if (written(cur.v)) return out({ already: true, layout: isObj(cur.v.layout) ? cur.v.layout : null, from: { key, rev: cur.v.rev } });
    const olds = OLD_KEYS(space);
    for (let i = 0; i < olds.length; i++) {
      const r = await get(olds[i]);
      if (r.err) return out({ refusal: r.err });
      const v = r.v;
      // The screen's key written — it, whatever it holds; the keys before it — written with a layout; the bare key — any layout.
      const ok = i === 0 ? written(v) : i === olds.length - 1 ? isObj(v) && isObj(v.layout) : written(v) && isObj(v.layout);
      if (!ok) continue;
      const from = { key: olds[i], rev: v.rev != null ? v.rev : null };
      if (!isObj(v.layout)) return out({ from });
      const v1 = fromOld(v.layout, from, size);
      const t = table(v.layout, v1, size);
      const why = verify(v.layout, v1, size);
      return why ? out({ from, table: t, refusal: why }) : out({ from, table: t, layout: v1 });
    }
    return out({});
  }

  const api = { KEY, OLD_KEYS, MAX_TEXT, textSize, fromOld, verify, table, plan, kindOf, chatRef, refKey, cleanRef, cleanPath, cleanSplit };
  global.LexBlocksMigrate = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
