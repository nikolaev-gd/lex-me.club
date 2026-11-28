// wc-docs.js — the section «Docs» of the page and the Mac app (28.11.2026, docs/spec/22-documents.md).
//
// Gennady, 28.11.2026: Lex gets a space of pages as Notion has it — the tree of pages on the left, the page on the
// right, saved by itself about a second after an edit, undo after a reload, a trash, versions. The pages live in the
// owner's base; the page asks the server's function `docs` (supabase/functions/docs) and follows its signal «docs».
// The editor is the shared one (lex-doc-editor.js, STANDARD В7.91, В7.94, В7.95); the tree is the part В7.96.
//
// Today «Docs» is a section opened from the rail (docs/PLAN-HOME-BLOCKS.md, decision 11: «Документы — своё
// пространство»): the whole of it is this one module, so the space of iteration 4 of that plan takes it as it is.
//
// SAVING. Every change of the editor marks the page dirty; ~1 s after the last one (5 s at most while the typing goes
// on) the blocks that differ from what the server confirmed go as one `save` — in the order of a walk of the tree,
// a parent before its children, each with its parent and the brother before it — with the ids that are gone in
// `deleted`. Every request has its own `command` (the base answers a repeat with the same answer) and `client`, the id
// of this tab: the signal of our own change is known by it. A request that got no answer goes again with the same
// command. A tab that is closed or hidden sends what waits at once (keepalive), and the page as it is stays in
// localStorage until the server took it: the next opening sends it if the server has nothing newer.
//
// ANOTHER DEVICE. The signal «docs» of another client for the open page reads it again and puts it into the editor
// quietly — no step of the undo, no save back, the cursor where it was. While the person types, the read waits for a
// pause and goes after this tab's own edits went: the base merges by block.
//
// UNDO AFTER A RELOAD. ⌘Z with nothing left in the editor's own history asks the server (`undo`): the page as in its
// previous version, every next ⌘Z one older. ⌘⇧Z with nothing to redo in the editor brings back the version the server
// took before that undo (`version_restore` of `before`).
//
// createSection(deps) — deps:
//   back                  the arrow of the window (lex-back.js)
//   signals               the channel of the database's signals (lex-account-events.js)
//   call(sub, query, body)  the edge function docs: GET `/docs<sub>?<query>`, or POST `/docs` with the body
//   beacon(body)          the same POST that outlives the tab (fetch keepalive, the pass read at once); false — not sent
//   upload(file)          a picture to the account's files (attach-upload, kind image) → its path
//   picture(path)         a file of the account → an object URL to show, or null
//   account()             the id of the account (the keys of this device's copies)
//   paintBar()            the thin bar of the window paints its name again (barName)
(function (global) {
  'use strict';

  const SAVE_MS = 1000;        // the pause after the last edit
  const SAVE_MAX_MS = 5000;    // the longest a dirty page waits while the typing goes on
  const IDLE_MS = 1500;        // no key this long — the person is not typing: a change of another device may come in
  const AGAIN_MS = [1000, 3000, 10000];
  const SAVED_MS = 2000;       // «Saved» stays this long
  const KEEP_MS = 2000;        // the copy of a dirty page in localStorage at most this often
  const LAST_KEY = 'lexDocsLast';
  const OPEN_KEY = 'lexDocsOpen';
  const PENDING_KEY = 'lexDocsPending';

  const uuid = () => (global.crypto && global.crypto.randomUUID ? global.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));
  // One id for this tab: two tabs of one browser are two clients (the signal of one is news for the other).
  const CLIENT = `web-${uuid()}`;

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

  // JSON with the keys in one order: the base keeps jsonb, which orders keys its own way.
  function canon(v) {
    if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
    if (v && typeof v === 'object') {
      return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
    }
    return JSON.stringify(v === undefined ? null : v);
  }

  // ── The blocks of the editor ↔ the rows of the base ────────────────────────────────────────────────────────────
  // The editor's page block holds { pageId, title, icon }; the base keys the block on props.page_id (the subpage, its
  // line in Markdown, its trash with the block). The title and icon of a subpage are the page's own (child_pages).
  function propsOut(b) {
    const p = Object.assign({}, b.props || {});
    if (b.type === 'page') {
      const out = { page_id: p.pageId || null };
      if (p.textColor) out.textColor = p.textColor;
      if (p.bgColor) out.bgColor = p.bgColor;
      return out;
    }
    for (const k of Object.keys(p)) if (p[k] === null || p[k] === undefined) delete p[k];
    return p;
  }
  function propsIn(r, kids) {
    const p = Object.assign({}, r.props || {});
    if (r.type !== 'page') return p;
    const id = p.page_id || null;
    delete p.page_id;
    const c = (id && kids && kids[id]) || {};
    return Object.assign(p, { pageId: id, title: c.title || '', icon: c.icon || '' });
  }
  const blocksOf = (j) => global.LexDocEditor.fromRows((j && Array.isArray(j.blocks) ? j.blocks : [])
    .map((r) => Object.assign({}, r, { props: propsIn(r, j.child_pages) })));
  // A page block with no page yet (the subpage is being made) is not saved: a new one is left out (the brothers do
  // not name it), one that stood before as another kind keeps its row as it was until its page is there.
  const unborn = (b) => b.type === 'page' && !(b.props && b.props.pageId);
  // The rows of the base in the order of a walk: { id, parent_id, after, type, props, content }.
  function flatten(blocks, held) {
    const out = [];
    const walk = (list, parent) => {
      let prev = null;
      for (const b of list || []) {
        if (unborn(b) && !(held && held.has(b.id))) continue;
        out.push({ id: b.id, parent_id: parent, after: prev, type: b.type, props: propsOut(b), content: b.content || [], frozen: unborn(b) });
        prev = b.id;
        walk(b.children, b.id);
      }
    };
    walk(blocks, null);
    return out;
  }
  const sigOf = (r) => canon([r.parent_id, r.after, r.type, r.props, r.content]);
  // Fresh ids for blocks that go to another page (a block turned into a page takes its children there).
  function freshIds(blocks) {
    return (blocks || []).map((b) => Object.assign({}, b, { id: uuid(), children: freshIds(b.children) }));
  }

  const readStore = (k) => { try { return JSON.parse(global.localStorage.getItem(k) || 'null'); } catch (_) { return null; } };
  const writeStore = (k, v) => { try { if (v == null) global.localStorage.removeItem(k); else global.localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* no storage */ } };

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

  function createSection(deps) {
    const S = global.LexSection;
    const UI = () => global.WcUI;
    const E = () => global.LexDocEditor;

    const moreBtn = S.iconButton('lex-section-icon lex-docs-more', '', 'More', (e) => openMenu(e.currentTarget));
    moreBtn.appendChild(mark(P.dots, 20));
    const frame = S.createFrame({
      title: 'Docs',
      cls: 'lex-docs',
      back: deps.back,
      signals: deps.signals,
      events: ['docs'],
      check: (signal) => onSignal(signal),
      tools: [moreBtn],
      onBack: (to) => { if (to === 'home') closeInner(); else if (to === 'versions') closePreview(); },
    });

    // ── the screen: the tree on the left, the page on the right ─────────────────────────────────────────────────────
    const split = make('div', 'lex-docs-split');
    const nav = make('nav', 'lex-docs-tree');
    nav.setAttribute('aria-label', 'Pages');
    const navHead = make('div', 'lex-docs-tree-head', 'Pages');
    const list = make('div', 'lex-docs-list');
    list.setAttribute('role', 'tree');
    const newRow = treeAction('lex-docs-new', P.plus, 'New page', () => { createPage(null); });
    const trashRow = treeAction('lex-docs-trash', P.trash, 'Trash', () => { showTrash(); });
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

    function treeAction(cls, paths, label, onClick) {
      const b = make('button', `lex-docs-row is-action ${cls}`);
      b.type = 'button';
      const ico = make('span', 'lex-docs-ico');
      ico.appendChild(mark(paths, 16));
      b.append(make('span', 'lex-docs-fold is-empty'), ico, make('span', 'lex-docs-name', label));
      b.addEventListener('click', onClick);
      return b;
    }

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
    async function readTree() {
      let j;
      try {
        j = await deps.call('', null, null);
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
      if (cur && !pages.has(cur.id) && !cur.trashed) await openPage(fallbackPage(cur.id), { quiet: true });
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
      const kids = kidsOf(p.id).length > 0;
      const row = make('div', `lex-docs-row${cur && cur.id === p.id ? ' is-active' : ''}`);
      row.setAttribute('role', 'treeitem');
      row.tabIndex = 0;
      row.dataset.id = p.id;
      row.style.setProperty('--depth', String(depth));
      if (kids) row.setAttribute('aria-expanded', opened.has(p.id) ? 'true' : 'false');
      if (cur && cur.id === p.id) row.setAttribute('aria-current', 'page');
      const fold = make('button', `lex-docs-fold${kids ? '' : ' is-empty'}${opened.has(p.id) ? ' is-open' : ''}`);
      fold.type = 'button';
      fold.tabIndex = -1;
      fold.setAttribute('aria-label', opened.has(p.id) ? 'Collapse' : 'Expand');
      if (kids) fold.appendChild(mark(P.chevron, 14));
      fold.addEventListener('click', (e) => { e.stopPropagation(); if (kids) toggle(p.id); });
      const ico = make('span', 'lex-docs-ico');
      if (p.icon) ico.textContent = p.icon; else ico.appendChild(mark(P.page, 16));
      const name = make('span', 'lex-docs-name', titleOf(p));
      const more = make('button', 'lex-docs-act');
      more.type = 'button';
      more.tabIndex = -1;
      more.setAttribute('aria-label', 'More');
      more.title = 'Delete, versions and more';
      more.appendChild(mark(P.dots, 16));
      more.addEventListener('click', (e) => { e.stopPropagation(); pageMenu(more, p.id); });
      const plus = make('button', 'lex-docs-act');
      plus.type = 'button';
      plus.tabIndex = -1;
      plus.setAttribute('aria-label', 'Add a page inside');
      plus.title = 'Add a page inside';
      plus.appendChild(mark(P.plus, 16));
      plus.addEventListener('click', (e) => { e.stopPropagation(); createPage(p.id); });
      row.append(fold, ico, name, more, plus);
      row.addEventListener('click', () => { if (!dragged) openPage(p.id); });
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); openPage(p.id); }
        else if (e.key === 'ArrowRight' && kids && !opened.has(p.id)) { e.preventDefault(); toggle(p.id); }
        else if (e.key === 'ArrowLeft' && opened.has(p.id)) { e.preventDefault(); toggle(p.id); }
      });
      row.addEventListener('contextmenu', (e) => { e.preventDefault(); pageMenu({ left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY }, p.id); });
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
      const up = () => {
        global.removeEventListener('pointermove', move);
        global.removeEventListener('pointerup', up);
        global.removeEventListener('pointercancel', up);
        const d = drag;
        drag = null;
        dropLine.remove();
        row.classList.remove('is-dragged');
        document.body.classList.remove('lex-docs-dragging');
        for (const r of list.querySelectorAll('.lex-docs-row.is-drop')) r.classList.remove('is-drop');
        if (d && d.on && d.target) movePage(d.id, d.target);
        // The click that ends a drag opens nothing.
        setTimeout(() => { dragged = false; }, 0);
      };
      global.addEventListener('pointermove', move);
      global.addEventListener('pointerup', up);
      global.addEventListener('pointercancel', up);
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
      if (!row || !row.dataset.id) return;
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
      readTree().catch(() => {});
    }

    // ── the page ────────────────────────────────────────────────────────────────────────────────────────────────────
    // cur: the open page — { id, ed, base (id → sig of the confirmed row), held (ids of the confirmed rows),
    // rev, meta, coverUrl, coverPath, dirty, metaDirty, timer, firstAt, inflight, retry, lastLocalAt, remoteWanted,
    // redo: [version ids], updatedAt }.
    let cur = null;
    let opening = 0;
    const coverPaths = new Map();   // object URL → path of the file

    function post(body) {
      return deps.call('', null, Object.assign({ command: uuid(), client: CLIENT }, body));
    }

    function fallbackPage(goneId) {
      const gone = pages.get(goneId);
      if (gone && gone.parent_id && pages.has(gone.parent_id)) return gone.parent_id;
      const roots = kidsOf(null).filter((p) => p.id !== goneId);
      return roots.length ? roots[0].id : null;
    }

    async function openPage(id, o) {
      o = o || {};
      if (cur && cur.id === id && !o.again) { narrowPage(true); return; }
      const mine = ++opening;
      await leavePage();
      if (mine !== opening) return;
      if (!id) { paintBlank(); paintTree(); return; }
      let j;
      try {
        j = await deps.call('/page', { id }, null);
      } catch (e) {
        if (mine !== opening) return;
        if (e && e.status === 404) { pages.delete(id); paintTree(); return openPage(fallbackPage(id), o); }
        say(`The page did not open. ${(e && e.message) || ''}`.trim(), true);
        return;
      }
      if (mine !== opening) return;
      for (const a of (j.path || [])) if (a && a.id) opened.add(a.id);
      writeStore(keyOf(OPEN_KEY), [...opened]);
      writeStore(keyOf(LAST_KEY), id);
      mount(j);
      if (!o.quiet) narrowPage(true);
    }

    function mount(j) {
      const page = j.page || {};
      sheet.replaceChildren();
      blank.replaceChildren();
      blank.hidden = true;
      sheet.hidden = false;
      const c = {
        id: page.id, rev: page.rev || 0, updatedAt: page.updated_at, base: new Map(), held: new Set(),
        meta: { title: page.title || '', icon: page.icon || '', cover: '' }, coverUrl: '', coverPath: null,
        dirty: false, metaDirty: false, timer: null, firstAt: 0, inflight: null, retry: null, lastLocalAt: 0,
        remoteWanted: false, redo: [], quiet: 0, trashed: !!page.deleted_at, keptAt: 0, ed: null,
      };
      cur = c;
      if (pages.has(c.id)) Object.assign(pages.get(c.id), { title: page.title, icon: page.icon, rev: page.rev });
      const host = make('div', 'lex-docs-editor');
      sheet.appendChild(host);
      c.ed = E().create(host, {
        blocks: blocksOf(j),
        meta: c.meta,
        onChange: () => onLocal(c),
        onMetaChange: (m) => onMeta(c, m),
        onCreatePage: (blockId, p) => makeSubpage(c, blockId, p),
        onOpenPage: (pageId) => { if (pageId) openPage(pageId); },
        onUploadCover: (file) => uploadCover(file),
      });
      if (c.trashed) {
        c.ed.setEditable(false);
        const note = make('div', 'lex-docs-note');
        note.append(make('span', null, 'This page is in Trash.'));
        const back = global.LexMessage.button({ label: 'Restore' });
        back.addEventListener('click', () => restorePage(c.id));
        note.appendChild(back);
        sheet.prepend(note);
      }
      takeBase(c);
      // The cover is a file of the account: shown through an object URL, saved as its path.
      const cover = page.cover;
      if (cover && cover.path) {
        Promise.resolve(deps.picture(cover.path)).then((url) => {
          if (!url || cur !== c) return;
          coverPaths.set(url, cover.path);
          c.coverUrl = url;
          c.coverPath = cover.path;
          c.meta.cover = url;
          c.ed.setMeta({ cover: url });
        }).catch(() => {});
      }
      replayKept(c);
      paintTree();
      paintMeta();
      say('');
      // A new page, as in Notion: the caret stands in its title.
      if (!c.trashed && !c.meta.title && !(j.blocks || []).length && c.ed._head) c.ed._head.focusTitle(true);
    }

    // What the server confirmed: the rows the editor holds now (they came from the server, or the server took them).
    function takeBase(c) {
      c.base.clear();
      c.held.clear();
      for (const r of flatten(c.ed.getBlocks())) { c.base.set(r.id, sigOf(r)); c.held.add(r.id); }
    }

    async function leavePage() {
      const c = cur;
      if (!c) return;
      await flush(c);
      if (cur !== c) return;
      try { c.ed.destroy(); } catch (_) { /* gone */ }
      cur = null;
      sheet.replaceChildren();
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

    // The name in the thin bar of the window and the chosen row: the path of the open page.
    function paintMeta() {
      for (const r of list.querySelectorAll('.lex-docs-row[data-id]')) {
        const on = !!cur && r.dataset.id === cur.id;
        r.classList.toggle('is-active', on);
        if (on) r.setAttribute('aria-current', 'page'); else r.removeAttribute('aria-current');
      }
      if (deps.paintBar) deps.paintBar();
    }

    // ── saving ──────────────────────────────────────────────────────────────────────────────────────────────────────
    let savedTimer = null;
    function say(text, isError) {
      clearTimeout(savedTimer);
      state.textContent = text || '';
      state.classList.toggle('is-error', !!isError);
      state.hidden = !text;
    }
    function paintSaving() {
      if (!cur) return;
      if (cur.dirty || cur.metaDirty || cur.inflight) { say(cur.retry ? 'Offline · will save' : 'Saving…'); return; }
      say('Saved');
      savedTimer = setTimeout(() => { if (state.textContent === 'Saved') say(''); }, SAVED_MS);
    }

    function onLocal(c) {
      if (c.quiet || cur !== c || c.trashed) return;
      c.lastLocalAt = Date.now();
      c.redo = [];
      schedule(c);
    }
    function onMeta(c, m) {
      if (c.quiet || cur !== c) return;
      const was = c.meta;
      c.meta = Object.assign({}, m);
      c.metaDirty = true;
      c.lastLocalAt = Date.now();
      // The row of the tree and the name of the bar follow the title at once.
      const p = pages.get(c.id);
      if (p && (was.title !== m.title || was.icon !== m.icon)) {
        p.title = m.title;
        p.icon = m.icon;
        const row = list.querySelector(`.lex-docs-row[data-id="${CSS.escape(c.id)}"]`);
        if (row) {
          row.querySelector('.lex-docs-name').textContent = titleOf(p);
          const ico = row.querySelector('.lex-docs-ico');
          ico.replaceChildren();
          if (p.icon) ico.textContent = p.icon; else ico.appendChild(mark(P.page, 16));
        }
        if (deps.paintBar) deps.paintBar();
      }
      schedule(c);
    }
    function schedule(c) {
      if (!c.dirty && !c.metaDirty) c.firstAt = Date.now();
      c.dirty = true;
      clearTimeout(c.timer);
      const wait = Date.now() - c.firstAt >= SAVE_MAX_MS ? 0 : SAVE_MS;
      c.timer = setTimeout(() => { flush(c).catch(() => {}); }, wait);
      if (Date.now() - c.keptAt > KEEP_MS) keepLocal(c);
      paintSaving();
    }

    // The blocks to send and the ids gone, against what the server confirmed.
    function diff(c) {
      const rows = flatten(c.ed.getBlocks(), c.held);
      const seen = new Set();
      const blocks = [];
      for (const r of rows) {
        seen.add(r.id);
        if (r.frozen) continue;
        const s = sigOf(r);
        if (c.base.get(r.id) !== s) blocks.push({ row: r, sig: s });
      }
      const deleted = [...c.base.keys()].filter((id) => !seen.has(id));
      return { blocks, deleted };
    }
    const wire = (r) => ({ id: r.id, parent_id: r.parent_id, after: r.after, type: r.type, props: r.props, content: r.content });

    async function metaBody(c) {
      const m = c.meta;
      const body = { op: 'page_update', page_id: c.id, title: m.title || '', icon: m.icon || null };
      if ((m.cover || '') !== (c.coverUrl || '')) {
        if (!m.cover) body.cover = null;
        else if (coverPaths.has(m.cover)) body.cover = { path: coverPaths.get(m.cover) };
        else {
          // A link pasted as the cover: the picture becomes a file of the account (the base keeps only its own files).
          const path = await coverFromLink(m.cover);
          if (path) { coverPaths.set(m.cover, path); body.cover = { path }; } else {
            if (cur === c) { c.quiet++; try { c.ed.setMeta({ cover: c.coverUrl || '' }); } finally { c.quiet--; } c.meta.cover = c.coverUrl || ''; }
            say('This link can’t be a cover: upload the picture instead.', true);
          }
        }
      }
      return body;
    }

    // Send what waits. One request at a time; what comes meanwhile goes in the next one.
    function flush(c) {
      c = c || cur;
      if (!c) return Promise.resolve();
      clearTimeout(c.timer);
      c.timer = null;
      if (c.inflight) { c.again = true; return c.inflight; }
      if (!c.dirty && !c.metaDirty && !c.retry) return Promise.resolve();
      // The run starts after this tick: a run with nothing to send must not end before it is c.inflight (it would stay
      // there, a done promise, and every next flush would wait on it).
      const run = (async () => {
        await null;
        try {
          for (;;) {
            c.again = false;
            if (c.retry) {
              await sendWithRetry(c, c.retry);
              continue;
            }
            const wantMeta = c.metaDirty;
            c.dirty = false;
            c.metaDirty = false;
            const d = diff(c);
            const sent = [];
            if (d.blocks.length || d.deleted.length) {
              const body = { op: 'save', command: uuid(), client: CLIENT, page_id: c.id, blocks: d.blocks.map((x) => wire(x.row)), deleted: d.deleted };
              sent.push({ body, apply: (j) => {
                for (const x of d.blocks) { c.base.set(x.row.id, x.sig); c.held.add(x.row.id); }
                for (const id of d.deleted) { c.base.delete(id); c.held.delete(id); }
                if (j && j.rev) c.rev = j.rev;
              } });
            }
            if (wantMeta) {
              const body = Object.assign({ command: uuid(), client: CLIENT }, await metaBody(c));
              const cover = body.cover;
              sent.push({ body, apply: (j) => {
                if (cover !== undefined) { c.coverPath = cover && cover.path; c.coverUrl = cover ? c.meta.cover : ''; }
                if (j && j.page) { c.rev = j.page.rev || c.rev; const p = pages.get(c.id); if (p) p.rev = c.rev; }
              } });
            }
            for (const s of sent) await sendWithRetry(c, s);
            // What came meanwhile waits for its own pause (the timer of schedule); a flush asked meanwhile goes now.
            if (!c.again) break;
          }
          if (cur === c && !c.dirty && !c.metaDirty) writeStore(keyOf(PENDING_KEY), null);
        } finally {
          if (c.inflight === run) c.inflight = null;
          if (cur === c) paintSaving();
          if (cur === c && c.remoteWanted) armIdle(c);
        }
      })();
      c.inflight = run;
      return run;
    }

    // A request that got no answer goes again, with the same command; a refusal of the base is said and dropped.
    async function sendWithRetry(c, s) {
      for (let i = 0; ; i++) {
        try {
          const j = await deps.call('', null, s.body);
          c.retry = null;
          s.apply(j);
          return;
        } catch (e) {
          const status = e && e.status;
          if (status && status >= 400 && status < 500) {
            c.retry = null;
            if (cur === c) say(`Not saved: ${(e && e.message) || status}`, true);
            console.warn('[docs] refused:', status, e && e.message);
            return;
          }
          c.retry = s;
          if (cur === c) paintSaving();
          await new Promise((r) => setTimeout(r, AGAIN_MS[Math.min(i, AGAIN_MS.length - 1)]));
          if (cur !== c && i > 2) return;
        }
      }
    }

    // ── never lose an edit ──────────────────────────────────────────────────────────────────────────────────────────
    function keepLocal(c) {
      if (!c || !c.ed) return;
      c.keptAt = Date.now();
      writeStore(keyOf(PENDING_KEY), { page_id: c.id, at: new Date().toISOString(), blocks: c.ed.getBlocks(), meta: c.meta });
    }
    // The page was left dirty in a tab that closed: what it held goes, unless the server has something newer.
    function replayKept(c) {
      const k = readStore(keyOf(PENDING_KEY));
      if (!k || k.page_id !== c.id || !Array.isArray(k.blocks)) return;
      writeStore(keyOf(PENDING_KEY), null);
      if (c.updatedAt && Date.parse(k.at) <= Date.parse(c.updatedAt)) return;
      const now = canon(normal(c, c.ed.getBlocks()));
      if (canon(normal(c, k.blocks)) !== now) quietSet(c, k.blocks);
      c.lastLocalAt = Date.now();
      schedule(c);
      if (k.meta && (k.meta.title !== c.meta.title || k.meta.icon !== c.meta.icon)) {
        c.quiet++;
        try { c.ed.setMeta({ title: k.meta.title, icon: k.meta.icon }); } finally { c.quiet--; }
        c.meta = Object.assign({}, c.meta, { title: k.meta.title, icon: k.meta.icon });
        c.metaDirty = true;
      }
    }
    // A tab that hides or closes: what waits goes at once; a closing one sends it with keepalive.
    function sendNow(closing) {
      const c = cur;
      if (!c || (!c.dirty && !c.metaDirty && !c.retry)) return;
      keepLocal(c);
      if (!closing) { flush(c).catch(() => {}); return; }
      clearTimeout(c.timer);
      const d = diff(c);
      if (d.blocks.length || d.deleted.length) {
        deps.beacon({ op: 'save', command: uuid(), client: CLIENT, page_id: c.id, blocks: d.blocks.map((x) => wire(x.row)), deleted: d.deleted });
      }
      if (c.metaDirty) {
        const m = c.meta;
        const body = { op: 'page_update', command: uuid(), client: CLIENT, page_id: c.id, title: m.title || '', icon: m.icon || null };
        if (!m.cover) { if (c.coverUrl) body.cover = null; } else if (coverPaths.has(m.cover) && m.cover !== c.coverUrl) body.cover = { path: coverPaths.get(m.cover) };
        deps.beacon(body);
      }
    }
    global.addEventListener('pagehide', () => sendNow(true));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sendNow(false); });

    // ── another device ──────────────────────────────────────────────────────────────────────────────────────────────
    // The blocks as the editor would hold them (its defaults filled in): two copies of a page compare by these.
    function normal(c, blocks) {
      try {
        const ed = c.ed.editor;
        return E().toBlocks(ed.schema.nodeFromJSON(E().fromBlocks(blocks)).toJSON());
      } catch (_) { return blocks; }
    }
    // The blocks into the editor with no step of the undo and no save back; the cursor stays in its block.
    function quietSet(c, blocks) {
      const ed = c.ed.editor;
      const T = global.LexTiptap;
      const view = ed.view;
      const st = view.state;
      let keep = null;
      const sel = st.selection;
      if (sel && sel.$from && view.hasFocus()) {
        for (let d = sel.$from.depth; d > 0; d--) {
          const n = sel.$from.node(d);
          if (n.type.name === 'block' && n.attrs.id) {
            const text = sel.$from.node(d + 1);
            keep = { id: n.attrs.id, offset: text && text.isTextblock ? sel.$from.pos - sel.$from.start(d + 1) : 0 };
            break;
          }
        }
      }
      const doc = ed.schema.nodeFromJSON(E().fromBlocks(blocks));
      const tr = st.tr.replaceWith(0, st.doc.content.size, doc.content).setMeta('addToHistory', false);
      if (keep) {
        let at = null;
        tr.doc.descendants((n, pos) => {
          if (at !== null) return false;
          if (n.type.name === 'block' && n.attrs.id === keep.id) {
            const text = n.child(0);
            at = text.isTextblock ? pos + 2 + Math.min(keep.offset, text.content.size) : null;
            return false;
          }
          return true;
        });
        if (at !== null) { try { tr.setSelection(T.state.TextSelection.create(tr.doc, at)); } catch (_) { /* stays */ } }
      }
      c.quiet++;
      try { view.dispatch(tr); } finally { c.quiet--; }
    }

    const typing = (c) => c.dirty || c.metaDirty || !!c.inflight || Date.now() - c.lastLocalAt < IDLE_MS;
    function armIdle(c) {
      clearTimeout(c.idleTimer);
      c.idleTimer = setTimeout(() => { if (cur === c && c.remoteWanted) readAgain(c); }, IDLE_MS);
    }
    // Read the open page again and put it in quietly. force — after the server's undo: the content is the server's.
    async function readAgain(c, force) {
      if (cur !== c) return;
      if (!force && typing(c)) { c.remoteWanted = true; armIdle(c); return; }
      c.remoteWanted = false;
      await flush(c);
      const started = Date.now();
      let j;
      try { j = await deps.call('/page', { id: c.id }, null); } catch (e) {
        if (e && e.status === 404) { readTree().catch(() => {}); return; }
        c.remoteWanted = true; armIdle(c); return;
      }
      if (cur !== c) return;
      if (!force && (c.dirty || c.lastLocalAt > started)) { c.remoteWanted = true; armIdle(c); return; }
      const page = j.page || {};
      if (!!page.deleted_at !== c.trashed) { openPage(c.id, { again: true, quiet: true }); return; }
      c.rev = page.rev || c.rev;
      c.updatedAt = page.updated_at;
      const blocks = blocksOf(j);
      if (canon(normal(c, blocks)) !== canon(normal(c, c.ed.getBlocks()))) quietSet(c, blocks);
      takeBase(c);
      const m = { title: page.title || '', icon: page.icon || '' };
      if (m.title !== c.meta.title || m.icon !== c.meta.icon) {
        c.quiet++;
        try { c.ed.setMeta(m); } finally { c.quiet--; }
        Object.assign(c.meta, m);
      }
      const path = page.cover && page.cover.path;
      if ((path || null) !== (c.coverPath || null)) {
        const url = path ? await deps.picture(path) : '';
        if (cur !== c) return;
        if (url) coverPaths.set(url, path);
        c.coverPath = path || null;
        c.coverUrl = url || '';
        c.meta.cover = c.coverUrl;
        c.quiet++;
        try { c.ed.setMeta({ cover: c.coverUrl }); } finally { c.quiet--; }
      }
      const p = pages.get(c.id);
      if (p) Object.assign(p, { title: page.title, icon: page.icon, rev: page.rev });
      paintTree();
    }

    // A signal «docs»: { page_id, rev, op, client }; null — the channel is back, read what is open.
    let treeTimer = null;
    async function onSignal(signal) {
      const p = signal && signal.payload;
      if (p && p.client === CLIENT) return;
      clearTimeout(treeTimer);
      treeTimer = setTimeout(() => { readTree().catch((e) => console.warn('[docs] tree:', e && e.message)); }, 150);
      if (cur && (!p || !p.page_id || p.page_id === cur.id)) await readAgain(cur);
    }

    // ── undo after a reload ─────────────────────────────────────────────────────────────────────────────────────────
    document.addEventListener('keydown', (e) => {
      const c = cur;
      if (!c || !c.ed || c.trashed || !frame.isShown() || !(e.metaKey || e.ctrlKey) || e.altKey || (e.key || '').toLowerCase() !== 'z') return;
      const dom = c.ed.editor.view.dom;
      const t = e.target;
      // In the editor, or nowhere (the page just opened): the title and other fields keep their own undo.
      const inEditor = t && dom.contains(t);
      const nowhere = !t || t === document.body || (t.closest && t.closest('.lex-docs') && !t.closest('input, textarea, [contenteditable]'));
      if (!inEditor && !nowhere) return;
      const ed = c.ed.editor;
      if (!e.shiftKey && !ed.can().undo()) { e.preventDefault(); e.stopPropagation(); serverUndo(c); }
      else if (e.shiftKey && !ed.can().redo() && c.redo.length) { e.preventDefault(); e.stopPropagation(); serverRedo(c); }
    }, true);
    async function serverUndo(c) {
      await flush(c);
      try {
        const j = await post({ op: 'undo', page_id: c.id });
        if (j && j.before != null) c.redo.push(j.before);
        await readAgain(c, true);
        say('');
      } catch (e) {
        say(`Nothing to undo. ${(e && e.message) || ''}`.trim());
      }
    }
    async function serverRedo(c) {
      const v = c.redo.pop();
      if (v == null) return;
      await flush(c);
      try {
        await post({ op: 'version_restore', page_id: c.id, version_id: v });
        await readAgain(c, true);
      } catch (e) {
        say(`Not redone. ${(e && e.message) || ''}`.trim(), true);
      }
    }

    // ── pages: new, subpage, delete, restore ─────────────────────────────────────────────────────────────────────────
    async function createPage(parent) {
      const id = uuid();
      try {
        await flush();
        const j = await post({ op: 'page_create', id, parent_id: parent || null, title: '' });
        const page = (j && j.page) || { id, parent_id: parent || null, title: '' };
        pages.set(id, Object.assign({ position: Number.MAX_SAFE_INTEGER, has_children: false }, page));
        if (parent) opened.add(parent);
        await openPage(id);
        if (cur && cur.ed && cur.ed._head) cur.ed._head.focusTitle(true);
        readTree().catch(() => {});
      } catch (e) {
        say(`The page was not made. ${(e && e.message) || ''}`.trim(), true);
      }
    }

    // The editor made a page block (/page, «Turn into» Page): its page, under the open one, linked to that block.
    async function makeSubpage(c, blockId, p) {
      await flush(c);
      const id = uuid();
      const where = locate(c.ed.getBlocks(), blockId, c);
      const title = (p && p.title) || '';
      const body = { op: 'page_create', id, parent_id: c.id, title, icon: (p && p.icon) || null,
        link: { block_id: blockId, parent_id: where.parent, after: where.after } };
      const j = await post(body);
      const kids = freshIds(p && p.blocks);
      if (kids.length) {
        await post({ op: 'save', page_id: id, blocks: flatten(kids).map(wire), deleted: [] });
      }
      const page = (j && j.page) || { id, parent_id: c.id, title };
      pages.set(id, Object.assign({ position: Number.MAX_SAFE_INTEGER }, page));
      opened.add(c.id);
      paintTree();
      readTree().catch(() => {});
      return { pageId: id, title, icon: (p && p.icon) || '' };
    }
    // The parent block and the brother before a block, among the blocks the server holds.
    function locate(blocks, id, c) {
      let out = { parent: null, after: null };
      const walk = (list, parent) => {
        let prev = null;
        for (const b of list || []) {
          if (b.id === id) { out = { parent, after: prev }; return true; }
          if (c.held.has(b.id)) prev = b.id;
          if (walk(b.children, b.id)) return true;
        }
        return false;
      };
      walk(blocks, null);
      return out;
    }

    async function deletePage(id) {
      const p = pages.get(id);
      if (!p) return;
      const openGone = cur && inside(cur.id, id);
      const next = openGone ? fallbackPage(id) : null;
      try {
        if (cur && openGone) await flush();
        await post({ op: 'page_delete', page_id: id });
      } catch (e) {
        say(`Not moved to Trash. ${(e && e.message) || ''}`.trim(), true);
        return;
      }
      for (const q of [...pages.values()]) if (inside(q.id, id)) pages.delete(q.id);
      if (openGone) await openPage(next && pages.has(next) ? next : (kidsOf(null)[0] || {}).id || null, { quiet: true });
      else paintTree();
      readTree().catch(() => {});
      // The open page held a block of that page: it reads again.
      if (cur && !openGone) readAgain(cur);
    }

    async function restorePage(id) {
      try {
        await post({ op: 'page_restore', page_id: id });
      } catch (e) {
        say(`Not restored. ${(e && e.message) || ''}`.trim(), true);
        return false;
      }
      await readTree().catch(() => {});
      await openPage(id, { again: true });
      return true;
    }

    // ── the menu of a page (the row's ⋯, a right click) and of the screen (⋯ of the bar) ──────────────────────────
    function pageItems(id) {
      return [
        { label: 'Add a page inside', icon: 'plus', onSelect: () => createPage(id) },
        { label: 'Version history', icon: 'refresh', onSelect: () => showVersions(id) },
        { label: 'Copy as Markdown', icon: 'copy', onSelect: () => copyMarkdown(id) },
        { separator: true },
        { label: 'Move to Trash', icon: 'trash', danger: true, onSelect: () => deletePage(id) },
      ];
    }
    function pageMenu(anchor, id) { UI().menu(anchor, pageItems(id)); }
    // ⋯ of the thin bar (wc-app.js, screenMenu) and of the section's own bar: the open page's items, a new page, Trash.
    function menuItems() {
      if (noRight || frame.screen !== 'home') return [];
      const items = [{ label: 'New page', icon: 'pencil', onSelect: () => createPage(null) }];
      if (cur && !cur.trashed) items.push(...pageItems(cur.id).filter((x) => x.label !== 'Add a page inside'));
      items.push({ label: 'Trash', icon: 'archive', onSelect: () => showTrash() });
      return items;
    }
    function openMenu(anchor) { UI().menu(anchor, menuItems()); }

    async function copyMarkdown(id) {
      try {
        if (cur && cur.id === id) await flush();
        const j = await deps.call('/markdown', { id }, null);
        await navigator.clipboard.writeText((j && j.markdown) || '');
      } catch (e) {
        say(`Not copied. ${(e && e.message) || ''}`.trim(), true);
      }
    }

    // ── screens inside the section: Version history, a version, Trash ───────────────────────────────────────────────
    let preview = null;
    function closePreview() { if (preview) { try { preview.destroy(); } catch (_) { /* gone */ } preview = null; } }
    function closeInner() { closePreview(); }

    async function showVersions(id) {
      if (cur && cur.id === id) await flush();
      const body = frame.push({ id: 'versions', title: 'Version history' });
      body.classList.add('lex-docs-inner');
      const box = make('div', 'lex-section-list');
      body.appendChild(box);
      let j;
      try { j = await deps.call('/versions', { page_id: id }, null); } catch (e) {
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
      try { j = await deps.call('/version', { id: v.id }, null); } catch (e) { failed = (e && e.message) || ''; }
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
      preview = E().create(host, { blocks: blocksOf({ blocks: j.blocks, child_pages: {} }), meta });
      preview.setEditable(false);
    }
    async function restoreVersion(pageId, v) {
      try {
        if (cur && cur.id === pageId) await flush();
        await post({ op: 'version_restore', page_id: pageId, version_id: v.id });
      } catch (e) {
        frame.say(`Not restored. ${(e && e.message) || ''}`.trim(), true);
        return;
      }
      closePreview();
      frame.reset();
      if (cur && cur.id === pageId) await readAgain(cur, true); else await openPage(pageId);
      readTree().catch(() => {});
    }

    async function showTrash() {
      await flush();
      const body = frame.push({ id: 'trash', title: 'Trash' });
      body.classList.add('lex-docs-inner');
      await paintTrash(body);
    }
    async function paintTrash(body) {
      let j;
      try { j = await deps.call('/trash', null, null); } catch (e) {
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
            if (await restorePage(p.id)) frame.reset();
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
            if (cur && cur.id === b.page_id) await readAgain(cur, true);
            await paintTrash(body);
          } }]),
        });
        return row;
      }));
    }

    // ── the cover ───────────────────────────────────────────────────────────────────────────────────────────────────
    async function uploadCover(file) {
      const path = await deps.upload(file);
      if (!path) throw new Error('The picture did not go up.');
      const url = URL.createObjectURL(file);
      coverPaths.set(url, path);
      return url;
    }
    async function coverFromLink(url) {
      try {
        const r = await fetch(url, { mode: 'cors' });
        if (!r.ok) return null;
        const blob = await r.blob();
        if (!/^image\//.test(blob.type)) return null;
        return await deps.upload(new File([blob], 'cover', { type: blob.type }));
      } catch (_) { return null; }
    }

    // ── a narrow window: the tree or the page ───────────────────────────────────────────────────────────────────────
    const narrow = () => split.getBoundingClientRect().width > 0 && split.getBoundingClientRect().width < 720;
    let arrow = false;   // the arrow «Pages» of a narrow window stands (ours to take off)
    function narrowPage(on) {
      split.classList.toggle('is-page', !!on);
      if (!frame.isShown() || frame.screen !== 'home') return;
      if (on && narrow()) { deps.back.cameFrom({ title: 'Pages', go: () => narrowPage(false) }); arrow = true; }
      else if (arrow) { deps.back.clear(); arrow = false; }
    }
    // The window grows or shrinks past 720: the arrow comes or goes with it.
    if (typeof global.ResizeObserver === 'function') {
      let was = null;
      new global.ResizeObserver(() => {
        const n = narrow();
        if (n === was) return;
        was = n;
        if (frame.isShown()) narrowPage(split.classList.contains('is-page'));
      }).observe(split);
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
        if (!cur && !noRight) {
          const last = readStore(keyOf(LAST_KEY));
          const id = last && pages.has(last) ? last : (kidsOf(null)[0] || {}).id;
          if (id) await openPage(id, { quiet: true }); else paintBlank();
        } else if (cur) {
          const p = pages.get(cur.id);
          if (p && p.rev && p.rev !== cur.rev) readAgain(cur);
          narrowPage(split.classList.contains('is-page'));
        } else paintBlank();
      },
      hide() {
        if (cur) flush().catch(() => {});
        frame.unwatch();
      },
      stopOpening() { frame.stopOpening(); },
      // The thin bar of the window: «Docs / a page / its page».
      barName() {
        if (!cur || frame.screen !== 'home') return 'Docs';
        return ['Docs', ...pathOf(cur.id).map(titleOf)].join(' / ');
      },
      menu: menuItems,
      // For the live checks: the open page and what waits.
      _state: () => ({ page: cur && cur.id, dirty: !!(cur && (cur.dirty || cur.metaDirty || cur.inflight)), rev: cur && cur.rev, client: CLIENT, pages: pages.size }),
      _editor: () => cur && cur.ed,
      _open: (id) => openPage(id),
      _flush: () => flush(),
      _cur: () => cur,
    };
    // The live checks reach the section through here (dev-tools: the stand drives the page by CDP).
    global.WcDocs._live = live;
    return live;
  }

  global.WcDocs = { createSection, _flatten: flatten, _canon: canon };
})(typeof self !== 'undefined' ? self : globalThis);
