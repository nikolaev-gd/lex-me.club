// wc-board-catalog.js — «Add block», the catalog of what can stand on a board of the main page (docs/PLAN-HOME-BLOCKS.md,
// «Сетка плиток»; ios/Lex/STANDARD.md В7.109; docs/spec/20-chat.md, «Каталог «Add block»»). The page and the Mac app.
//
// The designer's catalog (plitki-maket 29.11.2026; the screen 4 × 2 of 04.12.2026): a panel on the right of the board,
// the board narrower beside it — «Add block to <space>» and ×, a field «Search chats, pages, lists…», the groups People,
// Lists, Calendar, Docs, Agents, Lex, and at the bottom one main button «Add». A press on a line picks it; the board
// shows the dashed slot where it will stand — the cell whose «+» opened the catalog, else the first free one (row 0 left
// to right, then row 1) — and «Add» puts it there Small (1×1; its size is the person's to change after). No free cell on
// the screen — «Add» pale and not pressed, with «No free cell on this screen. Remove or shrink a block.» above it: nothing
// moves to make room. A line already on this space says «In this space» (a block that stands once per space then offers
// «Show in <space>»). Nothing found — «New page “…”». Escape or × closes it.
//
// create(d) — d:
//   host()            the element the panel stands in (the main place of the window)
//   tiles()           the tiles of the space on the screen: [{ id, chats?, ref? }]
//   add(tile, cell)   put the tile on the space on the screen in that cell → true when it stood
//   target(cell)      the cell a new block takes: that one while free, else the first free one, else null (LexToday freeCell)
//   aim(cell)         the slot on the board (null — none; LexToday aim)
//   full()            a tile stands on the whole board now: nothing is added («Add» pale) until it goes back
//   LB                LexBoard
//   people()          the rows of lex_flow (wc-messenger answer): [{ kind, key, title, line, chat }]
//   chips()           the people's sections with a chip: [{ id, title }]
//   folders()         the folders of Messengers Gennady made: [{ id: 'own:<n>', title }]
//   pages()           the pages of Docs: [{ id, title, icon, parent_id }] (wc-board-doc.js), or null while not read
//   spaceName()       the name of the space on the screen
//   onShown(on)       the panel came or went (the window makes room)
//   preview(tile, dims)  the node of the tile as it would stand (LexToday previewOf), or null: a block the board would
//                     not draw (its section off) is not offered
//   show(id)          a block that stands once per space and is here already: show it (lit on the board)
//   newPage(title, cell)  a new page of Docs by that name, put on the space as a document tile in that cell
//   has(id)           the account has that section; agents() — its agents [{ key, name }]
//   previewOff()      the section drawn for a probe is let go
// gives: open(cell), close(), toggle(), isOpen, refresh().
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
    // The foot: the reason «Add» is pale, and «Add» (one main button, the designer's 04.12.2026).
    const foot = make('div', 'lex-catalog-foot');
    const note = make('p', 'lex-catalog-note', 'No free cell on this screen. Remove or shrink a block.');
    note.hidden = true;
    const M0 = global.LexMessage;
    const addBtn = M0 && M0.button ? M0.button({ label: 'Add', main: true }) : make('button', '', 'Add');
    addBtn.classList.add('lex-catalog-add');
    const addWords = addBtn.querySelector('.lex-btn-words') || addBtn;
    addBtn.addEventListener('click', () => commit());
    foot.append(note, addBtn);
    el.append(head, field, body, foot);

    // ── what can stand ── (every new block is Small; w, h of a line are of before and unused)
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
    let pick = null;            // the key of the line picked
    let picked = null;          // its line ({ it, here })
    let want = null;            // the cell whose «+» opened the catalog
    // A block of «Today» the board would not draw (its section off): asked of its preview once per opening.
    const offs = new Map();
    function offOf(it) {
      if (!it.once || !d.preview || !it.make) return false;
      if (!offs.has(it.key)) {
        let node = null;
        try { node = d.preview(it.make(1, 1), { w: 4, h: 2, key: '4x2', wide: false, size: 'M', width: 300, height: 150, full: false, cols: 16, cells: { w: 1, h: 1 }, name: 'Small' }); } catch (_) { node = null; }
        offs.set(it.key, !node);
      }
      return offs.get(it.key);
    }
    // The foot and the slot of the board follow the line picked: where it would stand, or why it cannot.
    function paintFoot() {
      const name = d.spaceName ? d.spaceName() : 'this space';
      const shown = !!(picked && picked.it.once && picked.here);
      const whole = !!(d.full && d.full());
      const cell = whole ? null : d.target ? d.target(want) : null;
      const full = !shown && !cell;
      note.hidden = !full;
      const why = whole ? 'Leave full screen to add a block.' : 'No free cell on this screen. Remove or shrink a block.';
      if (note.textContent !== why) note.textContent = why;
      const words = shown ? `Show in ${name}` : 'Add';
      if (addWords.textContent !== words) addWords.textContent = words;
      addBtn.disabled = !picked || full;
      addBtn.setAttribute('aria-disabled', String(addBtn.disabled));
      if (d.aim) d.aim(picked && !shown && cell ? cell : null);
    }
    function commit() {
      if (!picked || addBtn.disabled) return;
      const { it, here } = picked;
      if (it.once && here) { if (d.show) d.show(it.once); return; }
      const cell = d.full && d.full() ? null : d.target ? d.target(want) : null;
      if (!cell) { paintFoot(); return; }
      const n = it.make(1, 1);
      if (n && d.add(n, cell)) { pick = null; picked = null; want = null; paint(); }
    }
    function paint() {
      const words = oneLine(field.value).toLowerCase();
      const ts = d.tiles ? d.tiles() : [];
      title.textContent = `Add block to ${d.spaceName ? d.spaceName() : 'this space'}`;
      const keep = body.scrollTop;
      body.replaceChildren();
      picked = null;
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
          row.setAttribute('aria-pressed', String(on));
          if (on) picked = { it, here };
          const choose = () => { if (off) return; pick = on ? null : it.key; paint(); };
          row.addEventListener('click', choose);
          // Enter on the line picked adds it (the keyboard's «Add»).
          row.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && on) { e.preventDefault(); commit(); return; }
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); }
          });
          body.appendChild(row);
        }
      }
      if (!any) {
        const words0 = oneLine(field.value);
        const st = S.emptyState({
          section: 'docs', title: 'Nothing found', line: `No chat, page or list called “${words0}”.`,
          action: d.newPage && words0 ? { label: `New page “${words0}”`, onClick: () => { const c = d.full && d.full() ? null : d.target ? d.target(want) : null; if (c) d.newPage(words0, c); else paintFoot(); } } : null,
        });
        body.appendChild(st);
      }
      body.scrollTop = keep;
      if (d.previewOff && !body.querySelector('.lex-section-place')) d.previewOff();
      paintFoot();
      // The row picked stays in sight with its focus (a paint replaced it).
      const cur = body.querySelector('.lex-catalog-row.is-on');
      if (cur && el.contains(document.activeElement) && document.activeElement.classList.contains('lex-catalog-row')) { try { cur.focus({ preventScroll: true }); } catch (_) { /* gone */ } }
    }

    const api = {
      el,
      // cell — the empty cell whose «+» was pressed (the slot stands there while it is free).
      open(cell) {
        want = cell && Number.isInteger(cell.x) && Number.isInteger(cell.y) ? { x: cell.x, y: cell.y } : null;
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
        picked = null;
        want = null;
        if (d.aim) d.aim(null);
        if (d.onShown) d.onShown(false);
      },
      toggle(cell) { if (el.hidden) api.open(cell); else api.close(); },
      get isOpen() { return !el.hidden; },
      refresh() { if (!el.hidden) paint(); },
    };
    return api;
  }

  global.WcBoardCatalog = { create };
})(typeof window !== 'undefined' ? window : globalThis);
