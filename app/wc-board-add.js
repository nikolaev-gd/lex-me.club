// wc-board-add.js — «Add block»: the menu at the empty cell of the board of the main page (docs/PLAN-HOME-BLOCKS.md,
// «Добавление блока: меню у плюса»; ios/Lex/STANDARD.md В7.109; docs/spec/20-chat.md, «Добавление блока»). The page and
// the Mac app.
//
// Gennady's variant A of 05.12.2026 («он появляется, он не всегда есть в этом блоке. Я нажимаю добавить… внутри клетки»):
// the empty cell takes no press; the button «Add block here» in its top-left corner (05.12.2026, the board «Пустая клетка:
// кнопка в углу») opens the common menu (В7.8, WcUI.menu) under that button — the menu's left edge on the left of the
// button's face, its top 4 under the button's zone of 44, moved to fit the window — and the cell keeps the slot (aim)
// while it is open. Every other entry (⋯ «Add block», the empty space, «New space») opens it the same way at the first
// free cell, under that cell's button. At the top a field «Chats, agents, pages…» with the focus (typing works at once), then the kinds of blocks, each
// with its list at its side on hover (Notion's «+» menu, the cascading menus of macOS): Chats, Calendar, Docs, Agents, Lex,
// Profi.ru (only with its section), Shopping list (no list: a press adds it). Typing searches every kind and every line —
// all the chats of the people, all the pages, all the agents, the chats with Lex — up to 9 rows, the kind at the right;
// nothing found — «New page “…”». One press puts the block at that place 2 × 2 and the menu goes: no «Add», no message
// (⌘Z takes it back). A block that stands once per space and stands here already says «On the board», and its press
// lights that tile. Escape, a press outside, a scroll, another space close it.
//
// create(d) — d:
//   tiles()            the tiles of the space on the screen: [{ id, chats?, ref? }]
//   add(tile, cell)    put the tile on the space on the screen in that cell → true when it stood
//   target(cell)       the cell a new block takes: that one while free, else the first free one, else null (LexToday freeCell)
//   aim(cell)          the slot on the board (null — none; LexToday aim)
//   box(cell)          the place of that cell in the window { left, top, right, bottom } (LexToday cellBox), or null
//   full()             a tile stands on the whole board now: nothing is added until it goes back
//   LB                 LexBoard
//   people()           the rows of lex_flow (wc-messenger answer): [{ kind, key, title, line, at, face }], or null — not
//                      read yet
//   chips()            the people's sections with a chip: [{ id, title }]
//   folders()          the folders of Messengers Gennady made: [{ id: 'own:<n>', title }]
//   tabTitle(id)       the name of a tab of the row of Messengers ('telegram', 'tab:folder:kolya'…): the owner's over the
//                      standard one (lex_messengers_tab_name), '' — not in the row nor off it
//   pages()            the pages of Docs: [{ id, title, parent_id, updated_at }] (wc-board-doc.js), or null while not read
//   agents()           the agents of the account [{ key, name }], or null while not read
//   has(id)            the account has that section
//   preview(tile, dims)  the node of the tile as it would stand (LexToday previewOf), or null: a block the board would not
//                      draw (its section off) is not offered; previewOff() — the section drawn for that probe let go
//   show(id)           a block that stands once per space and is here already: lit on the board
//   newPage(title, cell)  a new page of Docs by that name, put on the space as a document tile in that cell
//   onShown(on)        the menu came or went (the lists of chats are read while it is open)
// gives: open(cell) → true when it opened, close(), isOpen, refresh(), room() → '' or why nothing can be added now.
(function (global) {
  'use strict';

  const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const RECENT = 5;
  const FOUND_MAX = 9;
  const WIDTH = 280;
  const SUB_WIDTH = 300;
  const NO_CELL = 'No free place. Remove or shrink a block.';
  const FULL = 'Leave full screen to add a block.';
  const atOf = (x) => Date.parse((x && (x.at || x.updated_at)) || '') || 0;
  const byRecent = (a, b) => atOf(b) - atOf(a);

  function create(d) {
    const S = global.LexSection;
    const LB = d.LB || global.LexBoard;
    const has = (id) => !!(d.has && d.has(id));
    const mark = (id) => (S && S.sectionMark ? S.sectionMark(id, 16) : null);

    // ── what can stand (every new block is 2 × 2) ──
    const builtin = (id, label, m) => ({ key: id, label, mark: m, once: id, make: () => ({ id, x: 0, y: 0, w: global.LexBoard.NEW.w, h: global.LexBoard.NEW.h }), here: (ts) => ts.some((t) => t.id === id) });
    // A folder of chats: a messenger by its id, a section of the people by `tab:<id>` (never the channel of the same id).
    const folder = (f, label, title) => ({
      key: `folder:${f}`, label, mark: f === 'archive' ? 'archive' : 'folder',
      make: () => LB.tile('folder', title ? { folder: f, title } : { folder: f }, 1, 1),
    });
    const chat = (ref, label, m, face) => ({ key: `chat:${LB.refKey(ref)}`, label, mark: m || 'chat', face, make: () => LB.chatBlock([ref], 1, 1) });
    const section = (id, label, m) => ({ key: `section:${id}`, label, mark: m, make: () => LB.tile('section', { section: id }, 1, 1) });
    // An agent: its unit (the list of its chats and its screens), the mark of the agent.
    const agent = (a) => ({ key: `agent:${a.key}`, label: oneLine(a.name || a.key), agentMark: a.key, make: () => LB.tile('folder', { agent: a.key }, 1, 1) });
    const page = (p) => ({ key: `doc:${p.id}`, label: oneLine(p.title) || 'Untitled', mark: 'docs', make: () => LB.tile('doc', { page: p.id }, 1, 1) });

    // The lists of the people and of Lex: null while lex_flow is not read.
    function flowRows() {
      const rows = d.people ? d.people() : null;
      if (!Array.isArray(rows)) return null;
      const people = [];
      const lex = [];
      const seen = new Set();
      for (const r of rows.slice().sort(byRecent)) {
        if (!r || r.archived) continue;
        if (r.kind === 'person' && r.line) {
          const ref = LB.chatRef(r.line);
          if (!ref || seen.has(LB.refKey(ref))) continue;
          seen.add(LB.refKey(ref));
          people.push(chat(ref, oneLine(r.title || ref.title), 'chat', r.face || { letter: r.title }));
        } else if (r.kind === 'lex' && r.key) {
          const title = oneLine(r.title) || 'Chat';
          lex.push(chat({ chatKey: String(r.key), title, kind: 'lex' }, title, 'chat'));
        }
      }
      return { people, lex };
    }
    function pagesNow() {
      const ps = d.pages ? d.pages() : null;
      return Array.isArray(ps) ? ps.filter((p) => p && p.id && !p.deleted_at).sort(byRecent).map(page) : null;
    }
    function agentsNow() {
      const as = d.agents ? d.agents() : null;
      return Array.isArray(as) ? as.filter((a) => a && a.key).map(agent) : null;
    }

    // The kinds of blocks and their lists: lines ({ it, strong }), captions ({ group }) and lists not read yet ({ wait }).
    function kinds(src) {
      const out = [];
      const named = (id, n) => oneLine(d.tabTitle ? d.tabTitle(id) : '') || n;
      const chips = (d.chips ? d.chips() : []).filter((c) => c && c.id).map((c) => { const n = named(`tab:${c.id}`, oneLine(c.title)); return folder(`tab:${c.id}`, n || c.id, n); });
      const own = (d.folders ? d.folders() : []).filter((f) => f && f.id).map((f) => folder(f.id, oneLine(f.title)));
      const chans = [['telegram', 'Telegram'], ['whatsapp', 'WhatsApp'], ['max', 'Max'], ['profi', 'Profi.ru'], ['archive', 'Archive']].map(([f, n]) => folder(f, f === 'archive' ? n : named(f, n)));
      out.push({ key: 'chats', label: 'Chats', mark: 'chat', hint: 'Any chat — type its name above.', list: [
        { it: builtin('messenger', 'All chats', 'chat'), strong: true }, { it: builtin('waiting', 'Your move', 'inbox') },
        // The rows of the feed with a yellow number or a dot (notification_levels.sql, 10.12.2026).
        { it: builtin('notifications', 'Notifications', 'bell') }, { it: builtin('pinned', 'Pinned chats', 'pin') },
        { group: 'Folders' }, ...chips.concat(own, chans).map((it) => ({ it })),
        { group: 'Recent' }, ...(src.flow ? src.flow.people.slice(0, RECENT).map((it) => ({ it })) : [{ wait: true }]),
      ] });
      out.push({ key: 'calendar', label: 'Calendar', mark: 'calendar', list: [
        { it: builtin('day', 'Day', 'calendar'), strong: true }, { it: builtin('meeting', 'Next meeting', 'video') },
        // The widget of the calendar (Gennady 05.12.2026): the months and today and tomorrow on the hours, as the iPhone's.
        { it: builtin('month', 'Calendar widget', 'calendar') },
        // The widget of the reminders (the boards Rem24 and Rem43, 15.12.2026).
        { it: builtin('reminders', 'Reminders', 'calendar') },
        has('calendar') ? { it: section('calendar', 'Calendar', 'calendar') } : null,
      ] });
      const pagesAll = {
        key: 'pages', label: 'All pages', mark: 'docs', make: () => LB.tile('pages', {}, 1, 1),
      };
      out.push({ key: 'docs', label: 'Docs', mark: 'docs', list: [
        { it: pagesAll, strong: true }, has('docs') ? { it: section('docs', 'Docs', 'docs') } : null,
        d.newPage ? { it: { key: 'newpage', label: 'New page', mark: 'plus', newPage: '' } } : null,
        { group: 'Recent' }, ...(src.pages ? src.pages.slice(0, RECENT).map((it) => ({ it })) : [{ wait: true }]),
      ] });
      out.push({ key: 'agents', label: 'Agents', mark: 'agents', list: [
        { it: builtin('agents', 'All agents', 'agents'), strong: true }, { it: builtin('agentchats', 'Agent chats', 'chat') },
        ...(has('agents') ? [{ group: 'Agents' }, ...(src.agents ? src.agents.map((it) => ({ it })) : [{ wait: true }])] : []),
      ] });
      out.push({ key: 'lex', label: 'Lex', mark: 'spark', list: [
        { it: builtin('lexchats', 'Chats with Lex', 'spark'), strong: true },
        // Questions is a chat (its feed).
        has('questions') ? { it: chat({ kind: 'lex', chatKey: '__lex_em_question__', title: 'Questions' }, 'Questions', 'questions') } : null,
        { it: builtin('news', 'News', 'news') },
        // Extended Mind (09.12.2026: «Sections ▸» is gone, a section is a block).
        has('em') ? { it: section('em', 'Extended Mind', 'spark') } : null,
        { group: 'Recent' }, ...(src.flow ? src.flow.lex.slice(0, RECENT).map((it) => ({ it })) : [{ wait: true }]),
      ] });
      if (has('profi')) {
        out.push({ key: 'profi', label: 'Profi.ru', mark: 'brief', list: [
          { it: section('profi', 'New orders', 'brief'), strong: true }, { it: folder('profi', 'Profi.ru chats') },
        ] });
      }
      // No list: a press adds it.
      out.push({ key: 'shopping', label: 'Shopping list', mark: 'shopping', it: builtin('shopping', 'Shopping list', 'shopping') });
      for (const k of out) {
        if (!k.list) continue;
        // A block the board would not draw is not offered; a caption with nothing under it goes.
        k.list = k.list.filter((x) => x && !(x.it && offOf(x.it)));
        k.list = k.list.filter((x, i, a) => !x.group || (a[i + 1] && !a[i + 1].group));
      }
      return out.filter((k) => (k.it ? !offOf(k.it) : k.list.some((x) => x.it || x.wait)));
    }

    // A block that stands once per space and that the board would not draw (its section off): asked of its preview once
    // per opening.
    const offs = new Map();
    function offOf(it) {
      if (!it.once || !d.preview || !it.make) return false;
      if (!offs.has(it.key)) {
        let node = null;
        try { node = d.preview(it.make(), { w: 4, h: 2, key: '4x2', wide: false, size: 'M', width: 300, height: 150, full: false, cols: 16, cells: { w: global.LexBoard.NEW.w, h: global.LexBoard.NEW.h }, name: global.LexBoard.sizeName(global.LexBoard.NEW.w, global.LexBoard.NEW.h) }); } catch (_) { node = null; }
        offs.set(it.key, !node);
      }
      return offs.get(it.key);
    }

    let ctl = null;             // the menu open (WcUI.menu), or null
    let at = null;              // the cell it stands in
    let query = '';
    let openedAt = 0;
    let soon = 0;               // the timer of the skeleton of a list not read yet
    let sig = '';               // what the menu was drawn from (refresh draws it again only when that changed)
    let src = null;             // { flow, pages, agents } of the last drawing

    const now = () => (global.performance && performance.now ? performance.now() : Date.now());
    const skeletonMs = () => (global.LexSkeleton && global.LexSkeleton.LADDER ? global.LexSkeleton.LADDER.SKELETON_MS : 500);
    function read() {
      src = { flow: flowRows(), pages: pagesNow(), agents: agentsNow() };
      return src;
    }
    function sigOf() {
      const ts = d.tiles ? d.tiles() : [];
      const s = src || {};
      const keys = (xs) => (xs ? xs.map((x) => `${x.key}=${x.label}`).join(',') : '?');
      return [ts.map((t) => t.id).join(','), s.flow ? keys(s.flow.people) + keys(s.flow.lex) : '?', keys(s.pages), keys(s.agents),
        JSON.stringify(d.chips ? d.chips() : []), JSON.stringify(d.folders ? d.folders() : []),
        ['calendar', 'docs', 'agents', 'questions', 'profi'].map(has).join(''), query].join('|');
    }

    function leadOf(it) {
      if (it.face) {
        const M = global.LexMessage;
        try { if (M && M.avatar) return { lead: M.avatar(it.face.letter || it.label || '', { size: 28, photo: it.face.photo }) }; } catch (_) { /* the mark */ }
      }
      if (it.agentMark && S && S.MARKS && S.markSvg) return { svg: S.markSvg(S.MARKS.agent[it.agentMark] || S.MARKS.section.agents, 16, 1.8) };
      return { svg: mark(it.mark || 'chat') };
    }
    // One press: the block in the cell the menu stands in (the menu has closed by now: the cell is kept here).
    function pickOf(it, cell) {
      return () => {
        const ts = d.tiles ? d.tiles() : [];
        if (it.once && it.here(ts)) { if (d.show) d.show(it.once); return; }
        const c = d.full && d.full() ? null : d.target ? d.target(cell) : null;
        if (!c) return;
        if (it.newPage != null) { if (d.newPage) d.newPage(it.newPage, c); return; }
        const n = it.make();
        if (n) d.add(n, c);
      };
    }
    function itemOf(it, o) {
      const ts = d.tiles ? d.tiles() : [];
      const shown = !!(it.once && it.here(ts));
      return Object.assign({ label: it.label, strong: !!(o && o.strong), kbd: shown ? 'On the board' : (o && o.kind) || null, onSelect: pickOf(it, at) }, leadOf(it));
    }
    // The list of a kind, at its side: its lines, its captions, the skeleton of what is not read yet (nothing for 500 ms,
    // then rows of the skeleton, STANDARD part 1 «Загрузка»).
    function listOf(k) {
      const out = [];
      const early = now() - openedAt < skeletonMs();
      for (let i = 0; i < k.list.length; i++) {
        const x = k.list[i];
        if (x.group) {
          const next = k.list[i + 1];
          if (next && next.wait && early) continue;
          out.push({ group: x.group });
        } else if (x.wait) {
          if (!early) out.push({ skeleton: 3 });
        } else out.push(itemOf(x.it, { strong: x.strong }));
      }
      if (k.hint) out.push({ hint: k.hint });
      return out;
    }
    function field() {
      return { field: { search: true, value: query, placeholder: 'Chats, agents, pages…', onInput: (v) => typed(v) } };
    }
    function kindItem(k) {
      if (k.it) return itemOf(k.it);
      // The list as it is when it opens or is drawn again (updateSub): from what was read last.
      return { label: k.label, svg: mark(k.mark), items: () => listOf(kinds(src || read()).find((x) => x.key === k.key) || k) };
    }
    // Typing: the kinds and every line of every kind, all the people's chats, all the pages, all the agents, the chats
    // with Lex — what begins with the words first; up to 9.
    function found(ks) {
      const w = oneLine(query).toLowerCase();
      const seen = new Set();
      const all = [];
      const put = (it, kind, row) => { if (!seen.has(it.key)) { seen.add(it.key); all.push({ it, kind, row }); } };
      for (const k of ks) {
        all.push({ kind: null, row: kindItem(k), label: k.label });
        if (k.it) continue;
        for (const x of k.list) if (x.it) put(x.it, k.label);
        if (k.key === 'chats' && src.flow) for (const it of src.flow.people) put(it, 'Chats');
        if (k.key === 'docs' && src.pages) for (const it of src.pages) put(it, 'Docs');
        if (k.key === 'lex' && src.flow) for (const it of src.flow.lex) put(it, 'Lex');
      }
      const hit = all.map((x) => ({ x, label: (x.label || x.it.label).toLowerCase() })).filter((y) => y.label.includes(w));
      hit.sort((a, b) => Number(!a.label.startsWith(w)) - Number(!b.label.startsWith(w)));
      return hit.slice(0, FOUND_MAX).map(({ x }) => (x.row ? x.row : itemOf(x.it, { kind: x.kind })));
    }
    function items() {
      const ks = kinds(src || read());
      const head = [field(), { separator: true }];
      if (!oneLine(query)) return head.concat(ks.map(kindItem));
      const rows = found(ks);
      if (rows.length) return head.concat(rows);
      const words = oneLine(query);
      if (d.newPage) return head.concat([{ label: `New page “${words}”`, svg: mark('plus'), onSelect: pickOf({ key: 'newpage', label: words, newPage: words }, at) }]);
      return head.concat([{ hint: `Nothing called “${words}”` }]);
    }
    function typed(v) {
      if (!ctl || !ctl.open) return;
      query = v;
      read();
      sig = sigOf();
      ctl.update(items());
      if (!oneLine(query) && ctl.setActive) ctl.setActive(null);
    }

    function room() {
      if (d.full && d.full()) return FULL;
      return d.target && d.target(null) ? '' : NO_CELL;
    }
    function place(box) {
      // The anchor is the button in the cell's corner (LexBoard.ADD_BUTTON): its face's left, its zone's top and bottom.
      // WcUI.menu puts the menu's left on the anchor's left and its top 4 under the anchor's bottom, and moves it into
      // the window itself (above the button when there is no room under it).
      const a = (LB && LB.ADD_BUTTON) || { inset: 6, zone: 44, face: 42 };
      const left = Math.round(box.left + a.inset + (a.zone - a.face) / 2);
      const top = Math.round(box.top + a.inset);
      return { left, top, right: left + a.face, bottom: top + a.zone };
    }
    function show(cell, tries) {
      const c = d.full && d.full() ? null : d.target ? d.target(cell) : null;
      if (!c) return false;
      const box = d.box ? d.box(c) : null;
      // A board just put on the screen (a new space) has no size yet: a few frames more.
      if (!box) {
        if (tries < 10 && global.requestAnimationFrame) requestAnimationFrame(() => show(cell, tries + 1));
        return tries === 0;
      }
      at = c;
      query = '';
      openedAt = now();
      offs.clear();
      read();
      sig = sigOf();
      let mine = null;
      mine = global.WcUI.menu(place(box), items(), {
        focus: false, width: WIDTH, subWidth: SUB_WIDTH, label: 'Add block',
        onClose: () => {
          if (ctl !== mine) return;
          ctl = null;
          at = null;
          query = '';
          clearTimeout(soon);
          if (d.aim) d.aim(null);
          if (d.previewOff) d.previewOff();
          if (d.onShown) d.onShown(false);
        },
      });
      ctl = mine;
      if (ctl.setActive) ctl.setActive(null);
      if (d.aim) d.aim(c);
      if (d.onShown) d.onShown(true);
      const input = ctl.el.querySelector('.wc-menu-field');
      if (input) { try { input.focus({ preventScroll: true }); } catch (_) { /* gone */ } }
      // A list not read yet shows its skeleton from 500 ms.
      clearTimeout(soon);
      if (!src.flow || !src.pages || (has('agents') && !src.agents)) soon = setTimeout(() => { if (ctl === mine && ctl.open) ctl.updateSub(); }, skeletonMs());
      return true;
    }

    const api = {
      // cell — the empty cell pressed; none — the first free one.
      open(cell) {
        const want = cell && Number.isInteger(cell.x) && Number.isInteger(cell.y) ? { x: cell.x, y: cell.y } : null;
        if (!global.WcUI || !global.WcUI.menu) return false;
        return show(want, 0);
      },
      close() { if (ctl && ctl.open) ctl.close(); },
      get isOpen() { return !!(ctl && ctl.open); },
      // What the lists are drawn from changed (a list read, a folder, a page, a tile): drawn again only when it differs.
      refresh() {
        if (!ctl || !ctl.open) return;
        const was = src;
        const kindsWas = kinds(was).map((k) => k.key).join(',');
        read();
        const next = sigOf();
        if (next === sig) return;
        sig = next;
        if (oneLine(query) || kinds(src).map((k) => k.key).join(',') !== kindsWas) { ctl.update(items()); if (!oneLine(query) && ctl.setActive) ctl.setActive(null); } else ctl.updateSub();
      },
      room,
    };
    return api;
  }

  global.WcBoardAdd = { create };
})(typeof window !== 'undefined' ? window : globalThis);
