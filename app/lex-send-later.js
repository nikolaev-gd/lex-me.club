// lex-send-later.js — sending a text to the client of an order chat later, or at once without the
// model: the ready times, the words of the lines, the menu of a held button and the sheet of the
// time, one part for every window of the page (lex-profi.js, wc-app.js; styles —
// lex-send-later.css). The iPhone has the same times and words in Swift
// (ios/Lex/Lex/SendLater.swift); its menu is the system's (Gennady, 2026-11-14).
//
// What decides lives on the server (supabase/migrations/profi_send_later.sql): a box waits in the
// state `scheduled` with its time `sendAt`, the watchman of the database sends it when the time
// comes, by the same path as Send, to the place where the client wrote last at that moment. This
// file only offers times and names them.
//
// The look is the standard of Lex (ios/Lex/STANDARD.md, В7.9 and В7.10; the canvas of the
// Profi.ru pages, «Чат заказа», screens 5–8, version 20): the menu of a held button is the common
// menu В7.8 with the chat dimmed (--scrim) around what will leave; the sheet of the time is the
// common sheet В7.15 with the text as a bubble «went to the client», the ready times, a day and
// an hour, and the main button that names the chosen time.
//
// Gives global.LexSendLater:
//   quick(now)            the ready times: [{ label, at: Date, side }] — side is the grey word on
//                         the right of a row: the hour for «In 1 hour», the day for the rest
//   when(at, now)         a time for a line: «today at 18:30», «tomorrow at 09:00», «Thu 19 Nov at 18:00»
//   stamp(at, now)        the time under a waiting message: «Today, 18:30», «Thu 19 Nov, 18:00»
//   scheduledLine(at)     the line of a scheduled box: «Scheduled: tomorrow at 09:00.»
//   menu(o)               the menu of a held button: { anchor, align: 'right'|'left', at: {x, y}, head,
//                         lit, ring, choice, plain, onClose,
//                         items: [{ label, icon: 'clock'|'pencil'|'pin'|…|Node, checked, danger, run() }] }
//                         an item { bar: Node } is the bar of reactions (LexMessage.reactBar), first over the items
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
//                         time a waiting box already has: «Other time» opens on it
(function (global) {
  'use strict';

  const HOUR = 60 * 60 * 1000;
  // The server refuses further (lex_profi_schedule_box): such a date is a slip, not a plan.
  const MAX_DAYS = 60;

  const pad = (n) => String(n).padStart(2, '0');
  const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const at = (base, days, h, m) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, h, m || 0, 0, 0);
  const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const dayName = (d) => d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
  const daysFrom = (n, d) => Math.round((dayStart(d) - dayStart(n)) / (24 * HOUR));

  function quick(now) {
    const n = now ? new Date(now) : new Date();
    const inHour = new Date(Math.ceil((n.getTime() + HOUR) / 60000) * 60000);
    const out = [{ label: 'In 1 hour', at: inHour, side: hm(inHour) }];
    // Today at 19:00 only while it is still ahead by half an hour.
    const evening = at(n, 0, 19);
    if (evening.getTime() - n.getTime() >= HOUR / 2) out.push({ label: 'Today at 19:00', at: evening, side: dayName(evening) });
    const tomorrow = at(n, 1, 9);
    out.push({ label: 'Tomorrow at 09:00', at: tomorrow, side: dayName(tomorrow) });
    // Monday morning from Friday, Saturday and Sunday: the day a working week starts.
    const wd = n.getDay();
    if (wd === 5 || wd === 6 || wd === 0) {
      const monday = at(n, ((8 - wd) % 7) || 7, 9);
      out.push({ label: 'Monday at 09:00', at: monday, side: dayName(monday) });
    }
    return out;
  }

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
  // resize closes it.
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
        try { ok = !!(await it.run()); } catch (_) { ok = false; }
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
    let top;
    let left;
    if (o.at) {
      // At the pointer, as the menu of a right click opens; turned back where it would not fit.
      top = o.at.y + m.height > window.innerHeight - pad ? o.at.y - m.height : o.at.y;
      left = o.at.x + m.width > window.innerWidth - pad ? o.at.x - m.width : o.at.x;
      top = Math.max(pad, Math.min(top, window.innerHeight - m.height - pad));
    } else if (o.around) {
      // The menu of a message by a finger (docs/spec/20-chat.md, «Меню сообщения»): under the message where
      // it fits, else over it, else at the bottom of the screen — never over the words when there is room.
      const a = o.anchor.getBoundingClientRect();
      if (a.bottom + 8 + m.height <= window.innerHeight - pad) top = a.bottom + 8;
      else if (a.top - 8 - m.height >= pad) top = a.top - 8 - m.height;
      else top = window.innerHeight - m.height - pad;
      left = a.left + m.width <= window.innerWidth - pad ? a.left : a.right - m.width;
    } else {
      const a = o.anchor.getBoundingClientRect();
      top = o.below ? a.bottom + 4 : a.top - m.height - 8;
      if (o.below && top + m.height > window.innerHeight - pad) top = a.top - m.height - 4;
      if (top < pad) top = a.bottom + 8;
      top = Math.max(pad, Math.min(top, window.innerHeight - m.height - pad));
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
      card.style.top = `${Math.max(pad, Math.min(r.top - 7, window.innerHeight - pad - c.height))}px`;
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
      if (typeof o.onClose === 'function') o.onClose();
    }
    // A long card at the side scrolls inside: that is not a scroll of the page.
    const onScroll = (e) => { if (sub && e && sub.el.contains(e.target)) return; close(); };
    closeOpen = close;
    catcher.addEventListener('pointerdown', (e) => { e.preventDefault(); close(); });
    setTimeout(() => {
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', close);
      window.addEventListener('scroll', onScroll, true);
    }, 0);
    const first = box.querySelector('.lex-sl-menu-item.is-checked') || box.querySelector('.lex-sl-menu-item:not(:disabled)');
    if (first) first.focus({ preventScroll: true });
    return close;
  }

  // ── the sheet of the time ───────────────────────────────────────────────────
  const toDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function fromFields(day, time) {
    const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
    const b = /^(\d{2}):(\d{2})/.exec(String(time || ''));
    if (!a || !b) return null;
    const d = new Date(+a[1], +a[2] - 1, +a[3], +b[1], +b[2], 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  // The sheet comes from below on the page and in the Mac app too. A ready time sends at once;
  // the day and the hour below are one choice, and the white button names it.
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
      let done = false;
      const finish = (v) => {
        if (done) return;
        done = true;
        scrim.remove();
        sheet.remove();
        document.removeEventListener('keydown', onKey, true);
        try { if (back && back.focus) back.focus({ preventScroll: true }); } catch (_) {}
        resolve(v);
      };
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); finish(null); } };

      sheet.appendChild(make('div', 'lex-sl-grip'));
      const top = make('div', 'lex-sl-top');
      const words = make('div', 'lex-sl-words');
      words.append(make('div', 'lex-sl-title', 'Schedule message'),
        make('div', 'lex-sl-sub', `It leaves by itself at this time, to where ${opts.client || 'the client'} wrote last.`));
      const x = make('button', 'lex-sl-close');
      x.type = 'button';
      x.setAttribute('aria-label', 'Close');
      x.appendChild(icon('close', 16));
      x.addEventListener('click', () => finish(null));
      top.append(words, x);
      sheet.appendChild(top);
      // The text that will leave: the common bubble «went to the client» (В7.1), on the right.
      if (opts.text) {
        const wrap = make('div', 'lex-sl-text lex-bubbles');
        wrap.appendChild(global.LexMessage
          ? global.LexMessage.bubble({ side: 'out', text: opts.text })
          : make('div', 'lex-bubble is-out', opts.text));
        sheet.appendChild(wrap);
      }

      const list = make('div', 'lex-sl-quick');
      quick(n).forEach((q, i) => {
        if (i) list.appendChild(make('div', 'lex-sl-sep'));
        const b = make('button', 'lex-sl-row');
        b.type = 'button';
        b.append(make('span', '', q.label), make('span', 'lex-sl-side', q.side));
        b.addEventListener('click', () => finish(q.at));
        list.appendChild(b);
      });
      sheet.appendChild(list);

      sheet.appendChild(make('div', 'lex-sl-label', 'Other time'));
      // A box that already waits opens on its own time; else on the first ready one.
      const had = opts.at ? new Date(opts.at) : null;
      const first = had && !Number.isNaN(had.getTime()) && had.getTime() > n.getTime() ? had : quick(n)[0].at;
      const fields = make('div', 'lex-sl-fields');
      const field = (type, value, ic, label) => {
        const wrap = make('label', 'lex-sl-field');
        const inp = make('input');
        inp.type = type;
        inp.value = value;
        inp.setAttribute('aria-label', label);
        wrap.append(icon(ic, 16), inp);
        // A press on the field opens the browser's picker of the day or the hour.
        wrap.addEventListener('click', () => { try { inp.showPicker(); } catch (_) { inp.focus(); } });
        return { wrap, inp };
      };
      const day = field('date', toDay(first), 'calendar', 'Day');
      day.inp.min = toDay(n);
      day.inp.max = toDay(new Date(n.getTime() + MAX_DAYS * 24 * HOUR));
      const time = field('time', hm(first), 'clock', 'Time');
      fields.append(day.wrap, time.wrap);
      sheet.appendChild(fields);

      const go = make('button', 'lex-sl-go');
      go.type = 'button';
      const goText = make('span', '', '');
      go.append(icon('clock', 16), goText);
      const chosen = () => fromFields(day.inp.value, time.inp.value);
      const paint = () => {
        const d = chosen();
        const ok = !!d && d.getTime() > Date.now() && d.getTime() <= Date.now() + MAX_DAYS * 24 * HOUR;
        go.disabled = !ok;
        goText.textContent = d ? `Schedule: ${when(d)}` : 'Schedule';
      };
      day.inp.addEventListener('input', paint);
      time.inp.addEventListener('input', paint);
      go.addEventListener('click', () => { const d = chosen(); if (d) finish(d); });
      paint();
      sheet.appendChild(go);

      scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) finish(null); });
      document.body.append(scrim, sheet);
      document.addEventListener('keydown', onKey, true);
      x.focus({ preventScroll: true });
    });
  }

  global.LexSendLater = { quick, when, stamp, scheduledLine, menu, pick, icon, MAX_DAYS };
})(typeof self !== 'undefined' ? self : globalThis);
