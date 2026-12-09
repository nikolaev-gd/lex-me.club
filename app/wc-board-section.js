// wc-board-section.js — a section of the page inside a tile of the board (docs/spec/20-chat.md, «Плитка открывает, не уводя
// с доски»; 27-sections.md, «Раздел стоит в любом месте»). The page and the Mac app (one build); the iPhone has its own.
//
// Gennady 30.11.2026: «Блок должен быть условно полноценным, то есть там всё должно быть, как есть, если бы это была обычная
// страница»; «всё должно открываться в нашем блочном формате». Nothing is drawn here: the screens are the sections
// themselves (wc-section-make.js put), what is open and where «‹» leads is wc-board-nav.js. Here is only the place:
//
//   screen(spec, o)   the section as a screen of a place — what nav.entity(make) holds: { el, key, place(alone), up(),
//                     levels(), close(), pullBy(spec), go(spec) }. spec: { section, agent?, at?, page?, order?, reveal?, title? }.
//                     o: id, slot (the tile; the tile and the place in it), close(), up(), hold(anchor), back — the name «‹» leads to;
//                     moved() its levels changed; openChat(ref) / newChat(agent, run) / openFolder(agent) → true when the
//                     place took it (the unit: its path).
//   over a tile       open(id, spec): the tile shows the section in its own frame, «‹» brings the tile back — at any of the
//                     four sizes (webchat/wc-board-open.js: a press inside a tile opens in that tile only). over(id, dims) →
//                     its node or null.
//   a tile of it      sectionTile(id, dims, tile): the kind «section» (ref { section, agent?, at?, page? }).
//   from outside      find(spec) → the tile of the space where that section stands, or null; show(id, spec) — it goes there
//                     (a tile just put: at its first showing); chatIn(ref) → { id, slot } of a tile whose section has that
//                     chat open; menuItems(id) — the section's own menu. spec also has { feed, place } — Extended Mind with
//                     that feed open in it, place — what its chat is asked for (wc-board-live.js tell) — and at:
//                     'feed' | 'settings' of Profi.ru; { act } — what is done once it stands (wc-section-make.js put);
//                     { chats: { what, kind, ref } } — the section «chats»: «Archived» or «Waiting» of a list of the board.
//   a block that is    whole(id, dims): the shopping list as big as its section (a list wide, four cells high) — the section
//   the section        itself stands in its tile.
//   of «Add block»     preview(tile, dims): the section drawn for the preview of «Add block» — one at a time, let go by
//                      previewOff().
//   over a screen      the settings of Profi.ru from the passport of its agent: one more section in the same place, «‹» back
//                      to the passport.
// What stands open is kept on this device over a reload (d.kept, webchat/wc-board-kept.js): position() / restore(p) of a
// screen — what is inside the section, the section over it, the chat over them.
//
// One head: the bar of the section is the head of the tile — its name, its buttons, its arrow; ✕ stands in it only while the
// screen stands beside something or is a pulled out card. One «‹»: on a screen inside the section it leads one screen back,
// on the lowest one — out of it, when the screen stands alone. A chat opened from the section is one level more over it in
// the same place (a live chat of the board, wc-board-chat.js leaf), «‹» — back to the section as it stood.
//
// create(d) — d:
//   make                the factory of the sections (WcSectionMake.create)
//   chat()              the chats of the board (wc-board-chat.js): leaf, dropLeaf, newAgentRef(agent, run)
//   space(), refresh()  the board
//   block(id)           a tile of the layout, or null; tiles() — all of them; focused() the tile on the whole board; unfocus(), spaceName()
//   menu(anchor, items)
//   kept                what stands open in the tiles over a reload (webchat/wc-board-kept.js)
//   has(id)             the account has that section
(function (global) {
  'use strict';

  const N = global.WcBoardNav;
  const CLOSE_D = 'M6 6l12 12M18 6L6 18';
  const SVG = 'http://www.w3.org/2000/svg';
  const NAMES = { agents: 'Agents', news: 'News', calendar: 'Calendar', shopping: 'Shopping list', docs: 'Docs', profi: 'New orders', em: 'Extended Mind', settings: 'Settings', chats: 'Chats' };
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  function icon(d) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    s.appendChild(p);
    return s;
  }
  const oneLine = (s) => (global.LexAgentWords ? global.LexAgentWords.shown(s || '') : String(s || '').replace(/\s+/g, ' ').trim());
  // The chat a section asks to open, as the board names it.
  function refOf(x) {
    if (x.section === 'agents') return { kind: 'folder_message', chatKey: String(x.chatKey), agent: x.agent.key, title: oneLine(x.title || x.agent.name) || 'Agent' };
    if (x.section === 'profi') return { order: String(x.order), source: 'profi', tab: 'profi', title: 'Chat' };
    if (x.section === 'chats') return x.ref;
    if (x.section === 'em') return { kind: 'lex', chatKey: `__lex_em_${x.feed}__`, title: NAMES.em };
    return { kind: 'lex', chatKey: String(x.chatKey), title: oneLine(x.title) || 'News' };
  }
  const showOf = (spec) => ({ agent: spec.agent, at: spec.at, page: spec.page, order: spec.order, reveal: spec.reveal, act: spec.act });
  const asks = (spec) => !!(spec && (spec.agent || spec.at || spec.page || spec.order || spec.reveal || spec.feed || spec.act));
  // What a section over a tile is kept by (the words of a notification, an order to bring into view are of one press).
  const keepOf = (spec) => { const r = {}; for (const k of ['section', 'agent', 'at', 'page', 'back', 'chats', 'title']) if (spec[k]) r[k] = spec[k]; return r; };

  function create(d) {
    const slotOf = (id) => `${d.space() || 'today'}|${id}`;
    const overs = new Map();   // slot → what is open over a tile (wc-board-nav.js)
    const tiles = new Map();   // slot → the section of a tile of its own
    const asked = new Map();   // slot → what a tile not drawn yet is asked for (show)
    const ups = new Map();     // slot → who takes «‹» on the lowest screen of a section over a tile, instead of the tile (the
                               // window of Lex in the corner: its stack, wc-board-corner.js)
    const lefts = new Map();   // slot → what a pull of its head out of the window of Lex does (wc-board-corner.js left)
    // The window of Lex in the corner: what stands in it came from outside — it is not kept over a reload, not pulled out.
    const isCorner = (id) => id === global.LexBoard.CORNER;

    function screen(spec, o) {
      const el = make('section', 'lex-board-ent lex-board-sec');
      const body = make('div', 'lex-board-ent-body lex-board-sec-body');
      el.appendChild(body);
      el.setAttribute('aria-label', NAMES[spec.section] || 'Section');
      const chatSlot = `${o.slot}~chat`;
      let alone = null;
      let chat = null;        // { ref, nav, top } — a chat opened from the section
      let sub = null;         // { s, spec } — a section over it in the same place (the settings of Profi.ru)
      let standing = false;   // what stood open before a reload is being put back: nothing is kept meanwhile
      let pull = null;
      let said = '';
      let dead = false;
      let stood = false;      // it was on the screen
      const put = d.make.put(spec.section, {
        host: body,
        key: o.slot,
        chats: spec.chats || null,
        changed: () => note(),
        // A report of Today from the main screen of Агент Профи (at 'report', name), and the gear of New orders — the
        // screen of Агент Профи, its settings (02.12.2026).
        openProfi: o.child ? null : (at, name) => openSub({ section: 'profi', at: at || 'feed', order: name || null }),
        openAgentSettings: o.child ? null : () => { openSub({ section: 'agents', agent: 'profi-marketer', at: 'passport' }); return true; },
        one: !!spec.agent,
        out: () => (alone && o.up ? { title: o.back || 'the board', go: () => o.up() } : null),
        openChat: (x) => { if (dead || (x.wanted && !x.wanted())) return; const ref = refOf(x); if (!o.openChat || !o.openChat(ref)) openChat(ref); },
        newChat: ({ agent, run }) => { if (dead) return; if (!o.newChat || !o.newChat(agent, run)) openNew(agent, run); },
        openFolder: o.openFolder || null,
        showFeed: (order) => { put.show({ order: order || null }); },
        openKey: () => (chat && chat.ref.chatKey) || null,
      });
      const frame = put.frame;
      const bar = frame.bar;
      bar.classList.add('lex-today-head');
      if (frame.arrow) {
        frame.arrow.classList.add('lex-board-ent-back');
        frame.arrowHeld = N.holdBack(frame.arrow, (b) => { if (o.hold) o.hold(b); });
      }
      const x = make('button', 'wc-icon-btn is-44 lex-board-chat-btn lex-board-ent-close lex-press');
      x.type = 'button';
      x.title = `Close ${(NAMES[spec.section] || 'the section').toLowerCase()}`;
      if (spec.agent) x.title = 'Close the agent';
      x.setAttribute('aria-label', x.title);
      x.appendChild(icon(CLOSE_D));
      x.addEventListener('click', (e) => { e.stopPropagation(); o.close(); });
      const mark = () => {
        if (pull) { bar.dataset.boardHpull = '1'; bar.__boardPull = pull; } else { delete bar.dataset.boardHpull; bar.__boardPull = null; }
      };
      // The path shows the levels: told when one came or went (not at every painting of a head).
      const tell = () => {
        const now = s.levels().map((l) => l.title).join('\n');
        if (now === said) return;
        said = now;
        Promise.resolve().then(() => { if (!dead && o.moved) o.moved(); });
      };
      // ✕ stands on the lowest screen only: on a screen inside «‹» is the one way back.
      const paintX = () => {
        const on = alone === false && !!o.close && frame.levels().length === 1;
        if (on !== (x.parentNode === bar)) { if (on) bar.appendChild(x); else x.remove(); }
      };
      const note = () => { if (!dead && !standing && o.note) o.note(); };
      frame.onMoved(() => { paintX(); tell(); note(); });

      // ── a chat over the section, in the same place ──
      function openChat(ref) {
        const c = d.chat();
        if (!c) return;
        if (chat) c.dropLeaf(chatSlot);
        chat = { ref, nav: N.create({ changed: () => d.refresh() }), top: chat ? chat.top : frame.body.scrollTop };
        said = '';
        d.refresh();
      }
      function openNew(agent, run) {
        const c = d.chat();
        const ref = c && c.newAgentRef ? c.newAgentRef(agent, run) : null;
        if (ref) openChat(ref);
      }
      // A feed of Extended Mind opens as a chat over the section; open already — it is only asked for its place.
      function feedOf(x) {
        const c = d.chat();
        if (!x.feed || !c) return;
        const ref = Object.assign(refOf({ section: 'em', feed: x.feed }), x.title ? { title: x.title } : null);
        if (!chat || chat.ref.chatKey !== ref.chatKey) openChat(ref);
        if (x.place && c.tell) c.tell(chatSlot, x.place);
      }
      // ── a section over the section, in the same place ──
      function openSub(next) {
        if (sub || dead) return;
        said = '';
        const child = screen(next, {
          id: o.id, slot: `${o.slot}~sub`, key: next.section, child: true, up: () => closeSub(), back: frame.levels().pop().title,
          moved: () => { tell(); note(); }, note, hold: o.hold || null,
        });
        child.el.classList.add('is-sub');
        sub = { s: child, spec: next, top: frame.body.scrollTop };
        d.refresh();
        note();
      }
      function closeSub() {
        if (!sub) return false;
        const was = sub;
        sub = null;
        was.s.close();
        body.hidden = false;
        frame.body.scrollTop = was.top;
        said = '';
        tell();
        paintX();
        frame.enter();
        d.refresh();
        note();
        return true;
      }
      function drawSub() {
        if (!sub) return;
        body.hidden = true;
        if (sub.s.el.parentNode !== el) el.appendChild(sub.s.el);
        sub.s.place(true);
        const { spec: at } = sub;
        sub.s.pullBy(o.id ? { tile: { kind: 'section', ref: { section: at.section, at: at.at } }, list: true,
          from: { id: o.id, leave: () => { closeSub(); return () => openSub(at); } } } : null);
      }
      function closeChat() {
        const top = chat.top;
        chat.nav.close(true);
        chat = null;
        const c = d.chat();
        if (c) c.dropLeaf(chatSlot);
        for (const n of [...el.children]) if (n !== body) n.remove();
        body.hidden = false;
        frame.body.scrollTop = top;
        note();
        put.show({}).catch((e) => console.warn('[board-section] back:', e && e.message));
      }
      function drawChat() {
        const c = d.chat();
        if (!chat || !c) return;
        const node = c.leaf(chatSlot, chat.ref, {
          nav: chat.nav, place: chat.nav.screen ? N.place(el.clientWidth, false) : null, now: true,
          back: () => (o.up ? o.up() : s.up()), backTo: frame.levels().pop().title, hold: o.hold || null,
          // The frame named its chat: an order by its number, a new chat that got its key.
          named: (ref) => { chat.ref = Object.assign({}, chat.ref, ref); d.refresh(); note(); },
          newChat: (agent) => openNew(agent),
        });
        if (!node) return;
        body.hidden = true;
        if (node.parentNode !== el || el.lastChild !== node) el.appendChild(node);
        // Its head pulls the chat out, as of any open chat of the board; the section stands again in its place.
        const head = node.querySelector('.lex-today-head');
        const ref = chat.ref;
        if (head && o.id && ref.chatKey && !ref.fresh) {
          head.dataset.boardHpull = '1';
          head.__boardPull = { ref, from: { id: o.id, leave: () => { if (chat) closeChat(); d.refresh(); return () => openChat(ref); } } };
        }
        tell();
        note();
      }
      let later = null;       // what is put back at the first showing
      async function standAgain(p) {
        if (p.w) await put.restore(p.w);
        if (dead) return;
        if (p.sub && p.sub.spec && NAMES[p.sub.spec.section] && d.has(p.sub.spec.section)) {
          openSub(p.sub.spec);
          if (sub) sub.s.restore(p.sub.p);
        }
        if (p.chat && p.chat.ref && !chat) {
          openChat(p.chat.ref);
          if (chat && p.chat.card) chat.nav.stand(p.chat.card);
        }
        tell();
        d.refresh();
      }
      const s = {
        key: o.key || spec.section,
        el,
        spec,
        chatSlot,
        get chatRef() { return chat ? chat.ref : sub ? sub.s.chatRef : null; },
        section: put,
        get alone() { return alone; },
        // Beside what it stands by (false: ✕) or in its place (true: «‹»); null — a tile of its own.
        place(v) {
          if (dead) return;
          if (v !== alone || !stood) {
            alone = v;
            el.classList.toggle('is-alone', !!alone);
            paintX();
            frame.enter();
          }
          // Shown for the first time, or on the screen again (a space switched to): its reads begin once it stands.
          if (!stood || (!el.isConnected && !chat)) {
            const first = !stood;
            stood = true;
            const back = first ? later : null;
            later = null;
            Promise.resolve().then(() => (dead ? null : put.show(first ? showOf(spec) : {})))
              .then(() => { if (first && !dead) feedOf(spec); })
              .then(() => (back && !dead ? standAgain(back) : null))
              .finally(() => { if (back) { standing = false; note(); } })
              .catch((e) => console.warn('[board-section] show:', e && e.message));
          }
          drawSub();
          drawChat();
        },
        up() {
          if (chat) {
            if (chat.nav.screen) chat.nav.up(); else { closeChat(); tell(); d.refresh(); }
            return true;
          }
          if (sub) return sub.s.up() || closeSub();
          return frame.up();
        },
        levels() {
          const list = frame.levels();
          const to = list.map((l) => ({ title: l.title, go: () => { if (chat) closeChat(); closeSub(); l.go(); tell(); d.refresh(); } }));
          if (sub) to.push(...sub.s.levels());
          if (chat) to.push({ title: oneLine(String(chat.ref.title || '').split(' | ')[0]) || 'Chat', go: () => { chat.nav.close(); } });
          if (chat && chat.nav.screen) to.push({ title: N.wordOf(chat.nav.screen), go: () => {} });
          return to;
        },
        // The same section asked for something else (an event, an order, a page).
        go(next) {
          const x = next || {};
          if (x.feed) { feedOf(x); return; }
          if (chat) closeChat();
          closeSub();
          put.show(showOf(x)).catch((e) => console.warn('[board-section] go:', e && e.message));
        },
        // What its head pulls out (lex-board.js `data-board-hpull`), or nothing.
        pullBy(p) { pull = p || null; mark(); },
        // What stands open here, for the device (d.kept): inside the section, over it, the chat over them with its card.
        position() {
          const p = {};
          const w = put.where();
          if (w) p.w = w;
          if (sub) p.sub = { spec: keepOf(sub.spec), p: sub.s.position() };
          if (chat && chat.ref.chatKey && !chat.ref.fresh && !global.WcBoardChat.isNewRef(chat.ref)) {
            p.chat = { ref: chat.ref };
            const card = chat.nav.save().screen;
            if (card) p.chat.card = card;
          }
          return Object.keys(p).length ? p : null;
        },
        // …and put back: called before the first place().
        restore(p) { later = p || null; standing = !!later; },
        close() {
          if (dead) return false;
          if (chat) { chat.nav.close(true); const c = d.chat(); if (c) c.dropLeaf(chatSlot); chat = null; }
          if (sub) { sub.s.close(); sub = null; }
          dead = true;
          put.destroy();
          el.remove();
          return false;
        },
      };
      return s;
    }
    // A node of a tile around a screen.
    function boxOf(s) {
      const box = make('section', 'lex-today lex-board-chat lex-board-unit lex-board-ent-tile');
      box.setAttribute('aria-label', NAMES[s.spec.section] || 'Section');
      s.el.classList.add('is-tile');
      box.appendChild(s.el);
      return box;
    }
    const pathMenu = (levels, anchor) => {
      const list = levels();
      if (d.menu && list.length) d.menu(anchor, [{ head: 'Path' }].concat(list.map((l, i) => ({ label: l.title, checked: i === list.length - 1, onSelect: () => { if (i !== list.length - 1) l.go(); } }))));
    };

    // ── over a tile ──
    const roomOf = (id) => {
      const all = [...document.querySelectorAll('#wc-today .lex-board-block[data-id]')].filter((w) => w.dataset.id === id);
      const w = all.find((n) => n.classList.contains('is-full')) || all[0];
      return w ? w.offsetWidth : 0;
    };
    // o.up — who takes «‹» (and ✕) of its lowest screen instead of the tile (the window of Lex: the thing under it).
    function open(id, spec, o) {
      if (!id || !spec || !NAMES[spec.section] || !d.block(id)) return false;
      if (o && o.up) ups.set(slotOf(id), o.up); else ups.delete(slotOf(id));
      if (o && o.left) lefts.set(slotOf(id), o.left); else lefts.delete(slotOf(id));
      // The tile is that section itself (the shopping list as big as it).
      const own = tiles.get(slotOf(id));
      if (own && own.s.key === spec.section) { if (asks(spec)) own.s.go(spec); return true; }
      const slot = slotOf(id);
      let nav = overs.get(slot);
      if (!nav) {
        nav = N.create({ changed: () => d.refresh() });
        overs.set(slot, nav);
      }
      const was = nav.screen;
      if (was && was.key === spec.section && was.node && !spec.agent && !spec.chats) { was.node.go(spec); return true; }
      nav.close(true);
      nav.open({ kind: 'section', key: spec.section, at: spec.agent ? `${spec.agent}:${spec.at || ''}` : undefined, who: { spec, name: spec.back || '' } });
      return true;
    }
    // What stands over a tile, kept on this device; put back at its first drawing.
    const saveOver = (slot) => {
      if (isCorner(slot.slice(slot.indexOf('|') + 1))) return;
      const nav = overs.get(slot);
      const sc = nav && nav.screen;
      d.kept.write(slot, 'sec', sc ? { spec: keepOf(sc.who.spec), p: sc.node ? sc.node.position() : null } : null);
    };
    function standOver(slot) {
      const kept = d.kept.take(slot, 'sec');
      if (!kept || !kept.spec || !NAMES[kept.spec.section] || overs.has(slot)) return;
      if (!/^(settings|chats)$/.test(kept.spec.section) && !d.has(kept.spec.section)) return;
      const nav = N.create({ changed: () => d.refresh() });
      overs.set(slot, nav);
      nav.stand({ kind: 'section', key: kept.spec.section, at: kept.spec.agent ? `${kept.spec.agent}:${kept.spec.at || ''}` : undefined, who: { spec: kept.spec, name: kept.spec.back || '', p: kept.p || null } });
    }
    function over(id, dims) {
      const slot = slotOf(id);
      if (global.LexBoard.kindOf(id) !== 'section' && !isCorner(id)) standOver(slot);
      const nav = overs.get(slot);
      if (!nav || !nav.screen) { if (nav) saveOver(slot); return null; }
      // At any size of the tile (webchat/wc-board-open.js live): what it opened stands in it.
      if (global.WcBoardOpen && !global.WcBoardOpen.live(dims)) return null;
      const own = () => ups.get(slot) || null;
      const n = nav.entity((sc) => {
        const s = screen(sc.who.spec, {
          id, slot: `${slot}~sec`, key: sc.key, up: () => (own() ? own()() : nav.up()), close: () => (own() ? own()() : nav.close()), moved: () => {},
          back: sc.who.name || 'the block', hold: (b) => pathMenu(() => [{ title: sc.who.name || 'Block', go: () => (own() ? own()() : nav.close()) }].concat(s.levels()), b),
          note: () => saveOver(slot),
        });
        if (sc.who.p) s.restore(sc.who.p);
        s.box = boxOf(s);
        return s;
      });
      if (!n) return null;
      n.place(true);
      // Out of the window of Lex its head pulls the section out onto the board (its tile, at what it shows), and the window
      // lets it go (wc-board-corner.js left).
      const lf = isCorner(id) ? lefts.get(slot) : null;
      const at = isCorner(id) ? keepOf(n.spec) : null;
      if (at) { delete at.back; delete at.title; delete at.chats; }
      // (a folder in the window of Lex comes out as the tile of that folder)
      const folderOut = n.spec.section === 'chats' && n.spec.chats && n.spec.chats.what === 'all' && n.spec.chats.ref && n.spec.chats.ref.folder
        ? { kind: 'folder', ref: { folder: n.spec.chats.ref.folder, title: n.spec.chats.title } } : null;
      n.pullBy(isCorner(id) ? (lf && (folderOut || n.spec.section !== 'chats') ? { tile: folderOut || { kind: 'section', ref: at }, list: true, from: { id, leave: () => lf() } } : null)
        : n.spec.section === 'chats' ? null
        : { tile: { kind: 'section', ref: { section: n.spec.section } }, list: true, from: { id, leave: nav.leave } });
      saveOver(slot);
      return n.box;
    }
    // ── a tile of its own ──
    function sectionTile(id, dims, tile) {
      const r = (tile && tile.ref) || {};
      if (!NAMES[r.section] || r.section === 'chats') return null;
      const slot = slotOf(id);
      let t = tiles.get(slot);
      if (!t) {
        const s = screen(Object.assign({ section: r.section, agent: r.agent, at: r.at, page: r.page }, asked.get(slot)), {
          id, slot: `${slot}~sec`, key: r.section, up: () => s.up(), back: d.spaceName(),
          moved: () => {}, hold: (b) => pathMenu(() => s.levels(), b), note: () => saveTile(slot),
        });
        t = { s, box: boxOf(s), close: () => { s.close(); t.box.remove(); } };
        tiles.set(slot, t);
        // Asked for something from outside — that stands, not what stood before the reload.
        if (asked.has(slot)) t.fresh = true;
        asked.delete(slot);
      }
      if (!t.kept) {
        const p = t.fresh ? (d.kept.take(slot, 'sec'), null) : d.kept.take(slot, 'sec');
        // The layout is not known yet: the section waits for what is kept of it (the board is drawn again once it is).
        if (p === undefined && !t.fresh) return t.box;
        t.kept = true;
        if (p) t.s.restore(p);
      }
      // A tile of its own, in its cells and on the whole board alike: «‹» only to a level inside it — none at its root
      // (05.12.2026: the way out of the whole board is the button in its head, Escape, a double click on the head, ⋯).
      t.s.place(null);
      return t.box;
    }

    const saveTile = (slot) => { const t = tiles.get(slot); if (t && t.kept) d.kept.write(slot, 'sec', t.s.position()); };
    // The shopping list as big as its section — a list wide, four cells high: the section itself stands there (its field,
    // its words to edit, Clear), smaller — the block.
    const WHOLE = { shopping: 'shopping' };
    function whole(id, dims) {
      const section = WHOLE[id];
      if (!section) return null;
      const slot = slotOf(id);
      if (d.has(section) && (Number(dims.width) || 0) >= global.LexBoard.LIST_MIN && (dims.full || Number(dims.h) >= 4)) return sectionTile(id, dims, { ref: { section } });
      const t = tiles.get(slot);
      if (t) { tiles.delete(slot); t.close(); }
      return null;
    }
    // ── the probe of «Add block» ──
    let shownIn = null;    // { key, s, box }
    function previewOff() {
      const was = shownIn;
      shownIn = null;
      if (was) { was.s.close(); was.box.remove(); }
    }
    function preview(ref) {
      if (!ref || !NAMES[ref.section]) return null;
      const key = JSON.stringify(ref);
      if (!shownIn || shownIn.key !== key) {
        previewOff();
        const s = screen(ref, { slot: 'preview~sec', key: ref.section, moved: () => {}, child: true, openChat: () => true, newChat: () => true });
        shownIn = { key, s, box: boxOf(s) };
      }
      shownIn.s.place(null);
      return shownIn.box;
    }

    // ── asked from outside: a notification, a link, «Sections» ──
    // The tile where this section stands: a tile of its own (of one agent — only asked for that agent), else one it is open
    // over. Calendar, the shopping list, News: the small block of it whose tile holds the section (a list wide, as tall as
    // the smallest section) opens it over itself.
    const BLOCK = { calendar: 'day', shopping: 'shopping', news: 'news' };
    function find(spec) {
      const all = d.tiles();
      const kindOf = global.LexBoard.kindOf;
      const own = all.filter((t) => kindOf(t.id) === 'section' && t.ref && t.ref.section === spec.section && (!t.ref.agent || t.ref.agent === spec.agent))
        .concat(all.filter((t) => WHOLE[t.id] === spec.section && tiles.has(slotOf(t.id))).map((t) => ({ id: t.id, ref: { section: spec.section } })));
      const exact = own.find((t) => (t.ref.agent || '') === (spec.agent || '') && (t.ref.at || '') === (spec.at || ''));
      if (exact || own.length) return (exact || own[0]).id;
      const over = all.find((t) => { const nav = overs.get(slotOf(t.id)); return !!(nav && nav.screen && nav.screen.key === spec.section); });
      if (over) return over.id;
      const b = all.find((t) => t.id === BLOCK[spec.section]);
      return b && b.w >= 4 && b.h >= 3 && roomOf(b.id) >= global.LexBoard.LIST_MIN ? b.id : null;
    }
    // The section in that tile at what is asked for (nothing asked — it stays where it stands).
    function show(id, spec) {
      const b = d.block(id);
      if (!b) return false;
      if (global.LexBoard.kindOf(id) !== 'section' && !tiles.has(slotOf(id))) {
        const nav = overs.get(slotOf(id));
        return nav && nav.screen && nav.screen.key === spec.section && !asks(spec) ? true : open(id, spec);
      }
      const t = tiles.get(slotOf(id));
      if (!t) { asked.set(slotOf(id), spec); return true; }
      if (asks(spec)) t.s.go(spec);
      return true;
    }
    const screens = () => [...overs].map(([slot, nav]) => [slot, nav.screen && nav.screen.node]).concat([...tiles].map(([slot, t]) => [slot, t.s])).filter(([, s]) => !!s);

    return {
      NAMES,
      screen,
      find,
      show,
      chatIn(is) {
        const sp = `${d.space() || 'today'}|`;
        for (const [slot, s] of screens()) if (slot.startsWith(sp) && s.chatRef && d.block(slot.slice(sp.length)) && is(s.chatRef)) return { id: slot.slice(sp.length), slot: s.chatSlot };
        return null;
      },
      // What stands over a tile goes (a chat of the tile itself is asked for). A section of its own keeps its screens.
      close(id) { ups.delete(slotOf(id)); lefts.delete(slotOf(id)); const nav = overs.get(slotOf(id)); return !!(nav && nav.close()); },
      // The menu of the section that stands in this tile (its own ⋯ is not drawn there).
      menuItems(id) {
        const hit = screens().find(([slot]) => slot === slotOf(id));
        const live = hit && !hit[1].chatRef && hit[1].section.live;
        return live && live.menu ? live.menu() : [];
      },
      open,
      over,
      sectionTile,
      whole,
      preview,
      previewOff,
      // What the tile shows, for the numbers of the unread of the whole account (wc-app.js presenceKey): its section on the
      // screen with no chat over it, and its screen.
      shows(id) {
        const hit = screens().find(([slot]) => slot === slotOf(id));
        return hit && !hit[1].chatRef && hit[1].el.isConnected ? { section: hit[1].spec.section, screen: hit[1].section.frame.screen } : null;
      },
      isOpen: (id) => { const nav = overs.get(slotOf(id)); return !!(nav && nav.screen); },
      // Escape in a tile: the last level of what stands over it, or inside its section. → true when something went.
      escape(id) {
        const nav = overs.get(slotOf(id));
        if (nav && nav.screen) return nav.up();
        const t = tiles.get(slotOf(id));
        return !!(t && t.s.up());
      },
      // A tile off the board (removed, a layout of another window): what stood over it and in it goes.
      sync() {
        const sp = `${d.space() || 'today'}|`;
        const gone = (slot) => slot.startsWith(sp) && !d.block(slot.slice(sp.length));
        for (const [slot, nav] of [...overs]) if (gone(slot) || !nav.screen) { nav.close(true); overs.delete(slot); }
        for (const [slot, t] of [...tiles]) if (gone(slot)) { tiles.delete(slot); t.close(); }
        for (const slot of [...asked.keys()]) if (gone(slot)) asked.delete(slot);
        if (d.kept) d.kept.prune(d.space() || 'today', d.tiles().map((t) => t.id));
      },
      // For the live checks.
      _count: () => ({ overs: overs.size, tiles: tiles.size, preview: shownIn ? 1 : 0 }),
    };
  }

  global.WcBoardSection = { create, NAMES };
})(typeof window !== 'undefined' ? window : globalThis);
