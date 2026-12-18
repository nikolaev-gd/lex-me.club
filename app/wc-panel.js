// webchat/wc-panel.js — the sidebar of a wide window, as the sidebar of Claude (Gennady 18.12.2026, the canvas
// https://claude.ai/artifact/SG9NEok6JoZqVLVvGhPiUD; docs/spec/20-chat.md, «Боковая панель»; ios/Lex/STANDARD.md, «Боковая
// панель»). The page and the Mac app, the window of 1100 and wider (a narrower one keeps the drawer, wc-sidebar.js).
//
// From the top: the places (rows 44, radius 10, a mark 20 by a line 2 in --fg-faint, the word 15/600 --fg-muted; the place
// on the screen --bg-active and --fg; a yellow dot 8 at the right when something waits there) — Main, «Ждёт тебя», People,
// Agents, Docs, then, 8 lower, Gennady's own spaces in their order and «New space»; the label «All» (В7.58); the list of
// every chat — the feed of the drawer (lex-flow.js, its first row is the search, В7.147; the density of the drawer, В7.34:
// a row 60, a face 40; the chats of the agents with the agent's face, a square 40 with the radius 10, as in Agents). At the
// bottom, fixed, «Settings» with the gear, the list fading 24 over it. No Top up anywhere in it (Settings has it).
//
// The ground of the window, no line. 320 wide by default, dragged by its edge 240–480 (a handle 8), a double click — 320.
// This device keeps it (localStorage `lexSidebar` = { open, width }; the first start reads `lexRailPinned` of the rail of
// before once and removes it). The button of the sidebar (a plate 32, radius 8, a zone 44; at 8 from the left on the page,
// right of the three lights in the Mac app) folds it and pins it. Folded: the button or the left edge of the window (8,
// under the bar) slides it out over the blocks after 150 ms (Firefox's peek: only while the cursor is still there) — the
// ground --bg-surface, the radius 0 12 12 0, --shadow-lg, a line of --line but on the left, 180 ms cubic-bezier(.2,0,0,1),
// at once with less motion; the cursor gone — it goes after 350 ms; it does not go while a menu of it is open or a thing
// is carried; a press on the button pins it.
//
// A place: a press shows it; held and moved 6 px — carried onto a block (its main block stands there, wc-places.js); ⋯ under
// the mouse and the right click — its menu (Rename; Delete for an own space, Hide for a built in one; the row «New space»
// has «Show …» for each place hidden). A row of All: a press opens its chat in the block picked; moved 6 px — carried onto
// a block; its menu is the menu of its chat with «Open on the right» and «Open below» (lex-chat-menu.js extra).
//
// create(deps) — deps:
//   root, toggle, edge       #wc-panel, the button of the sidebar, the left edge of the window (8, under the bar)
//   on()                     the window is wide (the sidebar stands, not the drawer)
//   places()                 [{ key, name, mark (paths), own, dot }] in their order
//   current()                the key of the place on the screen
//   onPlace(key), onSettings(), onNewSpace(), placeMenu(key, anchor, items?) — what the rows do
//   press(e, spec, src)      a press that may carry a thing onto a block (wc-places.js press) → true when taken
//   specOf(row)              what a row of All carries ({ ref } …), or null
//   openRow(spec, row)       a press on a row of All: in the block picked → true when it opened there
//   menuOpen()               a menu of the page is open (the sidebar does not go meanwhile)
//   carrying()               a thing is carried now
//   onState({ open, width, peek })  the sidebar changed (the page lays its blocks right of it)
// gives: el, allHost (the feed of All goes in), scroller, paint(), state, setOpen(on), toggle(), peek(on)
(function (global) {
  'use strict';

  const KEY = 'lexSidebar';
  const OLD_KEY = 'lexRailPinned';
  const W_DEF = 320;
  const W_MIN = 240;
  const W_MAX = 480;
  const PEEK_IN_MS = 150;
  const PEEK_OUT_MS = 350;
  const EDGE = 8;
  const BAR = 52;
  const MORE_D = ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'];
  const GEAR = ['M10.08 4.34 L11.01 2.45 L12.99 2.45 L13.92 4.34 L16.06 5.22 L18.05 4.55 L19.45 5.95 L18.78 7.94 L19.66 10.08 L21.55 11.01 L21.55 12.99 L19.66 13.92 L18.78 16.06 L19.45 18.05 L18.05 19.45 L16.06 18.78 L13.92 19.66 L12.99 21.55 L11.01 21.55 L10.08 19.66 L7.94 18.78 L5.95 19.45 L4.55 18.05 L5.22 16.06 L4.34 13.92 L2.45 12.99 L2.45 11.01 L4.34 10.08 L5.22 7.94 L4.55 5.95 L5.95 4.55 L7.94 5.22 Z', 'M8.9 12a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0'];

  // The state this device keeps: { open, width }. The rail of before kept only «pinned» (`lexRailPinned` '1' / '0'):
  // read once, as the sidebar open or folded, and removed.
  function readState() {
    let st = null;
    try { st = JSON.parse(global.localStorage.getItem(KEY) || 'null'); } catch (_) { st = null; }
    let old = null;
    try { old = global.localStorage.getItem(OLD_KEY); } catch (_) { old = null; }
    if (old != null) { try { global.localStorage.removeItem(OLD_KEY); } catch (_) { /* this start only */ } }
    if (!st || typeof st !== 'object') st = { open: old == null ? true : old !== '0', width: W_DEF };
    const w = Math.round(Number(st.width));
    return { open: st.open !== false, width: Number.isFinite(w) ? Math.max(W_MIN, Math.min(W_MAX, w)) : W_DEF };
  }
  function writeState(st) {
    try { global.localStorage.setItem(KEY, JSON.stringify({ open: !!st.open, width: st.width })); } catch (_) { /* this start only */ }
  }

  function create(deps) {
    const S = global.LexSection;
    const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    const root = deps.root;
    const state = readState();
    let peek = false;
    let peekTimer = 0;
    let resizing = false;

    root.classList.add('wc-panel');
    root.setAttribute('aria-label', 'Sidebar');
    const scroller = make('div', 'wc-panel-scroll');
    const placesBox = make('div', 'wc-panel-places');
    const allLabel = make('div', 'wc-panel-label', 'All');
    const allHost = make('div', 'wc-panel-all');
    scroller.append(placesBox, allLabel, allHost);
    const foot = make('div', 'wc-panel-foot');
    const settings = row('is-settings', GEAR, 'Settings', () => { dropPeek(); if (deps.onSettings) deps.onSettings(); });
    foot.appendChild(settings);
    const handle = make('div', 'wc-panel-handle');
    handle.title = 'Drag to resize · double-click to reset';
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.appendChild(make('i'));
    root.replaceChildren(scroller, foot, handle);

    function row(cls, paths, word, onClick) {
      const b = make('button', `wc-panel-row ${cls || ''}`.trim());
      b.type = 'button';
      const ic = make('span', 'wc-panel-mark');
      ic.appendChild(S.markSvg(paths, 20, 2));
      b.append(ic, make('span', 'wc-panel-word', word));
      b.addEventListener('click', (e) => { if (e.defaultPrevented) return; onClick(e); });
      return b;
    }
    function moreOf(open) {
      const m = make('span', 'wc-panel-more');
      m.setAttribute('role', 'button');
      m.setAttribute('aria-label', 'Menu');
      m.title = 'Menu';
      m.appendChild(S.markSvg(MORE_D, 18, 2.6));
      m.addEventListener('pointerdown', (e) => e.stopPropagation());
      m.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); open(m); });
      return m;
    }

    // ── the places ──
    // Drawn again only when what it shows changed (the places, the one on the screen, the dots): a drawing of the page
    // that changes nothing here puts no row anew (the motion check: no rerender of the rows).
    let drawnSig = '';
    function paint() {
      const list = deps.places ? deps.places() : [];
      const cur = deps.current ? deps.current() : null;
      const sig = JSON.stringify([cur, list.map((p) => [p.key, p.name, !!p.own, !!p.dot, p.mark])]);
      if (sig === drawnSig) return;
      drawnSig = sig;
      const rows = [];
      let ownStarted = false;
      for (const p of list) {
        if (p.own && !ownStarted) { ownStarted = true; rows.push(make('div', 'wc-panel-gap')); }
        const b = row(`is-place${p.own ? ' is-own' : ''}${p.key === cur ? ' is-active' : ''}`, p.mark, p.name || 'Space', () => {
          dropPeek();
          if (deps.onPlace) deps.onPlace(p.key);
        });
        b.dataset.place = p.key;
        if (p.key === cur) b.setAttribute('aria-current', 'page');
        if (p.dot) { const d = make('span', 'wc-panel-dot'); d.setAttribute('aria-label', 'Something waits'); b.appendChild(d); }
        b.appendChild(moreOf((anchor) => openMenu(p.key, anchor)));
        b.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu(p.key, b); });
        // held and moved: the place onto a block (its main block)
        b.addEventListener('pointerdown', (e) => { if (!e.button && deps.press) deps.press(e, { place: p.key }, b); });
        rows.push(b);
      }
      if (!ownStarted) rows.push(make('div', 'wc-panel-gap'));
      const nw = row('is-place is-new', S.PAGE_MARKS.plus, 'New space', () => { dropPeek(); if (deps.onNewSpace) deps.onNewSpace(); });
      nw.appendChild(moreOf((anchor) => openMenu('__new__', anchor)));
      nw.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu('__new__', nw); });
      rows.push(nw);
      placesBox.replaceChildren(...rows);
    }
    let menuUp = false;
    function openMenu(key, anchor) {
      if (!deps.placeMenu) return;
      menuUp = true;
      const done = () => { menuUp = false; if (peek && !root.matches(':hover')) peekOut(); };
      deps.placeMenu(key, anchor, done);
    }

    // ── the rows of All: a press opens in the block picked; held and moved — carried onto a block ──
    // (a row the page cannot read stays the row's own: its failure is told, never a silent fall to another way of opening)
    const specOf = (r) => { try { return deps.specOf ? deps.specOf(r) : null; } catch (err) { console.warn('[panel] row:', err && err.message); return null; } };
    allHost.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      const r = e.target.closest && e.target.closest('[data-flow-key]');
      if (!r || !allHost.contains(r) || e.target.closest('input, textarea, .lex-section-more, .lex-flow-row-more')) return;
      const spec = specOf(r);
      if (spec && deps.press) deps.press(e, spec, r);
    }, true);
    allHost.addEventListener('click', (e) => {
      const r = e.target.closest && e.target.closest('[data-flow-key]');
      if (!r || !allHost.contains(r) || e.target.closest('input, textarea, .lex-section-more, .lex-flow-row-more')) return;
      const spec = specOf(r);
      if (spec && deps.openRow && deps.openRow(spec, r)) { e.preventDefault(); e.stopPropagation(); dropPeek(); }
    }, true);

    // ── open, folded, slid out ──
    function apply() {
      const on = !!(deps.on && deps.on());
      root.hidden = !on;
      root.classList.toggle('is-folded', on && !state.open);
      root.classList.toggle('is-peek', on && !state.open && peek);
      root.style.width = `${state.width}px`;
      if (deps.toggle) {
        deps.toggle.hidden = !on;
        deps.toggle.classList.toggle('is-on', on && state.open);
        deps.toggle.setAttribute('aria-pressed', String(on && state.open));
        const t = state.open ? 'Hide the sidebar' : 'Show the sidebar · click to pin';
        deps.toggle.title = t;
        deps.toggle.setAttribute('aria-label', t);
      }
      if (deps.edge) deps.edge.hidden = !on || state.open;
      if (deps.onState) deps.onState({ open: on && state.open, width: state.width, peek: on && !state.open && peek });
    }
    function setOpen(on) {
      state.open = !!on;
      peek = false;
      clearTimeout(peekTimer);
      writeState(state);
      apply();
    }
    function peekIn() {
      if (state.open || !(deps.on && deps.on())) return;
      clearTimeout(peekTimer);
      if (peek) return;
      peekTimer = setTimeout(() => { peek = true; apply(); }, PEEK_IN_MS);
    }
    function peekOut() {
      clearTimeout(peekTimer);
      if (!peek) return;
      if (resizing || menuUp || (deps.menuOpen && deps.menuOpen()) || (deps.carrying && deps.carrying())) return;
      peekTimer = setTimeout(() => {
        if (resizing || menuUp || (deps.menuOpen && deps.menuOpen()) || (deps.carrying && deps.carrying()) || root.matches(':hover')) return;
        peek = false;
        apply();
      }, PEEK_OUT_MS);
    }
    function dropPeek() {
      if (!peek) return;
      clearTimeout(peekTimer);
      peek = false;
      apply();
    }
    if (deps.toggle) {
      deps.toggle.addEventListener('click', () => setOpen(!state.open));
      deps.toggle.addEventListener('mouseenter', peekIn);
      deps.toggle.addEventListener('mouseleave', peekOut);
    }
    if (deps.edge) {
      deps.edge.addEventListener('mouseenter', peekIn);
      deps.edge.addEventListener('mouseleave', peekOut);
    }
    root.addEventListener('mouseenter', () => clearTimeout(peekTimer));
    root.addEventListener('mouseleave', peekOut);
    // A cursor that came to the very left edge without crossing the edge element (the window entered from its left).
    document.addEventListener('mousemove', (e) => {
      if (state.open || peek || !(deps.on && deps.on())) return;
      if (e.clientX <= 2 && e.clientY > BAR) peekIn();
    }, { passive: true });

    // ── the width: the edge dragged 240–480, a double click — 320 ──
    handle.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      const x0 = e.clientX;
      const w0 = state.width;
      resizing = true;
      root.classList.add('is-resizing');
      document.documentElement.classList.add('lex-board-gesture', 'is-col-resizing');
      try { handle.setPointerCapture(e.pointerId); } catch (_) { /* gone */ }
      const move = (ev) => {
        state.width = Math.round(Math.max(W_MIN, Math.min(W_MAX, w0 + ev.clientX - x0)));
        apply();
      };
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
        resizing = false;
        root.classList.remove('is-resizing');
        document.documentElement.classList.remove('lex-board-gesture', 'is-col-resizing');
        writeState(state);
        if (peek && !root.matches(':hover')) peekOut();
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
    handle.addEventListener('dblclick', () => { state.width = W_DEF; writeState(state); apply(); });

    apply();
    return {
      el: root,
      allHost,
      scroller,
      paint() { paint(); apply(); },
      apply,
      get state() { return { open: state.open, width: state.width, peek }; },
      setOpen,
      toggle() { setOpen(!state.open); },
      dropPeek,
    };
  }

  global.WcPanel = { create, KEY, W_DEF, W_MIN, W_MAX };
})(typeof window !== 'undefined' ? window : globalThis);
