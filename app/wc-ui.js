// webchat/wc-ui.js — the small pieces every other file needs: DOM building,
// the toast, the confirm/prompt modal and the popup menu.
//
// They live together because they are the ones that would otherwise be written
// three times — once in the sidebar, once in the settings sheet, once in the
// composer — and drift apart in exactly the details that matter (which key
// closes the thing, whether focus comes back).
//
// EVERYTHING BUILDS NODES, NOTHING BUILDS HTML STRINGS. A conversation title
// and an assistant's answer are both attacker-adjacent text — the first is
// typed by the user, the second comes off the network — and el()/text keep
// them out of the parser entirely.
(function (global) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  // el('div.wc-conv', {title: 'x'}, [child, 'text'])
  function el(spec, props, kids) {
    const m = /^([a-z0-9-]+)?((?:[.#][^.#]+)*)$/i.exec(spec) || [];
    const node = document.createElement(m[1] || 'div');
    (m[2] || '').split(/(?=[.#])/).forEach((tok) => {
      if (tok[0] === '.') node.classList.add(tok.slice(1));
      else if (tok[0] === '#') node.id = tok.slice(1);
    });
    if (props) {
      Object.keys(props).forEach((k) => {
        const v = props[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'text') node.textContent = v;
        else if (k === 'html') throw new Error('wc-ui el(): html is not a property. Build nodes.');
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else node.setAttribute(k, v === true ? '' : v);
      });
    }
    (kids || []).forEach((c) => {
      if (c === null || c === undefined || c === false) return;
      node.append(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }

  // Icons are inline SVG path data so the page stays one HTTP request and works
  // from a file:// URL inside a native shell.
  const ICONS = {
    // Activity of an agent: the same clock as its button in the head (wc-board-unit.js CLOCK_D)
    clock: 'M12 7v5l3 2M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18z',
    // «Open in new window» (lex-chat-window.js item, wc-docs.js): a window with its bar.
    window: 'M4 5h16v14H4zM4 9h16',
    pencil: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
    // The size of a tile of the board (lex-board.js, ⋯ of a tile): the corner drawn out.
    resize: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
    // «Exit full screen» of a tile on the whole board (lex-board.js COLLAPSE_D, В7.122): the corners drawn in.
    collapse: 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7',
    // «Sections» in ⋯ of the board: the four squares.
    grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6',
    dots: 'M12 5h.01M12 12h.01M12 19h.01',
    copy: 'M9 9h10v10H9zM5 15V5h10',
    // «Full width» of ⋯ of a page of Docs (04.12.2026): the arrows out to both sides.
    width: 'M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4',
    // The list of a unit hidden and shown (В7.120): a panel with its column at the left.
    panel: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 4v16',
    // The player and the file of a recording (the history of Scribe, В7.114).
    play: 'M8 5v14l11-7z',
    pause: 'M8 5v14M16 5v14',
    download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
    retry: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5',
    check: 'M4 12l5 5L20 6',
    // The check of the chosen item of a menu with notes (В7.60).
    tick: 'M5 12l5 5L20 7',
    x: 'M6 6l12 12M18 6L6 18',
    logout: 'M15 17l5-5-5-5M20 12H9M12 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h6',
    plus: 'M12 5v14M5 12h14',
    image: 'M3 5h18v14H3zM3 15l5-5 4 4 3-3 6 6',
    // «File» of «+» (2026-11-17): the sheet of a document, the same drawing as its card (В7.21).
    file: 'M6 2.5h8l4.5 4.5v14.5H6zM14 2.5V7h4.5',
    wave: 'M4 10v4M8 6v12M12 3v18M16 6v12M20 10v4',
    mic: 'M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5 11a7 7 0 0 0 14 0M12 18v3',
    edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
    link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
    wallet: 'M3 7h15a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 7l1-3h12M17 13h.01',
    // Заготовка действия в меню долгого нажатия на чипе. Выбранная носит
    // 'check' вместо неё — колонки под состояние в этом меню нет, а ряд с
    // пропущенным знаком разъезжается: .wc-menu-item — flex с gap.
    spark: 'M12 3l1.8 4.9L19 9.7l-4.4 3 .6 5.3L12 15.6 8.8 18l.6-5.3-4.4-3 5.2-1.8z',
    // The bar of News (2026-11-15): Refresh, the gear, «Open in the browser».
    refresh: 'M21 12a9 9 0 1 1-2.64-6.36M21 4v5h-5',
    gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    open: 'M7 17L17 7M8 7h9v9',
    // The pin of a pinned chat in a list (В7.34).
    pin: 'M12 17v5M8 3h8M9 3v7l-3 4h12l-3-4V3',
    // The archive of the panel (chat_archive.sql): the box of the row «Archived», the arrow back at the head of it.
    archive: 'M3 4h18v4H3zM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4',
    back: 'M15 18l-6-6 6-6',
    // The mark of an item of a menu that opens a submenu at its side (В7.8).
    chevron: 'M9 6l6 6-6 6',
    // The mark of a button that opens a menu (В7.174, the model under the field).
    down: 'M6 9l6 6 6-6',
    // The field of a menu that searches (В7.8 `field.search`, «Add block» of the board): the magnifier.
    search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM20 20l-4-4',
    // The positions of a kind of notification (the menu of the screen Notifications, 2026-11-22), the drawings of
    // the board NotifMenu: the bell with waves (Alarm), the bell (Banner, the bell of lex-send-later.js), the bell struck
    // through (Off, the bellOff of lex-person.js). The circled 1 was «Count only», gone 04.12.2026; it stays as a drawing.
    bellRing: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0M4 2C2.8 3.7 2 5.7 2 8M22 8c0-2.3-.8-4.3-2-6',
    bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
    countOne: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0M10.5 9.5L12.5 8v8',
    bellOff: 'M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7M10.3 21a1.94 1.94 0 0 0 3.4 0M2 2l20 20',
    // «Dot» (notification_levels.sql, 10.12.2026): a dot on its line, no banner, no count — a round dot, drawn by the strokes
    // of two circles one in the other (the icons are strokes, never a fill).
    dot: 'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7zM12 10.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z',
    // A voice talk in the feed (docs/spec/30-voice.md, «Разговор в ленте»): the chevron of its row, «Didn't catch
    // that», «Connection lost», the card «Lex can't hear you».
    chevronDown: 'M6 9l6 6 6-6',
    ear: 'M6 8.5a6 6 0 1 1 12 0c0 2.6-1.4 3.8-2.6 4.9-.9.8-1.4 1.6-1.4 2.8a3.2 3.2 0 0 1-6 1.5M9.3 8.5a2.7 2.7 0 0 1 5.4 0',
    wifiOff: 'M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M2 8.8a15 15 0 0 1 4.2-2.7M10.7 5.1A15 15 0 0 1 22 8.8M5 12.9a10 10 0 0 1 5.2-2.8M17.7 12.2a10 10 0 0 1 1.3.7M12 20h.01',
    micOff: 'M2 2l20 20M15 9.3V5a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 5.1 2.1M19 11a7 7 0 0 1-1.1 3.8M5 11a7 7 0 0 0 11.4 5.4M12 18v3',
  };

  function icon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', ICONS[name] || ICONS.dots);
    svg.append(p);
    return svg;
  }

  function iconBtn(name, title, onclick, extraClass) {
    const b = el('button.wc-icon-btn' + (extraClass ? '.' + extraClass : ''), {
      type: 'button', title, 'aria-label': title, onclick,
    }, [icon(name)]);
    return b;
  }

  // ── Toast ────────────────────────────────────────────────────────────────
  let toastTimer = null;
  // opts.action — { label, onClick }: one word-button after the words («Undo», 2026-12-09: the circle of a reminder, as
  // Todoist), 12 after them; a press runs it and the line goes at once. With an action the line stands 4 s (opts.ms).
  // A new line takes the place of the one standing, its action with it (one at a time).
  function toast(message, opts) {
    const node = document.getElementById('wc-toast');
    const act = opts && opts.action && opts.action.label ? opts.action : null;
    node.replaceChildren(document.createTextNode(message));
    node.classList.toggle('is-error', !!(opts && opts.error));
    node.classList.toggle('is-act', !!act);
    const hide = () => { node.hidden = true; if (toastTimer) clearTimeout(toastTimer); toastTimer = null; };
    if (act) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'wc-toast-act';
      b.textContent = act.label;
      b.addEventListener('click', () => { hide(); if (act.onClick) act.onClick(); });
      node.appendChild(b);
    }
    node.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(hide, (opts && opts.ms) || (act ? 4000 : opts && opts.error ? 5200 : 2600));
  }

  // ── Modal: confirm and prompt ────────────────────────────────────────────
  // One implementation for both, because the parts that are easy to get wrong
  // are the same in each: Escape closes, Enter accepts, the overlay click
  // cancels, and focus returns to whatever opened it. opts.before — a node of the
  // caller above the field (the marks of «New space»). Resolves to the string
  // (prompt), true (confirm) or null (cancelled). opts.signal (AbortSignal)
  // closes it from the caller's side, resolving null.
  // A window with more in it (the window of a folder, webchat/wc-folders.js): opts.after — nodes of the caller under
  // the field (their keys are theirs: Enter there accepts nothing), opts.check(value) → the word of the error under the
  // field, or '' (an accept it refuses does not close), opts.error — the word it opens with, opts.left — { label, onClick }
  // a red press at the left of the buttons (it closes the window, as a cancel), opts.onEscape() → true when the Escape was
  // the caller's, opts.cls — a class of the card.
  function modal(opts) {
    const host = document.getElementById('wc-modal');
    const returnFocus = document.activeElement;

    return new Promise((resolve) => {
      let done = false;
      function close(value) {
        if (done) return;
        done = true;
        document.removeEventListener('keydown', onKey, true);
        host.hidden = true;
        host.replaceChildren();
        host.removeAttribute('aria-label');
        try { if (returnFocus && returnFocus.focus) returnFocus.focus(); } catch (_) { /* the place is gone already */ }
        resolve(value);
      }

      const input = opts.prompt
        ? el('input', { type: 'text', value: opts.value || '', maxlength: opts.maxlength || 200, placeholder: opts.placeholder || null })
        : null;

      // The dangerous chip for a danger (Delete), else the main one (lex-message.css, «Buttons — the chip»).
      const okBtn = el('button.wc-btn' + (opts.danger ? '.wc-btn-danger' : '.wc-btn-primary'), {
        type: 'button',
        text: opts.okText || 'OK',
        onclick: () => accept(),
      });

      // The line of the error under the field: said from the first accept on, and gone with the first right letter.
      const err = input && opts.check ? el('.wc-modal-error', { role: 'alert', id: 'wc-modal-error' }) : null;
      let checked = false;
      const say = (word) => {
        err.textContent = word;
        input.classList.toggle('is-bad', !!word);
        input.setAttribute('aria-invalid', String(!!word));
      };
      function accept() {
        const value = input ? input.value.trim() : true;
        if (err) {
          checked = true;
          const word = opts.check(value);
          say(word);
          if (word) { input.focus(); return; }
        }
        close(value);
      }
      if (err) {
        input.setAttribute('aria-describedby', err.id);
        input.setAttribute('aria-label', opts.placeholder || opts.title || '');
        input.addEventListener('input', () => { if (checked) say(opts.check(input.value.trim())); });
        if (opts.error) { checked = true; say(opts.error); }
      }

      const card = el('.wc-modal-card' + (opts.cls ? '.' + opts.cls : ''), { role: 'document' }, [
        el('h3', { text: opts.title || '' }),
        opts.body ? el('p', { text: opts.body }) : null,
        opts.before || null,
        input,
        err,
        ...(opts.after || []),
        el('.wc-modal-actions', {}, [
          opts.left ? el('button.wc-btn.wc-btn-ghost.is-left', {
            type: 'button', text: opts.left.label, onclick: () => { opts.left.onClick(); close(null); },
          }) : null,
          el('button.wc-btn.wc-btn-ghost', {
            type: 'button', text: opts.cancelText || 'Cancel', onclick: () => close(null),
          }),
          okBtn,
        ]),
      ]);

      function onKey(e) {
        if (e.key === 'Escape') { e.stopPropagation(); if (!(opts.onEscape && opts.onEscape())) close(null); }
        else if (e.key === 'Enter' && (input || !opts.prompt)) {
          if (e.target && e.target.tagName === 'BUTTON') return;
          if (e.isComposing || (opts.after && e.target !== input && card.contains(e.target))) return;
          e.preventDefault(); e.stopPropagation();
          accept();
        } else if (e.key === 'Tab') {
          // The keyboard goes round inside the window.
          const all = [...card.querySelectorAll('input, button, textarea, select, a[href]')].filter((n) => n.getClientRects().length && !n.disabled && n.tabIndex >= 0);
          const i = all.indexOf(document.activeElement);
          if (!all.length || (e.shiftKey ? i > 0 : i >= 0 && i < all.length - 1)) return;
          e.preventDefault();
          all[e.shiftKey ? all.length - 1 : 0].focus();
        }
      }

      host.replaceChildren(card);
      host.setAttribute('aria-label', opts.title || '');
      host.hidden = false;
      // signal — the caller closes the question itself (as a cancel): the thing it
      // asked about is gone (the dictation bar: the recording ended by itself).
      if (opts.signal) {
        if (opts.signal.aborted) { close(null); return; }
        opts.signal.addEventListener('abort', () => close(null), { once: true });
      }
      // Click on the backdrop only — a click that started inside the card and
      // ended outside (a drag-select of the input) must not cancel.
      host.onpointerdown = (e) => { if (e.target === host) close(null); };
      document.addEventListener('keydown', onKey, true);

      if (input) { input.focus(); input.select(); } else okBtn.focus();
    });
  }

  const confirm = (title, body, opts) => modal(Object.assign({ title, body }, opts));
  const prompt = (title, value, opts) => modal(Object.assign({ title, value, prompt: true }, opts));

  // ── Popup menu (В7.8) ────────────────────────────────────────────────────
  // Anchored to an element's box or to a rectangle ({ left, top, right, bottom }, a caret or a selection).
  //
  // items:
  //   { label, icon | iconUrl | svg, danger, onSelect }      an item; `note` — the second line (В7.60), `checked` (true or
  //                                                          false) — a choice; `kbd` — its key at the right («⌘D», «---»);
  //                                                          `keys` — more words a filter field finds it by;
  //                                                          `disabled` — seen pale (0.5), not pressed nor reached by
  //                                                          the arrows (В7.8: a choice that has no room now); `why` —
  //                                                          the reason of a disabled item, a line 12 under its label
  //                                                          (the card stays as it is, unlike `note`); `strong` — the
  //                                                          label 600 (the first line of a list); `lead` — a node put
  //                                                          as is in place of the icon (an avatar 28: its photo comes
  //                                                          later), `kbd` — also any quiet word at the right
  //                                                          («On the board», the kind of a found line);
  //                                                          `switch` (true or false) — a setting turned on and off
  //                                                          in place (В7.8, «Full width» of a page): a small switch
  //                                                          at the right, the press flips it and calls onSelect(on),
  //                                                          the menu stays;
  //   { label, icon | svg, items: [...] | () => [...] }      an item that opens a submenu at its side: on hover, a click
  //                                                          or →; ← and Escape go back to it;
  //   { separator }  { head: 'text' }  { group: 'text' } — the caption of a group of a list (13/600)
  //   { tabs: [{ id, label }], selected, label, look, onSelect(id) } — a row of tabs at the top (В7.27, folders' look
  //                                                          by default: «Upload | Link» of a picture of a document);
  //                                                          the caller draws the card again with update();
  //   { hint: 'text' } — a faint line under a list;  { skeleton: n } — n rows of the skeleton (В7.87) of a list not
  //                                                          read yet
  //   { field: { value, placeholder, filter, search, onEnter(v), onInput(v) } }   a field at the top: Enter gives its
  //                                                          words; with `filter` the typing hides the items and cells
  //                                                          that do not have the words in their label or `keys`;
  //                                                          `search` — the field 36 with the magnifier, no border. The
  //                                                          field outlives update(): the caret and the typing stay.
  //                                                          In a driven menu (focus: false) the field keeps the focus:
  //                                                          ↑ ↓ move the lit item, Enter picks it;
  //   { grid: [{ label, title, keys, onSelect }] }           a grid of cells (emoji), 10 in a row.
  //   { grid: [...], sizes: true }                         the sizes of a tile: 4 in a row, a cell { label, shape: { w, h }
  //                                                          (px), on } — the shape over its words, the size now lit.
  //
  // opts: { focus: false } — the menu leaves the focus where it is (the «/» menu: the typing stays in the text) and the
  // caller drives it with the returned move(±1) and pick(); { width, subWidth, maxHeight, onClose, label }.
  // Returns { el, move(d), pick(), update(items) (the submenu goes), updateSub() (the open submenu drawn again from its
  // items(), in its place), close(), open }.
  let menuCleanup = null;
  let menuCtl = null;
  // The top edge of a card in this window: in a tile of the board — the bottom of its head (LexMessage.topEdge).
  const topEdge = (pad) => (global.LexMessage && global.LexMessage.topEdge ? global.LexMessage.topEdge(pad) : pad);
  function menuHost(id) {
    let host = document.getElementById(id);
    if (!host) {
      host = el('div.wc-menu#' + id, { role: 'menu', hidden: true });
      document.body.append(host);
    }
    return host;
  }
  function closeSub() {
    const sub = document.getElementById('wc-menu-sub');
    // The card goes with its submenu: the next submenu is a new card, never this one moved to another item.
    if (sub) sub.remove();
    if (menuCtl) { menuCtl.subOf = null; menuCtl.subIt = null; }
    const main = document.getElementById('wc-menu');
    if (main) main.querySelectorAll('.wc-menu-item.is-open').forEach((n) => n.classList.remove('is-open'));
  }
  function closeMenu() {
    const host = document.getElementById('wc-menu');
    closeSub();
    if (host) {
      host.hidden = true;
      host.replaceChildren();
      host.className = 'wc-menu';
      host.style.width = ''; host.style.maxHeight = '';
    }
    if (menuCleanup) { menuCleanup(); menuCleanup = null; }
    const ctl = menuCtl;
    menuCtl = null;
    if (ctl) { ctl.open = false; if (ctl.onClose) ctl.onClose(); }
  }

  // Значок пункта меню. Обычно это наш встроенный контур (`icon`), но пункту
  // можно дать `iconUrl` — тогда рисуется картинка по адресу: так привязанная
  // страница носит значок СВОЕГО сайта, а не общий значок звена.
  //
  // Адрес пишет чужой сайт, поэтому узел собирается руками, а не подстановкой в
  // разметку. Не доехало (сайт держит значок не по /favicon.ico, сеть, CSP) —
  // на его место встаёт обычный контур: сломанная картинка в ряду читается как
  // поломка окна.
  function menuIcon(it) {
    if (!it.iconUrl) return it.icon ? icon(it.icon) : null;
    const img = el('img.wc-menu-fav', { alt: '' });
    img.addEventListener('error', () => {
      const fallback = icon(it.icon || 'link');
      if (img.parentElement) img.parentElement.replaceChild(fallback, img);
    });
    img.src = it.iconUrl;
    return img;
  }

  // A mark drawn by the caller (an svg node or the marks of lex-section.js) in place of a named icon.
  function itemIcon(it) {
    if (it.lead && typeof it.lead === 'object') return el('span.wc-menu-lead', {}, [it.lead]);
    if (it.svg && typeof it.svg === 'object') return it.svg.cloneNode(true);
    return menuIcon(it);
  }

  const wordsOf = (it) => `${it.label || ''} ${it.keys || ''}`.toLowerCase();

  // The cards of one menu: the main one (#wc-menu) and the submenu at its side (#wc-menu-sub).
  function fillCard(host, list, ctl, level) {
    host.classList.toggle('is-notes', list.some((it) => it && it.note));
    // The field drawn before stays the same node (update() of a menu that searches): its focus, caret and words live on.
    const kept = list.some((it) => it && it.field) ? host.querySelector(':scope > .wc-menu-fieldrow') : null;
    const nodes = list.filter(Boolean).map((it) => {
      if (it.separator) return el('.wc-menu-sep');
      if (it.head) return el('.wc-menu-head', { text: it.head });
      if (it.group) return el('.wc-menu-group', { text: it.group });
      if (it.hint) return el('.wc-menu-hint', { text: it.hint });
      if (it.tabs) {
        const row = tabs({ items: it.tabs, selected: it.selected, label: it.label || '', look: it.look || 'folders', onSelect: it.onSelect });
        return el('.wc-menu-tabs', {}, [row]);
      }
      if (it.skeleton) {
        const K = global.LexSkeleton;
        return K && K.menuRow ? K.list(K.menuRow, it.skeleton) : el('.wc-menu-hint', { text: '' });
      }
      if (it.field && kept) { kept.__spec = it.field; return kept; }
      if (it.field) {
        const input = el('input.wc-menu-field', { type: 'text', placeholder: it.field.placeholder || '', 'aria-label': it.field.placeholder || 'Search', autocomplete: 'off', spellcheck: 'false' });
        const row = el('.wc-menu-fieldrow' + (it.field.search ? '.is-search' : ''), {}, it.field.search ? [icon('search'), input] : [input]);
        row.__spec = it.field;
        input.value = it.field.value || '';
        input.addEventListener('input', () => {
          const f = row.__spec;
          if (f.filter) filterCard(host, input.value);
          if (f.onInput) f.onInput(input.value);
        });
        input.addEventListener('keydown', (e) => {
          const f = row.__spec;
          // A driven menu: the field keeps the focus, the arrows move the lit item, Enter picks it.
          if (!ctl.focus && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.isComposing) {
            e.preventDefault();
            ctl.move(e.key === 'ArrowDown' ? 1 : -1);
            return;
          }
          if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            if (!ctl.focus && ctl.pick()) return;
            const first = f.filter && host.querySelector('.wc-menu-item:not([hidden]):not([disabled])');
            if (f.onEnter) { if (f.onEnter(input.value) !== false) closeMenu(); }
            else if (first) first.click();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            const first = host.querySelector('.wc-menu-item:not([hidden]):not([disabled])');
            if (first) first.focus();
          }
        });
        return row;
      }
      if (it.grid) {
        return el('.wc-menu-grid' + (it.sizes ? '.is-sizes' : ''), { role: 'group' }, it.grid.map((c) => {
          const b = el('button.wc-menu-item.is-cell' + (it.sizes ? '.is-size' : '') + (c.on ? '.is-on' : ''), { type: 'button', role: 'menuitem', title: c.title || null, 'aria-label': c.title || c.label, disabled: c.disabled ? true : null, dataset: { words: wordsOf(c) + ' ' + (c.title || '').toLowerCase() } });
          // A cell of sizes (⋯ of a tile, the designer's): the shape of the size drawn small over its words.
          if (it.sizes && c.shape) b.append(el('i', { style: { width: `${c.shape.w}px`, height: `${c.shape.h}px` } }), el('span', { text: c.label }));
          else b.textContent = c.label;
          b.addEventListener('click', () => { closeMenu(); c.onSelect(); });
          return b;
        }));
      }
      const choice = it.checked === true || it.checked === false;
      const flip = it.switch === true || it.switch === false;
      const words = it.note || it.why
        ? el('span.wc-menu-words', {}, [el('span.wc-menu-label', { text: it.label }), el(it.note ? 'span.wc-menu-note' : 'span.wc-menu-why', { text: it.note || it.why })])
        : el('span.wc-menu-label', { text: it.label });
      const sub = !!it.items;
      const b = el('button.wc-menu-item' + (it.danger ? '.is-danger' : '') + (it.checked ? '.is-checked' : '') + (flip ? '.is-switch' : '') + (it.strong ? '.is-strong' : ''), {
        type: 'button', role: choice ? 'menuitemradio' : flip ? 'menuitemcheckbox' : 'menuitem',
        'aria-checked': choice ? String(!!it.checked) : flip ? String(!!it.switch) : null,
        'aria-haspopup': sub ? 'menu' : null, disabled: it.disabled ? true : null, dataset: { words: wordsOf(it) },
        onclick: (e) => {
          if (it.disabled) return;
          // The card of a submenu that appeared under a still mouse: this click was meant for the row under it.
          if (level > 0 && subClickHeld(b, e)) return;
          if (sub) { openSub(b, it, ctl, true); return; }
          // A switch flips where it stands: the menu stays open, the item says its new state.
          if (flip) {
            const on = b.getAttribute('aria-checked') !== 'true';
            b.setAttribute('aria-checked', String(on));
            it.onSelect(on);
            return;
          }
          closeMenu(); it.onSelect();
        },
      }, [itemIcon(it), words,
        it.kbd ? el('span.wc-menu-kbd', { text: it.kbd }) : null,
        sub ? el('span.wc-menu-more', {}, [icon('chevron')]) : null,
        it.checked ? el('span.wc-menu-check', {}, [icon('tick')]) : null,
        flip ? el('span.wc-menu-switch', { 'aria-hidden': 'true' }, [el('i')]) : null]);
      b.addEventListener('mouseenter', () => {
        // One lit item, as in Notion: the cursor takes the keyboard's place (unless one types into the field).
        if (!ctl.focus) ctl.setActive(b);
        else if (!(document.activeElement && document.activeElement.classList.contains('wc-menu-field'))) b.focus({ preventScroll: true });
        if (level === 0) {
          clearTimeout(ctl.subTimer);
          // A submenu open stays a little longer (250 ms) while the pointer crosses the items on its way to it, as the
          // menus of macOS do: the pointer reaching the submenu keeps it (openSub, mouseenter).
          const wait = ctl.subOf && ctl.subOf !== b ? 250 : 60;
          if (sub) ctl.subTimer = setTimeout(() => openSub(b, it, ctl, false), wait);
          else if (ctl.subOf) ctl.subTimer = setTimeout(closeSub, Math.max(120, wait));
        }
      });
      return b;
    });
    // A card drawn again keeps what did not change: the field, and the quiet rows (a caption, a line, a hint, a
    // skeleton) equal to the ones drawn before stay the same nodes in their place; only the rest goes and comes.
    const quiet = (n) => n !== kept && !n.matches('button') && !n.querySelector('button, input');
    const before = [...host.children].filter(quiet);
    const want = nodes.map((n) => {
      if (!quiet(n)) return n;
      const at = before.findIndex((o) => o.outerHTML === n.outerHTML);
      return at < 0 ? n : before.splice(at, 1)[0];
    });
    const keep = new Set(want);
    for (const c of [...host.children]) if (!keep.has(c)) c.remove();
    want.forEach((n, i) => { const at = host.children[i]; if (at !== n) host.insertBefore(n, at || null); });
  }
  // What a list of rows shows, as one string: two equal strings draw the same card.
  function sigOf(list) {
    return list.map((it) => it ? [it.label, it.group, it.hint, it.skeleton, it.separator, it.head, it.kbd, it.why, it.note,
      it.strong, it.disabled, it.checked, it.icon, it.items ? 1 : 0, it.lead && it.lead.outerHTML].join('\u0001') : '').join('\u0002');
  }
  function filterCard(host, words) {
    const w = words.trim().toLowerCase();
    host.querySelectorAll('.wc-menu-item').forEach((b) => { b.hidden = !!w && !(b.dataset.words || '').includes(w); });
    host.querySelectorAll('.wc-menu-grid').forEach((g) => { g.hidden = ![...g.children].some((c) => !c.hidden); });
  }
  function openSub(item, it, ctl, focusFirst) {
    if (ctl.subOf === item) { if (focusFirst) focusIn(document.getElementById('wc-menu-sub')); return; }
    closeSub();
    const sub = menuHost('wc-menu-sub');
    sub.className = 'wc-menu is-sub';
    // A mouse click on it waits for the mouse to move over it (the keys pick at once, subClickHeld).
    armSub(sub);
    if (ctl.subWidth) sub.style.width = ctl.subWidth + 'px';
    sub.onmouseenter = () => { if (menuCtl === ctl) clearTimeout(ctl.subTimer); };
    const list = (typeof it.items === 'function' ? it.items() : it.items) || [];
    fillCard(sub, list, ctl, 1);
    sub.__sig = sigOf(list);
    sub.hidden = false;
    item.classList.add('is-open');
    ctl.subOf = item;
    ctl.subIt = it;
    placeSub(sub, item);
    if (focusFirst) focusIn(sub);
  }
  // The submenu at the right of its item (at the left when the window has no room), its top at the item's, inside the
  // window; a long one scrolls inside (max-height of .wc-menu).
  // Never level with its own item but by its first row, never over it (06.12.2026: Gennady chose high in «+», the turn
  // went xhigh — the card of the levels stood pushed up from the bottom with «xhigh» level with the model's row). No room
  // below — wholly above the item; no room at a side (a narrow tile) — above the item, or under it.
  function placeSub(sub, item) {
    const r = item.getBoundingClientRect();
    const m = sub.getBoundingClientRect();
    const pad = 8;
    const edge = topEdge(pad);
    const W = window.innerWidth;
    const H = window.innerHeight;
    let left = r.right + 6;
    let top = r.top - 6;
    if (left + m.width > W - pad) left = r.left - m.width - 6;
    if (left >= pad) {
      // No room below: the card goes wholly above its item, not pushed up beside it. Pushed up (before 06.12.2026, a chat
      // at the bottom of the board) it put «xhigh» level with the row «Opus 5.5 · low»: the mouse moved straight right
      // and the click took xhigh. Above, no item of the card is level with the row; no room above either — pushed up.
      if (top + m.height > H - pad) top = r.top - 2 - m.height >= edge ? r.top - 2 - m.height : Math.max(edge, H - pad - m.height);
    } else {
      left = Math.max(pad, Math.min(r.left, W - pad - m.width));
      if (r.top - 4 - m.height >= edge) top = r.top - 4 - m.height;
      else if (r.bottom + 4 + m.height <= H - pad) top = r.bottom + 4;
      else top = Math.max(edge, H - pad - m.height);   // no room anywhere: the arming below still guards the click
    }
    sub.style.left = left + 'px';
    sub.style.top = top + 'px';
  }
  // The last place of the mouse in this window (armSub).
  let lastPointer = null;
  try { document.addEventListener('pointermove', (e) => { lastPointer = [e.clientX, e.clientY]; }, { capture: true, passive: true }); } catch (_) { /* no document */ }
  // A submenu takes a mouse click only after the mouse has moved over it (06.12.2026): a card that appeared under a
  // still pointer must not take the click meant for the row under it. A finger, a pen and the keys are not held back.
  function armSub(sub) {
    sub.__armed = false;
    // Where the mouse stood when the card appeared: a browser reports a move when a card appears under a still pointer.
    const at = lastPointer;
    sub.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || !at || Math.abs(e.clientX - at[0]) + Math.abs(e.clientY - at[1]) >= 2) sub.__armed = true;
    });
    sub.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') sub.__armed = true; }, true);
  }
  function subClickHeld(b, e) {
    const sub = b.closest && b.closest('#wc-menu-sub');
    return !!(sub && sub.__armed === false && e && e.detail > 0);
  }
  function focusIn(host) {
    const f = host && (host.querySelector('.wc-menu-field') || host.querySelector('.wc-menu-item:not([hidden]):not([disabled])'));
    if (f) f.focus({ preventScroll: true });
  }

  function menu(anchor, items, opts) {
    closeMenu();
    opts = opts || {};
    const host = menuHost('wc-menu');
    const focus = opts.focus !== false;
    const ctl = {
      el: host, open: true, focus, onClose: opts.onClose || null, subOf: null, subIt: null, subTimer: 0, active: null, subWidth: opts.subWidth || 0,
      setActive(b) {
        if (ctl.active) ctl.active.classList.remove('is-active');
        ctl.active = b || null;
        if (b) { b.classList.add('is-active'); b.scrollIntoView({ block: 'nearest' }); }
      },
      move(d) {
        const list = [...host.querySelectorAll('.wc-menu-item:not([hidden]):not([disabled])')];
        if (!list.length) return;
        const at = list.indexOf(ctl.active);
        ctl.setActive(list[at < 0 ? (d > 0 ? 0 : list.length - 1) : (at + d + list.length) % list.length]);
      },
      pick() { if (ctl.active) { ctl.active.click(); return true; } return false; },
      update(next) { closeSub(); fillCard(host, next.filter(Boolean), ctl, 0); ctl.active = null; if (!focus) ctl.move(1); },
      updateSub() {
        const sub = document.getElementById('wc-menu-sub');
        if (!ctl.subOf || !ctl.subIt || !sub || sub.hidden || !ctl.subOf.isConnected) return;
        const list = (typeof ctl.subIt.items === 'function' ? ctl.subIt.items() : ctl.subIt.items) || [];
        // The same rows stay the same nodes: a list that came again unchanged draws nothing.
        const sig = sigOf(list);
        if (sig === sub.__sig) return;
        sub.__sig = sig;
        const keep = sub.scrollTop;
        fillCard(sub, list, ctl, 1);
        placeSub(sub, ctl.subOf);
        sub.scrollTop = keep;
      },
      close: closeMenu,
    };
    menuCtl = ctl;
    if (opts.label) host.setAttribute('aria-label', opts.label);
    host.classList.toggle('is-driven', !focus);
    if (opts.width) host.style.width = opts.width + 'px';
    if (opts.maxHeight) host.style.maxHeight = opts.maxHeight + 'px';
    fillCard(host, items.filter(Boolean), ctl, 0);

    host.hidden = false;

    // Place it after it is measurable, and flip it when it would fall off.
    const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
    const m = host.getBoundingClientRect();
    const pad = 8;
    let left = Math.min(r.left, window.innerWidth - m.width - pad);
    let top = r.bottom + 4;
    if (top + m.height > window.innerHeight - pad) top = r.top - m.height - 4;
    top = Math.max(topEdge(pad), top);
    host.style.left = Math.max(pad, left) + 'px';
    host.style.top = top + 'px';

    const inside = (t) => host.contains(t) || (document.getElementById('wc-menu-sub') || host).contains(t);
    const onDown = (e) => { if (!inside(e.target)) closeMenu(); };
    const onKey = (e) => {
      const sub = document.getElementById('wc-menu-sub');
      const inSub = sub && !sub.hidden && sub.contains(document.activeElement);
      // Back from the submenu to its item; a driven menu gives the keys back to its field.
      const back = () => {
        const item = ctl.subOf;
        closeSub();
        const field = !focus && host.querySelector('.wc-menu-field');
        if (field) { field.focus({ preventScroll: true }); if (item) ctl.setActive(item); } else if (item) item.focus();
      };
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        if (ctl.subOf) back(); else closeMenu();
        return;
      }
      // A driven menu takes the keys only in its submenu, when the keys went there (Enter on an item with a list).
      if (!focus && !inSub) return;
      const card = inSub ? sub : host;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (document.activeElement && document.activeElement.classList.contains('wc-menu-field') && e.key === 'ArrowDown') return;
        const list = [...card.querySelectorAll('.wc-menu-item:not([hidden]):not([disabled])')];
        if (!list.length) return;
        e.preventDefault();
        const at = list.indexOf(document.activeElement);
        list[at < 0 ? 0 : (at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length].focus({ preventScroll: false });
      } else if (e.key === 'ArrowRight' && !inSub && document.activeElement && document.activeElement.getAttribute('aria-haspopup')) {
        e.preventDefault(); document.activeElement.click();
      } else if (e.key === 'ArrowLeft' && inSub) {
        e.preventDefault(); back();
      }
    };
    // A scroll inside the menu (a long list) is not a scroll of the page under it.
    const onScroll = (e) => { if (!inside(e.target)) closeMenu(); };
    // Deferred: the very pointerdown that opened the menu would otherwise
    // close it again on the way back up the document.
    setTimeout(() => {
      if (menuCtl !== ctl) return;
      document.addEventListener('pointerdown', onDown, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', closeMenu);
      window.addEventListener('scroll', onScroll, true);
    }, 0);
    menuCleanup = () => {
      clearTimeout(ctl.subTimer);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', closeMenu);
      window.removeEventListener('scroll', onScroll, true);
    };
    if (focus) focusIn(host);
    else ctl.move(1);
    return ctl;
  }

  // ── The bar over a selection (В7.91) ─────────────────────────────────────
  // A row of the items of the menu over chosen text: the look of the menu card (В7.8), items in a row, 32 for a
  // cursor, 44 for a finger. It never takes the focus (a press keeps the selection of the text) and is not closed by
  // a press elsewhere: the one who shows it hides it.
  // items: [{ glyph | icon | svg, title, kbd, on, onSelect }, { separator }]. Returns { el, update(items), place(rect), close() }.
  function toolbar(rect, items) {
    const host = menuHost('wc-toolbar');
    host.className = 'wc-menu is-bar';
    host.setAttribute('role', 'toolbar');
    const paint = (list) => host.replaceChildren(...list.filter(Boolean).map((it) => {
      if (it.separator) return el('.wc-menu-sep');
      const b = el('button.wc-menu-item.is-tool' + (it.on ? '.is-on' : ''), {
        type: 'button', title: it.kbd ? `${it.title}  ${it.kbd}` : it.title, 'aria-label': it.title, 'aria-pressed': it.on == null ? null : String(!!it.on),
      }, [it.glyph ? el('span.wc-menu-glyph', { text: it.glyph, dataset: { g: it.glyphStyle || '' } }) : itemIcon(it),
        it.label ? el('span.wc-menu-label', { text: it.label }) : null]);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => it.onSelect(b, e));
      return b;
    }));
    const place = (r) => {
      host.hidden = false;
      const m = host.getBoundingClientRect();
      const pad = 8;
      let top = r.top - m.height - 8;
      if (top < pad) top = r.bottom + 8;
      const left = Math.max(pad, Math.min(r.left, window.innerWidth - m.width - pad));
      host.style.left = left + 'px';
      host.style.top = top + 'px';
    };
    paint(items);
    place(rect);
    return {
      el: host,
      update(list) { paint(list); },
      place,
      close() { host.hidden = true; host.replaceChildren(); },
    };
  }

  // ── The head of a sheet (В7.15, 2026-11-21) ──────────────────────────────
  // One for the whole of Lex: the title 16/650 at the left, the cross — an icon button of 44 — at the right, 60 high,
  // a line under it. Every sheet of the page takes it through sheet(); a window drawing a sheet of its own takes it
  // here. The iPhone: LexSheetHead (Parts/SheetHead.swift).
  function sheetHead(title, onClose) {
    return el('.wc-sheet-head', {}, [el('h2', { text: title }), iconBtn('x', 'Close', onClose)]);
  }

  // ── Sheet (settings and friends) ─────────────────────────────────────────
  function sheet(hostId, title, bodyNodes, onClose) {
    const host = document.getElementById(hostId);
    const returnFocus = document.activeElement;
    function close() {
      host.hidden = true;
      host.replaceChildren();
      document.removeEventListener('keydown', onKey, true);
      try { if (returnFocus && returnFocus.focus) returnFocus.focus(); } catch (_) { /* the place is gone already */ }
      if (onClose) onClose();
    }
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }

    // `lex-fields` — контейнер строк настроек из общего с расширением
    // lex-settings-fields.css: на нём объявлены переменные вида, и страница
    // переопределяет их своими токенами (wc-app.css), чтобы светлая тема
    // продолжала работать.
    const body = el('.wc-sheet-body.lex-fields', {}, bodyNodes);
    // Полоска-ухватка сверху. Она не украшение: это единственное, что говорит
    // «лист можно тянуть» до того, как человек попробует.
    const grip = el('.wc-sheet-grip', { 'aria-hidden': 'true' });
    const head = sheetHead(title, close);
    const card = el('.wc-sheet-card', {}, [grip, head, body]);
    host.replaceChildren(card);
    host.hidden = false;
    host.onpointerdown = (e) => { if (e.target === host) close(); };
    document.addEventListener('keydown', onKey, true);

    // ── Смахнуть вниз ──────────────────────────────────────────────────────
    // Системный лист iOS закрывается протяжкой вниз, и палец пробует это
    // первым делом. Тянем только за ШАПКУ и ухватку: если тянуть за тело,
    // жест отберёт прокрутку у длинного списка настроек.
    let dragging = false, y0 = 0, lastY = 0, lastT = 0, v = 0;
    const onDown = (e) => {
      if (e.pointerType === 'mouse') return;
      dragging = true; y0 = lastY = e.clientY; lastT = e.timeStamp; v = 0;
      card.style.transition = 'none';
    };
    const onMove = (e) => {
      if (!dragging) return;
      const dy = Math.max(0, e.clientY - y0);      // вверх лист не тянется
      const dt = Math.max(1, e.timeStamp - lastT);
      v = (e.clientY - lastY) / dt;
      lastY = e.clientY; lastT = e.timeStamp;
      card.style.transform = 'translateY(' + dy + 'px)';
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      card.style.transition = '';
      const dy = Math.max(0, lastY - y0);
      // Далеко ИЛИ быстро — те же два условия, что у шторки, и по той же
      // причине: короткий быстрый флик и медленная длинная протяжка обязаны
      // работать оба.
      if (dy > card.getBoundingClientRect().height * 0.3 || v > 0.5) {
        card.style.transform = 'translateY(100%)';
        setTimeout(close, 180);
      } else {
        card.style.transform = '';
      }
    };
    [grip, head].forEach((n) => n.addEventListener('pointerdown', onDown, { passive: true }));
    card.addEventListener('pointermove', onMove, { passive: true });
    card.addEventListener('pointerup', onUp, { passive: true });
    card.addEventListener('pointercancel', onUp, { passive: true });

    return { close, body };
  }

  // What a conversation is called on screen, in ONE place.
  //
  // It was in two: the sidebar fell back to the first message, and the header
  // fell back to «Новый чат». So opening an existing but unnamed conversation
  // put «Новый чат» in the header over a thread with ten turns in it, and the
  // browser tab said just «Lex». The reader was looking at a real conversation
  // that the interface was calling a new one.
  //
  // `untitled` is deliberately reported separately: the fallback is a display
  // convenience, NOT a name. Renaming an unnamed conversation must open an
  // EMPTY field, not one pre-filled with a sentence the person never chose.
  //
  // ЗАПАСНОЙ ТЕКСТ БОЛЬШЕ НЕ ПЕРВАЯ ФРАЗА БЕСЕДЫ, и не по недосмотру: строка
  // списка приходит с сервера БЕЗ содержимого переписки (docs/PLAN-CHAT-LIST.md,
  // решение 5), то есть подставлять сюда нечего и незачем — фразу пришлось бы
  // выпрашивать отдельным запросом на каждую строку, ровно тем, от чего
  // уходили. Заглушка временная: имя считается на сервере и доезжает следом
  // (WC_FILL_TITLES), после чего строка перерисовывается.
  function conversationTitle(item) {
    // The title as every screen shows it: no Profi.ru order number (lex-agent-words.js).
    const t = global.LexAgentWords ? global.LexAgentWords.shown((item && item.title) || '') : ((item && item.title) || '').trim();
    if (t) return { text: t, untitled: false };
    // No name yet: the first words of its first message (`first`: lex_flow says them, the chat open here knows its own) — a chat
    // is never «Untitled» (Gennady 29.12.2026). Nothing said there at all — «New chat».
    const first = String((item && item.first) || '').replace(/\s+/g, ' ').trim();
    return { text: first || 'New chat', untitled: true };
  }

  // The balance of the account: one rule on the page, the Mac and the iPhone (LexChatMoney.formatBalance — cut down to
  // the cent, four digits under a cent). The fallback below is the same rule, for a page that lost lex-chat-money.js.
  function fmtMoney(usd) {
    const M = global.LexChatMoney;
    if (M && typeof M.formatBalance === 'function') return M.formatBalance(usd);
    if (usd === null || usd === undefined || usd === '' || !Number.isFinite(Number(usd))) return '—';
    const n = Number(usd);
    const digits = n !== 0 && Math.abs(n) < 0.01 ? 4 : 2;
    const f = Math.pow(10, digits);
    const cut = Math.floor(Math.abs(n) * f + 1e-6) / f;
    return (n < 0 && cut > 0 ? '-$' : '$') + cut.toFixed(digits);
  }

  // Tabs (ios/Lex/STANDARD.md В7.27, 2026-11-14): a row of pills under the bar of a chat, one of
  // them chosen — «Люди · 52», «Работа · 104», «Всё» over the feed «Разбор». 44 high, radius 22,
  // 15/650, 6 apart; the chosen one is the main button (--accent, --accent-fg), the others second
  // buttons (--bg-hover). tabs({ label, items: [{ id, label, mark }], selected, onSelect(id) }) → the row;
  // row.update(items, selected) puts new words (the numbers) without a new press.
  // look: 'folders' — the folders of Telegram (В7.27, «Вкладки папок», Gennady 30.11.2026, «Messengers»): words in a row
  // on a line, the chosen one --fg with a bar under it, the others --fg-muted; an item's `unread` — a number in a pill
  // after the word; an item's `pull` — what the tab is when it is pulled out onto the board (lex-board.js
  // `__boardPull`, `data-board-pull`): pressed and moved, it comes out as a block of its own. o.onAgain(id) — the chosen
  // tab pressed again. look: 'words' — the same row with the look of the big words of the iPhone's lists (В7.152): no bar
  // under the chosen one, the number in --attention with no plate; over the chats of the sidebar (01.01.2027).
  function tabs(o) {
    const words = o.look === 'words';
    const folders = words || o.look === 'folders';
    const root = el(words ? 'div.wc-tabs.is-folders.is-words' : folders ? 'div.wc-tabs.is-folders' : 'div.wc-tabs', { role: 'tablist', 'aria-label': o.label || '' });
    let selected = o.selected;
    let items = o.items || [];
    const paint = () => {
      const kept = new Map([...root.children].map((b) => [b.dataset.id, b]));
      const next = items.map((it) => {
        const b = kept.get(it.id) || el('button.wc-tab', { type: 'button', role: 'tab', dataset: { id: it.id } });
        // it.mark — the paths of a mark (24 box): the pill shows the mark, the label is its name for the reader.
        if (it.mark && global.LexSection) {
          b.replaceChildren(global.LexSection.markSvg(it.mark, 18, 1.8));
          b.setAttribute('aria-label', it.label);
          b.title = it.label;
        } else if (folders) {
          const n = Math.max(0, Math.floor(Number(it.unread) || 0));
          // Its word and number are drawn only when they changed (07.12.2026, the motion check tab-row-switch: a press on a
          // tab drew every word of the row anew).
          const said = `${it.label}#${n}`;
          if (b.dataset.said !== said) {
            // The word stays its node when only the number comes or goes (12.12.2026: the tabs of a list read after its
            // card stood got their numbers, and each word was drawn anew).
            let w = b.querySelector(':scope > .wc-tab-word');
            if (!w) { b.replaceChildren(); w = el('span.wc-tab-word', { text: it.label }); b.appendChild(w); } else if (w.textContent !== it.label) w.textContent = it.label;
            let c = b.querySelector(':scope > .wc-tab-count');
            const t = n > 999 ? '999+' : String(n);
            if (n && !c) { c = el('span.wc-tab-count', { text: t }); b.appendChild(c); } else if (n && c.textContent !== t) c.textContent = t; else if (!n && c) c.remove();
            b.dataset.said = said;
          }
          b.setAttribute('aria-label', n ? `${it.label}, ${n} unread` : it.label);
        } else if (b.textContent !== it.label) b.textContent = it.label;
        if (it.pull) { b.dataset.boardPull = '1'; b.dataset.boardPullNow = '1'; b.__boardPull = it.pull; }
        else if (b.__boardPull) { delete b.dataset.boardPull; delete b.dataset.boardPullNow; b.__boardPull = null; }
        b.setAttribute('aria-selected', String(it.id === selected));
        b.tabIndex = it.id === selected ? 0 : -1;
        if (!b.dataset.wired) {
          b.dataset.wired = '1';
          b.addEventListener('click', () => {
            // the chosen tab pressed again: o.onAgain(id), if the list wants it (lex-flow.js: «All» takes its order anew)
            if (b.dataset.id === selected) { if (o.onAgain) o.onAgain(selected); return; }
            selected = b.dataset.id;
            paint();
            if (o.onSelect) o.onSelect(selected);
          });
        }
        return b;
      });
      // In place: a tab that stays keeps its node where it is (its focus, its press, the scroll of the row).
      const stay = new Set(next);
      for (const n of [...root.children]) if (!stay.has(n)) n.remove();
      next.forEach((n, i) => { if (root.children[i] !== n) root.insertBefore(n, root.children[i] || null); });
    };
    // The arrows move along the row, as in any row of tabs.
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const list = [...root.children];
      const at = list.indexOf(document.activeElement);
      if (at < 0) return;
      e.preventDefault();
      const next = list[(at + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
      next.focus();
      next.click();
    });
    paint();
    root.update = (next, sel) => {
      if (next) items = next;
      if (sel != null) selected = sel;
      paint();
    };
    return root;
  }

  global.WcUI = {
    el, icon, iconBtn, toast, modal, confirm, prompt, menu, closeMenu, toolbar, sheet, sheetHead, fmtMoney,
    conversationTitle, tabs,
  };
})(typeof self !== 'undefined' ? self : globalThis);
