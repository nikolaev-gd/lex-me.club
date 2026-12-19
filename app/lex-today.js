// lex-today.js — the blocks «Today» over the list of the people of a NARROW window, on the page and in the Mac app
// (iteration 1 of docs/archive/PLAN-HOME-TODAY-FLOW.md; docs/spec/20-chat.md, «Главная на компьютере»). Two cards: «Waiting for
// you» — what waits for Gennady, the freshest first, three lines and «Show all N»; «Day» — what is left of today in the
// calendar, the nearest one in the colour of «look here», and the line of the shopping list. The iPhone draws the same on
// its «Today» (TodayHome.swift, Parts/TodayCard.swift). A wide window has the sidebar and the blocks of a place instead
// (webchat/wc-places.js, lex-blocks.js, 18.12.2026).
//
// The data is one answer of the edge function today (GET /functions/v1/today; its contract —
// dev-tools/fixtures/today-answer.json): the copy kept on the device draws the first frame, the server's answer takes
// its place (lex-reads.js, `today`). The place of the blocks holds from the first showing, and the list under them does not
// move while they come: nothing known yet — two empty cards (LexSection.todayPlace) at the height of the folded blocks;
// what comes into that place keeps the area at least that high while the main page stays on the screen (`hold`).
// The empty place climbs the one ladder of loading (lex-skeleton.js, В7.87). The blocks follow the signals of the database
// through the frame of a section (LexSection.createFrame), only while the main page is on the screen — no timer. Every part
// fails on its own. The service only reads: nothing here marks anything read.
//
// create(deps) — deps: host, read(show), signals, line(c), openAgent(key, chatKey), showFeed(), openQuestions(),
// openCalendar(at), openShopping(), seenReminder(item, back), checkShopping(id, done), onShown(on).
// create(deps) gives: setActive(on), warm(), lookNow(), markRead(key), shown, answer.
(function (global) {
  'use strict';

  // The signals of the sources (docs/archive/PLAN-HOME-TODAY-FLOW.md, «Под капотом»): the chats of the people (unread, chats,
  // profi, folders), the questions (em), the calendar and the shopping list, and those the section Agents reads again
  // on (webchat/wc-agents.js: folders, unread, agent_screen).
  // The board reads on the signal of News too (lex-news.js: news).
  const EVENTS = ['unread', 'chats', 'profi', 'folders', 'em', 'calendar', 'shopping', 'agent_screen', 'news'];
  const FOLD = 3;
  const DAY_MAX = 3;

  // The day of Moscow, 'YYYY-MM-DD' (the day of the answer is Moscow's: `day.day`).
  let moscow = null;
  function moscowDay(at) {
    const d = at instanceof Date ? at : new Date(at);
    try {
      if (!moscow) moscow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit' });
      const p = Object.fromEntries(moscow.formatToParts(d).map((x) => [x.type, x.value]));
      return `${p.year}-${p.month}-${p.day}`;
    } catch (_) {
      // No zone database: Moscow is UTC+3 all the year.
      return new Date(d.getTime() + 3 * 3600 * 1000).toISOString().slice(0, 10);
    }
  }
  const ms = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : null; };
  const pad = (n) => String(n).padStart(2, '0');
  // The time as the calendar writes it (wc-calendar.js hm): the device's own clock.
  const hm = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

  // The events to draw now: none from a copy of another day; none that is over (its end, or its start when it has no
  // end); at most three, in the server's order. The first is the nearest.
  function dayEvents(day, now) {
    if (!day || typeof day !== 'object' || !Array.isArray(day.events)) return [];
    const t = now instanceof Date ? now.getTime() : Number(now);
    if (day.day !== moscowDay(t)) return [];
    return day.events.filter((e) => {
      if (!e || typeof e !== 'object' || !unseen(e)) return false;
      const start = ms(e.at);
      // An event of the whole day without an end lasts the day of its start.
      const end = start == null ? null : endOf(e);
      return end != null && end > t;
    }).slice(0, DAY_MAX);
  }
  // The day of the answer is today: its events say something of today (a copy of another day says nothing).
  const isToday = (day, now) => !!(day && typeof day === 'object' && day.day === moscowDay(now));
  // The end of an event: its end; an event of the whole day without one lasts the day of its start; else its start.
  const endOf = (e) => {
    const start = ms(e.at);
    return ms(e.end) != null ? ms(e.end) : (e.all_day === true && start != null ? start + 24 * 3600 * 1000 : start);
  };
  // The board's day: every event of today, the past ones too (`day.all`; an older answer has only what is left —
  // `day.events`), each with `past`. None from a copy of another day.
  // The reminders whose circle was pressed here (2026-12-09): gone from the day at once, whatever a copy still says.
  const seenHere = new Set();
  const unseen = (e) => !(e && e.kind === 'reminder' && e.item && seenHere.has(String(e.item)));
  function dayAll(day, now) {
    if (!day || typeof day !== 'object') return [];
    const t = now instanceof Date ? now.getTime() : Number(now);
    if (day.day !== moscowDay(t)) return [];
    const list = Array.isArray(day.all) ? day.all : (Array.isArray(day.events) ? day.events : []);
    return list.filter((e) => e && typeof e === 'object' && ms(e.at) != null && unseen(e)).map((e) => {
      const end = endOf(e);
      return Object.assign({}, e, { past: end != null && end <= t });
    });
  }
  // «Friday, 27 November»: the day of Moscow in English words.
  let moscowWords = null;
  function dayWords(at) {
    const d = at instanceof Date ? at : new Date(at);
    try {
      if (!moscowWords) moscowWords = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Moscow', weekday: 'long', day: 'numeric', month: 'long' });
      const p = Object.fromEntries(moscowWords.formatToParts(d).map((x) => [x.type, x.value]));
      return `${p.weekday}, ${p.day} ${p.month}`;
    } catch (_) {
      const m = new Date(d.getTime() + 3 * 3600 * 1000);
      const W = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      return `${W[m.getUTCDay()]}, ${m.getUTCDate()} ${M[m.getUTCMonth()]}`;
    }
  }

  // The parts of an answer taken into what the screen holds: a part that failed keeps what was there. The agents fail
  // on their own inside «waiting» (`failed` names "agents", the rest of «waiting» came): the agents' lines the screen
  // held stay among the new ones, by their time — and the part `agents` of the board stays as it was too.
  const PARTS = ['waiting', 'day', 'shopping', 'news', 'agents'];
  const timeOf = (r) => ms(r && r.at) || 0;
  function merge(held, v) {
    const out = Object.assign({}, held || {});
    const failed = new Set(Array.isArray(v && v.failed) ? v.failed.map(String) : []);
    for (const k of PARTS) {
      if (v && v[k] != null && typeof v[k] === 'object' && !failed.has(k)) out[k] = v[k];
    }
    const before = held && held.waiting && Array.isArray(held.waiting.rows) ? held.waiting.rows : [];
    if (failed.has('agents') && !failed.has('waiting') && out.waiting && out.waiting !== (held && held.waiting)) {
      const kept = before.filter((r) => r && r.kind === 'agent');
      const rows = (Array.isArray(out.waiting.rows) ? out.waiting.rows : []).filter((r) => !(r && r.kind === 'agent'));
      const all = rows.concat(kept).sort((a, b) => timeOf(b) - timeOf(a));
      out.waiting = Object.assign({}, out.waiting, { rows: all, count: (Number(out.waiting.count) || rows.length) + kept.length });
    }
    if (v && v.sections && typeof v.sections === 'object') out.sections = v.sections;
    if (v && v.at) out.at = v.at;
    return out;
  }

  function create(deps) {
    const S = global.LexSection;
    const host = deps.host;
    let active = false;
    let layout = 'blocks';  // 'blocks' — over the list of the people; 'board' — the board on the whole window
    let held = null;        // what the screen holds: { sections, waiting, day, shopping, news, agents }, by merge()
    const ticked = new Set();   // the purchases marked on the board, drawn bought until an answer no longer has them
    let drawn = '';         // the last answer drawn, as text: an equal answer draws nothing again
    let open = false;       // «Show all N» pressed
    let shown = false;
    let settled = false;    // something is known: a copy or an answer came, or the read failed — the empty place goes
    let hold = 0;           // the height (px) the empty place stood at, while this showing of the main page lasts
    const textOf = (v) => { try { return JSON.stringify(v); } catch (_) { return null; } };

    // ── the lines of «Waiting for you» ────────────────────────────────────────
    const at = (r) => (r && r.at ? S.listTime(r.at) : '');
    // The words shown, in one line and without a Profi.ru order number (lex-agent-words.js, one rule for every screen).
    const oneLine = (s) => (global.LexAgentWords ? global.LexAgentWords.shown(s || '') : String(s || '').replace(/\s+/g, ' ').trim());
    // from — the tile of the board the line stands in (what it opens stands there); none — the blocks of a narrow window.
    function waitLine(r, from) {
      if (!r || typeof r !== 'object') return null;
      try {
        if (r.kind === 'person') return r.line && deps.line ? deps.line(r.line) : null;
        if (r.kind === 'agent') {
          const key = (r.face && r.face.agent) || r.key;
          // One row per agent with the number of its waiting chats (28.11.2026): «Агент Профи · 29», as many as its rows
          // in the filter Waiting of Flow, where a row is a chat.
          const n = Math.floor(Number(r.waitingChats) || 0);
          const name = r.title || key;
          return S.agentRow({
            key, name: n > 0 ? `${name} · ${n}` : name, time: at(r), state: 'waiting', text: oneLine(r.sub) || name,
            unread: Number(r.unread) || 0, id: `today:${r.chatKey || key}`,
            onClick: () => deps.openAgent(key, r.chatKey || null, from),
          });
        }
        if (r.kind === 'orders') {
          // The line «New orders» of Flow (lex-flow.js): the mark of Профи.ру, its number of the unread.
          return S.row({
            chat: true,
            lead: global.LexMessage.avatarMark('profi', 48),
            title: r.title || 'New orders', sub: oneLine(r.sub) || 'Nothing yet.', strong: true,
            onClick: () => deps.showFeed(from), unread: { chat: '__lex_profi_orders__', number: true },
          });
        }
        if (r.kind === 'questions') {
          // The section's sign, its name (the one of its entry and its block, «Ждёт тебя») with the number of its queue
          // (the row's `unread` is lex_em_questions_waiting — the count of its screen, flow_feed.sql) and the last question;
          // its dot is yellow while a question waits, read or not (lex_unread.waiting).
          const n = Math.max(0, Math.floor(Number(r.unread) || 0));
          return S.row({
            chat: true,
            lead: S.sectionFace('questions', { size: 48 }),
            title: n > 0 ? `${S.ENTRY_TITLES.questions} · ${n}` : S.ENTRY_TITLES.questions,
            sub: oneLine(r.sub), time: at(r),
            onClick: () => deps.openQuestions(from), unread: { waits: 'questions' },
          });
        }
      } catch (e) {
        console.warn('[today] line:', r.kind, e && e.message);
      }
      return null;
    }
    // A row of «Your move» pressed in a tile: the same press as its line (its own button — the line's outer node has no
    // handler, and a click on it did nothing: the live pass of 29.11.2026, «Агент Профи», «Маркетолог»).
    function openWait(r, id) {
      const n = waitLine(r, id);
      const b = n && (n.querySelector('.lex-section-row-main') || n);
      if (b) b.click();
    }
    function waitingCard(w) {
      const rows = (Array.isArray(w.rows) ? w.rows : []).map(waitLine).filter(Boolean);
      // The number of «Your move» is its rows (19.12.2026): the same as «Show all N», whatever an older server sums.
      const count = rows.length;
      return S.todayCard({
        // «Your move» (19.12.2026): the people without an answer, New orders, the agents, the row «Ждёт тебя»; its number —
        // its rows (today-parts.ts waitingPart). «Ждёт тебя» is the queue of questions alone, with its own number on its row.
        title: 'Your move', count, rows, empty: 'Nothing needs your move.', fold: FOLD, open,
        onToggle: (on) => { open = on; },
      });
    }

    // ── «Day» ─────────────────────────────────────────────────────────────────
    function dayCard(day, shopping, sections, now) {
      const rows = [];
      const today = isToday(day, now);
      const list = dayEvents(day, now);
      // The nearest: the first with an hour; an event of the whole day is not «next» while one with an hour is there.
      const timed = list.findIndex((e) => e.all_day !== true);
      const nearest = timed >= 0 ? timed : 0;
      list.forEach((e, i) => {
        const start = ms(e.at);
        const time = e.all_day === true ? 'all day' : hm(start);
        rows.push(dayRow(e, {
          time, title: oneLine(e.title), now: i === nearest,
          label: `${time}, ${oneLine(e.title)}${i === nearest ? ', next' : ''}`,
          onClick: () => deps.openCalendar(null),   // the day of today, as on the iPhone (TodayBlocks.swift)
        }));
      });
      const events = rows.length;
      if (sections.shopping !== false && shopping && Number(shopping.count) > 0) {
        rows.push(S.shoppingLine({ count: shopping.count, first: shopping.first, onClick: () => deps.openShopping() }));
      }
      const card = S.todayCard({
        title: 'Day', link: { label: 'Calendar', onClick: () => deps.openCalendar(null) },
        rows, fold: rows.length,
      });
      // Nothing left today — the grey line under the head, the shopping list under it; a copy of another day says
      // nothing of today, and the line is not written.
      if (!events && today) {
        const empty = S.make('div', 'lex-today-empty', 'Nothing else today.');
        card.insertBefore(empty, card.querySelector('.lex-today-rows'));
      }
      return card;
    }

    const leavingHere = new Set();
    let paintLater = false;
    function dayRow(e, o) {
      const LC = global.LexChecklist;
      if (!(e && e.kind === 'reminder' && e.item && !e.repeat && LC && LC.remindRow && deps.seenReminder)) return S.dayLine(o);
      const item = String(e.item);
      const r = LC.remindRow({
        title: o.title, time: o.time, past: !!e.past, closed: e.closed === true, label: o.label,
        onCircle: () => seeIt(item, r), onOpen: o.onClick,
      });
      r.el.dataset.item = item;
      return r.el;
    }
    // The circle pressed: filled at once, the row leaves in 0.8 s (the day is not drawn anew meanwhile); the base hears
    // «seen» (deps.seenReminder: its «Done» with Undo); Undo or a refusal brings the row back as it was.
    function seeIt(item, r) {
      if (leavingHere.has(item) || seenHere.has(item)) return;
      leavingHere.add(item);
      r.press(() => {
        if (!leavingHere.delete(item)) return;
        seenHere.add(item);
        paint();
      });
      let back = false;
      deps.seenReminder(item, () => {
        if (back) return;
        back = true;
        if (leavingHere.delete(item)) r.back();
        seenHere.delete(item);
        paint();
      });
    }
    // A purchase marked on the board: drawn bought at once, the change goes the section's way; a press again takes it back.
    function tick(id) {
      const done = !ticked.has(id);
      if (done) ticked.add(id); else ticked.delete(id);
      paint();
      Promise.resolve(deps.checkShopping ? deps.checkShopping(id, done) : null).catch((e) => {
        console.warn('[today] shopping:', e && e.message);
        if (done) ticked.delete(id); else ticked.add(id);
        paint();
      });
    }
    function paint() {
      // A row of a reminder leaving after its circle: the day waits for it (drawn once it is gone, nothing jumps).
      if (leavingHere.size) { paintLater = true; return; }
      paintLater = false;
      if (deps.lists) deps.lists.setActive(false);
      const cards = [];
      // What comes into the empty place keeps its height: measured as it stands, before it is taken.
      if (active && settled && !hold && host.querySelector('.lex-today-place, .lex-skel-today')) hold = host.offsetHeight;
      if (active && !settled) {
        const P = S.TODAY_PLACE;
        cards.push(S.todayPlace(P.waiting), S.todayPlace(P.day));
      } else if (active && held) {
        const sections = held.sections && typeof held.sections === 'object' ? held.sections : {};
        const now = new Date();
        if (held.waiting) cards.push(waitingCard(held.waiting));
        if (sections.calendar !== false && held.day) cards.push(dayCard(held.day, held.shopping, sections, now));
      }
      host.replaceChildren(...cards);
      const on = cards.length > 0 || (active && hold > 0);
      host.hidden = !on;
      host.style.minHeight = active && hold > 0 ? `${hold}px` : '';
      if (on !== shown) {
        shown = on;
        if (deps.onShown) deps.onShown(on);
      }
    }
    // ── reading ───────────────────────────────────────────────────────────────
    let reading = null;
    // The ladder of the empty place (lex-skeleton.js): climbed only while the main page is on the screen and nothing is
    // known; the skeleton stands in the place of the two empty cards, at their heights.
    let wait = null;
    function climb() {
      const K = global.LexSkeleton;
      if (wait || settled || !active || !K) return;
      const P = S.TODAY_PLACE;
      const heights = [P.waiting, P.day];
      wait = K.ladder(host, {
        // The board keeps its three columns: a skeleton card stands where each empty card stood (paintBoard).
        skeleton: () => {
          // Each in a list of one, as the blocks' cards stand: the list is what breathes them (lex-skeleton.css).
          // The board: a skeleton card at the place and the height of each block of the layout (lex-board.js still).
          // The board: never over the whole board (its live chats, its lists stand as they are, 12.12.2026); each tile of
          // «Today» holds its own head and waits inside itself (placeOf).
          if (layout === 'board') return null;
          let i = 0;
          return K.list(() => K.todayCard(heights[i++]), heights.length);
        },
        put: (n) => { if (!settled && active && layout !== 'board') host.replaceChildren(n); },
        shown: () => active && !host.hidden,
        empty: () => null,
      });
    }
    // Something is known: the held height is taken as the place stands (empty cards or their skeleton), then the
    // skeleton gives way — not before it stood its 200 ms.
    function settle(draw) {
      // Only the blocks hold a height (the board fills the window): a board measured here would hold the blocks of a
      // window narrowed later at the height of the whole window.
      if (active && layout !== 'board' && !hold && host.querySelector('.lex-today-place, .lex-skel-today')) hold = host.offsetHeight;
      const w = wait;
      wait = null;
      if (w) w.done(draw); else draw();
    }
    // The letters not read (the yellow dot of the place News in the sidebar: the numbers of the server have no letters).
    function newsUnread() {
      const n = held && held.news;
      if (!n || (held.sections && held.sections.news === false)) return 0;
      const list = Array.isArray(n.rows) ? n.rows.filter((r) => r && r.id != null) : [];
      return list.length ? (Number(n.count) > 0 ? Math.floor(Number(n.count)) : list.length) : 0;
    }
    function reload() {
      if (reading) return reading;
      climb();
      reading = Promise.resolve(deps.read((v, isFresh) => {
        const was = settled;
        if (isFresh) settled = true;
        if (!v || typeof v !== 'object') { if (!was && settled) settle(paint); return; }
        // The copy draws the first frame only while the screen holds nothing; the server's answer takes its place.
        if (!isFresh && held) return;
        settled = true;
        const text = textOf(v);
        if (isFresh && text !== null && text === drawn) { if (!was) settle(paint); return; }
        held = merge(held, v);
        // The yellow dot of the space News on the rail: the letters not read, as the tile News counts them (the numbers of
        // the server have no letters).
        if (S.setSectionUnread) S.setSectionUnread('news', newsUnread());
        // A purchase marked on the board leaves the marks when the answer no longer has it to buy.
        if (isFresh && ticked.size && held.shopping && Array.isArray(held.shopping.items)) {
          const left = new Set(held.shopping.items.map((x) => String(x && x.id).toLowerCase()));
          for (const id of [...ticked]) if (!left.has(id)) ticked.delete(id);
        }
        if (isFresh) drawn = text;
        if (!was) settle(paint); else paint();
      })).catch((e) => {
        // Nothing came: the empty place goes (what the screen held, if anything, stays).
        if (!settled) { settled = true; settle(paint); }
        throw e;
      }).finally(() => { reading = null; });
      return reading;
    }

    // The frame of a section is the watch: a signal of a source — a look; the channel back after a break — a look; a
    // look that failed is tried again after the pauses of the ladder, silently. Its element is never shown.
    const frame = S.createFrame({ title: 'Today', signals: deps.signals, events: EVENTS, check: () => reload() });

    return {
      // The main page of a narrow window is on the screen: the blocks stand and follow the server; off — they go.
      setActive(on) {
        on = !!on;
        if (active === on) return;
        active = on;
        if (on) {
          frame.watch();
          paint();
          climb();
          reload().catch((e) => { console.warn('[today] read:', e && e.message); frame.lookNow(); });
        } else {
          frame.unwatch();
          if (wait) { wait.stop(); wait = null; }
          hold = 0;
          paint();
        }
      },
      // Read at the start, so that the first showing of the main page has the blocks.
      warm() { return reload().catch((e) => console.warn('[today] warm:', e && e.message)); },
      // A chat read in this window (its own «seen»): its line waiting for Gennady is not bold any more, at once.
      markRead(key) {
        const rows = held && held.waiting && Array.isArray(held.waiting.rows) ? held.waiting.rows : null;
        if (!rows || !rows.some((r) => r && r.chatKey === key && Number(r.unread) > 0)) return;
        held = Object.assign({}, held, { waiting: Object.assign({}, held.waiting, {
          rows: rows.map((r) => (r && r.chatKey === key ? Object.assign({}, r, { unread: 0 }) : r)) }) });
        paint();
      },
      lookNow() { if (active) frame.lookNow(); },
      get shown() { return shown; },
      get answer() { return held; },
    };
  }

  global.LexToday = { create, dayEvents, dayAll, dayWords, moscowDay, merge, EVENTS };
})(typeof window !== 'undefined' ? window : globalThis);
