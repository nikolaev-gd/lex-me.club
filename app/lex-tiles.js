// lex-tiles.js — the look of the tiles of the board of a wide window (the page lex-me.club/app and the Mac app): the
// designer's grid accepted by Gennady on 29.11.2026 (plitki-maket-v2, «Block × size»). One function per kind of tile;
// each takes the size of the tile and the real data of the base and returns the card of the tile.
//
// Every function returns `section.lex-today.lex-tile` (LexSection.todayCard, В7.84): the board (lex-board.js,
// lex-section.css) fills its block with it, its first child `.lex-today-head` is the head of the tile (the title and the
// number), sticky over what scrolls. Its look is lex-tiles.css; what is pressed in a tile is a common part only — the
// line of a list (LexSection.row, agentRow, dayLine, shoppingLine), the card of News (LexMessage.newsCard), the main and
// the second button (LexMessage.button), the row of a checklist (LexChecklist.row), the empty state (LexSection.
// emptyState). The whole of a small tile (1×1, 2×2) is pressed when the caller gives the press: it opens what it stands for.
//
//   dims = { w, h, key ('1x1' '2x2' '4x2' '4x4' '4x8' '8x4' '8x8' 'full'), wide (w ≥ 8), width, height (px) }
//   act  = the presses; a missing one is not drawn.
//
//   LexTiles.waiting(dims, { rows, count, questions }, { openRow, answer, pull, pullOnly, open })
//   LexTiles.day(dims, { day, events, shopping }, { openCalendar, openShopping })
//   LexTiles.reminders(dims, { events, now }, { row, open, all, add })   the widget of the reminders (Rem24, Rem43)
//   LexTiles.meeting(dims, { title, at, end, person, place, link, deal } | null, { join, brief, propose, open })
//   LexTiles.shopping(dims, { items, count }, { check, open })
//   LexTiles.news(dims, { rows, count }, { open, pull })
//   LexTiles.agents(dims, { rows }, { open, openAll, pull })   pull(r) — what its row carries out (LexBoard.pullBlock)
//   LexTiles.folder(dims, { title, unread, faces, rows }, { open, openRow })
//   LexTiles.chat(dims, { title, sub, letter, channel, unread, last, yourMove }, { open })
//   LexTiles.doc(dims, { title, snippet, edited }, { open })
//   LexTiles.empty(dims, { icon, title, line, button, onClick })
//   LexTiles.notifications(dims, { rows, count }, { line, share, notice })   rows — the rows of the feed with a number or a
//                                                       dot and the chats read but not answered, in the order of Waiting
//                                                       (lex-flow.js feed.marked); count — the sum of their yellow numbers
//                                                       (the number of the icon); line(r) — the row as the drawer draws
//                                                       it (feed.line); notice(r) — its mark: number, waiting, done
(function (global) {
  'use strict';

  const TILE_CSS_VERSION = 1;
  // Read when a tile is drawn, not when the file loads: the page loads this file before lex-message.js.
  const S = () => global.LexSection;
  const M = () => global.LexMessage;
  const MSK = 'Europe/Moscow';
  const LINE = 66;      // a line of a chat with a face of 40 and its rule (12 above and below since 08.12.2026, В7.34)
  const HEAD = 44;      // the head of a card (В7.84)

  // ── small things ───────────────────────────────────────────────────────────
  function make(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  const arr = (x) => (Array.isArray(x) ? x.filter((v) => v && typeof v === 'object') : []);
  // The words shown, in one line and without a Profi.ru order number (lex-agent-words.js, one rule for every screen).
  const oneLine = (s) => (global.LexAgentWords ? global.LexAgentWords.shown(s == null ? '' : s) : String(s == null ? '' : s).replace(/\s+/g, ' ').trim());
  const num = (x, dflt) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Math.max(0, Math.floor(Number(x))) : dflt);
  const ms = (at) => { const t = at instanceof Date ? at.getTime() : Date.parse(at); return Number.isNaN(t) ? null : t; };
  const firstName = (s) => oneLine(s).split(/[\s|·,]+/)[0] || '';
  // The section's mark (LexSection.MARKS.section) by a line of 2: the icons of the tiles.
  function mark(id, size) {
    return S().sectionMark(id, size || 18);
  }
  function sizeOf(dims) {
    const d = dims || {};
    const w = num(d.w, 4);
    const h = num(d.h, 4);
    const key = d.key || `${w}x${h}`;
    const full = key === 'full';
    return { w, h, key, full, wide: full || !!d.wide || w >= 8, one: key === '1x1', two: key === '2x2', strip: !full && h <= 2 && w >= 4, height: Number(d.height) || 0 };
  }
  // How many lines of `line` px fit under the head (at least one).
  const fit = (z, line, taken) => (z.height ? Math.max(1, Math.floor((z.height - HEAD - (taken || 0) - 12) / line)) : 3);
  function time(at) {
    if (at == null || at === '') return '';
    return S().listTime ? S().listTime(at) : '';
  }
  // Moscow hours and days: the day of Gennady is the Moscow day (the answer of «Today» says `day` in it).
  const hmFmt = new Intl.DateTimeFormat('en-GB', { timeZone: MSK, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: MSK, year: 'numeric', month: '2-digit', day: '2-digit' });
  const hm = (t) => (t == null ? '' : hmFmt.format(new Date(t)));
  const mskDay = (t) => dayFmt.format(new Date(t));
  function mskHour(t) {
    const [h, m] = hm(t).split(':').map(Number);
    return h + m / 60;
  }
  function dayParts(day) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || '')) || [];
    const d = m[1] ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)) : new Date();
    const f = (o) => new Intl.DateTimeFormat('en-GB', Object.assign({ timeZone: m[1] ? 'UTC' : MSK }, o)).format(d);
    return { dow: f({ weekday: 'short' }).toUpperCase(), weekday: f({ weekday: 'long' }).toUpperCase(), date: f({ day: 'numeric' }), month: f({ month: 'long' }) };
  }
  // «in 25 min», «now», «in 2 h 5 min», «tomorrow», «Sat 30».
  function until(start, end, now) {
    if (start == null) return '';
    const n = now == null ? Date.now() : now;
    if (start <= n) return end != null && end > n ? 'now' : '';
    const min = Math.round((start - n) / 60000);
    if (min < 60) return `in ${min} min`;
    if (mskDay(start) === mskDay(n)) return `in ${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
    if (mskDay(start) === mskDay(n + 86400000)) return 'tomorrow';
    return new Intl.DateTimeFormat('en-GB', { timeZone: MSK, weekday: 'short', day: 'numeric' }).format(new Date(start));
  }
  function placeOf(ev) {
    if (ev.place) return oneLine(ev.place);
    const host = (() => { try { return new URL(ev.link).hostname; } catch (_) { return ''; } })();
    if (/zoom\./.test(host)) return 'Zoom';
    if (/meet\.google/.test(host)) return 'Google Meet';
    if (/telemost/.test(host)) return 'Телемост';
    return host;
  }
  // Clamped words: N lines, then cut; a word never breaks in its middle.
  // A word of ten letters and more stands in its own box: wider than the line, it ends with an ellipsis instead of
  // breaking inside (a narrow tile and «Преображенский»); the clamp still counts the lines.
  function clamp(tag, cls, text, lines) {
    const n = make(tag, `lex-tile-clamp is-${lines}${cls ? ` ${cls}` : ''}`);
    String(text == null ? '' : text).split(/(\s+)/).forEach((w) => {
      if (w.length >= 10 && !/\s/.test(w)) n.appendChild(make('span', 'lex-tile-word', w));
      else if (w) n.appendChild(document.createTextNode(w));
    });
    return n;
  }
  const badge = (n) => make('span', 'lex-tile-badge', n > 99 ? '99+' : String(n));
  const chip = (text, at) => make('span', `lex-tile-chip${at ? ' is-at' : ''}`, text);
  function big(n, cls) { return make('div', `lex-tile-big${cls ? ` ${cls}` : ''}`, String(n)); }
  // A press that stops at the tile: the board does not take it for a drag or for the press of the whole tile.
  function press(node, fn) {
    node.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
    return node;
  }
  function btn(label, main, fn, icon, left) {
    const b = M().button({ label, main: !!main, icon: icon || null, left: !!left });
    return press(b, fn);
  }

  // ── the card of a tile ─────────────────────────────────────────────────────
  // o: { title, count, countText, sub (grey words after the number), icon (node before the title), lead (a face before
  // the title), titleNode (the title's own nodes), attention (the title in the yellow of «look here»), link: { label,
  // onClick }, onOpen (the whole tile is pressed), center (1×1: what it says stands in the middle) }
  function card(type, dims, o) {
    const z = sizeOf(dims);
    o = o || {};
    const c = S().todayCard({ title: o.title || '', count: o.count, countText: o.countText, link: o.link });
    c.classList.add('lex-tile', `is-${type}`, `is-s${z.key}`);
    if (z.wide) c.classList.add('is-wide');
    if (o.center) c.classList.add('is-center');
    if (o.label) c.setAttribute('aria-label', o.label);
    const head = c.firstChild;
    head.classList.add('lex-tile-head');
    const title = head.querySelector('.lex-today-title');
    title.classList.add('lex-tile-title');
    if (o.attention) title.classList.add('is-at');
    if (o.titleNode) title.replaceChildren(...[].concat(o.titleNode));
    if (o.lead) { head.insertBefore(o.lead, title); head.classList.add('has-lead'); }
    if (o.icon) { const i = make('span', 'lex-tile-hicon'); i.appendChild(o.icon); head.insertBefore(i, title); }
    // The grey words after the number, then the room that pushes a link to the right.
    const link = head.querySelector('.lex-today-link');
    const tail = [];
    if (o.sub) tail.push(make('span', 'lex-tile-hsub', o.sub));
    tail.push(make('span', 'lex-tile-gap'));
    tail.forEach((n) => (link ? head.insertBefore(n, link) : head.appendChild(n)));
    if (o.onOpen) {
      c.classList.add('is-open');
      c.addEventListener('click', (e) => {
        if (e.target.closest('button, a, input, textarea, [role="button"]')) return;
        o.onOpen();
      });
    }
    return c;
  }
  function body(c, cls) {
    const b = make('div', `lex-tile-body${cls ? ` ${cls}` : ''}`);
    c.appendChild(b);
    return b;
  }
  // Two panes side by side under the head (the wide sizes): each scrolls by itself.
  function split(c, ratio) {
    c.classList.add('is-split');
    const box = make('div', 'lex-tile-split');
    const a = make('div', 'lex-tile-pane');
    const b = make('div', 'lex-tile-pane');
    if (ratio) a.style.flex = `0 0 ${ratio}`;
    box.append(a, b);
    c.appendChild(box);
    return [a, b];
  }
  // One cell (1×1): the mark at the top, the number and its word at the bottom.
  function w1(c, icon, n, word, o) {
    o = o || {};
    if (icon) {
      const top = make('span', `lex-tile-ico${o.at ? ' is-at' : ''}`);
      top.appendChild(icon);
      if (o.dot) top.appendChild(make('span', 'lex-tile-dot is-wait'));
      c.firstChild.insertBefore(top, c.firstChild.firstChild);
    }
    const b = body(c, 'lex-tile-w1');
    b.append(big(n, o.cls), make('div', 'lex-tile-label', word));
    return b;
  }
  const label = (text, n) => S().groupLabel(text, n);
  const groupOf = (host, text, n) => { const g = label(text, n); g.classList.add('lex-tile-group'); host.appendChild(g); return g; };
  function list(host) {
    const l = make('div', 'lex-section-list lex-tile-list');
    host.appendChild(l);
    return l;
  }

  // The face of a waiting row: a person's letter, an agent's face, the mark of Profi.ru, the sign of Questions (В7.12, В7.56).
  function faceOf(r, size) {
    const f = r.face || {};
    try {
      if (r.kind === 'agent') return S().agentFace(f.agent || r.key, { size: 40 });
      if (r.kind === 'questions') return S().sectionFace('questions', { size: 40 });
      if (r.kind === 'orders' || f.mark) return M().avatarMark(f.mark || 'profi', size || 40);
      return M().avatar(f.letter || r.title || '', { size: size || 40, photo: f.photo });
    } catch (_) { return null; }
  }
  // The face of a chat by its name: an agent's chat — the face of the agent, a square (В7.56), a person's — the photo or
  // the letter (В7.12). f — { agent, photo }.
  const chatFace = (f, name, size) => (f.agent ? S().agentFace(f.agent, { size: 40 }) : M().avatar(name, { size, photo: f.photo }));

  // ── Your move ──────────────────────────────────────────────────────────────
  function waitRow(r, act) {
    const open = act.openRow ? () => act.openRow(r) : null;
    let el;
    if (r.kind === 'agent') {
      el = S().agentRow({ key: (r.face && r.face.agent) || r.key, name: oneLine(r.title) || r.key, time: time(r.at),
        state: 'waiting', text: oneLine(r.sub) || oneLine(r.title), unread: num(r.unread, 0), onClick: open });
    } else {
      el = S().row({ chat: true, lead: faceOf(r), title: oneLine(r.title), sub: oneLine(r.sub), time: r.due ? '' : time(r.at),
        end: r.due ? chip(r.due, r.due === 'today') : null, strong: num(r.unread, 0) > 0, onClick: open });
    }
    el.classList.add('lex-tile-row');
    const ref = act.pull ? act.pull(r) : null;
    if (ref) { el.dataset.boardRow = '1'; el.__boardRef = ref; }
    // A row whose press stays its own (an agent's: its task chat beside the tile) is only pulled out by a hold (wave 4).
    const only = !ref && act.pullOnly ? act.pullOnly(r) : null;
    if (only) pullable(el, { ref: only });
    if (act.menu) act.menu(el, r);
    return el;
  }
  // A row that comes out as a block of its own, held and moved (lex-board.js pullBlock); its press stays its own.
  function pullable(el, spec) {
    if (el && spec) { el.dataset.boardPull = '1'; el.__boardPull = spec; }
    return el;
  }
  function question(q, act) {
    const box = make('div', 'lex-tile-q');
    const who = make('div', 'lex-tile-q-who');
    who.append(mark('agents', 14), make('span', 'lex-tile-q-name', oneLine(q.title) || 'Lex'));
    box.append(who, make('div', 'lex-tile-q-text', global.LexAgentWords ? global.LexAgentWords.withoutOrderNo(q.text || '') : String(q.text || '')));
    const choices = arr(q.choices);
    if (act.answer && choices.length) {
      const row = make('div', 'lex-tile-btns');
      let main = true;
      choices.forEach((ch, i) => {
        row.appendChild(btn(oneLine(ch.label), main && !ch.quiet, () => act.answer(q, i), null, true));
        if (!ch.quiet) main = false;
      });
      box.appendChild(row);
    }
    return box;
  }
  function waiting(dims, d, act) {
    const z = sizeOf(dims);
    d = d || {};
    act = act || {};
    const qs = arr(d.questions);
    // The cards of the questions stand for the line «Questions» when they are given.
    const rows = arr(d.rows).filter((r) => !(qs.length && r.kind === 'questions'));
    const people = rows.filter((r) => r.kind === 'person');
    const others = rows.filter((r) => r.kind !== 'person');
    const n = num(d.count, rows.length + qs.length);
    const T = oneLine(d.title) || 'Your move';
    const open = act.open || (act.openRow && rows[0] ? () => act.openRow(rows[0]) : null);
    if (!rows.length && !qs.length) {
      if (z.one) return w1(card('waiting', dims, { label: T }), mark('inbox', 18), 0, 'All clear', { cls: 'is-go' }).parentNode;
      const c = card('waiting', dims, { title: T, attention: true });
      body(c, 'is-fill').appendChild(S().emptyState({ face: S().sectionFace('questions', { size: 48 }), title: 'All clear', line: z.strip ? '' : 'Nothing waits for you.' }));
      return c;
    }
    if (z.one) {
      const c = card('waiting', dims, { label: `${T}: ${n}`, onOpen: open });
      w1(c, mark('inbox', 18), n, T, { at: true, cls: 'is-at' });
      return c;
    }
    if (z.two) {
      const c = card('waiting', dims, { title: T, attention: true, onOpen: open });
      const b = body(c);
      b.appendChild(big(n, 'is-at lex-tile-big-gap'));
      const first = rows[0];
      const q = qs[0];
      const line = make('div', 'lex-tile-first');
      const face = first ? faceOf(first, 36) : mark('agents', 16);
      if (face) line.appendChild(face);
      const words = clamp('div', 'lex-tile-first-words', ` · ${oneLine(first ? first.sub : q.text)}`, 3);
      words.insertBefore(make('b', 'lex-tile-word', first ? firstName(first.title) : oneLine(q.title)), words.firstChild);
      line.appendChild(words);
      b.appendChild(line);
      return c;
    }
    const head = { title: T, count: n, attention: true };
    if (z.strip) {
      const c = card('waiting', dims, head);
      const l = list(body(c));
      rows.slice(0, fit(z, LINE)).forEach((r) => l.appendChild(waitRow(r, act)));
      return c;
    }
    const peopleInto = (host) => {
      if (people.length) { groupOf(host, 'People'); const l = list(host); people.forEach((r) => l.appendChild(waitRow(r, act))); }
      if (others.length) { groupOf(host, people.length ? 'Also waiting' : 'Waiting'); const l = list(host); others.forEach((r) => l.appendChild(waitRow(r, act))); }
    };
    const asksInto = (host, withLabel) => {
      if (!qs.length) return;
      if (withLabel) groupOf(host, 'Lex asks', qs.length);
      qs.forEach((q) => host.appendChild(question(q, act)));
    };
    const c = card('waiting', dims, head);
    if (z.wide && rows.length && qs.length) {
      const [a, b] = split(c, '50%');
      peopleInto(a);
      asksInto(b, true);
      return c;
    }
    const b = body(c);
    peopleInto(b);
    asksInto(b, rows.length > 0);
    return c;
  }

  // ── Day ────────────────────────────────────────────────────────────────────
  function eventsOf(d, now) {
    return arr(d.events).map((e) => {
      const start = ms(e.at);
      const end = ms(e.end);
      const past = e.past != null ? !!e.past : (end != null ? end : start != null ? start + 3600000 : 0) <= now;
      return { e, start, end, past, allDay: e.all_day === true, title: oneLine(e.title) };
    }).filter((x) => x.start != null || x.allDay).sort((a, b) => (a.start || 0) - (b.start || 0));
  }
  function evLine(x, isNow) {
    const n = make('div', `lex-tile-ev${isNow ? ' is-now' : ''}${x.past && !isNow ? ' is-past' : ''}`);
    const words = make('div', 'lex-tile-ev-words');
    const at = x.allDay ? 'all day' : hm(x.start);
    const kind = x.e.kind && x.e.kind !== 'meeting' ? ` · ${x.e.kind}` : '';
    words.append(make('div', 'lex-tile-ev-title', x.title), make('div', 'lex-tile-ev-sub', `${at}${x.end && !x.allDay ? `–${hm(x.end)}` : ''}${kind}`));
    n.append(make('span', 'lex-tile-ev-bar'), words);
    return n;
  }
  // The hours of the day and the events at their times; the red line of now on today. onEv(x) — an event pressed (before
  // 29.11.2026 the events of the hours had no press at all: the live pass, today-09…12).
  function timeline(xs, from, to, nowH, onEv) {
    const tl = make('div', 'lex-tile-tl');
    const span = to - from;
    const pc = (h) => `${(((h - from) / span) * 100).toFixed(3)}%`;
    for (let h = from; h < to; h++) {
      const hr = make('div', 'lex-tile-hr');
      hr.style.top = pc(h);
      hr.appendChild(make('span', 'lex-tile-hr-n', String(h).padStart(2, '0')));
      tl.appendChild(hr);
    }
    for (const x of xs) {
      // No reminder on the hours (2026-12-09: the grid holds the meetings only; the reminders are the list's).
      if (x.allDay || x.e.kind === 'reminder' || x.e.kind === 'alarm') continue;
      const a = Math.max(from, mskHour(x.start));
      const len = x.end ? Math.max(0.5, (x.end - x.start) / 3600000) : 1;
      if (a >= to) continue;
      const eb = make('div', `lex-tile-eb${x.isNow ? ' is-now' : ''}${x.past && !x.isNow ? ' is-past' : ''}`);
      eb.style.top = pc(a);
      eb.style.height = `calc(${((Math.min(len, to - a) / span) * 100).toFixed(3)}% - 3px)`;
      eb.append(make('b', null, x.title), ' ', make('span', 'lex-tile-eb-at', hm(x.start)));
      if (onEv) {
        eb.classList.add('is-open');
        eb.setAttribute('role', 'button');
        eb.setAttribute('aria-label', `${hm(x.start)}, ${x.title}`);
        press(eb, () => onEv(x));
      }
      tl.appendChild(eb);
    }
    if (nowH != null && nowH >= from && nowH <= to) {
      const line = make('div', 'lex-tile-nowl');
      line.style.top = pc(nowH);
      tl.appendChild(line);
    }
    return tl;
  }
  function day(dims, d, act) {
    const z = sizeOf(dims);
    d = d || {};
    act = act || {};
    const now = Date.now();
    const xs = eventsOf(d, now);
    const nextAt = xs.findIndex((x) => !x.past && !x.allDay);
    xs.forEach((x, i) => { x.isNow = x.e.now != null ? !!x.e.now : i === nextAt; });
    const up = xs.filter((x) => !x.past);
    const p = dayParts(d.day);
    const today = !d.day || d.day === mskDay(now);
    const left = `${up.length} left`;
    const openCal = act.openCalendar ? () => act.openCalendar(null) : null;
    const openEv = act.openCalendar ? (x) => act.openCalendar(x.e.at) : null;
    const shop = d.shopping && num(d.shopping.count, 0) > 0 ? d.shopping : null;
    const shopLine = () => S().shoppingLine({ count: num(shop.count, 0), first: arr(shop.items).map((i) => oneLine(i.text)).concat((shop.first || []).map(oneLine)).slice(0, 4),
      onClick: act.openShopping ? () => act.openShopping() : null });
    if (z.one) {
      const c = card('day', dims, { label: `${p.dow} ${p.date}, ${left}`, center: true, onOpen: openCal });
      const b = body(c, 'lex-tile-w1 is-center');
      b.append(make('span', 'lex-tile-dow', p.dow), big(p.date), make('div', 'lex-tile-label', left));
      return c;
    }
    if (z.two) {
      // The short weekday (SUN): the long one («SUNDAY») is cut to «SUND…» at this width (the live pass of 29.11.2026).
      const c = card('day', dims, { titleNode: make('span', 'lex-tile-dow', p.dow), onOpen: openCal });
      const b = body(c);
      b.appendChild(big(p.date, 'is-md lex-tile-big-gap'));
      up.slice(0, 2).forEach((x) => b.appendChild(evLine(x, x.isNow)));
      return c;
    }
    if (z.strip) {
      const c = card('day', dims, { titleNode: make('span', 'lex-tile-dow', p.dow), onOpen: openCal });
      const b = body(c, 'lex-tile-row2');
      const date = make('div', 'lex-tile-datecol');
      date.append(big(p.date, 'is-xl'), make('div', 'lex-tile-label', p.month));
      const evs = make('div', 'lex-tile-evs');
      (xs.length ? xs : []).forEach((x) => evs.appendChild(evLine(x, x.isNow)));
      if (!xs.length) evs.appendChild(make('div', 'lex-tile-quiet', 'Nothing today.'));
      b.append(date, evs);
      return c;
    }
    const titleNode = [make('span', 'lex-tile-dow', p.dow), ` ${p.date} ${p.month}`];
    const c = card('day', dims, { titleNode, sub: left, link: act.openCalendar ? { label: 'Calendar', onClick: openCal } : null });
    // The hours shown: the working day, stretched to the first and the last event and to now.
    const hours = xs.filter((x) => !x.allDay && x.e.kind !== 'reminder').flatMap((x) => [mskHour(x.start), x.end ? mskHour(x.end) : mskHour(x.start) + 1]);
    const nowH = today ? mskHour(now) : null;
    let from = Math.floor(Math.min(z.h >= 8 ? 8 : 9, ...hours, ...(nowH != null ? [nowH] : [])));
    let to = Math.ceil(Math.max(z.h >= 8 ? 21 : 20, ...hours.map((h) => h + 0.5), ...(nowH != null ? [nowH + 0.5] : [])));
    from = Math.max(0, from);
    to = Math.min(24, Math.max(to, from + 4));
    if (z.wide) {
      const [a, b] = split(c, '58%');
      a.classList.add('is-fill');
      a.appendChild(timeline(xs, from, to, nowH, openEv));
      groupOf(b, today ? 'Today' : p.weekday, xs.length || null);
      const l = make('div', 'lex-tile-daylines');
      // act.row(x) — the line of the caller (lex-today.js: a reminder is the row of В7.141 with its circle).
      xs.forEach((x) => {
        const o = { time: x.allDay ? 'all day' : hm(x.start), title: x.title, now: x.isNow, past: x.past,
          onClick: act.openCalendar ? () => act.openCalendar(x.e.at) : null };
        l.appendChild(act.row ? act.row(x, o) : S().dayLine(o));
      });
      if (!xs.length) l.appendChild(make('div', 'lex-tile-quiet', 'Nothing today.'));
      b.appendChild(l);
      if (shop) { groupOf(b, 'Shopping on the way'); b.appendChild(shopLine()); }
      return c;
    }
    const b = body(c, 'is-fill');
    b.appendChild(timeline(xs, from, to, nowH, openEv));
    // The reminders of the day under the hours (2026-12-09: not on them), the rows of the caller with their circles.
    const rem = act.row ? xs.filter((x) => x.e.kind === 'reminder') : [];
    if (rem.length) {
      groupOf(b, 'Reminders', rem.length);
      const l = make('div', 'lex-tile-daylines');
      rem.forEach((x) => l.appendChild(act.row(x, { time: hm(x.start), title: x.title, past: x.past,
        onClick: act.openCalendar ? () => act.openCalendar(x.e.at) : null })));
      b.appendChild(l);
    }
    if (shop && z.h >= 8) { groupOf(b, 'Shopping on the way'); b.appendChild(shopLine()); }
    return c;
  }

  // ── Reminders (the widget of the Mac, the boards Rem24 and Rem43: «2×4 и 4×3 можно внедрять», 15.12.2026) ─────
  // The rows of В7.141 around the line «now»: today first («for the day» on top, then by the hour), tomorrow, then the
  // days of the week ahead. A wide tile — two columns: today on the left with «New reminder» under it,
  // tomorrow and «This week» on the right (from 560 points wide); narrower — one column, each day under its name, «New reminder» at the end.
  // d = { events: [{ at, title, item, closed, forDay }], now } (the calendar's read of 8 days, the reminders not seen);
  // act = { row(e, o) — the row of the caller (lex-today.js dayRow: its circle «seen»), open(e), all(), add(text) }.
  const EN_DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const EN_MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const RU_WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const pad2 = (n) => String(n).padStart(2, '0');
  const localHm = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  function reminders(dims, d, act) {
    const z = sizeOf(dims);
    d = d || {};
    act = act || {};
    const now = new Date(d.now || Date.now());
    const day0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dayOf = (x) => Math.floor((new Date(x.getFullYear(), x.getMonth(), x.getDate()) - day0) / 86400000);
    const evs = arr(d.events).map((e) => Object.assign({}, e, { start: new Date(typeof e.at === 'number' ? e.at : ms(e.at)) })).filter((e) => !Number.isNaN(e.start.getTime()))
      .sort((a, b) => (dayOf(a.start) - dayOf(b.start)) || ((b.forDay ? 1 : 0) - (a.forDay ? 1 : 0)) || (a.start - b.start));
    const on = (n) => evs.filter((e) => dayOf(e.start) === n);
    const today = on(0);
    const tomorrow = on(1);
    const ahead = evs.filter((e) => dayOf(e.start) >= 2 && dayOf(e.start) <= 7);
    const count = today.filter((e) => !e.closed).length;
    // «Reminders 4»: the number of today's open ones in `--attention` by the name (the board), «All ›» at the right.
    const titleNode = ['Reminders'].concat(count ? [make('span', 'lex-tile-rcount', String(count))] : []);
    const c = card('reminders', dims, { titleNode, label: `Reminders${count ? `, ${count} today` : ''}`, link: act.all ? { label: 'All', onClick: () => act.all() } : null });
    const row = (e, time) => {
      const o = { title: oneLine(e.title) || 'Reminder', time, past: !e.forDay && e.start < now,
        label: `${oneLine(e.title)}${time ? `, ${time}` : ', for the day'}`, onClick: act.open ? () => act.open(e) : null };
      return act.row ? act.row(Object.assign({ kind: 'reminder', past: o.past }, e), o) : S().dayLine(o);
    };
    const LC = global.LexChecklist;
    function todayList(host) {
      groupOf(host, 'Today');
      const l = make('div', 'lex-tile-daylines lex-tile-rems');
      let lineAt = -1;
      today.forEach((e, i) => { if (!e.forDay && e.start <= now) lineAt = i; });
      const firstTimed = today.findIndex((e) => !e.forDay);
      today.forEach((e, i) => {
        if (LC && i === firstTimed && lineAt < 0) l.appendChild(LC.nowLine(localHm(now)));
        l.appendChild(row(e, e.forDay ? '' : localHm(e.start)));
        if (LC && i === lineAt) l.appendChild(LC.nowLine(localHm(now)));
      });
      if (LC && firstTimed < 0) l.appendChild(LC.nowLine(localHm(now)));
      host.appendChild(l);
    }
    function dayList(host, title, list, timeOf) {
      if (!list.length) return;
      groupOf(host, title);
      const l = make('div', 'lex-tile-daylines lex-tile-rems');
      list.forEach((e) => l.appendChild(row(e, e.forDay ? '' : timeOf(e))));
      host.appendChild(l);
    }
    function newRow(host) {
      if (!LC || !LC.newRow || !act.add) return;
      const n = LC.newRow({ prompt: 'New reminder', onEnter: (v) => { const s = String(v || '').trim(); if (!s) return; act.add(s); n.input.value = ''; } });
      n.el.classList.add('lex-tile-rnew');
      host.appendChild(n.el);
    }
    // Two columns from 560 points wide (the board Rem43 is 806, Rem24 399): the cells of a tile are counted on more
    // than one grid, its pixels say it.
    if ((Number(dims && dims.width) || 0) >= 560) {
      const [a, b] = split(c, '50%');
      todayList(a);
      newRow(a);
      dayList(b, 'Tomorrow', tomorrow, (e) => localHm(e.start));
      dayList(b, 'This week', ahead, (e) => `${RU_WD[e.start.getDay()]} ${localHm(e.start)}`);
      if (!tomorrow.length && !ahead.length) b.appendChild(make('div', 'lex-tile-quiet', 'Nothing ahead this week.'));
      return c;
    }
    const b = body(c, 'lex-tile-remlist');
    todayList(b);
    dayList(b, 'Tomorrow', tomorrow, (e) => localHm(e.start));
    for (let n = 2; n <= 7; n++) {
      const list = on(n);
      if (!list.length) continue;
      const dd = list[0].start;
      dayList(b, `${EN_DAY[dd.getDay()]}, ${dd.getDate()} ${EN_MONTH[dd.getMonth()]}`, list, (e) => localHm(e.start));
    }
    newRow(b);
    return c;
  }

  // ── Next meeting ───────────────────────────────────────────────────────────
  function meeting(dims, ev, act) {
    const z = sizeOf(dims);
    act = act || {};
    if (!ev || ms(ev.at) == null) {
      const who = act.who ? firstName(act.who) : '';
      const title = who ? `No meeting with ${who}` : 'No meeting';
      return blank(card('meeting', dims, { label: title }), z, { icon: 'calendar', title, short: 'No meeting',
        line: 'Propose a time — Lex puts it in the chat for your yes.', button: 'Propose a time', onClick: act.propose ? () => act.propose() : null });
    }
    const start = ms(ev.at);
    const end = ms(ev.end);
    const name = ev.person && ev.person.name ? oneLine(ev.person.name) : '';
    const place = placeOf(ev);
    const soon = until(start, end);
    const range = `${hm(start)}${end ? `–${hm(end)}` : ''}`;
    const talk = oneLine(ev.deal && typeof ev.deal === 'object' ? (ev.deal.title || ev.deal.name) : ev.deal) || oneLine(ev.title);
    const open = act.open ? () => act.open(ev) : act.brief ? () => act.brief(ev) : null;
    const face = (size) => (name ? M().avatar(name, { size }) : S().sectionFace('calendar', { size: 40 }));
    const whenLine = (cls) => {
      const n = make('span', cls);
      if (soon) n.append(make('span', 'lex-tile-at', soon), ' · ');
      n.append([range, place].filter(Boolean).join(' · '));
      return n;
    };
    if (z.one) {
      const c = card('meeting', dims, { label: `${oneLine(ev.title)}, ${range}`, onOpen: open });
      const b = w1(c, mark('video', 18), hm(start), soon.replace(/^in /, '') || range, { cls: 'is-md' });
      b.lastChild.classList.add('is-at');
      return c;
    }
    if (z.two) {
      const c = card('meeting', dims, { title: name ? firstName(name) : oneLine(ev.title), lead: face(36), onOpen: open });
      const b = body(c);
      b.append(big(hm(start), 'is-md lex-tile-big-gap'), whenLine('lex-tile-label is-when'), clamp('div', 'lex-tile-soft', talk, 2));
      return c;
    }
    const titleNode = [make('span', 'lex-tile-t', oneLine(ev.title)), whenLine('lex-tile-s')];
    const c = card('meeting', dims, { titleNode, lead: face(40), label: oneLine(ev.title) });
    c.firstChild.querySelector('.lex-tile-title').classList.add('is-two');
    const b = body(c);
    if (z.strip) {
      const t = clamp('div', 'lex-tile-soft lex-tile-talk', '', 2);
      t.append(make('span', 'lex-tile-faint', 'Talk about: '), talk);
      b.appendChild(t);
    } else {
      groupOf(b, 'Talk about');
      b.appendChild(clamp('div', 'lex-tile-soft', talk, 6));
      if (name) { groupOf(b, 'With'); b.appendChild(make('div', 'lex-tile-soft', name)); }
    }
    const row = make('div', 'lex-tile-btns lex-tile-foot');
    if (act.join && ev.link) row.appendChild(btn('Join', true, () => act.join(ev), mark('video', 16)));
    if (act.brief) row.appendChild(btn('Brief', !(act.join && ev.link), () => act.brief(ev)));
    if (row.childElementCount) b.appendChild(row);
    return c;
  }

  // ── Shopping list ──────────────────────────────────────────────────────────
  function shopping(dims, d, act) {
    const z = sizeOf(dims);
    d = d || {};
    act = act || {};
    const items = arr(d.items).filter((x) => oneLine(x.text));
    const left = items.filter((x) => !x.done);
    const done = items.filter((x) => x.done);
    const n = num(d.count, left.length);
    const open = act.open ? () => act.open() : null;
    const check = (x) => {
      const r = global.LexChecklist.row({ text: oneLine(x.text), done: !!x.done,
        onCircle: () => act.check && act.check(x.id, !x.done), onText: open || undefined });
      if (x.id != null) r.el.dataset.id = String(x.id);
      return r.el;
    };
    const checks = (host, xs, cls) => {
      const box = make('div', `lex-check lex-tile-checks${cls ? ` ${cls}` : ''}`);
      xs.forEach((x) => box.appendChild(check(x)));
      host.appendChild(box);
      return box;
    };
    if (z.one) {
      const c = card('shopping', dims, { label: `Shopping list: ${n}`, onOpen: open });
      w1(c, mark('shopping', 18), n, 'To buy');
      return c;
    }
    if (!items.length) {
      const c = card('shopping', dims, { title: z.two ? 'Shopping' : 'Shopping list', icon: z.two ? null : mark('shopping', 16), onOpen: open });
      body(c, 'is-fill').appendChild(S().emptyState({ face: S().sectionFace('shopping', { size: 48 }), title: 'Nothing to buy' }));
      return c;
    }
    if (z.two) {
      const c = card('shopping', dims, { title: 'Shopping', count: n, onOpen: open });
      checks(body(c), left.slice(0, fit(z, 44)));
      return c;
    }
    const c = card('shopping', dims, { title: 'Shopping list', count: n, icon: mark('shopping', 16) });
    const b = body(c);
    if (z.strip) { checks(b, left.slice(0, fit(z, 44) * 2), 'is-cols'); return c; }
    if (z.wide) { checks(b, left.concat(done), 'is-cols is-3'); return c; }
    checks(b, left);
    if (done.length) { groupOf(b, 'Bought', done.length); checks(b, done); }
    return c;
  }

  // ── News ───────────────────────────────────────────────────────────────────
  // A letter of News: `title` is its source (the newsletter), `sub` its headline (the answer of «Today»).
  // `data-board-open`: the chat of the letter opens on the board, not over it (wc-board-chat.js reads the press; before
  // 29.11.2026 a letter left the board for the whole window: the live pass, todayb-04).
  function newsCard(r, act) {
    const c = M().newsCard({ source: oneLine(r.title), title: oneLine(r.sub) || oneLine(r.title), at: r.at,
      onOpen: act.open ? (e) => { if (e) e.stopPropagation(); act.open(r); } : null });
    if (act.open) c.setAttribute('data-board-open', '');
    return pullable(c, act.pull ? act.pull(r) : null);
  }
  function news(dims, d, act) {
    const z = sizeOf(dims);
    d = d || {};
    act = act || {};
    const rows = arr(d.rows).filter((r) => r.id != null);
    const n = num(d.count, rows.length);
    const open = act.open && rows[0] ? () => act.open(rows[0]) : null;
    if (z.one) {
      const c = card('news', dims, { label: `News: ${n} new`, onOpen: act.openAll || open });
      w1(c, mark('news', 18), n, 'New today');
      return c;
    }
    if (!rows.length) {
      const c = card('news', dims, { title: 'News', icon: z.two ? null : mark('news', 16), onOpen: act.openAll || null });
      body(c, 'is-fill').appendChild(S().emptyState({ face: S().sectionFace('news', { size: 48 }), title: 'No unread letters' }));
      return c;
    }
    if (z.two) {
      const r = rows[0];
      // The head says «News · n»; the source and its time stand over the headline (the head keeps 40 for the board's menu).
      const c = card('news', dims, { title: 'News', count: n, onOpen: open });
      const b = body(c);
      b.append(make('div', 'lex-tile-src lex-tile-t', [oneLine(r.title), time(r.at)].filter(Boolean).join(' · ')),
        clamp('div', 'lex-tile-hl', oneLine(r.sub) || oneLine(r.title), 4), make('div', 'lex-tile-grow'));
      if (rows.length > 1 || n > 1) b.appendChild(make('div', 'lex-tile-faint lex-tile-more', `+${Math.max(rows.length, n) - 1} more`));
      return c;
    }
    const c = card('news', dims, { title: 'News', countText: `${n} new today`, icon: mark('news', 16) });
    const b = body(c, z.wide ? 'lex-tile-ncards' : 'lex-tile-nlist');
    const shown = z.strip ? rows.slice(0, Math.max(1, Math.floor(fit(z, 96)))) : rows;
    shown.forEach((r) => b.appendChild(newsCard(r, act)));
    return c;
  }

  // ── Notifications ──────────────────────────────────────────────────────────
  // The rows of the one feed of the drawer that have a mark (notification_levels.sql, contract §6, 10.12.2026): a yellow
  // number — what the icon counts — or a status dot — what waits quietly, yellow or blue — and the chats read but not
  // answered (a yellow dot), in the order of Waiting (Gennady 14.12.2026): the numbers first, the freshest on top, then the
  // yellow dots, then the blue ones; a pin does not lift a row here. A row is
  // the row of the drawer itself (act.line: its face, its words, its number or dot, ⋯ with Mark as read and the rest of the
  // menu of its chat); a press opens what it opens there. No queue of its own and no cross: a row goes when it is read.
  // The number of the head is the number of the icon: the sum of the yellow numbers of the rows — the dots count nothing; 0
  // — no number. All on the top level: no folds, no tabs. Nothing marked — the empty state of before.
  function notifications(dims, d, act) {
    const z = sizeOf(dims);
    d = d || {};
    act = act || {};
    const rows = arr(d.rows).filter((r) => r && r.key != null);
    const n = rows.length;
    const count = Math.max(0, Math.floor(Number(d.count) || 0));
    if (z.one) {
      const first = rows[0] && act.line ? () => { const l = act.line(rows[0]); const m = l && (l.querySelector('.lex-section-row-main') || l); if (m) m.click(); } : null;
      const c = card('notifications', dims, { label: `Notifications: ${count}`, onOpen: first });
      w1(c, mark('bell', 18), count, count === 1 ? 'Notification' : 'Notifications', { at: count > 0 });
      return c;
    }
    if (!n) {
      const c = card('notifications', dims, { title: 'Notifications', icon: z.two ? null : mark('bell', 16) });
      body(c, 'is-fill').appendChild(S().emptyState({ face: S().sectionFace('bell', { size: 48 }), title: 'Nothing waits' }));
      return c;
    }
    const c = card('notifications', dims, { title: 'Notifications', ...(count ? { count } : {}), icon: z.two ? null : mark('bell', 16) });
    const l = list(body(c));
    for (const r of rows) {
      const el = act.line ? act.line(r) : null;
      if (!el) continue;
      el.classList.add('lex-tile-notice');
      noticeMark(el, act.notice ? act.notice(r) : null, act.share ? act.share(r) : null);
      l.appendChild(el);
    }
    return c;
  }
  // The yellow number of a row of «Notifications» is its share of the number on the icon (Gennady 12.12.2026: «на иконке 2 —
  // и в блоке видно, какие это»), whatever kind the row is — a person, an agent, a chat of Lex, the services. It stands in
  // a slot of its own, with no key of the live numbers (their repaint does not touch it; the block is drawn anew when the
  // marks change). A row with a share: its own number and its status dot give place to it. A row without one keeps its dot;
  // a number of its own (a person whose message came with no notification) turns into the dot — so the numbers of the
  // block always add up to the icon. share null — a server before the shares: the row as the drawer draws it.
  function noticeShare(el, share) {
    if (share == null) return;
    const own = el.querySelector('.lex-section-count:not(.is-dot)');
    if (!(share > 0)) {
      if (own) {
        own.dataset.dot = '';
        own.classList.add('is-dot');
        own.textContent = '';
        own.setAttribute('aria-label', 'Unread');
        const host = own.closest('[data-unread-host]');
        if (host && !own.hidden) { host.classList.remove('has-count'); host.classList.add('has-dot'); }
      }
      return;
    }
    const n = S().make('span', 'lex-section-count lex-tile-share', share > 99 ? '99+' : String(share));
    n.setAttribute('aria-label', `${share} on the icon`);
    const at = own || el.querySelector('.lex-section-count, .lex-status-dot');
    for (const x of el.querySelectorAll('.lex-section-count, .lex-status-dot')) if (x !== at) x.remove();
    const place = at ? at.parentNode : el.querySelector('.lex-section-row-subline') || el.querySelector('.lex-section-row-top');
    if (at) at.replaceWith(n); else if (place) place.appendChild(n);
    el.dataset.unreadHost = '';
    el.classList.remove('has-dot');
    el.classList.add('has-count');
  }

  // The mark of a row of Waiting (the column of the list of chats, lex-flow.js) and of «Notifications» (Gennady 14.12.2026):
  // level 'number' — the yellow number of its share of the icon (noticeShare); 'waiting' or 'done' — its own number turns
  // into the dot and a row with no mark drawn gets the status dot of the level; null (an older page) — the share as before.
  function noticeMark(el, level, share) {
    if (!el) return;
    // a number of the people with no share (a message that came with no notification) keeps its own number (15.12.2026)
    if (!level || level === 'number') { if (level !== 'number' || share > 0) noticeShare(el, share); return; }
    noticeShare(el, share == null ? null : 0);
    noticeDot(el, level);
  }
  // A row of «Notifications» with a dot and no mark of its own drawn (a chat read but not answered): the status dot of its
  // level in the place of the number (В7.136), as a line of a list carries it.
  function noticeDot(el, level) {
    if (el.querySelector('.lex-section-count:not([hidden]), .lex-status-dot:not([hidden])')) return;
    const place = el.querySelector('.lex-section-row-subline') || el.querySelector('.lex-section-row-top');
    if (!place) return;
    const d = S().statusDot(level);
    d.classList.add('lex-tile-notice-dot');
    place.appendChild(d);
  }

  // ── Agents ─────────────────────────────────────────────────────────────────
  const STATE = { wait: 'waiting', run: 'working', done: 'idle' };
  // The state of an agent is the status dot of the lines (В7.136, Gennady 05.12.2026): yellow — it waits for Gennady, read
  // or not (12.12.2026), grey breathing — it works, blue — done today. A line of the list has it at the right of its second line (agentRow); a face
  // of the small tile has it on its corner.
  const STATUS = { wait: 'waiting', run: 'working', done: 'done' };
  const statusOf = (r) => STATUS[r.state] || 'done';
  function stateMark(r) {
    const n = S().statusDot(statusOf(r));
    n.classList.add('lex-tile-dot');
    return n;
  }
  function agents(dims, d, act) {
    const z = sizeOf(dims);
    d = d || {};
    act = act || {};
    const order = { wait: 0, run: 1, done: 2 };
    const rows = arr(d.rows).filter((r) => r.key).sort((a, b) => (order[a.state] ?? 2) - (order[b.state] ?? 2));
    const need = rows.filter((r) => r.state === 'wait').length;
    const run = rows.filter((r) => r.state === 'run').length;
    const summary = `${need} need you · ${run} working`;
    const openAll = act.openAll ? () => act.openAll() : null;
    if (z.one) {
      const c = card('agents', dims, { label: `Agents: ${summary}`, onOpen: openAll });
      w1(c, mark('agents', 18), need || run, need ? 'Need you' : 'Working', { cls: need ? 'is-at' : '',
        dot: rows.some((r) => r.state === 'wait') });
      return c;
    }
    if (!rows.length) {
      const c = card('agents', dims, { title: 'Agents', icon: z.two ? null : mark('agents', 16), onOpen: openAll });
      body(c, 'is-fill').appendChild(S().emptyState({ face: S().sectionFace('agents', { size: 48 }), title: 'No agents at work today' }));
      return c;
    }
    if (z.two) {
      const c = card('agents', dims, { title: 'Agents', onOpen: openAll });
      const b = body(c);
      const grid = make('div', 'lex-tile-agg');
      rows.slice(0, 6).forEach((r) => {
        const f = make('span', 'lex-tile-ag');
        f.append(S().agentFace(r.key, { size: 40, name: oneLine(r.title) }), stateMark(r));
        grid.appendChild(f);
      });
      const foot = make('div', 'lex-tile-label');
      foot.append(make('span', 'lex-tile-at', `${need} need you`), ` · ${run} working`);
      b.append(grid, foot);
      return c;
    }
    const c = card('agents', dims, { title: 'Agents', sub: summary, icon: mark('agents', 16), link: openAll ? { label: 'All', onClick: openAll } : null });
    const rowOf = (r) => {
      const el = S().agentRow({ key: r.key, name: oneLine(r.title) || r.key, time: time(r.at), state: STATE[r.state] || 'idle',
        text: oneLine(r.text) || oneLine(r.title) || null, status: statusOf(r), onClick: act.open ? () => act.open(r) : null });
      el.classList.add('lex-tile-row');
      if (act.menu) act.menu(el, r);
      return pullable(el, act.pull ? act.pull(r) : null);
    };
    const b = body(c, z.wide ? 'is-cols' : '');
    const l = list(b);
    (z.strip ? rows.slice(0, fit(z, LINE)) : rows).forEach((r) => l.appendChild(rowOf(r)));
    return c;
  }

  // ── A folder of chats (the small sizes; the larger ones are the list of chats of the window) ─────────────────────
  function faceGrid(faces, size, cls, badges) {
    const g = make('div', `lex-tile-fgrid${cls ? ` ${cls}` : ''}`);
    for (let i = 0; i < 4; i++) {
      const f = faces[i];
      const cell = make('span', 'lex-tile-fcell');
      if (f) {
        cell.appendChild(chatFace(f, oneLine(f.title) || f.letter || '', size));
        if (badges && num(f.unread, 0) > 0) cell.appendChild(badge(num(f.unread, 0)));
      } else cell.classList.add('is-blank');
      g.appendChild(cell);
    }
    return g;
  }
  function folder(dims, d, act) {
    const z = sizeOf(dims);
    d = d || {};
    act = act || {};
    const faces = arr(d.faces);
    const rows = arr(d.rows);
    const unread = num(d.unread, faces.reduce((s, f) => s + num(f.unread, 0), 0));
    const name = oneLine(d.title) || 'Folder';
    const open = act.open ? () => act.open() : null;
    if (z.one) {
      const c = card('folder', dims, { label: `${name}${unread ? `: ${unread} unread` : ''}`, center: true, onOpen: open });
      const b = body(c, 'lex-tile-w1 is-center');
      b.appendChild(faceGrid(faces, 36, 'is-mini'));
      if (unread) b.appendChild(badge(unread)).classList.add('is-corner');
      b.appendChild(make('div', 'lex-tile-label', name));
      return c;
    }
    if (z.two) {
      const c = card('folder', dims, { title: name, count: faces.length || null, onOpen: open });
      body(c, 'lex-tile-mid').appendChild(faceGrid(faces, 36, 'is-big', true));
      return c;
    }
    const c = card('folder', dims, { title: name, icon: mark('folder', 16), countText: unread ? `${unread} unread` : null });
    const b = body(c);
    // 4×2 is the row of faces (as on an iPad folder); taller sizes are the lines of the chats when they are given.
    if (rows.length && !z.strip) {
      const l = list(b);
      rows.forEach((r) => {
        const el = S().row({ chat: true, lead: chatFace(r, oneLine(r.title) || r.letter || '', 40), title: oneLine(r.title),
          sub: oneLine(r.sub), time: time(r.at), strong: num(r.unread, 0) > 0, end: num(r.unread, 0) > 0 ? badge(num(r.unread, 0)) : null,
          onClick: act.openRow ? () => act.openRow(r) : null });
        el.classList.add('lex-tile-row');
        l.appendChild(el);
      });
      return c;
    }
    // No lines given: the people of the folder in a row, their faces and first names; the tile opens the folder.
    if (open) { c.classList.add('is-open'); c.addEventListener('click', (e) => { if (!e.target.closest('button, a, [role="button"]')) open(); }); }
    const strip = make('div', 'lex-tile-faces');
    faces.forEach((f) => {
      const one = make('span', 'lex-tile-face');
      one.appendChild(chatFace(f, oneLine(f.title) || f.letter || '', 40));
      if (num(f.unread, 0) > 0) one.appendChild(badge(num(f.unread, 0)));
      one.appendChild(make('span', 'lex-tile-label', firstName(f.title || f.letter)));
      strip.appendChild(one);
    });
    b.appendChild(strip);
    return c;
  }

  // ── A chat (its small sizes; the live chat is the window's) ────────────────
  function chat(dims, d, act) {
    const z = sizeOf(dims);
    d = d || {};
    act = act || {};
    const name = oneLine(d.title) || '?';
    const unread = num(d.unread, 0);
    const open = act.open ? () => act.open() : null;
    const face = (size) => chatFace(d, d.letter || name, size);
    const last = d.last && typeof d.last === 'object' ? d.last : null;
    if (z.one) {
      const c = card('chat', dims, { label: `${name}${unread ? `: ${unread} unread` : ''}`, center: true, onOpen: open });
      const b = body(c, 'lex-tile-w1 is-center');
      b.appendChild(face(40));
      if (unread) b.appendChild(badge(unread)).classList.add('is-corner');
      b.appendChild(make('div', 'lex-tile-label', firstName(name)));
      return c;
    }
    if (z.two) {
      const c = card('chat', dims, { title: firstName(name), lead: face(36), onOpen: open });
      if (unread) c.firstChild.appendChild(badge(unread));
      const b = body(c);
      b.appendChild(clamp('div', 'lex-tile-text', last ? oneLine(last.text) : oneLine(d.sub), 4));
      b.appendChild(make('div', 'lex-tile-grow'));
      const foot = make('div', 'lex-tile-foot2');
      if (d.yourMove) foot.appendChild(chip('Your move', true));
      foot.append(make('span', 'lex-tile-gap'), make('span', 'lex-tile-time', last ? time(last.at) : ''));
      b.appendChild(foot);
      return c;
    }
    const titleNode = [make('span', 'lex-tile-t', name)];
    if (d.sub && !z.strip) titleNode.push(make('span', 'lex-tile-s', oneLine(d.sub)));
    const c = card('chat', dims, { titleNode, lead: face(40), onOpen: open, label: name });
    if (titleNode.length > 1) c.firstChild.querySelector('.lex-tile-title').classList.add('is-two');
    if (unread) c.firstChild.appendChild(badge(unread));
    const b = body(c, 'lex-tile-msgs');
    if (d.yourMove && !z.strip) {
      const s = make('div', 'lex-tile-strip');
      s.append(make('b', null, 'Your move'), make('span', 'lex-tile-strip-words', oneLine(d.yourMove)));
      b.appendChild(s);
    }
    b.appendChild(make('div', 'lex-tile-grow'));
    if (last && oneLine(last.text)) {
      const stamp = M().stamp ? M().stamp({ channel: d.channel, at: last.at }) : null;
      b.appendChild(M().bubble({ side: last.me ? 'out' : 'in', text: String(last.text), format: 'markdown', stamp }));
    }
    return c;
  }

  // ── A page of Docs (its small sizes; the live page is wc-board-doc.js) ─────
  function edited(e) {
    if (!e) return '';
    return ms(e) != null && /\d{4}-\d{2}-\d{2}/.test(String(e)) ? `Edited ${time(e)}` : `Edited ${oneLine(e)}`;
  }
  function doc(dims, d, act) {
    const z = sizeOf(dims);
    d = d || {};
    act = act || {};
    const title = oneLine(d.title) || 'Untitled';
    const snip = oneLine(d.snippet);
    const open = act.open ? () => act.open() : null;
    const ico = () => { const i = make('span', 'lex-tile-docico'); i.appendChild(mark('docs', 16)); return i; };
    if (z.one) {
      const c = card('doc', dims, { label: title, onOpen: open });
      const top = make('span', 'lex-tile-ico');
      top.appendChild(mark('docs', 18));
      c.firstChild.insertBefore(top, c.firstChild.firstChild);
      body(c, 'lex-tile-w1').appendChild(clamp('div', 'lex-tile-doct is-sm', title, 3));
      return c;
    }
    if (z.two) {
      const c = card('doc', dims, { label: title, onOpen: open, icon: ico() });
      const b = body(c);
      b.append(clamp('div', 'lex-tile-doct', title, 2), clamp('div', 'lex-tile-snip', snip, 4));
      return c;
    }
    // 4×2 names the page in the head; taller sizes put «Docs» (or the page's place, d.path) there and the name large below.
    const c = card('doc', dims, { title: z.strip ? title : oneLine(d.path) || 'Docs', icon: ico(), onOpen: open, label: title });
    const b = body(c, 'is-fill');
    if (!z.strip) b.appendChild(clamp('div', 'lex-tile-doct is-lg', title, 2));
    b.appendChild(clamp('div', 'lex-tile-snip is-page', snip, z.strip ? 3 : z.h >= 8 ? 24 : 10));
    b.appendChild(make('div', 'lex-tile-grow'));
    if (d.edited) b.appendChild(make('div', 'lex-tile-time', edited(d.edited)));
    return c;
  }

  // ── Nothing to show, by size ───────────────────────────────────────────────
  // o: { icon, title, short (the word under the face of a 1×1), line, button, onClick }. 4×4 and larger — the common
  // empty state (face 48, title, line, the main button); 4×2 — the same without the face; 2×2 — the face, the title and
  // the button at the foot; 1×1 — the face and one short word, the whole tile is the press.
  function blank(c, z, o) {
    const act = o.button && o.onClick ? { label: o.button, onClick: o.onClick } : null;
    if (z.one) {
      c.classList.add('is-center');
      if (o.onClick) { c.classList.add('is-open'); c.addEventListener('click', () => o.onClick()); }
      const b = body(c, 'lex-tile-w1 is-center');
      b.append(S().sectionFace(o.icon || 'agents', { size: 40 }), make('div', 'lex-tile-label', o.short || o.title || ''));
      return c;
    }
    if (z.two) {
      const b = body(c, 'lex-tile-blank');
      b.append(S().sectionFace(o.icon || 'agents', { size: 40 }), clamp('div', 'lex-tile-doct', o.title || '', 3), make('div', 'lex-tile-grow'));
      if (act) { const row = make('div', 'lex-tile-btns'); row.appendChild(btn(act.label, true, act.onClick)); b.appendChild(row); }
      return c;
    }
    const e = S().emptyState({ face: S().sectionFace(o.icon || 'agents', { size: 48 }), title: o.title || '', line: o.line || '', action: act });
    if (z.strip) e.firstChild.remove();
    const main = e.querySelector('.lex-empty-act');
    if (main) main.classList.add('is-main');
    body(c, 'is-fill').appendChild(e);
    return c;
  }

  // ── A chat tile not open yet (the live pass of 29.11.2026: «как в макете — живой чат с полем ввода») ──
  // The window has one thread and one field (wc-board-chat.js), so a tile whose chat is not open shows the chat as it
  // will stand: its last messages as the bubbles of a chat (whole words, the newest at the foot, the older ones go up
  // out of sight) and the field «Message <name>…» under them. A press on the field opens the chat inside this tile and
  // puts the cursor into the window's own field there. o: { turns: [{ out, text }], hint, onCompose }.
  const SEND_D = ['M12 19V5', 'M5 12l7-7 7 7'];
  // The last turns of a chat (folder_item / profi_item) as the bubbles of peek: { out, text }; a file without words —
  // its name. The twelve newest.
  function peekTurns(turns) {
    return arr(turns).filter((t) => t && !t.hide && (t.role === 'user' || t.role === 'assistant')).slice(-12).map((t) => {
      const files = arr(t.attachments).filter((a) => a && (a.path || a.url));
      // The wrappers of the server's own (<client_text>, snake_case) are not words of the chat.
      const text = String(t.shown || t.content || '').replace(/<\/?[a-z]+(?:_[a-z]+)+>/gi, '').trim();
      // status — the step of the ladder of what went out (message_status_ladder.sql), for the tick of a tile's last line.
      return { out: t.role === 'assistant' || t.origin === 'folder_out' || t.origin === 'profi_sent', text: text || (files.length ? (files[0].name || 'File') : ''),
        status: typeof t.status === 'string' && t.status ? t.status : null };
    });
  }
  function peek(o) {
    o = o || {};
    const box = make('div', 'lex-tile-peek');
    const msgs = make('div', 'lex-tile-peek-msgs');
    arr(o.turns).forEach((t) => {
      const text = String((t && t.text) || '').trim();
      // The same bubble and the same body as the live chat (20-chat.md: a chat tile is the live chat in every size).
      if (text) msgs.appendChild(M().bubble({ side: t.out ? 'out' : 'in', text, format: 'markdown' }));
    });
    box.appendChild(msgs);
    if (o.onCompose) {
      const f = make('button', 'lex-tile-cmp');
      f.type = 'button';
      f.setAttribute('aria-label', o.hint || 'Message');
      f.append(make('span', 'lex-tile-cmp-hint', o.hint || 'Message…'));
      const go = make('span', 'lex-tile-cmp-send');
      go.appendChild(S().markSvg(SEND_D, 16, 2));
      f.appendChild(go);
      press(f, () => { o.onCompose(); focusField(box); });
      box.appendChild(f);
    }
    return box;
  }
  // The window's field, once the chat stands inside the tile of `from` (it comes within a few frames; 2 s at most).
  function focusField(from) {
    const tile = from.closest('.lex-board-block');
    const t0 = Date.now();
    const look = () => {
      const host = tile && tile.isConnected ? tile : document.querySelector('.lex-board-block .lex-board-chat-body');
      const input = host && host.querySelector('.wc-composer-wrap textarea');
      if (input) { input.focus({ preventScroll: true }); return; }
      if (Date.now() - t0 < 2000) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }

  // ── The empty block ────────────────────────────────────────────────────────
  // o: { icon (a mark of a section: agents, calendar, docs, news, shopping, inbox, chat, folder…), title, line, button, onClick }
  function empty(dims, o) {
    const z = sizeOf(dims);
    o = o || {};
    return blank(card('empty', dims, { label: o.title || '' }), z, o);
  }

  global.LexTiles = { waiting, day, reminders, meeting, shopping, news, agents, notifications, noticeMark, folder, chat, doc, empty, peek, peekTurns, TILE_CSS_VERSION, pullable };
})(typeof window !== 'undefined' ? window : globalThis);
