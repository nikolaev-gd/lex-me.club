// lex-busy.js — the press and the wait, the same on every surface (STANDARD.md, В7.74).
//
// Gennady 23.11.2026: «if something lags, nothing shows; I press the microphone and cannot see that it is
// starting». The system of loading he approved 27.11.2026 changed the numbers and took the line at the top of the
// window away everywhere: it was what drew the stripes over a screen that had already stood from the copy.
//
//   1. THE PRESS IS SEEN IN THE NEXT FRAME. Every pressable thing of Lex dims under the finger or the cursor
//      (`is-lex-pressed`, lex-busy.css) — a button, a row of a list, an item of a menu, whatever its own style
//      does or forgets. A touch waits 60 ms first: a finger that starts a scroll is not a press.
//   2. A BUTTON THAT WAITS FOR THE SERVER LONGER THAN 500 ms SHOWS THE RING in place of its words, the same width,
//      and takes no second press; the other buttons of its row go 0.5 and take no press. A shown ring stays 200 ms
//      at least; done well — a tick for 1 s, then the words again.
//   3. A WIDE THING THAT WAITS (a row of a list, an item of a closed menu, anything gone from the screen) SHOWS
//      NOTHING: the screen it opens is the answer. The word of the head is never the time of a request (12.12.2026, as
//      Telegram, Element, Signal and NN/g do: a word for the whole screen over one slow request is a lie about the
//      connection). It tells the state of the connection only (Gennady, 14.12.2026: a calm glass pill, «Updating…» gone):
//      «No internet» (the device has no network; a mark that does not turn), «Connecting…» (the server of Lex does not
//      answer; a small ring). The catch-up after a reconnect says nothing — the screens stand from the copy; a request
//      begun before the window was hidden is no news of the connection when it fails after it is seen again. A state shorter than GRACE_MS (3 s, Gennady's decision of 12.12.2026: «если связи нет дольше 3–5
//      секунд»; Stream Chat waits 5 s) shows nothing — a blip of Wi-Fi and the reconnect of a window seen again are not
//      news; a word shown stays MIN_WORD_MS (1.5 s) at least, so late answers mixed with timeouts do not make it blink;
//      the time the window was hidden does not count (14.12.2026: the grace starts when it is seen again); «Connecting…»
//      and «Updating…» say nothing on the first connection after the launch (Mattermost's initialAppSession) — the screen
//      stood from the copy, the first answer is no reconnect.
//      The place of the pill is the one of the window (#wc-wait, wordPlace below), over the top of the window.
//   4. AN UPDATE AFTER THE COPY IS NEVER A WAIT. A screen that stood from the copy on the device (lex-reads.js,
//      twice) calls settle(): the press's waits end there, and the request that updates the screen behind it is
//      no wait of the press any more.
//
// What waits is known two ways:
//   - by itself: a request to the server of Lex (`fetch` of /rest/v1/, /functions/v1/, /storage/v1/ on the page
//     and in the Mac app; `chrome.runtime.sendMessage` in the extension) started within 0.4 s of a press belongs
//     to that press. Streams of answers, voice, dictation and the heartbeats are not a wait of a press
//     (QUIET_URL, QUIET_TYPE), and the message box keeps its own states (AUTO_OFF): its arrow turns into Stop,
//     and a ring there would lock Stop;
//   - by name: LexBusy.track(el, promise) / LexBusy.start(el) → stop() for a wait that is not a request (the
//     microphone opening, a route asked of the catalog).
//
// Loaded by the page (webchat/index.html, the first script: it must wrap fetch before anybody keeps a copy of
// it), and by the extension (lex-surface-deps.js right after lex-debug.js; manifest.json both blocks). In the
// extension it runs in pages that are not Lex (YouTube and every site): it touches only the panel of Lex there
// (LEX_SEL), never a button of the site. The iPhone has the same rules in Parts/Busy.swift and Parts/Loading.swift.
(function (global) {
  'use strict';
  if (global.LexBusy || typeof document === 'undefined') return;

  const DELAY_MS = 500;      // a wait shorter than this shows nothing on a button
  const MIN_SHOW_MS = 200;   // a shown ring stays at least this long
  const GRACE_MS = 3000;     // a state of the connection shorter than this shows no word (decision of 12.12.2026: 3–5 s)
  const MIN_WORD_MS = 1500;  // a word shown stays at least this long, so it can be read and does not blink
  const DONE_MS = 1000;      // the tick of a button done well
  const ARM_MS = 400;        // a request started this soon after a press belongs to it
  const SETTLE_MS = 1500;    // settle() ends the waits of a press this young — the copy stood for it
  const AUTO_CAP_MS = 20000; // a wait found by itself is never shown longer than this
  const TOUCH_MS = 60;       // a finger dims the thing after this, a scroll cancels first
  const PRESSED_MIN_MS = 100;
  const WIDE_PX = 200;       // wider than this — a row: its wait shows nothing until the word
  // The mark of «No internet»: Wi-Fi struck through, 12, in the colour of the words (currentColor).
  const OFFLINE_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" '
    + 'stroke-linecap="round"><path d="M2 8.8a15 15 0 0 1 20 0M5.2 12.4a10 10 0 0 1 13.6 0M8.6 15.9a5 5 0 0 1 6.8 0"/>'
    + '<circle cx="12" cy="19.4" r="1" fill="currentColor" stroke="none"/><path d="M3.5 3.5l17 17"/></svg>';
  const WORDS = Object.freeze({ connecting: 'Connecting…', offline: 'No internet' });

  // The panel of Lex inside a page of another site; on the page of Lex everything is Lex (configure).
  const LEX_SEL = '[data-lex-busy-host], .ytvocab-popup, .ytvocab-chat-surface, [class^="lex-"], [class*=" lex-"]';
  const CONTROL_SEL = 'button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], '
    + '[role="tab"], [role="option"], [role="switch"], [role="link"], a[href], summary, .lex-press';
  const TYPING_SEL = 'input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]), '
    + 'textarea, select, [contenteditable=""], [contenteditable="true"]';
  // Their own states: the message box (the arrow becomes Stop), the dictation bar, the voice screen.
  const AUTO_OFF = '[data-lex-busy="off"], .wc-composer, .ytvocab-chat-input-wrapper, .lex-dictation-bar, .wc-voice-screen';
  const LEX_URL = /\/(rest|functions|storage)\/v1\//;
  const QUIET_URL = /\/functions\/v1\/(llm-proxy|voice-|dictation|transcribe|realtime)|lex_chat_presence|lex_missed_summary|lex_changes_since|lex_speed_report|lex_motion_report/;
  const QUIET_TYPE = /^(CHAT_MESSAGE|STOP_STREAM|LEX_CHAT_PRESENCE|LEX_DIRECT_VOICE|LEX_VOICE|VOICE_|DICTATION|LEX_DICTATION|LEX_TRANSCRIBE|TRANSCRIBE|GET_|LEX_HAS_VALID_TOKEN|LEX_OP_STATE|LEX_LOG|LOG_)/;

  // 'all' — the page of Lex, where everything is Lex (`data-scope="all"` on its script tag); 'lex' — the panel of
  // Lex inside another site.
  let scope = (document.currentScript && document.currentScript.dataset && document.currentScript.dataset.scope === 'all')
    ? 'all' : 'lex';
  const now = () => (global.performance && performance.now) ? performance.now() : Date.now();

  function inScope(el) { return scope === 'all' || !!(el && el.closest && el.closest(LEX_SEL)); }
  function isDisabled(el) {
    return !!(el.disabled || el.getAttribute('aria-disabled') === 'true' || (el.closest && el.closest('[inert]')));
  }
  // The pressable thing under a press: a control by its tag or role; a row drawn as a div — by its cursor.
  function controlOf(target) {
    let el = target && (target.nodeType === 1 ? target : target.parentElement);
    if (!el || !el.closest) return null;
    if (el.closest(TYPING_SEL)) return null;
    const c = el.closest(CONTROL_SEL);
    if (c) return isDisabled(c) ? null : c;
    for (let n = el, i = 0; n && n !== document.body && n !== document.documentElement && i < 6; n = n.parentElement, i++) {
      let cur = '';
      try { cur = getComputedStyle(n).cursor; } catch (_) { return null; }
      if (cur === 'pointer') return isDisabled(n) ? null : n;
    }
    return null;
  }
  function isWide(el) {
    const r = el.getBoundingClientRect();
    return r.width > WIDE_PX;
  }
  function isShown(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // ── 1. The press ─────────────────────────────────────────────────────────
  let pressedEl = null;
  let pressedAt = 0;
  let touchTimer = null;
  function pressOn(c, wide) {
    pressedEl = c;
    pressedAt = now();
    c.classList.add('is-lex-pressed');
    if (wide) c.classList.add('is-lex-wide');
  }
  function release() {
    if (touchTimer) { clearTimeout(touchTimer); touchTimer = null; }
    const c = pressedEl;
    if (!c) return;
    pressedEl = null;
    const off = () => c.classList.remove('is-lex-pressed', 'is-lex-wide');
    const left = PRESSED_MIN_MS - (now() - pressedAt);
    if (left > 0) setTimeout(off, left); else off();
  }
  function onDown(e) {
    if (e.button) return; // the main button and touches only
    release();
    const c = controlOf(e.target);
    if (!c || !inScope(c)) return;
    const wide = isWide(c);
    if (e.pointerType === 'touch') {
      touchTimer = setTimeout(() => { touchTimer = null; pressOn(c, wide); }, TOUCH_MS);
    } else {
      pressOn(c, wide);
    }
  }

  // ── 2. The word of the head ──────────────────────────────────────────────
  // The state of the connection picks the word, never the time of a request: no network on the device — «Waiting for
  // network…» (it stands while there is none); a request to the server of Lex failed on the way (no answer at all) —
  // «Connecting…» until one answers; a catch-up after a reconnect runs (catchUp()) — «Updating…». The state must last
  // GRACE_MS before its word shows; a shown word stays MIN_WORD_MS. Until the first answer of the server after the
  // launch, only «Waiting for network…» may show. slow() is the wait of a screen with no copy (lex-skeleton.js): it is
  // counted, and puts no word up any more.
  let slowCount = 0;
  let offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  let unreachable = false;
  let hiddenAt = 0;           // when the window was hidden last: a request begun before it says nothing of the connection
  let connected = false;      // the server of Lex answered once since the launch
  const listeners = new Set();
  const places = [];   // { el, when } — the last one whose when() holds shows the word
  let lastWord = null;        // the word on the screen
  let shownAt = 0;
  let graceTimer = null;
  let holdTimer = null;

  // The word the state asks for now (before the grace and the hold).
  function wanted() {
    if (offline) return WORDS.offline;
    if (!connected) return null;
    if (unreachable) return WORDS.connecting;
    return null;
  }
  function word() { return lastWord; }
  function paintPlaces(w) {
    let taken = false;
    // A place with when() (a section with its own bar) goes before the place of the whole window; the latest first.
    const order = places.filter((p) => p.when).reverse().concat(places.filter((p) => !p.when).reverse());
    for (const p of order) {
      let mine = false;
      if (!taken && w && p.el.isConnected) {
        try { mine = !p.when || !!p.when(); } catch (_) { mine = false; }
      }
      if (mine) taken = true;
      const text = mine ? w : '';
      if (p.el.dataset.lexWord === text) continue;
      p.el.dataset.lexWord = text;
      p.el.textContent = '';
      p.el.hidden = !text;
      if (text) {
        // The pill: a small ring while it connects, a mark that does not turn while there is no network.
        let mark;
        if (text === WORDS.offline) {
          mark = document.createElement('span');
          mark.className = 'lex-busy-offline';
          mark.innerHTML = OFFLINE_SVG;
        } else {
          mark = document.createElement('span');
          mark.className = 'lex-busy-ring is-inline';
        }
        mark.setAttribute('aria-hidden', 'true');
        const t = document.createElement('span');
        t.className = 'lex-busy-word-text';
        t.textContent = text;
        p.el.append(mark, t);
      }
    }
  }
  function show(w) {
    paintPlaces(w);
    if (w === lastWord) return;
    if (w && !lastWord) shownAt = now();
    lastWord = w;
    document.documentElement.classList.toggle('is-lex-word', !!w);
    for (const fn of listeners) { try { fn(w); } catch (_) { /* a listener's own trouble */ } }
  }
  function hiddenNow() { return typeof document !== 'undefined' && document.visibilityState === 'hidden'; }
  function changed() {
    // A hidden window shows no word and counts no grace: seen again, the state of then waits its whole grace.
    if (hiddenNow()) {
      hiddenAt = now();
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      if (lastWord) show(null);
      return;
    }
    const w = wanted();
    if (w === lastWord) {
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      paintPlaces(w);
      return;
    }
    if (!w) {
      // The state is over: the word goes, after MIN_WORD_MS on the screen.
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
      if (holdTimer) return;
      const left = MIN_WORD_MS - (now() - shownAt);
      if (left > 0) holdTimer = setTimeout(() => { holdTimer = null; show(wanted()); }, left);
      else show(null);
      return;
    }
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
    // A word is up already: another state of the connection takes its place at once. None is up: the state waits its
    // grace first (a blip of the network shows nothing).
    if (lastWord) { show(w); return; }
    if (graceTimer) return;
    graceTimer = setTimeout(() => { graceTimer = null; const v = wanted(); if (v) show(v); }, GRACE_MS);
  }
  function slow() {
    let done = false;
    slowCount++;
    return function stop() {
      if (done) return;
      done = true;
      slowCount--;
    };
  }
  // A catch-up after a reconnect: silent since 14.12.2026 (the screens stand from the copy and change in place, no
  // «Updating…»). Kept as a door for its callers. → stop().
  function catchUp() {
    return function stop() {};
  }
  // The line of waiting of the head: el is filled with the ring 14 and the word, and hidden without it. when() —
  // whether this place stands for the screen now (a section with its own bar): the latest place whose when() holds
  // wins, a place without when() (the bar of the window) takes the word otherwise.
  function wordPlace(el, when) {
    if (!el) return () => {};
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.classList.add('lex-busy-word');
    const p = { el, when: typeof when === 'function' ? when : null };
    places.push(p);
    el.dataset.lexWord = '';
    el.hidden = true;
    paintPlaces(lastWord);
    return () => { const i = places.indexOf(p); if (i >= 0) places.splice(i, 1); paintPlaces(lastWord); };
  }
  function setUnreachable(on) {
    if (!on && !connected) { connected = true; changed(); }
    if (unreachable === on) return;
    unreachable = on;
    changed();
  }
  function onNet() {
    offline = navigator.onLine === false;
    if (!offline) unreachable = false;
    changed();
  }

  // ── 3. The wait ──────────────────────────────────────────────────────────
  const ringCount = new WeakMap(); // element → how many waits show their ring on it
  let armed = null;                // { el, at, waits: Set of stop() }
  let lastPress = null;            // the same record, kept after the arming window for settle()
  let quietDepth = 0;
  let lexInFlight = 0;             // the requests to the server of Lex on their way now (streams and quiet calls apart)

  // The other buttons of the row of a waiting button go 0.5 and take no press.
  function rowOf(el) {
    const p = el.parentElement;
    if (!p) return [];
    return Array.from(p.children).filter((n) => n !== el && n.matches && n.matches('button, [role="button"]'));
  }
  function ringOn(el) {
    const n = (ringCount.get(el) || 0) + 1;
    ringCount.set(el, n);
    if (n > 1) return;
    let pos = '';
    try { pos = getComputedStyle(el).position; } catch (_) { /* gone */ }
    if (pos === 'static' || pos === '') { el.style.position = 'relative'; el.dataset.lexBusyPos = '1'; }
    el.querySelectorAll(':scope > .lex-busy-tick').forEach((r) => r.remove());
    el.classList.remove('is-lex-done');
    const ring = document.createElement('span');
    ring.className = 'lex-busy-ring';
    ring.setAttribute('aria-hidden', 'true');
    el.append(ring);
    el.classList.add('is-lex-busy');
    el.setAttribute('aria-busy', 'true');
    if (!el.dataset.lexBusyPass) for (const b of rowOf(el)) b.classList.add('is-lex-row-wait');
  }
  function ringOff(el, ok) {
    const n = (ringCount.get(el) || 0) - 1;
    if (n > 0) { ringCount.set(el, n); return; }
    ringCount.delete(el);
    el.classList.remove('is-lex-busy');
    el.removeAttribute('aria-busy');
    el.querySelectorAll(':scope > .lex-busy-ring').forEach((r) => r.remove());
    for (const b of rowOf(el)) b.classList.remove('is-lex-row-wait');
    const back = () => { if (el.dataset.lexBusyPos && !ringCount.get(el)) { el.style.position = ''; delete el.dataset.lexBusyPos; } };
    if (!ok || !el.isConnected) { back(); return; }
    // Done well: a tick for 1 s in place of the words, then the words again.
    const tick = document.createElement('span');
    tick.className = 'lex-busy-tick';
    tick.setAttribute('aria-hidden', 'true');
    el.append(tick);
    el.classList.add('is-lex-done');
    setTimeout(() => {
      if (ringCount.get(el)) return;
      tick.remove();
      el.classList.remove('is-lex-done');
      back();
    }, DONE_MS);
  }

  // One wait. A small control on the screen shows the ring after DELAY_MS; anything else (wide, gone, no element)
  // shows nothing: the word of the head is the connection's, never a request's (rule 3).
  // opts: { block: false — the control keeps taking presses (and gets no tick); cap: ms }.
  // stop(ok) — ok true: done well, the tick shows where the ring stood.
  function start(target, opts) {
    const o = opts || {};
    const el = (target && target.nodeType === 1) ? target : null;
    let done = false;
    let shown = null; // 'ring'
    let shownAt = 0;
    const show = () => {
      if (done) return;
      if (el && isShown(el) && !isWide(el)) {
        shown = 'ring';
        shownAt = now();
        if (o.block === false) el.dataset.lexBusyPass = '1';
        ringOn(el);
      }
    };
    const timer = setTimeout(show, DELAY_MS);
    const capTimer = o.cap ? setTimeout(() => stop(), o.cap) : null;
    function stop(ok) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (capTimer) clearTimeout(capTimer);
      if (shown !== 'ring') return;
      const tick = ok === true && o.block !== false;
      const off = () => { ringOff(el, tick); if (!ringCount.get(el)) delete el.dataset.lexBusyPass; };
      const left = MIN_SHOW_MS - (now() - shownAt);
      if (left > 0) setTimeout(off, left); else off();
    }
    return stop;
  }
  const answeredWell = (v) => !(v && typeof v === 'object' && (v.ok === false || v.error));
  function track(target, promise, opts) {
    const stop = start(target, opts);
    Promise.resolve(promise).then((v) => stop(answeredWell(v)), () => stop(false));
    return promise;
  }

  // The press that a request started now belongs to, if any.
  function pressOfNow() {
    if (quietDepth > 0 || !armed) return null;
    if (now() - armed.at > ARM_MS) { armed = null; return null; }
    return armed;
  }
  function onClick(e) {
    const c = controlOf(e.target);
    if (!c || !inScope(c)) return;
    // A control that shows its ring takes no second press: the first one is still being done; nor do the other
    // buttons of its row.
    if ((c.classList.contains('is-lex-busy') && !c.dataset.lexBusyPass) || c.classList.contains('is-lex-row-wait')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    // The screen may change under the word: its place goes where the screen now has it.
    if (lastWord) [60, 600].forEach((ms) => setTimeout(() => paintPlaces(lastWord), ms));
    if (c.closest(AUTO_OFF)) { armed = null; return; }
    armed = { el: c, at: now(), waits: new Set() };
    lastPress = armed;
  }
  // A wait found by itself, kept with its press so that settle() can end it.
  function pressWait(press, promise) {
    const stop = start(press.el, { cap: AUTO_CAP_MS });
    press.waits.add(stop);
    const end = (ok) => { press.waits.delete(stop); stop(ok); };
    Promise.resolve(promise).then((v) => end(answeredWell(v)), () => end(false));
    return stop;
  }

  // The screen stood from the copy on the device: what the press waited for is on the screen. Its waits end now,
  // and the requests that update the screen behind it are no wait of it (rule 4).
  function settle() {
    const p = lastPress;
    armed = null;
    if (!p || now() - p.at > SETTLE_MS) return;
    for (const stop of Array.from(p.waits)) stop(false);
    p.waits.clear();
  }

  // ── 4. The recorder of speed (12.12.2026) ────────────────────────────────
  // Every request of the page and the Mac app to the server of Lex goes through wrapFetch: each gets an id of its own
  // (the header X-Request-Id where the gateway lets it through — /rest/v1 and /storage/v1; the edge functions answer
  // their own preflight with a fixed list, so there the id stays on this side), and is timed: total by Resource Timing
  // (by the wall clock where there is none), the time to the headers, the server's own time from Server-Timing, the
  // status and the bytes, the network of the device, whether a person's input came 0.8 s before it (tap) and the screen.
  // Key actions (act()) are timed the same way: from the press until it is visible, and until it is fresh from the
  // server. The rows wait in memory and go in ONE call a minute, and when the window hides or closes (a keepalive
  // fetch), to lex_speed_report (p_rows jsonb). The call is quiet: no wait of a press, not recorded itself. Not sent —
  // the rows are kept in localStorage (at most KEEP_MAX) and go with the next call; the screen never waits for them.
  // On in the page of lex-me.club and in the Mac app only (not the extension, not the stand: `__lexSpeed = { on: true }`
  // turns it on there, `{ keep: true }` keeps the rows and sends nothing, `{ off: true }` turns it off).
  //   LexBusy.speed.configure({ send(rows, { keepalive }) → Promise, screen() → name })   the page's wiring (wc-app.js)
  //   LexBusy.speed.act(name, { at? }) → { visible(), fresh(ok, detail), fail(detail) }    a key action
  //   LexBusy.speed.rows()   the rows waiting (for the checks)
  //   LexBusy.fault(place, err, code)   a failure a catch kept quiet: its place and kind, below
  const SPEED_FLUSH_MS = 60000;
  const SPEED_TAP_MS = 800;
  const SPEED_ROWS_MAX = 400;     // rows of one call
  const SPEED_KEEP_MAX = 600;     // rows kept on the device while the call does not go
  const SPEED_ACT_MAX_MS = 30000; // an action not fresh by then is closed as it is
  const SPEED_STORE = 'lexSpeedRows';
  const SPEED_QUIET = /lex_speed_report|lex_motion_report/;
  const HEADER_OK = /\/(rest|storage)\/v1\//;
  const speedCfg = (() => { try { return global.__lexSpeed || null; } catch (_) { return null; } })();
  let lastInputAt = -1e9;
  const speed = (() => {
    let shellPlat = '';
    try { const sh = global.__lexShell || (global.top && global.top.__lexShell); shellPlat = (sh && sh.platform) || ''; } catch (_) { /* another origin */ }
    const host = (global.location && global.location.hostname) || '';
    let surface = shellPlat === 'macos' ? 'mac' : (shellPlat ? null : (/(^|\.)lex-me\.club$/.test(host) ? 'web' : null));
    if (speedCfg && speedCfg.on && !surface) surface = shellPlat === 'macos' ? 'mac' : 'web';
    if (speedCfg && speedCfg.off) surface = null;
    try { if (global.__lexMotionWatch && global.__lexMotionWatch.off && !(speedCfg && speedCfg.on)) surface = null; } catch (_) { /* none */ }
    return { on: !!surface && scope === 'all', surface };
  })();
  // A frame of a tile hands its rows to the window's top (one call a minute for the whole window).
  const speedHub = (() => {
    try { if (global.top && global.top !== global && global.top.LexBusy && global.top.LexBusy.speed) return global.top.LexBusy.speed; } catch (_) { /* another origin */ }
    return null;
  })();
  let speedDeps = null;
  let speedBuf = [];
  let speedTimer = null;
  let speedSending = false;
  const pendingReqs = [];         // requests waiting for their Resource Timing entry
  let inFlight = 0;               // requests to the server of Lex on their way now
  let lastReqAt = -1e9;
  const liveActs = new Set();

  function newRid() {
    try { if (global.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (_) { /* not secure */ }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }
  function speedDevice() {
    try {
      let d = global.localStorage.getItem('lexSpeedDevice');
      if (!d) { d = newRid(); global.localStorage.setItem('lexSpeedDevice', d); }
      return d;
    } catch (_) { return null; }
  }
  function appVersion() {
    const b = global.WC_BUILD || (() => { try { return global.top.WC_BUILD; } catch (_) { return null; } })();
    return String((b && (b.release || b.version)) || 'dev').slice(0, 24);
  }
  // The network of the device in the words of speed_requests.net (speed_watch.sql): wifi, cellular, wired, offline,
  // unknown. A desktop browser does not say the kind of its network (navigator.connection.type): unknown.
  function netNow() {
    if (global.navigator && navigator.onLine === false) return 'offline';
    const t = String((global.navigator && navigator.connection && navigator.connection.type) || '');
    if (t === 'wifi' || t === 'cellular') return t;
    if (t === 'ethernet') return 'wired';
    return 'unknown';
  }
  function screenNow() {
    try { if (speedDeps && speedDeps.screen) return String(speedDeps.screen() || '').slice(0, 40) || null; } catch (_) { /* none */ }
    return null;
  }
  function callName(url) {
    const m = /\/rest\/v1\/rpc\/([A-Za-z0-9_]{1,60})/.exec(url);
    if (m) return m[1];
    const f = /\/functions\/v1\/([A-Za-z0-9_-]{1,60})/.exec(url);
    if (f) return f[1];
    const t = /\/rest\/v1\/([A-Za-z0-9_]{1,60})/.exec(url);
    if (t) return 'rest:' + t[1];
    if (/\/storage\/v1\//.test(url)) return 'storage';
    return 'other';
  }
  // Server-Timing: the `dur` of `total` (or of `app`), else the longest of the parts — the gateway's «gw» holds the parts of
  // the server behind it (jwt, plan, transaction), and their sum counted the base twice (till 30.12.2026: 923 ms for 324 of
  // the base's own). The same rule as the iPhone's (Speed.swift serverMs).
  function serverMs(list) {
    if (!list || !list.length) return null;
    const pick = list.find((x) => x.name === 'total') || list.find((x) => x.name === 'app');
    if (pick) return Math.round(pick.duration);
    const most = Math.max(0, ...list.map((x) => Number(x.duration) || 0));
    return most > 0 ? Math.round(most) : null;
  }
  function parseServerTiming(h) {
    if (!h) return null;
    const out = [];
    for (const part of String(h).split(',')) {
      const name = part.split(';')[0].trim();
      const m = /dur=([0-9.]+)/.exec(part);
      if (name && m) out.push({ name, duration: Number(m[1]) });
    }
    return out;
  }
  function addRow(row) {
    if (!speed.on) return;
    if (speedHub && speedHub.push) { try { speedHub.push([row]); return; } catch (_) { /* the top is gone: keep it here */ } }
    speedBuf.push(row);
    if (speedBuf.length > SPEED_KEEP_MAX) speedBuf.splice(0, speedBuf.length - SPEED_KEEP_MAX);
    if (!speedTimer && !(speedCfg && speedCfg.keep)) speedTimer = setTimeout(() => { speedTimer = null; flushSpeed(false); }, SPEED_FLUSH_MS);
  }
  function baseRow(t) {
    return { t, at: new Date().toISOString(), surface: speed.surface, app_version: appVersion(), device: speedDevice() };
  }
  // Resource Timing: the entry of a request by its address and start; it gives the whole time and the bytes.
  function takeEntry(e) {
    for (let i = 0; i < pendingReqs.length; i += 1) {
      const r = pendingReqs[i];
      if (r.url !== e.name || Math.abs(e.startTime - r.t0) > 120) continue;
      pendingReqs.splice(i, 1);
      clearTimeout(r.timer);
      r.row.total_ms = Math.round(e.responseEnd - e.startTime) || r.row.total_ms;
      if (e.responseStart > 0) r.row.ttfb_ms = Math.round(e.responseStart - e.startTime);
      const sm = serverMs(e.serverTiming);
      if (sm != null) r.row.server_ms = sm;
      // transferSize — what came over the line; 0 with a body of its own — the answer was on the device already (the photos of
      // the list, every load: 51 of them were written as 4.2 MB downloaded until 30.12.2026, none had reached the server)
      if (e.transferSize > 0) r.row.bytes = e.transferSize;
      else if (e.encodedBodySize > 0) { r.row.bytes = 0; r.row.conn = { cache: true }; }
      addRow(r.row);
      return;
    }
  }
  if (speed.on && typeof PerformanceObserver === 'function') {
    try {
      new PerformanceObserver((list) => { for (const e of list.getEntries()) if (pendingReqs.length) takeEntry(e); })
        .observe({ type: 'resource', buffered: false });
    } catch (_) { /* no Resource Timing: the wall clock */ }
  }
  // A request to the server of Lex: its id (in the header where it may go), its timing into a row.
  function speedRequest(win, input, init, url) {
    if (!speed.on || SPEED_QUIET.test(url)) return { input, init, done: null };
    const rid = newRid();
    let args = { input, init };
    if (HEADER_OK.test(url)) {
      try {
        const base = (init && init.headers) || (input && typeof input === 'object' && input.headers) || undefined;
        const h = new Headers(base);
        h.set('X-Request-Id', rid);
        args = { input, init: Object.assign({}, init || {}, { headers: h }) };
      } catch (_) { /* the request goes as it is */ }
    }
    const t0 = now();
    const method = String((init && init.method) || (input && typeof input === 'object' && input.method) || 'GET').toUpperCase();
    const row = Object.assign(baseRow('req'), {
      rid, name: callName(url), method, status: null, total_ms: null, server_ms: null, ttfb_ms: null, bytes: null,
      net: netNow(), tap: (t0 - lastInputAt) <= SPEED_TAP_MS, screen: screenNow(), error: null,
    });
    for (const a of liveActs) if (a.rids.length < 20) a.rids.push(rid);
    inFlight += 1;
    lastReqAt = t0;
    const done = (res, err) => {
      const t1 = now();
      inFlight = Math.max(0, inFlight - 1);
      lastReqAt = t1;
      row.total_ms = Math.round(t1 - t0);
      row.ttfb_ms = Math.round(t1 - t0);
      if (res) {
        row.status = res.status;
        try {
          const sm = serverMs(parseServerTiming(res.headers.get('server-timing')));
          if (sm != null) row.server_ms = sm;
          const len = Number(res.headers.get('content-length'));
          if (len) row.bytes = len;
        } catch (_) { /* headers not readable */ }
        // The whole time and the bytes come with the entry of Resource Timing, when the body is read (5 s at most).
        const r = { url, t0, row, timer: null };
        r.timer = setTimeout(() => { const i = pendingReqs.indexOf(r); if (i >= 0) { pendingReqs.splice(i, 1); addRow(row); } }, 5000);
        pendingReqs.push(r);
      } else {
        row.status = 0;
        row.error = String((err && (err.name === 'AbortError' ? 'abort' : err.message)) || 'failed').slice(0, 120);
        addRow(row);
      }
    };
    return { input: args.input, init: args.init, done };
  }
  // A key action: from its start (a press, the load) until it is visible, and until it is fresh from the server.
  // The moment a frame drawn now is on the screen: requestAnimationFrame → setTimeout (a hidden window: 250 ms at most).
  function afterFrame(fn) {
    let ran = false;
    const run = () => { if (!ran) { ran = true; fn(now()); } };
    try { if (global.requestAnimationFrame) requestAnimationFrame(() => setTimeout(run, 0)); } catch (_) { /* none */ }
    setTimeout(run, 250);
  }
  // o.at — its start (performance.now(); 0 — the load of the page); o.fromInput — no `at`: the person's input of the last
  // 0.8 s when there was one (a press that opened a chat), else now. o.by — what to call it when no press began it
  // («start», «self»): the row says detail.by, «press» when one did — a wait of a person is told from what the page does by itself.
  function act(name, o) {
    const given = !!o && Number.isFinite(o.at);
    const pressed = given || !!(o && o.fromInput && now() - lastInputAt <= SPEED_TAP_MS);
    const at0 = given ? o.at : pressed ? lastInputAt : now();
    const by = o && o.by ? { by: pressed ? 'press' : String(o.by) } : null;
    const a = { rids: [], visibleAt: null, over: false };
    if (!speed.on) return { at: at0, visible() {}, fresh() {}, fail() {}, drop() {}, get open() { return false; } };
    liveActs.add(a);
    const close = (ok, detail, at) => {
      if (a.over) return;
      a.over = true;
      clearTimeout(a.cap);
      liveActs.delete(a);
      const t = Number.isFinite(at) ? at : now();
      addRow(Object.assign(baseRow('act'), {
        name, visible_ms: a.visibleAt == null ? null : Math.round(a.visibleAt - at0),
        fresh_ms: ok == null ? null : Math.round(t - at0), ok: ok == null ? null : !!ok,
        // detail is an object (speed_actions.detail jsonb): { why, by } — what made it fresh, or why it failed; who began it
        detail: detail == null && !by ? null : Object.assign(detail == null ? {} : { why: String(detail).slice(0, 120) }, by), rids: a.rids.slice(),
      }));
    };
    // o.drops — not over in time, it leaves no row (the first word of an answer the model thinks over: nobody's fault)
    const drop = () => { if (a.over) return; a.over = true; clearTimeout(a.cap); liveActs.delete(a); };
    a.cap = setTimeout(() => { if (o && o.drops) drop(); else close(null, 'not fresh in 30 s'); }, SPEED_ACT_MAX_MS);
    return {
      at: at0,   // its start, for another action of the same press
      visible() { if (a.over || a.seen) return; a.seen = true; afterFrame((t) => { if (a.visibleAt == null) a.visibleAt = t; }); },
      // at — the moment it was fresh, when known before now (the last request of a return); else the next frame.
      fresh(ok, detail, at) {
        if (a.over || a.ending) return;
        a.ending = true;
        if (Number.isFinite(at)) { if (a.visibleAt == null) a.visibleAt = at; close(ok !== false, detail, at); return; }
        afterFrame((t) => { if (a.visibleAt == null) a.visibleAt = t; close(ok !== false, detail); });
      },
      fail(detail) { close(false, detail); },
      drop,   // there was nothing to time (an answer stopped before its first word): no row
      get open() { return !a.over && !a.ending; },
    };
  }
  // ── A failure leaves a trace (30.12.2026) ────────────────────────────────
  // fault(place, err, code) — for a catch that keeps the page going: without it nobody could tell later why a message did not go or
  // why the person was not let in. A row of the recorder: the action `fault`, ok false, its place in detail; it goes the way
  // of every row — kept on the device while there is no pass (a failed sign-in is told after the next one that works).
  //   place  a constant of the code, «part: what was being done»: never a key of a chat, a name or a word of the person
  //   err    told by its kind only — its name, the status of the answer, a message that is itself a code («HTTP 503»,
  //          RATE_LIMITED); any other text of an error may hold an address with a key or the words of a talk, so it stays
  //          in the console of this device
  //   code   what the caller itself knows of it, one word: 'quota', 'offline', 'http_503'
  // A Stop or a left screen (AbortError) is no failure. One row of a place in FAULT_AGAIN_MS, the times between are counted
  // into the next; FAULT_HOUR_MAX rows an hour from the page whatever fails — a broken loop does not flood the base.
  const FAULT_AGAIN_MS = 600000;
  const FAULT_HOUR_MAX = 30;
  const FAULT_CODE = /^(?:HTTP [0-9]{3}|[A-Z][A-Z0-9_]{2,40})$/;
  const FAULT_WORD = /^[a-z][a-z0-9_]{1,40}$/;
  const faultsSeen = new Map();   // place → { at, more }
  let faultHour = { at: -1e12, rows: 0 };
  function fault(place, err, code) {
    try {
      // A chat in a tile is a frame of the page: the window counts for all its frames.
      const up = speedHub && global.top.LexBusy.fault;
      if (typeof up === 'function') { up(place, err, code); return; }
      if (err && err.name === 'AbortError') return;
      const where = String(place || '').slice(0, 80);
      const t = Date.now();
      const seen = faultsSeen.get(where);
      if (seen && t - seen.at < FAULT_AGAIN_MS) { seen.more += 1; return; }
      if (t - faultHour.at >= 3600000) faultHour = { at: t, rows: 0 };
      if (faultHour.rows >= FAULT_HOUR_MAX) return;
      faultHour.rows += 1;
      faultsSeen.set(where, { at: t, more: 0 });
      console.warn('[lex] fault', where, err === undefined ? '' : err);
      const detail = { place: where, net: netNow() };
      const text = String((err && err.message) || (typeof err === 'string' ? err : ''));
      if (err && err.name) detail.error = String(err.name).slice(0, 40);
      if (err && Number.isFinite(err.status)) detail.status = err.status;
      if (FAULT_WORD.test(String(code || ''))) detail.code = String(code);
      else if (FAULT_CODE.test(text)) detail.code = text;
      if (seen && seen.more) detail.more = seen.more;
      addRow(Object.assign(baseRow('act'), { name: 'fault', visible_ms: null, fresh_ms: null, ok: false, detail, rids: [] }));
    } catch (_) { /* the trace itself must never stop the page */ }
  }

  function loadKept() {
    try { const v = JSON.parse(global.localStorage.getItem(SPEED_STORE) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; }
  }
  function saveKept(rows) {
    try {
      if (rows.length) global.localStorage.setItem(SPEED_STORE, JSON.stringify(rows.slice(-SPEED_KEEP_MAX)));
      else global.localStorage.removeItem(SPEED_STORE);
    } catch (_) { /* full: the oldest go */ }
  }
  // ONE call with every row waiting (those kept from before first). The kept rows are one store for every window of the
  // device (the Mac app has several): a window takes them out before it sends — two windows never send the same rows —
  // and puts back what did not go.
  async function flushSpeed(keepalive) {
    if (!speed.on || speedHub || (speedCfg && speedCfg.keep)) return;
    if (speedTimer) { clearTimeout(speedTimer); speedTimer = null; }
    if (speedSending && !keepalive) return;
    const rows = loadKept().concat(speedBuf);
    speedBuf = [];
    saveKept([]);
    if (!rows.length) return;
    const putBack = (list) => { if (list.length) saveKept(loadKept().concat(list)); };
    if (!speedDeps || !speedDeps.send) { putBack(rows); return; }
    const batch = rows.slice(-SPEED_ROWS_MAX);
    const rest = rows.slice(0, Math.max(0, rows.length - SPEED_ROWS_MAX));
    // keepalive bodies are cut at 64 KB: a closing window sends what fits, the rest stays kept.
    const body = keepalive ? fitBody(batch) : batch;
    putBack(rest.concat(batch.slice(0, batch.length - body.length)));
    // A window that closes may not live to hear the answer: what it sends stays kept until the answer says taken (a
    // close is rare, a row twice is better than a row lost).
    if (keepalive) putBack(body);
    speedSending = true;
    try {
      const r = await quiet(() => speedDeps.send(body, { keepalive: !!keepalive }));
      if (r === false) throw new Error('not taken');
      if (keepalive) { const sent = new Set(body.map((x) => JSON.stringify(x))); saveKept(loadKept().filter((x) => !sent.has(JSON.stringify(x)))); }
    } catch (_) {
      if (!keepalive) putBack(body);   // kept on the device; the next call takes them
    } finally {
      speedSending = false;
    }
    if (loadKept().length && !speedTimer) speedTimer = setTimeout(() => { speedTimer = null; flushSpeed(false); }, SPEED_FLUSH_MS);
  }
  function fitBody(rows) {
    let out = rows;
    while (out.length > 1 && JSON.stringify(out).length > 60000) out = out.slice(Math.ceil(out.length / 2));
    return out;
  }
  // ── 5. The second wave of the start (12.12.2026) ─────────────────────────
  // What the first screen does not need (the catalog of dictation, the key door of the model, the published settings and
  // the model defaults, the drafts of the server) waits until the first screen stood (started(), wc-app.js after the
  // screen of the start went), and goes then, after a frame: the burst of the start was 33 requests at once against a pool
  // of 10. Never longer than START_WAVE_MS (nobody said started — it goes anyway). The panel of the extension has no such
  // start: there it goes at once.
  const START_WAVE_MS = 2500;
  const WAVE_QUIET_MS = 5000;     // the second wave waits for the first to be mostly answered, this long at most
  let startedOn = scope !== 'all';
  const afterStartList = [];
  let onHold = false;   // holdStart: the second wave waits for a chat
  function started() {
    if (startedOn) return;
    startedOn = true;
    onHold = false;
    const list = afterStartList.splice(0);
    const go = () => { for (const fn of list) { try { fn(); } catch (_) { /* its own trouble */ } } };
    // The first wave (what the first screen asked for) is mostly answered — at most two requests still on their way —
    // or WAVE_QUIET_MS passed: then the second, so the two do not crowd the pool of the server together.
    const t0 = now();
    const look = () => { if (lexInFlight <= 2 || now() - t0 >= WAVE_QUIET_MS) afterFrame(go); else setTimeout(look, 50); };
    afterFrame(look);
  }
  function afterStart(fn) {
    if (typeof fn !== 'function') return;
    if (startedOn) { setTimeout(fn, 0); return; }
    afterStartList.push(fn);
  }
  const waveTimer = setTimeout(started, START_WAVE_MS);
  // A page started ahead of its need (the frame ready ahead, webchat/wc-board-live.js): the second wave waits for started()
  // however long, till a chat is opened in it.
  function holdStart() { clearTimeout(waveTimer); onHold = true; }

  function installSpeed() {
    if (!speed.on) return;
    const input = () => { lastInputAt = now(); };
    document.addEventListener('pointerdown', input, true);
    document.addEventListener('keydown', input, true);
    if (speedHub) return;
    // `return`: the window seen again (the tab, the Mac app in front) → its frame on the screen → fresh: the requests it
    // made on coming back are over (none on the way for 600 ms; none at all in 1.5 s — nothing to read).
    let hiddenAt = null;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') { hiddenAt = now(); flushSpeed(true); return; }
      if (hiddenAt == null || now() - hiddenAt < 1000) { hiddenAt = null; return; }
      hiddenAt = null;
      const a = act('return');
      a.visible();
      const t0 = now();
      let quietSince = null;
      const look = setInterval(() => {
        const t = now();
        if (!a.open) { clearInterval(look); return; }
        if (inFlight > 0) { quietSince = null; return; }
        if (lastReqAt < t0 && t - t0 >= 1500) { clearInterval(look); a.fresh(true, 'nothing to read'); return; }
        if (lastReqAt >= t0) {
          if (quietSince == null) quietSince = t;
          if (t - quietSince >= 600) { clearInterval(look); a.fresh(true, 'read', lastReqAt); }
        }
      }, 200);
    });
    global.addEventListener && global.addEventListener('pagehide', () => flushSpeed(true));
    if (loadKept().length) speedTimer = setTimeout(() => { speedTimer = null; flushSpeed(false); }, SPEED_FLUSH_MS);
  }
  // An action measured elsewhere, by its own clock (lex-motion-watch.js: a chat of the board shown again where it was kept —
  // no page opened it, so no act of the page began): the same row as act's.
  function note(name, o) {
    addRow(Object.assign(baseRow('act'), { name, visible_ms: Math.round(o.visible), fresh_ms: o.fresh == null ? null : Math.round(o.fresh), ok: true, detail: o.detail || null, rids: [] }));
  }
  const speedApi = Object.freeze({
    configure(o) { speedDeps = Object.assign({}, speedDeps || {}, o || {}); },
    act,
    note,
    push(rows) { for (const r of rows || []) addRow(r); },
    flush: () => flushSpeed(false),
    rows: () => loadKept().concat(speedBuf),
    get on() { return speed.on; },
    get surface() { return speed.surface; },
  });

  // A request of the page to the server of Lex, within ARM_MS of a press: that press waits for its headers
  // (a stream's body is not waited for). Every request to the server of Lex tells whether it is reachable.
  function wrapFetch(win) {
    const orig = win && win.fetch;
    if (typeof orig !== 'function' || orig.__lexBusy) return;
    const wrapped = function fetch(input, init) {
      let url = '';
      let rec = null;
      try {
        url = typeof input === 'string' ? input : (input && input.url) || String(input || '');
        if (LEX_URL.test(url)) rec = speedRequest(win, input, init, url);
      } catch (_) { rec = null; }
      const p = (rec && rec.done) ? orig.call(win, rec.input, rec.init) : orig.apply(win, arguments);
      try {
        if (LEX_URL.test(url) && !QUIET_URL.test(url)) {
          lexInFlight += 1;
          const off = () => { lexInFlight = Math.max(0, lexInFlight - 1); };
          p.then(off, off);
        }
        if (LEX_URL.test(url)) {
          // The server of Lex answered — reachable; no answer at all, or its gateway says the server behind it does
          // not (502/503/504) — «Connecting…» once the grace is over.
          const began = now();
          p.then((res) => {
            setUnreachable(!!(res && (res.status === 502 || res.status === 503 || res.status === 504)) && !offline);
            if (rec && rec.done) rec.done(res, null);
          }, (err) => {
            // A request begun before the window was hidden, or failing while it is hidden: the sleep, not the network.
            const stale = began <= hiddenAt || hiddenNow();
            if (!(err && err.name === 'AbortError') && !offline && !stale) setUnreachable(true);
            if (rec && rec.done) rec.done(null, err);
          });
          const press = pressOfNow();
          if (press && !QUIET_URL.test(url)) pressWait(press, p);
        }
      } catch (_) { /* the request goes on as it is */ }
      return p;
    };
    wrapped.__lexBusy = true;
    win.fetch = wrapped;
  }
  // A message of the panel of the extension to its worker, within ARM_MS of a press: that press waits for the
  // answer (a callback or the promise).
  function wrapSend(obj, name) {
    const orig = obj && obj[name];
    if (typeof orig !== 'function' || orig.__lexBusy) return;
    const wrapped = function () {
      const args = Array.prototype.slice.call(arguments);
      const press = pressOfNow();
      const msg = args.find((a) => a && typeof a === 'object' && typeof a.type === 'string');
      if (!press || !msg || QUIET_TYPE.test(msg.type)) return orig.apply(obj, args);
      let end = null;
      const answered = new Promise((resolve) => { end = resolve; });
      pressWait(press, answered);
      const last = args[args.length - 1];
      if (typeof last === 'function') {
        args[args.length - 1] = function (v) { end(v); return last.apply(this, arguments); };
      }
      let r;
      try { r = orig.apply(obj, args); } catch (err) { end({ ok: false }); throw err; }
      if (r && typeof r.then === 'function') r.then(end, () => end({ ok: false }));
      else if (typeof last !== 'function') end();
      return r;
    };
    wrapped.__lexBusy = true;
    try { obj[name] = wrapped; } catch (_) { /* a frozen object: the waits found by name still show */ }
  }

  // Calls made inside fn (its synchronous part) are not a wait of a press: a poll, a heartbeat. A screen that
  // stood from the copy calls settle() instead: its update goes behind awaits.
  function quiet(fn) {
    quietDepth++;
    try { return fn(); } finally { quietDepth--; }
  }

  function install() {
    document.addEventListener('pointerdown', onDown, true);
    ['pointerup', 'pointercancel', 'dragstart'].forEach((t) => document.addEventListener(t, release, true));
    document.addEventListener('click', onClick, true);
    global.addEventListener && global.addEventListener('online', onNet);
    global.addEventListener && global.addEventListener('offline', onNet);
    document.addEventListener('visibilitychange', changed);
    wrapFetch(global);
    installSpeed();
    if (offline) changed();
    try {
      if (global.chrome && chrome.runtime && chrome.runtime.id) wrapSend(chrome.runtime, 'sendMessage');
    } catch (_) { /* not the extension */ }
  }

  install();

  // The sign «Lex thinks» (STANDARD.md В7.137; Gennady 05.12.2026, the variant «Волна» of three): three dots 4, 3 apart, in
  // the yellow of the logo, a wave of size and brightness running through them left to right in 1.2 s (lex-busy.css,
  // transforms and opacity only; with less motion the dots stand). The one sign that a model works on an answer, in every
  // chat where Lex answers: alone while it only thinks, the words of its step 8 to its right while a step runs. A new node
  // each call; the caller keeps it in place while the wait lasts.
  function thinkSign() {
    const n = document.createElement('span');
    n.className = 'lex-think-sign';
    n.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i += 1) n.appendChild(document.createElement('i'));
    return n;
  }

  // ── The ring on the arrow of a recording (STANDARD.md В7.175; Gennady 31.12.2026, board C1 of the canvas «Lex: пауза после
  // отправки диктовки») ──
  // The arrow pressed over a recording has nothing to send yet: its words come from the recognizer 0.4–4 s later, and the screen
  // said nothing meanwhile («просто тишина и непонятно»). So the arrow turns into a ring in its own place: it goes once,
  // clockwise from the top, for as long as the words of such a recording take, and closes as the message goes — «не крутится
  // много раз, а идёт», as the ring of Gemini he showed. Late words find it creeping near the top; nothing goes — it runs back.
  // The iPhone: Parts/SendRing.swift, the same movement and the same time.
  //
  // How long the words take, by the seconds of the recording: a little over what three of four of Gennady's own took (51
  // dictations into Lex, 24–31.12.2026). dev-tools/test-lex-busy.mjs holds it equal to LexSendRing.expected.
  // `quick` — Real-time transcribe: his words are written while he speaks, and the last of them come in a moment however long he spoke
  // (the iPhone's LexSendRing.quick).
  function sendRingTime(seconds, quick) {
    if (quick) return 0.45;
    const s = Math.max(0, Number(seconds) || 0);
    const { min, max } = Math;
    return 0.7 + 0.05 * min(s, 10) + 0.015 * min(max(s - 10, 0), 230) + 0.01 * max(s - 240, 0);
  }
  const RING_FAR = 14;            // what is left of the circle (of 100) when the words are expected
  const RING_CREEP = 5;           // …and when they are late
  const RING_CREEP_MS = 12000;
  const RING_PATIENCE_MS = 10000; // past the expected time: the place is given back, the words go when they come
  const RING_RUN = 'cubic-bezier(.2,.55,.45,1)';
  const RING_OUT = 'cubic-bezier(.22,.9,.3,1)';
  const RING_SHUT = 'cubic-bezier(.3,0,.2,1)';
  // sendRing(slot, { filled }) → { go(seconds, quick), end(sent), off(), isOn() } — over the round button of `slot`. filled() — the
  // button under it is a filled circle by the end (Stop of the answer, the arrow again): only the mark changes then, else the
  // circle goes first and the mark under it comes after it (the slot wears `is-ringing` until then).
  function sendRing(slot, o) {
    const filled = (o && o.filled) || (() => false);
    const el = document.createElement('span');
    el.className = 'lex-send-ring';
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Sending');
    el.hidden = true;
    el.innerHTML = '<span class="lex-send-ring-disc"><svg class="lex-send-ring-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>'
      + '<svg class="lex-send-ring-arc" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" pathLength="100"/></svg></span>';
    // A press of it does nothing and leaves the caret in the field: words typed before the recording do not go alone.
    ['pointerdown', 'mousedown', 'click', 'contextmenu'].forEach((t) => el.addEventListener(t, (e) => { e.preventDefault(); e.stopPropagation(); }));
    slot.append(el);
    const disc = el.firstChild;
    const arrow = disc.firstChild;
    const arc = disc.lastChild;
    const line = arc.firstChild;
    const nodes = [el, disc, arrow, arc, line];
    let going = false;
    let timers = [];
    let still = false;
    const later = (ms, fn) => { timers.push(setTimeout(fn, ms)); };
    const move = (node, frames, ms, easing) => node.animate(frames, { duration: ms, easing: easing || 'linear', fill: 'both' });
    const turned = (deg) => ({ transform: `rotate(${deg}deg)` });
    const angle = () => {
      const m = /matrix\(([^)]+)\)/.exec(getComputedStyle(arc).transform);
      const [a, b] = m ? m[1].split(',').map(Number) : [0, -1];
      return Math.atan2(b, a) * 180 / Math.PI;
    };
    function clear() {
      timers.forEach(clearTimeout);
      timers = [];
      nodes.forEach((n) => n.getAnimations().forEach((a) => a.cancel()));
    }
    function off() {
      going = false;
      clear();
      el.hidden = true;
      slot.classList.remove('is-ringing');
    }
    function go(seconds, quick) {
      off();
      going = true;
      still = !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
      el.hidden = false;
      slot.classList.add('is-ringing');
      const until = sendRingTime(seconds, quick) * 1000;
      const all = until + RING_CREEP_MS;
      move(arrow, still ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.4)' }], 140, RING_OUT);
      move(arc, [{ opacity: 0 }, { opacity: 1 }], 50);
      move(arc, still ? [turned(-90), turned(-90)] : [turned(-130), turned(-94)], until, RING_RUN);
      move(line, [{ strokeDashoffset: 99, easing: RING_RUN }, { strokeDashoffset: RING_FAR, offset: until / all, easing: RING_OUT }, { strokeDashoffset: RING_CREEP }], all);
      later(until + RING_PATIENCE_MS, () => end(false));
    }
    function end(sent) {
      if (!going) return;
      going = false;
      timers.forEach(clearTimeout);
      timers = [];
      const left = parseFloat(getComputedStyle(line).strokeDashoffset);
      const from = angle();
      move(line, [{ strokeDashoffset: Number.isFinite(left) ? left : RING_FAR }, { strokeDashoffset: sent ? 0 : 100 }], sent ? 160 : 220, RING_SHUT);
      if (!still) move(arc, [turned(from), turned(sent ? -90 : -130)], sent ? 160 : 220, sent ? RING_OUT : RING_SHUT);
      if (!sent) move(arc, [{ opacity: 1 }, { opacity: 1, offset: 0.73 }, { opacity: 0 }], 220);
      else if (!still) {
        move(disc, [{ transform: 'none' }, { transform: 'none', offset: 0.32, easing: RING_OUT }, { transform: 'scale(1.08)', offset: 0.6 }, { transform: 'none' }], 370);
      }
      // By its frames, not by the clock: the send is the heaviest frame of the page, and a timer that ran out meanwhile took the
      // ring away before it was seen to close (WebKit, 31.12.2026).
      move(el, [{ opacity: 1 }, { opacity: 1 }], sent ? 220 : 200).onfinish = () => {
        // The same circle stands under it with its own mark — the marks change on it; nothing does — the circle goes first.
        if (filled()) slot.classList.remove('is-ringing');
        move(el, [{ opacity: 1 }, { opacity: 0 }], 140).onfinish = off;
      };
    }
    return { go, end, off, isOn: () => going };
  }

  global.LexBusy = Object.freeze({
    // 'all' on the page of Lex (everything there is Lex); 'lex' — only the panel of Lex inside another site.
    configure(o) { if (o && (o.scope === 'all' || o.scope === 'lex')) scope = o.scope; },
    start,
    track,
    quiet,
    settle,
    slow,
    catchUp,
    started,
    afterStart,
    holdStart, held: () => onHold,
    word,
    wordPlace,
    onWord(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    thinkSign,
    sendRing,
    sendRingTime,
    speed: speedApi,
    fault,
    WORDS,
    // For the tests (dev-tools/test-lex-busy.mjs, check-lex-busy.mjs).
    _: { controlOf, DELAY_MS, MIN_SHOW_MS, GRACE_MS, MIN_WORD_MS, DONE_MS, ARM_MS, LEX_URL, QUIET_URL, QUIET_TYPE },
  });
})(typeof self !== 'undefined' ? self : globalThis);
