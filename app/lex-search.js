// lex-search.js — the search in a list: one part for every list that has it (STANDARD.md В7.116; docs/spec/20-chat.md,
// «Поиск в «Messengers»»; Gennady 01.12.2026). The page and the Mac app (one build). «Messengers» of the board is the first
// place (webchat/wc-messenger.js); the drawer of the iPhone takes the same contract (the server's lex_search), «Flow»,
// Pinned, Chats, the chats of the agents and Docs — this part, each with its own «where» and «what a press does».
//
// The part owns: the field (its ×, its keys, its focus), what is asked and when, the sections of what is found, the row the
// arrows stand on, the states (Recent, the skeleton, nothing found, no network), the yellow of the words found. It is made
// once for a place and lives as long as the place does: nothing of it is drawn anew when the list under it is — the words
// typed, the caret, the results and their scroll stay. It never touches the list: the place hides its own rows while
// `isOpen`.
//
//   const s = LexSearch.create(o)
//     o.label         the name of the field for a screen reader; o.placeholder ('Search')
//     o.nothing(q)    the line of «Nothing found»
//     o.listClass     the class of the scrolling node of the results
//     o.recent(anew)  → [item] — what an empty field shows; anew — it has just opened or been emptied (else the same ones)
//     o.names(q)      → [item] — the rows already loaded whose name answers, at once
//     o.ask(q, cursor, signal) → Promise of { chats: [item], chatsTotal, messages: [item], total, cursor } (the chats come
//                     with the first portion alone), or null — the search has no server
//     o.isPicked(item) → true — the row of what stands open beside the list
//     o.onPick(item)  a row pressed, or Enter on it
//     o.onChange(s)   it opened, closed, or the words changed
//     o.held(node)    a press lasts on a row (lex-board.js held): nothing is drawn under it; the place calls refresh() after
//   an item: { id, row() → a row of a section (LexSection.row), sig — the row is drawn anew when it changes, title — the
//     name the rule of the names is held against, piece — [{ t, hit }] of a message found, marks: 'title' | 'piece' }
//   gives: field — the node for the head of the place; found — the node of the results, hidden while closed;
//     isOpen, query, at (the id of the message opened), words() → { tokens, forms } of what is found, focus(), focused,
//     step() — Esc and ×: the search closes whole, the words with it, close(), refresh() — the rows of the place changed,
//     restore(q) — the words of before a reload, with no focus, retry().
//   LexSearch.messageRow(m, o) — the row of a message found (an element of `messages` of lex_search).
//   LexSearch.still(o) — the field as it stands, for a preview: nothing in it lives.
(function (global) {
  'use strict';

  const PAUSE = 200;        // ms after the last letter before the server is asked
  const MIN = 2;            // letters a message is looked for with
  const AHEAD = 600;        // px before the end of the results the next portion is asked for
  const LOUPE = 'M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14zm5-2l4 4';
  const SVG = 'http://www.w3.org/2000/svg';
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
  const N = () => global.LexNameMatch;
  const tokensOf = (q) => N().words(q).map((x) => N().fold(x.w));
  const lettersOf = (q) => N().words(q).reduce((a, x) => a + x.w.length, 0);

  // ── the yellow of the words found ── one registry of the document: every search on the screen adds its own.
  const all = new Set();
  function paintFound() {
    if (!(global.CSS && CSS.highlights) || typeof global.Highlight !== 'function') return;
    const ranges = [];
    for (const s of all) ranges.push(...s.ranges());
    if (ranges.length) CSS.highlights.set('lex-found', new Highlight(...ranges));
    else CSS.highlights.delete('lex-found');
  }
  // A range over the text of an element from the character a to b, across its text nodes.
  const textRange = (el, a, b) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const r = document.createRange();
    let at = 0;
    let started = false;
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const len = n.nodeValue.length;
      if (!started && a <= at + len) { r.setStart(n, a - at); started = true; }
      if (started && b <= at + len) { r.setEnd(n, b - at); return r; }
      at += len;
    }
    return null;
  };
  const rangeOf = (node, a, b) => {
    const r = document.createRange();
    r.setStart(node, a);
    r.setEnd(node, b);
    return r;
  };

  // ── the row of a message found ──
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  function messageRow(m, o) {
    const S = global.LexSection;
    const M = global.LexMessage;
    const face = m.face || {};
    const io = global.LexFileAttach && global.LexFileAttach.webIo;
    const r = S.row({
      chat: true,
      // The face of the row of that chat (its colour goes by the name).
      lead: M.avatar((m.line && m.line.client) || m.title || face.letter || '?', { size: 48, photo: face.photo, io }),
      title: m.title || 'Chat', sub: ' ', time: S.listTime(m.at), onClick: (o && o.onClick) || (() => {}),
    });
    const sub = r.querySelector('.lex-section-row-sub');
    sub.textContent = '';
    // Who wrote the piece: the member of a group, «Lex:», «To Lex:»; Gennady's own words have no «You:» (08.12.2026, the
    // lines of chats say it by the ticks; here the piece alone stands).
    if (m.who && m.who !== 'You') sub.append(`${m.who}: `);
    if (Number(m.voice) >= 0 && m.voice != null) sub.append(make('span', 'lex-section-row-bot', `Voice ${mmss(Number(m.voice))}`), ' ');
    else if (m.where === 'file') sub.append(make('span', 'lex-section-row-bot', 'File'), ' ');
    const hits = [];
    for (const b of Array.isArray(m.piece) ? m.piece : []) {
      const t = document.createTextNode(String((b && b.t) || ''));
      if (b && b.hit && t.length) hits.push([t, 0, t.length]);
      sub.append(t);
    }
    r.__lexHits = hits;
    return r;
  }

  function fieldOf(o, live) {
    const box = make('div', 'lex-search');
    // Its frame and its gaps are the field, not the empty place of a head: no carry and no double click starts there.
    box.dataset.noDrag = '1';
    const input = make('input', 'lex-search-input');
    input.type = 'search';
    input.placeholder = o.placeholder || 'Search';
    input.setAttribute('aria-label', o.label || 'Search');
    input.autocomplete = 'off';
    input.spellcheck = false;
    if (!live) { input.tabIndex = -1; input.readOnly = true; }
    box.append(icon(LOUPE), input);
    return { box, input };
  }
  const still = (o) => fieldOf(o || {}, false).box;

  let made = 0;
  function create(o) {
    const S = global.LexSection;
    const K = global.LexSkeleton;
    made += 1;
    const id = `lex-search-${made}`;
    const { box, input } = fieldOf(o, true);
    box.setAttribute('role', 'search');
    box.setAttribute('aria-label', o.label || 'Search');
    for (const [k, v] of Object.entries({ role: 'combobox', 'aria-autocomplete': 'list', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': `${id}-list` })) input.setAttribute(k, v);
    // × closes the search whole, words or none: the list stands again as it was (Gennady 07.12.2026, «крестик выходит из
    // поиска полностью»). Esc does the same (step).
    const clear = global.WcUI.iconBtn('x', 'Close search', () => { close(); });
    clear.classList.add('is-44', 'lex-search-clear');
    clear.hidden = true;
    const status = make('span', 'lex-search-status');
    status.setAttribute('role', 'status');
    box.append(clear, status);
    const found = make('div', `lex-section-list lex-search-found${o.listClass ? ` ${o.listClass}` : ''}`);
    found.hidden = true;
    const list = make('div', 'lex-search-list');
    list.id = `${id}-list`;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Found');
    found.appendChild(list);

    let open = false;
    let query = '';
    let phase = 'idle';       // idle | names | quiet | skeleton | failed | done
    let msgs = [];            // the messages found, in the server's order
    let total = null;         // how many the server has; null — not known yet
    let cursor = null;        // the next portion
    let extra = [];           // the chats of the server's answer
    let chatsTotal = null;
    let current = '';         // the id of the row the arrows stand on
    let moved = false;        // the arrows moved it: it stays on its row
    let at = null;            // the id of the message opened
    let options = [];         // [{ id, item, row, btn }] in the order on the screen
    let wait = null;
    let lad = null;
    let ctl = null;
    let seq = 0;
    let stateNode = null;     // the skeleton or the empty state in the place of the messages
    let tail = null;          // the place under the last message: the next portion
    let tailBusy = false;
    let top = 0;              // the scroll of the results, kept while they are off the document
    const rows = new Map();   // item id → { item, sig, row, btn, q, ranges }
    const groups = new Map();
    const tell = () => { if (o.onChange) o.onChange(self); };

    // ── what stands ──
    function groupOf(key, title) {
      let g = groups.get(key);
      if (g) return g;
      const el = make('div', 'lex-search-section');
      el.setAttribute('role', 'group');
      const label = S.groupLabel(title);
      label.classList.add('lex-search-group');
      label.id = `${id}-${key}`;
      el.setAttribute('aria-labelledby', label.id);
      const count = make('span', 'lex-search-count');
      count.setAttribute('aria-hidden', 'true');
      label.appendChild(count);
      const body = make('div', 'lex-search-rows');
      el.append(label, body);
      g = { el, label, count, body };
      groups.set(key, g);
      return g;
    }
    function entry(item) {
      let e = rows.get(item.id);
      const sig = item.sig == null ? '' : String(item.sig);
      if (!e || e.sig !== sig) {
        const row = item.row();
        if (!row) return null;
        const btn = row.querySelector('.lex-section-row-main') || row;
        row.setAttribute('role', 'presentation');
        btn.setAttribute('role', 'option');
        btn.id = `${id}-${item.id}`;
        btn.tabIndex = -1;
        row.__lexSearchItem = item.id;
        e = { item, sig, row, btn, q: null, ranges: [] };
        rows.set(item.id, e);
      }
      e.item = item;
      // The words found in it: in the name (the rule of the names), in the piece of a message (the server says where).
      if (e.q !== query) {
        e.q = query;
        e.ranges = [];
        if (item.marks === 'title' && query) {
          // The title of a line of a chat is the name and the description in spans of their own (LexSection.row `chat`):
          // the words are found in its whole text and each piece is marked in the text node it falls in.
          const t = e.row.querySelector('.lex-section-row-title');
          const hits = t ? N().match(t.textContent, query) : null;
          if (hits) e.ranges = hits.map(([a, b]) => textRange(t, a, b)).filter(Boolean);
        } else if (item.marks === 'piece') e.ranges = (e.row.__lexHits || []).map(([n, a, b]) => rangeOf(n, a, b));
      }
      return e;
    }
    // The rows of a section in their order: a row whose data did not change keeps its node.
    function put(body, entries) {
      const keep = new Set(entries.map((e) => e.row));
      for (const n of [...body.children]) if (!keep.has(n)) n.remove();
      let before = body.firstChild;
      for (const e of entries) {
        if (before === e.row) { before = before.nextSibling; continue; }
        body.insertBefore(e.row, before);
      }
    }
    const dedupe = (items) => { const seen = new Set(); return items.filter((x) => x && !seen.has(x.id) && seen.add(x.id)); };
    let recentKeys = null;
    function paint(p) {
      const opt = p || {};
      box.classList.toggle('is-focus', document.activeElement === input);
      clear.hidden = !(input.value || open);
      input.setAttribute('aria-expanded', String(open));
      found.hidden = !open;
      if (!open) {
        input.removeAttribute('aria-activedescendant');
        status.textContent = '';
        options = [];
        rows.clear();
        list.replaceChildren();
        for (const n of [...found.children]) if (n !== list) n.remove();
        paintFound();
        return;
      }
      if (o.held && o.held(found)) return;
      const was = found.scrollTop;
      const sections = [];
      const entriesOf = (items) => dedupe(items).map(entry).filter(Boolean);
      let names = [];
      if (!query) {
        const items = o.recent ? o.recent(recentKeys === null) : [];
        recentKeys = true;
        const es = entriesOf(items);
        if (es.length) sections.push({ key: 'recent', title: 'Recent', count: null, es });
      } else {
        // The loaded rows stand where they came; what the server adds (the archived ones) comes after them.
        names = entriesOf((o.names ? o.names(query) : []).concat(extra));
        if (names.length) sections.push({ key: 'chats', title: 'Chats', count: Math.max(names.length, chatsTotal || 0), es: names });
        const es = entriesOf(msgs);
        if (es.length) sections.push({ key: 'messages', title: 'Messages', count: total != null ? total : (cursor ? null : es.length), es });
      }
      const alive = new Set();
      options = [];
      sections.forEach((s, i) => {
        const g = groupOf(s.key, s.title);
        g.label.classList.toggle('is-first', i === 0);
        g.count.textContent = s.count == null ? '' : String(s.count);
        put(g.body, s.es);
        for (const e of s.es) {
          alive.add(e.item.id);
          options.push({ id: e.item.id, item: e.item, row: e.row, btn: e.btn });
          e.row.classList.toggle('is-picked', !!(o.isPicked && o.isPicked(e.item)));
        }
        if (list.children[i] !== g.el) list.insertBefore(g.el, list.children[i] || null);
        if (s.key === 'messages') {
          g.el.classList.remove('lex-search-swap');
          if (opt.swap) { void g.el.offsetWidth; g.el.classList.add('lex-search-swap'); }
        }
      });
      while (list.children.length > sections.length) list.lastChild.remove();
      for (const k of [...rows.keys()]) if (!alive.has(k)) rows.delete(k);
      // The place of the messages with none on the screen: the skeleton, or why there are none.
      const hasMsgs = sections.some((s) => s.key === 'messages');
      let rest = null;
      if (query && !hasMsgs && stateNode && (phase === 'skeleton' || phase === 'failed')) {
        rest = groupOf('state', 'Messages');
        rest.el.classList.add('lex-search-state');
        rest.el.removeAttribute('role');
        rest.label.classList.toggle('is-first', !sections.length);
        if (phase === 'skeleton') rest.el.setAttribute('aria-busy', 'true'); else rest.el.removeAttribute('aria-busy');
        if (rest.body.firstChild !== stateNode || rest.body.childNodes.length > 1) rest.body.replaceChildren(stateNode);
        rest = rest.el;
      } else if (query && phase === 'done' && !sections.length) rest = nothing();
      const parts = [list].concat(rest ? [rest] : [], hasMsgs && cursor ? [tailOf()] : []);
      for (const n of [...found.children]) if (!parts.includes(n)) n.remove();
      parts.forEach((n, i) => { if (found.children[i] !== n) found.insertBefore(n, found.children[i] || null); });
      const to = opt.top ? 0 : was;
      if (Math.abs(found.scrollTop - to) > 1) found.scrollTop = to;
      paintCursor(false);
      say(names.length);
      paintFound();
      more();
    }
    let nothingNode = null;
    function nothing() {
      const line = o.nothing ? o.nothing(query) : `Nothing with “${query}”.`;
      if (!nothingNode || nothingNode.__line !== line) { nothingNode = S.emptyState({ face: face(), title: 'Nothing found', line }); nothingNode.__line = line; }
      return nothingNode;
    }
    const face = () => { const f = S.sectionFace('questions'); f.replaceChildren(S.markSvg([LOUPE], 24, 1.8)); return f; };
    function say(names) {
      const word = (k, one) => `${k} ${one}${k === 1 ? '' : 's'}`;
      const n = Math.max(names, chatsTotal || 0);
      const text = !query || phase === 'idle' ? ''
        : phase === 'failed' ? `${word(n, 'chat')}, messages not loaded`
          : phase === 'done' ? (n + (total || 0) ? `${word(n, 'chat')}, ${word(total || 0, 'message')}` : 'Nothing found')
            : word(n, 'chat');
      if (status.textContent !== text) status.textContent = text;
    }
    // ── the row the arrows stand on ──
    function paintCursor(scroll) {
      let i = options.findIndex((x) => x.id === current);
      // Nothing moved by hand: the first one found is picked at once.
      if (query && options.length && (i < 0 || !moved)) { i = 0; current = options[0].id; }
      if (i < 0) current = '';
      options.forEach((x, k) => { x.row.classList.toggle('is-cursor', k === i); x.btn.setAttribute('aria-selected', String(k === i)); });
      const hit = options[i];
      if (hit) input.setAttribute('aria-activedescendant', hit.btn.id); else input.removeAttribute('aria-activedescendant');
      if (!scroll || !hit) return;
      const a = found.getBoundingClientRect();
      const b = hit.row.getBoundingClientRect();
      // The head of a tile lies over the results (scroll-padding-top, lex-section.css): a row is seen below it.
      const up = (parseFloat(getComputedStyle(found).scrollPaddingTop) || 0) + (i === 0 ? 52 : 2);
      if (b.top < a.top + up) found.scrollTop -= a.top + up - b.top;
      else if (b.bottom > a.bottom - 2) found.scrollTop += b.bottom - a.bottom + 2;
    }
    function move(by) {
      if (!options.length) return;
      const i = options.findIndex((x) => x.id === current);
      const next = Math.max(0, Math.min(options.length - 1, i < 0 ? (by > 0 ? 0 : options.length - 1) : i + by));
      current = options[next].id;
      moved = true;
      paintCursor(true);
      more();
    }
    function pick(item) {
      if (!item) return;
      current = item.id;
      moved = true;
      at = item.marks === 'piece' ? item.id : null;
      if (o.onPick) o.onPick(item);
      paint();
    }

    // ── asking ──
    function stop() {
      clearTimeout(wait);
      wait = null;
      seq += 1;
      if (ctl) { ctl.abort(); ctl = null; }
      if (lad) { lad.stop(); lad = null; }
      stateNode = null;
      dropTail();
    }
    const aborted = (e) => !!e && e.name === 'AbortError';
    function noAnswer(why, again) {
      return S.emptyState({ face: face(), title: why === 'offline' ? 'No network' : 'Not loaded',
        line: why === 'offline' ? 'It loads when the network is back.' : 'The messages did not come.',
        action: { label: 'Retry', onClick: () => { again(); input.focus({ preventScroll: true }); } } });
    }
    // What was found stays while the new words are asked for, as long as it answers to them too.
    const fits = (item, q) => {
      const ts = tokensOf(q);
      const has = N().words((item.piece || []).map((b) => b.t).join('')).map((x) => N().fold(x.w));
      return ts.every((t) => has.some((w) => w.startsWith(t)));
    };
    function load() {
      const mine = ++seq;
      const q = query;
      const kept = msgs.length > 0;
      if (ctl) ctl.abort();
      ctl = typeof AbortController === 'function' ? new AbortController() : null;
      phase = 'quiet';
      const ladder = K.ladder(null, {
        skeleton: () => (kept ? null : K.list(K.chatRow, 5)),
        put: (node) => {
          if (mine !== seq) return;
          phase = node.classList.contains('lex-empty') ? 'failed' : 'skeleton';
          // What came for other words does not stand as the answer to these.
          if (phase === 'failed') msgs = [];
          stateNode = node;
          paint();
        },
        empty: (why) => noAnswer(why, retry),
        shown: () => open && found.isConnected,
      });
      lad = ladder;
      let asked;
      try { asked = Promise.resolve(o.ask(q, null, ctl ? ctl.signal : undefined)); } catch (e) { asked = Promise.reject(e); }
      asked.then((r) => {
        if (mine !== seq) return;
        if (!r) throw new Error('no answer');
        ladder.done(() => {
          if (mine !== seq) return;
          lad = null;
          stateNode = null;
          extra = r.chats || [];
          chatsTotal = r.chatsTotal == null ? null : Number(r.chatsTotal);
          msgs = r.messages || [];
          total = r.total == null ? msgs.length : Number(r.total);
          cursor = r.cursor || null;
          phase = 'done';
          paint({ swap: !kept });
        });
      }).catch((e) => {
        if (mine !== seq || aborted(e)) return;
        console.warn('[search]', e && e.message);
        ladder.fail();
      });
    }
    function retry() {
      stop();
      msgs = [];
      phase = 'quiet';
      paint();
      load();
    }
    // The next portion, as the reader comes to the end of what stands.
    function dropTail() { if (tail) { tail.lad && tail.lad.stop(); tail.el.remove(); tail = null; } tailBusy = false; }
    function tailOf() {
      if (!tail) tail = { el: make('div', 'lex-search-rows lex-search-tail'), lad: null };
      return tail.el;
    }
    function more() {
      if (!open || !tail || tailBusy || !cursor || phase !== 'done' || !found.clientHeight) return;
      if (found.scrollHeight - found.scrollTop - found.clientHeight > AHEAD) return;
      tailBusy = true;
      const mine = seq;
      const place = tail;
      const again = () => { if (place.lad) place.lad.stop(); place.el.replaceChildren(); tailBusy = false; more(); };
      const ladder = K.ladder(place.el, { skeleton: () => K.list(K.chatRow, 3), put: (n) => place.el.replaceChildren(n), empty: (why) => noAnswer(why, again), shown: () => place.el.isConnected });
      place.lad = ladder;
      Promise.resolve(o.ask(query, cursor, ctl ? ctl.signal : undefined)).then((r) => {
        if (mine !== seq) return;
        if (!r) throw new Error('no answer');
        ladder.done(() => {
          if (mine !== seq) return;
          const have = new Set(msgs.map((m) => m.id));
          const fresh = (r.messages || []).filter((m) => !have.has(m.id));
          msgs = msgs.concat(fresh);
          cursor = fresh.length ? r.cursor || null : null;
          dropTail();
          paint();
        });
      }).catch((e) => {
        if (mine !== seq || aborted(e)) return;
        console.warn('[search] more:', e && e.message);
        ladder.fail();
      });
    }

    // ── the words ──
    function openNow() {
      if (open) return;
      open = true;
      recentKeys = null;
      current = '';
      moved = false;
    }
    function typed() {
      openNow();
      const q = input.value.trim();
      if (q === query && q) { paint(); return; }
      const was = query;
      stop();
      query = q;
      moved = false;
      current = '';
      if (!q) recentKeys = null;
      msgs = q && was ? msgs.filter((m) => fits(m, q)) : [];
      extra = q && was ? extra.filter((x) => N().match(x.title || '', q)) : [];
      total = null;
      chatsTotal = null;
      cursor = null;
      const n = lettersOf(q);
      if (!q) phase = 'idle';
      else if (!n) { phase = 'done'; total = 0; }
      // a search with no server (the feed of the sidebar and the drawer, lex-flow.js): the names are all there is — done,
      // so «Nothing found» stands where nothing answers (19.12.2026: the field in the bar showed an empty sidebar)
      else if (!o.ask) { phase = 'done'; msgs = []; total = 0; }
      else if (n < MIN) { phase = 'names'; msgs = []; }
      else phase = 'quiet';
      paint({ top: true });
      tell();
      if (n && o.ask) wait = setTimeout(load, PAUSE);
    }
    // Esc and ×: the search closes whole, the words with it — not «the words first, then the search» (that left «Recent» in
    // place of the list).
    function step() {
      if (!open) return;
      close();
    }
    function close() {
      stop();
      const had = open;
      open = false;
      query = '';
      msgs = [];
      extra = [];
      total = null;
      chatsTotal = null;
      cursor = null;
      current = '';
      moved = false;
      at = null;
      phase = 'idle';
      top = 0;
      input.value = '';
      if (document.activeElement === input) input.blur();
      paint();
      if (had) tell();
    }
    function focus(all) {
      input.focus({ preventScroll: true });
      if (all !== false) input.select();
    }

    box.addEventListener('mousedown', (e) => {
      if (clear.contains(e.target)) { e.preventDefault(); return; }
      if (e.target !== input) { e.preventDefault(); input.focus({ preventScroll: true }); }
    });
    input.addEventListener('focus', () => { const was = open; openNow(); paint(was ? {} : { top: true }); if (!was) tell(); });
    input.addEventListener('blur', () => {
      // The place may have moved the field to another node of its own: the caret is back by then.
      setTimeout(() => {
        if (document.activeElement === input || !open) { paint(); return; }
        const inside = o.inside ? o.inside(document.activeElement) : found.contains(document.activeElement);
        if (!input.value && !inside && !caret && document.hasFocus() && document.activeElement !== clear) close(); else paint();
      }, 0);
    });
    input.addEventListener('input', typed);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) { e.preventDefault(); move(e.key === 'ArrowDown' ? 1 : -1); } else if (e.key === 'Enter') {
        e.preventDefault();
        const x = options.find((y) => y.id === current);
        if (x) pick(x.item);
      } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); step(); }
    });
    // A press in the results keeps the caret in the field (whoever takes the focus for the press, as the board does for its
    // gestures, gives it back); a press on a row is this part's, whatever the row does elsewhere.
    let caret = false;
    found.addEventListener('pointerdown', () => {
      caret = document.activeElement === input;
      const over = () => {
        global.removeEventListener('pointerup', over, true);
        global.removeEventListener('pointercancel', over, true);
        // After the click of this release.
        setTimeout(() => { caret = false; }, 0);
      };
      global.addEventListener('pointerup', over, true);
      global.addEventListener('pointercancel', over, true);
    }, true);
    found.addEventListener('mousedown', (e) => { if (e.button === 0 && e.target.closest('.lex-section-row')) e.preventDefault(); });
    found.addEventListener('click', (e) => {
      const main = e.target.closest('.lex-section-row-main');
      const row = main && main.closest('.lex-section-row');
      if (!row || !row.__lexSearchItem) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.detail >= 2) return;
      const x = options.find((y) => y.id === row.__lexSearchItem);
      if (x) pick(x.item);
      if (caret && open && found.clientHeight) input.focus({ preventScroll: true });
    }, true);
    // The scroll of the results: kept while they stand nowhere (a chat in the place of the list), put back with them.
    found.addEventListener('scroll', () => { if (found.isConnected && found.clientHeight) { top = found.scrollTop; more(); } }, { passive: true });
    if (typeof ResizeObserver === 'function') {
      let high = 0;
      new ResizeObserver(() => {
        const h = found.isConnected ? found.clientHeight : 0;
        if (h && !high && Math.abs(found.scrollTop - top) > 1) found.scrollTop = top;
        high = h;
        more();
      }).observe(found);
    }
    global.addEventListener('online', () => { if (open && phase === 'failed') retry(); });

    const self = {
      field: box,
      found,
      input,
      get isOpen() { return open; },
      get query() { return query; },
      get at() { return at; },
      get focused() { return document.activeElement === input; },
      ranges: () => [...rows.values()].flatMap((e) => e.ranges),
      // The words of the query and the forms of them the server found: what is lit in the chat of a message.
      words() {
        const forms = new Set();
        for (const m of msgs) for (const b of m.piece || []) if (b.hit) for (const x of N().words(b.t)) forms.add(N().fold(x.w));
        return { tokens: tokensOf(query), forms: [...forms] };
      },
      focus,
      step,
      close,
      retry,
      forget() { at = null; },
      refresh() { if (open) paint(); },
      restore(q) {
        if (open || !q) return;
        input.value = String(q);
        typed();
      },
    };
    all.add(self);
    return self;
  }

  global.LexSearch = { create, messageRow, still, PAUSE, MIN };
})(typeof window !== 'undefined' ? window : globalThis);
