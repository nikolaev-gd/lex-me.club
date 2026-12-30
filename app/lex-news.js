// lex-news.js — the News section for the two surfaces that share browser code: the
// extension and the page lex-me.club/app (the Mac app shows that page). The frame around
// it is lex-section.js; here is what is News's own: letters and cards, the order of the
// feed, the mark of a read card, the head of a card. Each window only hands over how to
// reach the server. No chrome.*, no window of its own, nothing about who may see News:
// that answer comes from the server (lex_home_sections). The iPhone has the same
// screens in Swift, on the same server calls.
//
// A window gives:
//   back                the arrow of the window, see lex-back.js
//   signals             the channel of the database's signals (lex-account-events.js): the
//                       feed looks for a new letter at the signal «news»; none — it does not
//   rpc(name, args)     a call of a database function under the person's pass
//   post(kind, body)    a call of llm-proxy/<kind>
//   showCard({ id, text, head, title })   put a card on screen now, from what the feed
//                       holds, or answer false when it cannot; no call may stand in between
//   openChat({ chatKey, title })   open this chat where chats open; a card on screen
//                       stays where the person is reading
//   keepFeed(blocks) / keptFeed()   what the device holds between launches, optional
//   read(name, args, show, empty)   the window's way to read what a screen shows (lex-reads.js,
//                       twice): the copy this device kept first; without it the server alone
//   reload(title)       read the open chat again after Process again in its head, unless
//                       the person left it or an answer is being written
//   onPaint()           the head came late and pushed the feed: stand where it stood
//   copy(text)          put text on the clipboard, returns true when it worked
//   pickModel(anchor, modelId, onPick)   the common model menu
//   head(spec)          optional: the window shows the head of the feed in its own bar (the page and
//                       the Mac app, where the three stripes stand): { title, busy, refresh(),
//                       settings() } while the feed is on the screen, null — the bar as it was. A window
//                       without it shows the section's own bar (the extension, whose bar is full)
//   place               optional: the feed stands in a place of its own (webchat/wc-section-make.js), not on the page: its
//                       place in the feed is not the account's (nothing of it is saved)
//   tabs(o)             optional: the common tabs (В7.27, WcUI.tabs on the page) for the row of kinds of
//                       source over the feed; it shows only when the feed holds two kinds or more
//
// The look is the standard of Lex (ios/Lex/STANDARD.md): a card of the feed is В7.31, the head of a
// news and the line «Обсуждение с Lex» under its text — В7.32 (lex-message.js); Gennady's choice of
// 2026-11-15, the canvas «News: 3 + 3 варианта», boards «Лента 3» and «Новость 1».
(function (global) {
  'use strict';

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('news: ' + place, err, code); };

  const LINK_RE = /\[([^\]\n]+)\]\((https?:[^\s)]+)\)/g;

  const { make, button, newOpId } = global.LexSection;
  const M = () => global.LexMessage;

  const REFRESH_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 4v5h-5"/></svg>';
  const OPEN_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7"/><path d="M8 7h9v9"/></svg>';
  // The same circle arrow as a node, 16: the item «Process again» of the menu of a held card.
  function againIcon() {
    const box = make('span');
    box.innerHTML = REFRESH_ICON;
    const n = box.firstChild;
    n.setAttribute('width', '16');
    n.setAttribute('height', '16');
    return n;
  }

  // ── words of the reading time ───────────────────────────────────────────────
  // The minutes and the limit of a long read come from the server (lex_news_minutes,
  // news_cards_by_source.sql); a server without them says nothing, and nothing is shown.
  function minutesWord(n) {
    const a = n % 10;
    const b = n % 100;
    if (a === 1 && b !== 11) return `${n} минута`;
    if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return `${n} минуты`;
    return `${n} минут`;
  }
  // The line of a long read on a card: «Длинное чтение, 18 минут».
  const longLine = (card) => (card && card.long && card.minutes > 0 ? `Длинное чтение, ${minutesWord(card.minutes)}` : '');
  // The line under the title of an article (the board A): the author when the letter names one, the reading time and the
  // time of the letter through « · » — «Rowan Cheung · 4 минуты чтения · Сегодня, 18:33» (the iPhone's NewsWords.read).
  const readLine = (head) => [head && head.author, head && head.minutes > 0 ? `${minutesWord(head.minutes)} чтения` : '',
    head && head.at ? M().newsWhenRu(head.at) : (head && head.date) || '']
    .filter(Boolean).join(' · ');
  // Under the text of a news: where the talk with the model starts.
  const talkLine = () => {
    const n = M().talkLine('Обсуждение с Lex');
    n.classList.add('lex-news-talk');
    return n;
  };

  // What a screen shows is read the window's way: the copy kept on the device first.
  const readOf = (deps) => deps.read
    || ((name, args, show) => deps.rpc(name, args).then((v) => { show(v, true, false); return v; }));

  // The pencil of «New chat» — the two paths the head of a chat draws (chat-surface.js, newChatBtn).
  const ENTRY_ICON_NEW = '<svg class="lex-news-entry-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4Z"/></svg>';

  // Heads of chats a card opened: the feed knows them, so no call is needed to show one.
  const knownHeads = new Map();

  // The first message of a news chat: the text of the article in its own look (15.12.2026, the board A) —
  // LexMessage.newsArticleText, not the body of an answer of a model; the pictures of a site (`![caption](url)`) are not in
  // it: they stand in the gallery of the head. host — the node. Returns the words drawn (what word picking counts).
  function renderText(host, text, lead) {
    const words = M().newsArticleParts(text, lead).text;
    M().newsArticleText(host, words);
    return words;
  }

  // The first message of a news chat as the server writes it (lex_news_message, news_sites.sql): the text and the line
  // «[Source](link)», unless the text ends with that link itself («Источник: [3DNews](link)» of a site). The card on
  // screen before its chat comes is the same words, so nothing changes when the chat comes.
  function messageOf(body, sourceUrl) {
    const b = String(body || '');
    if (!sourceUrl || b.endsWith(`${sourceUrl})`)) return b;
    return `${b}\n\n[Source](${sourceUrl})`;
  }

  // Words of the text without the addresses of its links and without its marks: what
  // word picking and copying work on.
  function plainText(text) {
    return String(text || '').replace(LINK_RE, '$1').replace(/(?<!\\)\*\*/g, '').replace(/\\\*/g, '*');
  }

  // ── the entries of the sections ─────────────────────────────────────────────
  // sections is what the server said to show. The look, the order and the titles are the common part В7.62
  // (LexSection.entries): an account without sections gets an empty list, so the host shows nothing. Returns
  // { setActive(id) } — the line of the open section stands chosen.
  function renderEntries(host, sections, onPick) {
    return global.LexSection.entries(host, sections, onPick);
  }

  // The line «New chat» under the name of the menu of chats (Gennady, 2026-11-18): the look of the lines of
  // the sections, with a pencil and no chevron. A press opens the empty main chat, from a section too.
  function renderNewChat(host, label, onPick) {
    host.replaceChildren();
    const b = make('button', 'lex-news-entry lex-news-entry--new');
    b.type = 'button';
    b.innerHTML = ENTRY_ICON_NEW;
    b.appendChild(make('span', 'lex-news-entry-title', label));
    b.setAttribute('aria-label', label);
    b.addEventListener('click', () => onPick());
    host.appendChild(b);
    host.hidden = false;
  }

  // ── Process again ───────────────────────────────────────────────────────────
  // One call for the three places of the button: the red line of a letter that failed,
  // the three dots of a card in the feed, the three dots in the head of a card. A press
  // pays again. Answers { changed, said }: said is [text, isError] for the person.
  async function processLetter(post, letterId) {
    const r = await post('news-refresh', { round: newOpId(), letterId, opId: newOpId() });
    if (r.status === 'processed' && r.cards) return { changed: true, said: [''] };
    if (r.status === 'processed') return { changed: false, said: ['The model found no cards. The cards stay as they were.'] };
    if (r.status === 'busy') return { changed: false, said: ['This letter is being processed.'] };
    return { changed: false, said: [r.error || 'The letter was not processed.', true] };
  }

  // ── the feed ────────────────────────────────────────────────────────────────
  const KEPT_LETTERS = 60;   // the first pages of the three kinds, 20 letters each
  const PAGE_MAX = 50;   // the most letters list_news gives at once
  // The feeds of this window: a card read, a letter processed, a setting saved in one is seen in the others.
  const FEEDS = global.LexSection.peers ? global.LexSection.peers() : null;

  function createFeed(deps) {
    let dead = false;
    // The bar of the section: «News», Refresh and the gear as buttons with an icon, a zone of 44
    // (В7.11). A window with a bar of its own (deps.head) shows them there instead.
    const refreshBtn = global.LexSection.iconButton('lex-news-refresh lex-section-icon', REFRESH_ICON, 'Refresh', null);
    const frame = global.LexSection.createFrame({
      title: 'News',
      cls: 'lex-news',
      back: deps.back,
      out: deps.out,
      tools: [refreshBtn],
      gear: () => openSettings(),
      // A letter came or changed its state: the database's signal «news» (account_signals.sql).
      signals: deps.signals,
      events: ['news'],
      check: () => lookForNew(),
      // Back to the feed from its settings; from the screen of a prompt back to the settings, nothing more.
      onBack: (to) => { if (to === 'home') return backToFeed(); if (settings) settings.closePrompt(); return undefined; },
    });
    const fresh = button('lex-news-fresh', 'New');
    const freshNum = make('span', 'lex-news-fresh-num', '');
    fresh.appendChild(freshNum);
    fresh.hidden = true;
    frame.el.appendChild(fresh);
    const scroller = frame.body;
    // The rows of the feed A2 (15.12.2026): no bubbles, no lines, no day lines — the air is the rows' own padding.
    const blocksEl = make('div', 'lex-news-blocks');
    // The one empty state of a section (В7.61): the face of News, «No news from Politics yet.» and when they come.
    let empty = make('div', 'lex-news-empty');
    empty.hidden = true;
    scroller.append(blocksEl, empty);

    // The cursor of the next page of each kind ('all' — the one feed of the extension) and the kinds reading one now.
    let moreBy = {};
    const moreOf = (k) => moreBy[k] || null;
    const loadingKinds = new Set();
    let busy = false;
    let opened = false;
    let savedTop = 0;
    let saveTimer = null;
    let lastSaved = null;
    let keptBlocks = null;
    // The kind of source the big words show (В7.152, the board A2): one at a time, no «Всё», the letters of newsletters
    // (with the cards of Novostnik — a word is a theme, LexMessage.newsTabOf) first. A window with the head in its bar (the
    // page) and a feed in a place of its own (a tile) show the words; the extension has neither and shows every kind in one
    // feed, as before ('all').
    const words = !!(deps.head || deps.place);
    let kind = words ? 'email' : 'all';
    let kindsNow = [];
    let ownWords = null;   // the words in the section's own bar (a tile), when the window does not take the head
    let settings = null;   // the block of the settings while its screen is open
    const mates = FEEDS && FEEDS.join((what, data) => {
      if (what === 'read') {
        const node = cardNodeOf(data);
        if (node) M().newsRowRead(node);
      } else if (what === 'letters') {
        if (opened && frame.isShown() && frame.screen === 'home') reread();
      } else if (what === 'settings' && settings) settings.take(data);
    });
    const tell = (what, data) => { if (mates) mates.tell(what, data); };

    // What the feed says is never red (Gennady 15.12.2026: «красного в ленте не бывает никогда»): a letter that did not
    // come out is named in grey, as on the iPhone.
    const setStatus = (text) => frame.say(text, false, busy);

    // The head in the window's own bar: on the first screen of the section, while it is shown.
    function syncHead() {
      if (!deps.head) return;
      deps.head(frame.isShown() && frame.screen === 'home'
        ? { title: 'News', kinds: kindItems(), kind: shownKind(), onKind: pickKind, busy, refresh, settings: openSettings }
        : null);
    }
    function setBusy(v) {
      busy = v;
      refreshBtn.disabled = v;
      syncHead();
    }

    // The menu of a held card (В7.9): the card is lit, «Process again» over it. The extension has
    // no common menu of a held button: there the menu of the section, the one its three dots had.
    function holdMenu(node, block) {
      if (busy || (block.kind || 'email') !== 'email') return;
      if (global.LexSendLater && global.LexSendLater.menu) {
        global.LexSendLater.menu({
          anchor: node, lit: node, align: 'left',
          items: [{ label: 'Process again', icon: againIcon(), run: () => processAgain(block) }],
        });
      } else {
        global.LexSection.openMenu(node, [{ label: 'Process again', onSelect: () => processAgain(block) }], frame.el);
      }
    }

    // One news — one row (В7.31, the board A2): the whole row opens it; a hold (or the right button of the mouse) gives the
    // one menu of a message, and a letter of a newsletter its «Process again» (a site has nothing to process).
    function cardNode(card, block) {
      const k = block.kind || 'email';
      const node = M().newsRow({
        kind: k,
        title: card.title,
        sub: card.description,
        picture: card.thumbUrl || null,
        // The little time of a row with a picture: «2 часа назад», then «Вчера», «12 ноября»; a server before
        // 2026-11-15 gives only the day.
        time: block.at ? M().newsAgo(block.at) : (block.date || ''),
        read: !!card.read,
        badge: card.badge || null,
      });
      node.dataset.id = card.id;
      const again = k === 'email';
      // The common menu of a message (block 2, 2026-11-18): Copy (the title and the line under it), Select, Copy
      // link (the source of the news), Process again. A hold, the right button of a mouse, «⋯» for a mouse.
      if (M().attachMenu) {
        M().attachMenu(node, {
          text: () => [card.title, card.description].map((x) => String(x || '').trim()).filter(Boolean).join('\n'),
          who: () => block.title || 'News',
          at: () => block.at || null,
          host: () => frame.el,
          link: card.sourceUrl || block.webUrl ? () => card.sourceUrl || block.webUrl : null,
          items: () => (busy || !again ? [] : [{ label: 'Process again', icon: againIcon(), run: () => processAgain(block) }]),
        });
      } else {
        const hold = global.LexLongPress ? global.LexLongPress.attach(node, () => holdMenu(node, block)) : null;
        node.addEventListener('contextmenu', (e) => { e.preventDefault(); holdMenu(node, block); });
        node.addEventListener('click', (e) => { if (hold && hold.didFire()) e.stopImmediatePropagation(); }, true);
      }
      node.addEventListener('click', () => openCard(card, block, node));
      ahead.watch(node, card);
      return node;
    }

    // The first picture of an article whose row is on the screen comes ahead of the press (15.12.2026: the picture of a
    // 3DNews article came 1.4 s after it opened): one picture a row, once, two at a time, only rows the person sees — no
    // burst of reads for a page of rows below the screen. The browser keeps it, and the gallery of the article
    // (LexMessage.newsGallery) shows it in its first frame.
    const ahead = (() => {
      const done = new Set();
      const queue = [];
      let running = 0;
      const pictureOf = new WeakMap();
      const next = () => {
        while (running < 2 && queue.length) {
          const url = queue.shift();
          running += 1;
          const img = new Image();
          img.decoding = 'async';
          img.referrerPolicy = 'no-referrer';
          if ('fetchPriority' in img) img.fetchPriority = 'low';
          const end = () => { running -= 1; next(); };
          img.onload = end;
          img.onerror = end;
          img.src = url;
        }
      };
      const seen = typeof IntersectionObserver === 'function' ? new IntersectionObserver((list) => {
        for (const e of list) {
          if (!e.isIntersecting) continue;
          seen.unobserve(e.target);
          const url = pictureOf.get(e.target);
          if (url && !done.has(url)) { done.add(url); queue.push(url); }
        }
        next();
      }, { root: scroller }) : null;
      return {
        watch(node, card) {
          if (!seen || !M().newsArticleParts) return;
          const first = (M().newsArticleParts(card.body || '').pictures || [])[0];
          if (!first || !first.url) return;
          pictureOf.set(node, first.url);
          seen.observe(node);
        },
      };
    })();

    // A letter has no header of its own: the feed is one list of rows, the newest letter on top, its rows in the order of
    // the letter. It stays a node only so that a next page does not bring a letter twice. A letter whose processing failed
    // is not in the feed (Gennady 15.12.2026: «красного в ленте не бывает никогда»): it stays on the server and is tried
    // again as before; «Process again» of a card stays in its menu.
    function blockNode(block) {
      const art = make('article', 'lex-news-block');
      art.dataset.letter = String(block.id);
      // the word the block stands under: a card of Novostnik under AI (its own kind stays block.kind: its menu, its pill)
      art.dataset.kind = M().newsTabOf(block.kind);
      if (block.at) art.dataset.at = block.at;
      for (const c of block.cards || []) art.appendChild(cardNode(c, block));
      art.dataset.rows = String((block.cards || []).length);
      return art;
    }

    // The kinds of the feed in the order of the big words — AI (with Novostnik), 3DNews, Point.md, then a kind this file does not
    // know; a kind stands when the feed holds a news of it (LexMessage.newsKindsOf, the same order as the board and the
    // iPhone's NewsKind.order).
    const KIND_ORDER = M().NEWS_KIND_ORDER;
    function kindsOf() {
      const seen = [];
      for (const b of blocksEl.querySelectorAll('.lex-news-block')) if (b.dataset.rows !== '0' && !seen.includes(b.dataset.kind)) seen.push(b.dataset.kind);
      return M().newsKindsOf(seen);
    }
    const shownKind = () => (kind === 'all' ? 'all' : kindsNow.includes(kind) ? kind : kindsNow[0] || 'email');
    const kindItems = () => (words ? kindsNow.map((k) => ({ id: k, label: M().newsKindName(k) })) : []);
    const rowsOf = (k) => [...blocksEl.querySelectorAll('.lex-news-block')]
      .filter((b) => k === 'all' || b.dataset.kind === k).reduce((n, b) => n + Number(b.dataset.rows || 0), 0);
    // Another kind: its rows, its own top, at once; nothing is read for it (the feed filled its kinds after it came).
    function pickKind(id) {
      if (!words || id === kind) return;
      kind = id;
      showKind();
      countNew();
      scroller.scrollTop = 0;
      syncHead();
      if (ownWords) ownWords.update(kindItems(), shownKind());
      if (deps.changed) deps.changed();
      fillKinds();
    }
    function syncKinds() {
      kindsNow = kindsOf();
      if (!words) return;
      if (deps.head) { syncHead(); return; }
      // A tile: the words in the section's own bar, where its title stood (lex-news.css).
      if (!ownWords) {
        ownWords = global.LexSection.bigWords({ label: 'Kind of source', items: kindItems(), selected: shownKind(), onSelect: pickKind });
        ownWords.classList.add('lex-news-words');
        const bar = frame.el.querySelector('.lex-section-bar');
        const tools = bar && bar.querySelector('.lex-section-tools');
        if (bar) bar.insertBefore(ownWords, tools || null);
        frame.el.classList.add('has-words');
      } else ownWords.update(kindItems(), shownKind());
    }
    // The rows of the other kinds leave the screen; an empty kind shows the empty state of the section.
    function showKind() {
      const k = shownKind();
      for (const b of blocksEl.querySelectorAll('.lex-news-block')) b.hidden = k !== 'all' && b.dataset.kind !== k;
      const none = !rowsOf(k);
      const said = M().newsEmptyWords(k);
      const next = none ? global.LexSection.emptyState({ section: 'news', title: said.title, line: said.line })
        : make('div', 'lex-news-empty');
      next.hidden = !none;
      empty.replaceWith(next);
      empty = next;
    }

    function paint(blocks, append) {
      if (!append) blocksEl.replaceChildren();
      const have = new Set([...blocksEl.querySelectorAll('.lex-news-block')].map((n) => n.dataset.letter));
      for (const b of blocks) {
        if (!have.has(String(b.id))) blocksEl.appendChild(blockNode(b));
      }
      syncKinds();
      showKind();
    }

    // A kind with few news in the letters read so far: the next pages come, until each kind holds a screen or there is no
    // more (the iPhone's fillKind). After the feed came, not on a press: a press on a word reads nothing.
    const FILL_ROWS = 12;
    let filling = false;
    async function fillKinds() {
      if (filling || dead) return;
      filling = true;
      try {
        for (const k of words ? kindsNow : ['all']) {
          for (let tries = 0; tries < 5 && moreOf(k) && !dead && rowsOf(k) < FILL_ROWS; tries += 1) await loadMore(k);
        }
      } finally {
        filling = false;
      }
    }

    // One page of the feed: a kind of its own (p_kind, news_kind_pages.sql, 15.12.2026) — its own first page and its own
    // cursor, so that Point.md (about 90 articles a day) no longer takes the page of AI — or every kind together ('all',
    // the extension, which shows them in one feed). A feed in a place of its own reads again as many letters as it shows.
    async function readPage(k, stand) {
      const own = k !== 'all';
      const shows = deps.place && stand
        ? [...blocksEl.querySelectorAll('.lex-news-block')].filter((b) => !own || b.dataset.kind === k).length : 0;
      const r = await deps.rpc('list_news', Object.assign({
        p_limit: Math.max(20, Math.min(PAGE_MAX, shows)),
        p_to_anchor: stand && !deps.place,
      }, own ? { p_kind: k } : null));
      r.blocks = r.blocks || [];
      while (r.more && r.blocks.length < shows) {
        const next = await deps.rpc('list_news', Object.assign({ p_limit: PAGE_MAX, p_before_at: r.more.beforeAt, p_before_id: r.more.beforeId }, own ? { p_kind: k } : null));
        r.blocks.push(...(next.blocks || []));
        r.more = next.more || null;
      }
      return r;
    }

    // The feed: the first page of every kind of the big words, read together in one go (three small reads side by side);
    // a press on a word reads nothing after it.
    async function load(opts) {
      const stand = !!(opts && opts.toAnchor);
      const kinds = words ? KIND_ORDER : ['all'];
      const pages = await Promise.all(kinds.map((k) => readPage(k, stand)));
      const r = { blocks: [], more: null, anchor: null };
      for (const p of pages) {
        r.blocks.push(...p.blocks);
        if (p.anchor && !r.anchor) r.anchor = p.anchor;
      }
      if (dead) return r;
      // The ladder of a first opening without the copy (lex-skeleton.js): the rows come when the skeleton has stood.
      if (opts && opts.wait) await new Promise((resolve) => opts.wait.done(resolve));
      paint(r.blocks, false);
      moreBy = {};
      kinds.forEach((k, i) => { moreBy[k] = pages[i].more || null; });
      fresh.hidden = true;
      // The copy holds the first page of each kind, as it was read.
      keptBlocks = r.blocks.slice(0, KEPT_LETTERS);
      keep(r.anchor || lastSaved);
      fillKinds().catch((e) => console.warn('[news] fill:', e && e.message));
      return r;
    }

    // What the device holds between openings: the feed and the place in it.
    function keep(anchor) {
      if (deps.keepFeed && keptBlocks) deps.keepFeed({ blocks: keptBlocks, anchor: anchor || null });
    }

    // Items come by themselves. While the feed is on screen it looks whether something
    // stands above its top item, and only then offers the button. Nothing new, nothing shown.
    // The pill counts the news of the open kind (15.12.2026, as Point.md's «Новые новости 8»): one small request, the ten
    // newest letters; a new article of 3DNews does not light it on AI.
    let arrived = [];
    function countNew() {
      const have = new Set([...blocksEl.querySelectorAll('.lex-news-block')].map((b) => b.dataset.letter));
      const k = shownKind();
      const n = arrived.filter((b) => !have.has(String(b.id)) && (k === 'all' || M().newsTabOf(b.kind) === k))
        .reduce((x, b) => x + ((b.cards || []).length || 0), 0);
      fresh.hidden = n === 0;
      freshNum.textContent = n > 99 ? '99+' : String(n);
    }
    async function lookForNew() {
      if (busy) return;
      arrived = (await deps.rpc('list_news', { p_limit: 10 })).blocks || [];
      countNew();
    }
    fresh.addEventListener('click', async () => {
      await load().catch((e) => setStatus('The feed did not load. ' + ((e && e.message) || ''), true));
      scroller.scrollTop = 0;
    });

    // The next page of one kind: its own cursor, its letters only. A page that brought no row of the kind (letters that
    // were not processed are not in the feed) reads the next one, up to three, so that the feed never stops on it.
    async function loadMore(k) {
      k = k || shownKind();
      if (!moreOf(k) || loadingKinds.has(k)) return;
      loadingKinds.add(k);
      try {
        for (let empty = 0; empty < 3 && moreOf(k) && !dead; empty += 1) {
          const m = moreOf(k);
          const was = rowsOf(k);
          const r = await deps.rpc('list_news', Object.assign({ p_limit: 20, p_before_at: m.beforeAt, p_before_id: m.beforeId },
            k !== 'all' ? { p_kind: k } : null));
          paint(r.blocks || [], true);
          moreBy[k] = r.more || null;
          if (rowsOf(k) > was) break;
        }
      } catch (e) {
        console.warn('[news] next page:', e && e.message);
      } finally {
        loadingKinds.delete(k);
      }
    }

    const cardNodeOf = (itemId) => (itemId ? blocksEl.querySelector(`.lex-nrow[data-id="${itemId}"]`) : null);

    function standOn(itemId) {
      const node = cardNodeOf(itemId);
      if (node) scroller.scrollTop += node.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    }

    // The place in the feed is a card, because pixels mean nothing on another
    // screen. The top card goes to the server when scrolling stops.
    function topCard() {
      const top = scroller.getBoundingClientRect().top;
      for (const c of blocksEl.querySelectorAll('.lex-nrow')) {
        if (c.offsetParent && c.getBoundingClientRect().bottom > top + 1) return c.dataset.id;
      }
      return null;
    }

    function noteScroll() {
      if (scroller.scrollTop + scroller.clientHeight > scroller.scrollHeight - 400) loadMore(shownKind());
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        const id = topCard();
        if (!id || id === lastSaved || deps.place) return;
        lastSaved = id;
        keep(id);
        deps.rpc('save_news_position', { p_item_id: id }).catch((e) => console.warn('[news] position:', e && e.message));
      }, 1200);
    }
    scroller.addEventListener('scroll', noteScroll, { passive: true });

    // The text is on the device, so the card is on screen in the same moment. The chat
    // behind it comes after: it writes the mark and brings the field and earlier turns.
    function openCard(card, block, node) {
      savedTop = scroller.scrollTop;
      M().newsRowRead(node);
      card.read = true;
      tell('read', card.id);
      lastSaved = card.id;
      return frame.open(async (wanted) => {
        // What the feed holds of the article: its head is on screen in the same frame (the switch EN/RU too: the feed says
        // translated and translating); the letter's own words of a translated card come with the next reading.
        const head = {
          letterId: block.id, title: card.title, newsletter: block.title, sourceLabel: block.sourceLabel || block.title,
          date: block.date, at: block.at || null, kind: block.kind || 'email', minutes: card.minutes || null,
          author: card.author || null, webUrl: block.webUrl || null, sourceUrl: card.sourceUrl || null,
          description: card.description || null, thumbUrl: card.thumbUrl || null,
          translated: !!card.translated, translating: !!card.translating, badge: card.badge || null,
        };
        const text = card.body ? messageOf(card.body, card.sourceUrl) : '';
        const shown = !!text && deps.showCard({ id: card.id, text, head, title: card.title }) !== false;
        let r;
        try {
          r = await deps.rpc('open_news_item', { p_op_id: newOpId(), p_item_id: card.id });
          if (!r || !r.chatKey) throw new Error('The server gave no chat.');
        } catch (e) {
          if (!shown) throw e;
          if (wanted()) deps.cardFailed((e && e.message) || '');
          return;
        }
        knownHeads.set(r.chatKey, head);
        // Back in the feed by now, or on another card: this one stays marked, nothing moves.
        if (wanted()) deps.openChat({ chatKey: r.chatKey, title: r.title, shown, wanted });
      }, 'The news did not open.', (text) => setStatus(text));
    }

    // The letter stays where it stood, whatever new cards it got.
    async function processAgain(block) {
      if (busy) return;
      setBusy(true);
      setStatus(`Processing ${block.title} again…`);
      const letter = () => blocksEl.querySelector(`[data-letter="${block.id}"]`);
      let end;
      try {
        ({ said: end } = await processLetter(deps.post, block.id));
        const was = letter();
        const top = was ? was.getBoundingClientRect().top : 0;
        await load({ toAnchor: true });
        const now = letter();
        if (was && now) scroller.scrollTop += now.getBoundingClientRect().top - top;
        tell('letters');
      } catch (e) {
        end = ['Process again failed. ' + ((e && e.message) || ''), true];
      }
      setBusy(false);
      setStatus(...end);
    }

    async function refresh() {
      if (busy) return;
      setBusy(true);
      // The wait of this press is the ring on its button (lex-busy.js, after 500 ms, for the whole round), never a word
      // over the section: the word of the head tells the connection only (12.12.2026). A quick round shows nothing.
      const stopRing = (global.LexBusy && global.LexBusy.start) ? global.LexBusy.start(refreshBtn) : () => {};
      const round = newOpId();
      let failed = [];
      let stopped = null;
      let end;
      try {
        for (let i = 0; i < 300 && !dead; i++) {
          const r = await deps.post('news-refresh', { round });
          if (r.mailError && !i) console.warn('[news] mail:', r.mailError);
          if (r.status === 'processed' || r.status === 'failed') {
            await load();
          } else if (r.status === 'stopped') {
            stopped = r.error || 'Nothing was processed.';
            break;
          } else if (!r.more) {
            failed = r.failed || [];
            break;
          }
          setStatus(r.remaining > 0 ? `Processing… ${r.remaining} left` : 'Processing…');
        }
        await load();
        tell('letters');
        if (stopped) end = [stopped, true];
        else if (failed.length) end = [`Not processed: ${[...new Set(failed)].join(', ')}.`, true];
        else end = [''];
      } catch (e) {
        end = ['Refresh failed. ' + ((e && e.message) || ''), true];
      }
      stopRing(!end[1]);
      setBusy(false);
      setStatus(...end);
    }
    refreshBtn.addEventListener('click', refresh);

    // The settings are a screen of the section: the arrow leads back to the feed.
    async function openSettings() {
      savedTop = scroller.scrollTop;
      const block = createSettings(deps, (v) => tell('settings', v), {
        prompt: (title) => frame.push({ id: 'prompt', title }),
        back: () => frame.pop(),
      });
      settings = block;
      const body = frame.push({ id: 'settings', title: 'Settings' });
      syncHead();
      body.appendChild(block.el);
      try {
        if (!(await block.load())) frame.say('The settings did not load.', true);
      } catch (e) {
        frame.say('The settings did not load. ' + ((e && e.message) || ''), true);
      }
    }

    // Letters come by themselves, so the way back reads the feed again, and what was on
    // screen stays where it was even when new cards came above it.
    async function backToFeed() {
      settings = null;
      syncHead();
      scroller.scrollTop = savedTop;
      await reread();
    }
    async function reread() {
      if (busy) return;
      const keep = cardNodeOf(topCard());
      const id = keep && keep.dataset.id;
      const was = keep ? keep.getBoundingClientRect().top : 0;
      try {
        const r = await load({ toAnchor: true });
        const now = cardNodeOf(id);
        if (now) scroller.scrollTop += now.getBoundingClientRect().top - was;
        else if (!deps.place) standOn(r.anchor); // Process again gave the cards new numbers
      } catch (e) {
        console.warn('[news] feed:', e && e.message);
      }
    }

    const feed = {
      el: frame.el,
      refresh,
      openSettings: () => { if (frame.screen === 'home') openSettings(); },
      // What is open over the feed (the place of a tile after a reload).
      where: () => (frame.screen === 'settings' || kind !== 'all' ? { at: frame.screen === 'settings' ? 'settings' : null, kind } : null),
      restore: (w) => {
        if (w.kind && w.kind !== kind) { kind = w.kind; syncKinds(); showKind(); }
        if (w.at === 'settings' && frame.screen === 'home') openSettings();
      },
      // The person went to another chat: the card being opened stays marked, nothing moves.
      stopOpening: frame.stopOpening,
      // Show the feed. Entering the section (its line, a notification) stands on the newest item
      // (Gennady, 2026-11-14 — before, it stood on the card the person had stopped at, somewhere in
      // the middle); only the first entry reads the feed. The way back from a card or the settings
      // (opts.back) reads what came and keeps the place.
      async show(opts) {
        const back = !!(opts && opts.back);
        frame.stopOpening();
        frame.enter();
        syncHead();
        if (!opened) {
          opened = true;
          // What the device holds comes first, the server corrects it a moment later.
          const kept = deps.keptFeed ? await deps.keptFeed() : null;
          const fromCopy = !!(kept && kept.blocks && kept.blocks.length);
          if (fromCopy) {
            paint(kept.blocks, false);
            scroller.scrollTop = 0;
            // The feed stood from the copy: its update is no wait of the press (lex-busy.js, В7.74).
            if (global.LexBusy && global.LexBusy.settle) global.LexBusy.settle();
          }
          // No copy: the ladder of loading with the skeleton of the cards (lex-skeleton.js, В7.87).
          const S = global.LexSkeleton;
          const wait = !fromCopy && S ? S.ladder(blocksEl, {
            skeleton: () => S.list(() => S.newsRow(shownKind()), 6),
            shown: () => frame.isShown(),
            retry: () => { wait.stop(); feed.show(opts).catch((err) => { fault('the feed was not read again', err); }); },
          }) : null;
          try {
            // The card under the head of the copy holds its place: letters newer than the copy wait above it, behind the
            // button «New items», and are not pushed in over what stands (15.12.2026).
            // The newest letter of the open kind: the feed shows one kind at a time, and the kinds stand one after another.
            const firstOf = () => {
              const k = shownKind();
              const n = [...blocksEl.querySelectorAll('.lex-news-block')].find((b) => k === 'all' || b.dataset.kind === k);
              return n ? n.dataset.letter : null;
            };
            const stoodId = fromCopy ? topCard() : null;
            const stood = cardNodeOf(stoodId);
            const was = stood ? stood.getBoundingClientRect().top : 0;
            const copyFirst = fromCopy ? firstOf() : null;
            await load({ wait });
            const now = cardNodeOf(stoodId);
            if (now && copyFirst && firstOf() !== copyFirst) {
              scroller.scrollTop += now.getBoundingClientRect().top - was;
              // The letters over the copy's first one are the new ones: counted by the open kind.
              const k = shownKind();
              let n = 0;
              for (const b of blocksEl.querySelectorAll('.lex-news-block')) {
                if (k !== 'all' && b.dataset.kind !== k) continue;
                if (b.dataset.letter === copyFirst) break;
                n += Number(b.dataset.rows || 0);
              }
              freshNum.textContent = n > 99 ? '99+' : String(n);
              fresh.hidden = n === 0;
            } else {
              scroller.scrollTop = 0;
            }
            lastSaved = topCard();
            if (frame.isShown()) frame.watch();
          } catch (e) {
            // Silent on the screen (Gennady, 20.11.2026): what the screen has stays, the next opening reads again;
            // with nothing on it — the empty state with Retry.
            opened = false;
            if (wait) wait.fail();
            console.warn('[news] show:', e && e.message);
          }
          return;
        }
        frame.watch();
        if (frame.screen !== 'home') return;
        if (back) { await backToFeed(); return; }
        // A feed read before stands as it stood and goes to its top in the frame of the press: nothing is read again and
        // nothing moves after (Gennady, 15.12.2026: «каждый раз с нуля обновляет»). Until then every entry repainted the
        // whole feed with the server's answer and put it on its top again half a second after the press. What came
        // meanwhile — one letter read, the button «New items»; Refresh reads it all.
        scroller.scrollTop = 0;
        if (busy) return;
        lookForNew().catch((e) => console.warn('[news] look:', e && e.message));
      },
      hide() {
        if (!scroller.hidden) savedTop = scroller.scrollTop;
        frame.unwatch();
        if (deps.head) deps.head(null);
      },
      destroy() {
        dead = true;
        this.hide();
        clearTimeout(saveTimer);
        if (mates) mates.leave();
        frame.destroy();
      },
    };
    return feed;
  }

  // ── the head of a news: the article (В7.32, the board A, 15.12.2026) ────────
  // The news is its article first, then the talk. Over the first message and outside it: the top of the article
  // (LexMessage.newsArticleTop — the title 28, the line «Rowan Cheung · 4 минуты чтения · Сегодня, 18:33», the lead, every
  // picture of the source in the gallery), «Перевожу на русский» while the translation of a letter is on its way, and the
  // line of a round of Process again. The first message itself is the text of the article in its own look
  // (LexMessage.newsArticleText, never the body of an answer): the window draws it (renderText) and hands its node over
  // (root.lexBind), so the switch EN/RU and a translation that came put other words there — by a fade, nothing jumps.
  // Where the news came from — the face with the site's icon and its name — and the switch EN/RU stand in the head of the
  // screen: a window with a bar of its own takes them through deps.onHead({ head, lang, processAgain, isBusy }) (the page,
  // the Mac app); the extension's bar is full, so there the source stands here, over the title. The server answers null for
  // a chat that is not news, and then nothing shows. A window gives chatKey, rpc, post, reload, text (the words of the first
  // turn), signals (the signal «news» of a translation that came) and onText(node, words) (the words changed: word picking
  // counts them again).
  function createChatHead(deps) {
    const root = make('header', 'lex-news-chat-head');
    root.hidden = true;
    const top = deps.onHead ? null : make('div', 'lex-news-chat-top');
    // The source and the switch EN/RU over the article itself, where the window's bar is not on the screen (a block of the
    // board on the page and in the Mac app, deps.inlineBar() true): the same pill and the same button as in the bar.
    const bar = make('div', 'lex-news-chat-bar');
    bar.hidden = true;
    const art = make('div', 'lex-narticle-top');
    const note = make('div', 'lex-news-chat-note');
    note.setAttribute('role', 'status');
    note.hidden = true;
    const waiting = M().newsTranslating();
    waiting.classList.add('lex-news-translating');
    waiting.hidden = true;
    if (top) root.appendChild(top);
    root.append(bar, art, note, waiting);
    let busy = false;
    let cur = null;          // the head shown now
    let original = false;    // the letter's own words stand (EN pressed)
    let textNode = null;     // the first message: the text of the article
    let textNow = null;      // the words in it now
    let follower = null;     // the signal «news» while a translation is on its way

    const say = (text, isError) => {
      note.textContent = text || '';
      note.hidden = !text;
      note.classList.toggle('is-error', !!isError);
      note.classList.toggle('is-busy', !!text && busy);
      if (text && busy && !isError) {
        // The common ring before the words (lex-busy.css, В7.74).
        const ring = document.createElement('span');
        ring.className = 'lex-busy-ring is-inline';
        ring.setAttribute('aria-hidden', 'true');
        note.prepend(ring);
      }
    };

    async function processAgain(letterId) {
      if (busy) return;
      busy = true;
      say('Processing the letter again…');
      let end;
      try {
        const r = await processLetter(deps.post, letterId);
        end = r.said;
        if (r.changed) {
          knownHeads.delete(deps.chatKey);
          await deps.reload(cur ? cur.title : '');
        }
      } catch (e) {
        end = ['Process again failed. ' + ((e && e.message) || ''), true];
      }
      busy = false;
      say(...end);
    }

    // The pill of the source and the switch EN/RU over the article, when the window's bar is away (the board).
    function paintBar(head) {
      const inline = !!(deps.inlineBar && deps.inlineBar());
      bar.hidden = !inline;
      if (!inline) { bar.replaceChildren(); return; }
      const kids = [M().newsSourcePill({ kind: head.kind || 'email', name: head.sourceLabel || head.newsletter || 'News',
        icon: M().newsFavicon(head.kind || 'email', [head.sourceUrl, head.webUrl]) })];
      const l = lang();
      if (l) {
        // The common button with an icon of a section (В7.11), its words for the icon.
        const b = global.LexSection.iconButton('lex-section-icon lex-news-lang', l.on ? 'RU' : 'EN', l.on ? 'Show in Russian' : 'Show the original', null);
        b.setAttribute('aria-pressed', String(!!l.on));
        b.classList.toggle('is-pale', !!l.pale);
        b.disabled = !l.can;
        b.addEventListener('click', () => l.toggle());
        kids.push(b);
      }
      bar.replaceChildren(...kids);
    }

    // The source of the news over the title: the extension draws it here (its bar is full), the look it had.
    function paintTop(head) {
      top.replaceChildren(M().newsSource({
        kind: head.kind || 'email', source: head.sourceLabel || head.newsletter, at: head.at || null,
        timeText: head.at ? undefined : (head.date || ''),
      }));
      if (head.webUrl) {
        const open = make('a', 'lex-section-icon lex-news-web');
        open.href = head.webUrl;
        open.target = '_blank';
        open.rel = 'noopener noreferrer';
        open.title = 'Open in the browser';
        open.setAttribute('aria-label', 'Open in the browser');
        open.innerHTML = OPEN_ICON;
        top.appendChild(open);
      }
      // Process again takes a letter of a newsletter only: a site's article and a card of Novostnik have nothing to process.
      if ((head.kind || 'email') === 'email') {
        top.appendChild(global.LexSection.moreButton([
          { label: 'Process again', onSelect: () => processAgain(head.letterId) },
        ], root, 'lex-section-icon'));
      }
    }

    // The words of the article now: the letter's own words when EN is pressed; else the first message of the chat as it is
    // (after a Process again of a chat he wrote in, the first message stays what it was — 25-news.md), and the Russian text
    // of the head once a translation came while the article was open (or when there is no first message to show).
    let translatedHere = false;
    const own = () => (original && cur && cur.original ? cur.original : null);
    const wordsNow = () => {
      const o = own();
      if (o) return o.text || '';
      return (translatedHere ? cur && cur.text : deps.text) || (cur && cur.text) || deps.text || '';
    };

    // The lead over the pictures: the one the first paragraph of the text is not to repeat.
    const leadNow = () => { const o = own(); return (o ? o.description : cur && cur.description) || ''; };

    // The text of the article into the first message: by a fade when other words take the place of those on screen.
    function writeText(fade) {
      if (!textNode) return;
      const words = M().newsArticleParts(wordsNow(), leadNow()).text;
      if (words === textNow) return;
      const first = textNow == null;
      textNow = words;
      const put = () => {
        M().newsArticleText(textNode, words);
        const turn = textNode.closest && textNode.closest('.wc-turn');
        if (turn) turn.dataset.raw = wordsNow();
        if (deps.onText) deps.onText(textNode, words);
      };
      if (first || !fade || !textNode.animate) { put(); return; }
      textNode.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'ease-out' }).finished
        .catch(() => { /* the fade was cut: the words are put all the same */ }).then(() => { put(); textNode.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-in' }); });
    }

    // The switch EN/RU: only a translated card (or one whose translation is on its way). Pale while it is on its way.
    const lang = () => {
      if (!cur || !(cur.translated || cur.translating)) return null;
      return { on: original, can: !!cur.original, pale: !!cur.translating && !cur.translated, toggle };
    };
    function toggle() {
      if (!cur || !cur.original) return;
      original = !original;
      paint(cur, true);
    }

    // A translation on its way: the article reads its head again at the signal «news» (the database's signals,
    // account_signals.sql) until the Russian words come.
    function watchTranslation() {
      const on = !!(cur && cur.translating && deps.signals && deps.signals.follow);
      if (!on) { if (follower) { follower.stop(); follower = null; } return; }
      if (follower) return;
      follower = deps.signals.follow(['news'], async () => {
        if (!root.isConnected) { if (follower) { follower.stop(); follower = null; } return; }
        const h = await deps.rpc('news_chat_head', { p_chat_key: deps.chatKey });
        if (!h || !root.isConnected) return;
        if (!h.translating && h.text) translatedHere = true;
        paint(h, true);
      }, {});
    }

    function paint(head, fade) {
      cur = head;
      const o = own();
      const parts = M().newsArticleParts(wordsNow(), leadNow());
      M().newsArticleTop({
        title: o ? o.title : head.title,
        by: readLine(head),
        lead: parts.leadSaid ? '' : (o ? o.description : head.description),
        pictures: parts.pictures,
        badge: head.badge || null,
      }, art);
      waiting.hidden = !(head.translating && !o);
      if (top) paintTop(head);
      paintBar(head);
      root.hidden = false;
      writeText(fade);
      if (deps.onHead) deps.onHead({ head, lang: lang(), processAgain: () => processAgain(head.letterId), isBusy: () => busy });
      watchTranslation();
    }

    // The window's first message: the node of the text of the article, drawn by renderText; from now on its words are the
    // head's (the switch, a translation that came).
    root.lexBind = (node) => {
      textNode = node;
      textNow = M().newsArticleParts(deps.text || '').text;
      if (cur) writeText(false);
    };

    const known = deps.head || knownHeads.get(deps.chatKey);
    if (known) paint(known);
    // The whole head (the letter's own words, the Russian text, the lead) — the window's way, the copy first.
    let painted = !!known;
    readOf(deps)('news_chat_head', { p_chat_key: deps.chatKey }, (head, fresh, same) => {
      if (!head || same) return;
      const first = !painted;
      painted = true;
      paint(Object.assign({}, known || {}, head), !first);
      if (first && deps.onPaint) deps.onPaint();
    }, () => !painted)
      .catch((e) => console.warn('[news] head:', e && e.message));
    return root;
  }

  // ── settings ────────────────────────────────────────────────────────────────
  // Everything is on the server and the same on every device; this block only shows it and sends what changed. It stands
  // behind the gear of the feed. The look approved 15.12.2026 (the board «Настройки — один уровень»): the face of News and
  // its name, then Processing (its model — «Cuts a letter into news» —, «Prompt ›») and Translation (its model — «Translates
  // into Russian» —, «Prompt ›»), then Cost (the last 30 days). «Prompt ›» is the second level, never deeper: the whole
  // prompt in a field, Save — the main button — and Reset: the prompt the server gives a new account, saved at once. No
  // sources, no newsletters, no forwarding address on the screen (they stay on the server, as the server functions do).
  // The parts are В7.59: LexSection.settingRow, settingsBlock, settingsGroup, aboutBlock. screens — { prompt(title) → the
  // body of a screen over this one, back() }: the frame of the feed.
  function createSettings(deps, onSaved, screens) {
    const S = global.LexSection;
    const root = make('div', 'lex-news-settings');
    let state = null;
    let promptOpen = null;   // { key, area, note } while the screen of a prompt is open

    const save = async (patch) => {
      state = await deps.rpc('save_news_settings', { p_op_id: newOpId(), p_patch: patch });
      if (onSaved) onSaved(state);
      return state;
    };
    const note = make('div', 'lex-news-note');
    note.setAttribute('role', 'status');
    const sayIn = (n, t, isError) => { n.textContent = t || ''; n.classList.toggle('is-error', !!isError); };
    const say = (t, isError) => sayIn(note, t, isError);
    const label = (id) => (deps.modelLabel ? deps.modelLabel(id) : id) || id || '';

    // A model row of the common model menu, saved under `key` at once.
    function modelRow(key, words) {
      const row = S.settingRow({
        id: key, title: 'Model', note: words,
        menu: {
          value: label(state[key]),
          onOpen: (anchor) => deps.pickModel(anchor, state[key], async (id) => {
            try {
              await save({ [key]: id });
              row.setValue(label(state[key]));
              say('Saved.');
            } catch (e) {
              say('Not saved. ' + ((e && e.message) || ''), true);
            }
          }),
        },
      });
      return row;
    }
    const promptRow = (key, title) => S.settingRow({ id: `${key}-open`, title: 'Prompt', go: { value: '', onClick: () => openPrompt(key, title) } });

    function costLine() {
      const spent = state.cost || { usd: 0, letters: 0 };
      const money = global.LexChatMoney && global.LexChatMoney.format ? global.LexChatMoney.format(spent.usd) : `$${Number(spent.usd || 0).toFixed(2)}`;
      return `${money}, ${spent.letters} ${spent.letters === 1 ? 'letter' : 'letters'}`;
    }

    function paint() {
      const top = make('div', 'lex-news-settings-top');
      top.append(S.sectionFace('news', { size: 48 }), make('div', 'lex-news-settings-name', 'News'));
      root.replaceChildren(top,
        S.settingsGroup('Processing', [S.settingsBlock([modelRow('modelId', 'Cuts a letter into news'), promptRow('prompt', 'Processing prompt')])]),
        S.settingsGroup('Translation', [S.settingsBlock([modelRow('translateModelId', 'Translates into Russian'), promptRow('translatePrompt', 'Translation prompt')])]),
        S.settingsGroup('Cost', [S.aboutBlock(null, [{ caption: 'Last 30 days', value: costLine() }])]),
        note);
    }

    // The second level: the whole prompt to read and edit, Save and Reset.
    function openPrompt(key, title) {
      if (!screens || !state) return;
      say('');
      const body = screens.prompt(title);
      const box = make('div', 'lex-news-prompt-screen');
      const area = make('textarea', 'lex-news-prompt');
      area.value = state[key] || '';
      area.rows = 14;
      area.setAttribute('aria-label', title);
      const said = make('div', 'lex-news-note');
      said.setAttribute('role', 'status');
      const B = M().button;
      const saveBtn = B({ label: 'Save', main: true });
      const resetBtn = B({ label: 'Reset' });
      const defKey = key === 'prompt' ? 'defaultPrompt' : 'defaultTranslatePrompt';
      resetBtn.disabled = !state[defKey];
      const put = async (text) => {
        try {
          await save({ [key]: text });
          sayIn(said, 'Saved.');
        } catch (e) {
          sayIn(said, 'Not saved. ' + ((e && e.message) || ''), true);
        }
      };
      saveBtn.addEventListener('click', () => put(area.value));
      resetBtn.addEventListener('click', () => {
        const d = state && state[defKey];
        if (!d) return;
        area.value = d;
        put(d);
      });
      const row = make('div', 'lex-news-prompt-buttons');
      row.append(saveBtn, resetBtn);
      box.append(area, row, said);
      body.appendChild(box);
      promptOpen = { key, area };
      area.focus();
    }

    return {
      el: root,
      // Saved in another place of this window; what is being typed here stays.
      take(v) { if (v && state && !root.contains(document.activeElement)) { state = v; paint(); } },
      // The screen of a prompt is gone (the arrow): the settings stand again.
      closePrompt() { promptOpen = null; },
      async load() {
        await readOf(deps)('news_settings', {}, (v, fresh, same) => {
          if (!v || same) return;
          state = v;
          paint();
        }, () => !state);
        return !!state;
      },
    };
  }

  const api = { processLetter, createFeed, createChatHead, renderEntries, renderNewChat, renderText, plainText, newOpId, talkLine, readLine, longLine, minutesWord };
  global.LexNews = api;
})(typeof window !== 'undefined' ? window : globalThis);
