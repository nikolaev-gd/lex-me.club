// wc-board-catalog.js — «Add block», the catalog of what can stand on a board of the main page (docs/PLAN-HOME-BLOCKS.md,
// «Сетка плиток»; ios/Lex/STANDARD.md В7.109; docs/spec/20-chat.md, «Каталог «Add block»»). The page and the Mac app.
//
// The designer's model (29.11.2026), taken by Gennady: a panel on the right of the board — a field of search and the
// groups of what can be a tile; a press on a line puts it on the space on the screen, at its first free place, and the
// panel stays for the next one; a line already on this space says «In this space». Everything a unit of the base or a
// group over it can be (Gennady: «всё, где есть единица и всё, что выше этой единицы»):
//   Today    — «Waiting for you», «Day», «Agents», «News», «Shopping list» (once per space);
//   Chats    — «Chats» (the chats of Lex), «Messengers», «Pinned», «Agent chats», and the folders: every chat, Your move,
//              the Archive, each messenger, each section of the people with a chip (many times — a tile per folder);
//   People   — a chat of a person (a chat tile); Lex — a chat of Lex;
//   Docs     — «Pages» (the pages of Docs) and each page (a live document tile).
// The panel is not a menu and floats over nothing: it stands beside the board, the board narrows by its width. It
// opens from ⋯ of the thin bar, from an empty space and after «New space»; Escape or × closes it.
//
// create(d) — d:
//   host()            the element the panel stands in (the main place of the window)
//   tiles()           the tiles of the space on the screen: [{ id, chats?, ref? }]
//   add(tile)         put the tile on the space on the screen → true when it stood
//   LB                LexBoard
//   people()          the rows of lex_flow (wc-messenger answer): [{ kind, key, title, line, chat }]
//   chips()           the people's sections with a chip: [{ id, title }]
//   pages()           the pages of Docs: [{ id, title, icon, parent_id }] (wc-board-doc.js), or null while not read
//   spaceName()       the name of the space on the screen
//   onShown(on)       the panel came or went (the window makes room)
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
    const close = global.WcUI ? global.WcUI.iconBtn('x', 'Close', () => api.close()) : make('button', '', '×');
    head.append(title, close);
    const field = make('input', 'lex-catalog-search');
    field.type = 'search';
    field.placeholder = 'Search';
    field.setAttribute('aria-label', 'Search blocks');
    field.addEventListener('input', () => paint());
    field.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); api.close(); } });
    const where = make('div', 'lex-catalog-where');
    const body = make('div', 'lex-catalog-body');
    el.append(head, field, where, body);

    // ── what can stand ──
    const builtin = (id, label, sub, mark, w, h) => ({ key: id, label, sub, mark, make: () => ({ id, x: 0, y: 0, w, h }), here: (ts) => ts.some((t) => t.id === id) });
    const folder = (f, label, sub) => ({
      key: `folder:${f}`, label, sub, mark: f === 'archive' ? 'archive' : 'questions',
      make: () => LB.tile('folder', { folder: f }, 4, 8),
      here: (ts) => ts.some((t) => LB.kindOf(t.id) === 'folder' && t.ref && t.ref.folder === f),
    });
    const chat = (ref, label, sub, face) => ({
      key: `chat:${LB.refKey(ref)}`, label, sub, face,
      make: () => LB.chatBlock([ref], 4, 4),
      here: (ts) => ts.some((t) => LB.isChat(t) && t.chats.some((c) => LB.refKey(c) === LB.refKey(ref))),
    });
    function groups() {
      const out = [];
      out.push({ title: 'Today', items: [
        builtin('waiting', 'Waiting for you', 'What waits for your move', 'questions', 4, 8),
        builtin('day', 'Day', 'The calendar of today', 'calendar', 4, 8),
        builtin('agents', 'Agents', 'The agents at work and what they did', 'agents', 4, 4),
        builtin('news', 'News', 'The unread letters', 'news', 4, 4),
        builtin('shopping', 'Shopping list', 'What to buy', 'shopping', 4, 4),
      ] });
      const chats = [
        builtin('lexchats', 'Chats', 'Your chats with Lex, and New chat', 'flow', 4, 8),
        builtin('messenger', 'Messengers', 'Every chat of the people, a tab per messenger', 'questions', 8, 8),
        builtin('pinned', 'Pinned', 'The pinned chats', 'pin', 4, 4),
        builtin('agentchats', 'Agent chats', 'The task chats of the agents', 'agents', 8, 8),
        folder('all', 'All chats', 'A folder: every chat'),
        folder('waiting', 'Your move', 'A folder: the chats that wait for you'),
        folder('archive', 'Archive', 'A folder: the archived chats'),
        folder('telegram', 'Telegram', 'A folder: the chats of Telegram'),
        folder('whatsapp', 'WhatsApp', 'A folder: the chats of WhatsApp'),
        folder('max', 'Max', 'A folder: the chats of Max'),
        folder('profi', 'Profi.ru', 'A folder: the chats of Profi.ru'),
      ];
      for (const c of (d.chips ? d.chips() : [])) if (c && c.id) chats.push(folder(c.id, c.title || c.id, 'A folder of the people'));
      out.push({ title: 'Chats', items: chats });
      const rows = d.people ? d.people() : [];
      const people = [];
      const lex = [];
      for (const r of rows) {
        if (!r || r.archived) continue;
        if (r.kind === 'person' && r.line) {
          const ref = LB.chatRef(r.line);
          if (ref) people.push(chat(ref, oneLine(r.title || ref.title), oneLine(r.sub) || 'A chat', r));
        } else if (r.kind === 'lex' && r.key) {
          lex.push(chat({ chatKey: String(r.key), title: oneLine(r.title) || 'Chat', kind: 'lex' }, oneLine(r.title) || 'Chat', 'A chat with Lex', null));
        }
      }
      out.push({ title: 'People', items: people, cut: PEOPLE_MAX });
      out.push({ title: 'Lex', items: lex, cut: 8 });
      const docs = [{
        key: 'pages', label: 'Pages', sub: 'The pages of Docs', mark: 'docs',
        make: () => LB.tile('pages', {}, 4, 8),
        here: (ts) => ts.some((t) => LB.kindOf(t.id) === 'pages' && !(t.ref && t.ref.parent)),
      }];
      for (const p of (d.pages ? d.pages() || [] : [])) {
        if (!p || !p.id || p.deleted_at) continue;
        docs.push({
          key: `doc:${p.id}`, label: `${p.icon ? `${p.icon} ` : ''}${oneLine(p.title) || 'Untitled'}`, sub: 'A page, alive: write in it here', mark: 'docs',
          make: () => LB.tile('doc', { page: p.id }, 4, 8),
          here: (ts) => ts.some((t) => LB.kindOf(t.id) === 'doc' && t.ref && t.ref.page === p.id),
        });
      }
      out.push({ title: 'Docs', items: docs, cut: 12 });
      return out;
    }

    function leadOf(it) {
      try {
        if (it.face && global.LexMessage) return global.LexMessage.avatar((it.face.face && it.face.face.letter) || it.label || '', { size: 36 });
        return S.sectionFace(it.mark || 'flow', { size: 36 });
      } catch (_) { return null; }
    }
    function paint() {
      const words = oneLine(field.value).toLowerCase();
      const ts = d.tiles ? d.tiles() : [];
      where.textContent = `To ${d.spaceName ? d.spaceName() : 'this space'}`;
      body.replaceChildren();
      let any = false;
      for (const g of groups()) {
        let items = g.items.filter((it) => !words || `${it.label} ${it.sub || ''}`.toLowerCase().includes(words));
        if (!words && g.cut) items = items.slice(0, g.cut);
        else if (g.cut) items = items.slice(0, g.cut * 2);
        if (!items.length) continue;
        any = true;
        body.appendChild(S.groupLabel(g.title, items.length));
        const box = make('div', 'lex-section-list');
        for (const it of items) {
          const here = it.here(ts);
          const row = S.row({
            lead: leadOf(it), title: it.label, sub: it.sub || '', mark: here ? 'In this space' : '',
            onClick: () => {
              const t = it.make();
              if (t && d.add(t)) paint();
            },
          });
          row.classList.add('lex-catalog-row');
          if (here) row.classList.add('is-here');
          box.appendChild(row);
        }
        body.appendChild(box);
      }
      if (!any) body.appendChild(make('div', 'lex-today-empty', 'Nothing found.'));
    }

    const api = {
      el,
      open() {
        const host = d.host();
        if (host && el.parentNode !== host) host.appendChild(el);
        el.hidden = false;
        paint();
        if (d.onShown) d.onShown(true);
        setTimeout(() => { try { field.focus({ preventScroll: true }); } catch (_) { /* gone */ } }, 0);
      },
      close() {
        if (el.hidden) return;
        el.hidden = true;
        field.value = '';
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
