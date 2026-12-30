/* lex-doc-session.js — one open page of «Docs» against the server: the editor, saving, another device, undo after a
 * reload. One module for the page and the Mac app (webchat/wc-docs.js) and the iPhone (its editor screen hosts this
 * file with the editor in a web view: ios/Lex/DocsEditor). docs/spec/22-documents.md, «Сохранение», «Другое
 * устройство», «Отмена после перезагрузки».
 *
 * Needs lex-doc-editor.js (window.LexDocEditor). Plain script, no build step:
 *
 *   const s = LexDocSession.create({
 *     sheet,                    the element the page goes into (the editor, the line «This page is in Trash.»)
 *     call(sub, query, body)    the edge function docs: GET `/docs<sub>?<query>`, or POST `/docs` with the body
 *     beacon(body)              the same POST that outlives the tab; false — not sent
 *     upload(file, opts) → path a picture to the account's files; with opts { kind, onProgress(0…1) } (a file of a
 *                               media block, LexDocEditor.uploadKind) → { path, mime, name } — its progress told
 *     picture(path) → url       a file of the account → a URL to show, or null
 *     viewer(items, start, o)   full screen of a picture (LexMessage.viewer), optional
 *     toast(text)               a short note (a file too big, of a kind not taken), optional
 *     account() → id            the keys of this device's copies
 *     client                    the id of this client: the signal of its own change is known by it
 *     say(text, isError)        the word in the corner: Saving…, Saved, Offline · will save, a refusal
 *     page(p)                   the page's head changed or was read: { id, title, icon, rev } (the tree follows)
 *     subpage(page, parentId)   a page block made its page: the page as the server answered it
 *     openPage(id)              a press on a page block
 *     restore(id)               «Restore» of a page in the trash
 *     treeStale()               the tree is to be read again (a page went, a subpage came)
 *     gone(id)                  the open page is gone from the server (read again: 404)
 *     isShown()                 the page is on the screen (⌘Z goes to the server only then)
 *     editor                    more options of the editor (touch: true on a phone)
 *   });
 *   await s.open(id)            read the page and put it in: { ok: true, page } | { gone: true }; throws on a failure
 *   s.mount(j)                  put a read page in (the answer of `/page`)
 *   await s.leave()             send what waits, take the editor away
 *   await s.destroy()           the same, and the session's listeners go from the window
 *   s.flush(), s.sendNow(closing), s.onSignal(payload), s.readAgain(force), s.current(), s.focusTitle(), s.state()
 *   s.undo(), s.redo()          one step back or forward: the editor's history, then the server's (see below)
 *   s.wide(), s.setWide(on)     the width of the text (Gennady 04.12.2026): the whole width (default) or a column of 820,
 *                               «Full width» of ⋯ of the page; the page's own field `wide` on the server, one for every
 *                               device (a page without it — the whole width)
 *
 * SAVING. Every change of the editor marks the page dirty; ~1 s after the last one (5 s at most while the typing goes
 * on) the blocks that differ from what the server confirmed go as one `save` — in the order of a walk of the tree,
 * a parent before its children, each with its parent and the brother before it — with the ids that are gone in
 * `deleted`. Every request has its own `command` (the base answers a repeat with the same answer) and `client`. A
 * request that got no answer goes again with the same command. A page that is hidden or closed sends what waits at
 * once (keepalive), and the page as it is stays in localStorage until the server took it: the next opening sends it
 * if the server has nothing newer.
 *
 * ANOTHER DEVICE. The signal «docs» of another client for the open page reads it again and puts it into the editor
 * quietly — no step of the undo, no save back, the cursor where it was. While the person types, the read waits for a
 * pause and goes after this page's own edits went: the base merges by block.
 *
 * UNDO AFTER A RELOAD. ⌘Z with nothing left in the editor's own history asks the server (`undo`): the page as in its
 * previous version, every next ⌘Z one older. ⌘⇧Z with nothing to redo in the editor brings back the version the server
 * took before that undo (`version_restore` of `before`).
 */
(function (global) {
  'use strict';

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('docs: ' + place, err, code); };

  const SAVE_MS = 1000;        // the pause after the last edit
  const SAVE_MAX_MS = 5000;    // the longest a dirty page waits while the typing goes on
  const IDLE_MS = 1500;        // no key this long — the person is not typing: a change of another device may come in
  const AGAIN_MS = [1000, 3000, 10000];
  const SAVED_MS = 2000;       // «Saved» stays this long
  const KEEP_MS = 2000;        // the copy of a dirty page in localStorage at most this often
  const PENDING_KEY = 'lexDocsPending';

  const uuid = () => (global.crypto && global.crypto.randomUUID ? global.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));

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
  // A kind this editor does not know (a newer Lex, an agent): its props go back exactly as they came.
  const known = (t) => {
    const E = global.LexDocEditor;
    return !E || !Array.isArray(E.TYPES) || t === 'column_list' || t === 'column' || E.TYPES.includes(t);
  };
  function propsOut(b) {
    if (!known(b.type)) return b.props === undefined ? {} : b.props;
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
        out.push({ id: b.id, parent_id: parent, after: prev, type: b.type, props: propsOut(b), content: b.content === undefined ? [] : b.content, frozen: unborn(b) });
        prev = b.id;
        walk(b.children, b.id);
      }
    };
    walk(blocks, null);
    return out;
  }
  const sigOf = (r) => canon([r.parent_id, r.after, r.type, r.props, r.content]);
  const wire = (r) => ({ id: r.id, parent_id: r.parent_id, after: r.after, type: r.type, props: r.props, content: r.content });
  // Fresh ids for blocks that go to another page (a block turned into a page takes its children there). moved — a Map
  // that takes old id → new id of the blocks that say where they came from (`from`, lex-doc-editor.js stripIds).
  function freshIds(blocks, moved) {
    return (blocks || []).map((b) => {
      const id = uuid();
      if (moved && b.from) moved.set(b.from, id);
      const out = Object.assign({}, b, { id, children: freshIds(b.children, moved) });
      delete out.from;
      return out;
    });
  }

  const readStore = (k) => { try { return JSON.parse(global.localStorage.getItem(k) || 'null'); } catch (_) { return null; } };
  const writeStore = (k, v) => { try { if (v == null) global.localStorage.removeItem(k); else global.localStorage.setItem(k, JSON.stringify(v)); } catch (_) { /* no storage */ } };

  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  function create(deps) {
    const E = () => global.LexDocEditor;
    const sheet = deps.sheet;
    const CLIENT = deps.client || `web-${uuid()}`;
    const keyOf = (k) => `${k}:${(deps.account && deps.account()) || ''}`;
    const tell = (name, ...a) => { if (typeof deps[name] === 'function') return deps[name](...a); return undefined; };
    let said = '';
    let savedTimer = null;
    const say = (text, isError) => { clearTimeout(savedTimer); said = text || ''; tell('say', said, !!isError); };

    // cur: the open page — { id, ed, base (id → sig of the confirmed row), held (ids of the confirmed rows),
    // rev, meta, coverUrl, coverPath, dirty, metaDirty, timer, firstAt, inflight, retry, lastLocalAt, remoteWanted,
    // redo: [version ids], updatedAt }.
    let cur = null;
    const coverPaths = new Map();   // URL shown → path of the file
    // Uploads of media blocks on their way, by `page:block` — they outlive the editor that started them (another page
    // opened, the tile closed): { page, block, progress, keys }. And blocks that went to a subpage while their file
    // was on its way (Turn into → Page), by `page:block` → { page, id, ready } (ready: the subpage holds them).
    const uploads = new Map();
    const moves = new Map();
    const keyOfBlock = (page, block) => `${page}:${block}`;

    function post(body) {
      return deps.call('', null, Object.assign({ command: uuid(), client: CLIENT }, body));
    }

    async function open(id) {
      let j;
      try {
        j = await deps.call('/page', { id }, null);
      } catch (e) {
        if (e && e.status === 404) return { gone: true };
        throw e;
      }
      mount(j);
      return { ok: true, page: j.page || {}, path: j.path || [] };
    }

    function mount(j) {
      const page = j.page || {};
      if (cur) { cur.gone = true; try { cur.ed.destroy(); } catch (_) { /* gone */ } cur = null; }
      sheet.replaceChildren();
      const c = {
        id: page.id, rev: page.rev || 0, updatedAt: page.updated_at, base: new Map(), held: new Set(),
        meta: { title: page.title || '', icon: page.icon || '', cover: '' }, coverUrl: '', coverPath: null,
        dirty: false, metaDirty: false, timer: null, firstAt: 0, inflight: null, retry: null, lastLocalAt: 0,
        remoteWanted: false, redo: [], quiet: 0, trashed: !!page.deleted_at, keptAt: 0, ed: null, host: null,
        wide: page.wide !== false,
      };
      cur = c;
      tell('page', { id: c.id, title: page.title, icon: page.icon, rev: page.rev });
      const host = make('div', 'lex-docs-editor');
      c.host = host;
      paintWide(c);
      sheet.appendChild(host);
      c.ed = E().create(host, Object.assign({}, deps.editor || {}, {
        blocks: blocksOf(j),
        meta: c.meta,
        onChange: () => onLocal(c),
        onMetaChange: (m) => onMeta(c, m),
        onCreatePage: (blockId, p) => makeSubpage(c, blockId, p),
        onOpenPage: (pageId) => { if (pageId) tell('openPage', pageId); },
        onUploadCover: (file) => uploadCover(file),
        // The files of pictures, videos, sounds and files of the page: the same door as the cover's, with the kind and
        // the share; what the block shows is read as the cover's picture is (an object URL of the account's file).
        // The session keeps each upload: its end lands in the page even when this editor is gone by then.
        upload: deps.upload ? (file, o) => track(c, file, o || {}) : undefined,
        uploaded: (id, patch, was, applied) => landUpload(c, id, patch, was, applied),
        uploading: (id) => { const e = uploads.get(keyOfBlock(c.id, id)); return e ? e.progress : null; },
        resolve: deps.picture ? (path) => deps.picture(path) : undefined,
        viewer: deps.viewer || undefined,
        toast: deps.toast || undefined,
      }));
      if (c.trashed) {
        c.ed.setEditable(false);
        const note = make('div', 'lex-docs-note');
        note.append(make('span', null, 'This page is in Trash.'));
        const back = global.LexMessage && global.LexMessage.button ? global.LexMessage.button({ label: 'Restore' }) : make('button', 'lex-docs-restore', 'Restore');
        back.addEventListener('click', () => tell('restore', c.id));
        note.appendChild(back);
        sheet.prepend(note);
      }
      takeBase(c);
      // The cover is a file of the account: shown through a URL, saved as its path.
      const cover = page.cover;
      if (cover && cover.path) {
        Promise.resolve(deps.picture(cover.path)).then((url) => {
          if (!url || cur !== c) return;
          coverPaths.set(url, cover.path);
          c.coverUrl = url;
          c.coverPath = cover.path;
          c.meta.cover = url;
          c.ed.setMeta({ cover: url });
        }).catch((err) => { fault('the cover was not shown', err); });
      }
      replayKept(c);
      say('');
      // A new page, as in Notion: the caret stands in its title.
      if (!c.trashed && !c.meta.title && !(j.blocks || []).length && c.ed._head) c.ed._head.focusTitle(true);
      return c;
    }

    // What the server confirmed: the rows the editor holds now (they came from the server, or the server took them).
    function takeBase(c) {
      c.base.clear();
      c.held.clear();
      for (const r of flatten(c.ed.getBlocks())) { c.base.set(r.id, sigOf(r)); c.held.add(r.id); }
    }

    async function leave() {
      const c = cur;
      if (!c) return;
      await flush(c);
      if (cur !== c) return;
      c.gone = true;
      try { c.ed.destroy(); } catch (_) { /* gone */ }
      cur = null;
      sheet.replaceChildren();
    }

    // ── saving ──────────────────────────────────────────────────────────────────────────────────────────────────────
    function paintSaving() {
      if (!cur) return;
      if (cur.dirty || cur.metaDirty || cur.inflight) { say(cur.retry ? 'Offline · will save' : 'Saving…'); return; }
      say('Saved');
      savedTimer = setTimeout(() => { if (said === 'Saved') say(''); }, SAVED_MS);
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
      if (was.title !== m.title || was.icon !== m.icon) tell('page', { id: c.id, title: m.title, icon: m.icon });
      schedule(c);
    }
    function schedule(c) {
      if (!c.dirty && !c.metaDirty) c.firstAt = Date.now();
      c.dirty = true;
      clearTimeout(c.timer);
      const wait = Date.now() - c.firstAt >= SAVE_MAX_MS ? 0 : SAVE_MS;
      c.timer = setTimeout(() => { flush(c).catch((err) => { fault('the page was not saved', err); }); }, wait);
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
                if (j && j.page) { c.rev = j.page.rev || c.rev; tell('page', { id: c.id, rev: c.rev }); }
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
            fault('the words were refused', e);
            return;
          }
          c.retry = s;
          if (i === 0) fault('the words did not go: again in a moment', e);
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
    // A page that hides or closes: what waits goes at once; a closing one sends it with keepalive.
    function sendNow(closing) {
      const c = cur;
      if (!c || (!c.dirty && !c.metaDirty && !c.retry)) return Promise.resolve();
      keepLocal(c);
      if (!closing) return flush(c).catch((err) => { fault('the page was not saved', err); });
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
      return Promise.resolve();
    }
    const onHide = () => sendNow(true);
    const onHidden = () => { if (document.visibilityState === 'hidden') sendNow(false); };
    global.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onHidden);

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
      c = c || cur;
      if (!c || cur !== c) return;
      if (!force && typing(c)) { c.remoteWanted = true; armIdle(c); return; }
      c.remoteWanted = false;
      await flush(c);
      const started = Date.now();
      let j;
      try { j = await deps.call('/page', { id: c.id }, null); } catch (e) {
        if (e && e.status === 404) { tell('gone', c.id); return; }
        c.remoteWanted = true; armIdle(c); return;
      }
      if (cur !== c) return;
      if (!force && (c.dirty || c.lastLocalAt > started)) { c.remoteWanted = true; armIdle(c); return; }
      const page = j.page || {};
      // Put into the trash or taken out of it elsewhere: the page is put in again, with its line or without it.
      if (!!page.deleted_at !== c.trashed) { mount(j); return; }
      c.rev = page.rev || c.rev;
      c.updatedAt = page.updated_at;
      const blocks = blocksOf(j);
      if (canon(normal(c, blocks)) !== canon(normal(c, c.ed.getBlocks()))) quietSet(c, blocks);
      takeBase(c);
      if (!c.wideAsked && (page.wide !== false) !== c.wide) { c.wide = page.wide !== false; paintWide(c); }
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
      tell('page', { id: c.id, title: page.title, icon: page.icon, rev: page.rev });
    }

    // A signal «docs»: { page_id, rev, op, client }; null — the channel is back, read what is open. Our own: nothing.
    // true — the signal is someone else's (the tree may read again).
    function onSignal(p) {
      if (p && p.client === CLIENT) return false;
      if (cur && (!p || !p.page_id || p.page_id === cur.id)) readAgain(cur);
      return true;
    }

    // ── undo after a reload ─────────────────────────────────────────────────────────────────────────────────────────
    const onKey = (e) => {
      const c = cur;
      if (!c || !c.ed || c.trashed || (deps.isShown && !deps.isShown()) || !(e.metaKey || e.ctrlKey) || e.altKey || (e.key || '').toLowerCase() !== 'z') return;
      const dom = c.ed.editor.view.dom;
      const t = e.target;
      // In the editor, or nowhere (the page just opened): the title and other fields keep their own undo.
      const inEditor = t && dom.contains(t);
      const nowhere = !t || t === document.body || (t.closest && sheet.contains(t) && !t.closest('input, textarea, [contenteditable]'));
      if (!inEditor && !nowhere) return;
      const ed = c.ed.editor;
      if (!e.shiftKey && !ed.can().undo()) { e.preventDefault(); e.stopPropagation(); undo(c); }
      else if (e.shiftKey && !ed.can().redo() && c.redo.length) { e.preventDefault(); e.stopPropagation(); redo(c); }
    };
    document.addEventListener('keydown', onKey, true);
    // One step back: the editor's own history first, then the server (the phone's bar over the keyboard calls these,
    // ⌘Z and ⌘⇧Z reach them when the editor has nothing left). 'editor' | 'server' | false — nothing to do.
    function undo(c) {
      c = c || cur;
      if (!c || !c.ed || c.trashed) return false;
      const ed = c.ed.editor;
      if (ed.can().undo()) { ed.commands.undo(); return 'editor'; }
      serverUndo(c);
      return 'server';
    }
    function redo(c) {
      c = c || cur;
      if (!c || !c.ed || c.trashed) return false;
      const ed = c.ed.editor;
      if (ed.can().redo()) { ed.commands.redo(); return 'editor'; }
      if (!c.redo.length) return false;
      serverRedo(c);
      return 'server';
    }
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

    // The editor made a page block (/page, «Turn into» Page): its page, under the open one, linked to that block.
    async function makeSubpage(c, blockId, p) {
      const id = uuid();
      // The blocks go with new ids; one whose file is still on its way is followed there (landUpload), once the
      // subpage holds it.
      const moved = new Map();
      const kids = freshIds(p && p.blocks, moved);
      let ready = null;
      const there = new Promise((r) => { ready = r; });
      for (const [from, to] of moved) {
        const key = keyOfBlock(c.id, from);
        const e = uploads.get(key);
        if (!e) continue;
        moves.set(key, { page: id, id: to, ready: there });
        e.at.push({ page: id, block: to });
        uploads.set(keyOfBlock(id, to), e);
      }
      try {
        await flush(c);
        const where = locate(c.ed.getBlocks(), blockId, c);
        const title = (p && p.title) || '';
        const body = { op: 'page_create', id, parent_id: c.id, title, icon: (p && p.icon) || null,
          link: { block_id: blockId, parent_id: where.parent, after: where.after } };
        const j = await post(body);
        if (kids.length) {
          await post({ op: 'save', page_id: id, blocks: flatten(kids).map(wire), deleted: [] });
        }
        tell('subpage', (j && j.page) || { id, parent_id: c.id, title }, c.id);
        tell('treeStale');
        return { pageId: id, title, icon: (p && p.icon) || '' };
      } finally {
        ready();
      }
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

    // ── the width of the text (Gennady 04.12.2026: the whole width by default; «Full width» off — a column of 820) ──────
    function paintWide(c) { if (c.host) c.host.classList.toggle('is-narrow', !c.wide); }
    async function setWide(c, on) {
      if (!c || c.trashed) return;
      on = !!on;
      if (on === c.wide) return;
      const was = c.wide;
      c.wide = on;
      paintWide(c);
      // A read of another device's edit while this goes does not put the width of before back (readAgain).
      c.wideAsked = (c.wideAsked || 0) + 1;
      try {
        const j = await post({ op: 'page_update', page_id: c.id, wide: on });
        if (j && j.page && j.page.rev) c.rev = j.page.rev;
      } catch (e) {
        if (cur === c && c.wide === on) { c.wide = was; paintWide(c); }
        say(`The width was not saved. ${(e && e.message) || ''}`.trim(), true);
      } finally {
        c.wideAsked -= 1;
      }
    }

    // ── uploads that outlive their editor ───────────────────────────────────────────────────────────────────────────
    // An upload of a block of page c: kept by `page:block` until its end lands in the page.
    function track(c, file, o) {
      const fwd = o.onProgress;
      const e = o.block ? { origin: c, at: [{ page: c.id, block: o.block }], progress: 0 } : null;
      if (e) uploads.set(keyOfBlock(c.id, o.block), e);
      const opts = Object.assign({}, o, {
        onProgress: (x) => {
          if (fwd) fwd(x);
          if (!e) return;
          e.progress = x;
          // The page open again in another editor shows the share too.
          const k = cur;
          if (k && k !== e.origin && !k.gone && k.ed && k.ed.uploadState) for (const at of e.at) if (at.page === k.id) k.ed.uploadState(at.block, x);
        },
      });
      delete opts.block;
      return Promise.resolve().then(() => deps.upload(file, opts)).then((r) => {
        if (e && !(r && (typeof r === 'string' || r.path))) endUpload(e);
        // Up: its end lands through the editor (landUpload). One that lands nowhere (the block took another file or a
        // link meanwhile) is let go a little later, so no block shows it going up for ever.
        else if (e) setTimeout(() => endUpload(e), 15000);
        return r;
      }, (err) => { if (e) endUpload(e); throw err; });
    }
    function endUpload(e) {
      for (const at of e.at) {
        const key = keyOfBlock(at.page, at.block);
        if (uploads.get(key) === e) uploads.delete(key);
        const k = cur;
        if (k && !k.gone && k.id === at.page && k.ed && k.ed.uploadState) k.ed.uploadState(at.block, null);
      }
    }
    // The end of an upload of a block of page c (lex-doc-editor.js, opts.uploaded): put in by its editor (applied), or
    // to be saved here — the editor went (another page, the tile closed) or the block went to a subpage. A block that
    // is simply not in a living editor any more was deleted: nothing (an undo there brings it back with its file).
    async function landUpload(c, id, patch, was, applied) {
      const key = keyOfBlock(c.id, id);
      const e = uploads.get(key);
      const mv = moves.get(key);
      try {
        if (applied) return;
        let page = c.id, block = id;
        if (mv) { await mv.ready; page = mv.page; block = mv.id; } else if (!c.gone) return;
        // The page open again in another editor: the block there takes the file, and that editor saves it.
        const k = cur;
        if (k && k.id === page && !k.gone && k.ed && k.ed.finishUpload && k.ed.finishUpload(block, patch)) return;
        await saveUpload(c, page, block, patch, was);
      } catch (err) {
        console.warn('[docs] the file of a block was not saved:', err && err.message);
      } finally {
        if (mv) moves.delete(key);
        if (e) endUpload(e);
      }
    }
    // One row saved: the block as the server holds it now, with its file — only while it still waits for it (or, a
    // replace, still has the file it had).
    async function saveUpload(c, page, block, patch, was) {
      if (c.inflight) await c.inflight.catch(() => { /* told by the save itself */ });
      const j = await deps.call('/page', { id: page }, null);
      const r = flatten(blocksOf(j)).find((x) => x.id === block);
      if (!r) return;
      const p = r.props || {};
      if ((p.path || null) !== (was.path || null) || (p.url || null) !== (was.url || null)) return;
      const props = Object.assign({}, p, patch);
      for (const k of Object.keys(props)) if (props[k] == null) delete props[k];
      await post({ op: 'save', page_id: page, blocks: [wire(Object.assign({}, r, { props }))], deleted: [] });
      const k = cur;
      if (k && k.id === page && !k.gone) readAgain(k);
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

    return {
      client: CLIENT,
      post,
      open,
      mount,
      leave,
      // The session goes for good: what waits is sent, then nothing of it is left on the window.
      async destroy() {
        try { await sendNow(false); await leave(); } finally {
          global.removeEventListener('pagehide', onHide);
          document.removeEventListener('visibilitychange', onHidden);
          document.removeEventListener('keydown', onKey, true);
        }
      },
      flush: (c) => flush(c),
      sendNow,
      onSignal,
      readAgain: (force) => readAgain(cur, force),
      undo: () => undo(cur),
      redo: () => redo(cur),
      current: () => cur,
      wide: () => !cur || cur.wide !== false,
      setWide: (on) => setWide(cur, on),
      focusTitle: () => { if (cur && cur.ed && cur.ed._head) cur.ed._head.focusTitle(true); },
      state: () => ({ page: cur && cur.id, dirty: !!(cur && (cur.dirty || cur.metaDirty || cur.inflight)), rev: cur && cur.rev, client: CLIENT }),
    };
  }

  global.LexDocSession = { create, canon, flatten, blocksOf, freshIds, uuid, readStore, writeStore };
})(typeof self !== 'undefined' ? self : globalThis);
