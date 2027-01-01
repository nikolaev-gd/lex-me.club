// wc-section-make.js — the one place that builds a section of the page and the Mac app: News, Calendar, Extended Mind,
// Profi.ru, Agents, Shopping list, Docs, Settings (30.11.2026; docs/spec/27-sections.md, «Раздел стоит в любом месте»).
//
// Gennady, 30.11.2026: «Блок должен быть условно полноценным, то есть там всё должно быть, как есть, если бы это была
// обычная страница». A section is one code for the page's own place (#wc-section-host, wc-app.js) and for any other — a
// tile, a column, a dialog: it stands any number of times, each instance with its own screens, its own arrow, its own
// places in the lists and its own signals; the data behind them is the server's, and what one instance changed the others
// show at once (LexSection.peers, the store of the agents).
//
// create(base) — what does not depend on the place, from the page once:
//   signals, rpc(name, args), post(kind, body), read, kept(name, args), keep(name, args, value)   the server and the copies
//   call.calendar(sub, query, body), call.agents(body), call.shopping(body), call.docs(sub, query, body)   its functions
//   docs                { beacon, upload, picture, account }
//   em                  { held, idOf(chatKey) } — the feeds of Extended Mind the window holds (LexSection.keep)
//   ui                  { tabs, menu, toast(text, error), confirm, prompt, money, pickModel, pickAgentModel, modelLabel, copy,
//                       markdown(host, text) } — the sheets, menus and questions are the window's, one for every place
//   has(id)             the account has that section
//   settings()          what the screen of the settings needs (wc-settings.js): the account, rpc, kept, onSignOut
//   lists()             the lists of chats of the board (wc-messenger.js): «Archived» and «Waiting» of one of them
//   askLex(screen, mode) the entry of Lex on a card of the calendar (В7.166): the word about what the screen shows — the
//                       field over it with its pill, or the chat of the thing with its agent (wc-app.js askAboutScreen)
// gives:
//   build(id, place) → the section itself (show, hide, destroy, el …): the page puts it where it wants
//   put(id, place)   → a section standing in place.host: { id, el, live, show(opts), hide(), destroy() }. show(opts):
//                      { agent: key, at } — Agents on a screen of that agent (wc-agents.js at: 'folder', 'passport', 'log',
//                      'archived', 'screen'; none — its own), { page: id } — Docs at that page, { reveal } — Calendar at an event,
//                      { order } — New orders at that order, { at: 'feed' | 'settings' } — that screen of Profi.ru,
//                      (a calendar tile of before 15.12.2026 with { at: 'calendar' | 'reminders' } — the new calendar on its day),
//                      { act } — what is done once it stands: News 'refresh' | 'settings', Docs 'trash' | 'versions' |
//                      'inside' (with page), Calendar 'add'
//                    where() → what is open inside it, to be put back by restore(w) after a reload; null — as it begins
//                    frame — its frame (LexSection.frameOf: levels, up, onMoved, the bar and the arrow)
//
// place — the place the section stands in (everything but the first line is optional in a place of its own):
//   host                the element it fills (put): its width is the section's width — no section asks the window's
//   key                 the name of the place, the same after a reload (the id of a tile): the slot of Docs on this device
//   openChat(x)         open a chat: { section: 'news', chatKey, title, shown } · { section: 'agents', agent, chatKey } ·
//                       { section: 'profi', order, held, keep, opts } · { section: 'em', feed }; x.wanted() — still wanted
//   newChat(x)          a new chat with an agent: { agent, run? } — run: the line of the journal the question is about
//   out()               { title, go } of what stands outside the place, for the arrow of the first screen; null — none
//   changed()           what where() says may be another now
//   openProfi(at, name) a screen of Profi.ru asked for on a screen of its agent (Agents): a report of Today — 'report' and
//                       its name
//   openAgentSettings() the gear of New orders (Profi.ru): the screen of Агент Профи, its settings → true
//   one                 the section is a screen of one agent: its list is no stop on the way back (Agents)
//   openFolder(agent)   «Chats» of an agent's own screen pressed where its chats stand outside the place → true (Agents)
//   openKey(), chatOpen()   the key of the chat of the section open beside it, and whether one is
//   showCard(x), cardFailed(why)   News: the text of a card at once; none — the chat opens when it is ready
// and only the page gives: back (the arrow of the window, lex-back.js; none — the section's own, in its own bar), head(spec)
//   (the head of the section in the bar of the window; none — its own bar), root(), showFeed(order), clients(names),
//   onScreen(id, agent), wide(), onChange(payload), paintBar(), page: true.
(function (global) {
  'use strict';

  const quiet = (where) => (e) => console.warn(`[section ${where}]`, e && e.message);

  // ── Extended Mind: the list of its feeds ────────────────────────────────────────────────────────────────────
  function createEm(d) {
    const S = global.LexSection;
    let rows = [];
    const lines = d.held.watcher();
    const frame = S.createFrame({
      title: 'Extended Mind',
      cls: 'lex-em',
      back: d.back,
      out: d.out,
      // An entry of a feed came or changed, a question came or got its answer: the signal «em».
      signals: d.signals,
      events: ['em'],
      check: async () => { await readHome(); },
      // Back to the list: it is read again, and a reading that failed says nothing (Gennady, 20.11.2026).
      onBack: (id) => { if (id === 'home') readHome().catch((e) => console.warn('[em] back:', e && e.message)); },
    });
    function paint() {
      if (frame.screen !== 'home') return;
      const list = S.make('div', 'lex-section-list');
      lines.unwatch();
      for (const r of rows) {
        const isQ = r.kind === 'question';
        const line = S.row({
          chat: true, topic: true, full: true, id: r.kind, cls: `lex-em-feed-${r.kind}`,
          title: r.title,
          // Questions: how many wait for an answer, and the newest of them.
          mark: isQ && r.open ? String(r.open) : null,
          sub: r.last || (r.count ? r.hint : 'Nothing yet.'),
          // How many entries are unread (В7.48); the feed of questions — the section Questions.
          unread: isQ ? { section: 'questions' } : { chat: `__lex_em_${r.kind}__` },
          onClick: () => frame.open((wanted) => d.openFeed(r.kind, wanted), 'The feed did not open.'),
        });
        list.appendChild(line);
        // A feed is read ahead while its line is on the screen: a press shows it at once.
        lines.watch(line, `feed:${r.kind}`, [r.count, r.lastAt, r.last, r.open].join('|'));
      }
      frame.body.replaceChildren(list);
    }
    // The feeds and the questions: the copy this device kept while the section holds none yet,
    // then the server's answer (lex-reads.js).
    async function readHome() {
      await d.read('lex_em_feed_home', { p_without: ['question'] }, (v) => { rows = v || []; paint(); }, () => !rows.length);
    }
    return {
      el: frame.el,
      stopOpening: frame.stopOpening,
      // A feed or a question was left and its moment written: read it again for the next press.
      visited(chatKey) {
        const id = d.idOf(chatKey);
        if (id) d.held.ahead(id, null);
      },
      async show() {
        frame.enter();
        // What this device saw the last time, in the first frame; the server comes after.
        let read = true;
        try {
          await readHome();
        } catch (e) {
          // Silent on the screen: the copy of the last time stays, and the bot's alert tells what is broken.
          read = false;
          console.warn('[em] show:', e && e.message);
        }
        if (frame.isShown()) {
          frame.watch();
          // A reading that failed: the frame looks again after a pause until one look goes.
          if (!read) frame.lookNow();
        }
      },
      // The page started and the account has the section: its list is read and drawn before
      // the section is shown, so the first press shows what is there now.
      async warm() {
        if (frame.isShown()) return;
        await readHome();
      },
      hide() { frame.unwatch(); },
      destroy() { lines.unwatch(); frame.destroy(); },
    };
  }

  // ── the archived chats or the chats that wait of one list of the board (wc-messenger.js screenOf) ──
  function createChats(d) {
    const S = global.LexSection;
    const frame = S.createFrame({ title: d.title || (d.what === 'archived' ? 'Archived' : d.what === 'all' ? 'Chats' : 'Waiting'), cls: 'lex-chats-sec', back: d.back, out: d.out });
    let leave = null;
    function paint() {
      const rows = d.lists().screenRows(d.what, d.kind, d.ref, d.open);
      if (!rows) { frame.body.replaceChildren(); return; }
      const top = frame.body.scrollTop;
      const list = S.make('div', 'lex-section-list');
      list.append(...rows);
      frame.body.replaceChildren(rows.length ? list : d.what === 'archived'
        ? S.emptyState({ section: 'archive', title: 'No archived chats.' }) : d.what === 'all' ? S.emptyState({ section: 'flow', title: 'No chats here.' })
          : S.emptyState({ section: 'flow', title: 'Nothing is waiting for you.' }));
      frame.body.scrollTop = top;
    }
    return {
      el: frame.el,
      async show() {
        frame.enter();
        if (!leave) leave = d.lists().screenOpen(d.what, () => { if (frame.isShown()) paint(); });
        paint();
      },
      hide() { if (leave) { leave(); leave = null; } },
      destroy() { this.hide(); frame.destroy(); },
    };
  }

  function create(base) {
    const ui = base.ui;
    let agents = null;   // what the window holds of the agents (wc-agents.js createStore), one for every instance

    const MAKE = {
      // The feed, its cards and its settings are lex-news.js, the same code as in the extension.
      news: (p, place) => global.LexNews.createFeed({
        ...place,
        signals: base.signals,
        rpc: base.rpc,
        post: base.post,
        copy: ui.copy,
        modelLabel: ui.modelLabel,
        pickModel: ui.pickModel,
        showCard: p.showCard || (() => false),
        // The field stays away until a chat stands behind the text, or a word would go to
        // the chat before. The arrow leads back, and a press on the card tries again.
        cardFailed: p.cardFailed || ((why) => ui.toast('The chat did not open: ' + why, true)),
        openChat: (x) => p.openChat(Object.assign({ section: 'news' }, x)),
        // The feed with the place in it, kept by the page's feed itself among the page's copies (lex-reads.js,
        // news_feed); its settings and the head of a news chat are read the way of every screen, the copy first.
        keepFeed: p.page ? (value) => { base.keep('news_feed', {}, value); } : undefined,
        keptFeed: () => base.kept('news_feed', {}),
        read: base.read,
        head: p.head,
        tabs: ui.tabs,
      }),
      // The calendar of the base (wc-calendar.js): its reads and writes through the edge function calendar.
      calendar: (p, place) => global.WcCalendar.createSection({
        ...place,
        signals: base.signals,
        call: base.call.calendar,
        // The copy of the days this device kept (lex-reads.js, `calendar`): the first frame of the section.
        kept: (span) => base.kept('calendar', span),
        head: p.head,
        tabs: ui.tabs,
        // The entry of Lex on a card (В7.166): the word about the thing — the field over it, or the chat of its agent.
        ...(typeof base.askLex === 'function' ? { ask: (screen, mode) => base.askLex(screen, mode) } : {}),
      }),
      em: (p, place) => createEm({
        ...place,
        signals: base.signals,
        read: base.read,
        held: base.em.held,
        idOf: base.em.idOf,
        openFeed: (feed, wanted) => p.openChat({ section: 'em', feed, wanted }),
      }),
      profi: (p, place) => global.LexProfi.createSection({
        ...place,
        // The feed of new orders and the settings stand over the first screen of the section, which is never shown; on
        // the page the arrow leads back to the main page of the people.
        root: p.root || place.out || (() => null),
        showFeed: p.showFeed,
        signals: base.signals,
        rpc: base.rpc,
        clients: p.clients,
        read: base.read,
        copy: ui.copy,
        openOrder: (order, wanted, held, keep, opts) => p.openChat({ section: 'profi', order, wanted, held, keep, opts }),
        notify: (text) => ui.toast(text, true),
        onChange: p.onChange,
        // A signal «profi» about another chat than the one open reads nothing (lex-profi.js poll, profi_signal_chat.sql).
        openKey: p.openKey,
        head: p.head,
        // Delete chat asks first (the dialog В7.16).
        confirm: ui.confirm,
        // The gear of New orders in a place of its own: the screen of Агент Профи (its settings since 02.12.2026).
        settings: p.openAgentSettings || null,
        // New orders on the screen — in the window or in a tile — reads its line (new_orders_read_on_open.sql).
        feedRead: base.feedRead || null,
        stands: base.stands || null,
      }),
      agents: (p, place) => {
        if (!agents) {
          agents = global.WcAgents.createStore({ signals: base.signals, rpc: base.rpc, call: base.call.agents, kept: base.kept, toast: ui.toast });
        }
        return global.WcAgents.createSection({
          ...place,
          root: p.one ? place.out : null,
          openFolder: p.openFolder,
          store: agents,
          signals: base.signals,
          rpc: base.rpc,
          call: base.call.agents,
          kept: base.kept,
          openChat: (agent, chatKey, wanted) => p.openChat({ section: 'agents', agent, chatKey, wanted }),
          // The page has the capsule «New chat» on these screens, a place of its own has the pencil in their head.
          newChat: p.page || !p.newChat ? null : (agent) => p.newChat({ agent }),
          ask: (agent, run) => { if (p.newChat) p.newChat({ agent, run }); },
          pickModel: ui.pickAgentModel,
          menu: ui.menu,
          toast: ui.toast,
          confirm: ui.confirm,
          prompt: ui.prompt,
          money: ui.money,
          markdown: ui.markdown,
          profi: () => (p.openProfi && base.has && base.has('profi') ? p.openProfi : null),
          chatOpen: p.chatOpen,
          openKey: p.openKey,
          onScreen: p.onScreen,
          wide: p.wide,
          onChange: p.onChange,
        });
      },
      // The section «Shopping list» (wc-shopping.js): the function shopping of the server, the common question.
      shopping: (p, place) => global.WcShopping.createSection({
        ...place,
        signals: base.signals,
        call: base.call.shopping,
        // The copy of the list this device kept (lex-reads.js, `shopping`): the first frame of the section.
        kept: () => base.kept('shopping', {}),
        confirm: ui.confirm,
      }),
      // The section «Docs» (wc-docs.js): the function docs of the server, its signal «docs». A place of its own keeps its
      // copies under keys of its own, as a window of a page does (wc-app.js, account).
      docs: (p, place) => global.WcDocs.createSection({
        ...place,
        signals: base.signals,
        call: base.call.docs,
        beacon: base.docs.beacon,
        upload: base.docs.upload,
        picture: base.docs.picture,
        account: () => (place.place ? `${base.docs.account()}:place:${place.place}` : base.docs.account()),
        paintBar: p.paintBar,
      }),
      // The settings of the window (wc-settings.js): the rows of its sheet.
      settings: (p, place) => global.WcSettings.createSection({ ...place, ctx: base.settings }),
      // «Archived», «Waiting» of a list of chats (⋯ of its tile): { what, kind, ref }.
      chats: (p, place) => createChats({ ...place, ...p.chats, lists: base.lists, open: (ref) => p.openChat({ section: 'chats', ref }) }),
    };

    let places = 0;
    function build(id, place) {
      const p = Object.assign({ openChat: () => {} }, place);
      const at = p.page ? { back: p.back } : { back: 'own', out: p.out, changed: p.changed, place: String(p.key || `p${++places}`) };
      return MAKE[id](p, at);
    }

    function put(id, place) {
      const live = build(id, place);
      const el = document.createElement('div');
      el.className = 'lex-section-place';
      el.dataset.section = id;
      el.appendChild(live.el);
      place.host.appendChild(el);
      let started = false;
      let dead = false;
      return {
        id,
        el,
        live,
        frame: global.LexSection.frameOf(live.el),
        async show(opts) {
          if (dead) return;
          const o = Object.assign({}, opts);
          const back = started && !o.fresh;
          el.hidden = false;
          started = true;
          // Profi.ru has no first screen of its own: New orders is the one it is entered on.
          if (id === 'profi' && (!back || o.order || o.at)) live.enter(o.at === 'settings' || o.at === 'report' ? o.at : 'feed', o.order || null);
          if (id === 'agents' && o.agent) {
            await live.at(o.agent, o.at);
            if (dead) return;
            await live.show({ back: true });
          } else {
            // Said before it is on the screen: the calendar is entered on that day.
            if (id === 'calendar' && o.reveal && !back) { live.reveal(o.reveal); o.reveal = null; }
            await live.show({ back });
          }
          if (dead) return;
          if (id === 'docs' && o.page) await live.open(o.page);
          if (id === 'calendar' && o.reveal) await live.reveal(o.reveal);
          if (dead || !o.act) return;
          if (id === 'news' && o.act === 'refresh') live.refresh();
          if (id === 'news' && o.act === 'settings') live.openSettings();
          if (id === 'calendar' && o.act === 'add') live.add();
          if (id === 'docs') await (o.act === 'inside' ? live.addInside(o.page) : live.screenAt(o.act, o.page));
        },
        where: () => (live.where && started ? live.where() : null),
        async restore(w) { if (!dead && w && live.restore) await live.restore(w); },
        hide() { if (dead) return; live.hide(); el.hidden = true; },
        // The place goes: nothing of the section is left — its signals, timers, listeners. → when what waited was sent.
        async destroy() {
          if (dead) return;
          dead = true;
          const done = live.destroy();
          el.remove();
          await Promise.resolve(done).catch(quiet(id));
        },
      };
    }

    return { build, put };
  }

  global.WcSectionMake = { create };
})(typeof window !== 'undefined' ? window : globalThis);
