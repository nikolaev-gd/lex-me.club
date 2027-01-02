// webchat/wc-places.js — the places of a wide window and their blocks (Gennady 18.12.2026, the canvas
// https://claude.ai/artifact/SG9NEok6JoZqVLVvGhPiUD; docs/spec/20-chat.md, «Главная на компьютере: боковая панель и блоки»).
// The page and the Mac app (one build), the window of 1100 and wider. The engine of the blocks is lex-blocks.js; this file
// owns which place stands on the screen, the layout of each (its store), what each block draws (the modules of the blocks:
// webchat/wc-board-chat.js, wc-board-live.js, wc-board-unit.js, wc-board-section.js, wc-board-doc.js) and what a press, a
// drop and a thing from outside do to the layout.
//
// A place is Main (`today`), «Ждёт тебя» (`wait`), People, Agents, Docs, News and Gennady's own spaces (webchat/wc-spaces.js,
// the key `spaces`). Each holds its own blocks and its own window of Lex (`lex.chat` of its layout: Main and People keep
// different chats). The built-in places start with their main block (People — Messengers, Agents — the agents, Docs — the
// pages, «Ждёт тебя» — its screen); Main and a space of one's own start empty: one quiet line, «Drag a chat here or press
// +». What the layout says is the truth: a block closed never comes back by itself.
//
// A chat pressed in the sidebar and a thing from outside change no place (Gennady 01.01.2027): they stand alone on the plain
// screen of this window (webchat/wc-screens.js; `local` — its layout is nobody's but the window's), which becomes a place of the
// account when a second thing is put beside the first.
//
// What changes a layout, each one write (lex_home_layout_put) and nothing else moving:
//   · «+» at the name of the place — a block on the right, or under one where the columns are three;
//   · a thing carried onto a block: a row of the sidebar, a place of the sidebar (its main block), a row of a list in a
//     block — right, under, or in its place (lex-blocks.js put); a thing that stands here already moves there;
//   · × and «Close the block» — the block goes; a border dragged — the shares; a block pressed — `active`;
//   · a thing from outside (a notification, a link): its block lit when it stands here, else a block on the right
//     (webchat/wc-board-open.js decides where).
// No undo, no versions, no Delete (Gennady 18.12.2026: a block is closed by its ×).
//
// create(deps) — deps:
//   host                 the element the blocks stand in (#wc-today)
//   on()                 the blocks are on the screen (the wide window, the main page)
//   layout               { read(show, key), peek(key), put(body) } — the door of the layouts
//   signals              the channel of the database's signals
//   nameOf(place)        the name of a place ('' — none)
//   first()              the place on the screen at the start, asked when the blocks first come (none — Main)
//   isLocal(place), localLayout(place)  a screen of this window alone, and what stood in it
//   changed(place, layout), closed(place, layout)  the layout of any place read or changed; a block of it closed here
//   mainOf(place)        the main block of a built-in place (People — Messengers …), or null
//   stays(place)         that block is always there: not closed, nothing takes its place (Docs, the calendar)
//   waitRef()            the chat of «Ждёт тебя» while it has no screen of its own (the feed of questions)
//   unit, over, whole, live, chatBlock, tileOf, lists, pickOf, unitDock, pulled — the modules of the blocks (as before)
//   asked(id, spec)      a section opened or carried at a thing inside it (spec.reveal), once its block stands
//   headOf(id, block)    → { name, face } for a block whose content has no head of its own, or null
//   menu(id, anchor)     the menu ⋯ of a block; onLayout(), onPaint(), raised(place, on), refused(place, why)
//   dry()                the carry of the layouts of before is shown, not written (?blocksDry=1, the eye on the owner's account)
(function (global) {
  'use strict';

  const B = () => global.LexBlocks;
  const LISTS = new Set(['messenger', 'pinned', 'agentchats', 'lexchats', 'agents', 'news']);
  const BUILT_IN = ['today', 'wait', 'people', 'agents', 'docs', 'calendar', 'news'];
  // no board of tiles ever stood there: nothing to carry (lex-blocks.js store, born)
  const BORN = ['calendar'];

  function create(deps) {
    const host = deps.host;
    const boards = new Map();   // place → { engine, store }
    const isLocal = (sp) => !!(deps.isLocal && deps.isLocal(sp));
    let place = 'today';
    let begun = false;       // the place of the start was asked (first), or another was put before it
    let active = false;
    let shown = false;

    // ── the paths of the units pressed, written later (a switch of a chat is no change of the layout) ──
    const pathsLater = new Map();
    function writePaths() {
      for (const [sp, m] of pathsLater) {
        const b = boards.get(sp);
        if (!b || !b.store.ready) continue;
        let l = b.store.layout;
        for (const [id, p] of m) {
          const n = B().edit(l, id, (x) => { if (x.chats) return false; if (JSON.stringify(x.path || []) === JSON.stringify(p)) return false; if (p.length) x.path = p; else delete x.path; return true; });
          if (n) l = n;
        }
        pathsLater.delete(sp);
        if (!B().same(l, b.store.layout)) b.store.change(l, 'Opened');
      }
    }
    // What stands «later» (the block picked, a name known) — written only when the window goes to the background or away.
    const writeAll = () => { writePaths(); for (const b of boards.values()) b.store.flushLater(); };
    if (global.document && global.addEventListener) {
      global.document.addEventListener('visibilitychange', () => { if (global.document.visibilityState === 'hidden') writeAll(); });
      global.addEventListener('pagehide', writeAll);
    }

    // The main block of a place, shown when its layout has none (LexBlocks.store home): a built-in place — its own (mainOf);
    // an own space — its first block as this device last saw it (kept by the device, written nowhere).
    const HOME_KEY = (sp) => `lexPlaceHome:${sp}`;
    function homeOf(sp, l) {
      if (isLocal(sp)) return null;
      const m = deps.mainOf ? deps.mainOf(sp, l) : null;
      if (m) return m;
      try { const v = JSON.parse(global.localStorage.getItem(HOME_KEY(sp)) || 'null'); return v && v.id ? v : null; } catch (_) { return null; }
    }
    function keepHome(sp, l) {
      if (isLocal(sp) || (deps.mainOf && deps.mainOf(sp))) return;
      const first = l && Array.isArray(l.blocks) && l.blocks[0] && l.blocks[0][0];
      if (!first || !first.id) return;
      const v = JSON.stringify(Object.assign({}, first, { share: undefined }));
      try { if (global.localStorage.getItem(HOME_KEY(sp)) !== v) global.localStorage.setItem(HOME_KEY(sp), v); } catch (_) { /* full */ }
    }
    // A block can be closed unless it is the main block of its place standing alone (closed, it would come back at once).
    // The main block of Docs and of the calendar never leaves its place: no ×, and what is let go on its middle stands beside it
    // (Gennady 01.01.2027: «я могу добавить ещё несколько… блоков, но один должен быть всегда»; a chat pressed in the list had taken the
    // place of the calendar on his screen «Календарь»).
    const staysIn = (sp, id) => { const m = deps.stays && deps.stays(sp) ? deps.mainOf(sp) : null; return !!m && m.id === id; };
    function canCloseIn(sp, b, l) {
      const all = B().flat(l || (boards.get(sp) && boards.get(sp).store.layout) || { blocks: [] });
      if (b && staysIn(sp, b.id)) return false;
      if (all.length !== 1 || !b || all[0].id !== b.id) return true;
      if (isLocal(sp)) return false;
      const h = homeOf(sp, l);
      return !(h && h.id === b.id);
    }
    const defOf = (sp) => {
      if (isLocal(sp)) return (deps.localLayout && deps.localLayout(sp)) || { v: 1, cols: [], blocks: [], active: null, lex: {} };
      const m = deps.mainOf ? deps.mainOf(sp) : null;
      return { v: 1, cols: [], blocks: m ? [[m]] : [], active: m ? m.id : null, lex: {} };
    };
    // «Ждёт тебя» while it has no screen of its own: the feed of questions, a chat block. A block of the cards of Today a
    // layout may still name (written by an older page, not carried): the section it stands for.
    const AS_SECTION = { day: 'calendar', month: 'calendar', reminders: 'calendar', meeting: 'calendar', shopping: 'shopping' };
    const asShown = (block) => {
      if (!block) return block;
      if (AS_SECTION[block.kind] && !block.ref) return Object.assign({}, block, { kind: 'section', ref: { section: AS_SECTION[block.kind] } });
      // a block of the section Questions (a layout of before) is «Ждёт тебя» — its screen and its pill (QA 19.12.2026: a block
      // Questions with no pill)
      const questions = block.kind === 'section' && block.ref && block.ref.section === 'questions';
      if (!questions && block.kind !== 'wait' && block.kind !== 'waiting' && block.kind !== 'notifications') return block;
      const ref = deps.waitRef ? deps.waitRef() : null;
      return ref ? Object.assign({}, block, { kind: 'wait', chats: [ref] }) : block;
    };

    // What a block draws, first that answers: a section open over it, a block as big as its section, a unit «list + open»,
    // a live chat, a chat block (a still copy), a page or a screen.
    // The mark before the name in the pill of a head that has no face of its own (the canvas of 18.12.2026: every head —
    // a face or a mark 28 and the name): the marks of the sidebar (LexSection.PAGE_MARKS.section, lex-blocks.css).
    function markOf(b) {
      if (!b) return '';
      const kind = b.kind || B().kindOf(b.id);
      if (kind === 'section') return (b.ref && b.ref.section) || '';
      if (kind === 'wait') return 'questions';
      if (kind === 'agents' || kind === 'news') return kind;
      // the lists of chats of one kind as «Agents»: a mark before the name of every one (the main chat, 19.12.2026: «Agents»
      // had the robot, «Agent chats» and «Chats» none — blocks of one kind look alike at rest)
      if (kind === 'agentchats') return 'agents';
      if (kind === 'lexchats') return 'chats';
      if (kind === 'pinned') return 'pin';
      if (kind === 'pages' || kind === 'doc') return 'docs';
      if (B().isChat(b)) {
        const q = deps.waitRef ? deps.waitRef() : null;
        const c = (b.chats && b.chats[0]) || b.ref;
        if (q && c && c.chatKey === q.chatKey) return 'questions';
      }
      return '';
    }
    function render(sp, id, dims, block0) {
      const block = asShown(block0);
      try {
        if (block && block.ref && block.ref.folder && deps.lists && deps.lists.gone && deps.lists.gone(block.ref.folder)) return null;
        if (id === B().CORNER) return deps.live && lexAsked(sp) ? deps.live(id, dims, block) : null;
        const over = deps.over ? deps.over(id, dims, block) : null;
        if (over) return over;
        const whole = deps.whole ? deps.whole(id, dims) : null;
        if (whole) return whole;
        const unit = deps.unit ? deps.unit(id, dims, block) : null;
        if (unit) return unit;
        const live = deps.live ? deps.live(id, dims, block) : null;
        if (live) return live;
        if (B().isChat(block)) return deps.chatBlock ? deps.chatBlock(block, dims) : null;
        const kind = block.kind || B().kindOf(id);
        if (LISTS.has(id) || kind === 'folder') return deps.lists ? deps.lists.block(kind === 'folder' ? 'folder' : id, id, dims, { picked: deps.pickOf ? deps.pickOf(id) : null, ref: block.ref }) : null;
        if (['doc', 'pages', 'entity', 'section'].includes(kind)) return deps.tileOf ? deps.tileOf(kind, id, dims, block) : null;
      } catch (e) { console.warn('[places] block:', id, e && e.message); }
      return null;
    }

    // The window of Lex of a screen made in this window is loaded when its button is first pressed (the page kept ready ahead takes
    // it, wc-board-live.js): a chat pressed in the list loads that chat alone, not a second page beside it. The other places have it
    // ready from the start, as before.
    const lexLate = new Set();
    function lexAsked(sp) {
      if (!lexLate.has(sp)) return true;
      const b = boards.get(sp);
      if (!b || !b.engine.lexUp) return false;
      lexLate.delete(sp);
      return true;
    }
    function boardOf(sp) {
      if (boards.has(sp)) return boards.get(sp);
      if (!B()) return null;
      if (isLocal(sp)) lexLate.add(sp);
      const engine = B().create({
        rowSel: '[data-board-row], [data-board-pull], .lex-section-row[data-board-open]:not(.lex-board-chat-peek *)',
        render: (id, dims, block) => render(sp, id, dims, block),
        headOf: (id, block) => (deps.headOf ? deps.headOf(id, asShown(block)) : null),
        listy: (block) => block.kind !== 'chat' && block.kind !== 'wait' && block.kind !== 'doc' && block.kind !== 'entity',
        menu: (id, anchor) => { if (deps.menu) deps.menu(id, anchor); },
        close: (id) => { closeBlock(sp, id); },
        // a border moved — a change; the block picked (no label) — written later
        change: (l, label) => { record(sp, l, label, !label); },
        drop: (spec, target, zone) => { dropInto(sp, spec, target, zone).catch((e) => console.warn('[places] drop:', e && e.message)); },
        ghostOf: (spec, node) => (deps.ghostOf ? deps.ghostOf(spec, node) : null),
        markOf: (b) => markOf(asShown(b)),
        canClose: (b, l) => canCloseIn(sp, b, l),
        stays: (id) => staysIn(sp, id),
        hasMenu: (b) => (deps.hasMenu ? deps.hasMenu(b.id, sp) : true),
        rowsAgain: () => { if (sp === place && isOn()) engine.refresh(); },
        carrying: (on) => { if (deps.carrying) deps.carrying(on); },
        lex: {
          shown: () => sp === place && isOn(),
          block: () => B().blockOf(store.layout, B().CORNER),
          raised: (on) => { if (deps.raised) deps.raised(sp, on); },
        },
      });
      const store = B().store({
        place: sp, def: defOf(sp), signals: deps.signals,
        home: (l) => homeOf(sp, l),
        local: () => isLocal(sp),
        born: BORN.includes(sp),
        dry: () => !!(deps.dry && deps.dry()),
        read: (show, key) => (deps.layout ? deps.layout.read(show, key) : Promise.resolve()),
        peek: (key) => (deps.layout && deps.layout.peek ? deps.layout.peek(key) : Promise.resolve(null)),
        put: (body) => (deps.layout ? deps.layout.put(body) : Promise.resolve(null)),
        refused: (why) => { if (deps.refused) deps.refused(sp, why); },
        onLayout: (l) => {
          keepHome(sp, l);
          engine.setLayout(l);
          if (deps.changed) deps.changed(sp, l);
          if (sp !== place) return;
          listsFollow(l);
          sweep();
          if (deps.onLayout) deps.onLayout();
        },
        onReady: () => {
          keepHome(sp, store.layout);
          engine.setLocked(false);
          if (sp === place && isOn()) paint();
          engine.setLayout(store.layout, true);
          if (deps.changed) deps.changed(sp, store.layout);
          if (sp !== place) return;
          listsFollow(store.layout);
          sweep();
          if (deps.onLayout) deps.onLayout();
          if (deps.onPaint) deps.onPaint();
        },
      });
      engine.setLocked(!store.ready);
      if (store.ready) engine.setLayout(store.layout, true);
      const b = { engine, store };
      boards.set(sp, b);
      return b;
    }
    const isOn = () => active && (!deps.on || deps.on());
    const now = () => boardOf(place);
    function listsFollow(l) {
      if (!deps.lists || !isOn()) return;
      deps.lists.setActive(B().flat(l).some((b) => LISTS.has(b.id) || b.kind === 'folder' || b.kind === 'messenger'));
    }

    // One change of a layout: written, drawn. No undo.
    // later — no act on the layout (the block picked, a name known): written with the next change or when the window hides.
    function record(sp, next, label, later) {
      const b = boards.get(sp);
      if (!b || !next) return false;
      // The paths pressed since the last write go with this change (one write, not a second one at the idle of the paths).
      if (!later && pathsLater.has(sp)) {
        for (const [id, p] of pathsLater.get(sp)) {
          const n = B().edit(next, id, (x) => { if (x.chats || JSON.stringify(x.path || []) === JSON.stringify(p)) return false; if (p.length) x.path = p; else delete x.path; return true; });
          if (n) next = n;
        }
        pathsLater.delete(sp);
      }
      if (!b.store.change(next, label || '', later ? { later: true } : null)) { b.engine.setLayout(b.store.layout); return false; }
      return true;
    }
    function closeBlock(sp, id) {
      const b = boards.get(sp);
      if (!b) return false;
      const n = B().close(b.store.layout, id);
      if (!n || !record(sp, n, 'Closed a block')) return false;
      if (deps.closed) deps.closed(sp, b.store.layout);
      return true;
    }
    // The main block of a place carried onto a block: People → Messengers, a space of one's own → its first block, Main →
    // its first block (none — nothing).
    async function placeBlock(key) {
      const m = deps.mainOf ? deps.mainOf(key) : null;
      if (m && key !== 'today') return m;
      const b = boardOf(key);
      if (!b) return null;
      if (!b.store.ready) await b.store.load().catch(() => null);
      const first = B().flat(b.store.layout)[0];
      return first ? JSON.parse(JSON.stringify(first)) : null;
    }
    // A thing let go over a block (zone right / bottom / center) or over an empty place.
    async function dropInto(sp, spec, target, zone) {
      const b = boards.get(sp);
      if (!b || !spec) return false;
      let block = null;
      if (spec.place) {
        if (spec.place === sp) return false;
        block = await placeBlock(spec.place);
      } else block = B().pullBlock(spec);
      if (!block) return false;
      delete block.share;
      let l = B().leaving(b.store.layout, spec.pull || spec);
      // The thing stands here already: it moves (its block goes from where it stood); let go on itself — it is lit.
      const there = B().flat(l).find((x) => B().descOf(x).some((k) => B().descOf(block).includes(k)) || x.id === block.id);
      if (there) {
        if (there.id === target) { b.engine.light(there.id); ask(sp, there.id, spec); return true; }
        block = JSON.parse(JSON.stringify(there));
        delete block.share;
        const left = B().close(l, there.id);
        if (!left) return false;
        l = left;
        if (!B().where(l, target)) { target = null; zone = l.blocks.length ? 'right' : 'empty'; if (zone === 'right') target = B().flat(l).slice(-1)[0].id; }
      }
      // pulled by the head of a unit's column: that unit goes to the level above
      const from = spec.pull && spec.pull.from && spec.pull.from.id ? spec.pull.from : spec.from && spec.from.id ? spec.from : null;
      if (from && Array.isArray(from.path)) l = B().withPath(l, from.id, from.path);
      const next = B().put(l, block, target, zone);
      if (!next) return false;
      if (B().isChat(block) && deps.pulled) deps.pulled(sp, block.id, true, spec);
      if (from && typeof from.leave === 'function') { try { from.leave(); } catch (_) { /* gone */ } }
      if (!record(sp, next, 'Put a block')) { if (B().isChat(block) && deps.pulled) deps.pulled(sp, block.id, false, spec); return false; }
      b.engine.light(block.id);
      ask(sp, block.id, spec);
      return true;
    }
    // What is asked for inside a section goes to its block every time, the one that stood already too.
    const ask = (sp, id, spec) => { if (spec.reveal && sp === place && deps.asked) deps.asked(id, spec); };
    const this_setPath = (id, path) => {
      if (!pathsLater.has(place)) pathsLater.set(place, new Map());
      pathsLater.get(place).set(id, B().cleanPath(path));
    };
    // A press of the sidebar, its menu, a thing from outside: here (the block picked), right, below. → the id of its block.
    // A press is no carry (28.12.2026, Gennady: «секунды 3-4 она ждёт, потом загружается остальное… скроллить ничего
    // нельзя»): its chat is live at once and takes the cursor (`loud`, wc-board-chat.js pulled). Until then it went as a tile
    // let go by the hand and its chat was not even asked for until the mouse, the wheel and the keys had rested for 1.5 s —
    // his own scroll put it off. byHand — a row let go over the blocks (dropChat): that one lands (land).
    function open(spec, how, byHand) {
      const b = now();
      if (!b || !b.store.ready || !isOn() || !spec) return null;
      const there = B().standingOf(b.store.layout, spec);
      if (there) { b.engine.light(there.id); ask(place, there.id, spec); return there.id; }
      // A press of the sidebar into a list that holds that chat (Messengers, a folder, Agents): it opens inside the list, as
      // a press on its row there — the list stays (Claude opens a chat in the pane in use, never over its list).
      const act = b.store.layout.active;
      const dk = !how && spec.ref && act && deps.unitDock ? deps.unitDock(act, spec.ref) : null;
      if (dk) {
        try { dk.go(); } catch (e) { console.warn('[places] open in a list:', e && e.message); }
        if (dk.path) this_setPath(act, dk.path);
        b.engine.activate(act);
        return act;
      }
      const block = spec.block ? JSON.parse(JSON.stringify(spec.block)) : B().pullBlock(spec);
      if (!block) return null;
      const l = b.store.layout;
      const next = how === 'right' ? B().openRight(l, block) : how === 'below' ? B().openBelow(l, block) : B().openHere(l, block);
      if (!next) return null;
      if (B().isChat(block) && deps.pulled) deps.pulled(place, block.id, true, Object.assign({}, spec, { loud: !byHand }));
      if (!record(place, next, how === 'right' ? 'Opened on the right' : how === 'below' ? 'Opened below' : 'Opened')) return null;
      if (how) b.engine.light(block.id);
      ask(place, block.id, spec);
      return block.id;
    }

    // The one thing on a screen of this window: pressed in the sidebar or come from outside, live at once (as `open`), nothing
    // beside it; what stood there before gives its place. → the id of its block.
    function openAlone(sp, spec) {
      const b = isLocal(sp) ? boardOf(sp) : null;
      const block = b && spec ? (spec.block ? JSON.parse(JSON.stringify(spec.block)) : B().pullBlock(spec)) : null;
      if (!block) return null;
      const l = b.store.layout;
      const there = B().flat(l).length === 1 ? B().standingOf(l, spec.block ? { block } : spec) : null;
      const id = there ? there.id : block.id;
      if (!there) {
        if (B().isChat(block) && deps.pulled) deps.pulled(sp, block.id, true, Object.assign({}, spec, { loud: true }));
        if (!record(sp, B().clean({ v: 1, blocks: [[block]], active: block.id, lex: l.lex }), 'Opened')) return null;
      }
      if (sp !== place) setSpace(sp);
      if (there) b.engine.light(id);
      ask(sp, id, spec);
      return id;
    }
    // «+» at the name of the place: the thing on the right, three columns — under a block that stands alone in its column. → the id
    // of its block; 'full' — no room.
    function add(spec) {
      const b = now();
      if (!b || !b.store.ready || !isOn() || !spec) return null;
      const l = b.store.layout;
      const one = l.blocks.length >= B().MAX_COLS ? [...l.blocks].reverse().find((c) => c.length < B().MAX_ROWS) : null;
      if (l.blocks.length >= B().MAX_COLS && !one && !B().standingOf(l, spec)) return 'full';
      if (!one) return open(spec, 'right');
      b.engine.activate(one[0].id);
      return open(spec, 'below');
    }

    // The blocks of folders the server says are deleted leave the layouts (their window could not, or another did it).
    const SWEEP_MS = 3000;
    let sweeping = false;
    const ghost = (x) => !!(x.ref && x.ref.folder && deps.lists && deps.lists.deleted && deps.lists.deleted(x.ref.folder));
    function sweep() {
      const b = boards.get(place);
      if (sweeping || !b || !b.store.ready || !B().flat(b.store.layout).some(ghost)) return;
      sweeping = true;
      setTimeout(() => {
        sweeping = false;
        if (b.engine.busy) { sweep(); return; }
        let l = b.store.layout;
        for (const x of B().flat(l).filter(ghost)) l = B().close(l, x.id) || l;
        record(place, l, 'Removed a folder');
      }, SWEEP_MS);
    }
    function dropTiles(match) {
      for (const [sp, b] of boards) {
        if (!b.store.ready) continue;
        let l = b.store.layout;
        for (const x of B().flat(l).filter(match)) l = B().close(l, x.id) || l;
        if (!B().same(l, b.store.layout)) record(sp, l, 'Removed a folder');
      }
      return () => {};
    }

    // ── the place on the screen ──
    // Silence 500 ms while nothing is known (no copy of the layout), then the skeleton of a block (В6, «Загрузка»).
    let skel = null;
    let skelTimer = 0;
    function paint() {
      const b = now();
      if (!isOn() || !b) {
        host.hidden = true;
        if (deps.lists) deps.lists.setActive(false);
        if (shown) { shown = false; if (deps.onShown) deps.onShown(false); }
        return;
      }
      if (b.engine.el.parentNode !== host) host.replaceChildren(b.engine.el);
      host.hidden = false;
      if (!b.store.ready) {
        if (!skelTimer && !skel) skelTimer = setTimeout(() => { skelTimer = 0; if (!b.store.ready && isOn()) putSkeleton(b); }, 500);
        b.store.load().catch(() => null);
      } else {
        clearTimeout(skelTimer); skelTimer = 0;
        if (skel) { const s = skel; skel = null; s.remove(); }
        b.engine.refresh(false);
        listsFollow(b.store.layout);
      }
      if (!shown) { shown = true; if (deps.onShown) deps.onShown(true); }
      if (deps.onPaint) deps.onPaint();
    }
    function putSkeleton(b) {
      const K = global.LexSkeleton;
      skel = document.createElement('div');
      skel.className = 'lex-blocks-skeleton';
      skel.setAttribute('aria-busy', 'true');
      const bubbles = document.createElement('div');
      bubbles.className = 'lex-blocks-skeleton-feed';
      for (const w of [320, 220, 420, 180]) {
        const s = K && K.bar ? K.bar(w, 30) : document.createElement('div');
        if (!(K && K.bar)) { s.className = 'lex-skel'; s.style.width = `${w}px`; s.style.height = '30px'; }
        bubbles.appendChild(s);
      }
      skel.appendChild(bubbles);
      b.engine.el.appendChild(skel);
    }

    function setSpace(id) {
      const next = id && (!deps.nameOf || deps.nameOf(id) || BUILT_IN.includes(id) || isLocal(id)) ? String(id) : 'today';
      begun = true;
      if (next === place) return false;
      if (pathsLater.size) writePaths();
      const was = boards.get(place);
      if (was) { was.store.unwatch(); if (was.engine.lexUp) was.engine.raiseLex(false, true); }
      place = next;
      clearTimeout(skelTimer); skelTimer = 0;
      if (skel) { skel.remove(); skel = null; }
      const b = boardOf(place);
      if (active && b) { b.store.watch(); b.store.load().catch(() => null); }
      paint();
      return true;
    }

    return {
      // the blocks are on the screen or not (the wide window, the main page)
      setActive(on) {
        on = !!on;
        if (active === on) { if (on) paint(); return; }
        active = on;
        if (on && !begun) { begun = true; place = (deps.first && deps.first()) || place; }
        const b = boardOf(place);
        if (on) { if (b) { b.store.watch(); b.store.load().catch(() => null); } } else if (b) { b.store.unwatch(); if (b.engine.lexUp) b.engine.raiseLex(false, true); }
        paint();
      },
      get shown() { return shown; },
      get layout() { return 'board'; },
      refresh() { const b = boards.get(place); if (b && isOn() && b.store.ready) b.engine.refresh(); },
      // (sp — another place than the one on the screen: a chat goes on there and says its key after it was left)
      block(id, sp) { const b = boards.get(sp || place); return b ? B().blockOf(b.store.layout, id) : null; },
      tiles() { const b = boards.get(place); return b ? B().flat(b.store.layout).map((x) => JSON.parse(JSON.stringify(asShown(x)))) : []; },
      chatBlocks() { return this.tiles().filter(B().isChat); },
      removeBlock(id) { return closeBlock(place, id); },
      unmerge(id) {
        const b = boards.get(place);
        const x = b ? B().blockOf(b.store.layout, id) : null;
        if (!x || !B().isChat(x) || x.chats.length < 2) return false;
        let l = B().edit(b.store.layout, id, (y) => { y.chats = y.chats.slice(0, 1); });
        for (const c of x.chats.slice(1)) { const n = B().openRight(l, { id: B().newId('c'), kind: 'chat', chats: [c] }); if (n) l = n; }
        return record(place, l, 'Unmerged chats');
      },
      // a press of the sidebar and the menu of its row: in the block picked, on the right, below
      open,
      openHere: (spec) => open(spec, null),
      openRight: (spec) => open(spec, 'right'),
      openBelow: (spec) => open(spec, 'below'),
      // what comes from outside and stands nowhere here: a block on the right (wc-board-open.js)
      placeNew(pull) { return open(pull, 'right'); },
      openAsBlock(fromId, pull) { return !!open(pull, 'right'); },
      // a row of the sidebar carried: the engine of the place on the screen takes the press
      press(e, spec, src) { const b = boards.get(place); return !!(b && isOn() && b.store.ready && b.engine.press(e, spec, src)); },
      carry(e, spec) { const b = boards.get(place); return !!(b && isOn() && b.engine.press(e, spec, null, { now: true })); },
      dropChat(ref) { return !!open({ ref }, 'right', true); },
      light(id) { const b = boards.get(place); return !!(b && isOn() && b.engine.light(id)); },
      showTile(id) { return this.light(id); },
      activate(id) { const b = boards.get(place); return !!(b && isOn() && b.engine.activate(id)); },
      get active() { const b = boards.get(place); return b ? b.engine.active : null; },
      get focused() { return null; },
      get busy() { const b = boards.get(place); return !!(b && b.engine.busy); },
      unfocus() { const b = boards.get(place); return !!(b && b.engine.unfocus()); },
      get lexUp() { const b = boards.get(place); return !!(b && b.engine.lexUp); },
      raiseLex(on) { const b = boards.get(place); return !!(b && isOn() && b.engine.raiseLex(on)); },
      swapLex() { const b = boards.get(place); return !!(b && b.engine.swapLex()); },
      lexAnswered(sp) { const b = boards.get(sp || place); return !!(b && b.engine.lexAnswered()); },
      // what a block holds (the modules of the blocks keep it in the layout)
      setTileRef(id, ref) { const b = boards.get(place); const n = b && ref ? B().edit(b.store.layout, id, (x) => { x.ref = Object.assign({}, x.ref || {}, ref); }) : null; return !!(n && record(place, n, 'Picked a page')); },
      rekeyChat(id, fromKey, ref, label, sp) {
        const b = boards.get(sp || place);
        const r = B().chatRef(ref);
        if (!b || !r) return false;
        const n = B().edit(b.store.layout, id, (x) => {
          if (!Array.isArray(x.chats)) return false;
          const i = x.chats.findIndex((c) => B().refKey(c) === fromKey);
          if (i < 0) return false;
          if (x.chats.some((c) => B().refKey(c) === B().refKey(r))) x.chats.splice(i, 1); else x.chats[i] = r;
          return x.chats.length > 0;
        });
        return !!(n && record(sp || place, n, label || 'Opened'));
      },
      setCornerChat(id, ref, label, sp) {
        const b = boards.get(sp || place);
        if (!b) return false;
        const r = ref ? B().chatRef(ref) : null;
        if (ref && !r) return false;
        const n = B().edit(b.store.layout, B().CORNER, (x) => { if (r) x.chat = r; else delete x.chat; });
        return n ? record(sp || place, n, label || 'Opened', !label) : true;
      },
      // The name of a chat known (written later: no act on the layout). anew — over the name kept too: a chat of Lex is renamed with
      // its row (wc-board-chat.js nameTile); without it only a chat with no name yet takes one.
      retitleChat(id, key, title, anew) {
        const b = boards.get(place);
        const name = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (!b || !name || name === 'Chat') return false;
        const n = B().edit(b.store.layout, id, (x) => { const c = Array.isArray(x.chats) ? x.chats.find((y) => B().refKey(y) === key) : null; if (!c || (!anew && c.title && c.title !== 'Chat')) return false; c.title = name; return true; });
        return !!(n && record(place, n, 'Opened', true));
      },
      setTilePath(id, path) {
        const b = boards.get(place);
        if (!b || !B().blockOf(b.store.layout, id)) return false;
        if (!pathsLater.has(place)) pathsLater.set(place, new Map());
        pathsLater.get(place).set(id, B().cleanPath(path));
        return true;
      },
      writePaths,
      setTileSplit(id, split) { const b = boards.get(place); const v = B().cleanSplit(split); const n = b ? B().edit(b.store.layout, id, (x) => { if (v) x.split = v; else delete x.split; }) : null; return n ? record(place, n, 'Column width') : true; },
      setTileHide(id, on) { const b = boards.get(place); const n = b ? B().edit(b.store.layout, id, (x) => { if (on) x.hide = true; else delete x.hide; }) : null; return n ? record(place, n, on ? 'Hide list' : 'Show list') : true; },
      get ready() { const b = boards.get(place); return !!(isOn() && b && b.store.ready && !b.engine.busy); },
      knows(sp) { const b = boards.get(sp); return !!(b && b.store.ready); },
      knowSpace(sp) {
        const b = sp ? boardOf(sp) : null;
        if (!b) return Promise.resolve(false);
        if (b.store.ready) return Promise.resolve(true);
        return Promise.resolve(b.store.load()).then(() => !!b.store.ready, () => false);
      },
      isList(id) { const b = boards.get(place); const x = b ? B().blockOf(b.store.layout, id) : null; return LISTS.has(id) || (!!x && x.kind === 'folder'); },
      paneOf(id, dims, block) {
        const kind = B().kindOf(id) === 'folder' ? 'folder' : id;
        if ((!LISTS.has(id) && kind !== 'folder') || !deps.lists || !deps.lists.wide(kind, dims)) return null;
        return deps.lists.pane(kind, id, dims, { picked: deps.pickOf ? deps.pickOf(id) : null, ref: block && block.ref });
      },
      dropTiles,
      sweep,
      // ── the places ──
      get space() { return place; },
      get spaceName() { return (deps.nameOf && deps.nameOf(place)) || 'Main'; },
      setSpace,
      openAlone,
      add,
      // a screen of this window is a place of the account from now on: its layout is written
      adopt(sp) { const b = boards.get(sp); return b ? b.store.adopt() : null; },
      // a screen that is gone: nothing of it is kept but what its chats hold (they fall asleep by themselves)
      forget(sp) { if (sp !== place) boards.delete(sp); },
      placeBlock,
      canClose(id) { const b = boards.get(place); return !b || canCloseIn(place, B().blockOf(b.store.layout, id), b.store.layout); },
      engineOf(sp) { const b = boards.get(sp || place); return b ? b.engine : null; },
      layoutOf(sp) { const b = boards.get(sp || place); return b ? b.store.layout : null; },
    };
  }

  global.WcPlaces = { create, BUILT_IN, LISTS };
})(typeof window !== 'undefined' ? window : globalThis);
