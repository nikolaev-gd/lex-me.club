// lex-flow.js — «Flow», the one list of every chat, on the page and in the Mac app (28.11.2026, iteration 3 of
// docs/archive/PLAN-HOME-TODAY-FLOW.md; docs/spec/20-chat.md, «Поток»; ios/Lex/STANDARD.md В7.90). The chats of the people
// (Profi.ru and the folders), «New orders», «Агент Профи», «Questions», the task chats of the agents and the chats of Lex
// stand in one list by time, the pinned ones first. The part is mounted in one of three places (`mount`):
//   · the drawer (#wc-sidebar of a narrow window, or of any window of an account with no sections of people) — the whole
//     list, «All», with the row «Calendar» (lex_flow p_calendar, 10.12.2026) and ⋯ on every row;
//   · the sidebar of a wide window (mount's `scroller`) — the same rows as the drawer under the words All · People · <his
//     tabs>, as over the list of the iPhone (Gennady 01.01.2027: «вкладки, как на телефоне, прямо такие же»; В7.152): the
//     words stay at its top while the chats go under them, a word pressed shows its list from its first row;
//   · the column 300 right of the rail of a wide window (the window of the list of chats) — under the chips All · People ·
//     <the sections of the people with a tab, named and ordered by the server: Clients, Kolya> (Gennady 14 and 15.12.2026,
//     as the iPhone's People; docs/spec/20-chat.md «Главная на компьютере»): «All» — every chat; «People» — the chats of
//     the people only (kind 'person'); a section — its people. No chip «Lex». A section without a tab (Other) has its chats
//     in «All» and «People» only.
// One order in every place, the iPhone's too (docs/spec/20-chat.md, «Порядок All»; Gennady 29.12.2026: «числа сверху → потом
// точки → потом остальное»): what waits first (`arrange`) — pinned, numbers, yellow dots, blue dots, at work, the rest by time,
// each row with its mark (`allMark`). A list that opens takes its order when it opens (`freeze`: a chat read meanwhile keeps
// its place); the sidebar of a wide window never opens — it stands: there a row goes down as soon as it is read, here or on the
// iPhone, but not the one of the chat open beside it (`rolling`).
// It replaced the main page of the people (lex-people.js, 19.11–28.11.2026): its tabs are the chips, its list is this list.
//
// The data is one read of the server, `lex_flow` (supabase/migrations/flow_feed.sql), with the filter 'all': the chips cut
// it on the device (`filters` of a row), so a chip changes nothing on the server. The first portion carries every row
// that is not a chat of Lex and the first portion of the chats of Lex; the next portions (by `cursor`, while scrolling)
// carry only chats of Lex. The rule of the portions (the contract of iteration 3): while there is a cursor, «All» and
// «Lex» show only the rows at or above the last chat of Lex loaded (its time) and the pinned ones, so no row ever comes in
// above one already on the screen; the chips with no chats of Lex show everything at once; a row with no time goes last.
// A read again (a signal) reads as many portions as were loaded, so the list does not shrink under the person.
// The copy this device kept of the first portion draws the first frame (lex-reads.js, `lex_flow`); a read that failed
// says nothing on the screen and is tried again by the ladder of the sections (LexSection.AGAIN_MS), the copy stays, no
// red line (Gennady, 20.11.2026). The list follows the signals profi, folders, unread, chats and agent_screen while it is
// on the screen.
//
// A row is drawn by the part that draws it elsewhere, with its menu: a chat of a person — its section's line
// (lex-profi.js, lex-folders.js `line`), a task chat — the line of the folder of the agents (wc-agents.js `line`), a chat
// of Lex — the line of the conversations (wc-sidebar.js createRows, look 'flow'); «New orders», «Агент Профи» and
// «Questions» and «Calendar» — the lines below (LexSection.row); «New orders» and «Calendar» have ⋯ with Mark as read or
// Mark as unread only (chat_act). What a row that is not a person's says — the topic on top, «<who>: <the last words>» under it — is
// the server's one rule (`topic`, `who`, `words`; flow_row_words.sql), so the Mac and the iPhone say the same of one chat.
// The numbers on the chips are the device's: how many chats of people of the chip have
// something unread now (LexSection.unread: one per chat, as the tabs counted; «All» counts its people) (В7.48).
// The row «Archived» opens the archive of the chip in the same place (lex_flow_archived: the people in the column; the
// people, the chats of Lex, the task chats in the drawer), the arrow of the head brings the list back.
//
// create(deps) — deps:
//   read(name, args, show)   the window's way of reading, the copy first (lex-reads.js)
//   rpc(name, args)          a read with no copy: the next portions, the archive
//   signals                  the channel of the database's signals (lex-account-events.js)
//   tabs(o)                  the common tabs (WcUI.tabs, В7.27): the chips
//   wordRow(o)               the words of the sidebar: the common row of tabs (WcTabRow.create, look 'words') — o: { onSelect,
//                            onAgain, onMenu(id, at), onMove(id, after) } → { el, update(items, selected, live), busy }
//   tabMenu(id, at)          the menu of a word (id — a tab of the account's row, or 'all'); moveTab(id, after) — its new place
//   live(id)                 the live section of a chip ('profi', 'folder:kolya'), built, or null
//   lexRows(ctx)             the lines of the conversations (WcSidebar.createRows): { row(item) }
//   lexHooks                 what a line of a conversation does: { onOpen, onAct, onDelete, onRename }
//   itemOf(chat, archived)   a row of list_chats as the line of a conversation takes it (WcHistory.itemOf)
//   agentLine(c, o)          the line of a task chat (wc-agents.js line), or null without the section Agents
//   showFeed(order)          the chat of new orders, at that order or at its top
//   showBot()                the bot's service chat
//   openQuestions()          the feed of questions
//   openCalendar(open)       the row «Calendar» pressed: the calendar on the day of its last event (open — what the banner
//                            of that event carries; null — today), the row read at once
//   markRead(key, act)       Mark as read ('read') or Mark as unread ('unread') of the rows «Calendar» and «New orders»
//   messengers(v, fresh)     the field `messengers` of every first portion (own_folders.sql; absent — an older server);
//                            fresh — the server's answer, not the copy of this device
//   openAgent(agent, chatKey)  a task chat of an agent, beside the list
//   onNew()                  the pencil of the head, the tile «New chat»
//   onToday()                the tile «Today» (the drawer)
//   gear()                   the gear of Profi.ru in the head, on the chip of Profi.ru
//   more(anchor, items)      the column's head is the thin bar (zahod 1 of docs/archive/PLAN-HOME-BLOCKS.md): ⋯ in place of the
//                            pencil and the gear, its menu is these items and what the page adds (the sidebar's pin)
//   fillTitles(items)        the conversations with no name yet: the server is asked to name them
//   notify(text)             a failure the person has to see
// create(deps) gives: el, mount(host, place), setSections(list), select(id), toAll(), setActive(on), repaintChips(),
// warm(), reload(), pick(key), titles(map), line(c), agentLine(r), rowOf(r), rowFor(key), nameOf(key), onRows(fn), chips, hasPeople,
// selected, archiveOpen, closeArchive(),
// isPeople, feed — the one read of lex_flow on the page, shared with the lists of the board, the list «Chats»
// (wc-messenger.js) and the block «Notifications» of Today: feed.want(who, on), feed.answer, feed.onAnswer(fn),
// feed.marked() (the rows with a number or a dot, in the order of the feed), feed.line(r) (a row as the drawer draws it,
// with ⋯). The part draws its own list only while it is on the screen; an answer that came while it was off is drawn
// when it comes on.
(function (global) {
  'use strict';

  // What broke while the list went on tells its place (lex-busy.js fault, a row of the base with no words of a chat): a row
  // that is not drawn is a chat missing from the list, and only the console of that device knew it.
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault(place, err, code); };

  const ALL = 'all';
  // The chip «Waiting» of before (14–15.12.2026): gone, its rows and marks are All's; a chip kept from then is «All».
  const WAITING = 'waiting';
  const LEX = 'lex';
  // The column's word «People» (Gennady 14.12.2026): the chats of the people of every section — what «All» was before «All»
  // took every chat. Its rows are those of the server's filter 'all' (no filter of its own on the server).
  const PEOPLE = 'people';
  const EVENTS = ['profi', 'folders', 'unread', 'chats', 'agent_screen'];
  // The one key of the calendar in the numbers (lex_unread: a number in `chats`, or a dot in `lex`) and in the feed.
  const CALENDAR_KEY = '__lex_calendar__';
  const ORDERS_KEY = '__lex_profi_orders__';
  // The feed asks for the row «Calendar» (lex_flow, lex_flow_changes p_calendar: an older build never gets it).
  const READ = { p_filter: ALL, p_calendar: true };
  const BACK = ['M15 5l-7 7 7 7'];
  const GEAR = ['M10.08 4.34 L11.01 2.45 L12.99 2.45 L13.92 4.34 L16.06 5.22 L18.05 4.55 L19.45 5.95 L18.78 7.94 L19.66 10.08 L21.55 11.01 L21.55 12.99 L19.66 13.92 L18.78 16.06 L19.45 18.05 L18.05 19.45 L16.06 18.78 L13.92 19.66 L12.99 21.55 L11.01 21.55 L10.08 19.66 L7.94 18.78 L5.95 19.45 L4.55 18.05 L5.22 16.06 L4.34 13.92 L2.45 12.99 L2.45 11.01 L4.34 10.08 L5.22 7.94 L4.55 5.95 L5.95 4.55 L7.94 5.22 Z', 'M8.9 12a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0'];

  // The device kept the tab pressed until 20.11.2026; it is not read any more, and the key goes at the start.
  try { global.localStorage && global.localStorage.removeItem('lex.peopleTab'); } catch (_) { /* nothing kept */ }

  const isPeopleSection = (id) => id === 'profi' || String(id || '').startsWith('folder:');
  const ms = (at) => (at ? Date.parse(at) : NaN);
  const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const textOf = (v) => { try { return JSON.stringify(v); } catch (_) { return null; } };
  const valid = (v) => !!v && typeof v === 'object' && Array.isArray(v.rows);

  // Every row, the portions merged: a chat of Lex that moved between two portions comes once; pinned first, then by time
  // (no time last), then the order the server gave.
  function merge(first, more) {
    const seen = new Set();
    const out = [];
    for (const r of [...((first && first.rows) || []), ...(more || [])]) {
      if (!r || typeof r !== 'object' || !r.key || seen.has(`${r.kind}|${r.key}`)) continue;
      seen.add(`${r.kind}|${r.key}`);
      out.push(r);
    }
    return out.map((r, i) => ({ r, i })).sort((a, b) => {
      const p = (b.r.pinned ? 1 : 0) - (a.r.pinned ? 1 : 0);
      if (p) return p;
      const x = ms(a.r.at);
      const y = ms(b.r.at);
      const xn = Number.isNaN(x);
      const yn = Number.isNaN(y);
      if (xn !== yn) return xn ? 1 : -1;
      if (!xn && x !== y) return y - x;
      return a.i - b.i;
    }).map((x) => x.r);
  }
  const inFilter = (r, f) => Array.isArray(r.filters) && r.filters.includes(f);
  const isPerson = (r) => !!r && r.kind === 'person';
  // THE TABS OF THE ACCOUNT (Gennady 15.12.2026: a chat put into «Клиенты» on the page stood in no tab of the iPhone).
  // The chips after All · Waiting · People are the account's row of tabs — the row of «Messengers» (own_folders.sql,
  // `lex_messengers`, the field `messengers` of the first portion): his folders (`own:<n>`), the sections he keeps
  // (`tab:profi`, `tab:folder:<id>`), the messengers (telegram, whatsapp, max, profi), in his order, by his names. The chip
  // of a section keeps the section's id (`profi`, `folder:kolya`: the server's filter of the row); his folder and a
  // messenger are chips of their own ids. A chat stands in a tab by one rule, the rule of the blocks of the board
  // (webchat/wc-messenger.js rowsOf) and of the iPhone (`FlowStore.tabsOf`): his folder — its keys (the key of the row of
  // lex_flow: chatKey, 'profi:<order>'), a section — the server's filter, a messenger — the channel of the chat (Profi.ru by
  // its source: the filter `profi` of the server). What a person's row stands in besides the server's filters is laid into
  // its `filters`, so the chips, their numbers and the lists read them as they read the rest. A server before the row (no
  // `messengers`) — the chips of the sections, as before.
  const CHANNELS = ['telegram', 'whatsapp', 'max'];
  const memberKey = (r) => { const l = r && r.line; return !l ? '' : l.source === 'profi' || l.order ? `profi:${l.order}` : String(l.chatKey || ''); };
  const channelOf = (r) => { const l = r && r.line; return !l ? '' : l.source === 'profi' || l.order ? 'profi' : String(l.channel || '').toLowerCase(); };
  // The id of the chip of a tab of the row: a section by its own id, the rest by theirs.
  const chipOf = (id) => (String(id).startsWith('tab:') ? String(id).slice(4) : String(id));
  // The chips a row stands in besides the server's filters (tabs = { row: [{ id }], keysOf(id) → Set | null }).
  function tabsOf(r, tabs) {
    if (!isPerson(r) || !tabs || !Array.isArray(tabs.row)) return [];
    return tabs.row.map((t) => String(t.id)).filter((id) => {
      if (id.startsWith('own:')) { const k = tabs.keysOf ? tabs.keysOf(id) : null; return !!k && k.has(memberKey(r)); }
      return CHANNELS.includes(id) && channelOf(r) === id;
    });
  }
  // The rows with the tabs of the account laid into their filters (the server's own kept in `served`).
  function withTabs(rows, tabs) {
    if (!tabs) return rows;
    return rows.map((r) => {
      if (!isPerson(r)) return r;
      const served = Array.isArray(r.served) ? r.served : (Array.isArray(r.filters) ? r.filters : []);
      return Object.assign({}, r, { served, filters: served.concat(tabsOf(r, tabs)) });
    });
  }
  // The rule of the tabs, for its check (dev-tools/test-lex-flow.mjs) — a global of its own, beside LexFlow.
  global.LexFlowTabs = { tabsOf, withTabs, chipOf };
  // The rows a chip shows now (the rule of the portions above). people — the column, the main page People: the chats of
  // the people of the chip, all at once (the portions carry chats of Lex only, which it never shows).
  // keep(r) — a row «All» keeps past the edge of the portions, as a pinned one: a row that waits (a tier under the rest).
  // The edge is the last chat of Lex the portions brought: a chat the server holds in the first answer for its mark
  // (`held`, badge_rows_in_all.sql — older than the portion) does not move it.
  function shown(rows, f, cursor, people, keep) {
    if (people) return rows.filter((r) => isPerson(r) && inFilter(r, f === PEOPLE ? ALL : f));
    const mine = rows.filter((r) => inFilter(r, f));
    if (!cursor || (f !== ALL && f !== LEX)) return mine;
    const lex = rows.filter((r) => r.kind === 'lex' && !r.pinned && !r.held).map((r) => ms(r.at)).filter((x) => !Number.isNaN(x));
    const edge = lex.length ? Math.min(...lex) : -Infinity;
    // only the chats of Lex come by portions: every other chat came in the first one and stands always (Gennady
    // 15.12.2026, 22:10: «В All должно быть всё»)
    return mine.filter((r) => r.kind !== 'lex' || r.pinned || (keep && keep(r)) || ms(r.at) >= edge);
  }
  // Something unread in a row now: the live numbers (LexSection.unread), the row's own until they came.
  function unreadOf(r) {
    const u = (global.LexSection && global.LexSection.unread()) || {};
    const known = Object.keys(u.chats || {}).length + Object.keys(u.orders || {}).length > 0;
    let n = null;
    if (r.kind === 'person' && r.line) {
      n = r.line.source === 'profi' ? (u.orders || {})[r.line.order] : (u.chats || {})[r.line.chatKey];
    } else if (r.kind === 'orders') n = (u.chats || {}).__lex_profi_orders__;
    else if (r.kind === 'bot') n = (u.chats || {}).__lex_profi_bot__;
    if (!known) n = r.unread;
    return Math.max(0, Math.floor(Number(n) || 0));
  }
  // The number of a chip (В7.48: a number only where people write): how many of its chats of people have something
  // unread. The chips stand over the people only (the column).
  // The number of a word: how many of its chats of people show a number in «All» (`allMark` with the icon's shares, bc) —
  // the count the rows show, so a row with «1» never stands under a word with none (16.12.2026, the simulator of train 3:
  // a chat read while the model's answer in it stayed unread kept its share of the icon — «1» on the row, none on the
  // word). FlowRules.swift `chipCount` — the same.
  function chipCount(rows, f, bc) {
    if (f === LEX || f === WAITING) return 0;
    const g = f === PEOPLE ? ALL : f;
    return rows.filter((r) => isPerson(r) && inFilter(r, g) && allMark(r, bc) === 'number').length;
  }
  // The key a row's number and dot stand under (lex_unread `chats`, `lex`): a person's chat, else the row's own key.
  const markKeyOf = (r) => (isPerson(r) && r.line && r.line.chatKey ? String(r.line.chatKey) : String(r.key));
  // A row with a mark now — a yellow number or a dot (the block «Notifications» of Today, contract §6).
  function marked(r) {
    const S = global.LexSection;
    if (!S || !r || r.archived) return false;
    if (r.kind === 'questions') return unreadOfSection('questions') > 0;
    const k = markKeyOf(r);
    if (isPerson(r) && r.line && r.line.source === 'profi' && unreadOf(r) > 0) return true;
    return (S.chatUnread ? S.chatUnread(k) > 0 : false) || (S.lexLast ? S.lexLast(k) : false);
  }
  // The yellow number of a row now (0 — none, or a dot): the sum of them over the rows is the number on the icon.
  function numberOf(r) {
    const S = global.LexSection;
    if (!S || !r || r.archived || r.kind === 'questions') return 0;
    const k = markKeyOf(r);
    // the last unread word is Lex's: the blue dot, no number — a client of Profi.ru as any person (status_dot_lex_last.sql,
    // Gennady 05.12.2026 «ответила моделька — точечка»; FlowRules.swift `ownNumber`)
    if (S.lexLast && S.lexLast(k)) return 0;
    if (isPerson(r) && r.line && r.line.source === 'profi') return unreadOf(r);
    return S.chatUnread ? S.chatUnread(k) : 0;
  }
  // A row's share of the number on the icon (lex_unread `badge_chats`: only what came as a notification), the yellow number
  // of the row in the block «Notifications» (Gennady 12.12.2026); null — a server before the shares. «New orders» carries
  // the units of its orders (`__lex_profi_order_<order>__`), «Questions» the chat of the questions.
  const ORDER_UNIT = '__lex_profi_order_';
  function shareOf(r, bc) {
    if (!bc || !r || r.archived) return bc ? 0 : null;
    const at = (k) => Math.max(0, Math.floor(Number(bc[k]) || 0));
    if (r.kind === 'orders') return Object.keys(bc).reduce((n, k) => n + (k.startsWith(ORDER_UNIT) ? at(k) : 0), at(ORDERS_KEY));
    if (r.kind === 'questions') return at('__lex_em_question__');
    return at(markKeyOf(r));
  }
  // The number a row with a share of the icon shows (Gennady 28.12.2026: the icon says how many chats, «когда уже заходишь в
  // интерфейс, там уже видно» how many messages in each): its messages, not its share — a share is one (icon_counts_chats.sql).
  // FlowRules.swift `shownOf` — the same.
  function shownOf(r, bc) {
    const share = shareOf(r, bc) || 0;
    const S = global.LexSection;
    if (!share || !S || !S.chatUnread) return share;
    return Math.max(share, Number(S.chatUnread(r.kind === 'questions' ? '__lex_em_question__' : markKeyOf(r))) || 0);
  }
  const sharesNow = () => (global.LexSection && global.LexSection.iconShares ? global.LexSection.iconShares() : null);
  const unreadOfSection = (id) => {
    const u = (global.LexSection && global.LexSection.unread()) || {};
    return Math.max(0, Math.floor(Number((u.sections || {})[id]) || 0));
  };
  // The one rule of the marks (Gennady 15.12.2026, 17:25 and 17:45; docs/spec/20-chat.md «Порядок All»; FlowRules.swift
  // `allMark`): a mark is news, and an opened chat takes it at once.
  //   'number'  — a share of the number on the icon (badge_chats), on a row of any kind, a chat of Lex too; else the
  //               unread of the people (a person's chat, New orders, Агент Профи, the calendar);
  //   'waiting' — the yellow dot: a task chat of an agent where Claude Code waits for his word, while that word is unread; «Ждёт
  //               тебя» while a question there is unread;
  //   'working' — the grey dot: only while a model works in the chat (an agent's task, an answer of Lex being written);
  //   'done'    — the blue dot: only a word of a model he has not read (an agent's, an answer of Lex, Lex's word in a
  //               person's chat);
  //   'none'    — nothing: a person's chat read (answered or not), a quiet event of the calendar, the queue.
  // null — an archived row: its own marks.
  function allMark(r, bc) {
    if (!r || r.archived) return null;
    const S = global.LexSection;
    const k = markKeyOf(r);
    const share = marked(r) ? shareOf(r, bc) || 0 : 0;
    const own = r.kind === 'person' || r.kind === 'orders' || r.kind === 'bot' || r.kind === 'calendar' ? numberOf(r) : 0;
    if (Math.max(share, own) > 0) return 'number';
    const unread = marked(r);
    const live = !!(S && S.isLive && S.isLive(k));
    if (r.kind === 'agent') return (S && S.chatDot && S.chatDot({ chat: k, state: r.agent && r.agent.state, unread, agent: true })) || 'none';
    if (r.kind === 'lex') return live ? 'working' : unread ? 'done' : 'none';
    // «Ждёт тебя» is what waits for him by its name: yellow, as its place over the list and its entry (Gennady 29.12.2026: «числа
    // → ждёт тебя, жёлтые → готово, синие»); an unread one — a question he has seen gives the list no mark
    if (r.kind === 'questions') return unread ? 'waiting' : 'none';
    if (r.kind === 'person') return S && S.lexLast && S.lexLast(k) ? 'done' : live ? 'working' : 'none';
    return 'none';
  }
  // The mark of a row in the block «Notifications» (Gennady 14.12.2026): the marks of «All» that are news — a number, a
  // yellow dot, a blue dot; null — not in the block.
  function noticeOf(r, bc) {
    const m = allMark(r, bc);
    return m === 'number' || m === 'waiting' || m === 'done' ? m : null;
  }
  // ── «All»: what waits first (Gennady 15.12.2026; docs/spec/20-chat.md «Порядок All»; FlowRules.swift `tier`, `arrange`) ──
  // The tiers (Gennady 29.12.2026: «числа сверху → потом точки → потом остальное»): pinned, a number, a yellow dot, a blue dot,
  // at work (the grey dot), the rest by the last activity. (15.12–29.12.2026 the ones at work stood first.)
  // late — a row a later portion brought (a chat of Lex older than the rows on the screen): under them all until the next
  // opening seats it; a portion never puts a row in the middle of the list.
  const TIER = { pinned: -2, number: 0, waiting: 1, done: 2, working: 3, rest: 4, late: 5 };
  // A muted chat: its marks show, they do not lift it (the coordinator's decision 15.12.2026, as Element and Mattermost).
  function mutedRow(r) {
    if (!r) return false;
    if (isPerson(r) && r.line && r.line.muted) return true;
    const S = global.LexSection;
    return !!(S && S.isMuted && S.isMuted(markKeyOf(r)));
  }
  // The tier of a row: pinned first whatever it shows; a muted or archived row with the rest; then its mark — a number stays a
  // number while Lex writes in that chat; then the work; no mark — the rest.
  function tierOf(r, mark) {
    if (r.pinned) return TIER.pinned;
    if (r.archived || mutedRow(r)) return TIER.rest;
    if (mark === 'number' || mark === 'waiting' || mark === 'done') return TIER[mark];
    return workingRow(r) ? TIER.working : TIER.rest;
  }
  // A model or an agent works in the chat now — an agent's task at work, or Lex writing an answer in a chat of Lex, of an
  // agent or of a person (the grey dot) — whatever mark the row shows (FlowRules.swift `working`).
  function workingRow(r) {
    const S = global.LexSection;
    if (S && S.isLive && S.isLive(markKeyOf(r))) return true;
    // the server's «working» of an agent's task counts while the chat moved lately: a task that died mid-work stays
    // «working» for days and must not hold the top (FlowRules.swift `workingFresh`)
    return r.kind === 'agent' && !!r.agent && r.agent.state === 'working' && Date.now() - ms(r.at) < WORKING_FRESH_MS;
  }
  const WORKING_FRESH_MS = 2 * 3600 * 1000;
  const idOf = (r) => `${r.kind}|${r.key}`;
  // «All» in its order: by the tier the row had when the list opened (seats: id → { tier, at }), unless its time moved since
  // (new activity) or it is new — then its live one; a row that came up live (Mark as unread) goes up. Inside a tier the
  // order of `rows` (pinned, then by time — `merge`).
  function arrange(rows, seats, tier) {
    return rows.map((r, i) => {
      const live = tier(r);
      // a pinned seat holds nothing: a row unpinned since the opening leaves the pinned ones at once, as a row pinned comes
      // up at once (19.12.2026, «every item does what it says»: Unpin left the row among the pinned until the next opening)
      const s0 = seats && live !== TIER.pinned ? seats.get(idOf(r)) : null;
      const s = s0 && s0.tier !== TIER.pinned ? s0 : null;
      const t = s && s.at === (r.at || null) ? Math.min(s.tier, live) : live;
      return { r, i, t };
    }).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.r);
  }

  // A row a later portion brought and no list seen from its top has seated (seats: id → { tier, at }; opening — the ids of the
  // first portion): it stands under the rest (TIER.late). FlowRules.swift `late`.
  const isLate = (r, seats, opening) => !r.pinned && !opening.has(idOf(r)) && !(seats && seats.has(idOf(r)));
  // The seats of the rows as they are now. A list seen from its top seats every row; a list that stands where it was left
  // (stands — { seats, opening } before) leaves the late rows without one (30.12.2026). FlowRules.swift `seated`.
  function seated(rows, tier, stands) {
    return new Map(rows.filter((r) => !stands || !isLate(r, stands.seats, stands.opening)).map((r) => [idOf(r), { tier: tier(r), at: r.at || null }]));
  }

  // Where a list stood: the rows on the screen then, the first one first, each with how far under the top of the list it stood
  // (seen: [{ key, y }]). The row to stand by in the list as it is now (keys, row by row) → { i, y }, or null — none of them is
  // there: the first of them that still stands where it stood among the others. A row that went elsewhere (read, a new message)
  // is passed over. The rule of the iPhone's lists, one for one (Parts/RowPlace.swift, LexRowPlace.anchor).
  const NEAR = 3;   // how many places a row may have moved among the rows of the screen and still be one of them
  function anchor(seen, keys) {
    const at = new Map(keys.map((k, i) => [k, i]));
    const there = (seen || []).map((r, k) => ({ k, i: at.get(r.key), y: r.y })).filter((r) => r.i != null);
    if (!there.length) return null;
    const count = new Map();
    for (const r of there) count.set(r.i - r.k, (count.get(r.i - r.k) || 0) + 1);
    const most = Math.max(...count.values());
    const home = there.find((r) => count.get(r.i - r.k) === most);
    const here = there.filter((r) => Math.abs(r.i - r.k - (home.i - home.k)) <= NEAR);
    const first = here.find((a, n) => here[n + 1] && here[n + 1].i > a.i && here[n + 1].i - a.i <= here[n + 1].k - a.k);
    const { i, y } = first || home;
    return { i, y };
  }

  // The seats of a list that stands and never opens — the sidebar of a wide window (Gennady 29.12.2026: a chat read goes down):
  // a row that rises, a new one, one with new activity takes its place at once; a row that goes down — read here, read on the
  // iPhone, its work done — goes after DROP_MS, so nothing leaves from under the press that read it; the row of the chat open
  // beside the list (`picked`, its key) stands until that chat is left; a hand on the list holds the going down for HAND_MS.
  // o: { seats (id → { tier, at }), drops (id → when first seen to go down; written here), picked, now, handAt } →
  // { seats, wait } — the new seats and in how many ms the next row is due to go (Infinity — none).
  const DROP_MS = 1500;
  const HAND_MS = 800;
  function roll(list, tier, o) {
    const next = new Map();
    let wait = Infinity;
    for (const r of list) {
      const id = idOf(r);
      const live = tier(r);
      const at = r.at || null;
      const s0 = o.seats ? o.seats.get(id) : null;
      if (!s0 || s0.at !== at || live <= s0.tier || s0.tier === TIER.pinned) { o.drops.delete(id); next.set(id, { tier: live, at }); continue; }
      // left a moment ago: it goes at the next drawing
      if (o.picked != null && String(r.key) === String(o.picked)) { o.drops.set(id, 0); next.set(id, s0); continue; }
      const first = o.drops.has(id) ? o.drops.get(id) : o.now;
      o.drops.set(id, first);
      const left = Math.max(first + DROP_MS, (o.handAt || 0) + HAND_MS) - o.now;
      if (left > 0) { next.set(id, s0); wait = Math.min(wait, left); } else { o.drops.delete(id); next.set(id, { tier: live, at }); }
    }
    return { seats: next, wait };
  }

  // What a row that is not a person's says: the topic, who spoke, the last words — the server's fields, or, of a server before
  // them (flow_row_words.sql), what the row had: its line on top, its name under it. `name` — the name of the row.
  const says = (r, name) => (r && typeof r.topic === 'string'
    ? { title: r.topic, who: r.who || '', sub: r.words || '' }
    : { title: oneLine(r && r.sub) || name, who: oneLine(r && r.sub) ? name : '', sub: '' });

  // The rows of the block «Notifications» of Today, in their order: the numbers first, then the yellow dots, then the
  // blue ones; inside each, the freshest first (a pin does not lift a row here), then the order of the feed.
  const RANK = { number: 0, waiting: 1, done: 2 };
  function notices(rows, bc, now) {
    return rows.map((r, i) => ({ r, i, n: noticeOf(r, bc, now) })).filter((x) => x.n).sort((a, b) => {
      const k = RANK[a.n] - RANK[b.n];
      if (k) return k;
      const x = ms(a.r.at);
      const y = ms(b.r.at);
      const xn = Number.isNaN(x);
      const yn = Number.isNaN(y);
      if (xn !== yn) return xn ? 1 : -1;
      if (!xn && x !== y) return y - x;
      return a.i - b.i;
    }).map((x) => x.r);
  }

  // A read younger than this stands for «read on coming on the screen».
  const FRESH_MS = 5000;

  function create(deps) {
    const S = global.LexSection;
    const make = (tag, cls, text) => S.make(tag, cls, text);
    const iconBtn = (paths, label, onClick) => {
      const b = S.button('lex-section-icon lex-flow-btn', null, onClick);
      b.appendChild(S.markSvg(paths, 20, 2));
      b.title = label;
      b.setAttribute('aria-label', label);
      return b;
    };

    // ── the frame: the head, the tiles of the drawer, the chips, the list ────────
    const el = make('div', 'lex-flow lex-section');
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', 'Flow');
    const head = make('div', 'lex-flow-head');
    const backBtn = iconBtn(BACK, 'Back to Flow', () => closeArchive());
    const title = make('h2', 'lex-flow-title', 'Flow');
    const gap = make('span', 'lex-flow-gap');
    const gearBtn = iconBtn(GEAR, 'Profi.ru settings', () => deps.gear && deps.gear());
    const newBtn = iconBtn(S.PAGE_MARKS.pencil, 'New chat', () => deps.onNew && deps.onNew());
    // ⋯ of the thin bar (the column of a wide window, deps.more): «New chat» and, on the chip of Profi.ru, its settings.
    const moreBtn = S.button('lex-section-icon lex-flow-btn lex-flow-more', null, () => {
      const items = [];
      if (!archiveOpen && deps.onNew) items.push({ label: 'New chat', icon: 'pencil', onSelect: () => deps.onNew() });
      if (!archiveOpen && selected === 'profi' && deps.gear) items.push({ label: 'Profi.ru settings', icon: 'gear', onSelect: () => deps.gear() });
      deps.more(moreBtn, items);
    });
    moreBtn.appendChild(S.markSvg(['M5 12h.01M12 12h.01M19 12h.01'], 20, 3.6));
    moreBtn.title = 'More';
    moreBtn.setAttribute('aria-label', 'More');
    moreBtn.setAttribute('aria-haspopup', 'menu');
    head.append(backBtn, title, gap, gearBtn, newBtn, moreBtn);
    const tiles = make('div', 'lex-flow-tiles');
    S.entries(tiles, [
      { id: 'today', title: 'Today', mark: S.PAGE_MARKS.today },
      { id: 'new', title: 'New chat', mark: S.PAGE_MARKS.pencil },
    ], (id) => (id === 'today' ? deps.onToday && deps.onToday() : deps.onNew && deps.onNew()));
    tiles.setAttribute('aria-label', 'Today and a new chat');
    const chipsHost = make('div', 'lex-flow-chips');
    // The search of the drawer: the common field of a list (LexSearch, В7.116). It finds among the rows loaded, by their
    // names (no server: the drawer's feed is the list it searches). Since 19.12.2026 (Gennady, variant C of the canvas
    // «боковая панель без лишнего»: «убери search… Почему это внизу?») it is no row of the feed any more: in the sidebar of a
    // wide window the field stands in the bar 52 over it (searchIn(host), wc-panel.js), in the drawer of a narrow window
    // it stands fixed over the list, out of the scrolling body. What it found stands first in the body. In the column it
    // stays over the list, hidden.
    const searchHost = make('div', 'lex-flow-search');
    searchHost.hidden = true;
    const body = make('div', 'lex-section-body lex-flow-body');
    el.append(head, tiles, searchHost, chipsHost, body);

    let place = 'column';
    let sections = [];       // the chips after All · Waiting · People: [{ id, title, tab }] — the row of tabs of the account, else `served`
    let served = [];         // the people's sections the server named (lex_home_sections), in its order
    let rowTabs = null;      // the row of tabs of the account: { row: [{ id, title }], keysOf(id) } (setTabs), or null — not known
    // The chips: the row of tabs of the account when it is known (the sections stay, without a chip of their own), else the
    // sections the server named. An account with no section of people has no chips.
    const chipList = () => {
      if (!rowTabs || !served.length) return served;
      const seen = new Set();
      const chips = rowTabs.row.map((x) => ({ id: chipOf(x.id), title: x.title, tab: true })).filter((x) => !seen.has(x.id) && seen.add(x.id));
      return served.filter((s) => !seen.has(s.id)).map((s) => Object.assign({}, s, { tab: false })).concat(chips);
    };
    let selected = null;
    let chosen = null;       // the chip pressed since «New chat» or a notification last put «All»
    let active = false;
    let answer = null;       // the first portion
    let more = [];           // the rows of the next portions
    let cursor = null;       // the next portion; null — no more
    let depth = 0;           // how many next portions were read
    let starts = [];         // the cursor each next portion was read from, in order (reload reads them all at once)
    let epoch = 0;           // a new first portion: a next portion asked before it is not taken
    let rows = [];
    let drawn = '';
    // The order of «All» (Gennady 15.12.2026, `arrange`): the places the rows had when the list opened (id → { tier, at }),
    // taken anew by `freeze` — a chip pressed, «New chat» or a notification (toAll), the list coming on the screen, the
    // window back from the background, the first answer.
    let seats = null;
    let needsFreeze = true;
    // An opening takes its seats from its fresh answer too (Gennady 15.12.2026, 20:53: the chats read on the Mac stood on
    // top of his All with no mark — the seats came from what the window had when it opened, and the fresh answer did not
    // take them again): `openingAt` — the last opening, whose fresh answer within OPEN_WAIT_MS takes the seats once more
    // (`open`, `answered`); `answeredOnce` — the server answered once (the copy of the device takes no seats).
    // FlowStore+All.swift does the same.
    let openingAt = 0;
    let answeredOnce = false;
    const OPEN_WAIT_MS = 1000;
    // What the list drew last: the rows in their order with their marks — a change of the numbers that keeps it
    // repaints only the slots of the lines (no list drawn again under the person).
    let allDrawn = '';
    // (the numbers and a line's own dots repaint in their slots; only the dots `noticeMark` puts on a line need a drawing)
    const allSig = (all) => all.rows.map((r) => { const m = all.marks.get(idOf(r)); return !m || m === 'none' ? idOf(r) : `${idOf(r)}:${m}`; }).join('|');
    // Pin and Unpin of a chat of Lex, shown at once (as Mute is): key → { on, at }. `at` is the moment the server took the
    // press (Infinity while it is on its way); a read that left after it is the server's word and takes the mark off.
    const pins = new Map();
    const withPins = (list) => (!pins.size ? list : list.map((r) => {
      const o = r && r.kind === 'lex' ? pins.get(String(r.key)) : null;
      if (!o || !!r.pinned === o.on) return r;
      return Object.assign({}, r, { pinned: o.on, chat: r.chat ? Object.assign({}, r.chat, { pinned: o.on }) : r.chat });
    }));
    const mergePinned = () => merge({ rows: withTabs(withPins((answer && answer.rows) || []), rowTabs) }, withPins(more));
    // What this window did to a chat of a person and shows at once (02.12.2026, «Своё эхо»): read here, or a text sent
    // to the client. key (the chat's key) → { read, sent: { text, at }, until }. The echo of that write reads no list
    // (wc-app.js), so the line takes it here; a later answer of the server that has it already takes the mark off.
    const locals = new Map();
    const LOCAL_MS = 60000;
    function withLocal(a) {
      if (!locals.size || !a || !Array.isArray(a.rows)) return a;
      const now = Date.now();
      for (const [k, o] of locals) if (o.until < now) locals.delete(k);
      if (!locals.size) return a;
      let moved = false;
      const rows = a.rows.map((r) => {
        // «Calendar» draws its number and its dot from the live numbers alone (read here at once): no echo of its own
        if (r && r.kind === 'calendar') return r;
        const l = r && r.line;
        // a person's row by its chat; «Агент Профи», New orders, a task chat of an agent and a chat of Lex by the row's key
        const key = l && l.chatKey ? String(l.chatKey) : r && r.key != null ? String(r.key) : '';
        const o = key ? locals.get(key) : null;
        if (!o) return r;
        let out = r;
        if (o.read) {
          const c = r.chat && typeof r.chat === 'object' ? r.chat : null;
          if (!Number(r.unread) && !(l && l.unread) && !(c && c.unread)) o.read = false;
          else {
            out = Object.assign({}, out, { unread: 0 });
            if (l) out.line = Object.assign({}, l, { unread: false });
            if (c) out.chat = Object.assign({}, c, { unread: false });
          }
        }
        if (o.sent && l) {
          if (l.at && Date.parse(l.at) >= o.sent.at) o.sent = null;
          else {
            const at = new Date(o.sent.at).toISOString();
            out = Object.assign({}, out, { sub: o.sent.text, at, line: Object.assign({}, out.line, { last: o.sent.text, at, by: 'owner' }) });
          }
        }
        if (!o.read && !o.sent) locals.delete(key);
        if (out !== r) moved = true;
        return out;
      });
      // nothing of the rows changed (a chat read here that had nothing unread in its row): the same answer, no drawing
      return moved ? Object.assign({}, a, { rows }) : a;
    }
    const drawnText = () => textOf([answer, more, cursor, [...pins]]);
    let picked = null;       // the key of the row of the chat open beside the list
    const titled = new Map();   // the names the server gave the conversations since the read (lexItem: said until the row has its own)
    let titlesRev = 0;          // grows with every name given: the lists that draw these lines draw them again
    const tops = new Map();     // the place of each chip's list
    const left = new Map();     // the rows on the screen when the list of a chip went off it (`seenNow`)
    let follower = null;
    let reading = null;
    let again = false;
    let moreReading = null;
    let moreFailed = false;
    let fails = 0;
    let againTimer = null;
    let wait = null;
    let archiveOpen = false;
    let archived = null;
    let archiveReading = null;
    // The one read of lex_flow on the page (29.11.2026): the lists of the board and the list «Chats» beside the rail
    // (wc-messenger.js) take this part's answer instead of reading their own. `wanted` — who else needs the answer
    // now; the part follows the signals while it is on the screen or wanted, and draws its own list only while on the
    // screen (`dirty` — an answer came while it was off, drawn when it comes on).
    const wanted = new Set();
    const answerFns = new Set();
    const rowsFns = new Set();
    let dirty = false;
    const tellAnswer = () => {
      for (const fn of [...answerFns]) { try { fn(answer); } catch (e) { console.warn('[flow] answer:', e && e.message); fault('list: told that it was read', e); } }
    };
    // What the rows say may have changed: an answer, a further portion, names given (onRows).
    const tellRows = () => {
      for (const fn of [...rowsFns]) { try { fn(); } catch (e) { console.warn('[flow] rows:', e && e.message); fault('list: told that its rows changed', e); } }
    };
    function repaint() {
      if (active) { dirty = false; paint(); } else dirty = true;
    }

    // The drawer of a narrow window (09.12.2026, Gennady: «сверху поиск, без вкладок») has no chips: its feed is «All»
    // whatever chip the column had, also for an account with no sections of people (its chats of Lex). The sidebar of a wide
    // window has the words of the iPhone (Gennady 01.01.2027); till the sections are known it draws «All».
    const worded = () => place === 'column' || standing();
    const filterNow = () => (place === 'column' ? selected : (standing() && selected) || ALL);
    // The column's words (Gennady 14.12.2026, as the iPhone's People): «All» — every chat by time, people, agents, Lex;
    // «Waiting» — the rows with a mark (`notices`); «People» and the sections — the chats of the people only.
    const people = () => worded() && filterNow() !== ALL;
    // Every word of the column — «All», «People», a section — and the feed of the drawer and of the sidebar draw their rows with
    // the marks and in the order of «All» (Gennady 15.12.2026, 21:25: the words are folders as full as All; 29.12.2026: the Mac
    // as the iPhone); «Lex» and «Waiting» keep their own rule.
    const ownOrder = (f) => !f || f === LEX || f === WAITING;
    const allOrdered = () => !ownOrder(filterNow());
    // THE SIDEBAR STANDS, it never opens (Gennady 29.12.2026: a chat read goes down): its seats roll. A row that rises takes its
    // place at once; a row that goes down — read here, read on the iPhone, its work done — goes after DROP_MS, so nothing leaves
    // from under the press that read it, and the row of the chat open beside the list stands until that chat is left. A hand on the
    // list (the pointer moved in it, a scroll) holds the going down.
    const standing = () => place === 'drawer' && scrollEl !== body;
    const drops = new Map();   // id → when the row was first seen to go down (`roll`)
    let dropTimer = null;
    let handAt = 0;            // the pointer moved over the list, or the list scrolled
    function rolling(list, tier) {
      const r = roll(list, tier, { seats, drops, picked, now: Date.now(), handAt });
      seats = r.seats;
      if (dropTimer) { clearTimeout(dropTimer); dropTimer = null; }
      if (r.wait < Infinity) dropTimer = setTimeout(() => { dropTimer = null; if (active && standing() && !archiveOpen) repaint(); }, r.wait + 20);
    }
    const openingIds = () => new Set(((answer && answer.rows) || []).map(idOf));
    function allNow() {
      const bc = sharesNow();
      const now = Date.now();
      const marks = new Map();
      const tiers = new Map();
      // a row a later portion brought (scrolled to) and the opening did not seat stands by its time, under the rows on the
      // screen: a portion never puts a row in the middle of the list (the rule of the portions); the next opening seats it
      const opening = openingIds();
      for (const r of rows) {
        const m = allMark(r, bc, now);
        if (m) marks.set(idOf(r), m);
        // (the sidebar stands: the next opening that would seat such a row never comes there, it stands by its time)
        const late = !standing() && isLate(r, seats, opening);
        tiers.set(idOf(r), late ? TIER.late : tierOf(r, m));
      }
      const tier = (r) => (tiers.has(idOf(r)) ? tiers.get(idOf(r)) : TIER.rest);
      const f = filterNow();
      const list = f === ALL
        ? shown(rows, ALL, cursor, false, (r) => opening.has(idOf(r)) && tier(r) < TIER.rest)
        : shown(rows, f, cursor, people());
      if (standing()) rolling(list, tier);
      return { rows: arrange(list, seats, tier), marks, bc };
    }
    // stands — a list come back to (`open`, `answered`): it stands where it was left, the rows of later portions too — until
    // 30.12.2026 ≡ opened again put them into its middle by their time, and other rows stood in its place. Else it is seen
    // from its top (a chip pressed, «New chat», the first answer): every row is seated.
    function freeze(stands) {
      needsFreeze = false;
      openingAt = 0;
      // The sidebar stands: its seats roll by themselves (`rolling`), an opening takes none anew — the window that comes back
      // keeps the row of the chat open beside it in its place, read or not.
      if (seats && standing()) return;
      const bc = sharesNow();
      seats = seated(rows, (r) => tierOf(r, allMark(r, bc)), stands ? { seats, opening: openingIds() } : null);
    }
    // The window back from the background (the Mac app shown again, the tab of the page come back): «All» takes its order
    // anew — at once if it is on the screen, else when it comes.
    if (global.document && global.document.addEventListener) {
      global.document.addEventListener('visibilitychange', () => {
        if (global.document.visibilityState !== 'visible') { needsFreeze = true; return; }
        // back: an opening — what was read elsewhere meanwhile comes with the read its signals ask (`answered`)
        if (active && answer && needsFreeze) { open(); repaint(); }
      });
    }
    // An opening of «All»: the seats at once from what the window has (the chats read here), and once more from its fresh
    // answer within OPEN_WAIT_MS (`answered`: what was read elsewhere slides); before the server's first answer — from it.
    function open() {
      if (!answeredOnce) { needsFreeze = true; return; }
      freeze(true);
      openingAt = Date.now();
    }
    // A read answered (`commit`): the first answer of the server takes the seats; so does the fresh answer of an opening —
    // a read that left after it, within OPEN_WAIT_MS (a later one moves nothing: a row a finger reaches for stays).
    function answered(leftAt) {
      if (!(leftAt > 0)) return;
      answeredOnce = true;
      if (!active) return;
      if (needsFreeze) { freeze(!!seats); return; }
      const o = openingAt;
      if (!o || leftAt < o) return;
      openingAt = 0;
      if (Date.now() - o <= OPEN_WAIT_MS) freeze(true);
    }
    // The rows the list shows now: «All» of the column in the order of what waits; else the rule of the chip.
    const rowsNow = () => (allOrdered() ? allNow().rows : shown(rows, filterNow(), cursor, people()));
    const tabbed = () => sections.filter((s) => s.tab);
    const known = (id) => sections.length > 0 && (id === ALL || id === PEOPLE || tabbed().some((s) => s.id === id));
    const label = (t, n) => (n ? `${t} · ${n > 99 ? '99+' : n}` : t);
    const items = () => {
      const bc = sharesNow();
      return [
        { id: ALL, label: label('All', chipCount(rows, ALL, bc)) },
        { id: PEOPLE, label: label('People', chipCount(rows, PEOPLE, bc)) },
        ...tabbed().map((s) => ({ id: s.id, label: label(s.title, chipCount(rows, s.id, bc)) })),
      ];
    };
    let chips = null;
    let chipsLook = '';        // 'words' — the sidebar's row, 'pills' — the column's
    let wordsSig = '';         // what the words say now: a repaint that changes none of it measures nothing
    // The tab of the account's row behind a word (a section's chip has its id without «tab:»); null — All, People.
    const rowIdOf = (id) => { const t = rowTabs && rowTabs.row.find((x) => chipOf(x.id) === id); return t ? t.id : null; };
    // The words of the sidebar: the numbers as on the words of the iPhone; over the archive none is chosen, and any pressed
    // brings its list back. His tabs have the menu and the hand they have over «Messengers».
    function paintWords() {
      if (!chips) {
        wordsSig = '';
        chips = deps.wordRow({
          label: 'Chats', onSelect: (id) => select(id), onAgain: () => toListTop(scrollEl.scrollTop, true),
          onMenu: (id, at) => { if (deps.tabMenu) deps.tabMenu(rowIdOf(id) || id, at); },
          onMove: (id, after) => { if (deps.moveTab && rowIdOf(id)) deps.moveTab(rowIdOf(id), rowIdOf(after) || ALL); },
          onIdle: () => { wordsSig = ''; paintChips(); },
        });
        chipsHost.replaceChildren(chips.el);
      }
      const bc = sharesNow();
      const list = [{ id: ALL, label: 'All' }, { id: PEOPLE, label: 'People' }, ...tabbed().map((s) => ({ id: s.id, label: s.title }))]
        .map((x) => Object.assign(x, { unread: chipCount(rows, x.id, bc) }));
      const on = archiveOpen ? '' : filterNow();
      const sig = JSON.stringify([list, on, !!rowTabs]);
      if (sig === wordsSig || chips.busy) return;
      wordsSig = sig;
      chips.update(list, on, !!rowTabs);
    }
    function paintChips() {
      const look = !sections.length || !worded() ? '' : standing() && deps.wordRow ? 'words' : 'pills';
      if (chips && look !== chipsLook) chips = null;
      chipsLook = look;
      if (!look) { chips = null; chipsHost.replaceChildren(); return; }
      if (look === 'words') { paintWords(); return; }
      if (!chips) {
        // «All» pressed again (Gennady 15.12.2026): it takes its order anew, as an opening of the list
        chips = deps.tabs({ label: 'Filters', items: items(), selected, onSelect: (id) => select(id),
          onAgain: (id) => { if (!ownOrder(id) && !archiveOpen) { freeze(); repaint(); } } });
        chipsHost.replaceChildren(chips);
      } else chips.update(items(), selected);
    }
    function paintHead() {
      const gear = !archiveOpen && selected === 'profi' && !!deps.gear;
      // The column with deps.more is the thin bar: the name, ⋯ at the right; the pencil and the gear are in ⋯.
      const thin = place === 'column' && !!deps.more;
      head.classList.toggle('is-thin', thin);
      title.textContent = archiveOpen ? 'Archived' : 'Flow';
      backBtn.hidden = !archiveOpen;
      gearBtn.hidden = !gear || thin;
      newBtn.hidden = place !== 'column' || archiveOpen || thin;
      moreBtn.hidden = !thin;
      // The drawer has the tiles in place of the head: the head stands there only for the archive and the gear.
      head.hidden = place === 'drawer' && !archiveOpen;
      gearBtn.hidden = gearBtn.hidden || place === 'drawer';
      // The drawer has neither the tiles nor a head of its own: the search stands first (09.12.2026).
      tiles.hidden = true;
      searchHost.hidden = place !== 'drawer' || archiveOpen || !!fieldHost;
      if (place === 'drawer' && (!archiveOpen || fieldHost)) searchOn();
    }

    // ── the lines ───────────────────────────────────────────────────────────────
    const fail = (text) => deps.notify && deps.notify(text);
    const after = () => { reload().catch(() => { /* told and read again by reload itself */ }); if (archiveOpen) readArchived(); };
    const lexItems = new Map();
    // What the row of a chat of Lex says (`said`: the server's topic, who, words of the row being drawn), for the line of the
    // conversations.
    let said = null;
    const lex = deps.lexRows ? deps.lexRows({
      host: () => body, items: () => [...lexItems.values()], active: () => picked, rerender: () => paint(),
      archiveKnown: () => true, hooks: deps.lexHooks, look: 'flow', say: () => said,
    }) : null;
    // A chat of a person: drawn and opened by the section that holds its chat — a chat of a folder by its folder, also
    // when it stands under another chip (a client's group under «Clients», client_group_chat.sql). from — 'flow' (this
    // list) or 'people' (the blocks «Today», `line`).
    function personLine(c, from) {
      const live = deps.live(c.source === 'folder' && c.folder ? `folder:${c.folder}` : c.tab);
      if (!live || !live.line) return null;
      return live.line(c, { from, fail, feed: (order) => deps.showFeed(order), after });
    }
    // «New orders» (19.11.2026): the last order on top, how many answers are on their way under it.
    function ordersRow(r) {
      const feed = (answer && answer.feed && typeof answer.feed === 'object') ? answer.feed : {};
      const name = feed.title || r.title || 'New orders';
      const line = S.row({
        chat: true, topic: true, face: { section: 'orders' }, name, ...says(r, name),
        time: S.listTime(r.at), pinned: !!r.pinned,
        onClick: () => deps.showFeed(null), unread: { chat: ORDERS_KEY, number: true },
      });
      readMenu(line, ORDERS_KEY, 'New orders');
      return line;
    }
    // «Calendar» (10.12.2026, contract §3 of notification_levels.sql): one row for the whole calendar — the sign of its
    // section, its last event, the yellow number of the loud events not seen (В7.48) or the status dot of a quiet one
    // (В7.136: blue, yellow when it waits). A press opens the calendar on the day of that event, as a press on its banner,
    // and reads the row at once; ⋯ — Mark as read or Mark as unread.
    function calendarRow(r) {
      const line = S.row({
        chat: true, topic: true, face: { section: 'calendar' }, name: r.title || 'Calendar', ...says(r, r.title || 'Calendar'),
        time: S.listTime(r.at), pinned: !!r.pinned,
        onClick: () => deps.openCalendar && deps.openCalendar(r.open && typeof r.open === 'object' ? r.open : null),
        unread: { chat: CALENDAR_KEY, number: true }, status: { chat: CALENDAR_KEY },
      });
      readMenu(line, CALENDAR_KEY, 'Calendar');
      return line;
    }
    // The menu of the rows «New orders» and «Calendar» (its ⋯, a right click, a hold): Mark as read or Mark as unread, no
    // other item (contract §3: chat_act with their keys).
    function readMenu(line, key, title) {
      if (!global.LexChatMenu || !deps.markRead) return;
      global.LexChatMenu.attach(line, () => ({
        title, pinned: null, unread: S.chatUnread(key) > 0 || S.lexLast(key), act: (a) => deps.markRead(key, a),
      }));
    }
    // The bot's service chat (19.11.2026): its last message, the sign of the agent of Profi.ru.
    function botRow(r) {
      return S.row({
        chat: true, topic: true, face: { agent: 'profi-marketer' }, name: r.title || 'Агент Профи', ...says(r, r.title || 'Агент Профи'),
        time: S.listTime(r.at), pinned: !!r.pinned,
        onClick: () => deps.showBot(), unread: { chat: '__lex_profi_bot__', number: true },
      });
    }
    // «Ждёт тебя» (the feed of questions): the newest question on top, how many more wait under it; a section has a dot, never a
    // number (В7.48). Its name is the one of its entry, its block and the iPhone's row (LexSection.ENTRY_TITLES).
    function questionsRow(r) {
      const name = S.ENTRY_TITLES.questions;
      return S.row({
        chat: true, topic: true, face: { section: 'questions' }, name, ...says(r, name), time: S.listTime(r.at),
        onClick: () => deps.openQuestions(), unread: { section: 'questions' },
      });
    }
    // A task chat of an agent: the line of its folder (its menu, its state) — a chat, not an agent (Gennady 15.12.2026): its topic,
    // under it «<agent>: <its step or its last words>», the sign of the agent.
    function agentRow(r) {
      const a = r.agent || {};
      const key = a.key || (r.face && r.face.agent) || '';
      const who = { key, name: a.name || r.title || key };
      const x = says(r, who.name);
      const c = {
        chatKey: r.key, title: x.title || 'Chat', state: a.state || 'working', last: r.sub, stage: a.stage || null,
        stageText: a.stageText || null, at: r.at, archived: !!r.archived,
      };
      const open = () => deps.openAgent(who, r.key);
      const o = { agent: who, face: { agent: key }, who: x.who, sub: x.sub, open, after };
      return (deps.agentLine ? deps.agentLine(c, o) : null) || S.row({
        chat: true, topic: true, id: r.key, face: o.face, title: c.title, who: x.who, sub: x.sub, time: S.listTime(r.at), pinned: !!r.pinned,
        unread: { chat: r.key }, status: { chat: r.key, state: c.state === 'closed' ? null : c.state }, onClick: open,
      });
    }
    // The conversation of a row under the name its line says. The row's own name is the newest: one given since the read is
    // said only until it comes (29.12.2026: kept over it, a chat named here and renamed later stood under its first name in the
    // whole window until a reload).
    function lexItem(r) {
      const it = deps.itemOf(r.chat, !!r.archived);
      if (it.title) titled.delete(it.id);
      else if (titled.has(it.id)) { it.title = titled.get(it.id); it.titlePending = false; }
      // a chat with no name yet is called by the first words of its first message (the server's topic of it)
      if (!it.title && typeof r.topic === 'string') it.first = r.topic;
      return it;
    }
    // a feed of the base («Сделал Lex», «Отправки») says its last event on top, its own name under it
    const isFeed = (r) => typeof r.topic === 'string' && !!r.who && r.who !== 'Lex' && r.who !== 'Ты';
    function lexRow(r) {
      if (!lex || !deps.itemOf || !r.chat) return null;
      const it = lexItem(r);
      lexItems.set(it.id, it);
      const feed = isFeed(r);
      said = typeof r.topic === 'string'
        ? { topic: feed ? r.topic : '', who: r.who || '', words: r.words || '', name: feed ? r.who : '', face: feed ? { section: 'done' } : { lex: true } }
        : { topic: '', who: 'Lex', words: oneLine(r.sub), name: '', face: { lex: true } };
      try { return lex.row(it); } finally { said = null; }
    }
    function lineOf(r) {
      try {
        let line = null;
        if (r.kind === 'person') line = r.line ? personLine(r.line, 'flow') : null;
        else if (r.kind === 'orders') line = ordersRow(r);
        else if (r.kind === 'bot') line = botRow(r);
        else if (r.kind === 'questions') line = questionsRow(r);
        else if (r.kind === 'calendar') line = calendarRow(r);
        else if (r.kind === 'agent') line = agentRow(r);
        else if (r.kind === 'lex') line = lexRow(r);
        if (line) { line.dataset.flowKey = String(r.key); line.__flowRow = r; }
        return line;
      } catch (e) {
        console.warn('[flow] line:', r && r.kind, e && e.message);
        fault('list: a row not drawn', e, r && r.kind);
        return null;
      }
    }

    // ── the drawer: ⋯ on every row, the search ─────────────────────────────────
    // A row of the drawer's feed (09.12.2026, board NB6: «лента всех чатов первой плотности с ⋯»): the three dots stand on
    // every row, always seen (no swipe in the drawer: a swipe closes it); they open the row's own menu of a chat (В7.33,
    // LexChatMenu — the one its right click and its hold open). A row with no menu (Агент Профи, «Ждёт тебя») keeps the place of
    // the dots empty, so the faces of every row stand in one column. In the sidebar the dots come under the cursor, before the
    // face, over the end of the words (lex-section.css).
    const VDOTS = ['M12 5h.01M12 12h.01M12 19h.01'];
    // force — a row of the feed drawn as the drawer draws it elsewhere (the block «Notifications» of Today).
    function dressed(line, force) {
      if (!line || (place !== 'drawer' && !force)) return line;
      for (const old of line.querySelectorAll(':scope > .wc-conv-more, :scope > .lex-section-more')) old.remove();
      if (typeof line.__lexChatMenu === 'function' && global.LexChatMenu) {
        // the menu of the line's newest drawing, read at the press: a node kept in place under a fresh drawing
        // (LexBlocks.putRows) takes the fresh `__lexChatMenu` (lex-chat-menu.js attach)
        const b = S.button('lex-section-more lex-flow-row-more', null, (e) => {
          if (e) e.stopPropagation();
          const get = line.__lexChatMenu;
          const o = typeof get === 'function' ? get() : null;
          if (!o) return;
          const r = b.getBoundingClientRect();
          global.LexChatMenu.open({ ...o, row: line, at: { x: r.left, y: r.bottom } });
        });
        b.appendChild(S.markSvg(VDOTS, 16, 2.6));
        b.title = 'Chat menu';
        b.setAttribute('aria-label', 'Chat menu');
        b.setAttribute('aria-haspopup', 'menu');
        line.appendChild(b);
      } else line.appendChild(make('span', 'lex-flow-row-more is-empty'));
      line.classList.add('is-drawer-row');
      return line;
    }
    let search = null;
    // A chat is found by what its row says it is: the name, the topic, who speaks there.
    const nameOf = (r) => oneLine([r.kind === 'person' || r.kind === 'lex' ? r.title : r.topic || r.title, r.chat && r.chat.title,
      r.kind === 'lex' ? r.topic : '', r.line && r.line.client, r.agent && r.agent.name, r.who].filter((x, i, a) => x && a.indexOf(x) === i).join(' '));
    function searchOn() {
      if (search || !global.LexSearch || !global.LexNameMatch) return;
      const M = global.LexNameMatch;
      search = global.LexSearch.create({
        label: 'Search chats',
        listClass: 'lex-flow-found',
        nothing: (q) => `No chat with “${q}”.`,
        recent: () => [],
        // The rows of the feed whose name answers, in the feed's order (no server: what the drawer has loaded).
        names: (q) => shown(rows, ALL, cursor).filter((r) => M.match(nameOf(r), q)).map((r) => {
          const item = { id: `${r.kind}|${r.key}`, key: String(r.key), title: nameOf(r), sig: textOf(r) };
          item.row = () => { const n = dressed(lineOf(r)); foundRows.set(item.id, n); return n; };
          return item;
        }),
        isPicked: (item) => picked != null && item.key === picked,
        // The press of a row found does what the row does in the feed: its own press, then the search closes.
        // (its row by its id: the search keeps the row of a chat whose line did not change, and the item is made anew at every
        // letter — Enter opened nothing, 29.12.2026)
        onPick: (item) => {
          const n = foundRows.get(item.id);
          if (!n) return;
          const k = n.__lexSearchItem;
          n.__lexSearchItem = null;
          const main = n.querySelector('.lex-section-row-main') || n;
          main.click();
          n.__lexSearchItem = k;
          search.close();
        },
        onChange: (s) => {
          el.classList.toggle('is-search', !!(s.isOpen && s.query));
          // Typing keeps the row on the screen: the list goes to its top, where the field and what it found stand.
          const q = s.isOpen ? s.query : '';
          if (place === 'drawer' && q !== typedQuery) scrollEl.scrollTop = 0;
          typedQuery = q;
          if (!s.isOpen) foundRows.clear();
          if (onSearch) onSearch({ open: !!s.isOpen, query: q });
        },
      });
      (fieldHost || searchHost).appendChild(search.field);
      body.after(search.found);
      seat();
    }
    const foundRows = new Map();   // the id of a chat found → its row
    let typedQuery = '';
    let fieldHost = null;    // where the field stands instead of over the list: the bar 52 of the sidebar (searchIn)
    let onSearch = null;     // told when the search opens, closes or its words change ({ open, query })

    // ── the Archive ─────────────────────────────────────────────────────────────
    // How many archived chats the chip has: «All» — the three archives, «Lex» — the chats of Lex, a chip of people — its
    // archived chats; Waiting — none.
    function archivedCount() {
      const a = answer && answer.archived;
      if (!a || typeof a !== 'object') return 0;
      const p = (a.people && typeof a.people === 'object') ? a.people : {};
      const n = (x) => Math.max(0, Math.floor(Number(x) || 0));
      const f = filterNow();
      // the column (People): its people only; the drawer: the three archives
      if (f === ALL) return n(p.count) + n(a.lex) + n(a.agents);
      if (f === PEOPLE) return n(p.count);
      if (f === LEX) return n(a.lex);
      return n((p.tabs || {})[f]);
    }
    function archivedRow(nArchived) {
      const r = S.row({
        chat: true, topic: true, face: { section: 'archive' }, title: `Archived · ${nArchived}`, onClick: () => openArchive(),
      });
      r.classList.add('lex-flow-archived');
      return r;
    }
    function openArchive() {
      if (search && search.isOpen) search.close();
      tops.set(selected, body.scrollTop);
      archiveOpen = true;
      archived = null;
      paint();
      body.scrollTop = 0;
      readArchived();
    }
    function closeArchive(quiet) {
      if (!archiveOpen) return;
      archiveOpen = false;
      archived = null;
      if (!quiet) { paint(); body.scrollTop = tops.get(selected) || 0; }
    }
    function readArchived() {
      if (archiveReading) return archiveReading;
      const want = filterNow();
      archiveReading = Promise.resolve(deps.rpc('lex_flow_archived', { p_filter: want === PEOPLE ? ALL : want })).then((v) => {
        if (!archiveOpen || want !== filterNow()) return;
        archived = valid(v) ? v.rows.filter((r) => !people() || isPerson(r)) : [];
        paint();
      }).catch((e) => { console.warn('[flow] archive:', e && e.message); fault('list: the archive not read', e); })
        .finally(() => { archiveReading = null; });
      return archiveReading;
    }
    function paintArchive() {
      const list = make('div', 'lex-section-list');
      for (const r of archived || []) {
        const line = dressed(lineOf(r));
        if (line) list.appendChild(line);
      }
      if (list.children.length) body.appendChild(list);
      else if (archived) body.appendChild(S.emptyState({ section: 'archive', title: 'No archived chats.' }));
    }

    // ── the list ────────────────────────────────────────────────────────────────
    // There is no red line over this list (Gennady, 20.11.2026): a monitor that stopped is told by the bot's alert in its
    // own chat, and a list that did not load keeps the copy on the screen.
    // The drawer keeps its search row and the list of what it found first in the body (seat): the rows are drawn anew under
    // them, the field itself never — its words, its caret and its focus stay while the feed follows the base.
    function seat() {
      const keep = place === 'drawer' && search ? [search.found] : [];
      keep.forEach((n, i) => { if (body.children[i] !== n) body.insertBefore(n, body.children[i] || null); });
      if (searchHost.parentNode !== el || searchHost.nextSibling !== chipsHost) el.insertBefore(searchHost, chipsHost);
      if (place !== 'drawer' && search && search.found.parentNode !== el) body.after(search.found);
      return keep;
    }
    function clearBody(also) {
      const keep = seat();
      for (const n of [...body.children]) if (!keep.includes(n) && n !== also) n.remove();
    }
    // The rows of the feed itself. The drawer keeps what the search found in the same body, and a chat found has its twin in the
    // feed hidden under it (`is-search`), by the same key: the twin's place, 0, taken for the place of the row found made every
    // row found fly in from the top at every signal (31.12.2026). So the rows found are never the feed's.
    const feedRows = () => [...body.querySelectorAll('[data-flow-key]')].filter((n) => !(search && search.found.contains(n)));
    // Every reorder slides the rows to their new places (Gennady 15.12.2026, as Telegram and iMessage; FLIP — First, Last,
    // Invert, Play): the places of the lines on the screen before the list is drawn again, each line that moved starts at
    // its old place and goes to the new one. Only the same list drawn again (not another chip, the archive, the first
    // drawing); only the lines on the screen; nothing when the system asks for less motion.
    let slidFilter = null;
    function placesBefore(f) {
      const same = slidFilter === f && !archiveOpen;
      slidFilter = archiveOpen ? null : f;
      // under the words of a search the feed is hidden: nothing of it moves on the screen
      if (!same || !body.isConnected || el.classList.contains('is-search')) return null;
      const reduce = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce) return null;
      // what scrolls the list is what cuts it: its own body, or the sidebar that holds it
      const box = scrollEl.getBoundingClientRect();
      const out = new Map();
      for (const el of feedRows()) {
        const r = el.getBoundingClientRect();
        if (r.bottom < box.top - 80 || r.top > box.bottom + 80) continue;
        out.set(el.dataset.flowKey, r.top);
      }
      return out.size ? out : null;
    }
    function slide(before) {
      if (!before) return;
      const moved = [];
      for (const el of feedRows()) {
        const was = before.get(el.dataset.flowKey);
        if (was == null) continue;
        const dy = was - el.getBoundingClientRect().top;
        if (Math.abs(dy) < 1) continue;
        el.style.transition = 'none';
        el.style.transform = `translateY(${Math.round(dy)}px)`;
        moved.push(el);
      }
      if (!moved.length) return;
      body.getBoundingClientRect();   // the old places are drawn first
      for (const el of moved) {
        el.style.transition = 'transform 320ms cubic-bezier(0.2, 0.8, 0.2, 1)';
        el.style.transform = '';
        el.addEventListener('transitionend', () => { el.style.transition = ''; }, { once: true });
      }
    }
    // The rows of the list on the screen under its head, for `anchor` (the head lies over what is above the place of the first
    // row at rest); null — it stands at its first row (it stays at its top, whatever comes there), is not laid out, or is
    // scrolled by the sidebar (the browser itself keeps its place there: scroll anchoring).
    function seenNow() {
      const box = scrollEl === body && body.scrollTop >= 1 ? body.getBoundingClientRect() : null;
      if (!box || !box.height) return null;
      const out = [];
      let head = box.top;
      for (const [i, el] of feedRows().entries()) {
        const r = el.getBoundingClientRect();
        if (!i) head = r.top + body.scrollTop;
        if (r.bottom <= head + 1) continue;
        if (r.top >= box.bottom) break;
        if (!i) return null;
        out.push({ key: el.dataset.flowKey, y: r.top - box.top });
      }
      return out.length ? out : null;
    }
    // The list drawn anew or come back to stands on the rows it stood on (30.12.2026; the iPhone's LexRowPlace): a chat that
    // rose or went above them moves none of them.
    function standBy(seen) {
      const rows = seen ? feedRows() : [];
      const a = anchor(seen, rows.map((el) => el.dataset.flowKey));
      if (a) body.scrollTop += rows[a.i].getBoundingClientRect().top - body.getBoundingClientRect().top - a.y;
    }
    function paint() {
      paintHead();
      paintChips();
      const top = body.scrollTop;
      const seen = seenNow();
      const f = filterNow();
      if (!f || !answer) return;
      const before = placesBefore(f);
      // The list drawn again keeps its node and every row whose look is the same (LexBlocks.putRows): a signal that changes
      // one row puts that row anew, never the whole list (the motion check: no «recreate» of the feed of the sidebar).
      const B = global.LexBlocks;
      const oldList = !archiveOpen && B && B.putRows ? body.querySelector(':scope > .lex-section-list:not(.lex-search-found)') : null;
      clearBody(oldList);
      lexItems.clear();
      if (archiveOpen) { paintArchive(); markPicked(false); return; }
      const list = make('div', 'lex-section-list');
      const nArchived = archivedCount();
      // «Archived · N» stands first over the list of the column, last under the feed of the drawer (its board has no row
      // over the feed; the archive stays one press away).
      if (nArchived && place !== 'drawer') list.appendChild(archivedRow(nArchived));
      // Each row carries its mark (allMark): a line's own slots say it; noticeMark adds a dot only where the line has none.
      const all = allOrdered() ? allNow() : null;
      allDrawn = all ? allSig(all) : '';
      for (const r of all ? all.rows : rowsNow()) {
        const line = dressed(lineOf(r));
        if (!line) continue;
        const m = all ? all.marks.get(idOf(r)) : null;
        if (all) allDots(line, r, m, all.bc);
        if (m === 'waiting' || m === 'done') noticeMark(line, m, null);
        list.appendChild(line);
      }
      if (nArchived && place === 'drawer' && list.children.length) list.appendChild(archivedRow(nArchived));
      if (list.children.length && oldList) { B.putRows(oldList, [...list.children]); if (oldList.parentNode !== body) body.appendChild(oldList); }
      else if (list.children.length) body.appendChild(list);
      else { if (oldList) oldList.remove(); body.appendChild(S.emptyState({ section: 'flow', title: 'No chats here yet.' })); }
      body.scrollTop = top;
      standBy(seen);
      slide(before);
      markPicked(false);
      // A portion came and the list is still shorter than its place: no scroll will ask for the next one. The place is what
      // scrolls the list: the body of the feed in the sidebar is as tall as its rows, and by it every chat there is was read
      // at the start and once more at every signal — 396 rows, eight reads (29.12.2026).
      if (cursor && endInSight()) loadMore();
      if (deps.fillTitles) {
        const pending = [...lexItems.values()].filter((it) => it.titlePending);
        if (pending.length) deps.fillTitles(pending);
      }
    }
    // A line of «All» (Gennady 15.12.2026): its own status dot follows the rule of «All» (lex-section.js paintStatus,
    // `statusRule`) — the lines that show numbers only have none; a share of the icon on a chat of Lex, of an agent or
    // Questions stands as its number (they have no number of their own).
    function ruleDots(line, r) {
      const quiet = r.kind === 'orders' || r.kind === 'bot' || r.kind === 'calendar';
      for (const d of line.querySelectorAll('.lex-status-dot')) {
        d.dataset.statusRule = quiet ? 'quiet' : 'all';
        if (S.statusRepaint) S.statusRepaint(d);
      }
      return line;
    }
    function allDots(line, r, m, bc) {
      ruleDots(line, r);
      if (m === 'number' && (r.kind === 'lex' || r.kind === 'agent' || r.kind === 'questions')) noticeMark(line, 'number', shownOf(r, bc));
    }
    function markPicked(reveal) {
      let on = null;
      body.querySelectorAll('[data-flow-key]').forEach((n) => {
        const yes = picked != null && n.dataset.flowKey === String(picked);
        n.classList.toggle('is-picked', yes);
        if (yes) { n.setAttribute('aria-current', 'true'); on = n; } else n.removeAttribute('aria-current');
      });
      // Only the column brings the row into view: the drawer, closed, is off the screen and keeps its own place.
      if (reveal && on && place === 'column' && typeof on.scrollIntoView === 'function' && body.offsetParent) on.scrollIntoView({ block: 'nearest' });
    }

    function commit(first, extra, cur, leftAt, chain) {
      epoch += 1;
      if (Array.isArray(chain)) starts = chain.slice(0, depth);
      // The row of tabs of «Messengers» and the folders of the account come with the first portion (webchat/wc-folders.js).
      if (deps.messengers) deps.messengers(first.messengers, leftAt > 0);
      answer = withLocal(first);
      more = extra;
      cursor = cur || null;
      moreFailed = false;
      for (const [key, o] of pins) if (leftAt > o.at) pins.delete(key);
      rows = mergePinned();
      // The first answer of the server, or the fresh answer of an opening: the order of «All» is taken from it, once.
      answered(leftAt);
      const text = drawnText();
      if (text !== null && text === drawn) return;
      drawn = text;
      if (wait) { const w = wait; wait = null; w.done(paint); } else repaint();
      tellAnswer();
      tellRows();
      if (archiveOpen && active) readArchived();
      // The chat open beside the list came in with this read but stands below the portions loaded: read down to it.
      if (active && picked != null && !rowsNow().some((r) => String(r.key) === picked)) seek(picked);
      if (search) search.refresh();
    }

    // The next portion of the chats of Lex, while scrolling (one at a time; a failure stops it till the next read).
    // The column reads none: the portions carry chats of Lex only, and People shows the people.
    function loadMore() {
      if (moreReading || reading || !cursor || moreFailed || archiveOpen || people()) return moreReading || reading || null;
      const mine = epoch;
      const at = cursor;
      moreReading = Promise.resolve(deps.rpc('lex_flow', Object.assign({}, READ, { p_cursor_at: at.at, p_cursor_id: at.id })))
        .then((r) => {
          if (mine !== epoch || !valid(r)) return;
          more = more.concat(r.rows);
          cursor = r.cursor || null;
          depth += 1;
          starts.push(at);
          rows = mergePinned();
          drawn = drawnText();
          repaint();
          tellRows();
        })
        .catch((e) => { moreFailed = true; console.warn('[flow] portion:', e && e.message); fault('list: a further portion not read', e); })
        // A scroll to the end while this portion was read asks again here: no scroll may come after it.
        .finally(() => { moreReading = null; if (nearEnd()) loadMore(); });
      return moreReading;
    }
    // The row of the chat open beside the list may stand below the last chat of Lex loaded (the rule of the portions keeps
    // it out of «All» till then): the portions are read down to it, at most ten, and the column brings it into view.
    let seeking = 0;
    async function seek(key) {
      const mine = ++seeking;
      for (let i = 0; i <= 10; i += 1) {
        // Off the screen no portion is read for it: the column coming on looks again (setActive).
        if (mine !== seeking || picked !== key || !active || !rows.some((r) => String(r.key) === key)) return;
        if (rowsNow().some((r) => String(r.key) === key)) { markPicked(true); return; }
        if (!cursor || moreFailed || archiveOpen || people()) return;
        try { await loadMore(); } catch (_) { return; }
      }
    }
    // The end of the list is near (half a screen) on a list on the screen that scrolls: the next portion is wanted. A
    // short list (a filter of a few rows) asks for no portion, as before: no scroll comes on it.
    // The element that scrolls: the body of the list, or the sidebar of a wide window that holds it (mount's scroller).
    let scrollEl = body;
    // The list ends on the screen. In the sidebar its rows say it: the place of the list is kept as tall as the sidebar.
    const endInSight = () => scrollEl.clientHeight > 0 && (standing()
      ? body.getBoundingClientRect().bottom <= scrollEl.getBoundingClientRect().bottom + 4
      : scrollEl.scrollHeight <= scrollEl.clientHeight + 4);
    const nearEnd = () => !!cursor && !archiveOpen && !people() && scrollEl.clientHeight > 0 && scrollEl.scrollHeight > scrollEl.clientHeight + 1
      && scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < scrollEl.clientHeight * 0.5;
    const onScroll = () => { handAt = Date.now(); if (nearEnd()) loadMore(); };
    body.addEventListener('scroll', onScroll, { passive: true });
    body.addEventListener('pointermove', () => { handAt = Date.now(); }, { passive: true });

    // ── reading ─────────────────────────────────────────────────────────────────
    // join — a read in flight already answers the ask (the list came on the screen while warm() was reading): no second
    // read after it. A signal of the base never joins: what changed may have come after the read in flight left.
    let readAt = 0;
    let readLeft = 0;          // when the last read that answered left for the server
    let offAt = Date.now();     // when Flow last went off the screen (it hears no signal while off)
    function reload(join) {
      if (reading) { if (join !== true) again = true; return reading; }
      const L = global.LexSkeleton;
      if (wait && wait.phase() !== 'failed') { wait.stop(); wait = null; }
      if (!answer && L && !wait) {
        wait = L.ladder(body, {
          skeleton: () => L.list(L.chatRow, 6),
          shown: () => !!body.offsetParent,
          retry: () => { if (wait) { wait.stop(); wait = null; } reload(); },
        });
      }
      const leftAt = Date.now();
      // The recorder of speed (LexBusy.speed, lex-busy.js): the read of the list → its rows on the screen, fresh.
      const sp = (global.LexBusy && global.LexBusy.speed) ? global.LexBusy.speed.act('list_refresh') : null;
      // The next portions, from where each was read the last time: asked together with the first one.
      const ahead = (depth > 0 && starts.length === depth)
        ? starts.map((at) => Promise.resolve(deps.rpc('lex_flow', Object.assign({}, READ, { p_cursor_at: at.at, p_cursor_id: at.id }))).then((r) => ({ at, r }), () => ({ at, r: null })))
        : null;
      reading = (async () => {
        const first = await deps.read('lex_flow', READ, (v, fresh) => {
          // The copy draws the first frame; it never covers a list on the screen.
          if (!fresh && !answer && valid(v)) commit(v, [], v.cursor, 0);
        });
        if (!valid(first)) throw new Error('no answer');
        // As many portions as were on the screen, so the list does not shrink — read at once with the first, not one
        // after another (12.12.2026: a list of five portions took five round trips).
        let extra = [];
        let cur = first.cursor || null;
        let chain = [];
        try {
          const got = await portionsAgain(first, ahead);
          extra = got.rows;
          cur = got.cursor;
          chain = got.starts;
        } catch (e) {
          console.warn('[flow] portions again:', e && e.message);
          fault('list: the portions not read again', e);
          extra = more;
          cur = cursor;
          chain = starts.slice();
        }
        commit(first, extra, cur, leftAt, chain);
      })().then(() => {
        if (sp) sp.fresh(true, depth ? `${depth + 1} portions` : '1 portion');
        fails = 0;
        readAt = Date.now();
        readLeft = leftAt;
        stopAgain();
      }, (e) => {
        if (sp) sp.fail('read');
        if (wait) wait.fail();
        console.warn('[flow] read:', e && e.message);
        fault('list: not read', e);
        readAgain();
      }).finally(() => {
        reading = null;
        if (again) { again = false; reload(); }
        // A scroll to the end during the read was dropped (no portion while the list reads): it is asked again now.
        else if (nearEnd()) loadMore();
      });
      return reading;
    }
    // The next portions read again at once (reload): each from the cursor it was read from the last time. The keys of the
    // list go down by (at, id); a chat that moved up is gone from its old portion and stands in the first, a chat gone
    // makes its portion reach one row further (the same row twice — taken once). The one gap: new chats on the top push
    // the end of the first portion up — the rows between its new end and the old start of the second are read from the
    // new end (one more call, the rest in order as before when they are more than a portion). No reads ahead
    // (depth 0, or the chain unknown): the portions one after another, as before.
    const above = (a, b) => {
      const ta = Date.parse(a.at), tb = Date.parse(b.at);
      if (ta !== tb) return ta > tb;
      return Number(a.id) > Number(b.id);
    };
    const same = (a, b) => !!a && !!b && String(a.at) === String(b.at) && String(a.id) === String(b.id);
    async function portionsAgain(first, ahead) {
      const seen = new Set((first.rows || []).map((r) => String(r && r.key)));
      const out = [];
      const take = (list) => { for (const r of list || []) { const k = String(r && r.key); if (seen.has(k)) continue; seen.add(k); out.push(r); } };
      let cur = first.cursor || null;
      const chain = [];
      if (!ahead) {
        for (let i = 0; i < depth && cur; i += 1) {
          const r = await deps.rpc('lex_flow', Object.assign({}, READ, { p_cursor_at: cur.at, p_cursor_id: cur.id }));
          if (!valid(r)) break;
          chain.push(cur);
          take(r.rows);
          cur = r.cursor || null;
        }
        return { rows: out, cursor: cur, starts: chain };
      }
      const pages = await Promise.all(ahead);
      // The gap over the second portion: from the new end of the first down to where the second was read from.
      let guard = 0;
      while (cur && pages.length && pages[0].r && !same(cur, pages[0].at) && above(cur, pages[0].at) && guard < depth) {
        guard += 1;
        const r = await deps.rpc('lex_flow', Object.assign({}, READ, { p_cursor_at: cur.at, p_cursor_id: cur.id }));
        if (!valid(r)) break;
        chain.push(cur);
        take(r.rows);
        cur = r.cursor || null;
      }
      for (const p of pages) {
        if (!p.r || !valid(p.r)) {
          // A portion that did not come: the rest from where the list stands now, one after another.
          for (let i = chain.length; i < depth && cur; i += 1) {
            const r = await deps.rpc('lex_flow', Object.assign({}, READ, { p_cursor_at: cur.at, p_cursor_id: cur.id }));
            if (!valid(r)) break;
            chain.push(cur);
            take(r.rows);
            cur = r.cursor || null;
          }
          return { rows: out, cursor: cur, starts: chain };
        }
        chain.push(p.at);
        take(p.r.rows);
        cur = p.r.cursor || null;
      }
      return { rows: out, cursor: cur, starts: chain };
    }
    function stopAgain() {
      if (againTimer) { clearTimeout(againTimer); againTimer = null; }
    }
    function readAgain() {
      // One rung per retry: a failure while a retry already waits (a re-read asked by a signal) does not climb the ladder.
      if (againTimer || !follower) return;
      fails += 1;
      const ladder = S.AGAIN_MS;
      againTimer = setTimeout(() => { againTimer = null; if (follower) reload(); }, ladder[Math.min(fails - 1, ladder.length - 1)]);
    }
    function watch() {
      if (follower || !deps.signals) return;
      follower = deps.signals.follow(EVENTS, () => reload(), {});
    }
    function unwatch() {
      if (follower) offAt = Date.now();
      if (follower) follower.stop();
      follower = null;
      stopAgain();
      fails = 0;
    }
    function sync(fresh) {
      const on = (active && !!filterNow()) || wanted.size > 0;
      // On the screen again: read anew, unless a read has just answered (warm() at the start, ~0.5 s on the server) or
      // one is in flight — one read at the start, not two. A read that left before Flow went off the screen does not
      // count: a signal it missed while off (a chat opened and read beside the closed drawer) is read now.
      const recent = readLeft >= offAt && Date.now() - readAt <= FRESH_MS;
      if (on) { watch(); if (!answer || (fresh && !recent)) reload(true); } else unwatch();
    }

    // ── what the window says ────────────────────────────────────────────────────
    // The sidebar scrolls as one piece, the places over the words too: a word pressed shows its list from the first row, right
    // under the words at the top of the sidebar. While the places are still in sight nothing scrolls. was — where the sidebar
    // stood before the other list was drawn: a chat of both lists under the eye takes the sidebar along with it (the browser's
    // scroll anchoring).
    function toListTop(was, smooth) {
      const at = el.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top + scrollEl.scrollTop;
      const top = Math.min(was, at);
      const calm = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (Math.abs(scrollEl.scrollTop - top) >= 1) scrollEl.scrollTo({ top, behavior: smooth && !calm ? 'smooth' : 'auto' });
    }
    // The word of the sidebar lives as long as its window: a page loaded again by itself (a new version of the Mac app) comes
    // back to it, a new start is «All», as on the iPhone.
    const WORD_KEY = 'lexFlowWord';
    function keepWord() {
      if (!standing()) return;
      try { global.sessionStorage.setItem(WORD_KEY, String(chosen || ALL)); } catch (_) { /* this load only */ }
    }
    function wordWanted() {
      if (chosen != null || !standing()) return chosen;
      try { return global.sessionStorage.getItem(WORD_KEY); } catch (_) { return null; }
    }
    const selectWanted = () => { const w = wordWanted(); select(known(w) ? w : ALL, true); };
    function select(id, quiet) {
      if (!known(id)) id = sections.length ? ALL : null;
      if (id !== selected && selected) tops.set(selected, body.scrollTop);
      const changed = id !== selected;
      const was = !quiet && standing() ? scrollEl.scrollTop : null;
      selected = id;
      if (!quiet && id) chosen = id;
      // A chip pressed (and «All» pressed again): «All» takes its order anew.
      if (!quiet && !ownOrder(id)) freeze();
      if (archiveOpen && (changed || !quiet)) closeArchive(true);
      paint();
      if (changed) body.scrollTop = tops.get(selected) || 0;
      if (was != null) { toListTop(was); keepWord(); }
      sync(false);
    }

    return {
      el,
      // The place of the part: the column of a wide window ('column') or the drawer of a narrow one ('drawer').
      // scroller — the element that scrolls the list where it is not its own body (the sidebar of a wide window).
      mount(host, where, scroller) {
        const top = body.scrollTop;
        const sc = scroller || body;
        if (sc !== scrollEl) { if (scrollEl !== body) scrollEl.removeEventListener('scroll', onScroll); scrollEl = sc; if (sc !== body) sc.addEventListener('scroll', onScroll, { passive: true }); }
        place = where === 'drawer' ? 'drawer' : 'column';
        if (host && el.parentNode !== host) host.appendChild(el);
        const was = el.classList.contains('is-drawer');
        el.classList.toggle('is-drawer', place === 'drawer');
        // the feed of the sidebar of a wide window (wc-panel.js)
        const wasSidebar = el.classList.contains('is-sidebar');
        el.classList.toggle('is-sidebar', place === 'drawer' && !!scroller);
        seat();
        paintHead();
        // The drawer and the column draw the rows apart (the feed of the drawer has ⋯ on every row, no chips): a move
        // between them draws the list again.
        if (was !== (place === 'drawer')) { if (search && search.isOpen) search.close(); paintChips(); if (answer) repaint(); }
        // the sidebar and the drawer of a narrow window: the order of a list that stands, the order of a list that opens
        else if (wasSidebar !== el.classList.contains('is-sidebar')) { paintChips(); if (answer) { if (!standing()) needsFreeze = true; repaint(); } }
        body.scrollTop = top;
      },
      get place() { return place; },
      // The field of the search somewhere else (the bar 52 of the sidebar, wc-panel.js); null — back over the list.
      searchIn(host) {
        fieldHost = host || null;
        if (search) (fieldHost || searchHost).appendChild(search.field);
        paintHead();
      },
      // ⌘K and the loupe of a folded sidebar: the field takes the keys (made if not yet).
      searchFocus() {
        if (place !== 'drawer') return false;
        searchOn();
        if (!search) return false;
        search.focus();
        return true;
      },
      get searching() { return !!(search && search.isOpen && search.query); },
      set onSearch(fn) { onSearch = typeof fn === 'function' ? fn : null; },
      get selected() { return selected; },
      // A row of lex_flow drawn as this list draws it (the lists and folders of the board, wc-messenger.js).
      rowOf: (r) => lineOf(r),
      // The row of a chat of Lex among the portions read, or null; nameOf — what its line is called now: its name, the first
      // words of a chat with none yet, the name of a feed of the base ('' — no such row). The head of its block and the window of
      // Lex say the same (webchat/wc-board-chat.js lexName); onRows(fn) → off — told when it may have changed.
      rowFor: (key) => rows.find((r) => r.kind === 'lex' && String(r.key) === String(key)) || null,
      nameOf(key) {
        const r = this.rowFor(key);
        if (!r || !r.chat || !lex || !deps.itemOf) return '';
        return isFeed(r) ? r.who : lex.titleOf(lexItem(r));
      },
      onRows(fn) { rowsFns.add(fn); return () => rowsFns.delete(fn); },
      // The people's sections with a chip: [{ id, title }] (the folders a tile of the board can show).
      get chips() { return served.filter((s) => s.tab).map((s) => ({ id: s.id, title: s.title })); },
      // The account has chats with people (decision 14): «Today» and «Flow» are its.
      get hasPeople() { return sections.length > 0; },
      get hasTabs() { return sections.length > 0; },
      setSections(list) {
        served = (Array.isArray(list) ? list : []).filter((s) => s && isPeopleSection(s.id))
          .map((s) => ({ id: s.id, title: s.title || s.id, tab: s.tab !== false }));
        sections = chipList();
        selectWanted();
      },
      // The row of tabs of the account (webchat/wc-folders.js, what it shows now — a command laid over the server's state):
      // t = { row: [{ id, title }], keysOf(id) }, null — not known (a server before it). The chips and what a row stands in.
      setTabs(t) {
        const next = t && Array.isArray(t.row) ? { row: t.row.map((x) => ({ id: String(x.id), title: String(x.title || '') })), keysOf: t.keysOf } : null;
        const sig = (v) => (v ? JSON.stringify(v.row.map((x) => [x.id, x.title, x.id.startsWith('own:') && v.keysOf ? [...(v.keysOf(x.id) || [])].sort() : 0])) : '');
        if (sig(next) === sig(rowTabs)) return;
        rowTabs = next;
        sections = chipList();
        rows = mergePinned();
        selectWanted();
      },
      select,
      // A tab of the account's row picked from its menu (a folder just made, a tab put back): chosen as soon as it stands there.
      pickTab(id) {
        chosen = chipOf(id);
        if (known(chosen)) select(chosen);
      },
      // «New chat» and a notification: «All», at its top.
      toAll() {
        // The sidebar stands beside whatever opens: the word stays his, only the archive gives way to the list.
        if (standing()) { closeArchive(); return; }
        chosen = null;
        closeArchive(true);
        freeze();
        tops.set(ALL, 0);
        select(ALL, true);
        body.scrollTop = 0;
      },
      setActive(on) {
        if (active === !!on) return;
        const top = tops.get(`shown:${selected}`);
        const rowsThen = left.get(selected);
        if (!on) { tops.set(`shown:${selected}`, body.scrollTop); left.set(selected, seenNow()); }
        active = !!on;
        // The list came on the screen: «All» takes its order anew — now, and from the read of its coming (`open`).
        if (active && answer) { open(); dirty = true; }
        else if (active) needsFreeze = true;
        if (active && dirty && answer) { dirty = false; paint(); }
        // Coming on: read anew if old; going off reads nothing (the lists that want the answer keep what they have).
        sync(active);
        if (active && top != null) { body.scrollTop = top; standBy(rowsThen); }
        if (active && picked != null) seek(picked);
      },
      // The one answer of lex_flow for the other lists of the page (wc-messenger.js): want(who, on) — `who` needs the
      // answer now (the part reads and follows the signals for it), answer — the first portion, onAnswer(fn) → off —
      // fn(answer) at every new one.
      feed: {
        get answer() { return answer; },
        want(who, on) {
          const was = wanted.size > 0;
          if (on) wanted.add(who); else wanted.delete(who);
          if ((wanted.size > 0) !== was) sync(true);
        },
        onAnswer(fn) { answerFns.add(fn); return () => answerFns.delete(fn); },
        // The rows of the feed with a mark now (a yellow number or a dot) and the chats read but not answered, in the order
        // of Waiting (`notices`: numbers, yellow dots, blue dots, the freshest first in each); null — no answer yet.
        marked: () => (answer ? notices(rows, sharesNow()) : null),
        // The mark of a row there: 'number', 'waiting' (a yellow dot), 'done' (a blue dot) or null.
        notice: (r) => noticeOf(r, sharesNow()),
        // The number of the head: how many rows are on the icon (the sum of their shares, one each); a server before the
        // shares — the sum of the yellow numbers of the rows, as before (the dots count nothing).
        numbers: () => {
          if (!answer) return 0;
          const bc = sharesNow();
          return rows.filter(marked).reduce((n, r) => n + (bc ? shareOf(r, bc) : numberOf(r)), 0);
        },
        // A row's yellow number in the block «Notifications»: its messages (0 — no share of the icon, its dot stays); null — unknown.
        share: (r) => { const bc = sharesNow(); return bc ? shownOf(r, bc) : null; },
        // A row as the drawer draws it, with its ⋯ (the block «Notifications» of Today).
        line: (r) => { const el = r && typeof r === 'object' ? dressed(lineOf(r), true) : null; return el ? ruleDots(el, r) : null; },
      },
      get archiveOpen() { return archiveOpen; },
      get titlesRev() { return titlesRev; },
      // Flow is on the screen (the column, or the drawer open) and follows the server.
      get active() { return active; },
      closeArchive() { closeArchive(); },
      // The numbers of the unread came: the chips count again, the lines repaint their own slots; the list is drawn again only
      // when its order or a mark changed — a row that came up without new activity (Mark as unread) goes up; one read stays where
      // it stood in a list that opens (`arrange`), goes down in the sidebar (`rolling`).
      repaintChips() {
        if (!sections.length && place === 'column') return;
        if (active && allOrdered() && !archiveOpen && answer && allSig(allNow()) !== allDrawn) repaint(); else paintChips();
      },
      // The read of the start: a read in flight (the list came on the screen first) answers it.
      warm() { return reload(true); },
      reload,
      // A chat of a person read here, or a text sent to it from here (wc-app.js, «Своё эхо»): its line shows it at once.
      // o: { read: true } | { sent: text }.
      markLocal(key, o) {
        const k = String(key || '');
        if (!k || !o) return;
        const was = locals.get(k) || { read: false, sent: null };
        const next = { read: was.read || !!o.read, sent: o.sent ? { text: String(o.sent), at: Date.now() } : was.sent, until: Date.now() + LOCAL_MS };
        locals.set(k, next);
        if (!answer) return;
        const before = answer;
        answer = withLocal(answer);
        if (answer === before) return;
        rows = mergePinned();
        drawn = drawnText();
        repaint();
        tellAnswer();
      },
      // Pin or Unpin of a chat of Lex from its menu, at once: on — true or false while the press is on its way; 'sent' —
      // the server took it (the next read confirms it); null — the server refused, the server's state again.
      markPinned(key, on) {
        const k = String(key);
        if (on === 'sent') { const o = pins.get(k); if (o) o.at = Date.now(); return; }
        if (on === null) pins.delete(k); else pins.set(k, { on: !!on, at: Infinity });
        if (!answer) return;
        rows = mergePinned();
        drawn = drawnText();
        repaint();
        tellAnswer();
      },
      // The chat open beside the list: its row stands picked.
      pick(key) {
        const was = picked;
        picked = key == null ? null : String(key);
        // The chat left — closed, or another opened — was read beside the list: the rows take their seats now and it
        // slides down to its place (Gennady 15.12.2026, 21:25; while it is open beside the list it stands). In the sidebar the
        // seats roll by themselves (`rolling`): the row left goes down at the next drawing, this one.
        if (was != null && picked !== was && answer && active && answeredOnce) { if (!standing()) freeze(true); repaint(); }
        markPicked(picked !== was);
        // (the sidebar shows the row where it stands: no portion is read to find the chat of a block)
        if (picked != null && picked !== was && !standing()) seek(picked);
      },
      // The server named conversations (WC_TITLES_FILLED): { id → title }.
      titles(map) {
        let hit = false;
        for (const [id, t] of map) { titled.set(id, t); if (lexItems.has(id)) hit = true; }
        if (map.size) titlesRev += 1;
        if (hit) repaint();
        if (map.size) tellRows();
      },
      // The line of one chat of a person (an element of people_home), drawn and opened by its section: the blocks
      // «Today» draw the chats that wait for Gennady with it (lex-today.js). null — no section.
      line: (c) => (c && typeof c === 'object' ? personLine(c, 'people') : null),
      // The line of a task chat of an agent (a row `agent` of lex_flow), as Flow draws it: the block «Agent chats» of the
      // boards (wc-messenger.js, zahod 4 of docs/archive/PLAN-HOME-BLOCKS.md).
      agentLine: (r) => (r && typeof r === 'object' && r.kind === 'agent' ? agentRow(r) : null),
      isPeople: isPeopleSection,
    };
  }

  // ── The parts of a row and of a chat not open yet, shared with the lists of the blocks (webchat/wc-messenger.js,
  // wc-board-chat.js, wc-board-doc.js; moved here from lex-tiles.js, 18.12.2026) ──
  // A row that comes out as a block of its own, held and moved (lex-blocks.js pullBlock); its press stays its own.
  function pullable(el, spec) {
    if (el && spec) { el.dataset.boardPull = '1'; el.__boardPull = spec; }
    return el;
  }
  // The share of the icon of a row (the yellow number), or its own number turned into the dot (share 0); null — as drawn.
  function noticeShare(el, share) {
    const S = global.LexSection;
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
    const n = S.make('span', `lex-section-count lex-flow-share${share > 9 ? ' is-wide' : ''}`, share > 99 ? '99+' : String(share));
    n.setAttribute('aria-label', `${share} on the icon`);
    const at = own || el.querySelector('.lex-section-count, .lex-status-dot');
    for (const x of el.querySelectorAll('.lex-section-count, .lex-status-dot')) if (x !== at) x.remove();
    const place = at ? at.parentNode : S.badgePlace(el);
    if (at) at.replaceWith(n); else if (place) place.appendChild(n);
    el.dataset.unreadHost = '';
    el.classList.remove('has-dot');
    el.classList.add('has-count');
  }
  // The mark of a row of All (Gennady 14.12.2026): 'number' — the yellow number of its share of the icon; 'waiting' or
  // 'done' — its own number turns into the dot, a row with no mark gets the status dot of the level; null — as before.
  function noticeMark(el, level, share) {
    if (!el) return;
    if (!level || level === 'number') { if (level !== 'number' || share > 0) noticeShare(el, share); return; }
    noticeShare(el, share == null ? null : 0);
    if (el.querySelector('.lex-section-count:not([hidden]), .lex-status-dot:not([hidden])')) return;
    const place = global.LexSection.badgePlace(el);
    if (!place) return;
    const d = global.LexSection.statusDot(level);
    d.classList.add('lex-flow-notice-dot');
    place.appendChild(d);
  }
  // The last turns of a chat (folder_item / profi_item) as the bubbles of peek: { out, text, status }; the twelve newest.
  function peekTurns(turns) {
    return (Array.isArray(turns) ? turns : []).filter((t) => t && typeof t === 'object' && !t.hide && (t.role === 'user' || t.role === 'assistant')).slice(-12).map((t) => {
      const files = (Array.isArray(t.attachments) ? t.attachments : []).filter((a) => a && (a.path || a.url));
      const text = String(t.shown || t.content || '').replace(/<\/?[a-z]+(?:_[a-z]+)+>/gi, '').trim();
      return { out: t.role === 'assistant' || t.origin === 'folder_out' || t.origin === 'profi_sent', text: text || (files.length ? (files[0].name || 'File') : ''),
        status: typeof t.status === 'string' && t.status ? t.status : null };
    });
  }
  // A chat not open yet, as it will stand: its last messages as the bubbles of the live chat and the field «Message …»
  // under them, with the buttons of the field of every chat — «+» at the left, the microphone and the live conversation
  // at the right (webchat/index.html .wc-composer; no live conversation in a chat of an agent, o.noVoice); a press on
  // the field opens it. o: { turns: [{ out, text }], hint, onCompose, noVoice }. (The field had only the hint and an arrow
  // of sending: two looks of one field — the tester of the voice, 19.12.2026, a window of 1100 × 720.)
  const PLUS_D = ['M12 5v14', 'M5 12h14'];
  const MIC_D = ['M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0Z', 'M5 11a7 7 0 0 0 14 0', 'M12 18v4'];
  const WAVE_D = ['M4 10v4', 'M8 6v12', 'M12 3v18', 'M16 6v12', 'M20 10v4'];
  function peek(o) {
    o = o || {};
    const S = global.LexSection;
    const M = global.LexMessage;
    const box = S.make('div', 'lex-chat-preview');
    const msgs = S.make('div', 'lex-chat-preview-msgs');
    for (const t of Array.isArray(o.turns) ? o.turns : []) {
      const text = String((t && t.text) || '').trim();
      if (text) msgs.appendChild(M.bubble({ side: t.out ? 'out' : 'in', text, format: 'markdown' }));
    }
    box.appendChild(msgs);
    if (o.onCompose) {
      const f = S.make('button', 'lex-chat-preview-cmp');
      f.type = 'button';
      f.setAttribute('aria-label', o.hint || 'Message');
      const btn = (d, cls) => { const b = S.make('span', `lex-chat-preview-cmp-btn${cls ? ` ${cls}` : ''}`); b.appendChild(S.markSvg(d, 20, 2)); return b; };
      f.append(btn(PLUS_D, 'is-plus'), S.make('span', 'lex-chat-preview-cmp-hint', o.hint || 'Message…'), btn(MIC_D, 'is-mic'));
      if (!o.noVoice) f.appendChild(btn(WAVE_D, 'is-voice'));
      f.addEventListener('click', (e) => { e.stopPropagation(); o.onCompose(); });
      box.appendChild(f);
    }
    return box;
  }

  // The pure rules, for the check of the part (dev-tools/test-lex-flow.mjs).
  global.LexFlow = { create, isPeopleSection, merge, shown, chipCount, marked, notices, noticeOf, allMark, shownOf, tierOf, arrange, isLate, seated, anchor, roll, says, TIER, CALENDAR_KEY, CHIPS: { ALL, WAITING, LEX, PEOPLE }, pullable, noticeMark, peek, peekTurns };
})(typeof window !== 'undefined' ? window : globalThis);
