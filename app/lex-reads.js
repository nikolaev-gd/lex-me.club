// lex-reads.js — the one way the screens of Lex read the server: the copy kept on the device at
// once, the server's answer after it. The page and the Mac app (the same page) read this way; the
// iPhone has the same rules and the same names in KeptReads.swift. docs/spec/27-sections.md.
//
// Why. Apps that open at once all work like this (RFC 5861, «stale-while-revalidate», 2010;
// Android's guide to offline-first apps: «Present users with local data immediately instead of
// waiting for the first network call to complete or fail»). What a screen shows is kept on the
// device; the next opening, after a restart too, draws it in its first frame, and the server's
// answer takes its place quietly. The server stays the source: the device keeps its last answer
// as it came and computes nothing of its own.
//
// One place. The copy is written where the window calls the server (webchat/wc-history.js on the
// page, the background of the extension: chat-history-server.js and background.js): every answer
// to a name in KEPT is kept, whoever asked for it. One more writer, and only it: the end of a turn in a chat puts the
// turn into the copies of its chat (WcHistory.turnIntoCopies, 07.12.2026) — the rows the server gives for it, so a
// reload a moment after the answer does not draw the chat as it was before the turn. A name in KEPT
// may be an edge function as well as a function of the database: `today` (GET /functions/v1/today)
// is kept by its call in wc-history.js. A screen shows a kept name through twice(): the copy first, the answer after. A new server
// function goes into KEPT or into CALLS on purpose: dev-tools/test-lex-reads.mjs fails on a name
// in neither list, on the page and on the iPhone alike, and on the two surfaces' lists differing.
//
// create({ storage, account, skip }) → copies
//   storage    { run(mode, fn) → Promise }: fn gets the object store of one transaction, the
//              promise settles when the transaction is over (WcStore.run on the page;
//              idbStorage(name) below gives one in a database of its own)
//   account()  who is signed in now, or null — or a Promise of it. The account goes inside every
//              copy and a copy of another account is never read; a change of account wipes them
//              all (wc-wipe.js on the page, wipeAccountScopedData in the extension).
//   skip       names this window keeps by a rule of its own: the extension keeps its chats in its
//              store of threads (video-threads.js), and a second copy of them would be dead weight
// .kept(name, args)        → Promise of the copy, or null
// .keep(name, args, value) keep an answer: the call layer does it, and so does a window holding
//                          a newer state of the same answer (a feed brought up to date by its
//                          changes, the place in the News feed)
// twice(copy, answer, show, empty) → Promise of the answer
//   copy()     → Promise of the copy or null;  answer() → Promise of the server's answer
//   show(value, fresh, same)  the copy, when it comes before the answer (fresh false), then the
//              answer (fresh true; same — it is exactly the copy that was handed to show before it).
//              `same` says nothing of the screen when show did not draw that copy (the screen held a list
//              already, which another window of the page may have outdated in the copy): such a screen
//              compares the answer with what it draws itself (lex-flow.js, `drawn`).
//
// Only what changed goes to the disk (30.11.2026). A signal has every window and every frame of the
// board ask the same answer again, and a list of 300 KB comes back with one row of it, or only its
// stamp of time, changed. So a copy is a head and its parts: the pieces of a big answer (a row, a
// message) lie in records of their own, named by the digest of their words, and the head says which
// pieces make the answer and in what order. The answer is the one that lies there — nothing is
// written; one row changed — that row and the head. What lies there is read in the transaction that
// writes, never remembered by a window: other frames, another window, a wipe, a full disk or a
// database deleted from outside cannot make a window believe in a copy that is not there.
//   empty()    optional: the copy goes on the screen only while the screen holds nothing yet,
//              so a copy never covers what the window read meanwhile
//   The answer failed: the copy, if it came, stays on the screen, and the error goes on.
//   The copy shown, LexBusy.settle() (lex-busy.js, where the window has it): the update after the copy is never a
//   wait — no ring, no word, nothing (STANDARD.md В7.74, 27.11.2026).
(function (global) {
  'use strict';

  // The answers a screen shows, each kept. by — the arguments that tell one copy from another;
  // first — arguments that mean a further portion of a list (that answer is not kept); limit — how
  // many copies of the name are kept, the one written longest ago goes first (one when not named).
  const KEPT = {
    lex_home_sections: { by: ['p_surface'] },             // the buttons of the sections
    account_billing: {},                                  // the balance
    list_chats: { first: ['p_cursor_last_at'] },          // the first portion of the list of chats
    list_turns: { by: ['p_chat_key'], limit: 40 },        // a chat
    list_chat_money: { by: ['p_chat_key'], limit: 40 },   // its prices and its total
    lex_chat_marks: { by: ['p_chat_key'], limit: 40 },    // the marks under its answers
    // the steps of its answers (В7.99): a call names some answers, so it is never kept as it comes (first); the page
    // keeps the chat's steps merged itself (wc-history.js keepSteps), the iPhone too (AnswerWork.keep)
    lex_turn_steps_of: { by: ['p_chat_key'], first: ['p_turn_uids'], limit: 40 },
    profi_home: {},                                       // Profi.ru: the list
    profi_feed: {},                                       //   the new orders
    profi_bot_chat: { by: ['p_limit'], limit: 2 },        //   the bot's service chat: its last message and the chat
    profi_item: { by: ['p_order'], limit: 60 },           //   an order with its chat
    lex_em_feed_home: {},                                 // Extended Mind: the feeds
    lex_em_questions: {},                                 //   the questions
    lex_em_feed_item: { by: ['p_kind'], limit: 10 },      //   a feed with its chat
    lex_em_question_item: { by: ['p_item'], limit: 60 },  //   a question with its chat
    lex_em_feed_turns: { by: ['p_chat_key'], limit: 10 }, //   a feed read as a chat
    people_home: {},                                      // the tabs of the people: every chat of them in one list (old builds)
    lex_flow: { first: ['p_cursor_at'] },                 // «Flow» (lex-flow.js): its first portion, every kind of chat
    today: {},                                            // the blocks «Today» over them: the edge function today (GET)
    calendar: { by: ['from', 'to'], limit: 3 },           // Calendar: the edge function calendar (GET), the days it read
    shopping: {},                                         // Shopping list: the edge function shopping (GET)
    lex_notification_modes: {},                           // the screen of notifications of the settings
    person_card: { by: ['p_chat_key'], limit: 60 },       // the card of a person: the edge function person-card, op card
    folder_item: { by: ['p_chat_key'], limit: 60 },       //   a chat of it with its messages
    // Agents (27.11.2026): every screen of the section draws its first frame from its copy; the edge function
    // folder-agents is kept by its call in wc-history.js (the list, op about, op jobs, op screen, the first page of op runs)
    folder_agents: {},                                    //   the list of the agents
    folder_agents_about: { by: ['agent'], limit: 40 },    //   the settings of an agent
    folder_agents_screen: { by: ['agent'], first: ['block', 'before', 'q'], limit: 10 }, //   its own screen, all its blocks
    folder_agents_jobs: { by: ['agent'], first: ['job'], limit: 40 },    //   its jobs (the list; one job with its text is not kept)
    folder_agents_runs: { by: ['agent'], first: ['before'], limit: 40 },  //   its journal «Activity», the first page
    lex_agent_chats: { by: ['p_agent'], limit: 40 },      //   the folder of an agent: its task chats
    lex_agent_archived: { by: ['p_agent'], limit: 40 },   //   the archived ones of the folder
    lex_folder_turns: { by: ['p_chat_key'], first: ['p_before_uid'], limit: 40 }, //   its messages
    news_feed: {},                                        // News: its first letters and the place in them
    news_settings: {},                                    //   its settings
    news_chat_head: { by: ['p_chat_key'], limit: 40 },    //   what stands over a news chat
    lex_home_layout: { by: ['p_space'] },  // the layout of the board of a wide window, by its space (home_layout.sql)
    last_chat: {},  // the iPhone: the chat it was left on, ready for its first frame (LastChat.swift)
    page_chat: { by: ['url'], limit: 60 },  // the extension: which chat a page (or a video) opens on
  };

  // An answer asked for fewer than this is the end of a chat, not the chat (the tile of the board asks the last 12
  // messages): it never takes the place of the copy of the chat. With every signal the tile wrote its 12 messages over the
  // copy and the chat of the tile wrote the whole again (30.11.2026).
  const SHORT = { folder_item: { p_limit: 40 } };
  const isShort = (name, args) => Object.entries(SHORT[name] || {}).some(([k, n]) => args && args[k] != null && Number(args[k]) < n);

  // The server functions that are asked and not kept: commands, writes, stamps of change, and
  // the reads that a window keeps by its own rule (settings into its storage, News into
  // news_feed above, with the place in it).
  const CALLS = [
    // commands and writes
    'profi_command', 'profi_command_result', 'profi_busy_command', 'profi_send', 'profi_send_text', 'profi_send_at',
    'profi_send_cancel', 'profi_box_text', 'profi_box_quote', 'folder_send_drop', 'folder_send_cancel', 'folder_send_text', 'open_news_item', 'save_news_position',
    // the row of «Messengers» and the owner's folders (own_folders.sql): commands, and the read of a signal — the first
    // frame has it from the copy of lex_flow
    'lex_messengers', 'lex_own_folder_create', 'lex_own_folder_edit', 'lex_own_folder_delete', 'lex_own_folder_restore',
    'lex_messengers_tab_put', 'lex_messengers_tab_off', 'lex_messengers_tab_name',
    'save_news_settings', 'rename_chat', 'set_chat_hidden', 'chat_act', 'lex_turn_stopped', 'attach_to_turn',
    'lex_push_register', 'lex_push_unregister', 'lex_push_badge_on', 'lex_push_shown', 'lex_chat_presence', 'lex_chat_back', 'lex_badge_dismiss',
    'lex_live_register', 'lex_notification_set', 'lex_notification_mode_set', 'lex_notification_breakthrough_set',
    'lex_patch_user_settings', 'lex_chat_model_put',
    // the view of the discussion in a chat of a person or an order (chat_discussion_view.sql): a press, never kept
    'chat_view_set',
    // the key of the account's chat «Сделал Lex» (quiet_failures.sql): the iPhone keeps it by its own rule
    // (DoneByLexCard.swift, `lex.doneByLexKey`), the answer itself is not kept
    'lex_done_by_lex',
    // a folder chat read by its fingerprint — only what changed since the copy (folder_item_known, 16.12.2026; the page
    // since 30.12.2026, wc-history.js chatByMarks): the answer is merged into the copy held (the iPhone:
    // ChatStore+FolderFresh.swift) and the whole is kept as folder_item, so the answer itself is not kept
    'folder_item_known',
    // the quiet watcher of jumps (lex-motion-watch.js, motion_jolts.sql): a batch of jumps, or the question of its switch
    'lex_motion_report',
    // the recorder of speed (lex-busy.js LexBusy.speed): a batch of rows of requests and key actions, never kept
    'lex_speed_report',
    // subscription or API tokens of Claude (claude_route.sql): asked at the «+», never kept
    'lex_claude_route',
    // Stop under a running development task of Lex (dev_tasks.sql): a press, never kept
    'lex_dev_stop',
    // Delete in the menu of a message waiting behind the answer (chat_queue.sql, В7.134): a press, never kept
    'lex_queue_drop',
    // the moment a chat was last open: taken and written, never shown from a copy
    'lex_chat_seen',
    // the answer of the model read by the person's first action in its chat (answer_read_by_scroll.sql): a press, never kept
    'lex_chat_read_answer',
    // what became of a message after a broken connection (chat_turn_fate.sql): asked live, never kept
    'lex_op_state',
    // the archives of the lists (chat_archive.sql): the archived chats of the main page and of the panel — asked live
    // when the archive is opened or its row counted (the folder of an agent keeps its own: KEPT, lex_agent_archived)
    'people_archived', 'list_archived_chats',
    // the archive of «Flow» (flow_feed.sql): its three archives in one list, asked live when its row is pressed
    'lex_flow_archived',
    // «Flow» by its changes (flow_changes.sql): the page asks it for the first portion of lex_flow and keeps what it puts
    // together as the copy of lex_flow (wc-history.js flowFirst)
    'lex_flow_changes',
    // the search over the chats of people and the turns from a message found to the window (chat_search.sql): asked live
    'lex_search', 'lex_folder_turns_to',
    // the layout of the board written (home_layout.sql): a press, never kept; its answer becomes the copy of lex_home_layout
    'lex_home_layout_put',
    // the draft of every chat: lex-drafts.js keeps its own copy on the device, with its own rule
    'lex_draft_put', 'lex_drafts',
    // stamps and changes: is there something new, what changed since
    'profi_rev', 'lex_em_feed_rev', 'lex_em_feed_changes', 'folder_rev',
    // the journal of the account's changes: asked after a reconnect and when the window comes back
    'lex_changes_since',
    // the opening of an item on the server, the session of a feed or of a chat
    'profi_open', 'lex_em_feed_open', 'lex_em_question_open', 'folder_open', 'chats',
    // «Разбор»: the numbers of its tabs (the window keeps the last ones itself, with their day) and
    // the question a record asked, found at the press
    'lex_em_intake_today', 'lex_em_intake_question',
    // «Обращения к базе»: how many requests of the last 24 hours, under the title (asked on every new record)
    'lex_em_requests_day',
    // the chat of a person by his ref, asked at the press on a link of Lex in the question «who is this» (В7.50), never kept
    'folder_chat_by_ref',
    // where the chat of a notification lies now: asked at the tap on the notification of a person not recognized yet, never kept
    'folder_chat_live',
    // reads a window keeps by its own rule
    'list_news', 'lex_model_defaults', 'published_settings', 'news_settings_published',
    'lex_notification_settings', 'lex_missed', 'lex_missed_summary', 'sessions',
    'models',   // the catalog of dictation (lex-dictation-catalog.js) and the text models of the menus (lex-text-models.js), each kept by its own file
    // the extension: its lessons on a video and on a page, kept in its store of threads and its
    // cache of subtitles; its settings, kept in its own storage; what it writes
    'list_turns_since', 'open_video_chat', 'select_turn', 'hide_turns', 'lex_subtitles_variants',
    'video_subtitles', 'page_texts', 'subtitle_fetches', 'lex_save_video_subtitles',
    'lex_save_video_raw_cues', 'lex_save_video_author_track', 'lex_save_video_page',
    'lex_merge_video_raw_cues', 'lex_merge_asr_ranges', 'lex_asr_chunking', 'lex_asr_quote',
    'lex_full_video_quote', 'prompts', 'user_settings', 'lex_account_settings', 'lex_am_i_developer',
    'calls', 'word_taps', 'pronunciation_assessments', 'pronunciation_phonemes',
    'pronunciation_syllables', 'submit_phoneme_scores', 'submit_syllable_scores',
  ];

  const PREFIX = 'lexKept:';
  const INDEX = 'lexKept#';

  // The storage key of one copy, or null: a name outside KEPT, or a further portion of a list.
  function copyKey(name, args) {
    const spec = KEPT[name];
    if (!spec) return null;
    const a = args || {};
    if (spec.first && spec.first.some((k) => a[k] != null)) return null;
    const parts = (spec.by || []).map((k) => encodeURIComponent(a[k] == null ? '' : String(a[k])));
    return `${PREFIX}${name}:${parts.join('/')}`;
  }

  const warn = (e) => console.warn('[reads]', e && e.message);

  // ── The head and the parts of a copy ─────────────────────────────────────────
  // The head lies under the key of the copy: { account, at, sum, value } for a small answer,
  // { account, at, sum, tree } for a big one. `sum` is the digest of the answer; a copy without it
  // was written before 30.11.2026 (the answer whole in `value`): it is read as it is, and the next
  // answer takes its place. A page of that time finds no `value` in a head with a tree — for it there
  // is no copy — and its own write, without `sum`, is never taken for the answer here.
  // A node of the tree: { a } — an array, { o } — an object taken apart because it is big. Each is a list in the order of the answer: a string is the digest of a
  // part (a run of neighbours: items of the array, [key, value] pairs of the object), { v } is such a
  // run too small for a part, [key, node] is a big value of an object taken apart itself.
  // A run ends where its last item says so (by its own words), not at a count: an item added or gone
  // changes the run it stood in and moves no other.
  const PART = 'lexPart:';
  const WHOLE = 4096;   // characters: an answer or a value of an object up to this size is not opened
  const RUN_MIN = 4096; // a run is not ended before this, unless the list ends
  const RUN_MAX = 16384;
  const SMALL = 600;    // a shorter run lies in the head
  const SWEEP_AFTER_MS = 60000;
  const DEPTH = 5;      // how deep the objects are opened; the items of an array are never opened

  // 64 bits (two 32-bit states, cyrb53's mixing) and the length.
  function digest(text) {
    let a = 0xdeadbeef;
    let b = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 2654435761);
      b = Math.imul(b ^ c, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36) + '.' + text.length.toString(36);
  }

  // An answer → { sum, text } or { sum, text, parts: Map(digest → words of the piece) }; the text is of
  // the answer or of its tree. Words, not the objects: the window goes on with the answer it was given,
  // and what is written must be what was counted. Every piece is put into words once.
  function pack(answer) {
    const parts = new Map();
    const endsRun = (text) => {
      let h = text.length;
      const step = Math.max(1, text.length >> 5);
      for (let i = 0; i < text.length; i += step) h = Math.imul(h ^ text.charCodeAt(i), 2654435761);
      return ((h >>> 16) & 3) === 0;
    };
    const runs = (texts) => {
      const out = [];
      let run = [];
      let size = 0;
      const close = () => {
        if (!run.length) return;
        const text = '[' + run.join(',') + ']';
        if (text.length < SMALL) out.push({ v: JSON.parse(text) });
        else { const id = digest(text); parts.set(id, text); out.push(id); }
        run = [];
        size = 0;
      };
      for (const t of texts) {
        run.push(t);
        size += t.length;
        if (size >= RUN_MAX || (size >= RUN_MIN && endsRun(t))) close();
      }
      close();
      return out;
    };
    const words = (v) => JSON.stringify(v) || 'null';
    function walk(v, depth) {
      if (Array.isArray(v)) {
        const texts = v.map(words);
        const size = texts.reduce((n, t) => n + t.length + 1, 1);
        return { size, text: () => '[' + texts.join(',') + ']', node: () => ({ a: runs(texts) }) };
      }
      if (v && typeof v === 'object' && depth < DEPTH) {
        const kids = Object.keys(v).filter((k) => v[k] !== undefined).map((k) => [k, walk(v[k], depth + 1)]);
        const size = kids.reduce((n, [k, w]) => n + k.length + w.size + 4, 1);
        return { size, text: () => '{' + kids.map(([k, w]) => words(k) + ':' + w.text()).join(',') + '}', node: () => {
          const o = [];
          let few = [];
          const flush = () => { o.push(...runs(few)); few = []; };
          // A record (few keys): a value of its own weight is a run of its own, so a stamp beside it
          // does not write it again. A map (many keys) goes in runs like an array.
          const record = kids.length <= 40;
          for (const [k, w] of kids) {
            if (w.node && w.size >= WHOLE) { flush(); o.push([k, w.node()]); continue; }
            const pair = `[${words(k)},${w.text()}]`;
            if (record && w.size >= SMALL) { flush(); o.push(...runs([pair])); }
            else few.push(pair);
          }
          flush();
          return { o };
        } };
      }
      const t = words(v);
      return { size: t.length, text: () => t };
    }
    const w = walk(answer, 0);
    const big = !!w.node && w.size >= WHOLE;
    const text = big ? JSON.stringify(w.node()) : w.text();
    return { sum: digest(text), text, parts: big ? parts : null };
  }

  // The answer back from its tree; undefined when a part is missing.
  function unpack(tree, parts) {
    const given = new Set();
    const run = (x) => {
      if (typeof x !== 'string') return x.v;
      const v = parts.get(x);
      if (v === undefined) throw new Error('a part is missing');
      // The same run twice in one answer: two things, as they came, not one seen twice.
      if (given.has(x)) return JSON.parse(JSON.stringify(v));
      given.add(x);
      return v;
    };
    const build = (n) => {
      if (n.a) return [].concat(...n.a.map(run));
      const pairs = [];
      for (const x of n.o) if (Array.isArray(x)) pairs.push([x[0], build(x[1])]); else pairs.push(...run(x));
      return Object.fromEntries(pairs);
    };
    try { return build(tree); } catch (_) { return undefined; }
  }

  // The copies as they lie in the object store `run` opens.
  function copyStore(run) {
    const mark = (key) => PART + key + '|';
    const span = (key) => global.IDBKeyRange.bound(mark(key), mark(key) + '\uffff');
    const drop = (st, key) => { st.delete(key); st.delete(span(key)); };
    const remove = (key) => run('readwrite', (st) => { drop(st, key); });

    async function read(key) {
      let rec;
      let keys = [];
      let values = [];
      await run('readonly', (st) => {
        st.get(key).onsuccess = (e) => {
          rec = e.target.result;
          if (!rec || rec.tree === undefined) return;
          st.getAllKeys(span(key)).onsuccess = (x) => { keys = x.target.result; };
          st.getAll(span(key)).onsuccess = (x) => { values = x.target.result; };
        };
      });
      if (!rec || rec.tree === undefined) return rec || null;
      const cut = mark(key).length;
      const value = unpack(rec.tree, new Map(keys.map((k, i) => [k.slice(cut), values[i]])));
      // A part is gone: no copy, and no head that would stop the next answer from being written.
      if (value === undefined) { await remove(key); return null; }
      return { account: rec.account, at: rec.at, value };
    }

    // The place of a key in the index of its name is renewed only when it has come into the half
    // that goes first: the index is not rewritten at every answer of the chats on the board.
    const standsFar = (list, key, limit) => {
      const i = list.indexOf(key);
      return i >= 0 && i + (limit - list.length) >= limit / 2;
    };
    const listOf = (x) => (Array.isArray(x) ? x : []);

    // true — something was written.
    async function write(key, who, p, indexKey, limit, short) {
      const isThere = (rec) => !!rec && rec.account === who && (rec.sum === p.sum || (!!short && !rec.short));
      let there = false;
      let placed = !indexKey;
      await run('readonly', (st) => {
        st.get(key).onsuccess = (e) => { there = isThere(e.target.result); };
        if (indexKey) st.get(indexKey).onsuccess = (e) => { placed = standsFar(listOf(e.target.result), key, limit); };
      });
      if (there && placed) return false;
      await run('readwrite', (st) => {
        st.get(key).onsuccess = (e) => {
          if (!isThere(e.target.result)) lay(st);
        };
        if (!indexKey) return;
        st.get(indexKey).onsuccess = (e) => {
          const list = listOf(e.target.result);
          if (standsFar(list, key, limit)) return;
          const next = list.filter((k) => k !== key).concat(key);
          const gone = next.length > limit ? next.splice(0, next.length - limit) : [];
          st.put(next, indexKey);
          gone.forEach((k) => drop(st, k));
        };
      });
      function lay(st) {
        const head = { account: who, at: Date.now(), sum: p.sum };
        if (short) head.short = true;
        head[p.parts ? 'tree' : 'value'] = JSON.parse(p.text);
        // Which parts lie there the store itself says, whatever the head before this one said.
        st.getAllKeys(span(key)).onsuccess = (e) => {
          const cut = mark(key).length;
          const have = new Set(e.target.result.map((k) => k.slice(cut)));
          for (const [id, text] of p.parts || []) if (!have.has(id)) st.put(JSON.parse(text), mark(key) + id);
          for (const id of have) if (!p.parts || !p.parts.has(id)) st.delete(mark(key) + id);
          st.put(head, key);
        };
      }
      return true;
    }

    // The parts no head speaks for: a page of before 30.11.2026 removes a head, or writes an answer
    // whole over it, and knows nothing of its parts.
    async function sweep() {
      let keys = [];
      await run('readonly', (st) => {
        st.getAllKeys(global.IDBKeyRange.bound(PART, PART + '\uffff')).onsuccess = (e) => { keys = e.target.result; };
      });
      const owners = [...new Set(keys.map((k) => k.slice(PART.length, k.lastIndexOf('|'))))];
      const each = (st, key, dead) => {
        st.get(key).onsuccess = (e) => { if (!e.target.result || e.target.result.tree === undefined) dead(key); };
      };
      const found = [];
      if (owners.length) await run('readonly', (st) => owners.forEach((k) => each(st, k, (x) => found.push(x))));
      if (found.length) await run('readwrite', (st) => found.forEach((k) => each(st, k, (x) => st.delete(span(x)))));
      return found.length;
    }

    return { read, write, remove, sweep };
  }

  function create(opts) {
    const store = copyStore((mode, fn) => opts.storage.run(mode, fn));
    const account = opts.account;
    const skip = new Set(opts.skip || []);
    // Once in the life of a window, not at its start; the frames of the board leave it to their window.
    if (typeof global.setTimeout === 'function' && (!global.top || global.top === global)) {
      global.setTimeout(() => { store.sweep().catch(warn); }, SWEEP_AFTER_MS);
    }
    // The answers of one copy are written one after another, in the order they came.
    const chains = new Map();
    const WRITE_WAIT_MS = 400;

    async function kept(name, args) {
      const key = skip.has(name) ? null : copyKey(name, args);
      if (!key) return null;
      try {
        const who = await account();
        if (!who) return null;
        // an answer of this window on its way into the copy is the copy already (a store that hangs holds nobody: WRITE_WAIT_MS)
        if (chains.has(key)) await Promise.race([chains.get(key), new Promise((ok) => setTimeout(ok, WRITE_WAIT_MS))]);
        const rec = await store.read(key);
        return rec && rec.account === who && rec.value != null ? rec.value : null;
      } catch (e) {
        warn(e);
        return null;
      }
    }

    function keep(name, args, value) {
      const key = skip.has(name) ? null : copyKey(name, args);
      if (!key || value == null) return Promise.resolve();
      // The account is the one that asked: taken now, not when the write comes.
      // So is the answer: the window may change the object it was handed.
      const whoNow = Promise.resolve().then(account);
      const packed = Promise.resolve().then(() => pack(value));
      const limit = KEPT[name].limit || 1;
      const run = (chains.get(key) || Promise.resolve()).then(async () => {
        const who = await whoNow;
        const p = await packed;
        if (who) await store.write(key, who, p, limit > 1 ? INDEX + name : null, limit, isShort(name, args));
      }).catch(warn).then(() => { if (chains.get(key) === run) chains.delete(key); });
      chains.set(key, run);
      return run;
    }

    function forget(name, args) {
      const key = copyKey(name, args);
      return key ? Promise.resolve().then(() => store.remove(key)).catch(warn) : Promise.resolve();
    }

    return { kept, keep, forget, sweep: store.sweep };
  }

  async function twice(copy, answer, show, empty) {
    let answered = false;
    let shown;
    const fromDevice = Promise.resolve().then(copy).then((v) => {
      if (answered || v == null || (empty && !empty())) return;
      shown = v;
      show(v, false, false);
      // The screen stood from the copy: the update behind it is no wait of the press (lex-busy.js, В7.74).
      if (global.LexBusy && global.LexBusy.settle) global.LexBusy.settle();
    }, warn);
    let r;
    try {
      r = await answer();
    } catch (e) {
      await fromDevice;
      throw e;
    }
    answered = true;
    let same = false;
    if (shown !== undefined) {
      try { same = JSON.stringify(shown) === JSON.stringify(r); } catch (_) { same = false; }
    }
    show(r, true, same);
    return r;
  }

  // A storage for the copies in an IndexedDB database of their own — the extension's background
  // keeps them so, apart from its other stores; .clear() is for the wipe of a change of account.
  function idbStorage(dbName) {
    let opened = null;
    const open = () => opened || (opened = new Promise((ok, no) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('kept'); };
      req.onsuccess = () => ok(req.result);
      req.onerror = () => { opened = null; no(req.error); };
    }));
    const run = (mode, fn) => open().then((db) => new Promise((ok, no) => {
      const t = db.transaction('kept', mode);
      const req = fn(t.objectStore('kept'));
      t.oncomplete = () => ok(req ? req.result : undefined);
      t.onerror = () => no(t.error);
      t.onabort = () => no(t.error);
    }));
    return {
      run,
      get: (key) => run('readonly', (st) => st.get(key)),
      set: (key, value) => run('readwrite', (st) => { st.put(value, key); }),
      remove: (keys) => run('readwrite', (st) => { for (const k of keys) st.delete(k); }),
      clear: () => run('readwrite', (st) => { st.clear(); }),
    };
  }

  // The name of the server function in a REST path of the database: '/rest/v1/rpc/list_turns'
  // and '/rest/v1/account_billing?…' both name theirs.
  function nameOfPath(path) {
    const m = /\/rest\/v1\/(?:rpc\/)?([a-z_0-9]+)/.exec(String(path || ''));
    return m ? m[1] : null;
  }

  global.LexReads = { KEPT, CALLS, PREFIX, INDEX, copyKey, create, twice, nameOfPath, idbStorage };
})(typeof window !== 'undefined' ? window : globalThis);
