// wc-tab-row.js — the row of tabs (STANDARD.md В7.27, «Ряд вкладок папок»; the mock «Папки Messengers» Gennady took
// 01.12.2026): the tabs of «Messengers» over the list. The page and the Mac app (one build).
//
// The tabs are the common ones (WcUI.tabs, look 'folders'); they scroll sideways on a line across the whole row, to its
// very end: nothing stands after them. «Add to the row» is in the menu of every tab, All too (Gennady 07.12.2026: the «+»
// that stood after the tabs, at the edge where they are cut, seemed to lie over the last tab, so it went). The hand: 6 px
// — the tab is lifted and goes along the row, the others step aside, the row scrolls at its edges; 24 px out of the row —
// it comes out as a block of the board (lex-board.js, `LexBlocks.pullFrom`), back over the row — along it again; a release
// in the row — its new place; Escape, the window left — nothing. All is first and goes nowhere. A finger scrolls the row;
// held (480 ms) it opens the menu of the tab, moved after the hold it pulls the tab out (the board's own gesture,
// `data-board-pull-now`). The wheel scrolls the row. ⌥← and ⌥→ move the tab in focus; the menu key and Shift+F10 open
// the menu of the tab in focus.
//
// create(o) — o:
//   tabs(o)               WcUI.tabs
//   label                 the name of the row
//   look                  'folders' (В7.27, the default) or 'words' — the big words of the iPhone's lists (В7.152), the row over
//                         the chats of the sidebar (lex-flow.js)
//   fixed                 the tabs that stand first and go nowhere (['all']; the sidebar has People after it)
//   onAgain(id)           the chosen tab pressed again
//   onSelect(id)          a tab pressed
//   onMenu(id, at)        the menu of a tab — at: a rectangle or the tab
//   onMove(id, after)     its new place: after that tab ('all' — the first)
//   onIdle()              the gesture is over: what came meanwhile may be drawn
// gives: el, update(items, selected, live) — live: tabs can be moved and have menus —, reveal(), busy.
(function (global) {
  'use strict';

  const SLOP = 6;
  const OUT = 24;
  const EDGE = 24;      // px from the edge of the row where it scrolls; and what stays seen beside a tab brought into view
  const STEP = 8;

  function create(o) {
    const make = (t, c) => { const n = document.createElement(t); if (c) n.className = c; return n; };
    const root = document.documentElement;
    const el = make('div', 'lex-folder-row');
    const fixed = o.fixed || ['all'];
    const moves = (id) => !fixed.includes(id);
    const tabs = o.tabs({ label: o.label, look: o.look || 'folders', items: [], selected: 'all', onSelect: (id) => o.onSelect(id), onAgain: o.onAgain });
    el.append(tabs);
    let live = false;
    let hand = null;          // the gesture that goes on
    let drawnOrder = '';
    const row = () => [...tabs.children].map((n) => n.dataset.id).filter(moves);

    function update(items, selected, isLive) {
      live = !!isLive;
      if (hand) return;
      const seen = inView();
      tabs.update(items, selected);
      // A tab picked, or come, comes into view, and stays in it when a number beside it comes; nothing else moves the row.
      const order = `${selected}|${items.map((x) => x.id).join(',')}`;
      if (order !== drawnOrder || seen) { drawnOrder = order; reveal(); }
      edges();
    }
    function inView() {
      const b = tabs.querySelector('[aria-selected="true"]');
      const l = b ? b.offsetLeft - tabs.offsetLeft : 0;
      return !!b && tabs.clientWidth > 0 && l >= tabs.scrollLeft && l + b.offsetWidth <= tabs.scrollLeft + tabs.clientWidth;
    }
    function reveal() {
      const b = tabs.querySelector('[aria-selected="true"]');
      if (!b || !tabs.clientWidth) return;
      const l = b.offsetLeft - tabs.offsetLeft;
      if (l - EDGE < tabs.scrollLeft) tabs.scrollLeft = Math.max(0, l - EDGE);
      else if (l + b.offsetWidth + EDGE > tabs.scrollLeft + tabs.clientWidth) tabs.scrollLeft = l + b.offsetWidth + EDGE - tabs.clientWidth;
    }
    // A row wider than its place fades its cut tabs at the edge they go under, on the side there is more of it (the hub
    // 15.12.2026, 23:30: with the numbers on the tabs the row of a narrow tile goes past its edge — «вкладка за краем видна
    // частично, край затемнён»; wc-app.css `.lex-folder-row.fade-end`/`.fade-start`). The iPhone's big words do the same.
    function edges() {
      const more = tabs.scrollWidth - tabs.clientWidth;
      el.classList.toggle('fade-end', more > 1 && tabs.scrollLeft < more - 1);
      el.classList.toggle('fade-start', more > 1 && tabs.scrollLeft > 1);
    }
    tabs.addEventListener('scroll', edges, { passive: true });
    // The row comes on the screen, or its tile takes another width: the tab picked is in view.
    if (typeof ResizeObserver === 'function') {
      let was = 0;
      new ResizeObserver(() => { const w = tabs.clientWidth; if (w && w !== was && !hand) reveal(); was = w; edges(); }).observe(tabs);
    }

    // The click of the release of a carry is no press of a tab.
    function swallow() {
      const off = () => global.removeEventListener('click', eat, true);
      const eat = (ev) => { ev.preventDefault(); ev.stopPropagation(); off(); };
      global.addEventListener('click', eat, true);
      setTimeout(off, 0);
    }
    function carry(e, b) {
      const id = b.dataset.id;
      const pid = e.pointerId;
      const sx = e.clientX;
      const sy = e.clientY;
      const grab = sx - b.getBoundingClientRect().left;
      // Where the row stood at the press: a block in the hand pushes its tile away.
      const home = el.getBoundingClientRect();
      const inRow = (m) => x >= home.left - m && x <= home.right + m && y >= home.top - m && y <= home.bottom + m;
      const nodes = () => [...tabs.children];
      const was = row();
      let mode = '';            // '' | 'row' | 'pull' | 'over'
      let x = sx;
      let y = sy;
      let raf = 0;
      let order = was.slice();
      let slots = [];
      let startLeft = 0;
      let out = null;           // the pull the board has (its cancel)
      hand = { id };
      function lift() {
        mode = 'row';
        el.classList.add('is-moving');
        b.classList.remove('is-out');
        b.classList.add('is-lifted');
        nodes().forEach((n) => { n.style.transform = ''; });
        order = was.slice();
        slots = nodes().map((n) => ({ id: n.dataset.id, left: n.offsetLeft, w: n.offsetWidth }));
        startLeft = slots.find((s) => s.id === id).left;
        // Not the tab: its lost capture would end the pull it hands over to.
        try { root.setPointerCapture(pid); } catch (_) { /* not a live pointer */ }
        step();
      }
      function step() {
        if (mode !== 'row') return;
        const r = tabs.getBoundingClientRect();
        const mine = slots.find((s) => s.id === id);
        const stand = slots.filter((s) => !moves(s.id)).pop();
        const first = stand ? stand.left + stand.w : slots[0].left;
        const end = slots[slots.length - 1];
        const left = Math.max(first, Math.min(end.left + end.w - mine.w, x - r.left + tabs.scrollLeft - grab));
        b.style.transform = `translateX(${left - startLeft}px)`;
        // The place: a tab steps aside when the near edge of the one carried passes its middle.
        const others = slots.filter((s) => s.id !== id && moves(s.id));
        let at = 0;
        others.forEach((s) => { const m = s.left + s.w / 2; if (s.left > mine.left ? left + mine.w > m : left > m) at += 1; });
        order = others.map((s) => s.id);
        order.splice(at, 0, id);
        let lx = first;
        order.forEach((k) => {
          const s = slots.find((q) => q.id === k);
          if (k !== id) { const n = nodes().find((q) => q.dataset.id === k); if (n) n.style.transform = lx !== s.left ? `translateX(${lx - s.left}px)` : ''; }
          lx += s.w;
        });
        const top = tabs.scrollLeft;
        if (x > r.right - EDGE) tabs.scrollLeft += STEP; else if (x < r.left + EDGE) tabs.scrollLeft -= STEP;
        if (tabs.scrollLeft !== top && !raf) raf = requestAnimationFrame(() => { raf = 0; step(); });
      }
      function settle() {
        cancelAnimationFrame(raf);
        raf = 0;
        el.classList.remove('is-moving');
        b.classList.remove('is-lifted', 'is-out');
        nodes().forEach((n) => { n.style.transform = ''; });
        try { root.releasePointerCapture(pid); } catch (_) { /* gone */ }
      }
      function pull(ev) {
        const p = b.dataset.boardPull && global.LexBlocks && global.LexBlocks.pullFrom ? global.LexBlocks.pullFrom(b, ev) : null;
        // No board takes it (a tile on the whole board, the layout not read): it stays in the hand, in the row.
        if (!p) { step(); return; }
        settle();
        b.classList.add('is-out');
        mode = 'pull';
        out = p;
      }
      const onMove = (ev) => {
        if (ev.pointerId !== pid) return;
        x = ev.clientX;
        y = ev.clientY;
        // The release came outside the window, unseen.
        if (ev.buttons === 0) { end(mode === 'row', true); return; }
        if (!mode) { if (Math.hypot(x - sx, y - sy) <= SLOP) return; lift(); }
        if (mode === 'row') { if (!inRow(OUT)) pull(ev); else step(); } else if (mode === 'pull' && inRow(0)) { out.cancel(); out = null; lift(); }
      };
      function end(ok, up) {
        for (const [t, n, f, c] of marks) n.removeEventListener(t, f, c);
        const m = mode;
        mode = 'over';
        hand = null;
        if (m === 'row') {
          settle();
          // Escape with the button still down: the click comes with the release.
          if (up) swallow(); else global.addEventListener('pointerup', swallow, { capture: true, once: true });
          const i = order.indexOf(id);
          if (ok && order.join('\n') !== was.join('\n')) o.onMove(id, i > 0 ? order[i - 1] : 'all');
        } else b.classList.remove('is-out');
        if (m && o.onIdle) setTimeout(() => o.onIdle(), 0);
      }
      const marks = [
        ['pointermove', global, onMove, true],
        ['pointerup', global, (ev) => { if (ev.pointerId === pid) end(true, true); }, false],
        ['pointercancel', global, (ev) => { if (ev.pointerId === pid) end(false); }, false],
        // The board takes its own Escape in the pull: the key goes on to it.
        ['keydown', global, (ev) => { if (ev.key !== 'Escape') return; if (mode === 'row') { ev.preventDefault(); ev.stopPropagation(); } end(false); }, true],
        ['blur', global, () => { if (mode !== 'pull') end(false); }, false],
        ['dragstart', document, (ev) => ev.preventDefault(), true],
      ];
      for (const [t, n, f, c] of marks) n.addEventListener(t, f, c);
    }
    tabs.addEventListener('pointerdown', (e) => {
      const b = e.target.closest('.wc-tab');
      if (!live || !b || e.button !== 0 || e.ctrlKey || e.pointerType === 'touch') return;
      // The board starts nothing of its own from this press: the tab comes to it from this gesture.
      e.stopPropagation();
      if (moves(b.dataset.id)) carry(e, b);
    });
    tabs.addEventListener('wheel', (e) => {
      if (!e.deltaY || e.deltaX || e.shiftKey || tabs.scrollWidth <= tabs.clientWidth) return;
      e.preventDefault();
      tabs.scrollLeft += e.deltaY;
    }, { passive: false });
    tabs.addEventListener('contextmenu', (e) => {
      const b = e.target.closest('.wc-tab');
      if (!live || !b) return;
      e.preventDefault();
      e.stopPropagation();
      if (!finger) o.onMenu(b.dataset.id, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY });
    });
    let finger = false;
    tabs.addEventListener('pointerdown', (e) => { finger = e.pointerType === 'touch' || e.pointerType === 'pen'; }, true);
    if (global.LexLongPress) {
      global.LexLongPress.attach(tabs, (e) => { const b = e && e.target && e.target.closest('.wc-tab'); if (b) o.onMenu(b.dataset.id, b); }, { when: () => live && finger });
    }
    tabs.addEventListener('keydown', (e) => {
      const b = e.target.closest('.wc-tab');
      if (!live || !b) return;
      const id = b.dataset.id;
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); e.stopPropagation(); o.onMenu(id, b); return; }
      if (!e.altKey || e.metaKey || e.ctrlKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const list = row();
      const i = list.indexOf(id);
      const j = i + (e.key === 'ArrowRight' ? 1 : -1);
      if (i < 0 || j < 0 || j >= list.length) return;
      list.splice(i, 1);
      list.splice(j, 0, id);
      o.onMove(id, j > 0 ? list[j - 1] : 'all');
      const n = [...tabs.children].find((q) => q.dataset.id === id);
      if (n) { n.focus({ preventScroll: true }); n.scrollIntoView({ inline: 'nearest', block: 'nearest' }); }
    }, true);

    return { el, update, reveal, get busy() { return !!hand; } };
  }

  global.WcTabRow = { create };
})(typeof window !== 'undefined' ? window : globalThis);
