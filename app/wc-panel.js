// webchat/wc-panel.js — the sidebar of a wide window, as the sidebar of Claude (Gennady 18.12.2026, the canvas
// https://claude.ai/artifact/SG9NEok6JoZqVLVvGhPiUD; docs/spec/20-chat.md, «Боковая панель»; ios/Lex/STANDARD.md, «Боковая
// панель»). The page and the Mac app, the window of 1100 and wider (a narrower one keeps the drawer, wc-sidebar.js).
//
// From the top: the screens (rows 44, radius 10, a mark 20 by a line 2 in --fg-faint or the faces of whom the screen holds, the word
// 15/600 --fg-muted; the one on the screen --bg-active and --fg; a yellow dot 8 at the right when something waits there) — Main,
// the built-in places he keeps (Docs), then his own in their order (wc-screens.js; Gennady 01.01.2027); a thin line (1, --line)
// with the «+» of a new screen at its right end, always seen; the words of the list; the list of every chat — the
// feed of the drawer (lex-flow.js; the line of a chat in the size of the sidebar, В7.34: a row 57). Nothing else takes a row (Gennady 19.12.2026, variant C of
// the canvas https://claude.ai/artifact/TkF41bTSEZPEbrWw1gfbZb: «убери all, убери search… New space… Settings внизу убери»):
// the search is a field in the bar 52 over the sidebar, the gear of Settings stands right of it. No Top up in it.
// The screens, the line and the words of the list stand; the list alone scrolls (Gennady 01.01.2027). More screens than half of the
// sidebar holds scroll by themselves, the one on the screen brought into sight.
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
// A screen: a press shows it; held and moved 6 px — carried onto a block (its main block stands there, wc-places.js); under the
// mouse «⋯ ×» — its menu (also the right click: Rename; Delete or Hide) and off the top at once, no question; Main has no ×.
// A row of the list: a press opens its chat alone, on the plain screen (wc-screens.js); moved 6 px — carried onto a block.
//
// create(deps) — deps:
//   root, toggle, edge       #wc-panel, the button of the sidebar, the left edge of the window (8, under the bar)
//   search, find, gear       in the bar: the place of the field of the search (#wc-bar-search), the loupe of the folded
//                            sidebar (#wc-bar-find), the gear of Settings (#wc-bar-gear)
//   searchFocus()            the field takes the keys (lex-flow.js searchFocus)
//   holding()                the search is open with words: a slid out sidebar does not go meanwhile
//   on()                     the window is wide (the sidebar stands, not the drawer)
//   places()                 [{ key, name, own, mark (paths), faces ([{ name, photo }] in its place), dot, closable }] in their order
//   current()                the key of the place on the screen
//   onPlace(key), onSettings(), onNew(anchor), onRemove(key), placeMenu(key, anchor, done) — what the rows, the «+» and × do
//   press(e, spec, src)      a press that may carry a thing onto a block (wc-places.js press) → true when taken
//   specOf(row)              what a row of All carries ({ ref } …), or null
//   openRow(spec, row)       a press on a row of the list → true when it opened
//   menuOpen()               a menu of the page is open (the sidebar does not go meanwhile)
//   carrying()               a thing is carried now
//   onState({ open, width, peek })  the sidebar changed (the page lays its blocks right of it)
// gives: el, allHost (the feed of All goes in), paint(), state, setOpen(on), toggle(), peekNow(), findNow()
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
  // The sidebar folded and unfolded by its button (⌘B), and its width reset by a double click: a transition, not a jump
  // (19.12.2026, the rule T of check-states.mjs: moving within 100 ms, three frames at least, at its end within 600 ms) —
  // the time and the curve of the glide of the blocks (lex-blocks.js GLIDE_MS): it plays after the heavy frame of the press,
  // so it may start at once — 6 % of the way in the first frame, at most half in a frame of 50 ms.
  const SLIDE_MS = 260;
  const EASE = 'cubic-bezier(.2, 0, .2, 1)';
  const MORE_D = ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'];
  const X_D = ['M6 6l12 12', 'M18 6L6 18'];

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
    let finding = false;   // slid out by the loupe or ⌘K: the field stands in the bar over it (a slide by the mouse keeps the bar)
    let peekTimer = 0;
    let resizing = false;

    root.classList.add('wc-panel');
    root.setAttribute('aria-label', 'Sidebar');
    const placesBox = make('div', 'wc-panel-places');
    // the line between the screens and the chats; at its right end the «+» of a new screen (a zone 44, a plate 24 with the radius
    // 8, cut out of the line by the ground)
    const line = make('div', 'wc-panel-line');
    const plus = make('button', 'wc-panel-plus');
    plus.type = 'button';
    plus.title = 'New screen';
    plus.setAttribute('aria-label', 'New screen');
    plus.setAttribute('aria-haspopup', 'menu');
    const plusPlate = make('span');
    plusPlate.appendChild(S.markSvg(S.PAGE_MARKS.plus, 16, 2));
    plus.appendChild(plusPlate);
    plus.addEventListener('click', () => { if (deps.onNew) deps.onNew(plus); });
    line.append(make('i'), plus);
    const top = make('div', 'wc-panel-top');
    top.append(placesBox, line);
    const allHost = make('div', 'wc-panel-all');
    const handle = make('div', 'wc-panel-handle');
    handle.title = 'Drag to resize · double-click to reset';
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.appendChild(make('i'));
    root.replaceChildren(top, allHost, handle);
    // ── the bar 52: the gear of Settings and the loupe of the folded sidebar (the field itself is lex-flow's) ──
    if (deps.gear) deps.gear.addEventListener('click', () => { dropPeek(); if (deps.onSettings) deps.onSettings(); });
    if (deps.find) deps.find.addEventListener('click', () => findNow());

    function row(cls, paths, word, onClick, faces) {
      const b = make('button', `wc-panel-row ${cls || ''}`.trim());
      b.type = 'button';
      const M = global.LexMessage;
      const ic = make('span', 'wc-panel-mark');
      if (faces && faces.length && M) {
        if (faces.length > 1) ic.classList.add('is-pair');
        for (const f of faces) {
          const face = make('span', 'wc-panel-face');
          const a = M.avatar(f.name, { photo: f.photo, quiet: true });
          a.classList.add('is-sized');
          face.appendChild(a);
          ic.appendChild(face);
        }
      } else ic.appendChild(S.markSvg(paths, 20, 2));
      b.append(ic, make('span', 'wc-panel-word', word));
      b.addEventListener('click', (e) => { if (e.defaultPrevented) return; onClick(e); });
      return b;
    }
    // What stands under the mouse at the right end of a row: «⋯» and ×, one strip as at the name of a block (В7.168).
    function act(cls, paths, size, stroke, label, run) {
      const m = make('span', `wc-panel-act ${cls}`);
      m.setAttribute('role', 'button');
      m.setAttribute('aria-label', label);
      m.title = label;
      m.appendChild(S.markSvg(paths, size, stroke));
      m.addEventListener('pointerdown', (e) => e.stopPropagation());
      m.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); run(m); });
      return m;
    }

    // ── the places ──
    // Drawn again only when what it shows changed (the places, the one on the screen, the dots): a drawing of the page
    // that changes nothing here puts no row anew (the motion check: no rerender of the rows).
    // A row stays its node while it looks the same: another screen shown, a dot come or gone change that row alone.
    let drawnSig = '';
    let seenCur = null;
    function inSight(n) {
      if (!n) return;
      const a = n.getBoundingClientRect();
      const b = placesBox.getBoundingClientRect();
      if (a.top < b.top) placesBox.scrollTop -= b.top - a.top; else if (a.bottom > b.bottom) placesBox.scrollTop += a.bottom - b.bottom;
    }
    const drawn = new Map();   // key → { sig, node, dot }
    function rowOf(p) {
      const name = p.name || 'Screen';
      const sig = JSON.stringify([name, p.faces || p.mark, !!p.closable]);
      const was = drawn.get(p.key);
      if (was && was.sig === sig) return was;
      const b = row(`is-place${p.own ? ' is-own' : ''}`, p.mark, name, () => { dropPeek(); if (deps.onPlace) deps.onPlace(p.key); }, p.faces);
      b.dataset.place = p.key;
      const dot = make('span', 'wc-panel-dot');
      dot.setAttribute('aria-label', 'Something waits');
      const acts = make('span', 'wc-panel-acts');
      acts.appendChild(act('wc-panel-more', MORE_D, 16, 2.6, 'Menu', (anchor) => openMenu(p.key, anchor)));
      if (p.closable && deps.onRemove) acts.appendChild(act('wc-panel-x', X_D, 16, 2, `Remove “${name}”`, () => deps.onRemove(p.key)));
      b.append(dot, acts);
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu(p.key, b); });
      // held and moved: the place onto a block (its main block)
      b.addEventListener('pointerdown', (e) => { if (!e.button && deps.press) deps.press(e, { place: p.key }, b); });
      const r = { sig, node: b, dot };
      drawn.set(p.key, r);
      return r;
    }
    function paint() {
      const list = deps.places ? deps.places() : [];
      const cur = deps.current ? deps.current() : null;
      const sig = JSON.stringify([cur, list.map((p) => [p.key, p.name, !!p.dot, p.faces || p.mark, !!p.closable])]);
      if (sig === drawnSig) return;
      drawnSig = sig;
      const nodes = list.map((p) => {
        const r = rowOf(p);
        const on = p.key === cur;
        r.node.classList.toggle('is-active', on);
        if (on) r.node.setAttribute('aria-current', 'page'); else r.node.removeAttribute('aria-current');
        r.dot.hidden = !p.dot;
        return r.node;
      });
      for (const k of [...drawn.keys()]) if (!list.some((p) => p.key === k)) drawn.delete(k);
      for (const n of [...placesBox.children]) if (!nodes.includes(n)) n.remove();
      nodes.forEach((n, i) => { if (placesBox.children[i] !== n) placesBox.insertBefore(n, placesBox.children[i] || null); });
      plus.hidden = !deps.onNew;
      if (cur !== seenCur) { seenCur = cur; requestAnimationFrame(() => inSight(placesBox.querySelector('.is-active'))); }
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
      if (!peek) finding = false;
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
      for (const n of [deps.search, deps.find, deps.gear]) if (n) n.hidden = !on;
      if (deps.onState) deps.onState({ open: on && state.open, width: state.width, peek: on && !state.open && peek, finding: on && !state.open && peek && finding });
    }
    function setOpen(on) {
      state.open = !!on;
      peek = false;
      clearTimeout(peekTimer);
      writeState(state);
      apply();
    }
    // Folded or unfolded: the flow of the window changes at once and the blocks glide from where they stood to their new
    // boxes (lex-blocks.js slideBack, told by 'lex-place-glide' right before), drawn once at their new size; the sidebar
    // itself goes out to the left (or comes in) by its left of the same time and curve — on the main thread as the blocks,
    // not by a transform of the compositor, which ran ahead of them in a long first frame (the tester 19.12.2026: a gap of
    // 135 between the edge and the first block) — so its edge and the first block's move together (.is-sliding keeps the look of the open sidebar while it goes). At the end the folded one is the
    // card that slides out (no transition of that switch: .is-resizing). A slid out sidebar pinned by the button stands at
    // once (it is on the screen already); less motion — at once.
    let slideTimer = 0;
    const lessMotion = () => !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
    function slideEnd() {
      clearTimeout(slideTimer);
      slideTimer = 0;
      slideRun = null;
      root.classList.add('is-resizing');
      root.classList.remove('is-sliding');
      root.style.transition = '';
      root.style.left = '';
      // the switch to the folded card goes without its transition (.is-resizing) through the next frame, not by a layout of
      // the whole page forced here (the method 19.12.2026: 34 ms in the handler of transitionend, a frame of 270 ms)
      requestAnimationFrame(() => requestAnimationFrame(() => { if (!resizing && !slideTimer) root.classList.remove('is-resizing'); }));
    }
    function slideTo(open) {
      open = !!open;
      // pressed again while it goes: from where it stands now, not from its end
      let fromX = null;
      if (slideTimer) {
        fromX = parseFloat(getComputedStyle(root).left);
        if (!Number.isFinite(fromX)) fromX = null;
        slideEnd();
      }
      if (open === state.open) return;
      if (lessMotion() || !(deps.on && deps.on()) || (open && peek)) { setOpen(open); return; }
      const w = state.width;
      document.dispatchEvent(new CustomEvent('lex-place-glide', { detail: { ms: SLIDE_MS, ease: EASE } }));
      root.classList.add('is-resizing');
      if (!open) root.classList.add('is-sliding');
      setOpen(open);
      root.style.left = `${fromX != null ? fromX : open ? -w : 0}px`;
      document.dispatchEvent(new CustomEvent('lex-place-moved'));
      void root.offsetWidth;
      root.classList.remove('is-resizing');
      // it plays in the frame after the press, with the blocks (lex-blocks.js slidePlay: the press's frame is the heavy one),
      // and ends when its transition ends — a timer from the press cut its last third (the tester 19.12.2026)
      const token = {};
      slideRun = token;
      slideTimer = setTimeout(slideEnd, SLIDE_MS + 600);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (slideRun !== token) return;
        root.style.transition = `left ${SLIDE_MS}ms ${EASE} -16ms`;
        root.style.left = `${open ? 0 : -w}px`;
        clearTimeout(slideTimer);
        slideTimer = setTimeout(slideEnd, SLIDE_MS + 120);
      }));
    }
    let slideRun = null;
    root.addEventListener('transitionend', (e) => { if (e.target === root && e.propertyName === 'left' && slideTimer) slideEnd(); });
    function peekIn() {
      if (state.open || !(deps.on && deps.on())) return;
      clearTimeout(peekTimer);
      if (peek) return;
      peekTimer = setTimeout(() => { peek = true; apply(); }, PEEK_IN_MS);
    }
    // The field of the search in the bar keeps a slid out sidebar while it has the keys or words, and while the mouse is
    // on the field or the gear (they stand over the sidebar, out of it).
    const barHeld = () => [deps.search, deps.gear].some((n) => n && (n.matches(':hover') || n.contains(document.activeElement)))
      || !!(deps.holding && deps.holding());
    function peekOut() {
      clearTimeout(peekTimer);
      if (!peek) return;
      if (resizing || menuUp || barHeld() || (deps.menuOpen && deps.menuOpen()) || (deps.carrying && deps.carrying())) return;
      peekTimer = setTimeout(() => {
        if (resizing || menuUp || barHeld() || (deps.menuOpen && deps.menuOpen()) || (deps.carrying && deps.carrying()) || root.matches(':hover')) return;
        peek = false;
        apply();
      }, PEEK_OUT_MS);
    }
    // Slid out at once, not pinned: the loupe of the folded sidebar and ⌘K (the open state and lexSidebar stay as they are).
    function peekNow() {
      if (state.open || !(deps.on && deps.on())) return;
      clearTimeout(peekTimer);
      if (peek) return;
      peek = true;
      apply();
    }
    // The search from anywhere: a folded sidebar slides out, the field in the bar takes the keys.
    function findNow() {
      if (!(deps.on && deps.on())) return false;
      if (!state.open) { clearTimeout(peekTimer); peek = true; finding = true; apply(); }
      return !!(deps.searchFocus && deps.searchFocus());
    }
    function dropPeek() {
      if (!peek) return;
      clearTimeout(peekTimer);
      peek = false;
      apply();
    }
    if (deps.toggle) {
      deps.toggle.addEventListener('click', () => slideTo(!state.open));
      deps.toggle.addEventListener('mouseenter', peekIn);
      deps.toggle.addEventListener('mouseleave', peekOut);
    }
    if (deps.edge) {
      deps.edge.addEventListener('mouseenter', peekIn);
      deps.edge.addEventListener('mouseleave', peekOut);
    }
    root.addEventListener('mouseenter', () => clearTimeout(peekTimer));
    root.addEventListener('mouseleave', peekOut);
    for (const n of [deps.search, deps.gear]) {
      if (!n) continue;
      n.addEventListener('mouseenter', () => clearTimeout(peekTimer));
      n.addEventListener('mouseleave', peekOut);
    }
    if (deps.search) deps.search.addEventListener('focusout', () => setTimeout(peekOut, 0));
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
    handle.addEventListener('dblclick', () => {
      const from = state.width;
      if (from === W_DEF) return;
      // the width at once, the blocks glide from where they stood (as folding: lex-blocks.js slideBack) — not the place
      // resized in every frame (stalls of 86–200 ms with live chats, 19.12.2026)
      const glide = !lessMotion() && state.open && deps.on && deps.on();
      if (glide) document.dispatchEvent(new CustomEvent('lex-place-glide', { detail: { ms: SLIDE_MS, ease: EASE } }));
      state.width = W_DEF;
      writeState(state);
      apply();
      if (glide) document.dispatchEvent(new CustomEvent('lex-place-moved'));
    });

    apply();
    return {
      el: root,
      allHost,
      paint() { paint(); apply(); },
      apply,
      get state() { return { open: state.open, width: state.width, peek }; },
      setOpen,
      toggle() { slideTo(!state.open); },
      dropPeek,
      peekNow,
      findNow,
      // the search closed: a slid out sidebar may go (it waited while the field held it)
      searchDone() { if (peek && !root.matches(':hover')) peekOut(); },
    };
  }

  global.WcPanel = { create, KEY, W_DEF, W_MIN, W_MAX };
})(typeof window !== 'undefined' ? window : globalThis);
