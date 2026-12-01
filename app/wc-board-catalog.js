// wc-board-catalog.js — «Add block», the catalog of what can stand on a board of the main page (docs/PLAN-HOME-BLOCKS.md,
// «Сетка плиток»; ios/Lex/STANDARD.md В7.109; docs/spec/20-chat.md, «Каталог «Add block»»). The page and the Mac app.
//
// The designer's catalog (plitki-maket, accepted by Gennady 29.11.2026), as it is: a panel on the right of the board —
// «Add block to <space>» and ×, a field «Search chats, pages, lists…», the groups People, Lists, Calendar, Docs, Agents,
// Lex. A press on a line opens its preview under it: the sizes 1×1…8×8, the tile itself as it will stand (drawn small,
// nothing in it pressable) and «Add to <space> · w×h»; the tile goes to the free place nearest to the top left, or where
// it pushes the least below the screen. A line already on this space says «In this space» (a block that stands once per
// space then offers «Show in <space>»). Nothing found — «New page “…”». Escape or × closes it.
//
// create(d) — d:
//   host()            the element the panel stands in (the main place of the window)
//   tiles()           the tiles of the space on the screen: [{ id, chats?, ref? }]
//   add(tile)         put the tile on the space on the screen → true when it stood
//   LB                LexBoard
//   people()          the rows of lex_flow (wc-messenger answer): [{ kind, key, title, line, chat }]
//   chips()           the people's sections with a chip: [{ id, title }]
//   folders()         the folders of Messengers Gennady made: [{ id: 'own:<n>', title }]
//   pages()           the pages of Docs: [{ id, title, icon, parent_id }] (wc-board-doc.js), or null while not read
//   spaceName()       the name of the space on the screen
//   onShown(on)       the panel came or went (the window makes room)
//   preview(tile, dims)  the node of the tile as it would stand (LexToday previewOf), or null
//   cell()            { cw, rh } — the cell of the board on the screen (for the preview's true proportions)
//   show(id)          a block that stands once per space and is here already: show it (focus on the board)
//   newPage(title)    a new page of Docs by that name, put on the space as a document tile
//   has(id)           the account has that section; agents() — its agents [{ key, name }]
//   previewOff()      the section drawn for a preview is let go
// gives: open(), close(), toggle(), isOpen, refresh().
(function (global) {
  'use strict';

  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const PEOPLE_MAX = 12;

  function create(d) {
    const S = global.LexSection;
    const LB = d.LB || global.LexBoard;
    // A part of the sections (.lex-section): its lines are the lines of the standard.
    const el = make('aside', 'lex-section lex-catalog');
    el.setAttribute('aria-label', 'Add block');
    el.hidden = true;
    const head = make('div', 'lex-catalog-head');
    const title = make('h2', 'lex-catalog-title', 'Add block');
    title.title = '';
    const close = global.WcUI ? global.WcUI.iconBtn('x', 'Close', () => api.close()) : make('button', '', '×');
    head.append(title, close);
    const field = make('input', 'lex-catalog-search');
    field.type = 'search';
    field.placeholder = 'Search chats, pages, lists…';
    field.setAttribute('aria-label', 'Search blocks');
    field.addEventListener('input', () => paint());
    field.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); api.close(); } });
    const body = make('div', 'lex-catalog-body');
    el.append(head, field, body);

    // ── what can stand ── (the default sizes are the designer's)
    const SIZES = (LB && LB.SIZES ? LB.SIZES : []).map((z) => [z.w, z.h]);
    const builtin = (id, label, mark, w, h) => ({ key: id, label, mark, w, h, once: id, make: (sw, sh) => ({ id, x: 0, y: 0, w: sw, h: sh }), here: (ts) => ts.some((t) => t.id === id) });
    // A folder of chats: a messenger by its id, a section of the people by `tab:<id>` (never the channel of the same id).
    const folder = (f, label, title) => ({
      key: `folder:${f}`, label, mark: f === 'archive' ? 'archive' : 'folder', w: 4, h: 4,
      make: (sw, sh) => LB.tile('folder', title ? { folder: f, title } : { folder: f }, sw, sh),
      here: (ts) => ts.some((t) => LB.kindOf(t.id) === 'folder' && t.ref && t.ref.folder === f),
    });
    const chat = (ref, label, face, mark) => ({
      key: `chat:${LB.refKey(ref)}`, label, face, mark, lex: ref.kind === 'lex' && !mark, w: 4, h: 4,
      make: (sw, sh) => LB.chatBlock([ref], sw, sh),
      here: (ts) => ts.some((t) => LB.isChat(t) && t.chats.some((c) => LB.refKey(c) === LB.refKey(ref))),
    });
    // A section whole, any number of times (kind «section», webchat/wc-board-section.js); an agent — its unit; the journal of
    // an agent — its screen as a tile (the one «Activity» gives pulled out of it).
    const desc = (d0, ts) => ts.some((t) => LB.descOf(t).includes(d0));
    const section = (id, label, mark, w, h) => ({ key: `section:${id}`, label, mark, w, h,
      make: (sw, sh) => LB.tile('section', { section: id }, sw, sh), here: (ts) => desc(`section:${id}`, ts) });
    const agent = (a) => ({ key: `agent:${a.key}`, label: oneLine(a.name || a.key), agent: a.key, w: 4, h: 8,
      make: (sw, sh) => LB.tile('folder', { agent: a.key }, sw, sh), here: (ts) => desc(`agent:${a.key}`, ts) });
    const activity = (a) => ({ key: `activity:${a.key}`, label: `Activity · ${oneLine(a.name || a.key)}`, agent: a.key, w: 4, h: 8,
      make: (sw, sh) => LB.tile('entity', { screen: 'agent', agent: a.key, name: oneLine(a.name || a.key), at: 'log' }, sw, sh), here: (ts) => desc(`ent:agent:${a.key}:log`, ts) });
    const has = (id) => !!(d.has && d.has(id));
    function groups() {
      const out = [];
      const rows = d.people ? d.people() : [];
      const people = [];
      const lex = [];
      for (const r of rows) {
        if (!r || r.archived) continue;
        if (r.kind === 'person' && r.line) {
          const ref = LB.chatRef(r.line);
          if (ref) people.push(chat(ref, oneLine(r.title || ref.title), r));
        } else if (r.kind === 'lex' && r.key) {
          lex.push(chat({ chatKey: String(r.key), title: oneLine(r.title) || 'Chat', kind: 'lex' }, oneLine(r.title) || 'Chat', null));
        }
      }
      out.push({ title: 'People', items: people, cut: PEOPLE_MAX });
      const lists = [
        builtin('messenger', 'All chats', 'chat', 4, 8),
        builtin('waiting', 'Your move', 'inbox', 4, 2),
        builtin('pinned', 'Pinned chats', 'pin', 4, 4),
      ];
      for (const c of (d.chips ? d.chips() : [])) if (c && c.id) lists.push(folder(`tab:${c.id}`, `Folder · ${oneLine(c.title) || c.id}`, oneLine(c.title)));
      for (const f of (d.folders ? d.folders() : [])) lists.push(folder(f.id, `Folder · ${oneLine(f.title)}`));
      for (const [f, n] of [['telegram', 'Telegram'], ['whatsapp', 'WhatsApp'], ['max', 'Max'], ['profi', 'Profi.ru'], ['archive', 'Archive']]) lists.push(folder(f, `Folder · ${n}`));
      if (has('profi')) lists.push(section('profi', 'New orders · Profi.ru', 'profi', 4, 8));
      out.push({ title: 'Lists', items: lists });
      out.push({ title: 'Calendar', items: [
        builtin('day', 'Today', 'calendar', 2, 2),
        builtin('meeting', 'Next meeting', 'video', 4, 2),
        has('calendar') ? section('calendar', 'Calendar', 'calendar', 8, 8) : null,
        builtin('shopping', 'Shopping list', 'shopping', 2, 2),
      ].filter(Boolean) });
      const docs = [{
        key: 'pages', label: 'All pages', mark: 'docs', w: 4, h: 4,
        make: (sw, sh) => LB.tile('pages', {}, sw, sh),
        here: (ts) => ts.some((t) => LB.kindOf(t.id) === 'pages' && !(t.ref && t.ref.parent)),
      }];
      if (has('docs')) docs.push(section('docs', 'Docs', 'docs', 8, 8));
      for (const p of (d.pages ? d.pages() || [] : [])) {
        if (!p || !p.id || p.deleted_at) continue;
        docs.push({
          key: `doc:${p.id}`, label: `${p.icon ? `${p.icon} ` : ''}${oneLine(p.title) || 'Untitled'}`, mark: 'docs', w: 4, h: 4,
          make: (sw, sh) => LB.tile('doc', { page: p.id }, sw, sh),
          here: (ts) => ts.some((t) => LB.kindOf(t.id) === 'doc' && t.ref && t.ref.page === p.id),
        });
      }
      out.push({ title: 'Docs', items: docs, cut: 12 });
      const agents = d.agents ? d.agents() : [];
      out.push({ title: 'Agents', items: [
        builtin('agents', 'All agents', 'agents', 4, 4),
        builtin('agentchats', 'Agent chats', 'agents', 4, 8),
      ].concat(agents.map(agent), agents.map(activity)) });
      out.push({ title: 'Lex', items: [builtin('lexchats', 'Chats with Lex', 'spark', 4, 4)].concat(lex.slice(0, 8), [builtin('news', 'News', 'news', 4, 2)],
        // Questions is a chat (its feed), Extended Mind and Settings are sections.
        has('questions') ? [chat({ kind: 'lex', chatKey: '__lex_em_question__', title: 'Questions' }, 'Questions', null, 'questions')] : [],
        has('em') ? [section('em', 'Extended Mind', 'em', 4, 8)] : [],
        [section('settings', 'Settings', 'settings', 4, 8)]) });
      return out;
    }

    function leadOf(it) {
      try {
        const M = global.LexMessage;
        if (it.lex && M && M.avatarBrand) return M.avatarBrand(28);
        if (it.agent) {
          const f = S.agentFace(it.agent, { size: 40 });
          const svg = f.firstElementChild;
          if (svg && f.classList.contains('is-service')) svg.setAttribute('style', 'width:20px;height:20px');
          else if (svg) { svg.setAttribute('width', '14'); svg.setAttribute('height', '14'); }
          f.className = 'lex-face is-28 is-quiet';
          return f;
        }
        if (it.mark === 'profi' && M && M.channel) {
          const f = S.sectionFace('profi', { size: 28 });
          const m = M.channel('profi');
          m.setAttribute('style', 'width:20px;height:20px');
          f.replaceChildren(m);
          return f;
        }
        if (it.face && M) return M.avatar((it.face.face && it.face.face.letter) || it.label || '', { size: 28, photo: it.face.face && it.face.face.photo });
        return S.sectionFace(it.mark || 'chat', { size: 28 });
      } catch (_) { return null; }
    }
    // The sizes a block may take (d.sizesFor, lex-today.js: the usual ones not under its smallest, its icon), its own
    // default first when it is none of them (Day and the shopping list 2×2).
    function sizesOf(it) {
      const t = it.make(it.w, it.h);
      const list = t && t.id && d.sizesFor ? d.sizesFor(t.id) : SIZES;
      return list.some(([w, h]) => w === it.w && h === it.h) ? list : [[it.w, it.h]].concat(list);
    }
    let pick = null;            // the key of the line open with its preview
    // A block of «Today» the board would not draw (its section off): asked of its preview once per opening.
    const offs = new Map();
    function offOf(it) {
      if (!it.once || !d.preview || !it.make) return false;
      if (!offs.has(it.key)) {
        let node = null;
        try { node = d.preview(it.make(4, 2), { w: 4, h: 2, key: '4x2', wide: false, size: 'M', width: 300, height: 150, full: false, cols: 16 }); } catch (_) { node = null; }
        offs.set(it.key, !node);
      }
      return offs.get(it.key);
    }
    let size = null;            // [w, h] chosen in the preview
    // The preview: the sizes, the tile drawn small at its true proportions, the button.
    function previewOf(it, here) {
      const box = make('div', 'lex-catalog-prev');
      const items = sizesOf(it).map(([w, h]) => ({ id: `${w}x${h}`, label: `${w}×${h}` }));
      const segs = global.WcUI && global.WcUI.tabs
        ? global.WcUI.tabs({ label: 'Size', items, selected: `${size[0]}x${size[1]}`, onSelect: (id) => { const [w, h] = String(id).split('x').map(Number); size = [w, h]; paint(); } })
        : make('div');
      segs.classList.add('lex-catalog-sizes');
      box.appendChild(segs);
      const [w, h] = size;
      const t = it.make(w, h);
      const c = d.cell ? d.cell() : null;
      const cw = (c && c.cw) || 80;
      const rh = (c && c.rh) || 96;
      const gap = (LB && LB.GAP) || 12;
      const W = w * cw + (w - 1) * gap;
      const H = h * rh + (h - 1) * gap;
      const node = t && d.preview ? d.preview(t, { w, h, key: `${w}x${h}`, wide: w >= 8, size: LB.sizeOf(w, h), width: Math.round(W), height: Math.round(H), full: false, cols: LB.COLS }) : null;
      if (node) {
        const room = Math.max(160, (el.clientWidth || 370) - 44);
        const sc = Math.min(1, room / W, 250 / H);
        const frame = make('div', 'lex-catalog-shot');
        frame.style.height = `${Math.round(H * sc)}px`;
        const tile = make('div', 'lex-board-block lex-catalog-tile');
        tile.dataset.cells = `${w}x${h}`;
        tile.dataset.size = LB.sizeOf(w, h);
        Object.assign(tile.style, { width: `${W}px`, height: `${H}px`, transform: `scale(${sc})` });
        tile.setAttribute('aria-hidden', 'true');
        tile.inert = true;
        tile.appendChild(node);
        frame.appendChild(tile);
        box.appendChild(frame);
      }
      const name = d.spaceName ? d.spaceName() : 'this space';
      const shown = it.once && here;
      const M = global.LexMessage;
      const words = shown ? `Show in ${name}` : `Add to ${name} · ${w}×${h}`;
      const btn = M && M.button ? M.button({ label: words, main: !shown }) : make('button', '', words);
      btn.classList.add('lex-catalog-add');
      btn.addEventListener('click', () => {
        if (shown) { if (d.show) d.show(it.once); return; }
        const n = it.make(w, h);
        if (n && d.add(n)) { pick = null; paint(); }
      });
      box.appendChild(btn);
      return box;
    }
    // The preview just opened under a line low in the list stands below the panel's edge: the list scrolls so that it
    // shows whole, its line kept in sight (the live pass of 29.11.2026: a press on the last line «showed nothing»).
    function reveal() {
      const prev = body.querySelector('.lex-catalog-prev');
      const row = prev && prev.previousElementSibling;
      if (!prev || !row) return;
      const b = body.getBoundingClientRect();
      const p = prev.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      const down = Math.min(p.bottom - b.bottom, r.top - b.top);
      if (down > 0) body.scrollTop += down;
    }
    function paint() {
      const words = oneLine(field.value).toLowerCase();
      const ts = d.tiles ? d.tiles() : [];
      title.textContent = `Add block to ${d.spaceName ? d.spaceName() : 'this space'}`;
      const keep = body.scrollTop;
      body.replaceChildren();
      let any = false;
      for (const g of groups()) {
        let items = g.items.filter((it) => !words || it.label.toLowerCase().includes(words));
        if (!words && g.cut) items = items.slice(0, g.cut);
        else if (g.cut) items = items.slice(0, g.cut * 2);
        if (!items.length) continue;
        any = true;
        body.appendChild(make('div', 'lex-catalog-group', g.title));
        for (const it of items) {
          const off = offOf(it);
          const here = !off && it.here(ts);
          const row = make('div', 'lex-catalog-row');
          row.setAttribute('role', 'button');
          row.tabIndex = 0;
          const lead = leadOf(it);
          if (lead) row.appendChild(lead);
          row.appendChild(make('span', 'lex-catalog-name', it.label));
          if (here) row.appendChild(make('span', 'lex-catalog-here', 'In this space'));
          // A block the board does not draw (its section is off — News, Agents): it does not stand here and is not added.
          if (off) { row.classList.add('is-off'); row.setAttribute('aria-disabled', 'true'); row.appendChild(make('span', 'lex-catalog-here', 'Section off')); }
          const on = !off && pick === it.key;
          row.classList.toggle('is-on', on);
          const choose = () => { if (off) return; pick = on ? null : it.key; size = [it.w, it.h]; paint(); if (pick) reveal(); };
          row.addEventListener('click', choose);
          row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
          body.appendChild(row);
          if (on) body.appendChild(previewOf(it, here));
        }
      }
      if (!any) {
        const words0 = oneLine(field.value);
        const st = S.emptyState({
          section: 'docs', title: 'Nothing found', line: `No chat, page or list called “${words0}”.`,
          action: d.newPage && words0 ? { label: `New page “${words0}”`, onClick: () => d.newPage(words0) } : null,
        });
        body.appendChild(st);
      }
      body.scrollTop = keep;
      if (d.previewOff && !body.querySelector('.lex-section-place')) d.previewOff();
    }

    const api = {
      el,
      open() {
        const host = d.host();
        if (host && el.parentNode !== host) host.appendChild(el);
        el.hidden = false;
        offs.clear();
        paint();
        if (d.onShown) d.onShown(true);
        setTimeout(() => { try { field.focus({ preventScroll: true }); } catch (_) { /* gone */ } }, 0);
      },
      close() {
        if (el.hidden) return;
        el.hidden = true;
        field.value = '';
        pick = null;
        if (d.onShown) d.onShown(false);
      },
      toggle() { if (el.hidden) api.open(); else api.close(); },
      get isOpen() { return !el.hidden; },
      refresh() { if (!el.hidden) paint(); },
    };
    return api;
  }

  global.WcBoardCatalog = { create };
})(typeof window !== 'undefined' ? window : globalThis);
