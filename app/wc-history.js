// webchat/wc-history.js — беседы: как читается их список, как открывается одна
// из них и что о её реплике страница ещё имеет право сказать серверу.
//
// ── СПИСОК СОБИРАЕТ СЕРВЕР, А НЕ ЭТОТ ФАЙЛ ──────────────────────────────────
// Раньше здесь лежала вторая реализация договора: файл сам решал, что считать
// беседой (classifyKey), сам вычитывал ВСЕ реплики аккаунта одним запросом и
// группировал их в список, сам доставал первую фразу каждой безымянной беседы
// и держал её в кэше. То же самое, по-своему, делали расширение и айфон — три
// реализации, которые расходились молча и упирались в предел 1000 строк.
//
// Теперь список — одна короткая строка на беседу — приходит из
// public.list_chats порциями по курсору (supabase/migrations/list_chats_rpc.sql).
// Ни превью, ни текста реплик в нём нет: поверхностям больше нечего вычислять,
// а значит и расходиться нечему. Переименование и скрытие ушли туда же — в
// rename_chat и set_chat_hidden; клиентских прав записи на public.chats нет
// вовсе, и подделать порядок списка или чужое имя нечем.
//
// ЧТО ОСТАЛОСЬ ЗА ЭТИМ ФАЙЛОМ: ОДНА беседа — её реплики и переписки её
// заготовок в режиме «отдельный разговор» (поле apart) на чтение, две команды по ней («стоп», «приложил картинку») — и заведение
// строки сеанса. Сами реплики страница НЕ ПИШЕТ (шаг 9
// docs/PLAN-SERVER-HISTORY.md): вопрос и ответ заводит и наполняет llm-proxy
// по ходу ответа, голосовые реплики — слушатель voice-watch, а права писать в
// таблицу реплик у приложения нет вовсе — прямая запись отвечает «нет прав».
//
// ── Имя беседы ──────────────────────────────────────────────────────────────
// Имя считается на сервере ОДИН РАЗ и там же хранится (docs/PLAN-CHAT-LIST.md,
// решение 2). Клиент его не придумывает: он только просит посчитать
// (`requestTitle`) для тех строк списка, что пришли с `title_pending`.
(function (global) {
  'use strict';

  const TAG = '[wc-history]';
  const A = () => global.LexWebAuth;
  // A failure kept quiet here tells its place (lex-busy.js, «A failure leaves a trace»).
  const fault = (place, err) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault(place, err); };

  // ── Ключ беседы ──────────────────────────────────────────────────────────
  //
  // ЧТО СЧИТАЕТСЯ беседой, решает база и решает ОДИН РАЗ, при записи реплики
  // (chats_table.sql: lex_chat_key_kind, lex_chat_parent_key). Здесь этого
  // разбора больше нет — он и был той второй реализацией. Осталось ровно то,
  // что нужно, чтобы ОТКРЫТЬ беседу и продолжить её.

  // Беседа, начатая основным чатом. Число после префикса — public.sessions.id,
  // платёжный сеанс; поэтому ключ нельзя отчеканить раньше первого сообщения.
  const STANDALONE_PREFIX = '__lex_standalone__';

  const keyForSession = (sessionId) => STANDALONE_PREFIX + sessionId;

  // Номер сеанса из ключа. Читается из САМОГО ключа, а не через разбор вида
  // беседы: открытая беседа обязана прикрепиться к своему сеансу, иначе
  // следующее сообщение уедет в новый и лента разорвётся надвое.
  function sessionIdOfKey(id) {
    if (typeof id !== 'string') return null;
    // An order chat of the Profi.ru section and a chat of a folder keep their session the same way.
    const profi = id.match(/^__lex_profi__(\d+)$/) || id.match(/^__lex_folder__(\d+)$/);
    if (profi) return Number(profi[1]);
    if (id.indexOf(STANDALONE_PREFIX) !== 0) return null;
    const tail = id.slice(STANDALONE_PREFIX.length);
    return /^\d+$/.test(tail) ? Number(tail) : null;
  }

  // ── Чем «занята» беседа: страница или видео ──────────────────────────────
  //
  // ВИД БЕСЕДЫ ПРИХОДИТ СТРОКОЙ СПИСКА, а не выводится здесь из формы ключа.
  // Раньше выводился — и это было опасно ровно тем, чем опасен любой
  // догадывающийся классификатор: ключ, не похожий ни на что знакомое,
  // объявлялся видео, и интерфейс сочинял для него адрес youtube.com/watch.
  // `hint` — это `kind` и `attachment_url` из list_chats, то есть ответ
  // сервера. Подсказки нет — привязки нет тоже: беседа без строки в списке
  // только что заведена, и привязки у неё физически ещё не бывает.
  //
  // Строка сеанса читается ТОЛЬКО ради заголовка страницы: адрес уже пришёл со
  // списком, а названия в нём нет. Это один запрос на ОТКРЫТУЮ беседу, а не на
  // каждую строку списка, — та цена, из-за которой список уехал на сервер,
  // здесь не платится.
  async function attachmentOf(key, hint) {
    const kind = hint && hint.kind;
    if (kind === 'video') {
      const videoId = String(key).slice(0, 11);
      return {
        kind: 'video',
        videoId,
        url: (hint && hint.url) || 'https://www.youtube.com/watch?v=' + videoId,
        title: '',
      };
    }
    if (kind !== 'page') return null;
    const sid = sessionIdOfKey(key);
    const fallback = (hint && hint.url) ? { kind: 'page', url: hint.url, title: '' } : null;
    if (sid == null) return fallback;
    let row = null;
    try {
      const rows = await get('/rest/v1/sessions?select=page_url,page_url_full,page_title&id=eq.'
        + encodeURIComponent(sid));
      row = Array.isArray(rows) ? rows[0] : null;
    } catch (_) {
      // Заголовок не прочитался — показываем адрес, который уже есть. Полоска
      // без названия лучше отсутствующей полоски.
      return fallback;
    }
    // Ссылка ведёт по ПОЛНОМУ адресу (page_url_full.sql). `page_url`
    // нормализован — он ключ поиска, и у приложения, адресующего документ
    // после '#', указывает на само приложение, а не на документ: беседа про
    // письмо уводила бы в ящик. У бесед до той миграции полного адреса нет.
    const url = (row && (row.page_url_full || row.page_url)) || (hint && hint.url) || '';
    if (!url) return null;
    return { kind: 'page', url, title: (row && row.page_title) || '' };
  }

  // ── REST ─────────────────────────────────────────────────────────────────

  function accountId() {
    const s = A().session();
    return (s && s.user && s.user.id) || null;
  }

  async function rest(path, init) {
    const token = await A().validToken();
    if (!token) throw new Error('no valid session');
    const { sent, ...opts } = init || {};
    const going = fetch(A().supabaseUrl() + path, Object.assign(opts, {
      headers: Object.assign({
        apikey: A().anonKey(),
        Authorization: 'Bearer ' + token,
      }, opts.headers || {}),
    }));
    // The request has left the page.
    if (sent) sent();
    const resp = await going;
    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      // status — the HTTP word; hint — the base's own word of a refusal (PostgREST, `hint`); body — the whole answer, for
      // the words of a refused send (LexErrorText.sendRefusal: `message` of the base, cut off at 160 in the message).
      let hint = '';
      try { hint = String((JSON.parse(body) || {}).hint || ''); } catch (_) { hint = ''; }
      throw Object.assign(new Error('HTTP ' + resp.status + ' ' + path.split('?')[0] + ' ' + body.slice(0, 160)), { status: resp.status, hint, body: body.slice(0, 4000) });
    }
    if (resp.status === 204) return null;
    const text = await resp.text();
    return text ? JSON.parse(text) : null;
  }

  const get = (path) => rest(path);

  // The copies of what the screens show (lex-reads.js): written HERE, where the page calls the
  // server, for every answer to a name in LexReads.KEPT, whoever asked for it. Nothing else on
  // the page writes a copy. In WcStore under the account; a change of account wipes them.
  const copies = global.LexReads.create({
    storage: { run: (mode, fn) => global.WcStore.run(mode, fn) },
    account: accountId,
  });

  async function post(path, body, prefer, signal) {
    const out = await rest(path, {
      method: 'POST',
      ...(signal ? { signal } : {}),
      headers: Object.assign({ 'Content-Type': 'application/json' }, prefer ? { Prefer: prefer } : {}),
      body: JSON.stringify(body),
    });
    const name = global.LexReads.nameOfPath(path);
    if (name && global.LexReads.KEPT[name]) copies.keep(name, body, out);
    return out;
  }

  // The writes whose signals are this window's own echo (02.12.2026, docs/spec/20-chat.md «Чаты на доске», «Своё эхо»): the
  // base puts the header into every signal the write gives (lex_signal, chat_open_fast.sql), and the lists of the window
  // do not read themselves again for it — the window shows what it did by itself (the line read, the text sent). One mark
  // for the page and its frames of the board: a frame takes the page's.
  const ECHO = new Set(['lex_chat_seen', 'profi_send_text', 'lex_badge_dismiss']);
  function echoId() {
    try { if (global.parent && global.parent !== global && global.parent.WcHistory) return global.parent.WcHistory.echoId(); } catch (_) { /* another origin */ }
    if (!global.__lexEcho) global.__lexEcho = `w${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36)}`;
    return global.__lexEcho;
  }

  // News: its database functions and its one server call (lex-news.js).
  const rpc = (name, args, signal) => (ECHO.has(name)
    ? rest('/rest/v1/rpc/' + name, { method: 'POST', ...(signal ? { signal } : {}), headers: { 'Content-Type': 'application/json', 'x-lex-echo': echoId() }, body: JSON.stringify(args || {}) })
    : name === 'lex_flow' && flowFirstAsk(args) ? flowFirst(args, signal)
    : name === 'lex_flow' ? flowPlain(args, signal)
    : name === 'folder_item' && chatAsk(args) ? chatByMarks(args, signal)
    : post('/rest/v1/rpc/' + name, args || {}, null, signal));

  // «Flow» by its changes (supabase/migrations/flow_changes.sql, 03.12.2026; docs/spec/20-chat.md, «Поток»): the first
  // portion of lex_flow is asked as lex_flow_changes with the marks of the rows this window holds, and the server answers
  // whole only the rows that changed (Gennady's list: 352 KB at every read → 1.5 KB when nothing changed, ~9 KB for one
  // row). The rows come lean (lex_flow_lean) and are put back here (flowExpand), so every part of the page — Flow, the
  // lists of the board, the copy on the device — takes the rows of lex_flow as before. The next portions (a cursor) are
  // lex_flow itself. A base without lex_flow_changes (the standby side, one of before) answers 404: lex_flow, as before.
  // p_calendar (notification_levels.sql, 10.12.2026): the row «Calendar» in the feed; a base before it knows no such
  // argument (404 PGRST202) — the feed is asked without it from then on, the drawer stays as before.
  const flowFirstAsk = (args) => !args || Object.keys(args).every((k) => k === 'p_filter' || k === 'p_calendar');
  let calendarOld = false;
  const noCalendar = (e) => !!e && (e.status === 404 || /PGRST202|p_calendar/.test(String(e.message || '')));
  const flowArgs = (args) => {
    const a = Object.assign({}, args || {});
    if (calendarOld) delete a.p_calendar;
    return a;
  };
  // lex_flow itself (the next portions, a base without lex_flow_changes): without p_calendar on a base before it.
  async function flowPlain(args, signal) {
    try { return await post('/rest/v1/rpc/lex_flow', flowArgs(args), null, signal); } catch (e) {
      if (calendarOld || !(args && 'p_calendar' in args) || !noCalendar(e)) throw e;
      calendarOld = true;
      return post('/rest/v1/rpc/lex_flow', flowArgs(args), null, signal);
    }
  }
  const FLOW_MARK = /^[0-9a-f]{12}$/;
  let flowHeld = null;   // { account, filter, rows }: the rows of the last answer, put back, each with its mark h
  let flowOld = false;
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  // A lean row back to the row of lex_flow (what lex_flow_lean took because it repeats another field, not null).
  function flowExpand(x) {
    const r = Object.assign({}, x);
    if (r.kind === 'person' && r.line && typeof r.line === 'object') {
      const l = Object.assign({}, r.line);
      if (!own(l, 'at') && r.at != null) l.at = r.at;
      if (!own(l, 'title') && r.title != null) l.title = r.title;
      if (!own(l, 'last') && r.sub != null) l.last = r.sub;
      if (!own(l, 'photo') && r.face && r.face.photo != null) l.photo = r.face.photo;
      r.line = l;
    } else if (r.kind === 'agent' && r.agent && typeof r.agent === 'object') {
      const a = Object.assign({}, r.agent);
      if (!own(a, 'name') && r.title != null) a.name = r.title;
      if (!own(a, 'chatKey') && r.key != null) a.chatKey = r.key;
      if (!own(r, 'face') && typeof a.key === 'string') r.face = { agent: a.key };
      r.agent = a;
    } else if (r.kind === 'lex' && r.chat && typeof r.chat === 'object') {
      const c = Object.assign({}, r.chat);
      if (!own(c, 'chat_key') && r.key != null) c.chat_key = r.key;
      if (!own(c, 'last_at') && r.at != null) c.last_at = r.at;
      if (!own(c, 'pinned') && r.pinned != null) c.pinned = r.pinned;
      if (!own(r, 'face') && typeof c.kind === 'string') r.face = { chat: c.kind };
      r.chat = c;
    }
    return r;
  }
  async function flowFirst(args, signal, whole) {
    const filter = (args && args.p_filter) || 'all';
    if (flowOld) return flowPlain(args, signal);
    const who = accountId();
    let rows = null;
    if (!whole) {
      rows = flowHeld && flowHeld.account === who && flowHeld.filter === filter ? flowHeld.rows : null;
      if (!rows) {
        // After a restart: the copy on the device, when it was written from these marks (a copy of before has none).
        const copy = await copies.kept('lex_flow', { p_filter: filter }).catch(() => null);
        const list = copy && Array.isArray(copy.rows) ? copy.rows : [];
        if (list.length && list.every((x) => x && FLOW_MARK.test(String(x.h || '')))) rows = list;
      }
    }
    let out;
    const ask = () => rest('/rest/v1/rpc/lex_flow_changes', {
      method: 'POST', ...(signal ? { signal } : {}), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ p_filter: filter, p_have: rows ? rows.map((x) => x.h).join('') : '' },
        args && args.p_calendar === true && !calendarOld ? { p_calendar: true } : {})),
    });
    try {
      out = await ask();
    } catch (e) {
      // a base before p_calendar: the same ask without it (its rows, marked as before, stand)
      if (e && e.status === 404 && !calendarOld && args && args.p_calendar === true) {
        calendarOld = true;
        try { out = await ask(); } catch (e2) {
          if (e2 && e2.status === 404) { flowOld = true; return flowPlain(args, signal); }
          throw e2;
        }
      } else if (e && e.status === 404) { flowOld = true; return flowPlain(args, signal); }
      else throw e;
    }
    if (!out || typeof out !== 'object') return out;
    let next;
    if (out.same === true) next = rows || [];
    else {
      const byMark = new Map((rows || []).map((x) => [x.h, x]));
      next = [];
      for (const x of Array.isArray(out.rows) ? out.rows : []) {
        if (typeof x !== 'string') { next.push(flowExpand(x)); continue; }
        const r = byMark.get(x);
        // A mark this window does not hold (the held rows changed while the read was on its way): the whole list again.
        if (!r) { if (whole) throw new Error('lex_flow_changes: a mark nobody sent'); flowHeld = null; return flowFirst(args, signal, true); }
        next.push(r);
      }
    }
    const answer = Object.assign({}, out, { rows: next });
    delete answer.same;
    flowHeld = { account: who, filter, rows: next };
    copies.keep('lex_flow', { p_filter: filter }, answer);
    // Each asker its own: a list drawn may be changed by its window, the rows held here may not.
    return JSON.parse(JSON.stringify(answer));
  }

  // ── A chat of a person by its changes (supabase/migrations/folder_item_known.sql, folder_item_known_money.sql) ──
  // Every signal about the chat read its whole window again — the messages, the looks and the channels of all its messages,
  // the priced step of every answer of Lex in it: 473 KB on the average and up to 1.1 MB, 591 MB on 29.12.2026, half of all
  // the Mac app read that day. The iPhone reads such a chat by fingerprints since 15.12 (ChatStore+FolderFresh.swift); the
  // page does the same here: folder_item_known is asked with the marks of what the device holds, the server sends only what
  // it does not, and the whole answer of folder_item is put together again — every part of the page takes it as before.
  //   What the device holds is its copy (lex-reads.js), not the memory of this window: so the first reading of a chat after
  // its opening or a restart is short too, and the window and the frames of the board share it. A row, an entry of a map
  // (`looks` — reactions, read marks, quotes, edits; `channels`), a priced answer each carry the mark of their own text as
  // the server has it: a change of any of them is another mark, and what left the chat is not among the marks of the answer.
  //   `h` — the mark, in the row and in the priced answer; `rowMarks` of the answer — { looks: { uid: h }, channels: { uid: h } }.
  // A reading of the last few messages (the tile of a chat) is folder_item itself. A base without the function or without its
  // p_money_rows (404), a refusal of the function (a right, a fault in it), an answer the chat cannot be put together from —
  // folder_item, the whole chat, as before. No sign-in, no network, a reading taken back: the error goes on, as before.
  const CHAT_WINDOW = 40;     // fewer messages than this is the end of a chat, not the chat (lex-reads.js SHORT)
  const COPY_WAIT_MS = 400;   // a storage that does not answer does not hold the reading: it goes whole, as before
  const CHAT_MAPS = ['looks', 'channels'];
  const CHAT_MARK = /^[0-9a-f]{16}$/;
  let chatOld = false;
  const chatAsk = (args) => !chatOld && !!(args && args.p_chat_key) && !(args.p_limit != null && Number(args.p_limit) < CHAT_WINDOW);
  const marked = (x) => !!x && typeof x === 'object' && CHAT_MARK.test(String(x.h || ''));
  // A copy → what it holds by the marks, or null: no copy, or one written before the marks.
  function chatHeld(v) {
    const chat = v && v.chat;
    const conv = chat && chat.conversation;
    if (!conv || !Array.isArray(conv.turns) || !v.rowMarks || typeof v.rowMarks !== 'object') return null;
    const held = { rows: new Map(), answers: new Map(), looks: new Map(), channels: new Map() };
    for (const r of conv.turns) if (marked(r)) held.rows.set(r.h, r);
    for (const a of chat.money && Array.isArray(chat.money.answers) ? chat.money.answers : []) if (marked(a)) held.answers.set(a.h, a);
    for (const map of CHAT_MAPS) {
      for (const [uid, h] of Object.entries(v.rowMarks[map] || {})) if (CHAT_MARK.test(h) && v[map] && own(v[map], uid)) held[map].set(h, [uid, v[map][uid]]);
    }
    held.known = [].concat(...Object.values(held).map((m) => [...m.keys()]));
    return held.known.length ? held : null;
  }
  // The answer of folder_item_known with the parts held → the answer of folder_item, or null: a part is neither here nor there,
  // or it says what goes and not of what (a list with no marks of the whole): it may lack anything.
  function chatWhole(out, held) {
    const conv = out && out.chat && out.chat.conversation;
    if (!conv || !Array.isArray(conv.turns)) return out;   // an answer with no window (the chat moved or is gone): as it came
    if (!Array.isArray(conv.hs)) return null;
    const list = (came, hs, have) => {
      const by = new Map((Array.isArray(came) ? came : []).map((r) => [r && r.h, r]));
      const all = hs.map((h) => by.get(h) || (have && have.get(h)));
      return all.every(Boolean) ? all : null;
    };
    const { hs, ...conversation } = conv;
    conversation.turns = list(conv.turns, hs, held && held.rows);
    if (!conversation.turns) return null;
    const chat = Object.assign({}, out.chat, { conversation });
    if (chat.money && Array.isArray(chat.money.answers) && !Array.isArray(chat.money.answers_hs)) return null;
    if (chat.money && Array.isArray(chat.money.answers_hs)) {
      const { answers_hs: priced, ...money } = chat.money;
      money.answers = list(money.answers, priced, held && held.answers);
      if (!money.answers) return null;
      chat.money = money;
    }
    const whole = Object.assign({}, out, { chat, rowMarks: {} });
    for (const map of CHAT_MAPS) {
      const all = out[`${map}_hs`];
      delete whole[`${map}_hs`];
      if (!Array.isArray(all)) { if (out[map] && typeof out[map] === 'object') return null; continue; }   // the chat has no such map
      const came = out[map] || {};
      whole[map] = {};
      whole.rowMarks[map] = {};
      for (const h of all) {
        const pair = own(came, h) ? came[h] : held && held[map].get(h);
        if (!Array.isArray(pair)) return null;
        whole[map][pair[0]] = pair[1];
        whole.rowMarks[map][pair[0]] = h;
      }
    }
    return whole;
  }
  async function chatByMarks(args, signal) {
    let late;
    const copy = await Promise.race([copies.kept('folder_item', { p_chat_key: args.p_chat_key }).catch(() => null),
      new Promise((done) => { late = setTimeout(done, COPY_WAIT_MS, null); })]);
    clearTimeout(late);
    const held = chatHeld(copy);
    const ask = (known) => rest('/rest/v1/rpc/folder_item_known', {
      method: 'POST', ...(signal ? { signal } : {}), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({}, args, { p_known: known, p_money_rows: true })),
    });
    const before = (over) => post('/rest/v1/rpc/folder_item', over ? Object.assign({}, args, over) : args, null, signal);
    let out;
    try { out = await ask(held ? held.known : []); } catch (e) {
      const st = (e && e.status) || 0;
      if (!st || st === 401 || st === 429 || st >= 502) throw e;   // no answer of the base at all: the way of before has none either
      if (st === 404) chatOld = true;
      return before();
    }
    if (out == null) return out;   // no such chat for this person: the word of folder_item too, nothing to put together
    let whole = null;
    try { whole = chatWhole(out, held); } catch (e) { console.warn(TAG, 'a chat by its changes:', e && e.message); }
    if (!whole) {
      // Cannot be by the function; if it is all the same — the chat whole. The moment of the visit was taken by the first reading.
      whole = await before(args.p_take ? { p_take: false } : null);
      if (args.p_take && whole && whole.chat && out.chat) whole.chat = Object.assign({}, whole.chat, { since: out.chat.since });
      return whole;
    }
    copies.keep('folder_item', args, whole);
    return whole;
  }

  async function newsPost(kind, body) {
    const token = await A().validToken();
    if (!token) throw new Error('no valid session');
    const resp = await fetch(A().supabaseUrl() + '/functions/v1/llm-proxy/' + kind, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: A().anonKey(),
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(body || {}),
    });
    const out = await resp.json().catch(() => null);
    if (!resp.ok) throw new Error((out && out.error) || ('HTTP ' + resp.status));
    return out;
  }

  // The card of a person (supabase/functions/person-card, В7.41): the card, Edit and the marks.
  // A refusal of the server comes back as an Error with its words, to be shown as they are.
  async function personCard(body) {
    const token = await A().validToken();
    if (!token) throw new Error('Sign in again.');
    const resp = await fetch(A().supabaseUrl() + '/functions/v1/person-card', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: A().anonKey(),
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify(body || {}),
    });
    const out = await resp.json().catch(() => null);
    if (!resp.ok) throw new Error((out && out.error) || ('The server of Lex answered ' + resp.status + '.'));
    // Every card that came is kept for the next opening (LexReads.KEPT, `person_card`): a read, an Edit, a mark.
    const key = (body && body.chatKey) || (out && out.card && out.card.chatKey);
    if (key && out && out.card) copies.keep('person_card', { p_chat_key: key }, out);
    return out;
  }

  // Which message a number of an event of the base is (supabase/functions/message-at; a link «…&msg=<number>» of the
  // tools of the base): → { key, uid } — uid as the chat knows it («profi:» + the key of the line of the journal).
  async function messageAt(event, chatKey) {
    const token = await A().validToken();
    if (!token) throw new Error('Sign in again.');
    const resp = await fetch(A().supabaseUrl() + '/functions/v1/message-at', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: A().anonKey(), Authorization: 'Bearer ' + token },
      body: JSON.stringify({ event: Number(event), chatKey: chatKey || null }),
    });
    const out = await resp.json().catch(() => null);
    if (!resp.ok) throw new Error((out && out.error) || ('The server of Lex answered ' + resp.status + '.'));
    return out;
  }

  // ── Sessions ─────────────────────────────────────────────────────────────
  // Not optional bookkeeping: llm-proxy refuses a paid call whose meta carries
  // no session id ('no_session'), so a conversation without a row here cannot
  // talk to the teacher at all. Same insert the extension makes, with
  // session_kind 'standalone' — this page IS the standalone chat.
  // ── Откуда пришла беседа ─────────────────────────────────────────────────
  //
  // Одна и та же страница живёт вкладкой в браузере, окном программы на Маке и
  // приложением на айфоне, и в базе они обязаны различаться: «на телефоне
  // отвечает не так» и «в программе на Маке отвечает не так» — разные жалобы.
  //
  // Спрашиваем ОБОЛОЧКУ, а не браузер. `window.__lexShell` — пометка, которую
  // каждая ставит сама, до первой строчки страницы
  // (ios/LexChat/LexChat/ShellBridge.swift, macos/Sources/LexShell/ShellBridge.swift);
  // её же читает lex-composer-input.js, решая, что делает Enter. Угадывать по
  // строке браузера нельзя: WebKit внутри обеих оболочек один и тот же.
  //
  // ЧЕМ БЫЛО РАНЬШЕ и почему это врало. Раньше здесь спрашивалось «есть ли
  // вокруг мост с именем lex*» — а такой мост ставят ОБЕ оболочки (GoogleAuth
  // называется `lexauth` и там, и там). Поэтому Мак писался в базу как 'ios', и
  // отличить его было нечем. Проверка по мосту оставлена запасной: она
  // отвечает хотя бы «это оболочка, а не браузер», если пометка не доехала.
  const SHELL_PLATFORMS = { ios: 'ios', macos: 'macos' };
  function originOfThisClient() {
    try {
      const shell = global.__lexShell;
      const p = shell && shell.platform ? SHELL_PLATFORMS[String(shell.platform)] : null;
      if (p) return p;
      const h = global.webkit && global.webkit.messageHandlers;
      if (h && (h.lexauth || h.lexhaptics)) return 'ios';
    } catch (_) { /* no shell around the page */ }
    return 'web';
  }

  // Есть ли в базе колонка `origin` (supabase/migrations/session_origin.sql).
  //
  // Домовое правило требует катить миграцию РАНЬШЕ клиента, потому что клиент,
  // пишущий неизвестную колонку, получает отказ вставки — а без строки сеанса
  // беседа вообще не может говорить с учителем (llm-proxy отбивает платный
  // вызов как 'no_session'). Здесь порядок не важен ни в какую сторону: первый
  // отказ ИМЕННО по неизвестной колонке снимает поле и повторяет вставку.
  //
  // Признак живёт В ПАМЯТИ и только тут. В хранилище ему нельзя: он пережил бы
  // применение миграции, и origin остался бы пустым навсегда, ничем себя не
  // выдав. Перезагрузка страницы — и мы снова пробуем как следует.
  let originColumnMissing = false;
  // Чем помечать беседы этой загрузки. null — «спросить оболочку»; строка
  // появляется только после отказа по значению (см. isBadOriginValue) и живёт
  // ровно до перезагрузки страницы, по той же причине, что и признак выше.
  let originValue = null;

  // Отказ по неизвестной колонке — и ТОЛЬКО он. PostgREST отвечает PGRST204,
  // Postgres — 42703, и оба называют колонку. Ловить «любой 400» нельзя:
  // отказом на 400 отвечают и ограничитель частоты, и RLS, и молчаливый
  // повтор спрятал бы настоящую поломку.
  function isUnknownOriginColumn(err) {
    const s = String((err && err.message) || err || '');
    if (!/origin/i.test(s)) return false;
    return /PGRST204/.test(s) || /42703/.test(s)
      || /column .*origin.* does not exist/i.test(s)
      || /could not find the 'origin' column/i.test(s);
  }

  // Колонка есть, а ЗНАЧЕНИЯ она не знает: 'macos' появился в перечне
  // 2026-08-23, и база, где миграция ещё старая, отобьёт вставку нарушением
  // CHECK — код 23514, имя ограничения в тексте отказа. Отдельный случай от
  // неизвестной колонки: там снимается поле целиком, здесь достаточно написать
  // 'web' — беседа с Мака попадёт в общую кучу с браузером, что было правдой
  // до этой правки и уж точно лучше, чем молчащий чат. Без этой ветки цена
  // ошибки — весь продукт на Маке: нет строки сеанса → llm-proxy отбивает
  // платный вызов как 'no_session'.
  function isBadOriginValue(err) {
    const s = String((err && err.message) || err || '');
    return /23514/.test(s) && /sessions_origin_check/i.test(s);
  }

  async function createSession() {
    const account = accountId();
    if (!account) throw new Error('createSession: not signed in');
    const base = {
      account_id: account,
      // NOT the account: `user_id` is the DEVICE, a text column holding a uuid,
      // minted once per browser and NOT NULL. The extension keeps the same
      // notion under storage key 'user_id' (user-id.js). Leaving it out is a
      // 23502 from Postgres, which is how this was found.
      user_id: await deviceIdOnce(),
      session_kind: 'standalone',
      // The column is named extension_version and now carries a web build
      // stamp too. Renaming it would break every already-installed extension
      // writing to the same table.
      extension_version: global.WC_VERSION || 'webchat-dev',
    };

    let rows;
    if (originColumnMissing) {
      rows = await post('/rest/v1/sessions', [base], 'return=representation');
    } else {
      try {
        rows = await post('/rest/v1/sessions',
          [Object.assign({ origin: originValue || originOfThisClient() }, base)], 'return=representation');
      } catch (err) {
        if (isBadOriginValue(err)) {
          // База со старым перечнем. Один раз за загрузку переходим на 'web' и
          // повторяем — см. isBadOriginValue выше.
          originValue = 'web';
          console.warn(TAG, 'sessions.origin не знает значения этой оболочки — миграция session_origin.sql старее клиента; пишу беседы как web');
          rows = await post('/rest/v1/sessions',
            [Object.assign({ origin: originValue }, base)], 'return=representation');
        } else {
          if (!isUnknownOriginColumn(err)) throw err;
          originColumnMissing = true;
          console.warn(TAG, 'sessions.origin отсутствует — миграция session_origin.sql не применена; пишу беседы без пометки источника');
          rows = await post('/rest/v1/sessions', [base], 'return=representation');
        }
      }
    }

    const id = Array.isArray(rows) ? (rows[0] && rows[0].id) : null;
    if (id == null) throw new Error('createSession: no session row returned');
    return id;
  }

  // ── Список, переименование, скрытие — всё это делает сервер ──────────────
  //
  // ПОЧЕМУ ФУНКЦИЯ БАЗЫ, А НЕ ЧТЕНИЕ ТАБЛИЦЫ. Постраничности нужен ПОСТРОЧНЫЙ
  // разбор пары (last_at, id); PostgREST умеет только поколоночные условия, а
  // на совпадающих `last_at` это просто неверно — обход либо зациклится, либо
  // проглотит пачку строк. И предел порции обязан ставить сервер, а не клиент.
  //
  // КУРСОР НЕПРОЗРАЧЕН: клиент возвращает пару последней отданной строки как
  // есть и не разбирает её. Номер страницы здесь не годится — беседа,
  // получившая новую реплику, прыгает наверх, и вторая страница повторила бы
  // строку первой.
  const LIST_PAGE = 30;

  // kept — the first portion as this device kept it (lex-reads.js), or null without one.
  async function listChats(cursor, opts) {
    // The pinned chats first (chat_states.sql): the server puts them at the head of the first
    // portion and leaves them out of the further ones.
    const body = { p_limit: LIST_PAGE, p_pins: true };
    if (cursor && cursor.lastAt) {
      body.p_cursor_last_at = cursor.lastAt;
      body.p_cursor_id = cursor.cursorId;
    }
    let rows;
    if (opts && opts.kept) {
      rows = await copies.kept('list_chats', body);
      if (!Array.isArray(rows)) return null;
    } else {
      rows = (await post('/rest/v1/rpc/list_chats', body)) || [];
    }
    const items = rows.map(itemOf);
    const tail = rows.filter((r) => !r.pinned).pop() || rows[rows.length - 1];
    return {
      items,
      cursor: tail ? { lastAt: tail.last_at, cursorId: tail.cursor_id } : null,
      // «Пришло меньше, чем просили» — единственный честный признак конца.
      // Поэтому предел передаётся ЯВНО: положись мы на умолчание сервера,
      // сравнивать было бы не с чем, и прокрутка дёргала бы сервер без конца.
      done: rows.filter((r) => !r.pinned).length < LIST_PAGE,
    };
  }

  // A row of list_chats (and of list_archived_chats, the same table) as the panel takes it.
  function itemOf(r, archived) {
    return {
      id: r.chat_key,
      kind: r.kind,
      // The title as the screens show it: no Profi.ru order number (lex-agent-words.js).
      title: global.LexAgentWords ? global.LexAgentWords.withoutOrderNo(r.title || '') : r.title || '',
      // Признак, а не пустая строка: заглушку надо рисовать ИМЕННО как
      // заглушку, иначе она станет именем, которого человек не выбирал.
      titlePending: !!r.title_pending,
      attachmentUrl: r.attachment_url || '',
      updatedAt: Date.parse(r.last_at) || 0,
      turnCount: r.turn_count || 0,
      // The state of the chat in the list, the server's (chat_states.sql): pinned, marked unread.
      pinned: !!r.pinned,
      // A chat read here whose «seen» the server has not confirmed yet is not unread, whatever an answer of before says
      // (LexSection.holdRead, the read horizon).
      unread: !!r.unread && !(global.LexSection && global.LexSection.readHeld && global.LexSection.readHeld(r.chat_key)),
      // In the archive or not (chat_archive.sql): the list of the panel has none of the archived ones.
      archived: archived === true,
    };
  }

  // The archive of the panel (chat_archive.sql): the archived conversations, one portion, the last movement first.
  async function listArchivedChats() {
    const rows = (await post('/rest/v1/rpc/list_archived_chats', {})) || [];
    return (Array.isArray(rows) ? rows : []).map((r) => itemOf(r, true));
  }

  // Пустая строка сбрасывает название (сервер кладёт NULL). Длину режет тоже
  // сервер — 200 знаков; решать это не клиенту.
  const renameChat = (chatKey, title) =>
    post('/rest/v1/rpc/rename_chat', { p_chat_key: chatKey, p_title: title });

  // «Человек нажал стоп, увидел столько-то знаков» — первая створка двери для
  // команд (docs/PLAN-SERVER-HISTORY.md §3). Уезжает ОДНО ЧИСЛО и номер
  // операции; текста не шлём — ответ у сервера уже есть. Ход, который сервер не
  // вёл, строки операции не имеет, и вызов молча ничего не делает.
  // sent() — the request has left the page (the stream is cut only after it). It outlives the page (keepalive); no answer in
  // ms (LexStop.deliver gives it) is no answer.
  async function reportStopped(opId, seenChars, sent, ms) {
    const cut = new AbortController();
    const timer = setTimeout(() => cut.abort(new DOMException('timed out', 'TimeoutError')), ms || 4000);
    try {
      return await rest('/rest/v1/rpc/lex_turn_stopped', {
        method: 'POST',
        keepalive: true,
        signal: cut.signal,
        sent,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_op_id: opId, p_seen_chars: seenChars }),
      });
    } finally { clearTimeout(timer); }
  }

  // The quiet watcher of jumps (lex-motion-watch.js, motion_jolts.sql): a batch of jumps, no text — or, empty, only the
  // question whether it is on. keepalive — a tab that hides or closes. → { ok, on, taken, session_max }.
  // The keepalive one starts at once with the pass as it is now (a closing tab has no time to await a fresh pass), as
  // docsBeacon does.
  function motionReport(rows, o) {
    const body = JSON.stringify({ p_rows: Array.isArray(rows) ? rows : [] });
    if (o && o.keepalive) {
      const s = A().session();
      const token = s && s.access_token;
      if (!token) return Promise.reject(new Error('no session'));
      return fetch(A().supabaseUrl() + '/rest/v1/rpc/lex_motion_report', {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', apikey: A().anonKey(), Authorization: 'Bearer ' + token },
        body,
      }).then((r) => (r.ok ? r.json() : null));
    }
    return rest('/rest/v1/rpc/lex_motion_report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  }

  // The recorder of speed (lex-busy.js LexBusy.speed, 12.12.2026): its rows of requests and key actions in one call
  // (lex_speed_report). A window that hides or closes sends with keepalive (the body under 64 KB). A refusal throws:
  // the rows stay kept on the device for the next call.
  function speedReport(rows, o) {
    const body = JSON.stringify({ p_rows: Array.isArray(rows) ? rows : [] });
    if (o && o.keepalive) {
      const s = A().session();
      const token = s && s.access_token;
      if (!token) return Promise.reject(new Error('no session'));
      return fetch(A().supabaseUrl() + '/rest/v1/rpc/lex_speed_report', {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', apikey: A().anonKey(), Authorization: 'Bearer ' + token },
        body,
      }).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return true; });
    }
    return rest('/rest/v1/rpc/lex_speed_report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }).then(() => true);
  }

  // What became of a message by its number (lex_op_state, chat_turn_fate.sql): {status: 'none'}
  // — the server does not have it; 'pending' — still being taken; 'begun' — written, with the
  // answer's text and state (streaming, done, stopped).
  const opState = (opId) => post('/rest/v1/rpc/lex_op_state', { p_op_id: opId });

  // The switcher of the versions of a message (‹ 1 / 2 ›): the server makes that version the selected one and goes
  // down to the newest message under it (select_turn). → { status: 'ok' | 'duplicate' | 'gone' | 'fixed', … }; 'fixed'
  // — a chat with a person went on after the message, its version no longer changes (chat_edit_in_place.sql).
  const selectTurn = (chatKey, uid) =>
    post('/rest/v1/rpc/select_turn', { p_op_id: newUid(), p_chat_key: chatKey, p_turn_uid: uid });

  // The steps of the work of the answers on the screen, in one call (lex_turn_steps_of, chat_turn_steps_of.sql):
  // { turn_uid: [{ seq, id, name, label, line, cc, started_at, done_at, ok, ms }] }; an answer with no steps has no
  // key. The step 'think' is the thinking (lex-turn-work.js draws it as «Thought for Ns»).
  // o.helpers — the steps of the helpers too (a row with `parent`, the totals `meta` on the row of the call;
  // chat_turn_helpers.sql), read only when the steps of an answer with a helper are opened (STANDARD.md В7.138).
  const turnStepsOf = (chatKey, uids, o) =>
    post('/rest/v1/rpc/lex_turn_steps_of', Object.assign({ p_chat_key: chatKey, p_turn_uids: uids }, o && o.helpers ? { p_with_helpers: true } : {}));
  // The copy of a chat's steps on this device (14.12.2026, «без догрузки»; docs/spec/20-chat.md, «Первый кадр чата»): a call
  // names some answers, so the call layer keeps none of it (lex-reads.js, first: p_turn_uids); the chat's steps are
  // kept here merged — every answer read, [] for one with none — and its first frame draws them (wc-app.js).
  // stepsKept(chatKey) → { uid: rows } or null; keepSteps(chatKey, uids, got) — what one call said of these answers.
  const stepsKept = (chatKey) => copies.kept('lex_turn_steps_of', { p_chat_key: chatKey }).catch(() => null);
  let stepsWrites = Promise.resolve();
  function keepSteps(chatKey, uids, got) {
    if (!chatKey || !Array.isArray(uids) || !uids.length || !got || typeof got !== 'object') return stepsWrites;
    // One after another: two answers of the same chat ending together must not write over each other.
    stepsWrites = stepsWrites.then(async () => {
      const had = await stepsKept(chatKey);
      const all = Object.assign({}, had && typeof had === 'object' ? had : {});
      for (const u of uids) all[u] = Array.isArray(got[u]) ? got[u] : [];
      await copies.keep('lex_turn_steps_of', { p_chat_key: chatKey }, all);
    }).catch((err) => fault('copies: the steps of a chat not kept', err));
    return stepsWrites;
  }

  // Скрытие, а не удаление: строки в public.video_chat_turns не трогаются
  // никогда. И оно теперь ОБЩЕЕ для всех устройств, а не своё у каждого, —
  // беседа, убранная здесь, исчезает и в расширении, и на телефоне.
  const setChatHidden = (chatKey, hidden) =>
    post('/rest/v1/rpc/set_chat_hidden', { p_chat_key: chatKey, p_hidden: !!hidden });

  // The menu of a chat (lex-chat-menu.js, В7.33): pin, unpin, read, unread, delete — the common door
  // of every list (chat_states.sql). Delete hides a chat of the model as set_chat_hidden did.
  const chatAct = (chatKey, act) =>
    post('/rest/v1/rpc/chat_act', { p_op_id: (global.LexTurnId ? global.LexTurnId.newOpId() : String(Date.now()) + Math.random()), p_chat_key: chatKey, p_act: act });

  // ── Попросить сервер придумать имя ───────────────────────────────────────
  //
  // Ленивый путь: безымянная беседа получает имя при первом показе в шторке.
  // Считает его llm-proxy — там же, где гейт баланса, цена из public.models и
  // строка в public.calls. Клиент имён не придумывает и мимо гейта не платит:
  // это ровно то, что решение 3 забирает у трёх поверхностей.
  //
  // ⚠ ОТКАЗ НЕ ИМЕЕТ ПРАВА РОНЯТЬ СПИСОК. Это ОТДЕЛЬНЫЙ запрос, не часть
  // list_chats, поэтому мёртвый поставщик стоит серой заглушки, а не пустой
  // шторки. Отсюда ни одного `throw`: любая беда — это `null`, то есть
  // «имени пока нет», и список продолжает жить.
  async function requestTitle(chatKey) {
    const token = await A().validToken();
    if (!token) return null;
    try {
      const resp = await fetch(A().supabaseUrl() + '/functions/v1/llm-proxy/title', {
        method: 'POST',
        headers: {
          apikey: A().anonKey(),
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ chatKey }),
      });
      if (!resp.ok) return null;
      return await resp.json();
    } catch (_) {
      return null;
    }
  }

  // ── The feeds of Extended Mind ───────────────────────────────────────────
  // The three feeds, and the chat of one question (supabase/migrations/em_question_chats.sql).
  // The key says the kind by the table of the profiles of chats (lex-chat-profile.js, KEYS): a feed or the questions.
  const kindOfKey = (key) => (global.LexChatProfile ? global.LexChatProfile.kindOfKey(key) : 'main');
  const EM_PAGE = 100;
  const isEmFeedKey = (key) => typeof key === 'string' && ['feed', 'questions'].includes(kindOfKey(key));
  // Any of the database's words counts: answered, a status «answered», the time or the text
  // of the answer. The same rule as the iPhone's (EmFeed.answer).
  function emAnswer(d) {
    if (!d || typeof d !== 'object') return { answered: false, answer: null };
    const answer = (typeof d.answer === 'string' && d.answer.trim()) ? d.answer : null;
    const status = typeof d.status === 'string' ? d.status.toLowerCase() : '';
    const answered = d.answered === true || status === 'answered' || status === 'done'
      || (typeof d.answered_at === 'string' && !!d.answered_at) || !!answer;
    return { answered, answer };
  }

  // ── The chats of the folders (Kolya, Other) ───────────────────────────────
  // A chat of a person holds his whole past from every messenger: its latest messages
  // (lex_folder_turns, folder_chats.sql); the earlier ones come by pages (earlierPage below).
  // The first reading of a chat of a person brings its last FOLDER_FIRST messages (04.12.2026, «Нормы на действие»: a chat
  // of Gennady holds up to ~700, and each opening and each signal read 300 of them, their pictures and their money); the
  // earlier ones come FOLDER_PAGE at a time as the reader scrolls up (earlierPage), and a jump, a quote, a search go there
  // by lex_folder_turns_to. A chat with more unread than that is read down to its first unread and a little over it, so
  // «N new messages» and the place it opens on stand as before; the size a chat was read with is kept for the next
  // readings of it here (its signals), so a reading never brings fewer than the screen holds.
  const FOLDER_FIRST = 80;
  const FOLDER_PAGE = 300;
  const FOLDER_OVER = 20;             // read over the first unread
  const isFolderKey = (key) => typeof key === 'string' && kindOfKey(key) === 'person';
  const folderSizes = new Map();      // key → the size it was read with (the few last chats)
  function unreadHere(key) {
    // the numbers of the unread are the page's (a frame of a tile reads none of its own)
    const own = global.LexSection;
    let top = null;
    try { top = global.top && global.top !== global && global.top.LexSection ? global.top.LexSection : null; } catch (_) { top = null; }
    const S = top || own;
    // the number of a chat read at the press is 0 already: the one it had then (LexSection.unreadAtRead) counts
    try { return S && S.chatUnread ? Math.max(Number(S.chatUnread(key)) || 0, S.unreadAtRead ? Number(S.unreadAtRead(key)) || 0 : 0) : 0; } catch (_) { return 0; }
  }
  function folderLimit(key) {
    const n = Math.min(FOLDER_PAGE, Math.max(FOLDER_FIRST, folderSizes.get(key) || 0, unreadHere(key) + FOLDER_OVER));
    folderSizes.delete(key);
    folderSizes.set(key, n);
    while (folderSizes.size > 12) folderSizes.delete(folderSizes.keys().next().value);
    return n;
  }

  // ── The earlier history of a chat, by pages (30.11.2026) ──────────────────
  // The reader reached the top of a chat of a folder or of a feed: the server gives only what stands before the first
  // message this window has (the cursor of lex_folder_turns and lex_em_feed_turns: p_before_at, p_before_uid). Until then
  // every page read the whole chat again with a larger limit, and every signal after it too. A page is not kept on the
  // device: the copy (lex-reads.js) is the end of the chat, as the chat opens, and a page never takes its place — so it
  // goes by rest(), not by post().
  // `pages` — the rows of one chat read so far (its pages and what stood under them): a chat read again gives its latest
  // rows, and the earlier ones stay before them, whatever has slid out of its limit meanwhile. Another chat paged — the
  // rows of the first are let go (it opens with its latest rows again).
  let pages = null;                  // { key, rows, more }
  const lastRead = new Map();        // key → the conversation as the server gave it last (the few last chats)
  const rowAt = (r) => r.authored_at || r.created_at || '';
  // Not after it (two rows of one moment: the server's order of the two is its own).
  const before = (a, b) => Date.parse(rowAt(a)) <= Date.parse(rowAt(b));
  // The rows of a conversation just read, with the earlier pages of that chat before them → { rows, more }.
  function withPages(key, out) {
    const rows = (out && Array.isArray(out.turns)) ? out.turns : [];
    if (out && rows.length) {
      lastRead.delete(key);
      lastRead.set(key, out);
      while (lastRead.size > 6) lastRead.delete(lastRead.keys().next().value);
    }
    if (!pages || pages.key !== key || !rows.length) return { rows, more: !!(out && out.more) };
    const have = new Set(rows.map((r) => r && r.turn_uid));
    // More came since than one reading holds: nothing joins the two, and what is between them was not read — the chat is
    // its latest rows again, and the earlier ones are asked for anew.
    if (!pages.rows.some((r) => have.has(r.turn_uid))) { pages = null; return { rows, more: !!(out && out.more) }; }
    pages.rows = pages.rows.filter((r) => !have.has(r.turn_uid) && before(r, rows[0])).concat(rows);
    return { rows: pages.rows, more: pages.more };
  }
  // Rows of a feed the server changed or took back (lex_em_feed_changes): the pages read before them say the same.
  function touchPages(key, rows) {
    if (!pages || pages.key !== key) return;
    const fresh = new Map((rows || []).filter((r) => r && r.turn_uid).map((r) => [r.turn_uid, r]));
    if (fresh.size) pages.rows = pages.rows.filter((r) => !(fresh.get(r.turn_uid) || {}).deleted).map((r) => fresh.get(r.turn_uid) || r);
  }
  // One page more of the chat `key` → { turns: the turns of the page, oldest first, more }; null — nothing is known of it.
  // The pages of one chat come one after another: each is asked from the first message the one before it brought, so
  // nothing is left between two of them and none brings what the other has. A second call while a page of the scroll waits
  // or is on its way gets that page.
  const PAGE_WAIT_MS = 30000;   // a page that does not come lets the next one go
  const lines = new Map();      // key → the last page asked for
  const asked = new Map();      // key → the earlier page waiting or on its way
  function inLine(key, run) {
    const p = (lines.get(key) || Promise.resolve()).then(run);
    const tail = p.then(() => {}, () => {}).then(() => { if (lines.get(key) === tail) lines.delete(key); });
    lines.set(key, tail);
    return p;
  }
  const inTime = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(PAGE_WAIT_MS) } : {});
  function earlierPage(key) {
    if (!isEmFeedKey(key) && !isFolderKey(key)) return Promise.resolve(null);
    if (asked.has(key)) return asked.get(key);
    const p = inLine(key, () => readEarlier(key)).finally(() => { asked.delete(key); });
    asked.set(key, p);
    return p;
  }
  async function readEarlier(key) {
    const em = isEmFeedKey(key);
    const read = lastRead.get(key);
    const at = pages;
    const rows = pages && pages.key === key ? pages.rows : (read && read.turns) || [];
    const first = rows[0];
    if (!first || !first.turn_uid) return null;
    const out = await rest('/rest/v1/rpc/' + (em ? 'lex_em_feed_turns' : 'lex_folder_turns'), {
      method: 'POST',
      ...inTime(),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_chat_key: key, p_before_at: rowAt(first) || null, p_before_uid: first.turn_uid, p_limit: em ? EM_PAGE : FOLDER_PAGE }),
    });
    return joinPage(key, em, rows, out, at);
  }
  // The turns from a message of a chat of a folder (found by the search) to the first one this window has, in one answer
  // (lex_folder_turns_to, chat_search.sql): the feed stays in one piece → { turns, more, found }; null — nothing is known
  // of the chat; lost — another chat was paged meanwhile, its rows are the ones kept.
  function pageTo(key, uid) {
    return isFolderKey(key) ? inLine(key, () => readTo(key, String(uid))) : Promise.resolve(null);
  }
  async function readTo(key, uid) {
    const read = lastRead.get(key);
    const at = pages;
    const rows = pages && pages.key === key ? pages.rows : (read && read.turns) || [];
    const first = rows[0];
    if (!first || !first.turn_uid) return null;
    // A page asked before this one brought it.
    if (pages && pages.key === key && rows.some((r) => r && r.turn_uid === uid)) return { turns: [], more: pages.more, found: true };
    const out = await rest('/rest/v1/rpc/lex_folder_turns_to', {
      method: 'POST',
      ...inTime(),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_chat_key: key, p_to_uid: uid, p_before_at: rowAt(first) || null, p_before_uid: first.turn_uid }),
    });
    if (!out || !out.found) return { turns: [], more: !!(out && out.more), found: false };
    const page = await joinPage(key, false, rows, out, at);
    return Object.assign(page, { found: !page.lost });
  }
  // The answer of an earlier page joined to the rows of the chat read so far → { turns: of the page, oldest first, more }.
  async function joinPage(key, em, rows, out, at) {
    // Another chat was paged while this page was on its way: the rows kept are its (the open chat's pages stay whole).
    if (pages && pages.key !== key && pages !== at) return { turns: [], more: !!(out && out.more), lost: true };
    // The chat was read again, or paged, while the page was on its way: its first row may be another one now.
    const now = pages && pages.key === key ? pages.rows : ((lastRead.get(key) || {}).turns || rows);
    const have = new Set(now.map((r) => r && r.turn_uid));
    const got = ((out && Array.isArray(out.turns)) ? out.turns : []).filter((r) => r && !have.has(r.turn_uid));
    const page = got.concat(rows.filter((r) => r && !have.has(r.turn_uid) && before(r, now[0])));
    // A page with nothing new, asked from the first message there still is, is the beginning, whatever it says: it is not
    // asked for again and again. Asked from another one, it says nothing of what is before the first.
    const was = pages && pages.key === key ? pages.more : !!(lastRead.get(key) || {}).more;
    const stale = !now[0] || !rows[0] || now[0].turn_uid !== rows[0].turn_uid;
    const more = got.length ? !!(out && out.more) : stale ? was : false;
    pages = { key, rows: page.concat(now), more, built: (pages && pages.key === key && pages.built) || [] };
    const turns = page.filter((r) => em || r.chat_key === key).map(toTurn);
    const editable = (out && Array.isArray(out.editable)) ? new Set(out.editable.map(String)) : null;
    // The pictures of a page come together: one after another they hold the page for as long as all of them take.
    await Promise.all(turns.map(async (t) => {
      if (editable && t.role === 'user' && t.uid) t.editable = editable.has(t.uid);
      const files = global.LexFileAttach ? global.LexFileAttach.filesOf(t.attachments) : [];
      if (files.length) t.files = files;
      const pic = (t.attachments || []).find((a) => a && a.kind === 'image' && a.path);
      const url = pic && global.WcAttach ? await global.WcAttach.url(null, pic.path).catch(() => null) : null;
      if (url) t.images = [pic.width > 0 && pic.height > 0 ? { src: url, width: Number(pic.width), height: Number(pic.height) } : url];
    }));
    if (!em && pages && pages.key === key) pages.built = turns.concat(pages.built || []);
    return { turns, more };
  }
  // The turns of the pages read so far of this chat, oldest first → { turns, more }.
  const pageTurns = (key) => (pages && pages.key === key ? { turns: pages.built || [], more: pages.more } : { turns: [], more: false });
  // The turns of a reading that began before a page came, with that page before them (the feed is drawn once the reading
  // is in: without it the page would go from the screen and come back).
  function earlierOf(key, turns) {
    const built = pages && pages.key === key ? pages.built : null;
    if (!built || !built.length || !turns || !turns.length) return turns;
    const have = new Set(turns.map((t) => t.uid));
    const first = turns[0].uid;
    // Not joined: what stands between the two was not read.
    if (have.has(built[0].uid) || !pages.rows.some((r) => r && r.turn_uid === first)) return turns;
    return built.filter((t) => t.uid && !have.has(t.uid)).concat(turns);
  }
  // A call of an edge function of the folders with the person's pass: the answer's JSON, or the error with the words of
  // the server (`status` — its HTTP code, none when the call itself failed). GET has no body.
  async function edge(name, body, method) {
    const token = await A().validToken();
    if (!token) throw new Error('Sign in again.');
    const get = method === 'GET';
    const resp = await fetch(A().supabaseUrl() + '/functions/v1/' + name, {
      method: get ? 'GET' : method === 'DELETE' ? 'DELETE' : 'POST',
      headers: { ...(get ? {} : { 'Content-Type': 'application/json' }), apikey: A().anonKey(), Authorization: 'Bearer ' + token },
      ...(get ? {} : { body: JSON.stringify(body || {}) }),
    });
    const out = await resp.json().catch(() => null);
    if (!resp.ok) {
      const err = new Error((out && out.error) || ('The server of Lex answered ' + resp.status + '.'));
      err.status = resp.status;
      // The function itself answered with its words (not a gateway in front of it).
      err.ownWords = !!(out && out.error);
      throw err;
    }
    return out;
  }
  // Send of a chat of a folder: the text for the person, through the edge function folder-send.
  //
  // A send that did not reach the server (23.11.2026: «Not sent. Load failed» — WebKit's words for a fetch that
  // got no answer at all, a dropped connection) is tried again by itself, with the SAME body: the server keeps one
  // send per opId (lex_folder_send_begin), so a press that did reach it is not sent twice. Tried again: no answer
  // (fetch threw) and a gateway 502/503/504 without the server's own words (the worker restarting). An answer of
  // folder-send itself — a refusal or «the database does not answer» with its words — is final. When every try
  // failed, the error says so in plain words and carries network: true; the caller keeps the opId for the next press.
  // body.began — when he began to write the text (this device's clock): the server is told how long ago it was (typedMs),
  // counted anew for every try, so no clock of a device gets there (chat_talk_began.sql).
  // The repeat is the one of every door (LexDraftBox.again: 1, 3 and 6 s, then «No connection to the server of Lex.
  // Press again: it will not go twice.», network: true), 12.12.2026; here only what counts as «no answer».
  const folderNoAnswer = (err) => !!err && (([502, 503, 504].includes(err.status) && !err.ownWords)
    || (err.status == null && !/^Sign in/.test(String(err.message || ''))));
  // The first try goes straight, as before (a send that got its answer costs nothing more); a try without an answer
  // goes on by the one repeat, after 1 s, then 3 and 6 s.
  async function folderSend(body) {
    const { began, ...said } = body || {};
    const now = () => (began > 0 ? { ...said, typedMs: Math.max(0, Date.now() - began) } : said);
    try {
      return await edge('folder-send', now());
    } catch (err) {
      const D = global.LexDraftBox;
      // «Not sent» on the screen is a row of the base too: its status, not its words.
      if (!folderNoAnswer(err) || !D || typeof D.again !== 'function') { fault('send to a person: refused', err); throw err; }
      console.warn('[wc] folder-send: no answer (' + ((err && err.message) || err) + '), again');
      await new Promise((r) => setTimeout(r, 1000));
      return D.again(() => edge('folder-send', now()), [3000, 6000], folderNoAnswer)
        .catch((e) => { fault('send to a person: no answer in every try', e); throw e; });
    }
  }
  // A voice message to a person (29.11.2026): a recording of Gennady's voice goes from the chat of a person as a voice
  // message of the messenger, by the same folder-send and the same press (his «yes») as a text. Where one goes — `voiceSend` of
  // the channels (lex-chat-profile.js): the messenger's program turns the recording of the browser (WebM Opus in Chrome, MP4
  // AAC in Safari and on the iPhone) into OGG Opus itself; elsewhere folder-send and the base refuse in words.
  //
  // canSendVoice(chat, quoteUid?) — sync: does a voice message go from this chat now. `chat` is the chat of the page
  // ({data}) or its data (folder_open: ref, send, replyTo, channels {uid: channel}; profi_open of an order chat: replyTo,
  // channels); with a quote — the quoted message's messenger, as the text would go (lex-profi.js, `where`). A group — by
  // its own messenger. One rule for every chat of a person (14.12.2026, Gennady: a chat of a client of Profi.ru is a chat of
  // a person, Profi.ru only a folder): the voice goes where the answer goes — an order chat too, when its answer goes to
  // such a messenger (order_chat_media.sql). In an order chat a message with no messenger named is a message of the site of
  // Profi.ru: an answer to it goes there (lex_profi_box_to), and the site takes no voice.
  const isOrderKey = (key) => typeof key === 'string' && kindOfKey(key) === 'order';
  // Does a chat send its own files and a voice to the person (folder-send): a chat of the folders, an order chat.
  const isPersonSendKey = (key) => isFolderKey(key) || isOrderKey(key);
  function voiceChannel(chat, quoteUid) {
    const d = chat && chat.data && typeof chat.data === 'object' ? chat.data : chat;
    if (!d || typeof d !== 'object') return null;
    const g = /^g:([a-z]+):/.exec(String(d.ref || ''));
    if (g) return g[1];
    if (quoteUid) {
      const q = d.channels && d.channels[quoteUid];
      if (q) return q;
      if (isOrderKey(d.chatKey)) return 'profi';
    }
    return d.replyTo || d.channel || null;
  }
  function canSendVoice(chat, quoteUid) {
    const d = chat && chat.data && typeof chat.data === 'object' ? chat.data : chat;
    if (!d || typeof d !== 'object' || d.send === false) return false;
    if (d.chatKey != null && !isPersonSendKey(d.chatKey)) return false;
    return !!(global.LexChatProfile && global.LexChatProfile.sendsVoice(voiceChannel(d, quoteUid)));
  }
  const VOICE_EXT = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac',
                      'audio/mpeg': 'mp3', 'audio/wav': 'wav' };
  const newVoiceOp = () => (global.LexTurnId && typeof global.LexTurnId.newOpId === 'function'
    ? global.LexTurnId.newOpId()
    : 'voice-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10));
  // folderSendVoice(chatKey, blob, durationSec, opts?) → { send, opId, file } — the answer of folder-send and what to
  // keep for Retry. The recording goes into the person's attachments (attach-upload, kind file: the type of the
  // recording stays), then folder-send gets it as the one file of the message: {kind: 'voice', path, mime, bytes, name,
  // duration}. opts: { opId, quoteUid, quoteText, quoteOffset, sendAt, began, text, file } — Retry passes the opId and the file of the failed try back
  // (the error carries them: err.opId, err.file), so the recording is not uploaded again and the press does not go
  // twice (one send per opId). A refusal comes as the error with the server's words («Voice messages can't be sent to
  // Profi.ru yet…»); a recording that did not upload — err.upload = true. Call it only on Gennady's own press of Send.
  async function folderSendVoice(chatKey, blob, durationSec, opts) {
    const o = opts || {};
    if (!isPersonSendKey(chatKey)) throw new Error('A voice message goes only from a chat of a person.');
    const opId = typeof o.opId === 'string' && o.opId ? o.opId : newVoiceOp();
    let file = o.file && typeof o.file.path === 'string' && o.file.path ? o.file : null;
    const sec = Number(durationSec);
    if (!file) {
      if (!blob || !blob.size) throw new Error('The recording is empty.');
      const mime = String(blob.type || 'audio/webm').toLowerCase().split(';')[0].trim();
      if (!/^audio\//.test(mime)) throw new Error('This is not a voice recording.');
      const name = 'voice.' + (VOICE_EXT[mime] || 'webm');
      const F = global.LexFileAttach;
      const up = await F.webPost(new global.File([blob], name, { type: mime }), chatKey);
      if (!up.ok) {
        const err = new Error(F.refusal(up.reason));
        err.upload = true;
        err.opId = opId;
        throw err;
      }
      file = { kind: 'voice', path: up.path, mime: up.mime || mime, bytes: up.bytes || blob.size, name: up.name || name,
               ...(Number.isFinite(sec) && sec > 0 ? { duration: Math.round(sec) } : {}) };
    }
    try {
      const out = await folderSend({
        chatKey, text: String(o.text || ''), opId, files: [file],
        ...(o.quoteUid ? { quoteUid: o.quoteUid } : {}),
        ...(o.quoteUid && o.quoteText ? { quoteText: o.quoteText, ...(Number.isInteger(o.quoteOffset) ? { quoteOffset: o.quoteOffset } : {}) } : {}),
        ...(o.sendAt ? { sendAt: o.sendAt } : o.began ? { began: o.began } : {}),
      });
      return { ...out, opId, file };
    } catch (err) {
      if (err && typeof err === 'object') { err.opId = opId; err.file = file; }
      throw err;
    }
  }
  // The branch «who is this» in the chat of a new person (19.11.2026, В7.50): a word of Gennady to the model of that one
  // question { chatKey, opId, text }, or the press of Confirm { chatKey, opId, confirm: 'profi:whois:<n>' }, through the
  // edge function folder-whois. Nothing of it goes to the person.
  const folderWhois = (body) => edge('folder-whois', body);
  // The section «Agents» (21.11.2026, supabase/functions/folder-agents): GET — the agents of the base with this account's
  // numbers; POST { op: chat | say | read | settings, … } — a new task chat, a word into one, «read», the agent's model.
  // The answers its screens show are kept here for their first frame (LexReads.KEPT, 27.11.2026), as `today` below: the
  // list, the settings (about), the own screen (screen: a block's further page or search is not kept) and the first page
  // of the journal (runs without `before`).
  const AGENT_KEPT = { about: 'folder_agents_about', jobs: 'folder_agents_jobs', screen: 'folder_agents_screen', runs: 'folder_agents_runs' };
  async function folderAgents(body) {
    const out = await edge('folder-agents', body, body ? 'POST' : 'GET');
    const name = body ? AGENT_KEPT[body.op] : 'folder_agents';
    if (name && out && typeof out === 'object') copies.keep(name, body || {}, out);
    return out;
  }
  // The blocks «Today» over the tabs of the main page (lex-today.js): one read of the edge function today, kept for the
  // first frame (LexReads.KEPT, `today`) here, where the page calls the server, as every kept answer is.
  async function today() {
    const out = await edge('today', null, 'GET');
    if (out && typeof out === 'object') copies.keep('today', {}, out);
    return out;
  }
  // The layout of the board of a wide window (zahod 2 of docs/archive/PLAN-HOME-BLOCKS.md, home_layout.sql): the read is kept for
  // the first frame (LexReads.KEPT, `lex_home_layout`, by its space); a write's answer is what the account keeps now, so
  // it becomes that copy too — the next start draws the layout just made.
  const homeLayout = (space) => post('/rest/v1/rpc/lex_home_layout', { p_space: space || 'today' });
  // keepalive: the paths of the units are written when the window is hidden or goes (lex-today.js pathsLater) — a reload or
  // a closed window does not cut that write (a layout is at most 20000 characters, under the 64 KB of keepalive).
  async function homeLayoutPut(body) {
    const out = await rest('/rest/v1/rpc/lex_home_layout_put', {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (out && typeof out === 'object') copies.keep('lex_home_layout', { p_space: body.p_space }, out);
    return out;
  }
  // The section «Calendar» (22.11.2026, supabase/functions/calendar): sub '' | '/item' | '/people' | '/settings', the query of
  // a read; a body — a POST {op, lex: {command}, …} to the calendar itself. A refusal comes as the error with its words.
  // The read of the days (no sub, no body) is kept for the first frame (LexReads.KEPT, `calendar`, by its from and to).
  async function calendar(sub, query, body) {
    const q = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v != null)).toString() : '';
    const out = await edge(`calendar${sub || ''}${q ? `?${q}` : ''}`, body || null, body ? 'POST' : 'GET');
    if (!sub && !body && query && out && typeof out === 'object') copies.keep('calendar', { from: query.from, to: query.to }, out);
    return out;
  }
  // The calendar's widget of the Mac app (29.12.2026): the hash of its key under this account — { key_hash, token, env,
  // bundle } — and off it at the sign-out ({ key_hash }, 'DELETE'). The iPhone's widgets go the same road.
  const calendarWidget = (body, method) => edge('calendar/widget', body, method || 'POST');
  // Some days of the calendar for a question about them, not for a screen: no copy of it is kept for a first frame.
  const calendarDays = (from, to) => edge(`calendar?${new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })}`, null, 'GET');
  // The section «Shopping list» (22.11.2026, supabase/functions/shopping): GET — the whole list; POST { op, lex, … } — a
  // change, the answer carries the whole list after it.
  // The whole list — after a read and after a change alike — is kept for the first frame (LexReads.KEPT, `shopping`).
  async function shopping(body) {
    const out = await edge('shopping', body, body ? 'POST' : 'GET');
    const list = body ? out && out.list && Object.assign({ mode: out.mode }, out.list) : out;
    if (list && typeof list === 'object') copies.keep('shopping', {}, list);
    return out;
  }
  // «Docs» (28.11.2026, supabase/functions/docs, docs/spec/22-documents.md): GET `docs<sub>?<query>` — the tree, a page,
  // its Markdown, Trash, the versions; POST { op, command, client, … } — a change.
  async function docs(sub, query, body) {
    const q = query ? new URLSearchParams(Object.entries(query).filter(([, v]) => v != null)).toString() : '';
    return edge(`docs${sub || ''}${q ? `?${q}` : ''}`, body || null, body ? 'POST' : 'GET');
  }
  // The same POST from a tab that closes (pagehide): it starts at once, with the pass as it is now, and outlives the tab
  // (keepalive). A pass gone stale meanwhile is refused; the page's copy in localStorage goes at the next opening.
  function docsBeacon(body) {
    const s = A().session();
    const token = s && s.access_token;
    if (!token) return false;
    try {
      fetch(A().supabaseUrl() + '/functions/v1/docs', {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json', apikey: A().anonKey(), Authorization: 'Bearer ' + token },
        body: JSON.stringify(body || {}),
      }).catch(() => { /* the tab is gone: the copy on this device goes at the next opening */ });
      return true;
    } catch (_) { return false; }
  }
  // A picture of a document (its cover) to the files of the account, as a picture of a chat goes (attach-upload) → its path.
  // With opts { kind, onProgress } — a file of a picture, video, sound or file block of a document: by XMLHttpRequest, its
  // share told (LexFileAttach.post), an iPhone's photo (HEIC) turned into a JPEG first → { path, mime, name, bytes }.
  async function docsUpload(file, opts) {
    const token = await A().validToken();
    if (!token) throw new Error('Sign in again.');
    if (opts) return docsUploadMedia(file, opts, token);
    const fd = new FormData();
    fd.append('file', file, (file && file.name) || 'cover');
    fd.append('meta', JSON.stringify({ kind: 'image', chat_key: null }));
    const resp = await fetch(A().supabaseUrl() + '/functions/v1/attach-upload', {
      method: 'POST',
      headers: { apikey: A().anonKey(), Authorization: 'Bearer ' + token },
      body: fd,
    });
    const out = await resp.json().catch(() => null);
    if (!resp.ok || !(out && out.path)) throw new Error((out && out.error) || ('The server of Lex answered ' + resp.status + '.'));
    return out.path;
  }
  async function docsUploadMedia(file, opts, token) {
    const FA = global.LexFileAttach;
    let blob = file;
    let name = (file && file.name) || 'file';
    let kind = opts.kind || 'file';
    if (/^image\/hei[cf]/i.test(String(file.type || '')) || /\.hei[cf]$/i.test(name)) {
      if (!global.WcAttach || !global.WcAttach.decodeHeic) throw new Error('This photo (HEIC) cannot be read here.');
      blob = await global.WcAttach.decodeHeic(file);
      name = name.replace(/\.hei[cf]$/i, '') + '.jpg';
      kind = blob.size <= 10 * 1024 * 1024 ? 'image' : 'file';
    }
    const r = await FA.post({
      url: A().supabaseUrl(), anonKey: A().anonKey(), token, blob, name, kind, chatKey: null,
      onProgress: typeof opts.onProgress === 'function' ? opts.onProgress : () => {},
    });
    if (!r.ok) throw new Error(FA.refusal(r.reason));
    return { path: r.path, mime: r.mime || blob.type || '', name: r.name || name, bytes: r.bytes || blob.size };
  }
  // The agent «Диктовка» (25.11.2026, supabase/functions/dictation-agent): {op: put | list | settings | settings_put, …}
  // — the log of dictations and the agent's own settings in the base. No sound goes there.
  const dictationAgent = (body) => edge('dictation-agent', body, 'POST');
  // Edit of a message that went to a person (19.11.2026): the new words for it, through the edge function message-edit.
  // → { edit: { state } }; a refusal (too late, not a text) comes as the error with the words of the database.
  const messageEdit = (body) => edge('message-edit', body);
  // A reaction on a message at a person (24.11.2026): { uid, emoji, opId }, emoji '' takes it off → { status: 'reacted' |
  // 'removed' | 'waiting' | 'stand' }; a refusal (422, 502) comes as the error with the words of the server.
  const messageReact = (body) => edge('message-react', body);
  // Delete of one's own message that went (15.12.2026): { uid, chatKey, opId } → { delete: { state: 'deleted' | 'waiting' |
  // 'stand' } }, for everyone in the messenger; a refusal (422, 502) comes as the error with the words of the server.
  const messageDelete = (body) => edge('message-delete', body);

  // ── One conversation ─────────────────────────────────────────────────────
  //
  // ЧТО ПОКАЗАТЬ, РЕШАЕТ СЕРВЕР. Прямого запроса к video_chat_turns здесь
  // больше нет: снятое, заменённое переспросом и ещё пустое отсеивает list_turns,
  // один раз на все поверхности. Страница ничего не фильтрует.
  //
  // Ходы заготовок — обычные реплики этой беседы. Строки с чужим ключом
  // (записанные снятым режимом заготовок, пока сервер их ещё отдаёт) не наши и
  // в ленту не идут.
  //
  // Порядок задаёт сервер: authored_at, затем turn_uid. Не seq — клиент её не
  // пишет с тех пор, как с колонки сняли NOT NULL.
  //
  // Возвращает { lesson, apart } — реплики урока и отдельные разговоры его
  // заготовок: [{ key, turns }] — у каждой беседы заготовки её реплики на её
  // выбранной ветке. Где показать вопрос такой беседы, решил сервер (after_uid,
  // anchor_at); ставит его в ленту LexApart.merge (lex-apart.js). Учителю эти
  // реплики не уходят: в список для него страница кладёт только урок.
  // kept — the copy on this device instead of the server (lex-reads.js), or null without one.
  async function conversation(chatKey, opts) {
    const kept = !!(opts && opts.kept);
    // A feed of Extended Mind grows by dozens of entries a day: its latest entries, not the
    // whole conversation (lex_em_feed_turns). «Earlier entries» asks for more of them.
    const [name, args] = isEmFeedKey(chatKey)
      ? ['lex_em_feed_turns', { p_chat_key: chatKey, p_limit: emLimit(chatKey) }]
      : isFolderKey(chatKey) ? ['lex_folder_turns', { p_chat_key: chatKey, p_limit: folderLimit(chatKey) }]
      : ['list_turns', { p_chat_key: chatKey }];
    if (kept) {
      const out = await copies.kept(name, args);
      return out == null ? null : conversationOf(chatKey, out);
    }
    return conversationOf(chatKey, await post('/rest/v1/rpc/' + name, args));
  }

  // How many latest entries of a feed a reading takes (the item of a section asks the same). The
  // feed of questions takes the most the server gives (200): a question is a few lines, and every
  // waiting question should be on the screen to stand in its pack. The feed of requests too: a day
  // holds about a hundred records, and they gather into tasks, most of them folded (В7.30).
  const EM_MOST = new Set(['__lex_em_question__', '__lex_em_request__']);
  const emLimit = (chatKey) => (EM_MOST.has(chatKey) ? 200 : EM_PAGE);

  // A conversation as the server gave it (list_turns, or lex_em_feed_turns for a feed),
  // whether read here or brought by the item of a section (lex_chat_open).
  function conversationOf(chatKey, out) {
    if (isEmFeedKey(chatKey)) {
      const got = withPages(chatKey, out);
      return { lesson: got.rows.map(toTurn), apart: [], emMore: got.more, emRev: (out && out.rev) || 0 };
    }
    const got = isFolderKey(chatKey) ? withPages(chatKey, out) : null;
    const rows = got ? got.rows : (out && Array.isArray(out.turns)) ? out.turns : [];
    const lesson = [];
    // Which messages of the owner an Edit changes in place (chat_edit_in_place.sql, `editable`): a new version of the
    // message, its answer written anew under it. A server without the list — every message keeps the old Edit.
    const editable = (out && Array.isArray(out.editable)) ? new Set(out.editable.map(String)) : null;
    for (const r of rows) {
      const key = r && r.chat_key;
      if (!key || key !== chatKey) continue;
      const t = toTurn(r);
      if (editable && t.role === 'user' && t.uid) t.editable = editable.has(t.uid);
      lesson.push(t);
    }
    // A chat of a folder: whether the server has earlier messages than these.
    if (got) return { lesson, apart: [], folderMore: got.more };
    const apart = [];
    const A = global.LexApart;
    for (const th of ((out && Array.isArray(out.apart)) ? out.apart : [])) {
      const key = th && typeof th.key === 'string' ? th.key : '';
      if (!key || !A || !A.belongsTo(key, chatKey)) continue;
      const turns = (Array.isArray(th.turns) ? th.turns : [])
        .filter((r) => r && r.chat_key === key)
        .map((r) => ({ ...toTurn(r), threadKey: key }));
      if (turns.length) apart.push({ key, turns });
    }
    return { lesson, apart };
  }

  // ── A turn that ended, into the copies of its chat (07.12.2026) ───────────────────────────────────────────────────
  // The copy of a chat (lex-reads.js) is the server's answer from its last reading. A turn that ends after it is on the
  // screen and on the server, not in the copy, until the chat is read again — and a reload in that moment (a new version
  // of the page, 1.8 s after the end in Gennady's chat of a person) drew the copy without the turn: the answer and the
  // question gone for 3 s. So the window that holds the turn writes it into the copy at its end, as the feed draws it
  // (the cache updated from the result of a mutation, TanStack Query «Updates from Mutation Responses»): the rows the
  // server gives for it, a new copy, never the old one changed. The next reading of the chat takes its place as before.
  //   t: { chatKey, order, userUid (null: Retry — the question stays), assistantUid, opId, question, answer, at,
  //        stopped, cutFrom (an edit or a Retry: this message and what came after it leave the chat) }
  const CHAT_ROWS = new Set(['folder_item', 'profi_item']);   // rows at chat.conversation.turns; the rest at turns
  function copiesOfChat(key, order) {
    if (!key || isEmFeedKey(key)) return [];
    const kind = kindOfKey(key);
    if (kind === 'order') return order ? [['profi_item', { p_order: String(order) }]] : [];
    if (kind === 'person') return [['folder_item', { p_chat_key: key }], ['lex_folder_turns', { p_chat_key: key }]];
    return [['list_turns', { p_chat_key: key }]];
  }
  const rowsOfCopy = (name, v) => (CHAT_ROWS.has(name)
    ? (v && v.chat && v.chat.conversation && v.chat.conversation.turns) : (v && v.turns));
  function withRows(name, v, rows, editable) {
    if (!CHAT_ROWS.has(name)) return { ...v, turns: rows, ...(editable ? { editable } : {}) };
    const conv = { ...v.chat.conversation, turns: rows, ...(editable ? { editable } : {}) };
    return { ...v, chat: { ...v.chat, conversation: conv } };
  }
  const editableOf = (name, v) => {
    const e = CHAT_ROWS.has(name) ? v && v.chat && v.chat.conversation && v.chat.conversation.editable : v && v.editable;
    return Array.isArray(e) ? e : null;
  };
  // The rows of a copy with the turn in them, or null — nothing to write (the copy has the turn done already: the
  // server's reading after the end came first).
  function turnIntoRows(rows, t) {
    const list = Array.isArray(rows) ? rows : [];
    const had = list.find((r) => r && r.turn_uid === t.assistantUid);
    if (had && !had.live && had.state !== 'running' && (had.content || '') === (t.answer || '')) return null;
    let out = list.slice();
    if (t.cutFrom) {
      const i = out.findIndex((r) => r && r.turn_uid === t.cutFrom);
      if (i >= 0) out = out.slice(0, i);
    }
    const talk = ['order', 'person'].includes(kindOfKey(t.chatKey)) ? { talk: true } : {};
    const at = Number(t.at) || Date.now();
    const put = (row) => {
      const i = out.findIndex((r) => r && r.turn_uid === row.turn_uid);
      // a row written here is not the server's row any more: its mark goes (chatByMarks), and the next reading brings it
      if (i >= 0) { out[i] = { ...out[i], ...row }; delete out[i].h; } else out.push(row);
    };
    if (t.userUid) {
      put({ chat_key: t.chatKey, role: 'user', content: t.question || '', turn_uid: t.userUid,
        authored_at: new Date(at).toISOString(), created_at: new Date(at).toISOString(), ...talk });
    }
    // Stop before the first word: the server keeps the question, the empty answer is not shown.
    if (t.answer) {
      put({ chat_key: t.chatKey, role: 'assistant', content: t.answer, turn_uid: t.assistantUid,
        authored_at: new Date(at + 1).toISOString(), created_at: new Date(at + 1).toISOString(),
        state: t.stopped ? 'stopped' : 'done', op_id: t.opId || null, live: null, ...talk });
    } else {
      out = out.filter((r) => !(r && r.turn_uid === t.assistantUid));
    }
    return out;
  }
  async function turnIntoCopies(t) {
    if (!t || !t.chatKey || !t.assistantUid) return;
    await Promise.all(copiesOfChat(t.chatKey, t.order).map(async ([name, args]) => {
      const v = await copies.kept(name, args);
      const rows = rowsOfCopy(name, v);
      if (!Array.isArray(rows)) return;
      const next = turnIntoRows(rows, t);
      if (!next) return;
      // Its question is edited in place now, as the server lists it (lex_chat_editable; WcThread.markEditable).
      let editable = editableOf(name, v);
      if (editable && t.userUid && (t.answer || t.stopped) && !editable.includes(t.userUid)) editable = editable.concat(t.userUid);
      await copies.keep(name, args, withRows(name, v, next, editable));
    }));
  }
  // An edit or a Retry pressed: the message it replaces and what came after it leave the copies at once (the copy drew
  // them back before the server's answer, 06.12.2026) → what the copies were, for putBackCopies when not a word came.
  async function cutCopies(key, order, uid) {
    const saved = [];
    await Promise.all(copiesOfChat(key, order).map(async ([name, args]) => {
      const v = await copies.kept(name, args);
      const rows = rowsOfCopy(name, v);
      if (!Array.isArray(rows)) return;
      saved.push([name, args, v]);
      const i = rows.findIndex((r) => r && r.turn_uid === uid);
      await copies.keep(name, args, withRows(name, v, i >= 0 ? rows.slice(0, i) : rows));
    }));
    return saved;
  }
  async function putBackCopies(saved) {
    await Promise.all((saved || []).map(([name, args, v]) => copies.keep(name, args, v)));
  }

  const toTurn = (r) => ({
    role: r.role,
    text: r.content || '',
    // Вопрос, заданный заготовкой: как учитель читает его на следующих ходах
    // (короткая строка и фраза). Страница собирает контекст сама и кладёт в
    // свой список его, а не text; на экране — text, как у любого вопроса.
    later: (typeof r.later_text === 'string' && r.later_text) || null,
    // Слот заготовки, которой задан вопрос: «Edit» такого вопроса отправляет
    // правку той же заготовкой.
    presetSlot: (typeof r.preset_slot === 'string' && r.preset_slot) || null,
    // Пузырь «translate» из выбранного материала: красная часть и допечатанное
    // (lex_turn_pick_bubble на сервере). Нет — пузырь по-старому.
    bubble: (typeof r.bubble_pick === 'string' && r.bubble_pick)
      ? { pick: r.bubble_pick, rest: typeof r.bubble_rest === 'string' ? r.bubble_rest : '' } : null,
    uid: r.turn_uid || null,
    authoredAt: r.authored_at || r.created_at || null,
    // A spoken answer cut off mid-sentence (voice_turn_cut.sql): how many characters were heard. Absent — heard whole.
    cutVoice: r.cut_voice === true,
    // An answer with no words that the step reading a message closed with its work (chat_queue_work_stays.sql): drawn as
    // the folded line of its steps alone.
    worked: r.worked === true,
    spokenChars: Number.isInteger(r.spoken_chars) ? r.spoken_chars : null,
    // The versions of this message (an edit is a version beside the old one, chat_tree_*.sql): which one it is, of
    // how many, and the uids of all, in order. One version — null.
    versions: (Number(r.versions) > 1 && Array.isArray(r.version_uids))
      ? { idx: Number(r.version_idx) || 1, total: Number(r.versions), uids: r.version_uids.map(String) } : null,
    // Файлы реплики приезжают ПУТЯМИ в бакете. Ключ блоба здесь не появляется
    // никогда: он адресует хранилище конкретного браузера и на другом
    // устройстве не значит ничего.
    attachments: Array.isArray(r.attachments) ? r.attachments : null,
    // 'voice' у сказанного в голосовом разговоре: под голосовым ответом строки
    // с выбором модели и копированием нет, и после перезагрузки это видно
    // только по этому полю.
    origin: r.origin || null,
    // The number of the press a message of Gennady's to a person was sent by (send_turn_link.sql): the bubble of that press
    // becomes this message where it stands (lex-profi.js pressNode).
    sendOp: (typeof r.send_op === 'string' && r.send_op) || null,
    // A part of an album (folder_turn_albums.sql): the uid of its first part, its place from 1, how many parts. The
    // chat of a person draws the album in its first part (lex-profi.js albums). Alone — null.
    album: (typeof r.album === 'string' && r.album && Number(r.album_size) > 1)
      ? { id: r.album, idx: Number(r.album_index) || 1, size: Number(r.album_size) } : null,
    // The side of the turn in a chat of a person, a group or an order, as the server says it (lex_turn_talk,
    // chat_profile.sql): true — the talk with the model, false — the conversation with the person; null — the server
    // did not say (an older one, a page of «Earlier messages»): the list of lex-chat-money.js decides.
    talk: typeof r.talk === 'boolean' ? r.talk : null,
    // An answer the server writes (chat_turn_live.sql): its state and number of operation; while it
    // runs, live — since when, how many steps of work, the current step. Such an answer is drawn as
    // the stream and followed to its end (WcThread.renderTurns, wc-backend.js WC_FOLLOW).
    state: (r.role === 'assistant' && typeof r.state === 'string' && r.state) || null,
    opId: (r.role === 'assistant' && typeof r.op_id === 'string' && r.op_id) || null,
    live: (r.role === 'assistant' && r.live && typeof r.live === 'object') ? r.live : null,
    // An entry of a feed of Extended Mind: whether the database took the answer of its
    // question, and which (the entry's data).
    em: (r.origin && String(r.origin).indexOf('em_') === 0) ? emAnswer(r.em_data) : null,
    // A question of Extended Mind as the server shows it: its words, variants, state.
    emView: (r.em_view && typeof r.em_view === 'object') ? r.em_view : null,
    // A record of «Разбор» or «Обращения к базе» as a message, built by the server from the
    // record's data (lex_em_entry_view): the screen draws it, the model reads the text.
    emEntry: (r.em_entry && typeof r.em_entry === 'object') ? r.em_entry : null,
    // A line the server took back (a question the database opened again).
    deleted: r.deleted === true,
    // Вопрос отдельного разговора заготовки: после какого сообщения урока его
    // показать и его место среди заданных там же (решает сервер).
    ...((typeof r.anchor_at === 'string' && r.anchor_at) ? {
      afterUid: (typeof r.after_uid === 'string' && r.after_uid) || null,
      anchorAt: r.anchor_at,
    } : {}),
  });

  // Деньги беседы (list_chat_money) — тот же вызов, что у расширения: по
  // каждому ответу готовый уид реплики, модель, уровень и цена; итог беседы;
  // показывать ли деньги вообще (решает сервер). Модель нужна строке под
  // ответом всем — ею подписана кнопка модели после перезагрузки; цены и
  // итог — только разработчику. null — не прочиталось.
  // Рядом — пометки под ответами в чатах с базой (lex_chat_marks): кнопка «Да»
  // и сообщения, которые база поставила в очередь. Не прочитались — без них.
  // kept — as this device kept them (lex-reads.js); null without a copy.
  async function money(chatKey, opts) {
    const args = { p_chat_key: chatKey };
    if (opts && opts.kept) {
      const [out, marks] = await Promise.all([copies.kept('list_chat_money', args), copies.kept('lex_chat_marks', args)]);
      return moneyOf(out, marks);
    }
    // The case of each answer (chat_turn_branches) is not asked: the page draws no case over an answer since 03.12.2026.
    const [out, marks] = await Promise.all([
      post('/rest/v1/rpc/list_chat_money', args),
      post('/rest/v1/rpc/lex_chat_marks', args).catch(() => null),
    ]);
    return moneyOf(out, marks);
  }
  // The same from what the item of a section brought (lex_chat_open: money and marks).
  function moneyOf(out, marks) {
    if (!out || typeof out !== 'object') return null;
    return Array.isArray(marks) ? Object.assign({}, out, { marks }) : out;
  }

  // ── Что страница ещё говорит серверу о реплике ───────────────────────────
  //
  // Реплики пишет сервер, и второй копии этого договора здесь нет: раньше тут
  // лежал upsert той же формы, что в расширении, и вместе с ним — вторая
  // реализация того, «что считается ходом». Осталась ОДНА вещь, которой сервер
  // не знает: путь картинки в бакете. Файл уходит в attach-upload мимо
  // llm-proxy, путь возвращается странице, и она докладывает его командой
  // attach_to_turn на строку вопроса — ту же, что завёл сервер (уид считается
  // из номера операции одинаково здесь и там). Форма — та же, что у
  // lex_turn_stopped: команда о действии человека, а не запись строки.
  //
  // `true` — строка нашлась и вложения легли; `false` — строки на сервере нет
  // (ход оборвали раньше, чем сервер завёл реплики). Строку команда НЕ
  // заводит: пустой вопрос с картинкой на отказе поставщика показал бы беседу
  // в списке без единого хода. Пустой список снимает вложения.
  //
  // PostgREST отдаёт скалярный результат функции голым значением в теле, и
  // rest() разбирает его как JSON, — поэтому сравнение именно с `true`, а не
  // с «непустым ответом»: `false` в теле — тоже непустой ответ.
  async function attach(chatKey, uid, attachments) {
    const list = (Array.isArray(attachments) && attachments.length) ? attachments : [];
    const out = await post('/rest/v1/rpc/attach_to_turn', {
      p_chat_key: chatKey, p_turn_uid: uid, p_attachments: list,
    });
    return out === true;
  }

  // Устойчивый номер ЭТОГО браузера, отчеканенный один раз. Подписывает
  // единственную строку, которую страница ещё заводит сама, — sessions.user_id
  // (см. createSession): «этот сеанс завели здесь», а не на телефоне. Реплик он
  // больше не подписывает: их пишет сервер, а колонку device_id не заполняет
  // никто (chat_turns_client_writes_revoked.sql). Расширение держит то же
  // понятие под ключом 'user_id' (user-id.js).
  let deviceIdCache = null;
  async function deviceIdOnce() {
    if (deviceIdCache) return deviceIdCache;
    const stored = await WcStore.one('wcDeviceId', null);
    if (stored) { deviceIdCache = stored; return stored; }
    const fresh = (global.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : 'wc-' + Date.now() + '-' + Math.floor(Math.random() * 1e9);
    await WcStore.set({ wcDeviceId: fresh });
    deviceIdCache = fresh;
    return fresh;
  }

  function newUid() {
    return (global.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : 'u' + Date.now() + Math.floor(Math.random() * 1e6);
  }

  global.WcHistory = {
    STANDALONE_PREFIX,
    // the mark of this window's own writes in the signals they give (ECHO above)
    echoId,
    keyForSession,
    sessionIdOfKey,
    attachmentOf,
    createSession,
    listChats,
    // A row of list_chats as the lines of the conversations take it («Flow» reads its chats of Lex with lex_flow).
    itemOf,
    listArchivedChats,
    renameChat,
    setChatHidden,
    chatAct,
    selectTurn,
    requestTitle,
    conversation,
    conversationOf,
    // One row of a conversation as the page holds a turn (a feed's changes come as rows).
    turnOf: (r) => toTurn(r),
    // A turn that ended, into the copies of its chat; an edit's cut of them at the press, and back (turnIntoCopies).
    turnIntoCopies,
    turnIntoRows,
    cutCopies,
    putBackCopies,
    isEmFeedKey,
    isFolderKey,
    folderLimit,
    earlierPage,
    touchPages,
    folderEarlier: earlierPage,
    pageTo,
    pageTurns,
    earlierOf,
    folderSend,
    folderSendVoice,
    canSendVoice,
    voiceChannel,
    folderWhois,
    folderAgents,
    today,
    homeLayout,
    homeLayoutPut,
    calendar,
    calendarWidget,
    calendarDays,
    shopping,
    docs,
    docsBeacon,
    docsUpload,
    dictationAgent,
    messageEdit,
    messageReact,
    messageDelete,
    emEarlier: earlierPage,
    emLimit,
    money,
    moneyOf,
    rpc,
    copies,
    newsPost,
    personCard,
    messageAt,
    reportStopped,
    motionReport,
    speedReport,
    opState,
    turnStepsOf,
    stepsKept,
    keepSteps,
    attach,
    newUid,
    TAG,
  };
})(typeof self !== 'undefined' ? self : globalThis);
