// lex-step-popup.js — the window of the price of a step (В7.55 of ios/Lex/STANDARD.md): one part
// for the page lex-me.club/app (the Mac app shows the same page) and every window of the
// extension. The iPhone draws the same words as a sheet (ios/Lex/Lex/Parts/StepCostSheet.swift).
//
// What it shows comes ready from LexChatMoney.stepView (lex-chat-money.js): on top one line — the
// price of the step, then « · » and the model, its effort and the way of paying (03.12.2026); then
// the parts of the step, a row each with tokens and dollars, the parts of the tools under one small
// heading — or, for a step with `flow` (03.12.2026), request by request: «Шаг N · <label>» with its
// tokens and dollars, its rows moved in under it, a call's arguments a small second line; at the bottom, over a line, the tokens read and written and the requests to the model.
// Nothing is counted here.
//
//   LexStepPopup.build(view, { dark }) → Node — the card alone (dark: the extension's windows,
//     which have no light theme; the page takes the tokens of its theme);
//   LexStepPopup.attach(anchor, getView, { dark }) — the card opens when the mouse comes onto
//     the anchor (the price under a step; in the extension the number on top too) and closes a
//     moment after it leaves the anchor and the card — the mouse may go into the card and scroll a
//     long step there (its height is held by lex-message.css); getView() is asked at every opening, so the
//     card is always of the newest money. A finger does not open it;
//   LexStepPopup.refresh(anchor) — the card is open on this anchor: draw it anew (the live
//     number of a step that goes).
//
// Its look — .lex-step-popup* in lex-message.css: that sheet is loaded by every place.
// No chrome.*: the extension and the page load the same file.
(function (root) {
  'use strict';

  const HIDE_DELAY_MS = 180;
  const GAP = 6;
  const EDGE = 8;

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null && text !== '') n.textContent = text;
    return n;
  }

  function rowNode(r) {
    const row = el('div', 'lex-step-popup-row');
    const label = el('div', 'lex-step-popup-label');
    label.appendChild(el('span', 'lex-step-popup-name', r.label));
    if (r.note) label.appendChild(el('span', 'lex-step-popup-note', r.note));
    if (r.args) label.appendChild(el('span', 'lex-step-popup-args', r.args));
    row.appendChild(label);
    row.appendChild(el('span', 'lex-step-popup-tokens', r.tokens || ''));
    row.appendChild(el('span', 'lex-step-popup-usd', r.usd));
    if (r.key) row.dataset.part = r.key;
    return row;
  }

  function build(view, opts) {
    const v = view || {};
    const o = opts || {};
    const card = el('div', 'lex-step-popup' + (o.dark ? ' is-dark' : '') + (v.live ? ' is-live' : ''));
    card.setAttribute('role', 'tooltip');

    // The head is one line that wraps as text: the price, then each piece of meta after « · ». The space before the dot
    // does not break (no line starts with «·»); a piece without spaces (a model, an effort) is not broken inside.
    const head = el('div', 'lex-step-popup-head');
    head.appendChild(el('span', 'lex-step-popup-price', v.price || '$?'));
    const meta = Array.isArray(v.meta) ? v.meta.filter(Boolean) : [];
    if (meta.length) {
      const rest = el('span', 'lex-step-popup-meta');
      for (const m of meta) {
        rest.appendChild(document.createTextNode('\u00a0· '));
        rest.appendChild(el('span', /\s/.test(m) ? 'lex-step-popup-seg' : 'lex-step-popup-seg is-whole', m));
      }
      head.appendChild(rest);
    }
    card.appendChild(head);

    const items = Array.isArray(v.items) ? v.items : [];
    if (items.length) {
      const parts = el('div', 'lex-step-popup-parts');
      for (const it of items) {
        if (it.kind === 'flow') {
          // A request to the model: its heading with its tokens and dollars, its rows moved in under it.
          const head = rowNode(it.head);
          head.classList.add('is-flow-head');
          parts.appendChild(head);
          for (const r of it.rows) {
            const n = rowNode(r);
            n.classList.add('is-flow');
            parts.appendChild(n);
          }
        } else if (it.kind === 'group') {
          parts.appendChild(el('div', 'lex-step-popup-group', it.title));
          for (const r of it.rows) {
            const n = rowNode(r);
            n.classList.add('is-tool');
            parts.appendChild(n);
          }
        } else if (it.row) {
          parts.appendChild(rowNode(it.row));
        }
      }
      card.appendChild(parts);
    } else if (v.note && !v.live) {
      card.appendChild(el('div', 'lex-step-popup-empty', v.note));
    }

    // The bottom, over a line: the tokens and the requests; in the extension's windows the time of the answer under them
    // (the shared timing chip of «Как замеряется время ответа», which the old tip of the price carried).
    let timing = null;
    if (typeof v.timing === 'function') {
      try { timing = v.timing(); } catch (_) { timing = null; }
      if (!timing || timing.nodeType !== 1) timing = null;
    }
    if (v.stats || timing) {
      const foot = el('div', 'lex-step-popup-foot');
      if (v.stats) foot.appendChild(el('div', 'lex-step-popup-stats', v.stats));
      if (timing) { const row = el('div', 'lex-step-popup-timing'); row.appendChild(timing); foot.appendChild(row); }
      card.appendChild(foot);
    }
    return card;
  }

  // ── The one open card of a document ───────────────────────────────────────
  let host = null;
  let anchorEl = null;
  let hideTimer = null;

  function hostNode() {
    if (host && host.isConnected) return host;
    host = el('div', 'lex-step-popup-host');
    host.addEventListener('pointerenter', () => { clearTimeout(hideTimer); hideTimer = null; });
    host.addEventListener('pointerleave', () => scheduleHide());
    (document.body || document.documentElement).appendChild(host);
    return host;
  }

  function place() {
    if (!host || !anchorEl) return;
    const card = host.firstElementChild;
    if (!card) return;
    const a = anchorEl.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    card.style.maxHeight = '';
    const w = card.offsetWidth;
    let h = card.offsetHeight;
    // Under the anchor when it fits, over it when it does not; fits neither — on the side with
    // more room, and the card scrolls inside: it never covers the number it was opened on. The
    // right edges together when the card would run out on the right (the number on top stands at
    // the right of the window).
    const below = vh - EDGE - (a.bottom + GAP);
    // (in a tile of the board the card stays under the tile's head: LexMessage.topEdge)
    const edge = window.LexMessage && window.LexMessage.topEdge ? window.LexMessage.topEdge(EDGE) : EDGE;
    const above = a.top - GAP - edge;
    let under = true;
    if (h > below) {
      if (h <= above) under = false;
      else {
        under = below >= above;
        h = Math.max(80, Math.floor(under ? below : above));
        card.style.maxHeight = h + 'px';
      }
    }
    let top = under ? a.bottom + GAP : a.top - GAP - h;
    top = Math.max(edge, Math.min(top, vh - EDGE - h));
    let left = a.left;
    if (left + w > vw - EDGE) left = a.right - w;
    left = Math.max(EDGE, Math.min(left, vw - EDGE - w));
    host.style.left = Math.round(left) + 'px';
    host.style.top = Math.round(top) + 'px';
  }

  // The number the card is open on carries .is-step-open: a price under a message shows with its row (В7.78), and the row
  // stays while the mouse reads the card.
  function mark(anchor) {
    if (anchorEl && anchorEl !== anchor && anchorEl.classList) anchorEl.classList.remove('is-step-open');
    anchorEl = anchor;
    if (anchorEl && anchorEl.classList) anchorEl.classList.add('is-step-open');
  }

  function show(anchor) {
    const spec = anchor && anchor._lexStepPopup;
    if (!spec) return;
    const view = spec.getView();
    if (!view) { hide(); return; }
    clearTimeout(hideTimer); hideTimer = null;
    const h = hostNode();
    // Drawn anew on the same number (the money read again, a live step): the card keeps where it was scrolled to.
    const was = anchorEl === anchor && !h.hidden && h.firstElementChild ? h.firstElementChild.scrollTop : 0;
    h.replaceChildren(build(view, spec.opts));
    h.hidden = false;
    mark(anchor);
    place();
    const card = h.firstElementChild;
    if (was && card) card.scrollTop = was;
  }

  function hide() {
    clearTimeout(hideTimer); hideTimer = null;
    mark(null);
    if (host) { host.hidden = true; host.replaceChildren(); }
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, HIDE_DELAY_MS);
  }

  function attach(anchor, getView, opts) {
    if (!anchor || typeof getView !== 'function') return;
    const had = !!anchor._lexStepPopup;
    anchor._lexStepPopup = { getView, opts: opts || {} };
    if (had) { if (anchorEl === anchor) show(anchor); return; }
    anchor.addEventListener('pointerenter', (e) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      show(anchor);
    });
    anchor.addEventListener('pointerleave', (e) => {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      if (anchorEl === anchor) scheduleHide();
    });
  }

  function detach(anchor) {
    if (!anchor) return;
    if (anchorEl === anchor) hide();
    if (anchor._lexStepPopup) anchor._lexStepPopup = { getView: () => null, opts: {} };
  }

  function refresh(anchor) {
    if (anchorEl && (!anchor || anchor === anchorEl)) {
      if (!anchorEl.isConnected) { hide(); return; }
      show(anchorEl);
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && anchorEl) hide(); }, true);
    document.addEventListener('scroll', (e) => {
      if (!anchorEl) return;
      // The card's own scroll (a long step on a low window) does not move it.
      if (host && e.target && host.contains(e.target)) return;
      if (!anchorEl.isConnected) { hide(); return; }
      place();
    }, true);
    window.addEventListener('resize', () => { if (anchorEl) hide(); });
  }

  root.LexStepPopup = { build, attach, detach, refresh, hide, isOpenOn: (a) => !!a && a === anchorEl };
})(typeof window !== 'undefined' ? window : globalThis);
