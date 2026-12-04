// wc-board-peek.js — the temporary panel of what comes from outside the board (Gennady 04.12.2026, rule 3 of the model of
// the blocks, «Хорошо, сделай»; docs/spec/20-chat.md, «Что приходит снаружи»; ios/Lex/STANDARD.md В7.121). The page and
// the Mac app (one build), a window of 1100 and wider where the board 4 × 2 stands; the iPhone and the narrow window are
// not touched.
//
// A notification, a lex:// link, «Forward to…» a person with no tile, ⌘2, «Sections ▸» — a thing that does not stand on
// the board of the space on the screen opens HERE (webchat/wc-board-open.js outside decides): one panel 370 on the right of
// the board, under the thin bar, as the catalog «Add block» (В7.109) — they share the place, one closes the other. The board
// narrows by 370 in one step and stays a whole 4 × 2, usable; nothing is added to it. The next thing from outside takes the
// place of this one (one panel, as the preview tab of VS Code: one reusable slot, made permanent by an act).
//
// What the panel shows is the thing live, drawn by the same hands as a tile (lex-today.js drawLoose: the board's own
// render of a tile that is not on the board) — a chat with its feed and its field, a section at its day, order or record,
// the screen of an agent — with its own path and «‹» as inside a tile. The head 46: the face or the mark and the name,
// «Pin as block» (В7.7) and × (В7.11). «Pin as block» puts that same tile on the board Small in the first free cell (one
// step of ⌘Z, the tile lit as an add of the catalog, no toast) and the panel goes; no free cell — the button is pale and the
// line of the catalog says why. × and Escape close it (nonmodal, a visible close and Escape: NN/g «Overuse of Overlays»).
// Not kept over a reload: it is temporary, a peek of what came; the board is what stays.
//
// create(d) — d:
//   host()                 the element the panel stands in (the main place of the window)
//   draw(width, height)    the node of the thing at the size of the body (lex-today.js drawLoose), or null: no board
//   room()                 '' when «Pin as block» can put it; else the words why it cannot
//   pin()                  «Pin as block» → true when it stands on the board
//   drop()                 the thing of the panel goes (closed or replaced)
//   onShown(on)            the panel came or went (the window makes room)
// gives: el, open({ title, face }) — face: { lex } | { agent } | { section } | { letter, photo }; close(); paint(); isOpen.
(function (global) {
  'use strict';

  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  function create(d) {
    const el = make('aside', 'lex-section lex-peek');
    el.setAttribute('aria-label', 'Opened from outside the board');
    el.hidden = true;
    const head = make('div', 'lex-peek-head');
    const lead = make('span', 'lex-peek-lead');
    const title = make('h2', 'lex-peek-title');
    const M = global.LexMessage;
    const pinBtn = M && M.button ? M.button({ label: 'Pin as block' }) : make('button', '', 'Pin as block');
    pinBtn.classList.add('lex-peek-pin');
    pinBtn.addEventListener('click', () => pin());
    const close = global.WcUI ? global.WcUI.iconBtn('x', 'Close', () => api.close()) : make('button', '', '×');
    close.classList.add('lex-peek-close');
    head.append(lead, title, pinBtn, close);
    const note = make('p', 'lex-peek-note');
    note.hidden = true;
    const body = make('div', 'lex-peek-body');
    el.append(head, note, body);
    // Escape inside the panel (not in a field or a frame, those say it themselves): closed.
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      api.close();
    });

    function faceOf(f) {
      try {
        const S = global.LexSection;
        if (!f) return null;
        if (f.lex && M && M.avatarBrand) return M.avatarBrand(28);
        if (f.agent && S && S.agentFace) {
          const n = S.agentFace(f.agent, { size: 40 });
          const svg = n.firstElementChild;
          if (svg && n.classList.contains('is-service')) svg.setAttribute('style', 'width:20px;height:20px');
          else if (svg) { svg.setAttribute('width', '14'); svg.setAttribute('height', '14'); }
          n.className = 'lex-face is-28 is-quiet';
          return n;
        }
        if (f.section && S && S.sectionFace) return S.sectionFace(f.section, { size: 28 });
        if (M && M.avatar) return M.avatar(f.letter || '', { size: 28, photo: f.photo || null });
      } catch (_) { /* no face: the name alone */ }
      return null;
    }
    function paintPin() {
      const why = d.room ? d.room() : '';
      pinBtn.disabled = !!why;
      pinBtn.setAttribute('aria-disabled', String(!!why));
      note.hidden = !why;
      if (why && note.textContent !== why) note.textContent = why;
    }
    function pin() {
      if (pinBtn.disabled || el.hidden) return;
      if (!d.pin()) { paintPin(); return; }
      // The tile stands on the board now with what stood in it: the panel only goes.
      shut(false);
    }
    let painting = false;
    let again = false;
    function paint() {
      if (el.hidden) return;
      if (painting) { again = true; return; }
      painting = true;
      try {
        const w = body.clientWidth || 369;
        const h = body.clientHeight || Math.max(200, (global.innerHeight || 800) - 100);
        const node = d.draw(w, h);
        // No board on the screen any more (a space switched, a section on the whole place, a narrow window): it goes.
        if (!node) { shut(true); return; }
        if (body.firstChild !== node || body.childNodes.length !== 1) body.replaceChildren(node);
        paintPin();
      } finally {
        painting = false;
        if (again) { again = false; Promise.resolve().then(paint); }
      }
    }
    function shut(drop) {
      if (el.hidden) return;
      el.hidden = true;
      body.replaceChildren();
      if (drop && d.drop) d.drop();
      if (d.onShown) d.onShown(false);
    }
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (!el.hidden) paint(); }) : null;
    if (ro) ro.observe(body);

    const api = {
      el,
      // The thing is loosened already (lex-today.js loosen): its face and name in the head, its node in the body.
      open(o) {
        const host = d.host();
        if (host && el.parentNode !== host) host.appendChild(el);
        const name = oneLine(o && o.title) || 'Opened';
        if (title.textContent !== name) title.textContent = name;
        title.title = name;
        const f = faceOf(o && o.face);
        lead.replaceChildren(...(f ? [f] : []));
        lead.hidden = !f;
        const was = el.hidden;
        el.hidden = false;
        if (was && d.onShown) d.onShown(true);
        paint();
      },
      close() { shut(true); },
      paint,
      get isOpen() { return !el.hidden; },
    };
    return api;
  }

  global.WcBoardPeek = { create };
})(typeof window !== 'undefined' ? window : globalThis);
