// wc-board-doc.js — the tiles of Docs on the board of the main page (docs/archive/PLAN-HOME-BLOCKS.md, «Сетка плиток»; ios/Lex/
// STANDARD.md В7.108; docs/spec/20-chat.md, «Документ на доске»). The page and the Mac app (one build).
//
// Gennady, 29.11.2026: «документы … его отделить справа, слева оставить переписку и в центре всё остальное». A tile of
// a document is the page of Docs ALIVE: the same editor and the same saving as the section (lex-doc-session.js, one
// session per tile — the shared module of the page and the iPhone, used as it is), so a word typed there is in the
// page at once, and the section, another tile and another device see it by the signal «docs». A tile has its own
// client id (the base tells the section's edits from the tile's) and its own slot of the copy kept until the server
// took it (`account` of the session: the account and the tile). ⌘Z reaches the page's history only while the focus
// is inside the tile (isShown): the undo of the board stays the board's.
//
// The page of a tile is its `ref.page`; a tile without one (the default of People) shows the page opened last in Docs on
// this device, else the first page of the tree — it never makes a page. The title in the head opens the list of pages:
// the one picked becomes the tile's page (setRef). No «Docs ›» in the head (Gennady 04.12.2026: the block of documents is
// Docs itself; the link opened the same pages one level deeper): Trash, Version history and the rest are ⋯ of the tile.
//
// A tile of the pages (kind 'pages') is the list of the pages of Docs (`ref.parent` — those inside one page, else the
// top ones): a press opens the page in that tile and only there (webchat/wc-board-open.js: the unit of Docs picks it, else
// the section Docs over the tile; another document tile on the board is not touched).
//
// create(d) — d:
//   call(sub, query, body), beacon(body), upload(file), picture(path), account()   — as the section Docs has them
//   signals            the channel of the database's signals
//   menu(anchor, items)  a menu (WcUI.menu)
//   setRef(id, ref)    the tile's page changed: the layout keeps it
//   open               where a press inside a tile opens (webchat/wc-board-open.js create): press(id, { page })
//   openDocs(pageId, from)  the section Docs at that page, in the tile pressed (wc-board-section.js)
//   onChange()         a tile has something new to draw: the board draws it again
// gives: tile(kind, id, dims, tile) → the node (the same node for a tile every time), watch(on), pages(), newPage(title) → id,
// shownPage(id), setPage(id, pageId), flush(), trash(pageId) — ⋯ of a tile.
(function (global) {
  'use strict';

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('board: ' + place, err, code); };

  const LAST_KEY = 'lexDocsLast';
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const uuid = () => (global.crypto && global.crypto.randomUUID ? global.crypto.randomUUID() : String(Math.random()).slice(2));
  const TAB = uuid().slice(0, 8);

  function create(d) {
    const S = global.LexSection;
    const DS = () => global.LexDocSession;
    const acct = () => { try { return (d.account && d.account()) || ''; } catch (_) { return ''; } };
    const docs = new Map();     // tile id → { el, head, title, sheet, state, session, page, opening }
    const lists = new Map();    // tile id → { el }
    let pages = null;           // the tree: Map id → page, or null before the first read
    let treeReading = null;

    const titleOf = (p) => `${p && p.icon ? `${p.icon} ` : ''}${oneLine(p && p.title) || 'Untitled'}`;
    const kidsOf = (parent) => (pages ? [...pages.values()] : [])
      .filter((p) => (p.parent_id || null) === (parent || null) && !p.deleted_at)
      .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
    function readTree() {
      if (treeReading) return treeReading;
      treeReading = Promise.resolve(d.call('', null, null)).then((j) => {
        const next = new Map();
        for (const p of (j && Array.isArray(j.pages) ? j.pages : [])) if (p && p.id) next.set(p.id, p);
        pages = next;
        for (const [id, t] of docs) if (!t.page) resolve(id);
        if (d.onChange) d.onChange();
      }).catch((e) => { console.warn('[board-doc] tree:', e && e.message); })
        .finally(() => { treeReading = null; });
      return treeReading;
    }
    // The page of a tile with none of its own: the last one opened in Docs here, else the first of the tree.
    function defaultPage() {
      let last = null;
      try { last = DS().readStore(`${LAST_KEY}:${acct()}`); } catch (_) { last = null; }
      if (last && (!pages || pages.has(last))) return last;
      const top = kidsOf(null)[0];
      return top ? top.id : null;
    }

    // ── a document tile ──
    function docTile(id, dims, tile) {
      let t = docs.get(id);
      if (!t) {
        const el = make('section', 'lex-today lex-board-doc');
        const head = make('div', 'lex-today-head lex-board-doc-head');
        const title = make('button', 'lex-board-doc-title');
        title.type = 'button';
        title.setAttribute('aria-haspopup', 'menu');
        title.title = 'Pick a page';
        title.addEventListener('click', () => pickPage(id, title));
        const state = make('span', 'lex-board-doc-state');
        state.setAttribute('role', 'status');
        head.append(title, state);
        const sheet = make('div', 'lex-board-doc-sheet');
        sheet.dataset.boardScroll = '1';
        el.append(head, sheet);
        t = { el, head, title, state, sheet, session: null, page: null, opening: 0, said: 0 };
        docs.set(id, t);
      }
      const want = (tile && tile.ref && tile.ref.page) || null;
      if (want && want !== t.page) open(id, want);
      else if (!want && !t.page) resolve(id);
      paintHead(t);
      return t.el;
    }
    function paintHead(t) {
      const p = t.page && pages ? pages.get(t.page) : null;
      const text = t.page ? (p ? titleOf(p) : (t.pageTitle || 'Page')) : (pages && !pages.size ? 'No pages yet' : 'Docs');
      // a page with an icon of its own shows it on the face 28 of the pill (QA 19.12.2026, 06: a bare 💵 in place of the
      // face); with none — the mark of Docs (lex-section.css, [data-mark="docs"])
      const m = /^(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)\s*/u.exec(text);
      const own = !!m;
      if (t.title.__text !== text) {
        t.title.__text = text;
        if (own) {
          const f = make('span', 'lex-board-doc-face', m[1]);
          t.title.replaceChildren(f, make('span', 'lex-board-doc-name', text.slice(m[0].length) || 'Page'));
        } else t.title.textContent = text;
      }
      if (t.title.classList.contains('has-icon') !== own) t.title.classList.toggle('has-icon', own);
    }
    function resolve(id) {
      const t = docs.get(id);
      if (!t || t.page) return;
      if (!pages) { readTree(); return; }
      const p = defaultPage();
      if (p) open(id, p);
      else { t.sheet.replaceChildren(S.emptyState({ section: 'docs', title: 'No pages yet', line: 'Make a page in Docs: it can stand here.' })); paintHead(t); }
    }
    function sessionOf(id, t) {
      if (t.session) return t.session;
      t.session = DS().create({
        sheet: t.sheet,
        scope: t.el,
        call: d.call,
        beacon: d.beacon,
        upload: d.upload,
        picture: d.picture,
        // Its own slot of the copy kept until the server took it: the section and every tile keep theirs.
        account: () => `${acct()}:tile:${id}`,
        client: `web-tile-${TAB}-${id}`,
        say: (text, isError) => {
          t.state.textContent = text || '';
          t.state.classList.toggle('is-error', !!isError);
        },
        page: (p) => {
          if (p && p.id && pages) pages.set(p.id, Object.assign({}, pages.get(p.id) || {}, p));
          if (p && p.id === t.page) { t.pageTitle = titleOf(p); paintHead(t); }
        },
        subpage: (page) => { if (pages && page && page.id) pages.set(page.id, page); },
        openPage: (pid) => { setPage(id, pid); },
        // «Restore» of a page in the trash: the page stands again in this tile.
        restore: (pid) => {
          Promise.resolve(d.call('', null, { command: uuid(), client: `board-${TAB}`, op: 'page_restore', page_id: pid }))
            .then(() => { readTree(); open(id, pid); })
            .catch((e) => { t.state.textContent = `Not restored. ${(e && e.message) || ''}`.trim(); t.state.classList.add('is-error'); });
        },
        treeStale: () => { readTree(); },
        gone: () => { t.page = null; readTree(); },
        // ⌘Z reaches the page only from inside the tile: the board's own undo is the board's.
        isShown: () => t.el.isConnected && t.el.contains(document.activeElement),
      });
      return t.session;
    }
    async function open(id, pageId) {
      const t = docs.get(id);
      if (!t || !pageId) return;
      const mine = ++t.opening;
      t.page = pageId;
      paintHead(t);
      const s = sessionOf(id, t);
      try {
        const r = await s.open(pageId);
        if (mine !== t.opening) return;
        if (r && r.gone) { t.page = null; t.sheet.replaceChildren(S.emptyState({ section: 'docs', title: 'This page is gone', line: 'Pick another page in the head of the tile.' })); }
        else if (r && r.page) { t.pageTitle = titleOf(r.page); }
        paintHead(t);
      } catch (e) {
        if (mine !== t.opening) return;
        t.state.textContent = 'The page did not open.';
        t.state.classList.add('is-error');
        console.warn('[board-doc] open:', e && e.message);
      }
    }
    // A page picked for the tile: it opens there and the layout keeps it.
    function setPage(id, pageId) {
      if (!pageId) return;
      // The page of a column of a unit (wc-board-unit.js): its path takes the page, not the layout's ref.
      const own = docs.get(id);
      if (own && own.onPick) { own.onPick(pageId); return; }
      open(id, pageId);
      if (d.setRef) d.setRef(id, { page: pageId });
    }
    function pickPage(id, anchor) {
      const go = () => {
        const t = docs.get(id);
        const items = [{ head: 'Pages' }];
        const add = (parent, depth) => {
          for (const p of kidsOf(parent)) {
            if (items.length > 60) return;
            items.push({ label: `${'  '.repeat(depth)}${titleOf(p)}`, checked: !!(t && t.page === p.id), onSelect: () => setPage(id, p.id) });
            if (depth < 2) add(p.id, depth + 1);
          }
        };
        add(null, 0);
        if (items.length === 1) items.push({ head: 'No pages yet' });
        d.menu(anchor, items);
      };
      if (pages) go(); else readTree().then(go);
    }

    // ── a tile of the pages ──
    function pagesTile(id, dims, tile) {
      let t = lists.get(id);
      if (!t) {
        t = { el: make('section', 'lex-today lex-board-list lex-board-pages') };
        lists.set(id, t);
      }
      if (!pages) readTree();
      const parent = (tile && tile.ref && tile.ref.parent) || null;
      const head = make('div', 'lex-today-head');
      head.appendChild(make('h3', 'lex-today-title', parent && pages && pages.get(parent) ? titleOf(pages.get(parent)) : 'Docs'));
      const box = make('div', 'lex-section-list lex-board-list-rows');
      box.dataset.boardScroll = '1';
      const kids = kidsOf(parent);
      const room = dims.size === 'S' ? 3 : dims.size === 'M' ? Math.max(1, Math.floor((dims.height - 46) / 52)) : Infinity;
      for (const p of kids.slice(0, room)) {
        // Held and moved, the page comes out as a document tile (Gennady's own act); pressed — it opens in this tile.
        const pull = { tile: { kind: 'doc', ref: { page: p.id } } };
        box.appendChild(global.LexFlow.pullable(S.row({
          title: titleOf(p), sub: '', id: `board:page:${p.id}`,
          onClick: () => {
            if (d.open && d.open.press(id, { page: p.id })) return;
            if (d.openDocs) d.openDocs(p.id, id);
          },
        }), pull));
      }
      if (!box.childElementCount) box.appendChild(make('div', 'lex-today-empty', pages ? 'No pages yet.' : ''));
      // Rows under a press stay till it ends (lex-board.js held).
      if (!global.LexBlocks.held(t.el)) t.el.replaceChildren(head, box);
      t.el.setAttribute('aria-label', 'Docs');
      return t.el;
    }

    // The signal «docs»: each tile's session reads its page again when another client changed it; the tree too.
    const frame = S.createFrame({
      title: 'Docs tiles', signals: d.signals, events: ['docs'],
      check: (signal) => {
        const p = signal && signal.payload;
        for (const t of docs.values()) if (t.session) t.session.onSignal(p);
        if (lists.size || [...docs.values()].some((t) => !t.page)) readTree();
        return null;
      },
    });
    let watched = false;
    const smalls = new Map();

    return {
      tile(kind, id, dims, tile) {
        try {
          // A page tile of one or four cells (the designer's): its mark and its title, a press opens it on the whole board
          // (the live page, or «No pages yet» with its button there); off the board — in Docs. The same node while the
          // title is the same; the live page stands from 4×2 up.
          if (kind === 'doc') return docTile(id, dims, tile);
          if (kind === 'pages') return pagesTile(id, dims, tile);
        } catch (e) { console.warn('[board-doc] tile:', e && e.message); }
        return null;
      },
      // While a board with a tile of Docs stands: the signal is followed; off — the pages waiting to be saved go.
      watch(on) {
        on = !!on;
        if (on === watched) return;
        watched = on;
        if (on) frame.watch();
        else {
          frame.unwatch();
          for (const t of docs.values()) if (t.session) t.session.flush().catch((err) => { fault('the page of a tile was not saved', err); });
        }
      },
      // The pages of Docs for the menu «Add block» (read once when asked first).
      pages() { if (!pages) { readTree(); return null; } return [...pages.values()]; },
      // A new page of Docs at the top of the tree (or inside `parent`: «+» of a row of the tree of «Pages»), by that name (the
      // menu «Add block»: «New page» and «New page “…”»): its id, or null.
      async newPage(title, parent) {
        const id = uuid();
        const j = await d.call('', null, { command: uuid(), client: `board-${TAB}`, op: 'page_create', id, parent_id: parent || null, title: oneLine(title) });
        const page = (j && j.page) || { id, parent_id: parent || null, title: oneLine(title) };
        if (pages) pages.set(id, Object.assign({ position: Number.MAX_SAFE_INTEGER, has_children: false }, page));
        readTree().catch((err) => { fault('the pages of Docs were not read', err); });
        return id;
      },
      // ── ⋯ of a tile (wc-app.js docItems) ──
      shownPage: (id) => { const t = docs.get(id); return (t && t.page) || null; },
      setPage,
      flush: () => Promise.all([...docs.values()].map((t) => (t.session ? t.session.flush() : null))),
      async trash(pid) {
        for (const t of docs.values()) if (t.session && t.page === pid) await t.session.flush();
        await d.call('', null, { command: uuid(), client: `board-${TAB}`, op: 'page_delete', page_id: pid });
        if (pages) pages.delete(pid);
        readTree().catch((err) => { fault('the pages of Docs were not read', err); });
        for (const [id, t] of docs) if (t.page === pid && t.session) t.session.readAgain();
      },
      // ── for the unit «list + open» (wc-board-unit.js): the tree of the pages and the page of a column ──
      known: () => !!pages,
      read: () => readTree(),
      kids: (parent) => { if (!pages) readTree(); return kidsOf(parent || null); },
      hasKids: (pid) => kidsOf(pid).length > 0 || !!(pages && pages.get(pid) && pages.get(pid).has_children),
      pageOf: (pid) => (pages ? pages.get(pid) || null : null),
      titleOf,
      // The page live in a column (the same editor and saving as a document tile); onPick(pageId) — a page picked from
      // inside it (its head, a link to a subpage) goes to the unit's path. key — the column's own (a tile id of its own).
      page(key, dims, pageId, onPick) {
        const el = docTile(key, dims, { ref: { page: pageId } });
        const t = docs.get(key);
        if (t) t.onPick = onPick || null;
        return el;
      },
      // The session of the page a tile or a column shows (key — the tile's id, a column's `<id>~unit`), or null: «Full width»
      // of ⋯ of the tile (wc-app.js docItems, WcDocs.widthItem).
      sessionOf: (key) => { const t = docs.get(key); return t && t.page && t.session && t.session.current() ? t.session : null; },
      // For the live checks: the session of a tile.
      _tile: (id) => docs.get(id) || null,
    };
  }

  global.WcBoardDoc = { create };
})(typeof window !== 'undefined' ? window : globalThis);
