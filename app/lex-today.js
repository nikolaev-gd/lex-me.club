// lex-today.js — the blocks «Today» over the tabs of the main page of the people, on the page and in the Mac app
// (iteration 1 of docs/PLAN-HOME-TODAY-FLOW.md; docs/spec/20-chat.md, «Главная на компьютере: «Today» и
// «Поток»»). Two cards, the same on every tab: «Waiting for you» — what waits for Gennady, the freshest first, three
// lines and «Show all N»; «Day» — what is left of today in the calendar, the nearest one in the colour of «look here»,
// and the line of the shopping list. The iPhone draws the same on its «Today» (TodayHome.swift, Parts/TodayCard.swift).
//
// The data is one answer of the edge function today (GET /functions/v1/today; its contract —
// dev-tools/fixtures/today-answer.json): the copy kept on the device draws the first frame, the server's answer takes
// its place (lex-reads.js, `today`). The place of the blocks holds from the first showing, and the list under them does not
// move while they come: nothing known yet (the copy and the answer on their way, or no copy at all) — two empty cards
// (LexSection.todayPlace) stand at the height of the folded blocks at their fullest; what comes into that place keeps the
// area at least that high while the main page stays on the screen (`hold`), from the next showing it hugs the cards.
// The empty place climbs the one ladder of loading (lex-skeleton.js, В7.87): from 500 ms the skeletons of the two
// cards stand in it at the same heights (LexSkeleton.todayCard), the word of the head comes at 3 s; what comes takes
// their place by a fade of 120 ms, and nothing under them moves.
// Nothing to show once something is known (an answer with no part, a read that failed with no copy) — the held place
// stands empty while the page is on the screen, and from the next showing there are no blocks. The blocks follow the signals of the database through the frame of a section
// (LexSection.createFrame: watch, lookNow, the ladder of a failed read), only while the main page is on the screen —
// no timer. Every part fails on its own: a part the server could not read (null, or named in `failed`) keeps what
// the screen showed of it; nothing shown yet — that part draws nothing (never «Nothing is waiting» for a part that did
// not answer). A kept copy of another day (by Moscow) draws no events; an event over by the time of the drawing is not
// drawn. The service only reads: nothing here marks anything read.
//
// A line opens what its own place opens: a chat of a person — its section's line (lex-flow.js line, the same press as
// in the list), an agent — its task chat over its folder (as the section Agents does), «New orders» — the chat of new
// orders, «Questions» — the feed of questions; «Calendar ›» and a line of the day — the section Calendar, the line of
// the shopping list — the section Shopping list.
//
// create(deps) — deps:
//   host                 the element the cards stand in (a `.lex-section`, out of the list of the people)
//   read(show)           the window's way of reading `today`: the copy first, the answer after (LexReads.twice)
//   signals              the channel of the database's signals (lex-account-events.js)
//   line(c)              the line of a chat of a person (lex-flow.js line), or null
//   openAgent(key, chatKey, from)  the task chat of an agent over its folder (from — as in openAgents)
//   showFeed()           the chat of new orders
//   openQuestions()      the feed of questions
//   openCalendar(at)     the section Calendar (at — the start of an event pressed, ms, or null)
//   openShopping()       the section Shopping list
//   onShown(on)          the cards stand on the screen or not (the window makes room for them)
// and for the board (a wide window, below):
//   head(node | null)    the head of the board (LexSection.boardHead) into the bar of the window, or out of it
//   openAgents(from)     the section Agents, on its list (from — here and in openAgent, openCalendar, openShopping, showFeed,
//                        openQuestions, openNews: the tile of the board pressed; what it opens stands in it and only there,
//                        webchat/wc-board-open.js)
//   whole(id, dims)        a block as big as its section: that section (webchat/wc-board-section.js whole), or null
//   preview(tile, dims)    a tile of «Add block» drawn by the window (a section, an agent) to know it draws; undefined — as
//                          the board draws it
//   over(id, dims, block)  the section open over a tile, or null (webchat/wc-board-section.js over): drawn before all else
//   openNews(row)        a letter of News (a row of `news.rows`: its first unread card `card` opens its chat)
//   checkShopping(id, done)  the purchase marked bought (or not) — the same change as the section Shopping list makes
//   layout               { read(show), put(body) } — the layout of the board the account keeps (home_layout.sql)
//   onLayout()           the layout changed (the window redraws its ⋯)
//   live(id, dims, block)  the node of the chat open inside that block (the window's one thread and field), or null
//   chatBlock(block, dims) the node of a chat block pulled out onto the board (a chat that is not open), or null
// and for the spaces (zahod 4 of docs/PLAN-HOME-BLOCKS.md; webchat/wc-spaces.js):
//   layout.read(show, space)  the layout of that space (the key of homeLayout)
//   nameOf(space)          the name of a space ('' — no such space)
//   lists                  the blocks of lists of chats (webchat/wc-messenger.js): Messengers, Pinned, Agent chats
//   openKey()              the chat open now (its line stands picked in a list), or null
//   agentMenu(key, name)   the menu of an agent's line (wc-agents.js menuOf), for a row of it a tile draws itself
//   openChats()            the chats pressed on this board, the one in use first: [{ key, names, person }] («Next meeting»)
//   window(spec, at, block)  a block or a row let go beyond the edge of the window → true when it opened in a window of its
//                          own (docs/spec/20-chat.md, «Отдельное окно блока»; LexBoard.create window)
//   outside                the entries of the spaces in the rail as a place to drop a block on (LexBoard.create outside:
//                          { over(x, y, el, kind, room(space) → bool) → space, clear() }); an entry lights only when
//                          room(space) — a free place of the block's size there; a drop carries the block there (carryTo)
// and for the grid of tiles (29.11.2026, «Сетка плиток» of docs/PLAN-HOME-BLOCKS.md):
//   menu(anchor, items)    a menu (WcUI.menu): «Open as a block» of a row (a right click). A tile has no menu of its own
//                          (05.12.2026, «Плитка без меню ⋯»): a press makes it active, Delete takes it off (removeActive)
//   spaces()               the spaces [{ id, name }]
//   tileOf(kind, id, dims, tile)  the node of a document tile or of the pages (webchat/wc-board-doc.js)
//   catalog(cell)          the menu «Add block» (webchat/wc-board-add.js) at that empty cell when one was pressed, else at
//                          the first free one
//   addSpace(name, after)  a new space → its id (blocks of before that have no cell on the screen go there)
//   unit(id, dims, block)  the node of a list tile as the unit «list + open» (webchat/wc-board-unit.js tile), or null —
//                          drawn first, past memo (its columns change on their own)
//   pulled(space, id, on, pull)  a tile of a thing pulled out came (on) or did not land (off): its live chat loads at once /
//                          goes (wc-board-chat.js pulled)
//   after(ms, fn)          fn once, that much later (a layout that was not read, what a deleted folder left: dropTiles, sweep)
//   unitDock(id, ref)      the unit of that tile holds that chat → { path, go() → undo } (wc-board-unit.js dock), or null
//   raised(space, id, ref) the corner of Lex (id) raised as its window: the keys to its field; or, its chat standing as a
//                          tile of the board (ref — that chat), that tile lit: its tab picked, the keys to its field
//   folded(space)          the corner of Lex folded: what came into it from outside goes (wc-board-corner.js clear)
// create(deps) gives: setActive(on), setLayout('blocks' | 'board'), warm(), lookNow(), shown, answer, layout, and for the
// board: boardOn(), undo(), canUndo, versions(), pickVersion(i), resetLayout(), isDefaultLayout, unfocus({ key }) (Escape folds the
// corner of Lex raised over the tile first), focused, busy, lexUp, raiseLex(on), swapLex(), lexAnswered(space) (the dot of the folded corner),
// for its chats (zahod 3): refresh(), block(id), chatBlocks(), unmerge(id), removeBlock(id), carry(event, spec), and for
// the spaces (zahod 4): space, spaceName, setSpace(id), carryTo(spec, space), remember(spaces, undo, label) → what forgets the step, dropTiles(match) → undo, sweep(), paneOf(id,
// dims, block), and for the grid: addTile(tile, x, y), freeCell(cell), aim(cell), tiles(), activate(id), removeActive(), setTileRef(id, ref), and for the unit:
// setTilePath(id, path) (the path a press picked, no step of undo), setCornerChat(id, ref|null, label) (the chat the corner of Lex holds:
// with a label — a step of undo, without — none), rekeyChat(id, fromKey, ref) (a letter's chat in its place), retitleChat(id, key, title) (the
// name of a chat tile once known), and for what comes from outside the board (webchat/wc-board-open.js outside): placeNew(pull)
// → the id of a new 2 × 2 tile in the first free place of the space on the screen (null — no cell free), restoreMain(id, any) —
// the main block of the space back on its board. No press inside a tile adds a tile or puts one on the whole board
// (webchat/wc-board-open.js).
//
// Spaces (zahod 4): every space is a board of its own — Today, Messengers, Agents and Gennady's own — with its own layout
// (homeLayout.<id>), engine and store, made at its first showing; one space stands at a time in the same place (`host`).
// Every space may hold every block (KNOWN): the four of Today, «Messengers», «Pinned», «Agent chats» and chat blocks. Undo
// is this window's journal: each entry names the spaces it touched (a block carried to another space — both; the list of
// the spaces — every space); ⌘Z and «Undo» in ⋯ take back the newest one of the space on the screen.
//
// The board (docs/spec/20-chat.md, «Главная на компьютере») is the same read, the same answer and the same signals drawn
// on the whole window of 1100 and wider, as columns of blocks Gennady lays out himself (zahod 2 of
// docs/PLAN-HOME-BLOCKS.md; the engine — lex-board.js): «Waiting for you», «Day» with «Shopping list · N» under it,
// «Agents», «News». A block says as much as its size holds: large — the whole card as before (all of «Waiting for you»,
// the whole day by the hours, the agents at work and what they did, the unread letters); medium — the lines that fit;
// small — a big number with faces or one line; one row — the head alone with its number. The default layout is the
// board as it was: three columns of 4, «Agents» over «News». The layout lives in the account and comes to every window
// by the signal «home_layout». Its head — «Today» — stands in the thin bar of the window.
(function (global) {
  'use strict';

  // The signals of the sources (docs/PLAN-HOME-TODAY-FLOW.md, «Под капотом»): the chats of the people (unread, chats,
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

  // ── the spaces of the board and what may stand on them (lex-board.js; module level: dev-tools/test-lex-board.mjs
  // checks every default against the rules of the grid) ──
  const cell = (x, y, w, h) => ({ x, y, w, h });
  const T = (id, x, y, w, h, ref) => Object.assign({ id }, ref ? { ref } : {}, cell(x, y, w, h));
  // The spaces of the screen 8 × 6 (Gennady 07.12.2026; the 4 × 2 of 04.12.2026 multiplied: x, w × 2, y, h × 3): every
  // default fills the board, of the allowed sizes only. The corner of Lex (`lexmain`, the main chat) holds no cell since
  // 07.12.2026: it is the button L at the bottom right of every space (lex-board.js, `lex` of the layout), and the tile of
  // the last two columns takes their whole height, going round the button. Today — Your move 2×6, Day, Agents, the widget
  // of the calendar (05.12.2026, in the place of News, which has its space) and the shopping list 2×3, the chats of Lex
  // 2×6; People — the chats with the chat open 4×6, the meeting and what waits 2×3, a page 2×6; Agents — the agents and
  // their chats 2×6, what waits and the chats of Lex 2×3, a page 2×6; Docs — the pages 2×6, a page 4×6, the chats of Lex
  // 2×6. A space of its own starts empty, with the button (EMPTY_LAYOUT).
  const SPACE_DEFS = {
    today: { v: 2, cols: [], g: 7, tiles: [
      T('waiting', 0, 0, 2, 6), T('day', 2, 0, 2, 3), T('agents', 4, 0, 2, 3), T('month', 2, 3, 2, 3),
      T('shopping', 4, 3, 2, 3), T('lexchats', 6, 0, 2, 6),
    ] },
    people: { v: 2, cols: [], g: 7, tiles: [
      T('messenger', 0, 0, 4, 6), T('meeting', 4, 0, 2, 3), T('waiting', 4, 3, 2, 3), T('dpeoplepage', 6, 0, 2, 6, {}),
    ] },
    agents: { v: 2, cols: [], g: 7, tiles: [
      T('agents', 0, 0, 2, 6), T('agentchats', 2, 0, 2, 6), T('waiting', 4, 0, 2, 3), T('lexchats', 4, 3, 2, 3),
      T('dagentpage', 6, 0, 2, 6, {}),
    ] },
    docs: { v: 2, cols: [], g: 7, tiles: [
      T('pages', 0, 0, 2, 6), T('ddocspage', 2, 0, 4, 6, {}), T('lexchats', 6, 0, 2, 6),
    ] },
  };
  const EMPTY_LAYOUT = { v: 2, cols: [], g: 7, tiles: [] };
  // Every block a space may hold (by its id, or by the kind of a tile that stands many times — lex-board.js KIND_OF). Any
  // of them takes any allowed size and draws for its pixels (Gennady 04.12.2026). `list` — a list of levels (a chat
  // carried over it lands nowhere); `rows` — a list of rows, not of levels.
  const LIST = { list: true };
  const KNOWN = {
    waiting: { rows: true }, day: true, meeting: true, shopping: true,
    // The rows of the feed with a yellow number or a dot (notification_levels.sql, 10.12.2026): what the icon counts and what
    // waits quietly, row by row.
    notifications: { rows: true },
    // The widget of the calendar (Gennady 05.12.2026): the months and today and tomorrow on the hours, as the iPhone's.
    month: true,
    // The widget of the reminders (the boards Rem24, Rem43, 15.12.2026): today around «now», tomorrow, the week.
    reminders: true,
    agents: LIST, news: LIST, messenger: LIST, pinned: LIST, agentchats: LIST, lexchats: LIST, folder: LIST, pages: LIST,
    chat: true, doc: true,
    // The corner of Lex: the main chat, the button L at the bottom right of every space (lex-board.js lexOf, wc-board-chat.js).
    lexmain: true,
    // The screen of whom a chat is with, pulled out of a unit by its head (a person's card, a group's, an agent's passport).
    entity: true,
    // A section of the page as a tile (ref { section }: Calendar, New orders, Docs …), wc-board-section.js.
    section: true,
  };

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
          // The section's sign, its title and the last question; a section has a dot, never a number (В7.48).
          return S.row({
            chat: true,
            lead: S.sectionFace('questions', { size: 48 }),
            title: 'Questions', sub: oneLine(r.sub), time: at(r),
            onClick: () => deps.openQuestions(from), unread: { section: 'questions' },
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
      const count = Number.isFinite(Number(w.count)) ? Number(w.count) : rows.length;
      return S.todayCard({
        title: 'Waiting for you', count, rows, empty: 'Nothing is waiting for you.', fold: FOLD, open,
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

    // ── the board ─────────────────────────────────────────────────────────────
    function boardDay(day, shopping, sections, now) {
      const rows = [];
      const list = sections.calendar !== false ? dayAll(day, now) : [];
      const ahead = list.findIndex((e) => !e.past && e.all_day !== true);
      const nearest = ahead >= 0 ? ahead : list.findIndex((e) => !e.past);
      list.forEach((e, i) => {
        const time = e.all_day === true ? 'all day' : hm(ms(e.at));
        rows.push(dayRow(e, {
          time, title: oneLine(e.title), now: i === nearest, past: e.past,
          label: `${time}, ${oneLine(e.title)}${i === nearest ? ', next' : ''}${e.past ? ', over' : ''}`,
          onClick: () => deps.openCalendar(ms(e.at)),
        }));
      });
      let next = null;
      if (sections.shopping !== false && shopping) {
        if (Array.isArray(shopping.items) && global.LexChecklist) {
          const items = shopping.items.filter((x) => x && x.id != null && String(x.text || '').trim());
          if (items.length) {
            const body = S.make('div', 'lex-check lex-today-check');
            for (const it of items) {
              const id = String(it.id).toLowerCase();
              const r = global.LexChecklist.row({
                text: oneLine(it.text), done: ticked.has(id),
                onCircle: () => tick(id),
                onText: () => deps.openShopping(),
              });
              r.el.dataset.id = id;
              body.appendChild(r.el);
            }
            next = { title: 'Shopping list', count: items.filter((x) => !ticked.has(String(x.id).toLowerCase())).length, body };
          }
        } else if (Number(shopping.count) > 0) {
          // An older answer: the line of the shopping list, as in the blocks.
          rows.push(S.shoppingLine({ count: shopping.count, first: shopping.first, onClick: () => deps.openShopping() }));
        }
      }
      if (sections.calendar === false) {
        if (!next && !rows.length) return null;
        const alone = S.todayCard({ title: 'Shopping list', count: next ? next.count : 0, rows, fold: Infinity });
        if (next) { next.body.classList.add('lex-today-next'); alone.appendChild(next.body); }
        return alone;
      }
      const card = S.todayCard({
        title: 'Day', link: { label: 'Calendar', onClick: () => deps.openCalendar(null) },
        rows, fold: Infinity, next,
      });
      // Nothing left today: the grey line under the day (a copy of another day says nothing of today).
      if (isToday(day, now) && !list.some((e) => !e.past)) {
        const empty = S.make('div', 'lex-today-empty', 'Nothing else today.');
        const after = card.querySelector('.lex-today-rows');
        card.insertBefore(empty, after ? after.nextSibling : card.querySelector('.lex-today-head.is-next'));
      }
      return card;
    }
    // The line of a thing of the day: a reminder — the row of В7.141 with its circle (one way on every screen: the lists of
    // the calendar, the day here, the iPhone's widget); a meeting — the line of the day (В7.89).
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
    // What a row of the small blocks carries out, held and moved, as the rows of the units do (wc-board-unit.js): an
    // agent's row — its task chat, an agent with none — its folder; a letter of News — the letter.
    const pulls = (row, spec) => (global.LexTiles && global.LexTiles.pullable ? global.LexTiles.pullable(row, spec) : row);
    function agentPull(r) {
      if (!r || !r.key) return null;
      return r.chatKey ? { ref: LB.chatRef({ kind: 'folder_message', chatKey: r.chatKey, agent: r.key, title: oneLine(r.title) || 'Agent' }) }
        : { tile: { kind: 'folder', ref: { agent: r.key } }, list: true };
    }
    const newsPull = (r) => (deps.newsPull ? deps.newsPull(r) : null);
    function agentsCard(a) {
      const rows = [];
      for (const r of Array.isArray(a.working) ? a.working : []) {
        if (!r || !r.key) continue;
        rows.push(pulls(S.agentRow({
          key: r.key, name: r.title || r.key, time: at(r), state: 'working', text: oneLine(r.stageText) || oneLine(r.title) || null,
          id: `board:working:${r.chatKey || r.key}`, onClick: () => deps.openAgent(r.key, r.chatKey || null, 'agents'),
        }), agentPull(r)));
      }
      for (const r of Array.isArray(a.done) ? a.done : []) {
        if (!r || !r.key) continue;
        rows.push(pulls(S.agentRow({
          key: r.key, name: r.title || r.key, time: at(r), state: 'idle', text: oneLine(r.text) || oneLine(r.title), status: 'done',
          id: `board:done:${r.key}:${r.run || r.at || ''}`, onClick: () => deps.openAgent(r.key, null, 'agents'),
        }), agentPull({ key: r.key })));
      }
      return S.todayCard({
        title: 'Agents', link: { label: 'Agents', onClick: () => deps.openAgents && deps.openAgents() },
        rows, empty: 'No agents at work today.', fold: Infinity,
      });
    }
    function newsCard(n) {
      const list = (Array.isArray(n.rows) ? n.rows : []).filter((r) => r && r.id != null);
      if (!list.length) return null;
      const count = Number(n.count) > 0 ? Math.floor(Number(n.count)) : list.length;
      const rows = list.map((r) => pulls(S.row({
        lead: S.sectionFace('news', { size: 48 }),
        title: oneLine(r.title) || 'News', sub: oneLine(r.sub), time: at(r),
        id: `board:news:${r.id}`, onClick: () => deps.openNews && deps.openNews(r),
      }), newsPull(r)));
      return S.todayCard({ title: 'News', countText: `${count} new`, rows, fold: Infinity });
    }
    // ── the board of tiles (docs/PLAN-HOME-BLOCKS.md, «Сетка плиток»; lex-board.js) ──────────────────────────────
    // A space is a grid of tiles (cells of one size, the layout in 16 columns): each tile is one thing of the base — a block of the
    // answer of «Today» («Waiting for you», «Day», «Agents», «News», «Shopping list»), a list or a folder of chats
    // (wc-messenger.js), a chat, a document or the pages of Docs (wc-board-doc.js), a section whole (Calendar, Docs).
    // What a tile says follows its size (LexBoard.sizeOf): an icon — its mark and its number; small — a big number with
    // faces, or one line; medium — the lines that fit; large — everything, scrolling inside. The stored layout is the
    // truth; these defaults stand only for a space that has none stored.
    // News (the designer's, 29.11.2026: «News на видное место»): a space of its own on the rail after Docs — the news
    // 4 × 6, the chats of Lex and what waits 2 × 6 beside it (the screen 8 × 6, 07.12.2026; the corner of Lex a button, 07.12.2026).
    const NEWS_DEF = { v: 2, cols: [], g: 7, tiles: [{ id: 'news', x: 0, y: 0, w: 4, h: 6 }, { id: 'lexchats', x: 4, y: 0, w: 2, h: 6 }, { id: 'waiting', x: 6, y: 0, w: 2, h: 6 }] };
    const defOf = (sp) => SPACE_DEFS[sp] || (sp === 'news' ? NEWS_DEF : EMPTY_LAYOUT);
    const LISTS = new Set(['messenger', 'pinned', 'agentchats', 'lexchats']);
    const LB = global.LexBoard;
    const HEAD = 44;
    const LINE = 68;      // a line of a list with a face that is not a chat (News, shopping): 10 + 48 + 10
    const CHAT_LINE = 72; // a line of a chat (В7.34, В7.57; 12 + 48 + 12 since 08.12.2026)
    const DAYLINE = 44;   // a line of the scale of a day (В7.85)
    const fitOf = (dims, h) => Math.max(1, Math.floor((dims.height - HEAD - 2) / h));
    const titleOf = { waiting: 'Your move', day: 'Day', agents: 'Agents', news: 'News', shopping: 'Shopping list', meeting: 'Next meeting', month: 'Calendar', reminders: 'Reminders', lexmain: 'Lex', notifications: 'Notifications' };
    const boards = new Map();   // space → { engine, store }, each made with its first showing
    // The paths of the units pressed since the last write (setTilePath): space → id → path. Written in one change of each
    // layout when the window is hidden or goes (a reload keeps the chat open in its unit). Its path past the 20000 characters
    // of a layout (home_layout.sql): the board's check refuses the write (LexBoard.check, size), the tile keeps it in the
    // window only. Written past `record`: a path is no step of undo.
    const pathsLater = new Map();
    // Another space on the screen writes them at once (setSpace); the host writes them after a while with no press too
    // (writePaths, webchat/wc-app.js PATHS_IDLE_MS: this file keeps no timer).
    function writePaths() {
      for (const [sp, m] of pathsLater) {
        const b = boards.get(sp);
        if (!b || !b.store.ready) continue;
        const l = JSON.parse(JSON.stringify(b.store.layout));
        let n = 0;
        for (const [id, p] of m) {
          const t = l.tiles.find((x) => x.id === id);
          if (!t || JSON.stringify(t.path || []) === JSON.stringify(p)) continue;
          if (p.length) t.path = p; else delete t.path;
          n += 1;
        }
        pathsLater.delete(sp);
        if (n) b.store.change(l, 'Opened', 0);
      }
    }
    if (global.document && global.addEventListener) {
      global.document.addEventListener('visibilitychange', () => { if (global.document.visibilityState === 'hidden') writePaths(); });
      global.addEventListener('pagehide', writePaths);
    }
    let space = 'today';        // the space on the screen
    const journal = [];         // this window's undo: { spaces: [space | '*'], undo(), label }, the newest last
    const JOURNAL_MAX = 100;
    // The big number of a small block and the faces after it (the faces of the common parts: В7.12, В7.56).
    function big(n, faces, line) {
      const box = S.make('div', 'lex-board-big');
      if (n != null) box.appendChild(S.make('span', 'lex-board-num', String(n)));
      if (faces && faces.length) {
        const f = S.make('span', 'lex-board-faces');
        faces.slice(0, 4).forEach((x) => { if (x) f.appendChild(x); });
        box.appendChild(f);
      }
      if (line) box.appendChild(S.make('span', 'lex-board-line', line));
      return box;
    }
    function faceOf(r) {
      const M = global.LexMessage;
      const f = (r && r.face) || {};
      try {
        if (r.kind === 'agent') return S.agentFace((f.agent) || r.key, { size: 40 });
        if (r.kind === 'questions') return S.sectionFace('questions', { size: 40 });
        if (r.kind === 'orders') return M ? M.avatarMark('profi', 40) : null;
        return M ? M.avatar(f.letter || r.title || '', { size: 40, photo: f.photo }) : null;
      } catch (_) { return null; }
    }
    function waitingBlock(dims) {
      const w = held.waiting;
      if (!w) return S.todayCard({ title: titleOf.waiting });
      const list = Array.isArray(w.rows) ? w.rows : [];
      const count = Number.isFinite(Number(w.count)) ? Number(w.count) : list.length;
      if (dims.size === 'strip') return S.todayCard({ title: titleOf.waiting, count });
      if (dims.size === 'S') {
        const card = S.todayCard({ title: titleOf.waiting, count: 0, rows: [], empty: count ? null : 'Nothing is waiting for you.' });
        if (count) card.appendChild(big(count, list.slice(0, 4).map(faceOf)));
        return card;
      }
      // A line of a person's chat can be pulled out onto the board (zahod 3): the engine reads its ref off the line.
      const rows = (dims.size === 'M' ? list.slice(0, fitOf(dims, CHAT_LINE)) : list).map((r) => {
        const n = waitLine(r);
        const ref = n && r.kind === 'person' && r.line ? LB.chatRef(r.line) : null;
        if (ref) { n.dataset.boardRow = '1'; n.__boardRef = ref; }
        return n;
      }).filter(Boolean);
      return S.todayCard({ title: titleOf.waiting, count, rows, empty: 'Nothing is waiting for you.', fold: Infinity });
    }
    function dayBlock(dims, now) {
      const sections = held.sections && typeof held.sections === 'object' ? held.sections : {};
      if (!held.day && !held.shopping) return S.todayCard({ title: titleOf.day });
      // The shopping list stands under the day unless it is a tile of its own on this board.
      const shopping = hasTile('shopping') ? null : held.shopping;
      if (dims.size === 'L') return boardDay(held.day, shopping, sections, now) || S.todayCard({ title: titleOf.day });
      const link = { label: 'Calendar', onClick: () => deps.openCalendar(null) };
      const list = sections.calendar !== false ? dayAll(held.day, now).filter((e) => !e.past) : [];
      const timed = list.findIndex((e) => e.all_day !== true);
      const nearest = timed >= 0 ? timed : 0;
      const lineOf = (e, i) => {
        const time = e.all_day === true ? 'all day' : hm(ms(e.at));
        return dayRow(e, { time, title: oneLine(e.title), now: i === nearest,
          label: `${time}, ${oneLine(e.title)}${i === nearest ? ', next' : ''}`, onClick: () => deps.openCalendar(ms(e.at)) });
      };
      const shop = sections.shopping !== false && shopping && Number(shopping.count) > 0 ? shopping : null;
      if (dims.size === 'strip') {
        const e = list[nearest];
        const t = e ? `${titleOf.day} · ${e.all_day === true ? 'all day' : hm(ms(e.at))} ${oneLine(e.title)}` : titleOf.day;
        return S.todayCard({ title: t, link });
      }
      const rows = [];
      if (dims.size === 'S') {
        if (list.length) rows.push(lineOf(list[nearest], nearest));
      } else {
        // Medium (zahod 3): the lines of the whole day that fit, as the large block has them — the past ones grey — from
        // the one before the next; before, only what was left of the day stood here, and a tall narrow «Day» in the
        // evening showed its «all day» line alone.
        const fit = Math.floor((dims.height - HEAD - 2) / DAYLINE);
        const room = Math.max(1, shop ? Math.floor((dims.height - HEAD - 2 - LINE) / DAYLINE) : fit);
        const whole = sections.calendar !== false ? dayAll(held.day, now) : [];
        const ahead = whole.findIndex((e) => !e.past && e.all_day !== true);
        const next = ahead >= 0 ? ahead : whole.findIndex((e) => !e.past);
        const from = Math.max(0, Math.min(next >= 0 ? next - 1 : whole.length, whole.length - room));
        whole.slice(from, from + room).forEach((e, k) => {
          const i = from + k;
          const time = e.all_day === true ? 'all day' : hm(ms(e.at));
          rows.push(dayRow(e, { time, title: oneLine(e.title), now: i === next, past: e.past,
            label: `${time}, ${oneLine(e.title)}${i === next ? ', next' : ''}${e.past ? ', over' : ''}`,
            onClick: () => deps.openCalendar(ms(e.at)) }));
        });
        if (shop) rows.push(S.shoppingLine({ count: shop.count, first: shop.first, onClick: () => deps.openShopping() }));
      }
      const card = S.todayCard({ title: titleOf.day, link, rows, fold: Infinity });
      if (!rows.length && !list.length && isToday(held.day, now)) {
        card.insertBefore(S.make('div', 'lex-today-empty', 'Nothing else today.'), card.querySelector('.lex-today-rows'));
      }
      return card;
    }
    function agentsBlock(dims) {
      const a = held.agents;
      const sections = held.sections && typeof held.sections === 'object' ? held.sections : {};
      if (sections.agents === false) return null;
      if (!a || typeof a !== 'object') return S.todayCard({ title: titleOf.agents });
      if (dims.size === 'L') return agentsCard(a);
      const working = (Array.isArray(a.working) ? a.working : []).filter((r) => r && r.key);
      const doneList = (Array.isArray(a.done) ? a.done : []).filter((r) => r && r.key);
      const link = { label: 'Agents', onClick: () => deps.openAgents && deps.openAgents() };
      if (dims.size === 'strip') return S.todayCard({ title: titleOf.agents, countText: working.length ? `${working.length} working` : null });
      if (dims.size === 'S') {
        const all = working.concat(doneList);
        const card = S.todayCard({ title: titleOf.agents, link, rows: [], empty: all.length ? null : 'No agents at work today.' });
        // The number of those at work; none at work — of what they did today.
        if (all.length) card.appendChild(big(working.length || doneList.length, all.slice(0, 4).map((r) => S.agentFace(r.key, { size: 40 })),
          working.length ? 'working' : 'done today'));
        return card;
      }
      const card = agentsCard({ working: working.slice(0, fitOf(dims, CHAT_LINE)), done: doneList.slice(0, Math.max(0, fitOf(dims, CHAT_LINE) - working.length)) });
      return card;
    }
    function newsUnread() {
      const n = held && held.news;
      if (!n || (held.sections && held.sections.news === false)) return 0;
      const list = Array.isArray(n.rows) ? n.rows.filter((r) => r && r.id != null) : [];
      return list.length ? (Number(n.count) > 0 ? Math.floor(Number(n.count)) : list.length) : 0;
    }
    function newsBlock(dims) {
      const n = held.news;
      const sections = held.sections && typeof held.sections === 'object' ? held.sections : {};
      if (sections.news === false) return null;
      const list = n && Array.isArray(n.rows) ? n.rows.filter((r) => r && r.id != null) : [];
      const count = n && Number(n.count) > 0 ? Math.floor(Number(n.count)) : list.length;
      // No unread letter: the block stays in its place with one grey line (it is a place of the layout).
      if (!list.length) return S.todayCard({ title: titleOf.news, empty: dims.size === 'strip' ? null : 'No unread letters.' });
      if (dims.size === 'strip') return S.todayCard({ title: titleOf.news, countText: `${count} new` });
      if (dims.size === 'S') {
        const card = S.todayCard({ title: titleOf.news, countText: `${count} new` });
        card.appendChild(big(null, null, oneLine(list[0].title) + (list[0].sub ? ` · ${oneLine(list[0].sub)}` : '')));
        return card;
      }
      return newsCard(dims.size === 'M' ? Object.assign({}, n, { rows: list.slice(0, fitOf(dims, LINE)), count }) : n);
    }
    // «Shopping list» as a tile of its own (29.11.2026): the purchases with their circles, as under the large «Day»; a
    // small one — how many are left.
    function shoppingBlock(dims) {
      const sections = held.sections && typeof held.sections === 'object' ? held.sections : {};
      const sh = held.shopping;
      const link = { label: 'Shopping list', onClick: () => deps.openShopping() };
      if (sections.shopping === false) return S.todayCard({ title: titleOf.shopping, link, empty: 'The shopping list is off.' });
      const items = sh && Array.isArray(sh.items) ? sh.items.filter((x) => x && x.id != null && String(x.text || '').trim()) : [];
      const left = items.length ? items.filter((x) => !ticked.has(String(x.id).toLowerCase())).length : Math.max(0, Number(sh && sh.count) || 0);
      if (dims.size === 'S') {
        const card = S.todayCard({ title: titleOf.shopping, link, empty: left ? null : 'Nothing to buy.' });
        if (left) card.appendChild(big(left, null, items[0] ? oneLine(items[0].text) : (sh && sh.first) || ''));
        return card;
      }
      const card = S.todayCard({ title: titleOf.shopping, count: left, link, empty: items.length || left ? null : 'Nothing to buy.' });
      if (items.length && global.LexChecklist) {
        const body = S.make('div', 'lex-check lex-today-check lex-board-check');
        for (const it of items.slice(0, dims.size === 'M' ? fitOf(dims, DAYLINE) : items.length)) {
          const id = String(it.id).toLowerCase();
          const r = global.LexChecklist.row({ text: oneLine(it.text), done: ticked.has(id), onCircle: () => tick(id), onText: () => deps.openShopping() });
          r.el.dataset.id = id;
          body.appendChild(r.el);
        }
        card.appendChild(body);
      } else if (left) card.appendChild(S.shoppingLine({ count: left, first: sh && sh.first, onClick: () => deps.openShopping() }));
      return card;
    }
    // A tile of one cell (1×1, the icon of iPadOS): the mark of what it is and its number; a press opens it.
    function iconTile(title, mark, count, onOpen) {
      const card = S.make('section', 'lex-today lex-board-icon');
      card.setAttribute('aria-label', title);
      const head = S.make('div', 'lex-today-head lex-board-icon-head');
      head.title = title;
      if (mark) head.appendChild(mark);
      if (count > 0) head.appendChild(S.make('span', 'lex-board-icon-count', count > 99 ? '99+' : String(count)));
      card.appendChild(head);
      if (onOpen) card.addEventListener('click', (e) => { if (!e.target.closest('button')) onOpen(); });
      return card;
    }
    function iconOf(id) {
      const face = (k) => { try { return S.sectionFace(k, { size: 36 }); } catch (_) { return null; } };
      if (id === 'waiting') return iconTile(titleOf.waiting, face('questions'), Number(held.waiting && held.waiting.count) || 0, null);
      if (id === 'day') return iconTile(titleOf.day, face('calendar'), dayAll(held.day, new Date()).filter((e) => !e.past).length, () => deps.openCalendar(null, id));
      if (id === 'agents') return iconTile(titleOf.agents, face('agents'), (held.agents && Array.isArray(held.agents.working) ? held.agents.working.length : 0), () => deps.openAgents && deps.openAgents(id));
      if (id === 'news') return iconTile(titleOf.news, face('news'), Number(held.news && held.news.count) || 0, () => deps.openNews && deps.openNews(null, id));
      if (id === 'shopping') return iconTile(titleOf.shopping, face('shopping'), Number(held.shopping && held.shopping.count) || 0, () => deps.openShopping(id));
      return null;
    }
    function hasTile(id) {
      const b = boards.get(space);
      return !!(b && b.store.layout.tiles.some((t) => t.id === id));
    }
    function blockOf(id, dims, tile, preview) {
      const kind = LB.kindOf(id);
      // The lists and the folders of chats read on their own (wc-messenger.js), not from the answer of «Today».
      if (LISTS.has(id) || kind === 'folder') return deps.lists ? deps.lists.block(kind === 'folder' ? 'folder' : id, id, dims, { picked: pickedFor(id), ref: tile && tile.ref, preview }) : null;
      // A document, the pages of Docs, a section whole: the window's (wc-board-doc.js, the sections of wc-app.js).
      if (kind === 'doc' || kind === 'pages' || kind === 'entity' || kind === 'section') return deps.tileOf ? deps.tileOf(kind, id, dims, tile) : null;
      // The corner of Lex lives in its tile (wc-board-chat.js live); drawn here only where no chat is live (a copy of the
      // board, a probe of «Add block»): its head «Lex» and the field «Ask Lex…».
      if (id === 'lexmain') return cornerStill();
      // The rows of the feed with a mark come with the feed and the numbers (deps.notices), not with the answer of «Today».
      if (id === 'notifications') return noticesBlock(dims);
      if (!settled || !held) return placeOf(id, dims);
      const view = tileView(id, dims);
      if (view) return view;
      const now = new Date();
      if (dims.size === 'icon') return iconOf(id);
      if (id === 'waiting') return waitingBlock(dims);
      if (id === 'day') return dayBlock(dims, now);
      if (id === 'agents') return agentsBlock(dims);
      if (id === 'news') return newsBlock(dims);
      if (id === 'shopping') return shoppingBlock(dims);
      return null;
    }
    // A tile of «Today» before its answer (12.12.2026, «ничто не показывает заглушку, которая выглядит иначе»): its own head as
    // it will stand — the same drawing of LexTiles with no data, its numbers left out — over an empty body; never a box with
    // no head that gets one when the answer comes. Its size is the tile's: nothing under it moves.
    function placeOf(id, dims) {
      const L = LT();
      const fn = L && { waiting: L.waiting, day: L.day, agents: L.agents, news: L.news, shopping: L.shopping }[id];
      if (!fn || dims.size === 'icon') return S.todayPlace(dims.height);
      try {
        const act = id === 'day' ? { openCalendar: (at) => deps.openCalendar(at == null ? null : (typeof at === 'number' ? at : ms(at)), id) } : {};
        const c = fn(lexDims(dims), id === 'day' ? { events: [] } : {}, act);
        if (!c || !c.firstChild) return S.todayPlace(dims.height);
        for (const x of [...c.children].slice(1)) x.remove();
        for (const x of c.firstChild.querySelectorAll('.lex-tile-hsub, .lex-today-count, .lex-tile-badge')) x.remove();
        c.classList.add('is-place');
        c.setAttribute('aria-busy', 'true');
        return c;
      } catch (_) { return S.todayPlace(dims.height); }
    }
    // The block «Notifications» (contract §6 of notification_levels.sql, 10.12.2026): the one feed of the drawer (lex_flow,
    // the read of Flow — deps.notices) with only the rows that have a yellow number or a dot, in its order; each drawn as the
    // drawer draws it, with ⋯ (the menu of the row: Mark as read and the rest), no cross. The feed not read yet — the empty
    // place at its height; nothing marked — the empty state of before.
    function noticesBlock(dims) {
      const L = LT();
      const N = deps.notices;
      if (N && N.want && !noticesWanted) { noticesWanted = true; N.want(true); }
      const rows = N && N.rows ? N.rows() : null;
      if (!L || !L.notifications || rows == null) return S.todayPlace(dims.height);
      return L.notifications(lexDims(dims), { rows, count: N.numbers ? N.numbers() : 0 }, { line: N.line, share: N.share, notice: N.notice });
    }
    let noticesWanted = false;
    function cornerStill() {
      const card = S.make('section', 'lex-today lex-board-chat lex-board-corner');
      card.setAttribute('aria-label', 'Lex');
      const head = S.make('div', 'lex-today-head');
      head.appendChild(S.make('h3', 'lex-today-title', 'Lex'));
      card.appendChild(head);
      const L = LT();
      if (L && L.peek) card.appendChild(L.peek({ turns: [], hint: 'Ask Lex…' }));
      return card;
    }
    // ── the look of the designer's tiles (lex-tiles.js) over the real data ──
    // Each block a tile of LexTiles draws in every size (the designer's look); what LexTiles does not draw falls back to
    // the blocks above. `act` — what a press does, the same as in the blocks.
    const LT = () => global.LexTiles || null;
    let meetings = null;        // the next meetings of the calendar (deps.calendar), null — not read
    let calDays = null;         // every event from the start of today for 8 days (the same read): the widget's
    let questions = null;       // the open questions of Lex with their choices (deps.questions), null — not read
    let sideReading = null;
    function readSide(only) {
      if (sideReading) return sideReading;
      const jobs = [];
      // One read for «Next meeting» and the widget of the calendar: from the start of today (the widget shows what is over
      // today too) for 8 days (7 ahead, and the day after tomorrow of the evening).
      if (deps.calendar && (hasAny('meeting') || hasAny('month') || hasAny('reminders')) && only !== 'questions') {
        const now = new Date();
        const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + 8);
        jobs.push(Promise.resolve(deps.calendar(from, to)).then((list) => {
          const all = Array.isArray(list) ? list.filter((e) => e && e.at) : [];
          const until = Date.now() + 7 * 86400000;
          const next = all.filter((e) => !e.all_day && (ms(e.end) || ms(e.at) + 3600000) > Date.now() && ms(e.at) < until)
            .sort((x, y) => ms(x.at) - ms(y.at));
          let changed = false;
          if (textOf(next) !== textOf(meetings)) { meetings = next; changed = true; }
          if (textOf(all) !== textOf(calDays)) { calDays = all; changed = true; }
          return changed;
        }).catch((e) => { console.warn('[today] meetings:', e && e.message); return false; }));
      }
      if (deps.questions && hasAny('waiting') && only !== 'meetings') {
        jobs.push(Promise.resolve(deps.questions()).then((list) => {
          const next = Array.isArray(list) ? list : [];
          if (textOf(next) !== textOf(questions)) { questions = next; return true; }
          return false;
        }).catch((e) => { console.warn('[today] questions:', e && e.message); return false; }));
      }
      sideReading = Promise.all(jobs).then((changed) => { if (changed.some(Boolean) && active) paint(); })
        .finally(() => { sideReading = null; });
      return sideReading;
    }
    // A tile of that kind stands on the space on the screen.
    function hasAny(id) {
      const b = boards.get(space);
      return !!(b && b.store.layout.tiles.some((t) => t.id === id));
    }
    // The chat a list tile shows as its own (Gennady's pass of 29.11.2026: Messengers on «служебное», a press in the field
    // of the tile beside it switched Messengers to that tile's chat). The window has one open chat; a list follows it only
    // while that chat stands in the list itself or nowhere on the board. While it stands in another tile, the list keeps
    // the chat it showed last.
    const ownPick = new Map();   // `${space}|${block id}` → the key of the chat the list showed last
    function pickedFor(id) {
      // Every chat of the board lives in its own tile (wc-board-chat.js): a list holds the chat pressed in it.
      if (deps.pickOf) return deps.pickOf(id);
      const key = deps.openKey ? deps.openKey() : null;
      const at = deps.liveAt ? deps.liveAt() : null;
      const k = `${space}|${id}`;
      if (key && at && at !== id) return ownPick.get(k) || null;
      if (key) ownPick.set(k, key);
      return key || ownPick.get(k) || null;
    }
    // The meeting a tile shows, in any space (Gennady 30.11.2026: no difference between spaces): the next one with the
    // person of a chat pressed on this same board (deps.openChats, the one in use first); no such chat or no meeting with
    // them — the next meeting of all.
    const idOf = (v) => String(v == null ? '' : v).replace(/^p:/, '').toLowerCase();
    const nameOf = (v) => oneLine(v).toLowerCase();
    function meetingOf() {
      const list = Array.isArray(meetings) ? meetings : [];
      const chats = list.length && deps.openChats ? deps.openChats() : [];
      for (const c of chats) {
        const names = (c.names || []).map(nameOf).filter(Boolean);
        const hit = list.find((e) => e.person && ((c.key && [e.person.line, e.person.chat_key, e.person.chatKey].includes(c.key))
          || (c.person && idOf(e.person.id) === idOf(c.person)) || names.includes(nameOf(e.person.name))));
        if (hit) return hit;
      }
      return list[0] || null;
    }
    // «Agents» stands on this board: the agents that wait stand there, so «Your move» keeps to people and questions.
    const agentsBeside = () => hasTile('agents');
    function lexDims(dims) { return { w: dims.w, h: dims.h, key: dims.full ? 'full' : dims.key || `${dims.w}x${dims.h}`, wide: !!dims.wide || dims.w >= 8, width: dims.width, height: dims.height }; }
    // The menu of a row a tile draws itself: of a chat of a person — the one of its line in its section, of an agent — the
    // one of its line in «Agents» (lex-chat-menu.js; asked for at the press).
    function rowMenu(el, r) {
      const M = global.LexChatMenu;
      if (!M || !r) return;
      if (r.kind === 'person' && r.line && deps.line) {
        M.attach(el, () => { const n = deps.line(r.line); return n && n.__lexChatMenu ? n.__lexChatMenu() : null; });
      } else if (r.key && (r.kind === 'agent' || !r.kind) && deps.agentMenu) {
        M.attach(el, () => deps.agentMenu((r.face && r.face.agent) || r.key, oneLine(r.title)));
      }
    }
    // The widget of the calendar (webchat/wc-calendar.js widget): the events of the read of the calendar, nothing more asked.
    // Not read yet (or the read failed with nothing before) — the empty place: never «the year» for a week not known.
    // A day or its head pressed — the section Calendar on that day in this tile; a meeting — on it, its sheet open.
    function calWidget(dims) {
      const W = global.WcCalendar;
      if (!W || !W.widget || !W.eventOf) return null;
      if (!Array.isArray(calDays)) return S.todayPlace(dims.height);
      const events = calDays.map((e) => W.eventOf({ id: e.id || `${e.at}|${e.title}`, start: e.at, end: e.end, all_day: e.all_day, title: e.title,
        person: e.person, kind: e.kind, source: e.source, item: e.item, occurrence: e.occurrence,
        // the words of a block (15.12.2026): what about, the deal, the messenger of the meeting's messages
        about: e.about, deal: e.deal ? { title: e.deal } : null, messages: e.channel ? { channel: e.channel } : null })).filter(Boolean);
      const card = S.make('section', 'lex-today lex-tile is-month');
      card.setAttribute('aria-label', titleOf.month);
      // The head of a tile moves it (lex-board.js HEAD): here it is the whole widget, its days and meetings are buttons.
      const head = S.make('div', 'lex-today-head lex-tile-head');
      const widget = W.widget({ events, width: dims.width, height: dims.height,
        onDay: (d) => deps.openCalendar(d.getTime(), 'month'),
        onEvent: (e) => deps.openCalendar(e.start.getTime(), 'month', { item: e.item, occurrence: e.occurrence }) });
      head.appendChild(widget);
      card.appendChild(head);
      card.__shown = widget.__shown;
      return card;
    }
    function tileView(id, dims) {
      const L = LT();
      if (!L || !held) return null;
      const D = lexDims(dims);
      const sections = held.sections && typeof held.sections === 'object' ? held.sections : {};
      try {
        if (id === 'waiting' && L.waiting) {
          const w = held.waiting || {};
          const qs = Array.isArray(questions) ? questions : [];
          // With «Agents» on the same board the agents that wait stand there: their rows here pushed the questions of Lex out
          // of sight (the live pass of 29.11.2026). Nothing but the questions left — the designer's «Agents ask you». The
          // same on every board; the people who wait never leave the tile.
          const all = Array.isArray(w.rows) ? w.rows.filter((r) => r && r.kind !== 'questions') : [];
          const beside = qs.length > 0 && agentsBeside();
          const rows = beside ? all.filter((r) => r.kind !== 'agent') : all;
          const asks = beside && !rows.length;
          const count = asks ? qs.length : Math.max(rows.length + qs.length, (Number(w.count) || 0) - (all.length - rows.length));
          return L.waiting(D, { rows, count, questions: qs, title: asks ? 'Agents ask you' : null }, {
            openRow: (r) => openWait(r, id),
            menu: rowMenu,
            answer: deps.answerQuestion ? (q, i) => { Promise.resolve(deps.answerQuestion(q, i)).finally(() => readSide()); } : null,
            // A row held and moved comes out as a chat tile 4×4: a person's chat, and an agent's task chat (wave 4).
            pull: (r) => (r && r.kind === 'person' && r.line ? LB.chatRef(r.line) : null),
            // An agent's row (its press opens its task chat its own way) — only pulled out, as a chat tile 4×4 (wave 4).
            pullOnly: (r) => {
              const ck = r && r.kind === 'agent' ? r.chatKey || (r.line && r.line.chatKey) : null;
              return ck && r.key ? LB.chatRef({ kind: 'folder_message', chatKey: ck, agent: r.key, title: oneLine(r.title) || 'Agent' }) : null;
            },
          });
        }
        if (id === 'day' && L.day && sections.calendar !== false) {
          const now = new Date();
          const shopping = hasTile('shopping') || sections.shopping === false ? null : held.shopping;
          return L.day(D, { day: held.day && held.day.day, events: dayAll(held.day, now), shopping: shopping && Number(shopping.count) > 0 ? shopping : null }, {
            // «Calendar ›», an event and a press on a small day: the section Calendar in this tile, at that event.
            openCalendar: (at) => deps.openCalendar(at == null ? null : (typeof at === 'number' ? at : ms(at)), id),
            openShopping: () => deps.openShopping(id),
            row: (x, o) => dayRow(Object.assign({}, x.e, { past: x.past }), Object.assign({}, o, { onClick: o.onClick || undefined })),
          });
        }
        if (id === 'month' && sections.calendar !== false) return calWidget(dims);
        // The widget of the reminders (Rem24, Rem43): the reminders of the same read, not seen; the circle is the day's
        // (dayRow: «seen», Undo); a row or «All ›» — the calendar in this tile; «New reminder» — a reminder of today.
        if (id === 'reminders' && L.reminders && sections.calendar !== false) {
          if (!Array.isArray(calDays)) return S.todayPlace(dims.height);
          const events = calDays.filter((e) => e.kind === 'reminder' && !e.seen && e.item && !seenHere.has(String(e.item)))
            .map((e) => ({ at: ms(e.at), title: e.title, item: e.item, occurrence: e.occurrence, repeat: e.repeat || null, closed: !!e.done, forDay: e.all_day_reminder === true }));
          return L.reminders(D, { events }, {
            row: (e, o) => dayRow(e, o),
            open: (e) => deps.openCalendar(e.at, id, { item: e.item, occurrence: e.occurrence }),
            all: () => deps.openCalendar(null, id),
            add: deps.addReminder ? (text) => { Promise.resolve(deps.addReminder(text)).finally(() => readSide('meetings')); } : null,
          });
        }
        if (id === 'meeting' && L.meeting) {
          const ev = meetingOf();
          return L.meeting(D, ev, {
            join: ev && ev.link && deps.openLink ? () => deps.openLink(ev.link) : null,
            brief: ev && deps.openCalendar ? () => deps.openCalendar(ms(ev.at), id) : null,
            openCalendar: (at) => deps.openCalendar(at == null ? null : ms(at), id),
            propose: deps.openCalendar ? () => deps.openCalendar(null, id) : null,
          });
        }
        if (id === 'shopping' && L.shopping && sections.shopping !== false) {
          const sh = held.shopping || {};
          const items = (Array.isArray(sh.items) ? sh.items : []).filter((x) => x && x.id != null && String(x.text || '').trim())
            .map((x) => ({ id: String(x.id).toLowerCase(), text: oneLine(x.text), done: ticked.has(String(x.id).toLowerCase()) }));
          return L.shopping(D, { items, count: items.length ? items.filter((x) => !x.done).length : Number(sh.count) || 0 }, {
            check: (iid) => tick(iid), open: () => deps.openShopping(id),
          });
        }
        if (id === 'news' && L.news && sections.news !== false) {
          const n = held.news || {};
          const rows = Array.isArray(n.rows) ? n.rows.filter((r) => r && r.id != null) : [];
          return L.news(D, { rows, count: Number(n.count) || rows.length }, { open: (r) => deps.openNews && deps.openNews(r, id), openAll: () => deps.openNews && deps.openNews(null, id), pull: newsPull });
        }
        if (id === 'agents' && L.agents && sections.agents !== false) {
          const a = held.agents || {};
          const waitingAgents = (held.waiting && Array.isArray(held.waiting.rows) ? held.waiting.rows : []).filter((r) => r && r.kind === 'agent');
          const seen = new Set();
          const rows = [];
          for (const r of waitingAgents) { if (seen.has(r.key)) continue; seen.add(r.key); rows.push({ key: r.key, title: r.title, text: oneLine(r.sub), at: r.at, state: 'wait', chatKey: r.chatKey || (r.line && r.line.chatKey) }); }
          for (const r of (Array.isArray(a.working) ? a.working : [])) { if (!r || !r.key || seen.has(r.key)) continue; seen.add(r.key); rows.push({ key: r.key, title: r.title, text: oneLine(r.stageText) || oneLine(r.title), at: r.at, state: 'run', chatKey: r.chatKey }); }
          for (const r of (Array.isArray(a.done) ? a.done : [])) { if (!r || !r.key || seen.has(r.key)) continue; seen.add(r.key); rows.push({ key: r.key, title: r.title, text: oneLine(r.text || r.result), at: r.at, state: 'done', chatKey: r.chatKey }); }
          return L.agents(D, { rows }, {
            open: (r) => (deps.openAgent ? deps.openAgent(r.key, r.chatKey || null, id) : deps.openAgents && deps.openAgents(id)),
            menu: rowMenu,
            // «All ›» and a press on a small tile: the section Agents in this tile.
            openAll: () => deps.openAgents && deps.openAgents(id),
            pull: agentPull,
          });
        }
      } catch (e) { console.warn('[today] tile:', id, e && e.message); }
      return null;
    }
    // What a tile shows, as text: the same text — the same node (the engine keeps its wrap; nothing is drawn anew). A
    // signal redraws only the tiles whose part of the data changed. null — the tile draws itself each time.
    function sigOf(id, dims, tile) {
      const base = `${dims.full ? 'full' : dims.key}|${dims.width}x${dims.height}|${space}|${settled ? 1 : 0}|`;
      const kind = LB.kindOf(id);
      if (LISTS.has(id) || kind === 'folder') {
        const x = deps.lists && deps.lists.sig ? deps.lists.sig(kind === 'folder' ? 'folder' : id, id, { picked: pickedFor(id), ref: tile && tile.ref }) : null;
        return x == null ? null : base + x;
      }
      if (kind === 'doc' || kind === 'pages' || kind === 'entity' || kind === 'section' || LB.isChat(tile)) return null;
      // the rows with a mark and their marks, and the minute of their times: the same — the same node
      if (id === 'notifications') return base + textOf([deps.notices && deps.notices.rows ? (deps.notices.rows() || []).map((r) => [r.kind, r.key, r.at, r.sub, r.title, r.pinned]) : null, S.unread ? [S.unread().chats, S.unread().lex, S.unread().ask] : null, S.iconShares ? S.iconShares() : null, Math.floor(Date.now() / 60000)]);
      if (!held) return base;
      // (the questions not read yet draw as none: the same node when they come back empty)
      const part = { waiting: [held.waiting, Array.isArray(questions) && questions.length ? questions : null, agentsBeside()], day: [held.day, hasTile('shopping') ? null : held.shopping, Math.floor(Date.now() / 60000)],
        agents: [held.agents, held.waiting], news: [held.news], shopping: [held.shopping, [...ticked]], meeting: [meetingOf(), Math.floor(Date.now() / 60000)],
        // The widget moves its line «now» itself (WcCalendar.widget, the page's clock): the same events — the same node.
        month: [calDays], reminders: [calDays, [...seenHere], Math.floor(Date.now() / 60000)] }[id];
      return part === undefined ? null : base + textOf([part, held.sections]);
    }
    // A tile as it would stand (the probe of «Add block»: a block the board would not draw is not offered): drawn by the
    // same hands, nothing live in it.
    function previewOf(tile, dims) {
      try {
        if (LB.isChat(tile)) return deps.chatBlock ? deps.chatBlock(tile, dims) : null;
        // A section, an agent, a screen of one: drawn once for the probe, not as a tile (webchat/wc-board-section.js preview).
        const own = deps.preview ? deps.preview(tile, dims) : undefined;
        if (own !== undefined) return own;
        return blockOf(tile.id, dims, tile, true);
      } catch (e) { console.warn('[today] preview:', e && e.message); return null; }
    }
    let noticesOnly = false;   // a drawing of the board for the block «Notifications» alone (deps.notices.on)
    function boardOf(sp) {
      if (boards.has(sp)) return boards.get(sp);
      if (!LB) return null;
      const memo = new Map();   // id → { sig, node }: the node of a tile while what it shows is the same
      // The drawing for the block «Notifications» alone (deps.notices.on): every other tile keeps the node it stands with, even
      // when the numbers it shows changed — it is drawn again by its own reason (the answer of «Today», a signal), not twice.
      const standing = new Map();
      const noticesGuard = (paint) => (id, dims, block) => {
        const was = noticesOnly && id !== 'notifications' ? standing.get(id) : null;
        if (was && was.isConnected) return was;
        const node = paint(id, dims, block);
        standing.set(id, node);
        return node;
      };
      const drawn = {};         // the render of this board: the panel of what came from outside draws its tile by it too
      const engine = LB.create({
        known: KNOWN,
        // The name of a tile in «Blocked by …» (the edge of a neighbour that cannot grow over it).
        nameOf: (id) => tileName(sp, id),
        // An empty cell pressed: the menu «Add block» at that cell.
        addAt: deps.catalog ? (cell) => deps.catalog(cell) : null,
        // Any line of a chat is pulled out (a mouse at once, a finger by a hold): a person's line and a line of Lex or an
        // agent; and any row of any level of a unit that carries what it is (wc-board-unit.js: a group, an agent, a page).
        rowSel: '[data-board-row], [data-board-pull], .lex-section-row[data-board-open]:not(.lex-board-chat-peek *)',
        render: (drawn.render = noticesGuard((id, dims, block) => {
          try {
            // A folder of chats that is not there any more: its tile takes no cells (a signal before the layout's).
            if (block && block.ref && block.ref.folder && deps.lists && deps.lists.gone && deps.lists.gone(block.ref.folder)) { memo.delete(id); return null; }
            // A section open over the tile (wc-board-section.js): its whole place, whatever the tile is.
            const over = deps.over ? deps.over(id, dims, block) : null;
            if (over) { memo.delete(id); return over; }
            // A list with room for its levels is a unit «list + open» (wc-board-unit.js): its columns, the same node.
            // A block as big as its section is that section (the shopping list).
            // (before the answer of «Today» too: the section stands from the first frame — a tile of another look stood
            // there first, 12.12.2026)
            const whole = deps.whole && (!held || held.sections) ? deps.whole(id, dims) : null;
            if (whole) { memo.delete(id); return whole; }
            const unit = deps.unit ? deps.unit(id, dims, block) : null;
            if (unit) { memo.delete(id); return unit; }
            // The chat open inside a block stands there (the same node each time: the engine keeps it in its place);
            // a chat pulled out — its block; the others — theirs, kept while what they show is the same (sigOf).
            const live = deps.live ? deps.live(id, dims, block) : null;
            if (live) { memo.delete(id); return live; }
            const sig = dims.full ? null : sigOf(id, dims, block);
            const kept = memo.get(id);
            if (sig != null && kept && kept.sig === sig) {
              if (kept.node.__shown) kept.node.__shown();   // the calendar widget: this minute, its clock on again
              return kept.node;
            }
            const node = LB.isChat(block) ? (deps.chatBlock ? deps.chatBlock(block, dims) : null) : blockOf(id, dims, block);
            if (sig != null && node) memo.set(id, { sig, node }); else memo.delete(id);
            return node;
          } catch (e) { console.warn('[today] block:', id, e && e.message); return null; }
        })),
        // A change the check does not let through is not written: the board shows the layout of the account again.
        onChange: (l, label, delta, pull) => { if (!record(sp, l, label, delta, pull)) engine.setLayout(store.layout); },
        // Pulled out of a unit (wave 4): its chat loads at once; a chat let go over a unit that holds it opens there;
        // «Open as a block» of a menu puts the thing beside its tile; the menu of a row with none of its own.
        pulled: (id, on, pull) => { if (deps.pulled) deps.pulled(sp, id, on, pull); },
        dockable: (id, ref) => !!(deps.unitDock && deps.unitDock(id, ref)),
        dock: (id, spec) => { dockInto(sp, id, spec); },
        place: (pull, fromId) => { placeBeside(sp, fromId, pull); },
        pullMenu: deps.menu ? (at, items) => deps.menu({ left: at.x, right: at.x, top: at.y, bottom: at.y, width: 0, height: 0 }, items) : null,
        // A right click on a tile: what its content can do (wc-app.js contentItems).
        contentMenu: deps.contentItems ? (id) => deps.contentItems(id) : null,
        // The corner of Lex raised (or the tile of its chat lit by L): the keys go to its field (wc-app.js deps.raised).
        lexRaised: (id, ref) => { if (deps.raised) deps.raised(sp, id, ref || null); },
        // …folded: what came into it from outside goes (wc-app.js deps.folded → wc-board-corner.js clear).
        lexFolded: () => { if (deps.folded) deps.folded(sp); },
        // A block or a row dropped on the entry of another space in the rail goes there (zahod 4).
        outside: deps.outside ? {
          // The entry lights only when that space has a free place of this size (its layout read; not read yet — read
          // now, and it lights at the next move).
          over: (x, y, el, kind, size) => deps.outside.over(x, y, el, kind, (key) => roomIn(key, size)),
          clear: () => deps.outside.clear(),
          drop: (spec, key) => { carryTo(spec, key).catch((e) => console.warn('[today] carry:', e && e.message)); },
        } : null,
        // A block or a row let go beyond the edge of the window: a window of its own (wc-app.js, blockWindow).
        window: deps.window ? (spec, at) => deps.window(spec, at, spec.id ? LB.blockOf(engine.layout, spec.id) : spec.block) : null,
      });
      const store = LB.store({
        space: sp, def: defOf(sp), known: KNOWN, signals: deps.signals,
        // The key of the layout in the account is the store's (LB.keyOf: the free sizes have their own; the old key `sp` is
        // read once, the first time).
        read: (show, key) => (deps.layout ? deps.layout.read(show, key || sp) : Promise.resolve()),
        // The device's copy alone, read at once at the launch (the keys of before beside the server's answer, not after it).
        peek: (key) => (deps.layout && deps.layout.peek ? deps.layout.peek(key || sp) : Promise.resolve(null)),
        put: (body) => (deps.layout ? deps.layout.put(body) : Promise.resolve(null)),
        onLayout: (l) => {
          // (before the layout is known nothing goes to the engine: onReady puts what stands then)
          if (!store.ready) return;
          engine.setLayout(l);
          if (sp !== space) return;
          // The lists of chats are read while one of them stands on the board: a layout that brings one (a change, another
          // window) turns them on at once — before 12.12.2026 only a drawing of the whole board did, and a «Messengers» put on
          // a board with no list stood unread.
          if (deps.lists && boardOn()) deps.lists.setActive(LB.ids(l).some((id) => LISTS.has(id) || LB.kindOf(id) === 'folder'));
          paintEmpty(); if (deps.onLayout) deps.onLayout(); sweep();
          // A tile put now («Add block», ⌘Z, another window) whose data was never read: read it at once, not at the next
          // signal (the widget of the calendar stood empty till then).
          if (boards.get(sp) && boards.get(sp).store.ready && ((calDays === null && (hasAny('month') || hasAny('reminders'))) || (meetings === null && hasAny('meeting')))) readSide('meetings');
        },
        // Nothing can be moved before the layout of the account is known: a move would write the default over it.
        // The board took no layout before (the engine stood empty): the account's now, the default too when it is the account's.
        onReady: () => {
          engine.setLocked(false);
          // The board on the screen is put in its place first (empty), then its tiles are drawn: the cells are measured as
          // they stand — tiles drawn off the screen came at another size and were drawn anew a frame later.
          if (sp === space && boardOn()) paint();
          engine.setLayout(store.layout, true);
          if (sp !== space) return;
          readSide();
          if (deps.onLayout) deps.onLayout();
          sweep();
        },
        // Blocks of before that have no cell on this screen: a space of their own, «<name> 2» (deps.overflow).
        overflow: (rest) => spillTo(sp, rest),
        // The iPhone's «Add to Today» writes `today-g4` (TodayBoardAdd.swift): its new chats come onto this screen.
        bridge: sp === 'today',
        // The board's pixels (a layout of the 4 × 2 read takes the widths of its columns as shares of its tiles by them);
        // not on the screen yet — the window's.
        size: () => {
          const sc = engine.el.querySelector('.lex-board-scroll');
          if (sc && sc.clientWidth > 0) return { width: sc.clientWidth, height: sc.clientHeight };
          return global.innerWidth > 0 ? { width: global.innerWidth - 72, height: global.innerHeight - 56 } : null;
        },
      });
      engine.setLocked(!store.ready);
      // Until the layout of the account is known the engine holds no tile: the default is no stand-in for it (12.12.2026,
      // Gennady: on every launch the stock tiles stood half a second before his own).
      engine.setLayout(store.ready ? store.layout : EMPTY_LAYOUT, true);
      const b = { engine, store, render: drawn.render };
      boards.set(sp, b);
      return b;
    }
    const boardNow = () => boardOf(space);
    // A change of a board made outside a gesture (Delete of the active tile, «Add block», a menu): on the layout of the account, the one
    // every window shows. fn(layout) → a new one, or null (no room: nothing is made).
    const edit = (b, fn) => fn(b.store.layout, LB.COLS, b.engine.hidden);
    // The name of a tile as its head says it.
    function tileName(sp, id) {
      const b = boards.get(sp);
      const t = b ? LB.blockOf(b.store.layout, id) : null;
      if (!t) return '';
      if (LB.isChat(t)) return (t.chats[0] && (t.chats[0].title || t.chats[0].name)) || 'a chat';
      if (titleOf[id]) return titleOf[id];
      const head = b.engine.el.querySelector(`.lex-board-block[data-id="${id}"] .lex-today-title`);
      return head ? head.textContent.trim() : '';
    }
    // A space has a free place of that size (its layout read; not read yet — false, and it is read now).
    function roomIn(key, size) {
      if (!key || key === space) return false;
      const b = boardOf(key);
      if (!b) return false;
      if (!b.store.ready) { b.store.load().catch(() => null); return false; }
      return !!LB.freeSpot(b.store.layout, (size && size.w) || LB.NEW.w, (size && size.h) || LB.NEW.h);
    }
    // The blocks of before that do not fit the screen of `sp`: a new space «<name> 2» (or 3, 4 … — the first name not
    // taken), laid there in their order; still more — the next one. Nothing is lost.
    async function spillTo(sp, rest) {
      if (!rest || !rest.length || !deps.addSpace) return;
      const base = (deps.nameOf && deps.nameOf(sp)) || 'Space';
      const names = new Set((deps.spaces ? deps.spaces() : []).map((x) => x && x.name));
      let n = 2;
      while (names.has(`${base} ${n}`)) n++;
      const id = await deps.addSpace(`${base} ${n}`, sp);
      if (!id) return;
      const tgt = boardOf(id);
      if (!tgt) return;
      await tgt.store.load().catch(() => null);
      const r = LB.convert({ v: 2, cols: [], g: LB.GRID, tiles: rest }, { v: 2, cols: [], g: LB.GRID, tiles: [] }, KNOWN);
      if (r.layout.tiles.length) tgt.store.change(r.layout, `Blocks from ${base}`, r.layout.tiles.length - tgt.store.layout.tiles.length);
      if (r.rest.length && r.rest.length < rest.length) await spillTo(id, r.rest);
    }
    // ── the journal of undo (zahod 4) ──
    // → what takes the step back out (a change the server refused).
    function remember(spaces, undo, label) {
      const e = { spaces: spaces.slice(), undo, label: label || '' };
      journal.push(e);
      if (journal.length > JOURNAL_MAX) journal.shift();
      return () => { const i = journal.indexOf(e); if (i >= 0) journal.splice(i, 1); };
    }
    const touches = (e) => e.spaces.includes(space) || e.spaces.includes('*');
    // A change of the layout of a space: written, and the layout before it is what undo brings back.
    // delta — the tiles it adds (+1) or takes (−1), when known: the check before the write counts them (lex-board.js check).
    // pull — a thing pulled out of a unit by its head (lex-board.js): the unit it left goes to the level above in the same
    // change — its path in the layout (pull.from.path) and on the screen (pull.from.leave()); also — more of the same change
    // done on the screen (the unit a chat was docked into opens it). Each of those gives what undoes it: ⌘Z and «Undo»
    // take the whole change back in one step.
    function record(sp, next, label, delta, pull, also) {
      const b = boards.get(sp);
      if (!b) return false;
      const prev = b.store.layout;
      const from = pull && pull.from && pull.from.id ? pull.from : null;
      if (from && Array.isArray(from.path)) next = LB.withPath(next, from.id, from.path);
      const undos = [];
      const run = (fn) => { try { const u = fn(); if (typeof u === 'function') undos.push(u); } catch (e) { console.warn('[today] change:', e && e.message); } };
      const back = () => { for (const u of undos.slice().reverse()) { try { u(); } catch (_) { /* gone */ } } };
      // The screen first (the unit's own path), so that the board drawn by the change shows it; given back if refused.
      if (from && typeof from.leave === 'function') run(from.leave);
      for (const fn of also || []) run(fn);
      // Only the screen changed (a row docked into a unit that shows its path already): undo still takes it back.
      if (undos.length && LB.same(next, prev)) { remember([sp], back, label); return true; }
      if (!b.store.change(next, label, delta)) { back(); return false; }
      remember([sp], () => { b.store.change(prev, 'Undo'); back(); }, label);
      return true;
    }
    // A chat let go over the middle of a unit that holds it (lex-board.js dock): the unit opens it (its path), the chat
    // tile carried goes off the board; a row or a head pulled — nothing more is added. One change, one step of undo.
    function dockInto(sp, targetId, spec) {
      const b = boards.get(sp);
      if (!b || !spec || !deps.unitDock) return false;
      const block = spec.kind === 'block' && spec.id ? LB.blockOf(b.store.layout, spec.id) : null;
      const ref = spec.ref || (block && LB.isChat(block) && block.chats.length === 1 ? block.chats[0] : null);
      const dk = ref ? deps.unitDock(targetId, ref) : null;
      if (!dk) return false;
      let next = block ? edit(b, (l, cols, hide) => LB.remove(l, block.id, hide, cols)) : JSON.parse(JSON.stringify(LB.leaving(b.store.layout, spec.pull)));
      if (!next) return false;
      next = LB.withPath(next, targetId, dk.path);
      return record(sp, next, 'Opened in a block', block ? -1 : 0, spec.pull, [dk.go]);
    }
    // «Open as a block», a row or a head pulled out (lex-board.js place) — Gennady's own acts: the thing as a tile of its
    // own beside its tile, or, standing here already, that tile lit (no second one). Pulled by the
    // head (pull.from), its unit goes to the level above in the same change.
    function placeBeside(sp, fromId, pull, label) {
      const b = boards.get(sp);
      if (!b || sp !== space || !boardOn() || !pull) return false;
      // A chat of a tab leaves its tile in the same change (pull.from.chat).
      const there = LB.standingOf(LB.leaving(b.store.layout, pull), pull);
      if (there) { if (b.engine.light) b.engine.light(there.id); else lightTile(b, there.id); return true; }
      const t = LB.pullBlock(pull);
      if (!t) return false;
      // 2 × 2, in the free place nearest to its tile (none — nothing: no tile steps aside).
      const n = edit(b, (l) => {
        const was = LB.leaving(l, pull);
        const from = LB.blockOf(was, fromId);
        const at = LB.freeNear(was, t.w, t.h, from ? { x: from.x + from.w, y: from.y } : { x: 0, y: 0 });
        return at ? LB.add(was, t, at.x, at.y) : null;
      });
      if (!n) return false;
      if (deps.pulled) deps.pulled(sp, t.id, true, pull);
      if (!record(sp, n, label || (pull.ref ? 'Opened beside' : 'Opened as a block'), 1, pull)) { if (deps.pulled) deps.pulled(sp, t.id, false, pull); return false; }
      if (b.engine.light) b.engine.light(t.id);
      return true;
    }
    // ── what comes from outside the board and stands on no tile (Gennady 07.12.2026; docs/spec/20-chat.md, «Что приходит
    // снаружи»): its space has room — a new tile 2 × 2 in the first free place (reading order), one step of undo,
    // lit. Nothing else moves; no cell free — nothing (the main block of the space takes it, webchat/wc-app.js). → its id.
    function placeNew(pull) {
      const b = boards.get(space);
      if (!b || !boardOn() || !b.store.ready || !pull) return null;
      const t = pull.block ? Object.assign({}, pull.block) : LB.pullBlock(pull);
      if (!t) return null;
      const n = LB.add(b.store.layout, Object.assign({}, t, { w: LB.NEW.w, h: LB.NEW.h }));
      if (!n) return null;
      // A tile on the whole board goes back to its cells first (as a tile lit from outside does, light).
      if (b.engine.focused) b.engine.unfocus();
      if (pull.ref && deps.pulled) deps.pulled(space, t.id, true, pull);
      if (!record(space, n, 'Added a block', 1)) { if (pull.ref && deps.pulled) deps.pulled(space, t.id, false, pull); return null; }
      return t.id;
    }
    // The main block of a space of its own (People — the messenger, Agents — the agents, Docs — the pages; Gennady 07.12.2026:
    // the four spaces stay, each with its main block on the left): it is not on the board — Lex puts it back at its place of
    // the default when those cells are free (any — 2 × 2 in the first free place too); one step of undo. → true when it
    // stands.
    function restoreMain(id, any) {
      const b = boards.get(space);
      const def = SPACE_DEFS[space];
      if (!id || !b || !boardOn() || !b.store.ready) return false;
      if (LB.blockOf(b.store.layout, id)) return true;
      const was = def && def.tiles.find((t) => t.id === id);
      const t = was ? JSON.parse(JSON.stringify(was)) : { id, x: 0, y: 0, w: LB.NEW.w, h: LB.NEW.h };
      const n = LB.add(b.store.layout, t, t.x, t.y) || (any ? LB.add(b.store.layout, Object.assign({}, t, { w: LB.NEW.w, h: LB.NEW.h })) : null);
      if (n && b.engine.focused) b.engine.unfocus();
      return !!(n && record(space, n, 'Returned the main block', 1));
    }
    function undoNow() {
      for (let i = journal.length - 1; i >= 0; i--) {
        if (!touches(journal[i])) continue;
        const [e] = journal.splice(i, 1);
        try { e.undo(); } catch (er) { console.warn('[today] undo:', er && er.message); }
        return true;
      }
      return false;
    }
    // The tiles match(tile) says, off every space (a folder of chats deleted: webchat/wc-folders.js) — no step of undo of its
    // own → what puts them back, for the step of whoever asked. The space on the screen at once (it follows its layout); any
    // other one is read first, both times: what another window did there meanwhile stays.
    const cutOf = (l, hit) => { const out = JSON.parse(JSON.stringify(l)); out.tiles = out.tiles.filter((t) => !hit.some((x) => x.id === t.id)); return out; };
    const DROP_AGAIN = [2000, 8000, 30000];
    const followed = (sp, b) => sp === space && layoutWatched && b.store.ready;
    // fn() on the layout of that space as the account has it; not read — again, while live().
    function onFresh(sp, b, live, fn, i) {
      if (!live()) return;
      if (followed(sp, b)) { fn(); return; }
      b.store.load().then(() => { if (live()) fn(); }, () => {
        const ms = DROP_AGAIN[i || 0];
        if (ms && deps.after) deps.after(ms, () => onFresh(sp, b, live, fn, (i || 0) + 1));
      });
    }
    function dropTiles(match) {
      const done = [];
      let off = false;
      const ids = new Set((deps.spaces ? deps.spaces() : []).map((x) => x.id).concat([space], [...boards.keys()]));
      for (const sp of ids) {
        const b = boardOf(sp);
        if (!b) continue;
        onFresh(sp, b, () => !off, () => {
          const prev = b.store.layout;
          const hit = prev.tiles.filter(match);
          if (!hit.length) return;
          if (hit.some((t) => t.id === b.engine.focused)) b.engine.unfocus();
          const next = cutOf(prev, hit);
          if (next && b.store.change(next, 'Removed a folder')) done.push({ sp, b, prev, next: b.store.layout, hit });
        });
      }
      return () => {
        off = true;
        for (const x of done.splice(0)) onFresh(x.sp, x.b, () => true, () => x.b.store.change(tilesBack(x.b.store.layout, x), 'Undo'));
      };
    }
    // The layout as it is now with the tiles of x back. Nobody moved anything since — every tile where it stood; else theirs
    // stay where they are, and each comes to its own place, or the free one nearest to it at its size, or 2 × 2: nothing
    // steps aside; no cell at all — it stays off.
    function tilesBack(now, x) {
      let l = JSON.parse(JSON.stringify(now));
      for (const t of x.hit) {
        if (LB.blockOf(l, t.id)) continue;
        const at = LB.freeNear(l, t.w, t.h, t);
        const small = at ? null : LB.freeNear(l, LB.NEW.w, LB.NEW.h, t);
        const n = at ? LB.add(l, t, at.x, at.y) : small ? LB.add(l, Object.assign({}, t, { w: LB.NEW.w, h: LB.NEW.h }), small.x, small.y) : null;
        if (n) l = n;
      }
      return l;
    }
    // The tiles of folders the server said are deleted leave the layout of the space on the screen: their window could not
    // (the space was not read), or a step of undo brought one back. Not drawn already, so no tile moves. A moment later: the
    // window that deleted takes its own off, and its ⌘Z may come; the layout is read first, and no hand holds a tile.
    const SWEEP_MS = 3000;
    let sweeping = false;
    const ghost = (t) => !!(t.ref && t.ref.folder && deps.lists && deps.lists.deleted && deps.lists.deleted(t.ref.folder));
    function sweep() {
      const b = boards.get(space);
      if (sweeping || !deps.after || !b || !layoutWatched || !b.store.layout.tiles.some(ghost)) return;
      const sp = space;
      sweeping = true;
      deps.after(SWEEP_MS, () => {
        sweeping = false;
        if (sp !== space || !followed(sp, b) || b.engine.busy) { sweep(); return; }
        b.store.load().then(() => {
          if (sp !== space || b.engine.busy) { sweep(); return; }
          const hit = b.store.layout.tiles.filter(ghost);
          if (hit.length) b.store.change(cutOf(b.store.layout, hit), 'Removed a folder');
        }, () => {});
      });
    }
    // A block (or a row pulled out of a list: a new chat block, 2 × 2) dropped on the entry of another space, or ⋯ → Move to
    // space: it leaves this board and stands in the first free cell there (row 0 left to right, then row 1) at its size; no
    // such place — nothing changes. One entry of undo takes back both. The layout of the other space is read first, so that
    // the block is added to what it holds, not to its default.
    async function carryTo(spec, target) {
      const from = space;
      if (!spec || !target || target === from || (deps.nameOf && !deps.nameOf(target))) return false;
      const src = boardOf(from);
      const tgt = boardOf(target);
      if (!src || !tgt) return false;
      await tgt.store.load().catch(() => null);
      const srcPrev = src.store.layout;
      let block = null;
      let srcNext = null;
      if (spec.kind === 'block') {
        block = LB.blockOf(srcPrev, spec.id);
        srcNext = block ? LB.remove(srcPrev, spec.id) : null;
        if (!srcNext) return false;
      } else block = spec.block || null;
      // Pulled by the head of a unit: that unit goes to the level above — in this space's change.
      const left = spec.pull && spec.pull.from && spec.pull.from.id ? spec.pull.from : null;
      if (left && !srcNext && Array.isArray(left.path)) srcNext = LB.withPath(srcPrev, left.id, left.path);
      // A chat of a tab leaves its tile.
      if (left && !srcNext && left.chat) { const rest = LB.leaving(srcPrev, spec.pull); if (rest !== srcPrev) srcNext = rest; }
      const tgtNext = block ? LB.add(tgt.store.layout, block) : null;
      if (!tgtNext) return false;
      const to = deps.nameOf ? deps.nameOf(target) : target;
      let undoLeft = null;
      if (left && typeof left.leave === 'function') { try { undoLeft = left.leave(); } catch (_) { undoLeft = null; } }
      if (srcNext) src.store.change(srcNext, `Moved a block to ${to}`, spec.kind === 'block' ? -1 : 0);
      tgt.store.change(tgtNext, `A block from ${deps.nameOf ? deps.nameOf(from) : from}`, 1);
      remember([from, target], () => {
        if (srcNext) src.store.change(srcPrev, 'Undo');
        if (typeof undoLeft === 'function') { try { undoLeft(); } catch (_) { /* gone */ } }
        const t = LB.take(tgt.store.layout, block.id);
        if (t) tgt.store.change(t.layout, 'Undo');
      }, 'Moved a block');
      return true;
    }
    // A tile lit for a moment (the yellow frame of a chat that stands here already, lex-section.css is-found).
    function lightTile(b, id) {
      const w = b.engine.el.querySelector(`.lex-board-block[data-id="${id}"]`);
      if (!w) return;
      w.classList.remove('is-found');
      void w.offsetWidth;
      w.classList.add('is-found');
      w.addEventListener('animationend', () => w.classList.remove('is-found'), { once: true });
      try { w.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) { /* old engines */ }
    }
    // An empty space says so, in the place of its blocks, over its board (no blocks — the way in is the rail).
    let emptyEl = null;
    function paintEmpty() {
      const b = boards.get(space);
      // Only the account's own answer says a space is empty: not the default of an own space before its layout is known.
      const on = !!(b && b.store.ready && layout === 'board' && active && !b.store.layout.tiles.length);
      if (!on) { if (emptyEl) emptyEl.remove(); return; }
      if (!emptyEl) {
        emptyEl = S.make('div', 'lex-board-empty');
      }
      const st = S.emptyState({
        section: 'flow', title: (deps.nameOf && deps.nameOf(space)) || 'Space',
        line: 'This space is empty. Add a chat, a list of chats, a page or the day.',
        action: deps.catalog ? { label: 'Add block', onClick: () => deps.catalog() } : null,
      });
      emptyEl.replaceChildren(st);
      if (emptyEl.parentNode !== b.engine.el) b.engine.el.appendChild(emptyEl);
    }

    function paint() {
      // A row of a reminder leaving after its circle: the day waits for it (drawn once it is gone, nothing jumps).
      if (leavingHere.size) { paintLater = true; return; }
      paintLater = false;
      host.classList.toggle('is-board', layout === 'board');
      if (layout === 'board') { paintBoard(); return; }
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
      if (deps.head) deps.head(null);
      if (on !== shown) {
        shown = on;
        if (deps.onShown) deps.onShown(on);
      }
    }
    // The board stands whole while the main page is on the screen: nothing known yet — the blocks of the layout with
    // empty places at their heights (no word, no motion), as the blocks hold theirs.
    function paintBoard() {
      host.style.minHeight = '';
      if (!active) {
        // The board is hidden, not taken down: on the way back it stands at once as it was (its tiles, their nodes).
        host.hidden = true;
        if (deps.lists) deps.lists.setActive(false);
        if (deps.head) deps.head(null);
        if (shown) { shown = false; if (deps.onShown) deps.onShown(false); }
        return;
      }
      const now = new Date();
      if (deps.head) deps.head(S.boardHead({ date: dayWords(now), title: (deps.nameOf && deps.nameOf(space)) || 'Lex' }));
      const b = boardNow();
      if (b && !b.store.ready) {
        // The layout of the account not known yet: the place of the board stays bare (no tile of the default, no «This space
        // is empty», no board of the space left) — the account's board comes into it once (12.12.2026).
        if (host.firstChild) host.replaceChildren();
        if (deps.lists) deps.lists.setActive(false);
        paintEmpty();
      } else if (b) {
        // The skeleton of the ladder stands until something is known; then the board takes its place. A space that holds
        // none of the blocks of the answer of «Today» does not wait for it.
        const ids = LB.ids(b.store.layout);
        if (settled || !boardWaits() || !wait || !host.querySelector('.lex-skel-today')) {
          // Put on the screen first, then drawn: the cells are measured on the board as it stands (no first frame at the
          // size of a board not yet shown, and no jump after it).
          const fresh = b.engine.el.parentNode !== host;
          if (fresh) host.replaceChildren(b.engine.el);
          host.hidden = false;
          b.engine.refresh(fresh);
        }
        // The lists of chats are read and followed while one of them stands on the screen.
        if (deps.lists) deps.lists.setActive(ids.some((id) => LISTS.has(id) || LB.kindOf(id) === 'folder'));
        paintEmpty();
      }
      host.hidden = false;
      if (!shown) { shown = true; if (deps.onShown) deps.onShown(true); }
      // Every drawing of the board says so: what waits for the board (its layout read, a gesture over, its lists read —
      // each draws it) checks again (wc-app.js until).
      if (deps.onPaint) deps.onPaint();
    }

    // ── reading ───────────────────────────────────────────────────────────────
    let reading = null;
    // The board on the screen holds a block of the answer of «Today»: a board of chats, lists, pages, screens and sections
    // stands at once (before 30.11.2026 the skeleton took its place until the answer came).
    const boardWaits = () => { const b = boardNow(); return !!b && b.store.ready && LB.ids(b.store.layout).some((id) => !LISTS.has(id) && LB.kindOf(id) === id); };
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

    // The layout of the board is watched while the board is on the screen: its signal, and one read when it shows.
    let layoutWatched = false;
    const boardOn = () => active && layout === 'board';
    function watchLayout(on) {
      const b = on ? boardNow() : boards.get(space);
      if (!b || layoutWatched === on) return;
      layoutWatched = on;
      if (on) { b.store.watch(); b.store.load().then(() => sweep(), () => {}); } else b.store.unwatch();
    }

    // The frame of a section is the watch: a signal of a source — a look; the channel back after a break — a look; a
    // look that failed is tried again after the pauses of the ladder, silently. Its element is never shown.
    // The meetings and the questions of Lex are read on their own signals only (a new message reads neither).
    const frame = S.createFrame({ title: 'Today', signals: deps.signals, events: EVENTS, check: (signal) => {
      const ev = signal && signal.event;
      if (!signal || ev === 'calendar' || ev === 'em') { if (layout === 'board') readSide(ev ? (ev === 'em' ? 'questions' : 'meetings') : null); }
      return reload();
    } });

    // The block «Notifications» follows the feed and the marks of its rows (an answer of lex_flow, the numbers of the unread,
    // a row read here): only its own tile is drawn again (sigOf, noticesOnly), no read of «Today» for it.
    if (deps.notices && deps.notices.on) deps.notices.on(() => {
      if (!boardOn() || !hasTile('notifications')) return;
      const b = boards.get(space);
      if (!b) return;
      noticesOnly = true;
      try { b.engine.refresh(); } finally { noticesOnly = false; }
    });

    return {
      // The main page is on the screen: the blocks stand and follow the server; off — they go and stop following.
      setActive(on) {
        on = !!on;
        if (active === on) return;
        active = on;
        if (on) {
          frame.watch();
          // The layout of the board follows its own signal (home_layout) and is read when the board shows.
          if (layout === 'board') watchLayout(true);
          // What the screen held is drawn again first: an event over since the last drawing goes.
          paint();
          climb();
          reload().catch((e) => { console.warn('[today] read:', e && e.message); frame.lookNow(); });
          if (layout === 'board' && boardNow() && boardNow().store.ready) readSide();
        } else {
          frame.unwatch();
          watchLayout(false);
          if (wait) { wait.stop(); wait = null; }
          // The held height is of one showing: the next one hugs the cards.
          hold = 0;
          paint();
          // the block «Notifications» off the screen: the feed is not followed for it any more
          if (noticesWanted && deps.notices && deps.notices.want) { noticesWanted = false; deps.notices.want(false); }
        }
      },
      // 'board' on a wide window, 'blocks' over the list of the people: the same answer drawn again in the other way.
      setLayout(l) {
        l = l === 'board' ? 'board' : 'blocks';
        if (layout === l) return;
        layout = l;
        hold = 0;
        if (active) watchLayout(l === 'board');
        paint();
      },
      // The layout of the board (lex-board.js): undo of this window, the versions of the account, the default, the block
      // on the whole board. Only while the board stands; otherwise each does nothing.
      undo() { return !!(boardOn() && undoNow()); },
      get canUndo() { return boardOn() && journal.some(touches); },
      versions() { const b = boards.get(space); return b && boardOn() ? b.store.versions() : []; },
      pickVersion(i) {
        const b = boards.get(space);
        if (!b || !boardOn()) return false;
        const prev = b.store.layout;
        if (!b.store.pick(i)) return false;
        remember([space], () => b.store.change(prev, 'Undo'), 'Version');
        return true;
      },
      resetLayout() { const b = boards.get(space); return !!(b && boardOn() && record(space, LB.normalize(null, defOf(space), KNOWN), 'Reset layout')); },
      get isDefaultLayout() { const b = boards.get(space); return !b || b.store.isDefault; },
      // Escape (o.key) folds the corner of Lex raised first, and leaves the whole board the next time.
      unfocus(o) {
        const b = boards.get(space);
        if (!b) return false;
        if (o && o.key && b.engine.lexUp) return b.engine.fold();
        return !!b.engine.unfocus();
      },
      // The corner of Lex stands raised as its window (lex-board.js raiseLex), over any layout.
      get lexUp() { const b = boards.get(space); return !!(b && b.engine.lexUp); },
      // The window of Lex raised (it grows out of the button) or folded; a new thing in it raised (a dissolve) — the window of
      // Lex as the place of what has no block (wc-board-corner.js).
      raiseLex(on) { const b = boards.get(space); return !!(b && boardOn() && b.engine.raiseLex(on)); },
      swapLex() { const b = boards.get(space); return !!(b && b.engine.swapLex && b.engine.swapLex()); },
      // Lex answered in the corner while it was folded into its button: the dot on the button (the corner's own space only).
      lexAnswered(sp) { const b = boards.get(sp || space); return !!(b && b.engine.lexAnswered()); },
      // A tile of the space on the screen on the whole board — Gennady's own act only (a double click on
      // the empty place of a head or of a chat's feed); no press inside a tile asks for it (webchat/wc-board-open.js) → true when it stands there.
      focus(id) {
        const b = boards.get(space);
        if (!b || !boardOn() || !LB.blockOf(b.store.layout, id)) return false;
        if (b.engine.focused !== id) b.engine.focus(id);
        return b.engine.focused === id;
      },
      // The chats of the board (zahod 3): drawn again (the open chat came or went), a block of the layout, the chat
      // blocks, a merged block taken apart, a chat block off the board, a message carried onto a block (forwarding).
      refresh() { const b = boards.get(space); if (b && boardOn()) b.engine.refresh(); },
      block(id) { const b = boards.get(space); return b ? LB.blockOf(b.store.layout, id) : null; },
      chatBlocks() { const b = boards.get(space); return b ? b.store.layout.tiles.filter(LB.isChat).map((x) => JSON.parse(JSON.stringify(x))) : []; },
      unmerge(id) { const b = boards.get(space); const n = b && boardOn() ? edit(b, (l, cols, hide) => LB.unmerge(l, id, hide, cols)) : null; return !!(n && record(space, n, 'Unmerged chats', n.tiles.length - b.store.layout.tiles.length)); },
      removeBlock(id) { const b = boards.get(space); const n = b && boardOn() ? edit(b, (l, cols, hide) => LB.remove(l, id, hide, cols)) : null; return !!(n && record(space, n, 'Removed a block', -1)); },
      // A new tile on the space on the screen (the menu «Add block», the list «Chats» put on the board): 2 × 2, at the
      // place given (its top left), or the first free one (row 0 left to right, then row 1 …); no room — nothing (nothing
      // moves to make room). → true when it stands.
      addTile(t, x, y) {
        const b = boardNow();
        const s1 = t ? Object.assign({}, t, { w: LB.NEW.w, h: LB.NEW.h }) : null;
        const n = b && s1 ? (x != null && y != null ? LB.add(b.store.layout, s1, x, y) : LB.add(b.store.layout, s1)) : null;
        const ok = !!(n && record(space, n, 'Added a block', 1));
        if (ok && b.engine.light) b.engine.light(s1.id);
        return ok;
      },
      // The place a new block of «Add block» takes (its top left, 2 × 2): the one asked (the empty place pressed) while it
      // is free, else a free one over that cell, else the first free one; null — none on this screen.
      freeCell(want) {
        const b = boards.get(space);
        if (!b || !boardOn()) return null;
        const l = b.store.layout;
        if (want && LB.fits(l, { x: want.x, y: want.y, w: LB.NEW.w, h: LB.NEW.h })) return { x: want.x, y: want.y };
        return (want && LB.freeOver(l, LB.NEW.w, LB.NEW.h, want)) || LB.freeSpot(l, LB.NEW.w, LB.NEW.h);
      },
      // The slot of «Add block» on the board: where its block will stand while the menu is open (null — none).
      aim(cell) { const b = boards.get(space); if (b && b.engine.aim) b.engine.aim(boardOn() ? cell : null); },
      // The place of a cell of the board on the screen, from the grid's own box (its pixels where it stands now) → { left,
      // top, right, bottom } of the window, or null (no board on the screen). The menu «Add block» opens in it.
      cellBox(cell) {
        const b = boards.get(space);
        const grid = b && boardOn() && cell ? b.engine.el.querySelector('.lex-grid') : null;
        const scroll = b ? b.engine.el.querySelector('.lex-board-scroll') : null;
        if (!grid || !scroll || !scroll.clientWidth) return null;
        const g = grid.getBoundingClientRect();
        const m = LB.metrics(scroll.clientWidth, scroll.clientHeight);
        const left = g.left + LB.PAD + cell.x * m.sx;
        const top = g.top + LB.PAD + cell.y * m.sy;
        return { left, top, right: left + LB.spanPx(LB.NEW.w, m.cw), bottom: top + LB.spanPx(LB.NEW.h, m.rh) };
      },
      // What a tile shows changed (the page of a document tile picked in its head): the layout keeps it; undoable.
      setTileRef(id, ref) {
        const b = boards.get(space);
        if (!b || !ref || typeof ref !== 'object') return false;
        const l = JSON.parse(JSON.stringify(b.store.layout));
        const t = l.tiles.find((x) => x.id === id);
        if (!t) return false;
        t.ref = Object.assign({}, t.ref || {}, ref);
        return record(space, l, 'Picked a page', 0);
      },
      // A chat of a chat tile takes another key in place (a letter pulled out of News opened when seen: its chat takes the
      // letter's place, wc-board-chat.js letterTile). Written past `record`: no step of undo — undo of the pull takes the
      // tile away all the same.
      // label — a change a person made by it (a new chat with an agent in the tile of its chat): a step of undo.
      rekeyChat(id, fromKey, ref, label) {
        const b = boards.get(space);
        const r = LB.chatRef(ref);
        if (!b || !r) return false;
        const l = JSON.parse(JSON.stringify(b.store.layout));
        const t = l.tiles.find((x) => x.id === id);
        if (!t || !Array.isArray(t.chats)) return false;
        const i = t.chats.findIndex((c) => LB.refKey(c) === fromKey);
        if (i < 0) return false;
        if (t.chats.some((c) => LB.refKey(c) === LB.refKey(r))) t.chats.splice(i, 1); else t.chats[i] = r;
        if (!t.chats.length) return false;
        return label ? record(space, l, label, 0) : b.store.change(l, 'Opened', 0);
      },
      // The chat the corner of Lex shows (wc-board-chat.js): a new chat got its key (`ref`, no step of undo — what was done is
      // a message), or the pencil «New chat» left it with a new chat (`ref` null, label — a step of undo: ⌘Z gives the
      // conversation back to the corner). The conversation itself stays in the history of Lex either way.
      setCornerChat(id, ref, label) {
        const b = boards.get(space);
        if (!b) return false;
        const l = JSON.parse(JSON.stringify(b.store.layout));
        const t = id === LB.CORNER ? l.lex : null;
        if (!t || typeof t !== 'object') return false;
        const r = ref ? LB.chatRef(ref) : null;
        if (ref && !r) return false;
        if (LB.refKey(t.chat) === LB.refKey(r) && (!r || (t.chat && t.chat.title === r.title))) return true;
        if (r) t.chat = r; else delete t.chat;
        return label ? record(space, l, label, 0) : b.store.change(l, 'Opened', 0);
      },
      // The name of a chat of a chat tile, once known (a tile put before its list was read kept «Chat»): written once, no
      // step of undo; a chat that has a name of its own keeps it.
      retitleChat(id, key, title) {
        const b = boards.get(space);
        const name = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (!b || !boardOn() || !name || name === 'Chat') return false;
        const l = JSON.parse(JSON.stringify(b.store.layout));
        const t = l.tiles.find((x) => x.id === id);
        const c = t && Array.isArray(t.chats) ? t.chats.find((x) => LB.refKey(x) === key) : null;
        if (!c || (c.title && c.title !== 'Chat')) return false;
        c.title = name;
        return b.store.change(l, 'Opened', 0);
      },
      // The path of a unit «list + open» (wc-board-unit.js): kept in its tile, read again after a reload. A press writes it;
      // it is no step of undo (⌘Z and ⋯ take back what was done to the board, not where Gennady looked).
      // A press stands on the screen at once (the unit keeps its own path from the press on, wc-board-unit.js); the layout
      // of the account gets it when the window goes to the background or away (pathsLater): a switch of a chat is no change
      // of the board. Before 04.12.2026 every switch wrote the whole layout (lex_home_layout_put) and its signal
      // home_layout woke every device and window of the account — up to 7 writes a press on Gennady's board.
      setTilePath(id, path) {
        const b = boards.get(space);
        if (!b || !LB.cleanPath) return false;
        const t = b.store.layout.tiles.find((x) => x.id === id);
        if (!t) return false;
        const p = LB.cleanPath(path);
        if (!pathsLater.has(space)) pathsLater.set(space, new Map());
        pathsLater.get(space).set(id, p);
        return true;
      },
      // The paths pressed since the last write, written now (one change of each layout).
      writePaths,
      // The widths Gennady set by the borders of the columns of a tile (webchat/wc-board-nav.js, «Границы колонок»): kept in
      // the tile (`split`: the kind of a column → px), read again after a reload; one drag — one step of undo.
      // split — the whole new set (null — every column at its default).
      setTileSplit(id, split) {
        const b = boards.get(space);
        if (!b) return false;
        const l = JSON.parse(JSON.stringify(b.store.layout));
        const t = l.tiles.find((x) => x.id === id);
        if (!t) return false;
        const v = LB.cleanSplit(split);
        if (JSON.stringify(t.split || null) === JSON.stringify(v)) return true;
        if (v) t.split = v; else delete t.split;
        return record(space, l, 'Column width', 0);
      },
      // The list of a unit hidden (Gennady 04.12.2026, В7.120, as the sidebar of Notion): the open thing takes the whole
      // tile. Kept in the tile (`hide`), read again after a reload; one step of undo, no version of the layout (as `split`).
      setTileHide(id, on) {
        const b = boards.get(space);
        if (!b) return false;
        const l = JSON.parse(JSON.stringify(b.store.layout));
        const t = l.tiles.find((x) => x.id === id);
        if (!t) return false;
        if (!!t.hide === !!on) return true;
        if (on) t.hide = true; else delete t.hide;
        return record(space, l, on ? 'Hide list' : 'Show list', 0);
      },
      placeNew,
      restoreMain,
      // The board of the space on the screen is drawn and its layout known (nothing may be put before: it would be written
      // over the layout of the account), and no hand holds a tile.
      get ready() { const b = boards.get(space); return !!(boardOn() && b && b.store.ready && !b.engine.busy); },
      // The layout of that space is known (what is kept of its tiles may be put back, webchat/wc-board-kept.js).
      knows(sp) { const b = boards.get(sp); return !!(b && b.store.ready); },
      // The layout of that space read, if it is not yet (a thing from outside goes there: its board is known before the
      // screen changes, wc-app.js showThing). → a promise: true — known.
      knowSpace(sp) {
        const b = sp ? boardOf(sp) : null;
        if (!b) return Promise.resolve(false);
        if (b.store.ready) return Promise.resolve(true);
        return Promise.resolve(b.store.load()).then(() => !!b.store.ready, () => false);
      },
      // A tile of the space on the screen brought into view and lit (lex-board.js light); another one on the whole board
      // goes back to its cells first.
      light(id) {
        const b = boards.get(space);
        if (!b || !boardOn() || !LB.blockOf(b.store.layout, id)) return false;
        if (b.engine.focused && b.engine.focused !== id) b.engine.unfocus();
        b.engine.light(id);
        return true;
      },
      // «Open as a block» (wave 4): the thing a row or a head carries, as a tile of its own beside its tile.
      openAsBlock(fromId, pull) { return placeBeside(space, fromId, pull); },
      // The items «Open as a block» for a node of the board on the screen (the common menu of a chat asks, lex-chat-menu.js).
      pullItems(node) { const b = boards.get(space); return b && boardOn() && b.engine.pullItems ? b.engine.pullItems(node) : []; },
      // The blocks of the space on the screen («Add block» marks what stands here already).
      tiles() { const b = boards.get(space); return b ? b.store.layout.tiles.map((x) => JSON.parse(JSON.stringify(x))) : []; },
      // The active tile (lex-board.js activate, «Плитка без меню ⋯»): a press told by a live chat of the space on the screen
      // (id — its tile; null — a press in its field); removeActive() — Delete or Backspace: the active tile off the board,
      // one step of undo (⌘Z brings it back to the same cells at the same size), the keys back to the board.
      activate(id) { const b = boards.get(space); return !!(b && boardOn() && b.engine.activate(id || null)); },
      get active() { const b = boards.get(space); return b && boardOn() ? b.engine.active : null; },
      removeActive() {
        const b = boards.get(space);
        const id = b && boardOn() && !b.engine.busy ? b.engine.active : null;
        const t = id ? LB.blockOf(b.store.layout, id) : null;
        if (!t || LB.isFixed(t)) return false;
        const n = edit(b, (l, cols, hide) => LB.remove(l, id, hide, cols));
        if (!n || !record(space, n, 'Removed a block', -1)) return false;
        b.engine.keysHome();
        return true;
      },
      carry(e, spec) { const b = boards.get(space); return !!(b && boardOn() && b.engine.carry(e, spec)); },
      get focused() { const b = boards.get(space); return b ? b.engine.focused : null; },
      get busy() { const b = boards.get(space); return !!(b && b.engine.busy); },
      // ── the spaces (zahod 4) ──
      get space() { return space; },
      get spaceName() { return (deps.nameOf && deps.nameOf(space)) || 'Lex'; },
      // Another space on the screen: the layout of the one left stops being watched, the new one's is read.
      setSpace(id) {
        const next = id && (!deps.nameOf || deps.nameOf(id)) ? String(id) : 'today';
        if (next === space) return false;
        if (pathsLater.size) writePaths();
        const was = boards.get(space);
        if (was) { was.engine.unfocus(); was.engine.activate(null); if (layoutWatched) was.store.unwatch(); }
        layoutWatched = false;
        space = next;
        if (active && layout === 'board') watchLayout(true);
        paint();
        if (active && layout === 'board' && boardNow() && boardNow().store.ready) readSide();
        return true;
      },
      carryTo,
      remember,
      dropTiles,
      sweep,
      // A list tile («Messengers», «Pinned», «Agent chats», «Chats», a folder): its row opens a chat inside it.
      // «Your move» too: the chat of a person waiting stands in it.
      isList(id) { return LISTS.has(id) || LB.kindOf(id) === 'folder' || id === 'waiting'; },
      // The list pane of a wide list block whose chat is open (wc-board-chat.js draws the chat beside it), or null.
      paneOf(id, dims, block) {
        const kind = LB.kindOf(id) === 'folder' ? 'folder' : id;
        if ((!LISTS.has(id) && kind !== 'folder') || !deps.lists || !deps.lists.wide(kind, dims)) return null;
        return deps.lists.pane(kind, id, dims, { picked: pickedFor(id), ref: block && block.ref });
      },
      get layout() { return layout; },
      // A chat dropped onto the board from outside it (a row of the panel «Chats»): a chat tile of its own where it fell.
      dropChat(ref, x, y) {
        const b = boards.get(space);
        const block = b && boardOn() ? LB.chatBlock([ref]) : null;
        return !!(block && b.engine.dropAt(block, x, y));
      },
      // «Add block»: a tile as it would stand, the cell of the board on the screen, a block of this space shown.
      previewOf,
      // The sizes a block may take: every allowed one of the screen, any block any of them.
      sizesFor() { return LB.SIZES.map((z) => [z.w, z.h]); },
      // The cell of the board on the screen (its pixels).
      cell() { const b = boards.get(space); const el = b && b.engine.el.querySelector('.lex-board-scroll'); const m = el && el.clientWidth ? LB.metrics(el.clientWidth, el.clientHeight) : LB.metrics(); return { cw: m.cw, rh: m.rh }; },
      showTile(id) { const b = boards.get(space); if (!b || !boardOn()) return false; const has = !!LB.blockOf(b.store.layout, id); if (has && b.engine.light) b.engine.light(id); return has; },
      // Read at the start, so that the first showing of the main page has the blocks.
      warm() { return reload().catch((e) => console.warn('[today] warm:', e && e.message)); },
      // A chat read in this window (its own «seen», 02.12.2026): its line waiting for Gennady is not bold any more, at
      // once — the echo of that write wakes no read of the blocks (wc-app.js, «Своё эхо»).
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

  global.LexToday = { create, dayEvents, dayAll, dayWords, moscowDay, merge, EVENTS, SPACE_DEFS, KNOWN };
})(typeof window !== 'undefined' ? window : globalThis);
