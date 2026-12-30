// lex-motion-watch.js — LexMotionWatch: the quiet watcher of jumps of the live app (03.12.2026; docs/spec/80-devtools.md,
// «Тихий наблюдатель скачков»). The page lex-me.club/app and the Mac app (one build of webchat/) load it in every frame
// (the board and each chat in it). It does not measure all the time: it opens a short window (WINDOW_MS) around an act —
// a message sent, an answer begun or ended, a chat opened or switched, Stop, a main part that changed size (ResizeObserver
// on the field, the thread, the row under the answer, the head) — and in the window it measures with the very recorder of
// the stand (lex-motion-recorder.js, an instance of its own: trace off, keepEl on). What jumped goes, as a few fields
// and no text at all, to the base in rare batches (lex_motion_report, motion_jolts.sql); it never writes to a person.
//
// A jump is (each finding of the recorder, then these rules):
//   shift     a visible element moved more than MIN_PX, not declared (LIVE_EXPECT: the motion the product means — the same
//             declarations as the stand's scenarios), and not in the part the user acted in just before (INPUT_QUIET_MS:
//             a key, a press, a wheel there — the field that grows as one types is not a jump); while the window of the
//             app is resized or a border dragged (pointermove with a button) nothing is a jump and no resize opens a window;
//   scroll    the thread (or any scroll container) moved against the user: not after a wheel, a touch, a key or a press on
//             it (those are «commanded» to the recorder), not the declared follow of the end; more than MIN_PX;
//   recreate  a visible element was removed and put back as a new node WITH THE SAME CONTENT (new content is a change,
//             not a jump);
//   rerender  a list emptied and filled again (blank for a frame and more), or most of it replaced at once by the same
//             children;
//   layout-shift (Chromium only) the Layout Instability API's own entries with hadRecentInput false, by their largest
//             source move, more than MIN_PX.
// flicker is not reported (the stand tells it; the live record keeps to what the task names).
//
// The speed of a press on a chat (04.12.2026, «нормы на действие»: the stand's numbers are check-budgets.mjs): a pointerdown
// on a row of a chat (in any frame of the tab) opens a speed window of SPEED_MS in the hub. Every frame hands it, while it
// is open: the calls to the server that began in it (Resource Timing: the name of a function of the base /rpc/<name> or
// of an edge function /functions/v1/<name> — nothing else of the address), the interactions (Event Timing: the longest
// duration, INP's own measure), and the moment the chat is on the screen: the messages of the chat PRESSED stand drawn.
// The frame that draws a chat says so itself (painted(key, how), wc-app.js: the feed of an opened chat laid, and the feed
// laid again by the answer of the server), with the key of the chat it drew — the hub takes only the chat of the press
// (its key is read from the row and held in memory for the window only). A drawing from what the device held (a copy, a
// chat read ahead) is taken until the answer of the server draws the feed again: then that later moment is the one —
// the last message stands only then. A kept frame of the board shown again draws nothing: the hub sees its frame
// visible with the messages of that chat. Then the frame that drew it is over: requestAnimationFrame → setTimeout.
// Before 05.12.2026 the mark was the act «open-chat» with any message in the thread: an order chat and a feed declare
// the act before they have the chat, so the messages of the chat before stood for the new one (the time was the press's
// own), and a press that opened a chat with no act in three seconds was «never» (every press on the main chat).
// Since 30.12.2026 «never» is a wait: the window stands till the chat is shown or SHOWN_MAX_MS is over (it closed at 5.5 s,
// and a chat shown in 6 s was «never»); a row that names no chat (Calendar, a section), a press with the other button and
// one that ended in no click (a row carried, a list scrolled) are records «open-row», not chats that never came. The clock
// of the press is one for the two recorders: open_chat of speed_actions counts from it (pressAt), and a chat kept on the
// board and shown again — no page opened it — is written there from here. A row carried over the board and let go there opens
// its chat too: its wait begins at the release (speedRelease), the time in the hand is none (5 564 ms for 355 of waiting). One record a press: { kind: 'speed', action: 'open-chat', ms (−1 — not shown within SHOWN_MAX_MS), inp, calls, repeats
// (calls of a name beyond its first), seen (lex_chat_seen), layout (lex_home_layout_put), today, top (the name repeated
// most) and topN, surface, engine, chat, version, width }. It goes with the jumps, by the same door (lex_motion_report →
// motion_speed, motion_speed.sql), never merged with another press.
//
// A record: { kind, action, sel, px, n, surface, engine, chat, version, width, frame } — the signature is action · sel ·
// kind (the server makes it); repeats inside a tab are summed (n). No text, no key of a chat, no uid: the selector is a
// path of tags, ids and classes with digit runs cut to #.
//
// Sending: the top frame of the tab is the hub (a chat frame hands its records up); a batch goes at most once a minute
// while something waits, and at once with keepalive when the tab hides or closes. At most `session_max` records a tab
// (the server says how many; 200 until it says). The switch: the server answers { on } to every report and to the
// question at the start (an empty report); off — the watcher stops in every frame and stays off for OFF_TTL_MS (the
// answer is kept in localStorage); no answer (no account, no network, the stand) — it keeps watching and keeps at most
// QUEUE_MAX records waiting. Records of speed have their own count and queue (each up to `session_max` a tab, at most
// SPEED_QUEUE_MAX waiting) and ride in a batch after the jumps: many presses never crowd out a jump.
//
//   LexMotionWatch.configure({ send(rows, { keepalive }) → Promise<{ on, taken, session_max }>, chat() → kind,
//                              surface?, version? })   the page's wiring (wc-app.js); only the hub sends
//   LexMotionWatch.act(name)      a window around an act the page knows (answer-start, answer-end, open-chat …)
//   LexMotionWatch.records()      what this frame found and handed on (for the checks), LexMotionWatch.cost()
//   LexMotionWatch.off(why)       stop watching in this frame
// The stand turns it off by `window.__lexMotionWatch = { off: true }` before the page; `{ keep: true }` keeps every record
// in this frame (records()) and sends nothing.
(function (global) {
  'use strict';
  if (global.LexMotionWatch) return;

  const WINDOW_MS = 2000;
  const WINDOW_MAX_MS = 8000;
  const MIN_PX = 3;
  const INPUT_QUIET_MS = 600;
  const BOOT_MS = 15000;
  const FLUSH_MS = 60000;
  const QUEUE_MAX = 60;
  const SPEED_QUEUE_MAX = 20;
  const BATCH_MAX = 40;
  const ASK_TTL_MS = 6 * 3600 * 1000;
  const OFF_TTL_MS = 3600 * 1000;
  const STORE = 'lexMotionWatch';
  const SPEED_MS = 4000;        // the calls of a press: those begun within this after it
  const SPEED_GRACE_MS = 1500;  // and ended by then (Resource Timing tells a call when it ends)
  const SHOWN_MAX_MS = 8000;
  const FRESH_MS = 1500;       // the answer of the server draws the feed again within this after the drawing from the device's copy
  const CARRY_PX = 6;          // let go this far from where it was pressed, a row was carried (lex-blocks.js, the slop of the hand)
  const CALL = /\/(?:rest\/v1\/rpc|functions\/v1)\/([a-z0-9_-]{1,60})(?:[/?]|$)/;
  // the main parts: their size changes open a window; an act inside one quiets the findings in it
  const PARTS = [
    ['composer', '#wc-composer, .wc-bottom, .lex-composer'],
    ['thread', '#wc-thread'],
    ['answer-row', '.lex-answer-row'],
    ['header', '.wc-topbar, .lex-board-chat-head'],
    ['list', '.lex-section-list, .lex-section-row'],
  ];
  const RESIZE_PARTS = ['#wc-composer', '#wc-thread', '.wc-topbar', '.lex-board-chat-head'];
  // the motion the product means: the same declarations as the stand's scenarios (motion-scenarios.mjs, FOLLOW, SENT,
  // the field that grows, SWITCH_DAY)
  const LIVE_EXPECT = [
    { sel: '#wc-thread', kind: 'scroll', dir: 'up', maxPx: 400, why: 'the thread follows a new message to its end' },
    { sel: '#wc-composer, .wc-composer-wrap, .wc-bottom', kind: 'shift', dir: 'down', maxPx: 120, why: 'the field shrinks back to one line' },
    { sel: '#wc-composer, .wc-composer-wrap, .wc-bottom', kind: 'shift', dir: 'up', maxPx: 120, why: 'the field grows upward by its new lines' },
    { sel: '.lex-msg-day', kind: 'recreate', why: 'the chat pressed takes the place of the open one in one frame' },
  ];

  const stand = global.__lexMotionWatch || {};
  const isTop = (() => { try { return global.top === global; } catch (_) { return false; } })();
  const hub = () => {
    if (isTop) return null;
    try { return global.top.LexMotionWatch && global.top.LexMotionWatch.hub ? global.top.LexMotionWatch : null; } catch (_) { return null; }
  };

  let deps = null;
  let off = !!stand.off || !global.LexMotionRecorder || typeof requestAnimationFrame !== 'function';
  let rec = null;
  let win = null;              // { t0, until, hard, acts: [{ name, t }] }
  let timer = 0;
  const inputs = [];           // { t, part }
  let userScrollUntil = 0;     // the user scrolls till then: a window opened meanwhile takes it as commanded
  let rowDown = null;          // where a row of a chat was pressed, until the hand lets go
  const wholes = [];           // times of acts on the whole window: its resize, a drag (a border of the board, a split)
  const mine = [];             // the records this frame made (records())
  const queue = new Map();     // hub: id → record
  const speedQueue = new Map(); // hub: id → a record of speed (apart: presses never crowd out the jumps)
  let sent = 0;
  let sentSpeed = 0;
  let sessionMax = 200;
  let flushTimer = 0;
  const cost = { windows: 0, frames: 0, ms: 0, maxMs: 0, primeMs: 0 };

  function stored() { try { return JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (_) { return null; } }
  function store(v) { try { localStorage.setItem(STORE, JSON.stringify(v)); } catch (_) { /* private mode */ } }
  { const s = stored(); if (s && s.on === false && Date.now() - (s.at || 0) < OFF_TTL_MS) off = true; }

  const now = () => performance.now();
  function partOf(el) {
    const e = el && el.nodeType === 1 ? el : el && el.parentElement;
    if (!e || !e.closest) return 'other';
    for (const [name, sel] of PARTS) if (e.closest(sel)) return name;
    return 'other';
  }
  const engine = () => {
    const ua = navigator.userAgent || '';
    if (/Firefox\//.test(ua)) return 'gecko';
    if (/Chrome\/|Chromium\//.test(ua) || (global.PerformanceObserver && (PerformanceObserver.supportedEntryTypes || []).includes('layout-shift'))) return 'chromium';
    return /AppleWebKit\//.test(ua) ? 'webkit' : 'other';
  };
  const surface = () => {
    if (deps && deps.surface) return deps.surface;
    let shell = global.__lexShell;
    try { shell = shell || (global.top && global.top.__lexShell); } catch (_) { /* another origin */ }
    const p = shell && shell.platform;
    return p === 'macos' ? 'mac' : p === 'ios' ? 'iphone' : 'page';
  };
  // The release of Lex the page is (WC_BUILD.release, from manifest.json at the build), not the version of the shell or
  // of the page's own frame (1.11.0 for every release): a jump is known before and after a release (03.12.2026).
  const version = () => String((deps && deps.version) || (global.WC_BUILD && (global.WC_BUILD.release || global.WC_BUILD.version)) || 'dev').slice(0, 24);
  // the path of the recorder, made safe: no words, no digits of two and more, no attribute values
  const scrub = (what) => String(what || '').replace(/\[[^\]]*\]/g, '').replace(/\d{2,}/g, '#').replace(/[^A-Za-z0-9#._ >:()=-]/g, '').slice(0, 200);

  // ── the window ──
  // An act opens a window in every frame of the tab that has the watcher (the board and the chats on it): a send in a chat
  // moves the row of the list on the board too.
  function spread(name) {
    let frames = [];
    try { frames = [global.top].concat(Array.from(global.top.frames || [])); } catch (_) { frames = [global]; }
    for (const f of frames) {
      // the first look at once only here, where the act happened; the other frames look at their next frame (an act of
      // the user is not made slower by every frame of the board)
      try { if (f === global) open(name, true); else if (f.LexMotionWatch && f.LexMotionWatch.openHere) f.LexMotionWatch.openHere(name, false); } catch (_) { /* another origin */ }
    }
  }
  function open(name, prime) {
    if (off) return;
    const h = hub();
    if (h && h.isOff()) { stop('the hub is off'); return; }
    const t = now();
    if (!win) {
      if (!rec) rec = global.LexMotionRecorder.create({ trace: false, keepEl: true, prime: true });
      win = { t0: t, until: t + WINDOW_MS, hard: t + WINDOW_MAX_MS, acts: [] };
      rec.start({ minPx: 1, prime: prime !== false });
      rec.expect(LIVE_EXPECT);
      if (userScrollUntil > t) rec.command(userScrollUntil - t, 'the user scrolls');
      cost.windows += 1;
    }
    win.acts.push({ name, t });
    win.until = Math.min(win.hard, Math.max(win.until, t + WINDOW_MS));
    clearTimeout(timer);
    timer = setTimeout(close, Math.max(50, win.until - t));
  }
  function close() {
    if (!win || !rec) return;
    if (now() < win.until - 30) { timer = setTimeout(close, win.until - now()); return; }
    const w = win; win = null;
    const before = rec.cost;
    const r = rec.stop();
    cost.frames = before.frames; cost.ms = before.ms; cost.maxMs = before.maxMs; cost.primeMs = Math.max(cost.primeMs || 0, before.primeMs || 0);
    judge(w, r);
    watchParts();
  }
  function actAt(w, ms) {
    const t = w.t0 + ms;
    let a = w.acts[0].name;
    for (const x of w.acts) if (x.t <= t + 16) a = x.name;
    return a;
  }
  function quietAt(el, t) {
    if (wholes.some((x) => t - x >= -50 && t - x <= INPUT_QUIET_MS)) return true;
    const p = partOf(el);
    if (p === 'other') return false;
    return inputs.some((i) => i.part === p && t - i.t >= -50 && t - i.t <= INPUT_QUIET_MS);
  }
  function judge(w, r) {
    const out = [];
    for (const f of r.findings) {
      const t = w.t0 + f.ms;
      let ok = false;
      if (f.kind === 'shift' || f.kind === 'scroll') ok = Math.abs(f.px) > MIN_PX;
      else if (f.kind === 'recreate') ok = /the same content/.test(f.note || '');
      else if (f.kind === 'rerender') ok = /the same as before|^emptied/.test(f.note || '');
      if (!ok || (f.el && quietAt(f.el, t))) continue;
      // a send goes to the end of the thread, from wherever it was read (DESIGN-RULES.md, «Где встаёт чат»): a scroll of the
      // thread after a send that leaves it at its end is that rule, not a jump
      if (f.kind === 'scroll' && f.el && f.el.id === 'wc-thread' && w.acts.some((a) => a.name === 'send' && a.t <= t + 16)
        && f.el.scrollHeight - f.el.scrollTop - f.el.clientHeight < 8) continue;
      out.push({ kind: f.kind, action: actAt(w, f.ms), sel: scrub(f.what), px: Math.round(Math.abs(f.px)) });
    }
    for (const x of r.witness || []) {
      if (x.kind !== 'layout-shift' || x.hadRecentInput) continue;
      let px = 0; let what = '';
      for (const s of x.sources || []) {
        // a source that is declared motion (the caret, the field that grows or shrinks) or in a part just acted in is not one
        // the thread is judged by the frame measure, which knows its scroll: the API counts the follow of the end as a shift
        if (s.el && s.el.closest && s.el.closest('#wc-thread')) continue;
        if (s.el && (LIVE_EXPECT.some((d) => d.kind === 'shift' && s.el.closest && s.el.closest(d.sel)) || quietAt(s.el, w.t0 + Math.max(0, x.ms)))) continue;
        const d = Math.max(Math.abs(s.to[0] - s.from[0]), Math.abs(s.to[1] - s.from[1]));
        if (d > px) { px = d; what = s.what; }
      }
      if (px > MIN_PX && what && what !== '?') out.push({ kind: 'layout-shift', action: actAt(w, Math.max(0, x.ms)), sel: scrub(what), px });
    }
    const ctx = { surface: surface(), engine: engine(), chat: chatKind(), version: version(), width: Math.round(global.innerWidth || 0), frame: isTop ? 'page' : 'chat' };
    for (const o of out) {
      const one = Object.assign(o, ctx, { n: 1 });
      if (!one.sel) continue;
      mine.push(one);
      if (mine.length > 500) mine.shift();
      if (stand.keep) continue;
      const h = hub();
      if (h) h.take([one]); else take([one]);
    }
  }
  function chatKind() {
    let k = '';
    try { k = deps && deps.chat ? String(deps.chat() || '') : ''; } catch (_) { k = ''; }
    return /^[a-z][a-z:-]{0,23}$/.test(k) ? k : 'main';
  }

  // ── what opens a window by itself: the send, Stop, a row of a list, a part that changed size ──
  function onWhole() {
    wholes.push(now());
    if (wholes.length > 40) wholes.splice(0, wholes.length - 40);
  }
  function onInput(e) {
    const t = now();
    if (e.type === 'pointermove') { if (e.buttons) onWhole(); return; }
    if (e.type === 'pointerup') {
      const d = rowDown; rowDown = null;
      if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > CARRY_PX) {
        try { const h = isTop ? global.LexMotionWatch : hub(); if (h && h.speedRelease) h.speedRelease(performance.timeOrigin + e.timeStamp); } catch (_) { /* another origin */ }
      }
      return;
    }
    const part = partOf(e.target);
    inputs.push({ t, part });
    if (inputs.length > 30) inputs.splice(0, inputs.length - 30);
    // the user scrolls: the scrolls of the next moment are his, not a jump
    if (e.type === 'wheel' || e.type === 'touchmove' || (e.type === 'pointerdown' && part === 'thread')
      || (e.type === 'keydown' && /^(PageUp|PageDown|Home|End|ArrowUp|ArrowDown| )$/.test(e.key) && !/^(INPUT|TEXTAREA)$/.test((e.target && e.target.tagName) || ''))) {
      userScrollUntil = t + 700;
      if (rec && win) rec.command(700, 'the user scrolls');
    }
    if (e.type === 'keydown' && e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target && e.target.id === 'wc-input') spread('send');
    if (e.type === 'pointerdown' || e.type === 'click') {
      const b = e.target && e.target.closest && e.target.closest('#wc-send');
      if (b) { if (e.type === 'click') spread(b.classList.contains('is-stop') ? 'stop' : 'send'); return; }
      const row = e.target && e.target.closest && e.target.closest('.lex-section-row, [data-chat-key], [data-unread-chat]');
      if (row && e.type === 'click') {
        spread('open-chat');
        try { const h = isTop ? global.LexMotionWatch : hub(); if (h && h.speedClick) h.speedClick(); } catch (_) { /* another origin */ }
      }
      if (row && e.type === 'pointerdown' && !e.button) {
        const t = performance.timeOrigin + e.timeStamp;
        // the key of the chat pressed, held in memory for this window only (never in a record): a chat kept in a frame of
        // the board is shown without the page's act — the hub sees its frame come instead
        let key = row.getAttribute('data-chat-key') || '';
        for (let n = row, i = 0; n && i < 6 && !key; n = n.parentElement, i += 1) if (n.__boardRef && n.__boardRef.chatKey) key = String(n.__boardRef.chatKey);
        // a row of «All» in the sidebar (lex-flow.js): its own key, when it is a chat's (an order's names the order, a section's
        // no chat) — until 29.12.2026 it had none here, and a chat that came back alive from a press there was never recorded
        if (!key) { const p = row.closest('[data-flow-key]'); const k = p ? String(p.dataset.flowKey || '') : ''; if (/^__lex_(folder|standalone)__/.test(k)) key = k; }
        rowDown = { x: e.clientX, y: e.clientY };
        try { const h = isTop ? global.LexMotionWatch : hub(); if (h && h.speedStart) h.speedStart(t, key); } catch (_) { /* another origin */ }
      }
    }
  }
  const seen = new WeakSet();
  const first = new WeakSet();
  let ro = null;
  function watchParts() {
    if (off || typeof ResizeObserver !== 'function') return;
    if (!ro) {
      ro = new ResizeObserver((list) => {
        for (const e of list) {
          // the first call of an element is its size as it came, not a change
          if (!first.has(e.target)) { first.add(e.target); continue; }
          // the window resized or a border dragged: every part changes size by the user's hand, no window opens
          if (wholes.length && now() - wholes[wholes.length - 1] <= INPUT_QUIET_MS) continue;
          // the first seconds of the page (a new page taken by itself after a release: the Mac app reloads at once) — the page
          // being built is named apart from a part that changed size later (03.12.2026: every «resize:header» of the day came
          // 40–100 s after a release went live)
          open(`${now() < BOOT_MS ? 'boot' : 'resize'}:${partOf(e.target)}`);
        }
      });
    }
    const els = [];
    for (const sel of RESIZE_PARTS) document.querySelectorAll(sel).forEach((el) => els.push(el));
    const rows = document.querySelectorAll('#wc-thread .lex-answer-row');
    if (rows.length) els.push(rows[rows.length - 1]);
    for (const el of els) if (!seen.has(el)) { seen.add(el); ro.observe(el); }
  }

  // ── the speed of a press on a chat (the hub keeps the window; every frame hands it what it saw) ──
  const epoch = () => performance.timeOrigin + performance.now();
  let speed = null;            // hub: { t0, calls: [], inp, shown, chat, timer }
  const toHub = (what, x) => {
    if (off) return;
    try { const h = isTop ? global.LexMotionWatch : hub(); if (h && h.speedTake) h.speedTake(what, x); } catch (_) { /* another origin */ }
  };
  const speedOn = () => {
    if (isTop) return !!speed;
    try { const h = hub(); return !!(h && h.speedOn && h.speedOn()); } catch (_) { return false; }
  };
  // o (a click on a notification, wc-app.js notifyWatch): { action, chat (its kind), up (ms from the click to the window
  // up), word() → what the screen shows (a board of a space without the thing, something over the board …), find — false: no
  // frame of a chat to look for (the page says «shown» itself, speedTake) }.
  function speedStart(t, key, o) {
    if (off || !isTop) return;
    if (speed) speedClose();
    const x = o || {};
    speed = { t0: t, key: String(key || ''), calls: [], blocks: [], inp: 0, shown: null, held: null, chat: null, timer: setTimeout(() => speedClose('wait'), SPEED_MS + SPEED_GRACE_MS),
      action: x.action || 'open-chat', kind: x.chat || null, up: typeof x.up === 'number' ? x.up : null, words: null };
    if (key && x.find !== false) speedFind(speed, String(key));
    if (typeof x.word === 'function') speedWords(speed, x.word);
  }
  // What the screen showed on the way to the thing, frame by frame until it is shown: [{ word, t }] — one change from what
  // stood to the thing is two words; each word between is a layer seen on the way (09.12.2026).
  function speedWords(sp, word) {
    const say = () => { try { return String(word() || ''); } catch (_) { return ''; } };
    sp.words = [{ word: say(), t: now() }];
    const step = () => {
      if (speed !== sp) return;
      const w = say();
      const last = sp.words[sp.words.length - 1];
      if (w && w !== last.word && sp.words.length < 12) sp.words.push({ word: w, t: now() });
      if (sp.shown == null && sp.held == null && now() - sp.words[0].t < SHOWN_MAX_MS) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  // the hub: the frame of the board that holds the chat pressed is on the screen with its messages (a kept frame shown again,
  // or a new one painted) — the chat is shown, whichever comes first, this or the page's act «open-chat»
  function speedFind(sp, key) {
    const enc = encodeURIComponent(key);
    const holds = (src) => {
      const i = src.indexOf(enc);
      return i > 0 && /[=]/.test(src[i - 1]) && !/[A-Za-z0-9_]/.test(src[i + enc.length] || '');
    };
    const look = () => {
      if (speed !== sp || sp.shown != null || epoch() - sp.t0 > SHOWN_MAX_MS) return;
      for (const f of document.querySelectorAll('iframe')) {
        try {
          // (what stands in it: the address of a frame is of the first chat it was made for, or of none — one started ahead)
          const lw = f.contentWindow && f.contentWindow.LexMotionWatch;
          const stands = lw && lw.openKey ? lw.openKey() : '';
          if (stands ? stands !== key : !holds(f.getAttribute('src') || '')) continue;
          const r = f.getBoundingClientRect();
          if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= (global.innerHeight || 0)) continue;
          if (f.checkVisibility && !f.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
          const d = f.contentDocument;
          if (!d || !d.querySelector('#wc-turns .wc-turn')) continue;
          const w = f.contentWindow;
          // the frame still draws the chat it held before (its address is the tile's first chat): not this press's
          let open = null;
          try { open = w && w.LexMotionWatch && w.LexMotionWatch.openKey ? w.LexMotionWatch.openKey() : null; } catch (_) { open = null; }
          if (open && open !== key) continue;
          requestAnimationFrame(() => setTimeout(() => {
            let chat = '';
            try { chat = w && w.LexMotionWatch && w.LexMotionWatch.chatKind ? w.LexMotionWatch.chatKind() : ''; } catch (_) { chat = ''; }
            speedTake('shown', { t: epoch(), chat: chat || null, key, held: true });
          }, 0));
          return;
        } catch (_) { /* another origin */ }
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  }
  // The row pressed was carried and is let go now: the wait of the person begins here, and what the page did under the hand is
  // no part of it.
  function speedRelease(t) {
    const sp = speed;
    if (!sp || sp.action !== 'open-chat' || sp.shown != null || sp.held != null) return;
    Object.assign(sp, { t0: t, calls: [], blocks: [], inp: 0 });
    clearTimeout(sp.timer);
    sp.timer = setTimeout(() => speedClose('wait'), SPEED_MS + SPEED_GRACE_MS);
  }
  // The press that opens the chat `key` now, wherever in the tab it was made (the panel, the list, another tile): its moment
  // by the clock of this frame (performance.now()), or null — no press of a row in the last SHOWN_MAX_MS, or of another chat.
  function pressAt(key) {
    if (off) return null;
    let p = null;
    try { const h = isTop ? global.LexMotionWatch : hub(); p = h && h.speedPress ? h.speedPress(String(key || '')) : null; } catch (_) { p = null; }
    return p == null ? null : p - performance.timeOrigin;
  }
  function speedPress(key) {
    if (!speed || (speed.key && key && speed.key !== key) || epoch() - speed.t0 > SHOWN_MAX_MS) return null;
    speed.told = true;   // the page writes this opening itself (LexBusy.speed, open_chat)
    return speed.t0;
  }
  function speedTake(what, x) {
    const sp = speed;
    if (!sp || !x) return;
    if (what === 'call' && x.start >= sp.t0 - 5 && x.start <= sp.t0 + SPEED_MS) sp.calls.push(x.name);
    else if (what === 'event' && x.start + x.dur >= sp.t0 - 5 && x.start <= sp.t0 + SPEED_MS) sp.inp = Math.max(sp.inp, Math.round(x.dur));
    else if (what === 'block' && x.start + x.dur >= sp.t0 && x.start <= sp.t0 + SPEED_MS) sp.blocks.push(x);
    else if (what === 'shown' && x.t >= sp.t0) {
      // another chat drawn (a tile read again by a signal) is not the press's
      if (sp.key && x.key && x.key !== sp.key) return;
      // a press with no key of a chat (a row of a section): only a chat opened, not one read again where it stood
      if (!sp.key && x.again) return;
      if (x.held) { if (sp.held == null && sp.shown == null) { sp.held = x.t; sp.chat = x.chat || null; } return; }
      // the answer to the press, not a message that came a moment later and drew the feed again
      if (sp.held != null && x.t - sp.held > FRESH_MS) return;
      if (sp.shown == null && x.t - sp.t0 <= SHOWN_MAX_MS) { sp.shown = x.t; sp.chat = x.chat || sp.chat || null; }
    }
  }
  function speedClose(more) {
    const sp = speed;
    if (!sp) return;
    clearTimeout(sp.timer);
    // not shown yet, and the press goes on: the rest of the time a chat may take
    const left = sp.t0 + SHOWN_MAX_MS - epoch();
    if (more === 'wait' && sp.shown == null && sp.held == null && left > 0) { sp.timer = setTimeout(speedClose, left + 50); return; }
    speed = null;
    const by = new Map();
    for (const n of sp.calls) by.set(n, (by.get(n) || 0) + 1);
    let top = ''; let topN = 0; let repeats = 0;
    for (const [n, k] of by) { repeats += k - 1; if (k > topN) { top = n; topN = k; } }
    // the answer of the server drew the feed again — that moment; else the drawing from what the device held
    const at = sp.shown != null ? sp.shown : sp.held;
    const ms = at == null || at - sp.t0 > SHOWN_MAX_MS ? -1 : Math.round(at - sp.t0);
    // never shown, and it was no press of a chat: apart
    const other = sp.action === 'open-chat' && ms < 0 && (!sp.key || !sp.click);
    // a chat kept on the board and shown again: the page began no act for it
    if (sp.action === 'open-chat' && ms >= 0 && !sp.told && sp.held != null && global.LexBusy && global.LexBusy.speed && global.LexBusy.speed.note) {
      global.LexBusy.speed.note('open_chat', { visible: sp.held - sp.t0, fresh: sp.shown == null ? null : sp.shown - sp.t0, detail: { why: 'kept on the board', by: 'press' } });
    }
    const row = { kind: 'speed', action: other ? 'open-row' : sp.action, ms, inp: sp.inp, calls: sp.calls.length, repeats,
      seen: by.get('lex_chat_seen') || 0, layout: by.get('lex_home_layout_put') || 0, today: by.get('today') || 0,
      top: topN > 1 ? top : '', topN: topN > 1 ? topN : 0,
      surface: surface(), engine: engine(), chat: sp.kind || sp.chat || chatKind(), version: version(), width: Math.round(global.innerWidth || 0), frame: 'page', n: 1 };
    // what held the main thread between the press and the chat shown (Long Animation Frames of every frame of the tab):
    // a record of its own, the same door — ms: the longest frame, inp: all the long frames together, calls: how many,
    // top/topN: the script that took the most of the longest one («function:file», its ms). Names of Lex's own code only.
    const until = at != null ? at : sp.t0 + SPEED_MS;
    const held = sp.blocks.filter((b) => b.start <= until);
    const rows = [row];
    // a click on a notification: the window up (its own record: ms from the click), and each layer the screen showed between
    // what stood and the thing — a record of jumps «open-notification · layer:<what> · rerender», px — how long it stood
    if (sp.up != null) rows.push(Object.assign({}, row, { action: `${sp.action}-up`, ms: Math.max(0, Math.round(sp.up)), inp: 0, calls: 0, repeats: 0, seen: 0, layout: 0, today: 0, top: '', topN: 0 }));
    if (sp.words && sp.words.length > 2) {
      const ws = sp.words;
      for (let i = 1; i < ws.length - 1; i += 1) {
        const what = String(ws[i].word).split(':')[0].replace(/[^a-z-]/g, '') || 'screen';
        rows.push({ kind: 'rerender', action: sp.action, sel: `layer:${what}`, px: Math.round(ws[i + 1].t - ws[i].t), n: 1,
          surface: row.surface, engine: row.engine, chat: row.chat, version: row.version, width: row.width, frame: 'page' });
      }
    }
    if (held.length) {
      const worst = held.reduce((m, b) => (b.dur > m.dur ? b : m), held[0]);
      rows.push({ kind: 'speed', action: 'open-chat-block', ms: Math.round(worst.dur), inp: Math.round(held.reduce((n, b) => n + b.dur, 0)), calls: held.length, repeats: 0,
        seen: 0, layout: 0, today: 0, top: worst.fn || '', topN: worst.fn ? Math.min(1000, Math.round(worst.fnMs)) : 0,
        surface: row.surface, engine: row.engine, chat: row.chat, version: row.version, width: row.width, frame: 'page', n: 1 });
    }
    for (const r of rows) { mine.push(r); if (mine.length > 500) mine.shift(); }
    if (!stand.keep) take(rows);
  }
  // this frame laid the feed of a chat (wc-app.js): the frame that drew it is over — the chat is on the screen.
  // how.held — from what the device held (a copy, a chat read ahead); how.again — read again where it stood
  function painted(key, how) {
    if (off || !speedOn()) return;
    const h = how || {};
    const k = String(key || '');
    requestAnimationFrame(() => setTimeout(() => toHub('shown', { t: epoch(), chat: chatKind(), key: k, held: !!h.held, again: !!h.again }), 0));
  }
  function openKey() {
    try { return deps && deps.key ? String(deps.key() || '') : ''; } catch (_) { return ''; }
  }
  function watchSpeed() {
    if (typeof PerformanceObserver !== 'function') return;
    const types = PerformanceObserver.supportedEntryTypes || [];
    try {
      if (types.includes('resource')) {
        new PerformanceObserver((list) => {
          if (!speedOn()) return;
          for (const e of list.getEntries()) {
            if (e.initiatorType !== 'fetch' && e.initiatorType !== 'xmlhttprequest' && e.initiatorType !== 'beacon') continue;
            const m = CALL.exec(e.name);
            if (m) toHub('call', { name: m[1], start: performance.timeOrigin + e.startTime });
          }
        }).observe({ type: 'resource', buffered: false });
      }
      if (types.includes('event')) {
        new PerformanceObserver((list) => {
          if (!speedOn()) return;
          for (const e of list.getEntries()) if (e.interactionId) toHub('event', { start: performance.timeOrigin + e.startTime, dur: e.duration });
        }).observe({ type: 'event', durationThreshold: 16, buffered: false });
      }
      if (types.includes('long-animation-frame')) {
        // «function:file» of Lex's own code, in the letters the server takes (a-z 0-9 _ : -)
        const nameOf = (x) => `${String(x.sourceFunctionName || String(x.invoker || '').replace(/^.*[/]/, '') || 'script')}:${String(x.sourceURL || '').replace(/^.*[/]/, '').replace(/[?#].*$/, '').replace(/[.]js$/, '')}`
          .toLowerCase().replace(/[^a-z0-9_:-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
        new PerformanceObserver((list) => {
          if (!speedOn()) return;
          for (const e of list.getEntries()) {
            const top = (e.scripts || []).reduce((m, x) => (!m || x.duration > m.duration ? x : m), null);
            toHub('block', { start: performance.timeOrigin + e.startTime, dur: e.duration, fn: top ? nameOf(top) : '', fnMs: top ? top.duration : 0 });
          }
        }).observe({ type: 'long-animation-frame', buffered: false });
      }
    } catch (_) { /* an engine without them: no speed */ }
  }

  // ── the hub: the queue, the switch, the sending ──
  let speedSeq = 0;
  function idOf(r) { return r.kind === 'speed' ? `speed|${(speedSeq += 1)}` : [r.kind, r.action, r.sel, r.surface, r.engine, r.chat, r.version].join('|'); }
  function take(rows) {
    if (off) return;
    for (const r of rows) {
      if (r.kind === 'speed') {
        if (sentSpeed >= sessionMax || speedQueue.size >= SPEED_QUEUE_MAX) continue;
        speedQueue.set(idOf(r), Object.assign({}, r));
        sentSpeed += 1;
        continue;
      }
      if (sent >= sessionMax) continue;
      const id = idOf(r);
      const q = queue.get(id);
      if (q) { q.n += r.n || 1; q.px = Math.max(q.px, r.px); q.width = r.width; continue; }
      if (queue.size >= QUEUE_MAX) continue;
      queue.set(id, Object.assign({}, r));
      sent += 1;
    }
    if ((queue.size || speedQueue.size) && !flushTimer) flushTimer = setTimeout(() => { flushTimer = 0; flush(false); }, FLUSH_MS);
  }
  let flying = false;
  async function flush(keepalive) {
    if ((!queue.size && !speedQueue.size) || flying || !deps || !deps.send) return;
    // the jumps first, the records of speed in the room left
    const ids = [...queue.keys()].slice(0, BATCH_MAX);
    const sids = [...speedQueue.keys()].slice(0, BATCH_MAX - ids.length);
    const rows = ids.map((id) => queue.get(id)).concat(sids.map((id) => speedQueue.get(id))).map(({ frame, ...r }) => r);
    flying = true;
    try {
      const a = await deps.send(rows, { keepalive: !!keepalive });
      ids.forEach((id) => queue.delete(id));
      sids.forEach((id) => speedQueue.delete(id));
      heard(a);
    } catch (_) { /* no answer: they wait for the next time (at most QUEUE_MAX, SPEED_QUEUE_MAX) */ } finally { flying = false; }
    if ((queue.size || speedQueue.size) && !flushTimer) flushTimer = setTimeout(() => { flushTimer = 0; flush(false); }, FLUSH_MS);
  }
  function heard(a) {
    if (!a || typeof a !== 'object' || typeof a.on !== 'boolean') return;
    if (Number.isFinite(a.session_max)) sessionMax = a.session_max;
    store({ on: a.on, at: Date.now() });
    if (!a.on) stop('switched off on the server');
  }
  function ask() {
    const s = stored();
    if (s && s.on === true && Date.now() - (s.at || 0) < ASK_TTL_MS) return;
    if (!deps || !deps.send) return;
    Promise.resolve().then(() => deps.send([], { keepalive: false })).then(heard, () => {});
  }

  function stop(why) {
    off = true;
    clearTimeout(timer);
    if (rec && win) { try { rec.stop(); } catch (_) { /* gone */ } }
    win = null;
    if (ro) { ro.disconnect(); ro = null; }
    if (speed) { clearTimeout(speed.timer); speed = null; }
    queue.clear();
    speedQueue.clear();
    return why || 'off';
  }

  if (!off) {
    global.addEventListener('resize', onWhole, { passive: true });
    for (const t of ['pointerdown', 'pointermove', 'pointerup', 'click', 'keydown', 'input', 'wheel', 'touchstart', 'touchmove']) {
      document.addEventListener(t, onInput, { capture: true, passive: true });
    }
    watchSpeed();
    const boot = () => watchParts();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
    if (isTop) {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(true); });
      global.addEventListener('pagehide', () => flush(true));
    }
  }

  global.LexMotionWatch = {
    hub: isTop,
    configure(d) { deps = Object.assign({}, deps || {}, d || {}); if (isTop && !off && !stand.keep) ask(); return !off; },
    act(name) { spread(String(name || 'act')); },
    painted,
    pressAt,
    openKey,
    // a change of the whole page the user commanded where this frame does not see the input (a tile put on the whole board
    // or back — a double click, Escape or «‹» inside a chat's own frame): as a resize of the window, nothing moves by itself
    whole() {
      let frames = [];
      try { frames = [global.top].concat(Array.from(global.top.frames || [])); } catch (_) { frames = [global]; }
      for (const f of frames) { try { if (f === global) onWhole(); else if (f.LexMotionWatch && f.LexMotionWatch.wholeHere) f.LexMotionWatch.wholeHere(); } catch (_) { /* another origin */ } }
    },
    wholeHere() { onWhole(); },
    openHere(name, prime) { open(String(name || 'act'), prime); },
    take,
    speedStart,
    speedRelease,
    speedTake,
    speedPress,
    speedClick() { if (speed) speed.click = true; },
    speedOn: () => !!speed,
    chatKind: () => chatKind(),
    // the checks: close the speed window now
    speedSettle() { if (speed) speedClose(); return mine.filter((r) => r.kind === 'speed').length; },
    isOff: () => off,
    off: stop,
    records: () => mine.slice(),
    pending: () => [...queue.values(), ...speedQueue.values()],
    cost: () => Object.assign({ perFrameMs: cost.frames ? Math.round((cost.ms / cost.frames) * 1000) / 1000 : 0 }, cost),
    flush: () => flush(false),
    // the checks: close an open window now (the stand stops its own recording at the same moment)
    settle() { if (win) { win.until = 0; close(); } return mine.length; },
    reset() { mine.length = 0; cost.windows = 0; cost.frames = 0; cost.ms = 0; cost.maxMs = 0; cost.primeMs = 0; if (rec) rec.resetCost(); return true; },
    get on() { return !off; },
  };
}(typeof window !== 'undefined' ? window : globalThis));
