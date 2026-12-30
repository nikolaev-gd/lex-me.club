// wc-docs.js — the section «Docs» of the page and the Mac app (28.11.2026, docs/spec/22-documents.md).
//
// Gennady, 28.11.2026: Lex gets a space of pages as Notion has it — the tree of pages on the left, the page on the
// right, saved by itself about a second after an edit, undo after a reload, a trash, versions. The pages live in the
// owner's base; the page asks the server's function `docs` (supabase/functions/docs) and follows its signal «docs».
// The editor is the shared one (lex-doc-editor.js, STANDARD В7.91, В7.94, В7.95); the tree is the part В7.96.
//
// Today «Docs» is a section opened from the rail (docs/archive/PLAN-HOME-BLOCKS.md, decision 11: «Документы — своё
// пространство»): the whole of it is this one module, so the space of iteration 4 of that plan takes it as it is.
//
// THE PAGE ITSELF — the editor, saving about a second after an edit, another device's edits coming in quietly, undo
// after a reload — is lex-doc-session.js (LexDocSession): one module with the iPhone, whose editor screen hosts the
// same session and editor in a web view (ios/Lex/DocsEditor). This file is the section around it: the tree of pages,
// the menus, Trash, Version history, the narrow window.
//
// A page in a window of its own (29.11.2026, docs/spec/20-chat.md, «Отдельное окно блока»; lex-chat-window.js, view `doc`): «Open in new
// window» in the menu of a page and of the bar, a Cmd-click on its row, its row dragged out of the window. That window is
// this section in its single mode (live.solo(id)): the page alone, no tree, no arrow «Pages», no other page put in its
// place when it goes (it says so instead). The page in two windows is two clients of the same page: an edit in one comes
// to the other by the signal «docs», as from another device.
//
// createSection(deps) — deps:
//   back, out             the arrow of the window (lex-back.js), or 'own' and the way out of its place (lex-section.js)
//   place                 the section stands in a place of its own (webchat/wc-section-make.js): the name of its slot on
//                         this device — its last page, its open branches, its unsaved page and its client are not the
//                         page's. The same page open here and there is two clients of it, as in two windows
//   signals               the channel of the database's signals (lex-account-events.js)
//   call(sub, query, body)  the edge function docs: GET `/docs<sub>?<query>`, or POST `/docs` with the body
//   beacon(body)          the same POST that outlives the tab (fetch keepalive, the pass read at once); false — not sent
//   upload(file)          a picture to the account's files (attach-upload, kind image) → its path
//   picture(path)         a file of the account → an object URL to show, or null
//   account()             the id of the account (the keys of this device's copies)
//   paintBar()            the thin bar of the window paints its name again (barName)
(function (global) {
  'use strict';

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('docs: ' + place, err, code); };

  const LAST_KEY = 'lexDocsLast';
  const OPEN_KEY = 'lexDocsOpen';

  // The page's own rows and copies: lex-doc-session.js (loaded before this file).
  const DS = () => global.LexDocSession;
  const uuid = () => DS().uuid();
  const readStore = (k) => DS().readStore(k);
  const writeStore = (k, v) => DS().writeStore(k, v);
  // One id for this tab: two tabs of one browser are two clients (the signal of one is news for the other).
  const CLIENT = `web-${(global.crypto && global.crypto.randomUUID) ? global.crypto.randomUUID() : String(Math.random()).slice(2)}`;

  // ── the menu of one page: one list for every place a page of Docs is named (Gennady 28.11.2026; 04.12.2026 — the tree of
  // «Pages» gets the same) — the tree of the section (its ⋯, the right button), ⋯ of the page, ⋯ of a document tile, the
  // rows of the tree of the unit «Pages» (wc-board-unit.js). Each place gives its own acts; the items, their words, icons
  // and order are here only. acts: { inside(id), versions(id), copy(id), trash(id) } (no `inside` — no «Add a page
  // inside»); o.window — «Open in new window» on top (LexChatWindow can open a window of a page).
  function pageMenu(id, acts, o) {
    const W = global.LexChatWindow;
    const win = !!(o && o.window) && !!W && !!id;
    return [
      ...(win ? [{ label: 'Open in new window', icon: 'window', onSelect: () => W.open({ view: 'doc', key: id }) }, { separator: true }] : []),
      ...(acts.inside ? [{ label: 'Add a page inside', icon: 'plus', onSelect: () => acts.inside(id) }] : []),
      { label: 'Version history', icon: 'refresh', onSelect: () => acts.versions(id) },
      { label: 'Copy as Markdown', icon: 'copy', onSelect: () => acts.copy(id) },
      { separator: true },
      { label: 'Move to Trash', icon: 'trash', danger: true, onSelect: () => acts.trash(id) },
    ];
  }
  // «Full width» of ⋯ of a page (Gennady 04.12.2026): first in the menu; session — the LexDocSession of the page shown.
  const widthItem = (session) => ({ label: 'Full width', icon: 'width', switch: session.wide(), onSelect: (on) => { session.setWide(on); } });
  // The page as Markdown into the clipboard (flush — what waits of it goes first).
  async function copyPage(call, id, flush) {
    if (flush) await flush();
    const j = await call('/markdown', { id }, null);
    await navigator.clipboard.writeText((j && j.markdown) || '');
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  function mark(paths, size) {
    const n = document.createElementNS(SVG_NS, 'svg');
    n.setAttribute('viewBox', '0 0 24 24');
    n.setAttribute('width', String(size));
    n.setAttribute('height', String(size));
    n.setAttribute('fill', 'none');
    n.setAttribute('stroke', 'currentColor');
    n.setAttribute('stroke-width', '2');
    n.setAttribute('stroke-linecap', 'round');
    n.setAttribute('stroke-linejoin', 'round');
    n.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      n.appendChild(p);
    }
    return n;
  }
  const P = {
    chevron: ['M9 6l6 6-6 6'],
    page: ['M6 3h8l4 4v14H6z', 'M14 3v4h4'],
    dots: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
    plus: ['M12 5v14', 'M5 12h14'],
    trash: ['M3 6h18', 'M8 6V4h8v2', 'M19 6l-1 14H6L5 6'],
    restore: ['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5'],
  };
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // ── the tree of pages (В7.96): one row and one action row for the section and the unit «Pages» (wc-board-unit.js) ──
  // treeRow(p, o) — a row of a page: the fold (o.kids, o.open, o.onToggle()), its emoji or the mark of a page, the name
  // (o.title), ⋯ (o.onMenu(anchor) — also the right button) and «+» (o.onAdd()) at its end, under the cursor; o.depth,
  // o.active — the open page; o.onOpen(e) — a press of the row. treeAction(cls, kind, label, onClick) — «New page»
  // (kind 'plus'), «Trash» (kind 'trash') under the tree.
  function treeRow(p, o) {
    const row = make('div', `lex-docs-row${o.active ? ' is-active' : ''}`);
    row.setAttribute('role', 'treeitem');
    row.tabIndex = 0;
    row.dataset.id = p.id;
    row.style.setProperty('--depth', String(o.depth || 0));
    if (o.kids) row.setAttribute('aria-expanded', o.open ? 'true' : 'false');
    if (o.active) row.setAttribute('aria-current', 'page');
    const fold = make('button', `lex-docs-fold${o.kids ? '' : ' is-empty'}${o.open ? ' is-open' : ''}`);
    fold.type = 'button';
    fold.tabIndex = -1;
    fold.setAttribute('aria-label', o.open ? 'Collapse' : 'Expand');
    if (o.kids) fold.appendChild(mark(P.chevron, 14));
    fold.addEventListener('click', (e) => { e.stopPropagation(); if (o.kids && o.onToggle) o.onToggle(); });
    const ico = make('span', 'lex-docs-ico');
    if (p.icon) ico.textContent = p.icon; else ico.appendChild(mark(P.page, 16));
    const name = make('span', 'lex-docs-name', o.title);
    const act = (paths, label, title, fn) => {
      const b = make('button', 'lex-docs-act');
      b.type = 'button';
      b.tabIndex = -1;
      b.setAttribute('aria-label', label);
      b.title = title;
      b.appendChild(mark(paths, 16));
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); });
      return b;
    };
    const more = act(P.dots, 'More', 'Delete, versions and more', (b) => o.onMenu(b));
    const plus = act(P.plus, 'Add a page inside', 'Add a page inside', () => o.onAdd());
    row.append(fold, ico, name, more, plus);
    row.addEventListener('click', (e) => o.onOpen(e));
    row.addEventListener('keydown', (e) => {
      if (e.target !== row) return;
      if (e.key === 'Enter') { e.preventDefault(); o.onOpen(e); }
      else if (e.key === 'ArrowRight' && o.kids && !o.open && o.onToggle) { e.preventDefault(); o.onToggle(); }
      else if (e.key === 'ArrowLeft' && o.open && o.onToggle) { e.preventDefault(); o.onToggle(); }
    });
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); o.onMenu({ left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY }); });
    return row;
  }
  function treeAction(cls, kind, label, onClick) {
    const b = make('button', `lex-docs-row is-action ${cls}`);
    b.type = 'button';
    const ico = make('span', 'lex-docs-ico');
    ico.appendChild(mark(P[kind], 16));
    b.append(make('span', 'lex-docs-fold is-empty'), ico, make('span', 'lex-docs-name', label));
    b.addEventListener('click', onClick);
    return b;
  }

  function when(at) {
    const d = new Date(at);
    if (Number.isNaN(d.getTime())) return '';
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return `Today, ${hm}`;
    const y = new Date(today); y.setDate(today.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return `Yesterday, ${hm}`;
    return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${hm}`;
  }
  const REASONS = {
    created: 'Created', idle: 'Edited', interval: 'Edited', manual: 'Saved by hand', before_delete: 'Before a big delete',
    before_replace: 'Before a rewrite', before_restore: 'Before a restore',
  };

  // The sections of this window: what one changed the others read at once (the signal «docs» brings the same later).
  const MATES = global.LexSection.peers();
  const LOCAL = new Set();   // the clients of this window

  function createSection(deps) {
    const S = global.LexSection;
    const client = deps.place ? `${CLIENT}-${deps.place}` : CLIENT;
    LOCAL.add(client);
    const heard = new Map();   // page → the newest rev heard of it from a section of this window
    const mates = MATES.join((what, p) => {
      if (p.page_id && p.rev) heard.set(p.page_id, p.rev);
      onSignal({ payload: p });
    });
    // Every write of this section is told to the others of the window.
    async function call(sub, query, body) {
      const j = await deps.call(sub, query, body);
      if (body && body.op) mates.tell('docs', { page_id: body.page_id || null, rev: (j && j.rev) || null, op: body.op, client });
      return j;
    }
    const UI = () => global.WcUI;
    const E = () => global.LexDocEditor;

    const moreBtn = S.iconButton('lex-section-icon lex-docs-more', '', 'More', (e) => openMenu(e.currentTarget));
    moreBtn.appendChild(mark(P.dots, 20));
    const frame = S.createFrame({
      title: 'Docs',
      cls: 'lex-docs',
      back: deps.back,
      out: deps.out,
      signals: deps.signals,
      events: ['docs'],
      check: (signal) => onSignal(signal),
      tools: [moreBtn],
      onBack: (to) => { if (to === 'home') { closeInner(); leaveEntered(); } else if (to === 'versions') closePreview(); },
    });

    // ── the screen: the tree on the left, the page on the right ─────────────────────────────────────────────────────
    const split = make('div', 'lex-docs-split');
    const nav = make('nav', 'lex-docs-tree');
    nav.setAttribute('aria-label', 'Pages');
    const navHead = make('div', 'lex-docs-tree-head', 'Pages');
    const list = make('div', 'lex-docs-list');
    list.setAttribute('role', 'tree');
    const newRow = treeAction('lex-docs-new', 'plus', 'New page', () => { createPage(null); });
    const trashRow = treeAction('lex-docs-trash', 'trash', 'Trash', () => { showTrash(); });
    nav.append(navHead, list, newRow, trashRow);
    const pane = make('main', 'lex-docs-page');
    const state = make('div', 'lex-docs-state');
    state.setAttribute('role', 'status');
    const sheet = make('div', 'lex-docs-sheet');
    const blank = make('div', 'lex-docs-blank');
    pane.append(state, sheet, blank);
    split.append(nav, pane);
    frame.body.appendChild(split);
    frame.body.classList.add('lex-docs-body');


    // ── the tree ────────────────────────────────────────────────────────────────────────────────────────────────────
    const pages = new Map();   // id → { id, parent_id, position, title, icon, rev, updated_at, has_children }
    let treeRead = false;
    const keyOf = (k) => `${k}:${(deps.account && deps.account()) || ''}`;
    const opened = new Set(readStore(keyOf(OPEN_KEY)) || []);
    const kidsOf = (parent) => [...pages.values()].filter((p) => (p.parent_id || null) === (parent || null))
      .sort((a, b) => (a.position - b.position) || String(a.id).localeCompare(String(b.id)));
    const pathOf = (id) => {
      const out = [];
      let p = pages.get(id);
      for (let i = 0; p && i < 64; i++) { out.unshift(p); p = p.parent_id ? pages.get(p.parent_id) : null; }
      return out;
    };
    const titleOf = (p) => (p && p.title) || 'Untitled';

    let noRight = false;
    // The single mode of a window of one page (live.solo): its id, or null.
    let soloId = null;
    const W = () => global.LexChatWindow || null;
    const canWindow = (id) => !!W() && !!id && id !== soloId && W().can('doc');
    const openWindow = (id, at) => { if (canWindow(id)) W().open({ view: 'doc', key: id }, at); };
    async function readTree() {
      let j;
      try {
        j = await call('', null, null);
      } catch (e) {
        if (e && e.status === 403) { noRight = true; paintTree(); paintBlank(); return; }
        throw e;
      }
      noRight = false;
      pages.clear();
      for (const p of (j && Array.isArray(j.pages) ? j.pages : [])) if (p && p.id) pages.set(p.id, p);
      treeRead = true;
      paintTree();
      // The open page went away (another device put it into the trash): its place is taken.
      const c = now();
      if (c && !pages.has(c.id) && !c.trashed) {
        if (soloId) { await session.leave(); paintGone(); return; }
        await openPage(fallbackPage(c.id), { quiet: true });
      }
    }

    function paintTree() {
      list.replaceChildren();
      const add = (parent, depth, host) => {
        for (const p of kidsOf(parent)) {
          const node = make('div', 'lex-docs-node');
          node.appendChild(rowOf(p, depth));
          const kids = kidsOf(p.id);
          if (kids.length && opened.has(p.id)) {
            const box = make('div', 'lex-docs-kids');
            box.setAttribute('role', 'group');
            add(p.id, depth + 1, box);
            node.appendChild(box);
          }
          host.appendChild(node);
        }
      };
      add(null, 0, list);
      newRow.hidden = noRight;
      trashRow.hidden = noRight;
      paintMeta();
    }

    function rowOf(p, depth) {
      const row = treeRow(p, {
        depth, kids: kidsOf(p.id).length > 0, open: opened.has(p.id), active: !!now() && now().id === p.id, title: titleOf(p),
        onToggle: () => toggle(p.id),
        onMenu: (anchor) => openPageMenu(anchor, p.id),
        onAdd: () => createPage(p.id),
        onOpen: (e) => {
          if (dragged) return;
          // Cmd-click (Ctrl-click off the Mac): the page in a window of its own, as a chat's row does (lex-chat-window.js).
          if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && canWindow(p.id)) { e.preventDefault(); openWindow(p.id); return; }
          openPage(p.id);
        },
      });
      row.addEventListener('pointerdown', (e) => startDrag(e, row, p.id));
      return row;
    }

    function toggle(id, on) {
      const want = on === undefined ? !opened.has(id) : on;
      if (want) opened.add(id); else opened.delete(id);
      writeStore(keyOf(OPEN_KEY), [...opened]);
      paintTree();
    }

    // ── a drag of a row: before a page, after it, or inside it (В7.96) ───────────────────────────────────────────────
    let dragged = false;
    let drag = null;
    let stopDrag = null;
    const dropLine = make('div', 'lex-docs-drop');
    function startDrag(e, row, id) {
      if (e.button !== 0 || e.target.closest('.lex-docs-fold, .lex-docs-act')) return;
      dragged = false;
      drag = { id, row, x: e.clientX, y: e.clientY, on: false, target: null };
      const move = (ev) => {
        if (!drag) return;
        if (!drag.on) {
          if (Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) < 4) return;
          drag.on = true;
          dragged = true;
          row.classList.add('is-dragged');
          document.body.classList.add('lex-docs-dragging');
        }
        ev.preventDefault();
        aim(ev.clientX, ev.clientY);
      };
      const up = (ev) => {
        global.removeEventListener('pointermove', move);
        global.removeEventListener('pointerup', up);
        global.removeEventListener('pointercancel', up);
        stopDrag = null;
        const d = drag;
        drag = null;
        dropLine.remove();
        row.classList.remove('is-dragged');
        document.body.classList.remove('lex-docs-dragging');
        for (const r of list.querySelectorAll('.lex-docs-row.is-drop')) r.classList.remove('is-drop');
        // Let go beyond the edge of the window: the page in a window of its own under the pointer (the Mac app only, where
        // a window opens with no press asked: LexChatWindow.canDrag).
        const out = !!ev && ev.type === 'pointerup' && (ev.clientX < 0 || ev.clientY < 0
          || ev.clientX > (global.innerWidth || 0) || ev.clientY > (global.innerHeight || 0));
        if (d && d.on && out && W() && W().canDrag('doc')) openWindow(d.id, { x: ev.screenX, y: ev.screenY });
        else if (d && d.on && d.target) movePage(d.id, d.target);
        // The click that ends a drag opens nothing.
        setTimeout(() => { dragged = false; }, 0);
      };
      global.addEventListener('pointermove', move);
      global.addEventListener('pointerup', up);
      global.addEventListener('pointercancel', up);
      stopDrag = () => up(null);
    }
    function inside(id, of) {
      for (let p = pages.get(id); p; p = p.parent_id ? pages.get(p.parent_id) : null) if (p.id === of) return true;
      return false;
    }
    function aim(x, y) {
      for (const r of list.querySelectorAll('.lex-docs-row.is-drop')) r.classList.remove('is-drop');
      dropLine.remove();
      drag.target = null;
      const hit = document.elementFromPoint(x, y);
      const row = hit && hit.closest ? hit.closest('.lex-docs-list .lex-docs-row') : null;
      if (!row || !row.dataset.id || !list.contains(row)) return;
      const id = row.dataset.id;
      if (inside(id, drag.id)) return;
      const r = row.getBoundingClientRect();
      const t = (y - r.top) / r.height;
      const p = pages.get(id);
      if (t > 0.3 && t < 0.7) {
        row.classList.add('is-drop');
        drag.target = { parent: id, after: kidsOf(id).filter((k) => k.id !== drag.id).slice(-1)[0]?.id || null };
        return;
      }
      const brothers = kidsOf(p.parent_id).filter((k) => k.id !== drag.id);
      const i = brothers.findIndex((k) => k.id === id);
      const after = t <= 0.3 ? (i > 0 ? brothers[i - 1].id : null) : id;
      drag.target = { parent: p.parent_id || null, after };
      const depth = Number(row.style.getPropertyValue('--depth')) || 0;
      dropLine.style.setProperty('--depth', String(depth));
      dropLine.style.top = `${(t <= 0.3 ? r.top : r.bottom) - list.getBoundingClientRect().top + list.scrollTop - 1}px`;
      list.appendChild(dropLine);
    }
    async function movePage(id, to) {
      const p = pages.get(id);
      if (!p) return;
      // In the tree at once; the server's tree takes its place.
      const brothers = kidsOf(to.parent).filter((k) => k.id !== id);
      const i = to.after ? brothers.findIndex((k) => k.id === to.after) + 1 : 0;
      brothers.splice(i, 0, p);
      brothers.forEach((k, n) => { k.position = n; });
      p.parent_id = to.parent;
      if (to.parent) opened.add(to.parent);
      paintTree();
      try {
        await post({ op: 'page_move', page_id: id, parent_id: to.parent, after: to.after });
      } catch (e) {
        say(`Not moved. ${(e && e.message) || ''}`.trim(), true);
      }
      readTree().catch((err) => { fault('the tree of the pages was not read', err); });
    }

    // ── the page: lex-doc-session.js ────────────────────────────────────────────────────────────────────────────────
    let opening = 0;
    const session = DS().create({
      sheet,
      scope: frame.el,
      call,
      beacon: deps.beacon,
      upload: deps.upload,
      picture: deps.picture,
      account: deps.account,
      client,
      say: (text, isError) => say(text, isError),
      page: (p) => notePage(p),
      subpage: (page, parentId) => {
        pages.set(page.id, Object.assign({ position: Number.MAX_SAFE_INTEGER }, page));
        opened.add(parentId);
        paintTree();
      },
      openPage: (id) => { openPage(id); },
      restore: (id) => { restorePage(id); },
      treeStale: () => { readTree().catch((err) => { fault('the tree of the pages was not read', err); }); },
      gone: () => { readTree().catch((err) => { fault('the tree of the pages was not read', err); }); },
      // ⌘Z of a place of its own is the page's only from inside it.
      isShown: () => frame.isShown() && (!deps.place || frame.el.contains(document.activeElement)),
    });
    const now = () => session.current();

    function post(body) {
      return call('', null, Object.assign({ command: uuid(), client }, body));
    }

    function fallbackPage(goneId) {
      const gone = pages.get(goneId);
      if (gone && gone.parent_id && pages.has(gone.parent_id)) return gone.parent_id;
      const roots = kidsOf(null).filter((p) => p.id !== goneId);
      return roots.length ? roots[0].id : null;
    }

    async function openPage(id, o) {
      o = o || {};
      const c = now();
      if (c && c.id === id && !o.again) { narrowPage(true); return; }
      const mine = ++opening;
      await session.leave();
      if (mine !== opening) return;
      if (!id) { paintBlank(); paintTree(); return; }
      let j;
      try {
        j = await call('/page', { id }, null);
      } catch (e) {
        if (mine !== opening) return;
        if (e && e.status === 404 && soloId) { pages.delete(id); paintTree(); paintGone(); return; }
        if (e && e.status === 404) { pages.delete(id); paintTree(); return openPage(fallbackPage(id), o); }
        say(`The page did not open. ${(e && e.message) || ''}`.trim(), true);
        return;
      }
      if (mine !== opening) return;
      for (const a of (j.path || [])) if (a && a.id) opened.add(a.id);
      writeStore(keyOf(OPEN_KEY), [...opened]);
      writeStore(keyOf(LAST_KEY), id);
      blank.replaceChildren();
      blank.hidden = true;
      sheet.hidden = false;
      session.mount(j);
      paintTree();
      paintMeta();
      if (!o.quiet) narrowPage(true);
    }

    // The head of the open page as the session knows it: the row of the tree and the name of the bar follow.
    function notePage(p) {
      const row = p && pages.get(p.id);
      if (!row) return;
      for (const k of ['title', 'icon', 'rev']) if (p[k] !== undefined) row[k] = p[k];
      paintTree();
    }

    function paintBlank() {
      sheet.hidden = true;
      sheet.replaceChildren();
      blank.hidden = false;
      blank.replaceChildren(noRight
        ? S.emptyState({ section: 'docs', title: 'No documents here', line: 'Docs belong to the account of the base.' })
        : S.emptyState({ section: 'docs', title: treeRead && !pages.size ? 'No pages yet' : 'No page open',
          line: 'A page holds text, lists, toggles, callouts and columns.', action: { label: 'New page', onClick: () => createPage(null) } }));
      paintMeta();
    }

    // The window of one page whose page went (Trash, another device): it says so, and puts no other page in its place.
    function paintGone() {
      sheet.hidden = true;
      sheet.replaceChildren();
      blank.hidden = false;
      blank.replaceChildren(S.emptyState({ section: 'docs', title: 'This page is gone',
        line: 'It was moved to Trash or deleted. Close this window, or restore the page from Trash in the main window.' }));
      paintMeta();
    }

    // The name in the thin bar of the window and the chosen row: the path of the open page.
    function paintMeta() {
      const c = now();
      for (const r of list.querySelectorAll('.lex-docs-row[data-id]')) {
        const on = !!c && r.dataset.id === c.id;
        r.classList.toggle('is-active', on);
        if (on) r.setAttribute('aria-current', 'page'); else r.removeAttribute('aria-current');
      }
      if (deps.paintBar) deps.paintBar();
      if (deps.place) frame.setTitle(barName());
    }

    // The word in the corner (Saving…, Saved, a refusal): the session's, and the section's own refusals.
    function say(text, isError) {
      state.textContent = text || '';
      state.classList.toggle('is-error', !!isError);
      state.hidden = !text;
    }

    // A signal «docs»: { page_id, rev, op, client }; null — the channel is back, read what is open.
    let treeTimer = null;
    async function onSignal(signal) {
      const p = signal && signal.payload;
      // Heard already from the section of this window that made it.
      if (p && p.rev && signal.event && LOCAL.has(p.client) && heard.get(p.page_id) >= p.rev) return;
      if (!session.onSignal(p)) return;
      clearTimeout(treeTimer);
      treeTimer = setTimeout(() => { readTree().catch((e) => console.warn('[docs] tree:', e && e.message)); }, 150);
    }

    // ── pages: new, subpage, delete, restore ─────────────────────────────────────────────────────────────────────────
    async function createPage(parent) {
      const id = uuid();
      try {
        await session.flush();
        const j = await post({ op: 'page_create', id, parent_id: parent || null, title: '' });
        const page = (j && j.page) || { id, parent_id: parent || null, title: '' };
        pages.set(id, Object.assign({ position: Number.MAX_SAFE_INTEGER, has_children: false }, page));
        if (parent) opened.add(parent);
        await openPage(id);
        session.focusTitle();
        readTree().catch((err) => { fault('the tree of the pages was not read', err); });
      } catch (e) {
        say(`The page was not made. ${(e && e.message) || ''}`.trim(), true);
      }
    }

    async function deletePage(id) {
      const p = pages.get(id);
      if (!p) return;
      const c = now();
      const openGone = !!c && inside(c.id, id);
      const next = openGone ? fallbackPage(id) : null;
      try {
        if (openGone) await session.flush();
        await post({ op: 'page_delete', page_id: id });
      } catch (e) {
        say(`Not moved to Trash. ${(e && e.message) || ''}`.trim(), true);
        return;
      }
      for (const q of [...pages.values()]) if (inside(q.id, id)) pages.delete(q.id);
      if (openGone) await openPage(next && pages.has(next) ? next : (kidsOf(null)[0] || {}).id || null, { quiet: true });
      else paintTree();
      readTree().catch((err) => { fault('the tree of the pages was not read', err); });
      // The open page held a block of that page: it reads again.
      if (now() && !openGone) session.readAgain();
    }

    async function restorePage(id) {
      try {
        await post({ op: 'page_restore', page_id: id });
      } catch (e) {
        say(`Not restored. ${(e && e.message) || ''}`.trim(), true);
        return false;
      }
      await readTree().catch((err) => { fault('the tree of the pages was not read', err); });
      await openPage(id, { again: true });
      return true;
    }

    // ── the menu of a page (the row's ⋯, a right click) and of the screen (⋯ of the bar) ──────────────────────────
    function pageItems(id) {
      return pageMenu(id, { inside: createPage, versions: showVersions, copy: copyMarkdown, trash: deletePage }, { window: canWindow(id) });
    }
    function openPageMenu(anchor, id) { UI().menu(anchor, pageItems(id)); }
    // ⋯ of the thin bar (wc-app.js, screenMenu) and of the section's own bar: the open page's items, a new page, Trash.
    // «Full width» (Gennady 04.12.2026): the first item of ⋯ of the open page — on by default; off, this page's text is a
    // column of 820. The page's own field on the server (LexDocSession setWide): the same on every device.
    function menuItems() {
      if (noRight || frame.screen !== 'home') return [];
      const c = now();
      // The window of one page: its own items only (no new page, no Trash: those are the main window's).
      if (soloId) return c && !c.trashed ? [widthItem(session), { separator: true }, ...pageItems(c.id).filter((x) => x.label !== 'Add a page inside' && x.label !== 'Move to Trash')] : [];
      const items = [];
      // The open page first: «Open in new window» on top, as in the menu of its row.
      if (c && !c.trashed) items.push(...pageItems(c.id).filter((x) => x.label !== 'Add a page inside'));
      items.unshift({ label: 'New page', icon: 'pencil', onSelect: () => createPage(null) });
      if (c && !c.trashed) items.unshift(widthItem(session), { separator: true });
      items.push({ label: 'Trash', icon: 'archive', onSelect: () => showTrash() });
      return items;
    }
    function openMenu(anchor) { UI().menu(anchor, menuItems()); }

    async function copyMarkdown(id) {
      try {
        await copyPage(call, id, now() && now().id === id ? () => session.flush() : null);
      } catch (e) {
        say(`Not copied. ${(e && e.message) || ''}`.trim(), true);
      }
    }

    // ── screens inside the section: Version history, a version, Trash ───────────────────────────────────────────────
    let preview = null;
    function closePreview() { if (preview) { try { preview.destroy(); } catch (_) { /* gone */ } preview = null; } }
    function closeInner() { closePreview(); }

    async function showVersions(id) {
      if (now() && now().id === id) await session.flush();
      const body = frame.push({ id: 'versions', title: 'Version history' });
      body.classList.add('lex-docs-inner');
      const box = make('div', 'lex-section-list');
      body.appendChild(box);
      let j;
      try { j = await call('/versions', { page_id: id }, null); } catch (e) {
        frame.say(`The versions did not open. ${(e && e.message) || ''}`.trim(), true);
        return;
      }
      const vs = (j && Array.isArray(j.versions) ? j.versions : []);
      if (!vs.length) { body.appendChild(S.emptyState({ section: 'docs', title: 'No versions yet', line: 'A version is taken after a pause in the edits.' })); return; }
      for (const v of vs) {
        box.appendChild(S.row({
          title: when(v.at),
          sub: `${REASONS[v.reason] || v.reason || 'Version'} · ${v.n_blocks} ${v.n_blocks === 1 ? 'block' : 'blocks'}${v.by && v.by !== 'Lex' ? ` · ${v.by}` : ''}`,
          onClick: () => showVersion(id, v),
        }));
      }
    }
    async function showVersion(pageId, v) {
      // The page as it was; a version the server does not show can still be restored (its head keeps Restore).
      let j = null;
      let failed = '';
      try { j = await call('/version', { id: v.id }, null); } catch (e) { failed = (e && e.message) || ''; }
      const body = frame.push({ id: 'version', title: when(v.at) });
      frame.setHead({
        title: when(v.at),
        sub: REASONS[v.reason] || '',
        action: { icon: P.restore, label: 'Restore', ariaLabel: 'Restore this version', onClick: () => restoreVersion(pageId, v) },
      });
      body.classList.add('lex-docs-inner');
      if (!j) {
        frame.say(`The version did not open. ${failed}`.trim(), true);
        body.appendChild(S.emptyState({ section: 'docs', title: 'No preview', line: `${v.n_blocks} ${v.n_blocks === 1 ? 'block' : 'blocks'}. Restore puts the page back as it was then.` }));
        return;
      }
      const host = make('div', 'lex-docs-editor is-preview');
      body.appendChild(host);
      const ver = (j && j.version) || {};
      const meta = { title: ver.title || (pages.get(pageId) || {}).title || '', icon: ver.icon || '', cover: '' };
      closePreview();
      preview = E().create(host, { blocks: DS().blocksOf({ blocks: j.blocks, child_pages: {} }), meta });
      preview.setEditable(false);
    }
    async function restoreVersion(pageId, v) {
      try {
        if (now() && now().id === pageId) await session.flush();
        await post({ op: 'version_restore', page_id: pageId, version_id: v.id });
      } catch (e) {
        frame.say(`Not restored. ${(e && e.message) || ''}`.trim(), true);
        return;
      }
      closePreview();
      frame.reset();
      if (now() && now().id === pageId) await session.readAgain(true); else await openPage(pageId);
      readTree().catch((err) => { fault('the tree of the pages was not read', err); });
      leaveEntered();
    }

    // A screen of the section entered from outside its first one (Trash or Version history from ⋯ of a tile, from the tree of
    // «Pages», wc-section-make.js put `act`): «‹» on it leads out of the section, back where it was asked from — not to the
    // tree and the page of the section (Gennady 04.12.2026: «уровнем над деревом, ‹ — назад»). A Restore there leads out too.
    let entered = false;
    function leaveEntered() {
      if (!entered) return false;
      entered = false;
      const out = deps.out && typeof deps.out === 'function' ? deps.out() : null;
      if (!out || typeof out.go !== 'function') return false;
      setTimeout(() => out.go(), 0);
      return true;
    }

    async function showTrash() {
      await session.flush();
      const body = frame.push({ id: 'trash', title: 'Trash' });
      body.classList.add('lex-docs-inner');
      await paintTrash(body);
    }
    async function paintTrash(body) {
      let j;
      try { j = await call('/trash', null, null); } catch (e) {
        frame.say(`Trash did not open. ${(e && e.message) || ''}`.trim(), true);
        return;
      }
      body.replaceChildren();
      const ps = (j && Array.isArray(j.pages) ? j.pages : []);
      const bs = (j && Array.isArray(j.blocks) ? j.blocks : []);
      if (!ps.length && !bs.length) {
        body.appendChild(S.emptyState({ section: 'docs', title: 'Trash is empty', line: 'Deleted pages and blocks stay here for 30 days.' }));
        return;
      }
      const left = (n) => `${n} ${n === 1 ? 'day' : 'days'} left`;
      const group = (title, rows) => {
        if (!rows.length) return;
        body.appendChild(S.groupLabel(title, rows.length));
        const box = make('div', 'lex-section-list');
        rows.forEach((r) => box.appendChild(r));
        body.appendChild(box);
      };
      group('Pages', ps.map((p) => {
        const row = S.row({
          title: `${p.icon ? `${p.icon} ` : ''}${p.title || 'Untitled'}`,
          sub: `${when(p.deleted_at)} · ${left(p.days_left)}${p.pages_inside ? ` · ${p.pages_inside} inside` : ''}`,
          onClick: () => UI().menu(row, [{ label: 'Restore', icon: 'retry', onSelect: async () => {
            // Back to the page that came back, not Trash (a narrow window gets its arrow «Pages» there).
            if (await restorePage(p.id)) { frame.reset(); if (!leaveEntered()) narrowPage(true); }
          } }]),
        });
        return row;
      }));
      group('Blocks', bs.map((b) => {
        const row = S.row({
          title: b.text || (b.type === 'divider' ? 'Divider' : 'Empty block'),
          sub: `${b.page_title || 'Untitled'} · ${when(b.deleted_at)} · ${left(b.days_left)}`,
          onClick: () => UI().menu(row, [{ label: 'Restore', icon: 'retry', onSelect: async () => {
            try {
              await post({ op: 'block_restore', page_id: b.page_id, block_ids: [b.id] });
            } catch (e) { frame.say(`Not restored. ${(e && e.message) || ''}`.trim(), true); return; }
            // Back to its page, where the block stands again — not Trash.
            frame.reset();
            if (now() && now().id === b.page_id) { await session.readAgain(true); narrowPage(true); } else await openPage(b.page_id);
            leaveEntered();
          } }]),
        });
        return row;
      }));
    }

    // ── a narrow window: the tree or the page ───────────────────────────────────────────────────────────────────────
    const narrow = () => split.getBoundingClientRect().width > 0 && split.getBoundingClientRect().width < 720;
    function narrowPage(on) {
      split.classList.toggle('is-page', !!on);
      frame.setStep(on && narrow() && !soloId ? { title: 'Pages', go: () => narrowPage(false) } : null);
    }
    // The window grows or shrinks past 720: the arrow comes or goes with it.
    let sized = null;
    if (typeof global.ResizeObserver === 'function') {
      let was = null;
      sized = new global.ResizeObserver(() => {
        const n = narrow();
        if (n === was) return;
        was = n;
        if (frame.isShown()) narrowPage(split.classList.contains('is-page'));
      });
      sized.observe(split);
    }

    // The thin bar of the window: «Docs / a page / its page».
    function barName() {
      const c = now();
      if (!c || frame.screen !== 'home') return 'Docs';
      if (soloId) return pathOf(c.id).map(titleOf).join(' / ') || titleOf(c);
      return ['Docs', ...pathOf(c.id).map(titleOf)].join(' / ');
    }

    let first = null;
    const live = {
      el: frame.el,
      warm() {
        if (!first) first = readTree().catch((e) => { first = null; throw e; });
        return first;
      },
      async show() {
        frame.enter();
        frame.watch();
        try { await (treeRead ? readTree() : this.warm()); } catch (e) {
          console.warn('[docs] tree:', e && e.message);
          frame.lookNow();
        }
        const c = now();
        if (soloId && !noRight) {
          if (!c || c.id !== soloId) await openPage(soloId, { quiet: true });
          else if (pages.get(c.id) && pages.get(c.id).rev && pages.get(c.id).rev !== c.rev) session.readAgain();
        } else if (!c && !noRight) {
          const last = readStore(keyOf(LAST_KEY));
          const id = last && pages.has(last) ? last : (kidsOf(null)[0] || {}).id;
          if (id) await openPage(id, { quiet: true }); else paintBlank();
        } else if (c) {
          const p = pages.get(c.id);
          if (p && p.rev && p.rev !== c.rev) session.readAgain();
          narrowPage(split.classList.contains('is-page'));
        } else paintBlank();
      },
      hide() {
        if (now()) session.flush().catch((err) => { fault('the page was not saved', err); });
        frame.unwatch();
      },
      stopOpening() { frame.stopOpening(); },
      // The single mode of a window of one page (wc-app.js openSolo): the page alone, before show() opens it.
      solo(id) {
        if (!id) return;
        soloId = String(id);
        split.classList.add('is-solo', 'is-page');
      },
      barName,
      menu: menuItems,
      // The items of one page (⋯ of a tile that shows it, wc-app.js docItems) and the screens they open.
      screenAt: (at, id) => {
        if (at !== 'trash' && !(at === 'versions' && id)) return null;
        entered = true;
        return at === 'trash' ? showTrash() : showVersions(id);
      },
      addInside: (id) => createPage(id),
      // What is open over the page (the place of a tile after a reload); a version is not kept, its list is.
      where: () => {
        const at = frame.ids[1] === 'trash' || (frame.ids[1] === 'versions' && now()) ? frame.ids[1] : null;
        const page = now() && (at || split.classList.contains('is-page')) ? now().id : null;
        return at || page ? { at, page } : null;
      },
      async restore(w) {
        if (w.page && pages.has(w.page)) await openPage(w.page);
        if (w.at) await live.screenAt(w.at, w.page);
      },
      // The page shown in a place of its own.
      open: (id) => openPage(id),
      // → a promise: what waits is sent (what did not go stays in this device's copy under the place's slot).
      async destroy() {
        opening += 1;
        mates.leave();
        LOCAL.delete(client);
        clearTimeout(treeTimer);
        if (stopDrag) stopDrag();
        if (sized) sized.disconnect();
        closePreview();
        frame.destroy();
        await session.destroy();
      },
      // For the live checks: the open page and what waits.
      _state: () => Object.assign(session.state(), { pages: pages.size }),
      _editor: () => now() && now().ed,
      _open: (id) => openPage(id),
      _flush: () => session.flush(),
      _cur: () => now(),
    };
    // The live checks reach the section through here (dev-tools: the stand drives the page by CDP).
    if (!deps.place) global.WcDocs._live = live;
    return live;
  }

  global.WcDocs = { createSection, pageMenu, widthItem, copyPage, treeRow, treeAction, _flatten: (b, h) => DS().flatten(b, h), _canon: (v) => DS().canon(v) };
})(typeof self !== 'undefined' ? self : globalThis);
