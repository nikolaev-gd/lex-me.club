// lex-send-later.js — sending a text to the client of an order chat later, or at once without the
// model: the words of the lines, the menu of a held button and the sheet of the time, one part for
// every window of the page (lex-profi.js, wc-app.js; styles — lex-send-later.css). The iPhone has
// the same first time and words in Swift (ios/Lex/Lex/SendLater.swift); its menu is the system's
// (Gennady, 2026-11-14).
//
// What decides lives on the server (supabase/migrations/profi_send_later.sql): a box waits in the
// state `scheduled` with its time `sendAt`, the watchman of the database sends it when the time
// comes, by the same path as Send, to the place where the client wrote last at that moment. This
// file only offers times and names them.
//
// The look is the standard of Lex (ios/Lex/STANDARD.md, В7.9 and В7.10): the menu of a held button
// is the common menu В7.8 with the chat dimmed (--scrim) around what will leave; the sheet of the
// time (the board A2 «Blocks» Gennady approved on 2026-12-08: «nothing but the timer… the cross on
// the right, the button below, that is all») is the head of the common sheet В7.15, a card with the
// month (the big grid В7.46, WcCalendar.monthGrid) and a card with the lists of the hour and the
// minute side by side (one over the other in a narrow sheet), and the main button that names the
// chosen time.
//
// Gives global.LexSendLater:
//   firstAt(now)          the time the sheet opens on: in an hour, up to the next 5 minutes (past
//                         midnight — tomorrow)
//   when(at, now)         a time for a line: «today at 18:30», «tomorrow at 09:00», «Thu 19 Nov at 18:00»
//   stamp(at, now)        the time under a waiting message: «Today, 18:30», «Thu 19 Nov, 18:00»
//   scheduledLine(at)     the line of a scheduled box: «Scheduled: tomorrow at 09:00.»
//   menu(o)               the menu of a held button: { anchor, align: 'right'|'left', at: {x, y}, head,
//                         lit, ring, choice, plain, onClose,
//                         items: [{ label, icon: 'clock'|'pencil'|'pin'|…|Node, checked, danger, run() }] }
//                         an item { bar: Node } is the bar of reactions (LexMessage.reactBar), first over the items;
//                         { separator: true } — a line between groups of items
//                         choice — a menu to pick one of several (the speed of a voice message, В7.21):
//                         nothing will leave, so nothing is dimmed; 200 wide; the picked item is
//                         brighter, with a check on the right. plain — the menu of a chat in a list
//                         (В7.33, lex-chat-menu.js): nothing is dimmed, `lit` (the line of the chat)
//                         stands on --bg-hover while the menu is open; at — the menu opens at this
//                         point (the pointer of a right click), not over the anchor. danger — the item
//                         is red (Delete chat). plain without lit is the menu of «⋯» by the button that sends to the client
//                         (В7.23): nothing leaves by opening it. onClose() — the menu went, by any way
//                         an item { label, icon, items: [...] | () => [...] } opens a card at its side (В7.33, «Add to folder»):
//                         by the pointer over it (60 ms), a press or → (then on its first item); ← and Escape go back. An
//                         item of it with `checked: () => boolean` is a tick: a press puts or takes it and the card stays;
//                         { separator: true } — a line
//   pick(o)               the sheet of the time: { text, client, at, layer } → Promise<Date|null>; at — the
//                         time a waiting box already has: the sheet opens on it (up to 5 minutes). text and
//                         client are not shown (the sheet is only the time); the checks read them
(function (global) {
  'use strict';

  const HOUR = 60 * 60 * 1000;
  // The server refuses further (lex_profi_schedule_box): such a date is a slip, not a plan.
  const MAX_DAYS = 60;

  const pad = (n) => String(n).padStart(2, '0');
  const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const dayName = (d) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
  const daysFrom = (n, d) => Math.round((dayStart(d) - dayStart(n)) / (24 * HOUR));

  // The first time of the sheet: in an hour, up to the next 5 minutes — the list of the minutes goes by 5.
  const STEP_MIN = 5;
  function snap(d) {
    const t = new Date(d);
    const extra = (t.getMinutes() % STEP_MIN) * 60000 + t.getSeconds() * 1000 + t.getMilliseconds();
    return extra ? new Date(t.getTime() - extra + STEP_MIN * 60000) : t;
  }
  const firstAt = (now) => snap((now ? new Date(now) : new Date()).getTime() + HOUR);

  function when(t, now) {
    const d = new Date(t);
    if (Number.isNaN(d.getTime())) return '';
    const days = daysFrom(now ? new Date(now) : new Date(), d);
    if (days === 0) return `today at ${hm(d)}`;
    if (days === 1) return `tomorrow at ${hm(d)}`;
    return `${dayName(d)} at ${hm(d)}`;
  }

  function stamp(t, now) {
    const d = new Date(t);
    if (Number.isNaN(d.getTime())) return '';
    const days = daysFrom(now ? new Date(now) : new Date(), d);
    if (days === 0) return `Today, ${hm(d)}`;
    if (days === 1) return `Tomorrow, ${hm(d)}`;
    return `${dayName(d)}, ${hm(d)}`;
  }

  const scheduledLine = (t, now) => `Scheduled: ${when(t, now)}.`;

  // ── parts ───────────────────────────────────────────────────────────────────
  const NS = 'http://www.w3.org/2000/svg';
  function make(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  const PATHS = {
    clock: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
    pencil: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
    // «Send to new chat» of the held arrow (15.12.2026): the pencil over a sheet, the two paths of «New chat» of the head.
    newChat: ['M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7', 'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4Z'],
    send: ['M22 2L11 13', 'M22 2l-7 20-4-9-9-4z'],
    close: ['M6 6l12 12', 'M18 6L6 18'],
    calendar: ['M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M16 3v4', 'M8 3v4', 'M3 10h18'],
    check: ['M5 12l5 5L20 7'],
    // The menu of a chat in a list (В7.33): pin, unpin, read, unread, delete, important.
    pin: ['M12 17v5', 'M8 3h8', 'M9 3v7l-3 4h12l-3-4V3'],
    pinOff: ['M12 17v5', 'M8 3h8', 'M9 3v7l-3 4h12l-3-4V3', 'M3 3l18 18'],
    read: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M8 12l3 3 5-6'],
    unread: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'],
    trash: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
    // Mark as important and Unmark important (part 6): a bell, a bell struck through.
    bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0'],
    bellOff: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.94 1.94 0 0 0 3.4 0', 'M3 3l18 18'],
    // Archive and Unarchive (2026-11-23): a box with its lid; the box with an arrow up out of it.
    archive: ['M3 4h18v4H3z', 'M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8', 'M10 12h4'],
    unarchive: ['M3 4h18v4H3z', 'M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8', 'M12 18v-6', 'M9.5 14.5L12 12l2.5 2.5'],
    // Open in new window (В7.79): a window, an arrow out of its corner.
    window: ['M10 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-4', 'M14 4h6v6', 'M20 4l-9 9'],
    // An item that opens a card at its side.
    more: ['M9 6l6 6-6 6'],
    // Open as a block (wave 4): an arrow up out of the corner, as WcUI's «open».
    open: ['M7 17L17 7', 'M8 7h9v9'],
  };
  function icon(name, size, line) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', String(size || 20));
    s.setAttribute('height', String(size || 20));
    s.setAttribute('aria-hidden', 'true');
    for (const d of PATHS[name] || []) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', String(line || 2));
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      s.appendChild(p);
    }
    return s;
  }

  // ── the menu of a held button ───────────────────────────────────────────────
  // Everything around is dimmed except `lit` (what will leave: the field with its arrow, or the
  // answer of the model); `ring` gets a light ring. The dim is a hole cut by a shadow over the real
  // element, so nothing moves and nothing is copied. A press anywhere else, Escape, a scroll or a
  // resize closes it. A feed that put its place right by itself (a message came) under a message that stands where it
  // stood on the screen is no scroll (29.12.2026).
  let closeOpen = null;
  function menu(o) {
    if (closeOpen) closeOpen();
    const host = document.body;
    let sub = null;           // the card at the side of an item: { el, host, timer }
    const catcher = make('div', 'lex-sl-catcher');
    // A menu of choice dims nothing: nothing of the chat will leave by it. Nor does a plain menu: the
    // menu of a chat in a list, whose line only lights up, and «⋯» under a draft (В7.23), which only
    // opens the sheet of the time or puts the text into the field.
    const plain = !!o.plain;
    const hole = o.choice || plain ? null : make('div', 'lex-sl-hole');
    const box = make('div', `lex-sl-menu${o.choice ? ' is-choice' : ''}`);
    box.setAttribute('role', 'menu');
    if (o.head) {
      // wrapHead — the head is words to read whole (the names under a reaction, В7.38), not a line over the items.
      box.appendChild(make('div', `lex-sl-menu-head${o.wrapHead ? ' is-wrap' : ''}`, o.head));
      box.setAttribute('aria-label', o.head);
    }
    o.items.forEach((it) => {
      // A line between groups of items (the held arrow: the ways to the person, then «Send to new chat»).
      if (it.separator) {
        const l = make('div', 'lex-sl-menu-sep');
        l.setAttribute('role', 'separator');
        box.appendChild(l);
        return;
      }
      // The bar of reactions of a message (В7.38): a node of its own over the items; a press on one of its buttons that
      // carries [data-lex-close] closes the menu after the button has done its work.
      if (it.bar) {
        box.classList.add('has-react');
        it.bar.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-lex-close]')) close(); });
        box.appendChild(it.bar);
        return;
      }
      const b = make('button', `lex-sl-menu-item${it.checked ? ' is-checked' : ''}${it.danger ? ' is-danger' : ''}${it.accent ? ' is-accent' : ''}`);
      b.type = 'button';
      // An item that cannot be pressed now (Edit past the window of the messenger): grey, out of the keyboard's way.
      if (it.disabled) b.disabled = true;
      if (o.choice) {
        b.setAttribute('role', 'menuitemradio');
        b.setAttribute('aria-checked', it.checked ? 'true' : 'false');
        b.appendChild(make('span', '', it.label));
        if (it.checked) {
          const ck = make('span', 'lex-sl-menu-check');
          ck.appendChild(icon('check', 16, 2.4));
          b.appendChild(ck);
        }
      } else {
        b.setAttribute('role', 'menuitem');
        const ic = make('span', 'lex-sl-menu-icon');
        ic.appendChild(typeof it.icon === 'string' ? icon(it.icon, 16) : (it.icon || icon('send', 16)));
        b.append(ic, make('span', '', it.label));
        // A short note on the right of the item (why it is grey: «WhatsApp: 15 min»).
        if (it.note) b.appendChild(make('small', 'lex-sl-menu-note', it.note));
      }
      if (it.items) { box.appendChild(subHost(b, it)); return; }
      b.addEventListener('mouseenter', () => { if (sub) { clearTimeout(sub.timer); sub.timer = setTimeout(closeSub, 120); } });
      // An item that confirms (Copy): its mark turns into a tick and its words into `confirm` for a moment at
      // the item itself, then the menu goes; nothing else on the screen says it.
      b.addEventListener('click', async () => {
        if (it.disabled || typeof it.run !== 'function') return;
        if (!it.confirm) { close(); it.run(); return; }
        let ok = false;
        try { ok = !!(await it.run()); } catch (err) { ok = false; if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('menu of Send: an item did not do its work', err); }
        if (!ok) { close(); return; }
        const ic = b.querySelector('.lex-sl-menu-icon');
        if (ic) ic.replaceChildren(icon('check', 16, 2.4));
        const words = b.querySelector(':scope > span:not(.lex-sl-menu-icon)');
        if (words) words.textContent = it.confirm;
        b.classList.add('is-done');
        setTimeout(close, 800);
      });
      box.appendChild(b);
    });
    if (hole) {
      const lit = o.lit || o.anchor;
      const r = lit.getBoundingClientRect();
      const radius = getComputedStyle(lit).borderRadius || '14px';
      Object.assign(hole.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: radius });
    }
    if (o.ring) o.ring.classList.add('lex-sl-ring');
    if (plain && o.lit) o.lit.classList.add('lex-sl-lit');
    // The layer of a surface that stands over the page (the windows of the extension: ytvocab-sl-portal) —
    // the menu, its catcher and its dim get it, so they stand over that window, in its palette.
    if (o.layer) for (const el of [catcher, hole, box]) if (el) el.classList.add(o.layer);
    host.append(...[catcher, hole, box].filter(Boolean));
    const m = box.getBoundingClientRect();
    const pad = 8;
    // (in a tile of the board — the bottom of its head, LexMessage.topEdge)
    const edge = global.LexMessage && global.LexMessage.topEdge ? global.LexMessage.topEdge(pad) : pad;
    let top;
    let left;
    if (o.at) {
      // At the pointer, as the menu of a right click opens; turned back where it would not fit.
      top = o.at.y + m.height > window.innerHeight - pad ? o.at.y - m.height : o.at.y;
      left = o.at.x + m.width > window.innerWidth - pad ? o.at.x - m.width : o.at.x;
      top = Math.max(edge, Math.min(top, window.innerHeight - m.height - pad));
    } else if (o.around) {
      // The menu of a message by a finger (docs/spec/20-chat.md, «Меню сообщения»): under the message where
      // it fits, else over it, else at the bottom of the screen — never over the words when there is room.
      const a = o.anchor.getBoundingClientRect();
      if (a.bottom + 8 + m.height <= window.innerHeight - pad) top = a.bottom + 8;
      else if (a.top - 8 - m.height >= edge) top = a.top - 8 - m.height;
      else top = Math.max(edge, window.innerHeight - m.height - pad);
      left = a.left + m.width <= window.innerWidth - pad ? a.left : a.right - m.width;
    } else {
      const a = o.anchor.getBoundingClientRect();
      top = o.below ? a.bottom + 4 : a.top - m.height - 8;
      if (o.below && top + m.height > window.innerHeight - pad) top = a.top - m.height - 4;
      if (top < edge) top = a.bottom + 8;
      top = Math.max(edge, Math.min(top, window.innerHeight - m.height - pad));
      left = o.align === 'left' ? a.left : a.right - m.width;
    }
    left = Math.max(pad, Math.min(left, window.innerWidth - m.width - pad));
    Object.assign(box.style, { left: `${left}px`, top: `${top}px` });
    // ── the card at the side of an item ──
    function closeSub() {
      if (!sub) return;
      clearTimeout(sub.timer);
      sub.el.remove();
      sub.host.classList.remove('is-open');
      sub.host.setAttribute('aria-expanded', 'false');
      sub = null;
    }
    function subHost(b, it) {
      b.setAttribute('aria-haspopup', 'menu');
      b.setAttribute('aria-expanded', 'false');
      const more = make('span', 'lex-sl-menu-more');
      more.appendChild(icon('more', 16));
      b.appendChild(more);
      let t = 0;
      b.addEventListener('mouseenter', () => { clearTimeout(t); if (sub) clearTimeout(sub.timer); t = setTimeout(() => openSub(b, it, false), 60); });
      b.addEventListener('mouseleave', () => clearTimeout(t));
      b.addEventListener('click', (e) => openSub(b, it, e.detail === 0));
      return b;
    }
    function openSub(b, it, focus) {
      if (closeOpen !== close || !b.isConnected) return;
      if (sub && sub.host === b) { if (focus) sub.el.querySelector('.lex-sl-menu-item').focus({ preventScroll: true }); return; }
      closeSub();
      const card = make('div', 'lex-sl-menu is-sub');
      card.setAttribute('role', 'menu');
      card.setAttribute('aria-label', it.label);
      const marks = [];
      for (const x of (typeof it.items === 'function' ? it.items() : it.items) || []) {
        if (x.separator) { const l = make('div', 'lex-sl-menu-sep'); l.setAttribute('role', 'separator'); card.appendChild(l); continue; }
        const n = make('button', `lex-sl-menu-item${x.danger ? ' is-danger' : ''}`);
        n.type = 'button';
        const ic = make('span', 'lex-sl-menu-icon');
        ic.appendChild(typeof x.icon === 'string' ? icon(x.icon, 16) : (x.icon || icon('send', 16)));
        n.append(ic, make('span', 'lex-sl-menu-label', x.label));
        if (typeof x.checked === 'function') {
          n.setAttribute('role', 'menuitemcheckbox');
          const ck = make('span', 'lex-sl-menu-check');
          n.appendChild(ck);
          const mark = () => { const on = !!x.checked(); n.setAttribute('aria-checked', String(on)); ck.replaceChildren(...(on ? [icon('check', 16)] : [])); };
          marks.push(mark);
          n.addEventListener('click', () => { x.run(); marks.forEach((m1) => m1()); });
        } else {
          n.setAttribute('role', 'menuitem');
          n.addEventListener('click', () => { close(); x.run(); });
        }
        card.appendChild(n);
      }
      marks.forEach((m1) => m1());
      if (o.layer) card.classList.add(o.layer);
      host.appendChild(card);
      const r = b.getBoundingClientRect();
      const main = box.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      let x = main.right + 6;
      if (x + c.width > window.innerWidth - pad) x = Math.max(pad, main.left - c.width - 6);
      card.style.left = `${x}px`;
      card.style.top = `${Math.max(edge, Math.min(r.top - 7, window.innerHeight - pad - c.height))}px`;
      b.classList.add('is-open');
      b.setAttribute('aria-expanded', 'true');
      sub = { el: card, host: b, timer: 0 };
      card.addEventListener('mouseenter', () => clearTimeout(sub && sub.timer));
      if (focus) card.querySelector('.lex-sl-menu-item').focus({ preventScroll: true });
    }
    const subBack = () => { const b = sub.host; closeSub(); b.focus({ preventScroll: true }); };
    // The keyboard: Escape closes, the arrows go along the items (the focus stays in the menu).
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); if (sub) { e.stopPropagation(); subBack(); } else close(); return; }
      const inSub = !!sub && sub.el.contains(document.activeElement);
      if (e.key === 'ArrowLeft' && inSub) { e.preventDefault(); e.stopPropagation(); subBack(); return; }
      if (e.key === 'ArrowRight' && !inSub && box.contains(document.activeElement) && document.activeElement.getAttribute('aria-haspopup') === 'menu') {
        e.preventDefault();
        e.stopPropagation();
        document.activeElement.click();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const list = [...(inSub ? sub.el : box).querySelectorAll('.lex-sl-menu-item:not(:disabled)')];
      if (!list.length) return;
      e.preventDefault();
      const at = list.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown' ? (at + 1) % list.length : (at - 1 + list.length) % list.length;
      list[next].focus({ preventScroll: true });
    };
    function close() {
      if (closeOpen !== close) return;
      closeOpen = null;
      closeSub();
      catcher.remove();
      if (hole) hole.remove();
      box.remove();
      if (o.ring) o.ring.classList.remove('lex-sl-ring');
      if (plain && o.lit) o.lit.classList.remove('lex-sl-lit');
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', onScroll, true);
      if (hostDoc) { window.removeEventListener('blur', close); hostDoc.removeEventListener('pointerdown', close, true); }
      if (typeof o.onClose === 'function') o.onClose();
    }
    // A long card at the side scrolls inside, and so do the row and the grid of reactions (В7.38): that is not a scroll of
    // the page.
    const topOf = () => (o.lit && o.lit.isConnected && o.lit.getBoundingClientRect ? o.lit.getBoundingClientRect().top : null);
    const litTop = topOf();
    const onScroll = (e) => {
      if (e && e.target && e.target.nodeType === 1 && (box.contains(e.target) || (sub && sub.el.contains(e.target)))) return;
      const at = litTop === null ? null : topOf();
      if (at !== null && Math.abs(at - litTop) < 2) return;
      close();
    };
    closeOpen = close;
    catcher.addEventListener('pointerdown', (e) => { e.preventDefault(); close(); });
    // A menu in the frame of a tile on the board: a press past it may land outside the frame — on the page around it (its
    // pointerdown), or in another frame (this window loses the focus) — and closes it as a press past the card here does.
    let hostDoc = null;
    try { if (window.parent && window.parent !== window && window.parent.document) hostDoc = window.parent.document; } catch (_) { hostDoc = null; }
    setTimeout(() => {
      if (closeOpen !== close) return;
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', close);
      window.addEventListener('scroll', onScroll, true);
      if (hostDoc) { window.addEventListener('blur', close); hostDoc.addEventListener('pointerdown', close, true); }
    }, 0);
    const first = box.querySelector('.lex-sl-menu-item.is-checked') || box.querySelector('.lex-sl-menu-item:not(:disabled)');
    if (first) first.focus({ preventScroll: true });
    return close;
  }

  // ── the sheet of the time ───────────────────────────────────────────────────
  // The board A2 «Blocks» (Gennady, 2026-12-08): the head of the common sheet, then two cards — the month
  // (the big grid В7.46 of the calendar, WcCalendar.monthGrid) and the lists of the hour and the minute — and
  // the main button that names the moment. No text of the message, no ready times, no line under the title.
  // A sheet narrower than 520 inside puts the cards one over the other (lex-send-later.css, @container).
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const ROW = 44;                         // a row of a column of the time
  const mod = (v, n) => ((v % n) + n) % n;
  const toDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  // One column of the time: a plain list of rows of 44 that scrolls by itself (no snap, no ring). A row pressed is
  // chosen in place, blue — the list does not move. A listbox for the keyboard and a screen reader (WAI-ARIA):
  // ↓ and ↑ choose the next and the previous row that may be chosen, Home and End the first and the last; the list
  // moves only when the chosen row left the view. `off(i)` — a row that cannot be chosen (a moment past): faint.
  function column(label, count, step, value, off, onPick) {
    const col = make('div', 'lex-sl-col');
    col.tabIndex = 0;
    col.setAttribute('role', 'listbox');
    col.setAttribute('aria-label', label);
    const id = `lex-sl-${label.toLowerCase()}-${Math.random().toString(36).slice(2, 8)}`;
    const rows = Array.from({ length: count }, (_, i) => {
      const r = make('div', 'lex-sl-opt', pad(i * step));
      r.id = `${id}-${i}`;
      r.setAttribute('role', 'option');
      r.dataset.v = String(i);
      col.appendChild(r);
      return r;
    });
    let v = value;
    const paint = () => {
      rows.forEach((r, i) => {
        const no = off(i);
        r.classList.toggle('is-chosen', i === v);
        r.classList.toggle('is-off', no);
        r.setAttribute('aria-selected', i === v ? 'true' : 'false');
        if (no) r.setAttribute('aria-disabled', 'true'); else r.removeAttribute('aria-disabled');
      });
      col.setAttribute('aria-activedescendant', rows[v].id);
    };
    // The chosen row back into the view, when it left it (the keys only).
    const keep = () => {
      const top = rows[v].offsetTop;
      if (top < col.scrollTop) col.scrollTop = top;
      else if (top + ROW > col.scrollTop + col.clientHeight) col.scrollTop = top + ROW - col.clientHeight;
    };
    const choose = (i, byKey) => { v = i; paint(); if (byKey) keep(); onPick(i); };
    const next = (from, by) => { for (let i = from + by; i >= 0 && i < count; i += by) if (!off(i)) return i; return -1; };
    col.addEventListener('keydown', (e) => {
      const to = e.key === 'ArrowDown' ? next(v, 1) : e.key === 'ArrowUp' ? next(v, -1)
        : e.key === 'Home' ? next(-1, 1) : e.key === 'End' ? next(count, -1) : null;
      if (to === null) return;
      e.preventDefault();
      if (to >= 0) choose(to, true);
    });
    col.addEventListener('click', (e) => {
      const r = e.target.closest && e.target.closest('.lex-sl-opt');
      if (r && !off(Number(r.dataset.v))) choose(Number(r.dataset.v), false);
    });
    paint();
    // Once, when the sheet is on the page: the chosen row the second from the top.
    const show = () => { col.scrollTop = Math.max(0, (v - 1) * ROW); };
    return { el: col, paint, show };
  }

  // The sheet comes from below on the page and in the Mac app too; its button names the chosen moment.
  function pick(o) {
    if (closeOpen) closeOpen();
    const opts = o || {};
    return new Promise((resolve) => {
      const n = new Date();
      const back = document.activeElement;
      const scrim = make('div', 'lex-sl-scrim');
      const sheet = make('section', 'lex-sl-sheet');
      // o.layer — the layer of a surface over the page (the windows of the extension: ytvocab-sl-portal)
      if (opts.layer) { scrim.classList.add(opts.layer); sheet.classList.add(opts.layer); }
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-label', 'Schedule message');
      sheet.tabIndex = -1;
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        scrim.remove();
        sheet.remove();
        document.removeEventListener('keydown', onKey, true);
        try { if (back && back.focus) back.focus({ preventScroll: true }); } catch (_) { /* what was in focus is gone */ }
        resolve(v);
      };
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } };

      // The head of the common sheet (В7.15): the title 16/650, the cross, the line under them. The windows of
      // the extension have no WcUI: the same numbers in lex-send-later.css.
      let head;
      if (global.WcUI && global.WcUI.sheetHead) head = global.WcUI.sheetHead('Schedule message', () => finish(null));
      else {
        head = make('div', 'lex-sl-top');
        const x = make('button', 'lex-sl-close');
        x.type = 'button';
        x.setAttribute('aria-label', 'Close');
        x.appendChild(icon('close', 20));
        x.addEventListener('click', () => finish(null));
        head.append(make('h2', 'lex-sl-title', 'Schedule message'), x);
      }
      sheet.appendChild(head);

      // The moment: a box that already waits opens on its own time; else in an hour (up to 5 minutes).
      const had = opts.at ? new Date(opts.at) : null;
      const first = had && !Number.isNaN(had.getTime()) && had.getTime() > n.getTime() ? snap(had) : firstAt(n);
      let day = dayStart(first);
      let hour = first.getHours();
      let min = first.getMinutes() / STEP_MIN;
      const today = dayStart(n);
      const lastDay = dayStart(new Date(n.getTime() + MAX_DAYS * 24 * HOUR));
      const months = (d) => (d.getFullYear() - today.getFullYear()) * 12 + d.getMonth() - today.getMonth();
      const lastMonth = months(lastDay);
      let shown = Math.max(0, Math.min(lastMonth, months(day)));

      const body = make('div', 'lex-sl-body');
      const pair = make('div', 'lex-sl-pair');
      const monthCard = make('div', 'lex-sl-card lex-sl-month');
      const timeCard = make('div', 'lex-sl-card lex-sl-time');
      pair.append(monthCard, timeCard);

      // The month: its name, ‹ › within the 60 days, the big grid of the calendar.
      const Cal = global.WcCalendar;
      const gridBox = make('div', 'lex-sl-grid');
      // The months have 4–6 rows of weeks: the grid keeps the rows of the longest month within the 60 days,
      // so the arrows never move the time, the button or the head of the sheet.
      let weeks = 0;
      for (let k = 0; k <= lastMonth; k++) {
        const f = new Date(today.getFullYear(), today.getMonth() + k, 1);
        const days = new Date(f.getFullYear(), f.getMonth() + 1, 0).getDate();
        weeks = Math.max(weeks, Math.ceil(((f.getDay() + 6) % 7 + days) / 7));
      }
      gridBox.style.setProperty('--weeks', String(weeks));
      const title = make('div', 'lex-sl-month-title');
      const arrow = (text, label, by) => {
        const b = make('button', 'lex-sl-arrow', text);
        b.type = 'button';
        b.setAttribute('aria-label', label);
        b.addEventListener('click', () => { shown = Math.max(0, Math.min(lastMonth, shown + by)); paintMonth(); });
        return b;
      };
      const prev = arrow('‹', 'Previous month', -1);
      const next = arrow('›', 'Next month', 1);
      const off = (d) => d < today || d > lastDay;
      function paintMonth() {
        const m = new Date(today.getFullYear(), today.getMonth() + shown, 1);
        title.textContent = `${MONTHS[m.getMonth()]} ${m.getFullYear()}`;
        prev.disabled = shown <= 0;
        next.disabled = shown >= lastMonth;
        gridBox.replaceChildren(Cal.monthGrid(m, {
          size: 'big', bare: true, now: n, chosen: day, weekdays: WEEKDAYS, off, label: dayName,
          // A day pressed moves the circle of the choice in place: the grid is not drawn again.
          onPick: (d) => { day = d; mark(); hours.paint(); minutes.paint(); paint(); },
        }));
        mark();
      }
      // The chosen day — today too — is the blue circle (lex-send-later.css); a day pressed moves it in place.
      function mark() {
        gridBox.querySelectorAll('.wc-cal-date.is-chosen').forEach((x) => x.classList.remove('is-chosen'));
        const cell = gridBox.querySelector(`[data-day="${toDay(day)}"]`);
        if (cell) cell.classList.add('is-chosen');
      }
      if (Cal && Cal.monthGrid) {
        const top = make('div', 'lex-sl-month-head');
        top.append(title, prev, next);
        monthCard.append(top, gridBox);
        paintMonth();
      } else {
        // The windows of the extension load no calendar: the day is the browser's own field there.
        const wrap = make('label', 'lex-sl-field');
        const inp = make('input');
        inp.type = 'date';
        inp.value = toDay(day);
        inp.min = toDay(today);
        inp.max = toDay(lastDay);
        inp.setAttribute('aria-label', 'Day');
        inp.addEventListener('input', () => {
          const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(inp.value);
          if (a) { day = new Date(+a[1], +a[2] - 1, +a[3]); hours.paint(); minutes.paint(); paint(); }
        });
        wrap.append(icon('calendar', 16), inp);
        monthCard.appendChild(wrap);
      }

      // The time: the hours 00–23 and the minutes by 5, two lists with a colon between them. On today the hours and
      // the minutes already past are faint, and so are those after the 60 days on the last day.
      const at = (h, m) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m * STEP_MIN, 0, 0).getTime();
      const late = (t) => t <= Date.now() || t > Date.now() + MAX_DAYS * 24 * HOUR;
      const wheel = make('div', 'lex-sl-wheel');
      const colon = make('div', 'lex-sl-colon', ':');
      colon.setAttribute('aria-hidden', 'true');
      const hours = column('Hours', 24, 1, hour, (h) => late(at(h, 60 / STEP_MIN - 1)) && late(at(h, 0)),
        (v) => { hour = v; minutes.paint(); paint(); });
      const minutes = column('Minutes', 60 / STEP_MIN, STEP_MIN, min, (m) => late(at(hour, m)),
        (v) => { min = v; paint(); });
      wheel.append(hours.el, colon, minutes.el);
      timeCard.appendChild(wheel);
      body.appendChild(pair);

      // The main button В7.6, the common part (LexMessage.button): the clock 16 before the words that name the moment.
      const go = global.LexMessage.button({ label: '', main: true, icon: icon('clock', 16) });
      go.classList.add('lex-sl-go');
      const goText = go.querySelector('.lex-btn-words');
      const chosen = () => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, min * STEP_MIN, 0, 0);
      // A moment past, or further than the server takes (60 days from now, by the moment, not the day): off.
      const ok = (d) => d.getTime() > Date.now() && d.getTime() <= Date.now() + MAX_DAYS * 24 * HOUR;
      function paint() {
        const d = chosen();
        go.disabled = !ok(d);
        goText.textContent = `Schedule: ${when(d)}`;
      }
      go.addEventListener('click', () => { const d = chosen(); if (ok(d)) finish(d); else paint(); });
      paint();
      body.appendChild(go);
      sheet.appendChild(body);

      scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) finish(null); });
      document.body.append(scrim, sheet);
      document.addEventListener('keydown', onKey, true);
      sheet.focus({ preventScroll: true });
      hours.show();
      minutes.show();
    });
  }

  global.LexSendLater = { firstAt, when, stamp, scheduledLine, menu, pick, icon, MAX_DAYS };
})(typeof self !== 'undefined' ? self : globalThis);
