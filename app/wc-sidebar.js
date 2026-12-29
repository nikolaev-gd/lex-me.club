// webchat/wc-sidebar.js — the list of conversations.
//
// Rename is inline rather than a modal: renaming is the one list action people
// do repeatedly, and a dialog for every one of them is three extra clicks. The
// per-row menu holds it too, because an inline editor with no visible entry
// point is not discoverable and is unreachable without a pointer.
//
// Имя беседы приходит с сервера и считается там один раз. Пока его нет,
// строка показывает нейтральную заглушку и перерисовывается, когда имя
// доедет. Первой фразой беседы заглушка быть не может: в строке списка нет
// содержимого переписки вовсе (docs/PLAN-CHAT-LIST.md, решение 5).
//
// СПИСОК ПРИХОДИТ ПОРЦИЯМИ. Дотянул до низа — просим следующую. Порог берётся
// с запасом в пол-экрана, чтобы следующая порция успевала приехать до того,
// как человек упрётся в конец.
//
// The menu of a row is the menu of a chat of every list (lex-chat-menu.js, В7.33): Pin or Unpin,
// Mark as read or Mark as unread, Rename, Delete chat — by the three dots, a right click and a hold
// on a touch screen. The pinned chats stand first under «Pinned», a chat marked unread has the dot:
// both are the server's (chat_states.sql), the list draws them.
//
// The Archive (2026-11-23, chat_archive.sql): the menu has Archive, and the archived conversations leave the list. At
// its very end (after «Earlier», once the last portion came) a quiet row «Archived» with their number, only while
// there are some; a press shows them in the panel in the place of the list, under a row back «Archived»; their menu
// says Unarchive. A new message in an archived conversation puts it back in the list (the server's rule). No swipe
// here: a swipe closes the panel.
(function (global) {
  'use strict';

  const { el, icon, iconBtn, confirm, prompt } = WcUI;

  let elList, elSidebar, elRoot, elScrim;
  let hooks = {};
  let items = [];
  let activeId = null;
  let listError = null;   // список не прочитался — это НЕ пустой список
  let listDone = false;   // порций больше нет (или дозагрузка остановлена отказом)
  let archived = [];      // the archived conversations (list_archived_chats), the items of the list
  let archiveOpen = false;
  // The server has the archive: its list was read once. Before that (a base without chat_archive.sql) the menu has no
  // Archive, so nothing offers what the server refuses.
  let archiveKnown = false;

  const DAY = 86400e3;
  function groupOf(ts) {
    const age = Date.now() - (ts || 0);
    if (age < DAY) return 'Today';
    if (age < 7 * DAY) return 'This week';
    if (age < 30 * DAY) return 'This month';
    return 'Earlier';
  }

  const displayTitle = WcUI.conversationTitle;

  // ── The lines of the conversations: one part for two lists (2026-11-28) ──────────────────────────────────────
  // The panel's list (below) and «Flow» (lex-flow.js) draw a conversation with the same line: the title, «Draft: …»,
  // the pin, the dot, the three dots and the menu of a chat (Open in new window, Pin, Mark as read or unread, Archive,
  // Mute, Rename, Delete chat), F2 and Rename inline. createRows(ctx) — ctx: { host() — the element the lines stand in,
  // items() — the conversations it shows, active() — the key of the open one, rerender() — draw the list again,
  // archiveKnown() — the server has the archive, hooks — onOpen(id), onAct(id, act), onDelete(id), onRename(id, title),
  // look — 'panel' (the panel's own line, .wc-conv) or 'flow' (the line of a list of chats, LexSection.row, В7.34),
  // bare(it) — with 'flow': { lead, sub } in place of the mark of Lex and the empty sub line, or null (lex-flow.js) }.
  function createRows(ctx) {
    const h = () => ctx.hooks || hooks;
    // The line being renamed inline: each list keeps its own.
    let renamingId = null;

    async function doRename(id) {
      const it = ctx.items().find((x) => x.id === id);
      if (!it) return;
      renamingId = id;
      ctx.rerender();
      const host = ctx.host();
      const input = host ? host.querySelector('.wc-conv-rename') : null;
      if (!input) {
        // No inline field to focus (the row is not on screen) — fall back to the
        // dialog rather than leaving the person with nothing.
        renamingId = null;
        const next = await prompt('Chat name', (it.title || '').trim(), { okText: 'Rename' });
        if (next !== null) await h().onRename(id, next);
        return;
      }
      input.focus();
      input.select();
    }

    async function commitRename(id, value) {
      renamingId = null;
      const it = ctx.items().find((x) => x.id === id);
      const next = String(value || '').trim().slice(0, 120);
      if (it && next === (it.title || '').trim()) { ctx.rerender(); return; }
      await h().onRename(id, next);
    }

    // What the menu of a chat knows of this row at the moment of the press.
    function chatMenu(it) {
      const t = displayTitle(it);
      const act = (name) => (name === 'delete' ? h().onDelete(it.id) : h().onAct(it.id, name));
      return {
        title: t.untitled ? 'Chat' : t.text,
        // Open in new window (В7.79): the conversation by its key.
        window: { chatKey: it.id },
        // An archived conversation has no pin (archiving took it off): its menu has no Pin.
        pinned: it.archived ? null : !!it.pinned,
        // the mark, or the one number of the chat (chat_read_one.sql): the same the dot of the line shows
        unread: !!it.unread || (global.LexSection && global.LexSection.chatUnread ? global.LexSection.chatUnread(it.id) > 0 || global.LexSection.lexLast(it.id) : false),
        // Mute (chat_read_one.sql): absent while the server has none
        muted: global.LexSection && global.LexSection.isMuted ? global.LexSection.isMuted(it.id) : undefined,
        archived: ctx.archiveKnown() ? !!it.archived : undefined,
        act,
        rename: () => doRename(it.id),
        remove: () => global.LexChatMenu.remove({
          confirm,
          text: 'It disappears from the list. The conversation itself stays in the cloud — nothing is lost there.'
            + (t.untitled ? '' : '\n\n' + t.text),
          act,
        }),
      };
    }

    function row(it) {
      if (it.id === renamingId) {
        const input = el('input.wc-conv-rename', {
          type: 'text',
          value: (it.title || '').trim(),
          maxlength: 120,
          placeholder: 'Name',
          onkeydown: (e) => {
            if (e.key === 'Enter') { e.preventDefault(); commitRename(it.id, e.target.value); }
            else if (e.key === 'Escape') { e.preventDefault(); renamingId = null; ctx.rerender(); }
          },
          // Blur commits rather than cancels: clicking away from a field you
          // just typed into means "keep it" to almost everybody.
          onblur: (e) => { if (renamingId === it.id) commitRename(it.id, e.target.value); },
        });
        return el('.wc-conv', {}, [input]);
      }

      const t = displayTitle(it);
      let line = null;
      const more = iconBtn('dots', 'More', (e) => {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        global.LexChatMenu.open({ ...chatMenu(it), row: line, at: { x: r.left, y: r.bottom } });
      }, 'wc-conv-more');
      const keys = (e) => {
        if (e.key === 'F2') { e.preventDefault(); doRename(it.id); }
      };

      if (ctx.look === 'flow') {
        // The line of a list of chats (В7.34) among the lines of the people: the title (the topic), the time, the pin, «Lex: <its
        // last words>» — «Draft: …» in their place — the grey L, the three dots, and the status dot (В7.136; a conversation has
        // no number, В7.48): grey while Lex writes an answer there, blue while its answer is unread.
        const S = global.LexSection;
        // ctx.say() — what the server says of this row (lex-flow.js `said`): { topic — in place of the title (a feed of the
        // base: its last event), who, words, name — the chat's own name then, face }.
        const say = (ctx.say && ctx.say()) || { topic: '', who: 'Lex', words: '', name: '', face: { lex: true } };
        line = S.row({
          chat: true, topic: true, face: say.face, title: say.topic || t.text, name: say.name || '', who: say.who, sub: say.words, draft: it.id,
          time: S.listTime(it.updatedAt), pinned: !!it.pinned, unread: { chat: it.id }, status: { chat: it.id },
          onClick: () => open(it),
        });
        line.classList.add('lex-flow-lex');
        const main = line.querySelector('.lex-section-row-main');
        if (main) main.addEventListener('keydown', keys);
        line.appendChild(more);
      } else {
        // The pin and the dot are the server's word (В7.34); a press on an unread chat reads it.
        line = el('.wc-conv' + (it.id === ctx.active() ? '.is-active' : '') + (it.unread ? '.is-unread' : ''), {
          role: 'listitem',
          tabindex: '0',
          onclick: () => open(it),
          onkeydown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(it); }
            else keys(e);
          },
        }, [
          // The title, and under it the draft of the chat while it has one (LexSection.draft, lex-drafts.js):
          // «Draft: <the first words>», as in Telegram; repainted in place by the page.
          el('.wc-conv-text', {}, [
            // The title as the line of a chat says it (В7.34): the name 600, the description after « · » in grey.
            convTitle(t),
            ...(global.LexSection && global.LexSection.draft ? [global.LexSection.draft(it.id)] : []),
          ]),
          ...(it.pinned ? [el('span.wc-conv-pin', { title: 'Pinned' }, [icon('pin')])] : []),
          // The status dot of the chat (В7.136): grey while Lex writes an answer there, blue while its answer is unread;
          // repainted in place by the page.
          ...(global.LexSection && global.LexSection.chatStatusDot ? [global.LexSection.chatStatusDot(it.id)] : []),
          more,
        ]);
        line.dataset.statusHost = '';
      }
      // Read ahead on a hover longer than 200 ms (wc-app.js readAhead): the key of its chat.
      line.dataset.chat = it.id;
      // A right click, and a hold on a touch screen: the same menu as the three dots, kept alongside
      // the visible button, not instead of it.
      global.LexChatMenu.attach(line, () => chatMenu(it));
      return line;
    }

    // The title of a line of the list Chats: the name, and the description after « · » (or « | ») in a span of its own; the
    // text of the title stays the whole title.
    function convTitle(t) {
      const n = el('.wc-conv-title' + (t.untitled ? '.is-untitled' : ''), { title: t.text });
      const p = global.LexSection && global.LexSection.splitTitle ? global.LexSection.splitTitle(t.text) : { name: t.text, sep: '' };
      if (!p.sep) { n.textContent = t.text; return n; }
      n.append(p.name, el('span.wc-conv-desc' + (p.sep === ' | ' ? '.is-bar' : ''), {}, [el('span.wc-conv-sep', { text: p.sep }), p.rest]));
      return n;
    }

    function open(it) {
      h().onOpen(it.id);
      if (it.unread && h().onAct) h().onAct(it.id, 'read');
    }

    // titleOf(it) — what the line of that conversation is called (lex-flow.js nameOf: the head of its block says the same).
    return { row, titleOf: (it) => displayTitle(it).text, chatMenu, startRename: doRename, get renaming() { return renamingId; } };
  }
  // The panel's own list.
  const panelRows = createRows({
    host: () => elList, items: () => items, active: () => activeId, rerender: () => render(),
    archiveKnown: () => archiveKnown, look: 'panel',
  });
  const row = (it) => panelRows.row(it);

  // Отказ сети — ОТДЕЛЬНОЕ состояние от пустого списка, и это не педантизм:
  // «No chats yet.» на месте не прочитанного списка — сообщение о том, что у
  // человека нет бесед, то есть неправда о его собственных данных, и повторить
  // попытку ему нечем. Поэтому у отказа своя строка и своя кнопка.
  function errorRow(partial) {
    return el('.wc-convs-error', {}, [
      el('div', { text: partial ? 'Could not load more chats.' : 'Could not load your chats.' }),
      el('button.wc-convs-retry', {
        type: 'button',
        text: 'Retry',
        onclick: () => { if (hooks.onRetry) hooks.onRetry(); },
      }),
    ]);
  }

  // A quiet line of the list: the row «Archived» at the end, the row back at the head of the archive.
  function quietRow(mark, text, n, onclick, label) {
    return el('.wc-conv.is-quiet', {
      role: 'button', tabindex: '0', 'aria-label': label || text, onclick,
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onclick(); } },
    }, [
      el('span.wc-conv-mark', {}, [icon(mark)]),
      el('.wc-conv-title', { text }),
      ...(n ? [el('span.wc-conv-count', { text: String(n) })] : []),
    ]);
  }
  function setArchiveOpen(on) {
    archiveOpen = !!on;
    render();
    if (elList) elList.scrollTop = 0;
  }

  function renderArchive() {
    const nodes = [quietRow('back', 'Archived', 0, () => setArchiveOpen(false), 'Back to the chats')];
    if (!archived.length) {
      const empty = global.LexSection.emptyState({ section: 'archive', title: 'No archived chats.' });
      empty.style.minHeight = '0';   // under the row «‹ Archived»: the two stand in the panel without a scroll
      nodes.push(empty);
    }
    for (const it of archived) nodes.push(row(it));
    elList.replaceChildren(...nodes);
  }

  function render() {
    if (archiveOpen) { renderArchive(); return; }
    if (!items.length) {
      elList.replaceChildren(listError ? errorRow(false) : el('.wc-convs-empty', { text: 'No chats yet.' }),
        ...(!listError && archived.length
          ? [quietRow('archive', 'Archived', archived.length, () => setArchiveOpen(true), `Archived: ${archived.length}`)] : []));
      return;
    }
    const nodes = [];
    let lastGroup = null;
    items.forEach((it) => {
      // The pinned chats come first from the server (list_chats with p_pins), under their own line.
      const g = it.pinned ? 'Pinned' : groupOf(it.updatedAt);
      if (g !== lastGroup) { nodes.push(el('.wc-convs-group', { text: g })); lastGroup = g; }
      nodes.push(row(it));
    });
    // Часть списка пришла, а продолжение отвалилось: показанное остаётся на
    // месте, а обрыв назван словами внизу — молча оборванный список выглядел
    // бы как конец списка.
    if (listError) nodes.push(errorRow(true));
    // The archive, after the last portion only: the end of the list is its place.
    else if (listDone && archived.length) {
      nodes.push(quietRow('archive', 'Archived', archived.length, () => setArchiveOpen(true), `Archived: ${archived.length}`));
    }
    elList.replaceChildren(...nodes);
  }

  // ── Дозагрузка по прокрутке ───────────────────────────────────────────────
  //
  // ⚠ ТРИ УСЛОВИЯ, И КАЖДОЕ ОБЯЗАТЕЛЬНО. `listDone` — список кончился (его же
  // ставит отказ, чтобы прокрутка не долбила упавший сервер). `hooks.onLoadMore`
  // сам держит замок «один запрос за раз»: событие прокрутки приходит на каждый
  // кадр, и без замка быстрый мах послал бы пять запросов с одним курсором.
  // Порог в пол-экрана — чтобы порция успевала приехать до упора в конец.
  function onScroll() {
    if (listDone || !hooks.onLoadMore) return;
    const gap = elList.scrollHeight - elList.scrollTop - elList.clientHeight;
    if (gap < elList.clientHeight * 0.5) hooks.onLoadMore();
  }

  // ── Жест ─────────────────────────────────────────────────────────────────
  //
  // Шторка обязана ходить ЗА ПАЛЬЦЕМ, а не появляться по нажатию. Разница не
  // косметическая: пока палец на экране, человек видит, сколько он вытянул и
  // что будет, если отпустить, — и может передумать на полпути. Кнопка такого
  // не даёт.
  //
  // Два входа: свайп от ЛЕВОГО КРАЯ открывает (системный жест «назад» на iOS
  // начинается там же, и приложение обязано вести себя так же), протяжка по
  // самой шторке закрывает.
  //
  // Решение на отпускании — по расстоянию ИЛИ по скорости. Только расстояние —
  // и быстрый короткий флик, которым обычно и закрывают, не срабатывает;
  // только скорость — и медленная уверенная протяжка на весь экран не
  // срабатывает тоже.
  const EDGE_PX = 28;        // ширина полосы у края, с которой начинается жест
  const FLICK_VPX = 0.45;    // px/мс — порог «это был бросок, а не перетаскивание»

  function installDrag() {
    let active = false;
    let opening = false;
    let startX = 0, startY = 0, lastX = 0, lastT = 0, vx = 0;
    let width = 1;
    let decided = false;   // поняли ли, что это горизонтальный жест

    const setShift = (px) => {
      elSidebar.style.transition = 'none';
      elSidebar.style.transform = 'translateX(' + px + 'px)';
      // Затемнение набирается пропорционально вытянутому — иначе оно
      // появлялось бы скачком в конце.
      elScrim.hidden = false;
      elScrim.style.opacity = String(Math.max(0, Math.min(1, 1 + px / width)));
    };

    const release = (open) => {
      elSidebar.style.transition = '';
      elSidebar.style.transform = '';
      elScrim.style.opacity = '';
      WcSidebar.toggle(open);
    };

    document.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;         // мышью тянуть нечего
      const closed = elRoot.classList.contains('is-sidebar-collapsed');
      if (closed && e.clientX > EDGE_PX) return;
      if (!closed && !elSidebar.contains(e.target) && e.target !== elScrim) return;
      active = true; decided = false; opening = closed;
      width = elSidebar.getBoundingClientRect().width || 1;
      startX = lastX = e.clientX; startY = e.clientY; lastT = e.timeStamp; vx = 0;
    }, { passive: true });

    document.addEventListener('pointermove', (e) => {
      if (!active) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!decided) {
        // Пока не решили — не мешаем: вертикальное движение это прокрутка
        // списка, и перехватывать её нельзя.
        if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 8) { active = false; return; }
        if (Math.abs(dx) < 8) return;
        decided = true;
      }
      const dt = Math.max(1, e.timeStamp - lastT);
      vx = (e.clientX - lastX) / dt;
      lastX = e.clientX; lastT = e.timeStamp;
      // Открываем: от -width к 0. Закрываем: от 0 к -width.
      const shift = opening
        ? Math.min(0, -width + Math.max(0, dx))
        : Math.max(-width, Math.min(0, dx));
      setShift(shift);
    }, { passive: true });

    const finish = (e) => {
      if (!active) return;
      active = false;
      if (!decided) return;                 // жеста не было — состояние не трогаем
      const dx = (e && e.clientX != null ? e.clientX : lastX) - startX;
      const far = Math.abs(dx) > width * 0.4;
      const flick = Math.abs(vx) > FLICK_VPX;
      const forward = opening ? (dx > 0) : (dx < 0);
      const commit = (far || flick) && forward;
      release(opening ? commit : !commit);
    };
    document.addEventListener('pointerup', finish, { passive: true });
    document.addEventListener('pointercancel', finish, { passive: true });
  }

  const WcSidebar = {
    init(h) {
      hooks = h;
      elList = document.getElementById('wc-convs');
      elList.addEventListener('scroll', onScroll, { passive: true });
      elSidebar = document.getElementById('wc-sidebar');
      elRoot = document.getElementById('wc-root');
      elScrim = document.getElementById('wc-scrim');
      installDrag();

      document.getElementById('wc-new-chat').addEventListener('click', () => {
        hooks.onNew();
        WcSidebar.close();
      });
      // «New chat» in the drawer itself: from a section the pencil of the head is not there.
      global.LexNews.renderNewChat(document.getElementById('wc-sidebar-new'), 'New chat', () => {
        hooks.onNew();
        WcSidebar.close();
      });
      document.getElementById('wc-sidebar-close').addEventListener('click', () => WcSidebar.toggle(false));
      // The lines of the bar switch the panel: open it, or close it when it is open (В7.76).
      document.getElementById('wc-sidebar-open').addEventListener('click', () => WcSidebar.toggle());
      elScrim.addEventListener('click', () => WcSidebar.toggle(false));
      // The drawer takes the whole width of the window (Gennady 10.12.2026): no strip of the chat beside it to press, so a
      // window with a keyboard and a mouse (the narrow Mac app) closes it by Escape too — after a menu or a field took theirs.
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || e.defaultPrevented || !WcSidebar.isOpen() || !elSidebar.classList.contains('is-feed')) return;
        const menu = [...document.querySelectorAll('#wc-menu, #wc-modal, [role="menu"], [role="dialog"], .wc-sheet')]
          .some((n) => !n.hidden && n.getClientRects().length > 0);
        if (menu) return;
        e.preventDefault();
        WcSidebar.toggle(false);
      });
    },

    setItems(next, active, meta) {
      items = (next || []).slice();
      activeId = active === undefined ? activeId : active;
      if (meta) { listError = meta.error || null; listDone = !!meta.done; }
      render();
      // Порция пришла, а список всё ещё короче окна — значит прокрутке нечем
      // сработать, и следующая порция не придёт никогда. Спрашиваем сами.
      if (!listDone && elList && elList.scrollHeight <= elList.clientHeight) onScroll();
    },

    // The archived conversations (list_archived_chats): the row «Archived» counts them, the archive shows them.
    setArchived(next) {
      archived = (next || []).slice();
      archiveKnown = true;
      render();
    },

    setActive(id) {
      activeId = id;
      render();
    },

    toggle(open) {
      const collapsed = elRoot.classList.contains('is-sidebar-collapsed');
      const want = open === undefined ? collapsed : open;
      // A window of one chat (?window=chat, lex-chat-window.js, В7.79) has no panel: neither ☰ nor the swipe opens it.
      if (want && document.documentElement.dataset.lexWindow) return;
      // A wide window of an account with chats of people has no drawer: its chats are the column «Flow» (lex-flow.js),
      // and ≡ shows it (hooks.lines — true: the page did that, the drawer stays closed).
      if (want && hooks.lines && hooks.lines()) {
        if (!collapsed) WcSidebar.toggle(false);
        return;
      }
      elRoot.classList.toggle('is-sidebar-collapsed', !want);
      // ≡ of the window stands under the open drawer (its bar is a layer of its own): the drawer's own ≡ takes its place,
      // the same corner and size, and closes it (the board N of «the sidebar without what is rare», 19.12.2026).
      if (want && elSidebar.classList.contains('is-feed')) {
        const o = document.getElementById('wc-sidebar-open');
        const c = document.getElementById('wc-sidebar-close');
        const r = o && o.getBoundingClientRect();
        if (c && r && r.width) Object.assign(c.style, { left: `${Math.round(r.left)}px`, top: `${Math.round(r.top)}px`, width: `${Math.round(r.width)}px`, height: `${Math.round(r.height)}px` });
      }
      // Щелчок под пальцем на ЗАЩЁЛКИВАНИИ — в тот кадр, где меняется класс и
      // начинается доводка. Не во время протяжки: `pointermove` приходит на
      // каждый кадр, и отклик там был бы не щелчком, а дребезгом.
      //
      // Условие «состояние изменилось» — не перестраховка. Через эту точку
      // проходит и `close()`, который зовут открытие беседы и «новый чат»; там
      // шторка чаще всего УЖЕ закрыта, и безусловный отклик означал бы щелчок
      // на каждой отправке. Цена условия: брошенная на полпути протяжка
      // отщёлкивает назад молча — состояние-то не менялось.
      if (want !== !collapsed) WcHaptics.press();
      // The drawer covers the thread at EVERY width now, so the scrim that
      // catches the tap-to-close is not a phone-only thing any more. It used
      // to be gated on .is-narrow; with the sidebar-as-column gone, that gate
      // would have left a desktop drawer with no way to dismiss it except the
      // hamburger.
      elScrim.hidden = !want;
      // Единая точка для решения про клавиатуру/курсор в поле ввода — что
      // кнопка, что жест (installDrag выше) заканчиваются здесь, и оба пути
      // обязаны решаться одинаково (wc-app.js: onSidebarToggle).
      if (hooks.onToggle) hooks.onToggle(want);
    },

    // Any action that moves the reader into the conversation closes the
    // drawer — it is lying over what they just asked to look at.
    close() { WcSidebar.toggle(false); },
    isOpen() { return !!elRoot && !elRoot.classList.contains('is-sidebar-collapsed'); },

    startRename(id) { return panelRows.startRename(id); },
    // The same lines for another list (lex-flow.js): see createRows.
    createRows,
  };

  global.WcSidebar = WcSidebar;
})(typeof self !== 'undefined' ? self : globalThis);
