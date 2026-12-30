// lex-account-events.js — the database's signals to an open Lex: one channel per window.
//
// The database sends a signal the moment something of the account changes (a section of
// Profi.ru moved, an entry of Extended Mind came, a command got its answer, the balance moved):
// supabase/migrations/account_signals.sql. It goes through the channel part of the server
// (Supabase Realtime) into the account's own private topic, account:<account id>. This file
// holds that topic open and hands every signal to whoever follows it; nothing in Lex asks the
// server on a timer whether there is something new (Gennady, 2026-11-13).
//
// A signal is a hint, never data: it names what changed, and the follower reads it under its
// own pass, the same reading as before. While the channel is down nothing is read on a timer.
//
// Every signal carries `n`, its number in the account's journal of changes
// (supabase/migrations/account_changes.sql); the channel keeps the greatest it saw. When the
// channel is open again, and when the window comes back to the screen, it asks the server what
// changed after that number (lex_changes_since) and hands every change to the followers as if it
// had come live: they read only what changed. With no number yet (the first opening), or when the
// server cannot say (the journal is older, too much changed, no answer), every follower reads
// once, to catch up — as before the journal.
//
// The iPhone has the same in AccountEvents.swift, value for value: the topic, the way in, the
// heartbeat, the pauses after a break. The way in is the one of the voice's events
// (webchat/wc-voice.js, connectServerEvents): a raw socket of the channel part.
//
// No chrome.*: the page and the Mac app load this file (dev-tools/check-webchat-clean.sh).
//
//   const ch = LexAccountEvents.create({ url, key, token })   url — Lex's address, key — the
//                                                               public key, token() — a pass
//   ch.start() / ch.stop()
//   ch.on(event, fn(payload))          → off()
//   ch.onAny(fn(event, payload))       every signal, live or from the journal   → off()
//   ch.onLive(fn(isLive, { caughtUp }))  caughtUp — the missed signals were handed over from the
//                                        journal, nobody has to read everything   → off()
//   ch.follow([events], run(signal), { onLost(isLost), settle })
//        run(signal) — read what the signal names ({ event, payload }); signal null — read to
//        catch up (the channel is open again and the journal could not say what was missed).
//        Never two runs at once: what comes during a run
//        makes one more run after it, with the latest signal (`all` — every signal it stands
//        for). onLost — the channel has been down LOST_AFTER_MS. settle — ms (off by default):
//        the signals of that time make one run (followOver below).  → { stop(), now() }
//   ch.wake()                          the window is back on the screen: is the socket alive?
(function (global) {
  'use strict';

  if (global.LexAccountEvents) return;

  // Without a heartbeat the channel part closes a silent socket; 25 s, as the voice's events.
  const HEARTBEAT_MS = 25000;
  // A heartbeat without an answer this long: the socket is dead, open another.
  const ANSWER_MS = 10000;
  // Coming back to the screen the socket answers this fast, or it is opened again.
  const WAKE_ANSWER_MS = 4000;
  // Pauses before the next try after a break, then the last one again and again.
  const RETRY_MS = [300, 1000, 2000, 5000, 10000, 20000, 30000];
  // The channel down this long: a follower may say so ("No connection to the server").
  const LOST_AFTER_MS = 8000;
  // A fresh pass is handed to the channel this long before the old one ends.
  const PASS_AHEAD_MS = 30000;
  // The question «what changed after my number» waits this long, then everybody reads instead.
  const SINCE_MS = 6000;

  // A follower that broke is a list that stopped updating: it tells its place (lex-busy.js; no recorder in the worker of
  // the extension — there the log of the channel alone has it).
  const fault = (place, err) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault(place, err); };

  function claimsOf(token) {
    try {
      const part = String(token || '').split('.')[1] || '';
      const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
      const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
      return JSON.parse(decodeURIComponent(Array.from(bin, (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join('')));
    } catch (_) {
      return null;
    }
  }
  const accountOf = (token) => { const c = claimsOf(token); return (c && typeof c.sub === 'string' && c.sub) || null; };

  function create(o) {
    const base = String(o.url || '').replace(/\/+$/, '');
    const url = base.replace(/^http/, 'ws')
      + '/realtime/v1/websocket?apikey=' + encodeURIComponent(o.key || '') + '&vsn=1.0.0';
    const doFetch = o.fetch || ((...a) => global.fetch(...a));
    const WS = o.WebSocket || global.WebSocket;
    const log = o.log || ((...a) => { try { console.log('[signals]', ...a); } catch (_) { /* no console */ } });
    const now = o.now || (() => Date.now());
    const later = o.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    const cancel = o.clearTimeout || ((id) => clearTimeout(id));

    const handlers = new Map();   // event → Set(fn)
    const anyFns = new Set();
    const liveFns = new Set();
    let cursor = null;            // the greatest number of the journal this channel saw
    let catching = 0;             // the number of the current question to the journal
    let ws = null;
    let topic = null;
    let account = null;
    let ref = 0;
    let joinRef = null;
    let live = false;
    let stopped = true;
    let opening = false;
    let tries = 0;
    let retryTimer = null;
    let beatTimer = null;
    let answerTimer = null;
    let beatWaits = null;
    let passTimer = null;
    let wakeOn = false;

    function setLive(v, info) {
      if (live === v) return;
      live = v;
      const i = { caughtUp: !!(v && info && info.caughtUp) };
      for (const fn of [...liveFns]) { try { fn(v, i); } catch (e) { log('live handler:', e && e.message); fault('signals: told that the channel is live', e); } }
    }

    // A signal to everyone who follows it: live from the socket, or from the journal.
    function deliver(name, data) {
      const n = Number(data && data.n);
      if (Number.isFinite(n) && (cursor === null || n > cursor)) cursor = n;
      for (const fn of [...(handlers.get(name) || [])]) {
        try { fn(data); } catch (err) { log(`${name} handler:`, err && err.message); fault(`signals: the handler of ${name}`, err); }
      }
      for (const fn of [...anyFns]) {
        try { fn(name, data); } catch (err) { log('any handler:', err && err.message); fault('signals: a handler of any', err); }
      }
    }

    // What changed after `after` (null — only the number to remember). Answers the server's
    // { head, changes, reset } or null: no pass, no answer in SINCE_MS, a refusal.
    async function askSince(after) {
      let token = null;
      try { token = await o.token(); } catch (_) { token = null; }
      if (!token) return null;
      let timer = null;
      try {
        const answer = doFetch(base + '/rest/v1/rpc/lex_changes_since', {
          method: 'POST',
          headers: { apikey: o.key || '', Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ p_after: after }),
        }).then(async (r) => (r && r.ok ? r.json() : null));
        const late = new Promise((resolve) => { timer = later(() => resolve(null), SINCE_MS); });
        const r = await Promise.race([answer, late]);
        return r && typeof r === 'object' && Number.isFinite(Number(r.head)) ? r : null;
      } catch (e) {
        log('the journal:', e && e.message);
        return null;
      } finally {
        if (timer) cancel(timer);
      }
    }

    // Hand over what the journal says was missed. True — handed over, nobody has to read all.
    async function catchUp() {
      const mine = ++catching;
      const from = cursor;
      const r = await askSince(from);
      if (mine !== catching || stopped) return false;
      if (!r) return false;
      if (from === null || r.reset) {
        if (cursor === null || Number(r.head) > cursor) cursor = Number(r.head);
        return false;
      }
      for (const c of (Array.isArray(r.changes) ? r.changes : [])) {
        if (c && c.event) deliver(String(c.event), c.payload || {});
      }
      if (Number(r.head) > cursor) cursor = Number(r.head);
      return true;
    }

    // The topic is joined: before the followers hear «live», the journal hands over what came
    // while the channel was down; or, if it cannot, they read everything once.
    async function joined(sock) {
      let caughtUp = false;
      try { caughtUp = await catchUp(); } catch (_) { caughtUp = false; }
      if (ws !== sock) return;
      setLive(true, { caughtUp });
    }

    function send(frame) {
      if (!ws || ws.readyState !== 1) return false;
      try { ws.send(JSON.stringify(frame)); return true; } catch (_) { return false; }
    }

    function clearTimers() {
      for (const t of [retryTimer, beatTimer, answerTimer, passTimer]) if (t) cancel(t);
      retryTimer = beatTimer = answerTimer = passTimer = null;
      beatWaits = null;
    }

    // A break of any kind: the socket goes, the next try comes after a pause.
    function broken(why) {
      const sock = ws;
      ws = null;
      joinRef = null;
      clearTimers();
      setLive(false);
      if (sock) {
        sock.onopen = sock.onmessage = sock.onclose = sock.onerror = null;
        try { sock.close(); } catch (_) { /* closed already */ }
      }
      if (stopped) return;
      const pause = RETRY_MS[Math.min(tries, RETRY_MS.length - 1)];
      tries += 1;
      log(`channel down (${why}); again in ${pause} ms`);
      retryTimer = later(() => { retryTimer = null; open(); }, pause);
    }

    // A heartbeat; no answer in `wait` — the socket is dead.
    function probe(wait) {
      if (!ws || beatWaits) return;
      const mine = String(++ref);
      beatWaits = mine;
      send({ topic: 'phoenix', event: 'heartbeat', ref: mine, payload: {} });
      answerTimer = later(() => {
        answerTimer = null;
        if (beatWaits === mine) broken('no answer to the heartbeat');
      }, wait);
    }

    function beat() {
      beatTimer = later(() => {
        beatTimer = null;
        probe(ANSWER_MS);
        if (ws) beat();
      }, HEARTBEAT_MS);
    }

    // The pass of the channel ends with the session's pass: a fresh one goes in before that.
    function planPass(token) {
      if (passTimer) { cancel(passTimer); passTimer = null; }
      const c = claimsOf(token);
      if (!c || !c.exp) return;
      const wait = Math.max(5000, c.exp * 1000 - now() - PASS_AHEAD_MS);
      passTimer = later(async () => {
        passTimer = null;
        if (!ws || !topic) return;
        let next = null;
        try { next = await o.token(); } catch (_) { next = null; }
        if (!ws || !next) return;
        if (accountOf(next) !== account) { broken('another account'); return; }
        send({ topic, event: 'access_token', ref: String(++ref), payload: { access_token: next } });
        planPass(next);
      }, wait);
    }

    async function open() {
      if (stopped || ws || opening) return;
      opening = true;
      let token = null;
      try { token = await o.token(); } catch (_) { token = null; }
      opening = false;
      if (stopped || ws) return;
      if (!token) { broken('no pass'); return; }
      account = accountOf(token);
      if (!account) { broken('a pass without an account'); return; }
      topic = 'realtime:account:' + account;
      let sock;
      try { sock = new WS(url); } catch (e) { broken('socket: ' + (e && e.message)); return; }
      ws = sock;
      sock.onopen = () => {
        if (ws !== sock) return;
        joinRef = String(++ref);
        send({
          topic, event: 'phx_join', ref: joinRef,
          payload: { config: { broadcast: { self: false }, presence: { key: '' }, private: true }, access_token: token },
        });
        beat();
      };
      sock.onmessage = (e) => {
        if (ws !== sock) return;
        let m;
        try { m = JSON.parse(e.data); } catch (_) { return; }
        if (!m) return;
        if (m.event === 'phx_reply') {
          if (m.ref && m.ref === beatWaits) {
            beatWaits = null;
            if (answerTimer) { cancel(answerTimer); answerTimer = null; }
            return;
          }
          if (m.ref === joinRef && m.topic === topic) {
            if (!(m.payload && m.payload.status === 'ok')) {
              broken('refused: ' + JSON.stringify((m.payload && m.payload.response) || {}).slice(0, 200));
              return;
            }
            tries = 0;
            planPass(token);
            joined(sock);
          }
          return;
        }
        if (m.topic !== topic) return;
        if (m.event === 'phx_error' || m.event === 'phx_close') { broken(m.event); return; }
        if (m.event === 'system' && m.payload && m.payload.status === 'error') { broken('system: ' + (m.payload.message || '')); return; }
        if (m.event !== 'broadcast' || !m.payload) return;
        deliver(m.payload.event, m.payload.payload || {});
      };
      sock.onclose = () => { if (ws === sock) broken('closed'); };
      sock.onerror = () => { /* onclose follows */ };
    }

    function on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event).add(fn);
      return () => { const s = handlers.get(event); if (s) s.delete(fn); };
    }

    function onLive(fn) {
      liveFns.add(fn);
      return () => liveFns.delete(fn);
    }

    function onAny(fn) {
      anyFns.add(fn);
      return () => anyFns.delete(fn);
    }

    function follow(events, run, opts) {
      return followOver({ on, onLive, isLive: () => live }, events, run, opts, { later, cancel, log });
    }

    // A window back on the screen (a laptop woken up) may hold a socket that died meanwhile:
    // a dead one is opened again at once, not after the pause. A live one is asked too what it
    // may have missed: the journal hands it over (a dead one does it when it is open again).
    function wake() {
      if (stopped) return;
      if (ws) {
        probe(WAKE_ANSWER_MS);
        if (live && cursor !== null) catchUp().catch((err) => fault('signals: what was missed not read', err));
        return;
      }
      if (opening) return;
      if (retryTimer) { cancel(retryTimer); retryTimer = null; }
      tries = 0;
      open();
    }

    return {
      start() {
        if (!stopped) return;
        stopped = false;
        tries = 0;
        open();
        if (!wakeOn && global.document && global.document.addEventListener) {
          wakeOn = true;
          global.document.addEventListener('visibilitychange', () => {
            if (global.document.visibilityState === 'visible') wake();
          });
          if (global.addEventListener) global.addEventListener('online', wake);
        }
      },
      stop() {
        stopped = true;
        broken('stopped');
      },
      on,
      onAny,
      onLive,
      follow,
      wake,
      isLive: () => live,
      account: () => account,
      cursor: () => cursor,
    };
  }

  // A window without a socket of its own (a chat window of the extension: a content script, the
  // side panel) follows the socket another window holds (the extension's service worker), over
  // a line of messages. The same on / onLive / follow as above, so the code that follows does
  // not know which one it has.
  //
  //   createRelay({ connect })   connect(onMessage, onGone) → { close() } opens the line; a
  //                              message is { type: 'live', live } or { type: 'signal', event,
  //                              payload }. A line that broke is opened again after a pause.
  function createRelay(o) {
    const log = o.log || (() => {});
    const later = o.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    const cancel = o.clearTimeout || ((id) => clearTimeout(id));
    const handlers = new Map();
    const liveFns = new Set();
    let line = null;
    let live = false;
    let stopped = true;
    let tries = 0;
    let retryTimer = null;

    function setLive(v, info) {
      if (live === v) return;
      live = v;
      const i = { caughtUp: !!(v && info && info.caughtUp) };
      for (const fn of [...liveFns]) { try { fn(v, i); } catch (e) { log('live handler:', e && e.message); fault('signals: told that the channel is live', e); } }
    }
    function open() {
      if (stopped || line) return;
      try {
        line = o.connect((m) => {
          if (!m) return;
          if (m.type === 'live') { tries = 0; setLive(!!m.live, { caughtUp: !!m.caughtUp }); return; }
          if (m.type !== 'signal') return;
          for (const fn of [...(handlers.get(m.event) || [])]) {
            try { fn(m.payload || {}); } catch (e) { log(`${m.event} handler:`, e && e.message); fault(`signals: the handler of ${m.event}`, e); }
          }
        }, () => {
          line = null;
          setLive(false);
          if (stopped) return;
          const pause = RETRY_MS[Math.min(tries, RETRY_MS.length - 1)];
          tries += 1;
          retryTimer = later(() => { retryTimer = null; open(); }, pause);
        });
      } catch (e) {
        line = null;
        log('relay:', e && e.message);
      }
    }
    // The same follower as the socket's: the code is shared, the source differs.
    const inner = { on, onLive, isLive: () => live };
    function on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event).add(fn);
      return () => { const s = handlers.get(event); if (s) s.delete(fn); };
    }
    function onLive(fn) {
      liveFns.add(fn);
      return () => liveFns.delete(fn);
    }
    return {
      start() { if (!stopped) return; stopped = false; open(); },
      stop() {
        stopped = true;
        if (retryTimer) { cancel(retryTimer); retryTimer = null; }
        if (line) { try { line.close(); } catch (_) { /* closed already */ } line = null; }
        setLive(false);
      },
      on,
      onLive,
      follow: (events, run, opts) => followOver(inner, events, run, opts, { later, cancel, log }),
      wake() { if (!line && !stopped) { if (retryTimer) { cancel(retryTimer); retryTimer = null; } tries = 0; open(); } },
      isLive: () => live,
    };
  }

  // follow() over any source that has on / onLive / isLive.
  // opts.settle (ms, off by default): the signals that come within that time after the first one make ONE run, with
  // the latest signal; its `all` lists every signal of the run, in order (a follower that looks at the payload — the
  // key of a chat — looks at each). One new message gives several signals (chats, unread, folders) within a moment,
  // and a heavy reader reads once for them, not once each. A catch-up (null), now() and a stop do not wait.
  // settle may be a function (asked at each signal): the window makes it longer for a while (wc-app.js, after its own
  // write). opts.trail (a function or a boolean) — each signal held moves the run to `settle` after IT, never later than
  // opts.maxWait after the first one held: the waves of one change, a second apart, make one run (02.12.2026: after one
  // send to a client the lists were read four times, 1.2 s apart). opts.drop(signal) → true: the signal is not this
  // follower's (the echo of the window's own write, which the window shows by itself).
  //
  // opts.away() → true: nobody sees what this follower draws now — the window is hidden (the Mac app behind another app, a
  // window of a space under the main one), or the frame's tile is off the screen. Its signals wait and nothing runs: a
  // window nobody sees read its lists at every signal, and the Mac app keeps three such windows and up to sixteen frames
  // of chats in each (04.12.2026: one press on a chat — `today` 27 times in 14 s, 0.5–0.8 s of the base each). When the
  // window says it is seen again (LexAccountEvents.back()), what waited makes ONE run. now() runs at once all the same.
  const BACK_MS = 300;
  const backs = new Set();
  function back() { for (const fn of [...backs]) { try { fn(); } catch (_) { /* a follower that broke */ } } }
  function followOver(src, events, run, opts, t) {
    const fo = opts || {};
    const isAway = () => { try { return typeof fo.away === 'function' && !!fo.away(); } catch (_) { return false; } };
    let waitsBack = false;  // signals came while away: one run when seen again
    let allBack = false;    // … and that run reads everything (a catch-up that could not hand over what was missed)
    const settleNow = () => {
      const v = typeof fo.settle === 'function' ? Number(fo.settle()) : Number(fo.settle);
      return v > 0 ? v : 0;
    };
    let heldSince = 0;      // when the first signal held now came
    let over = false;
    let running = false;
    let again;
    let lostTimer = null;
    let lost = false;
    let settleTimer = null;
    let held = [];          // the signals waiting for the end of the settle
    const setLost = (v) => {
      if (lost === v) return;
      lost = v;
      if (fo.onLost) { try { fo.onLost(v); } catch (err) { fault('signals: told that the channel is lost', err); } }
    };
    // Two signals as one: null (read everything) wins; else the latest, with every signal of both in `all`.
    const join = (a, b) => {
      if (a === null || b === null) return null;
      if (a === undefined) return b;
      return Object.assign({}, b, { all: [...(a.all || [a]), ...(b.all || [b])] });
    };
    const go = (sig) => {
      if (over) return;
      if (running) { again = join(again, sig); return; }
      running = true;
      Promise.resolve()
        .then(() => run(sig))
        .catch((e) => { t.log('follower:', e && e.message); fault('signals: a list not read again', e); })
        .finally(() => {
          running = false;
          if (again !== undefined && !over) { const s = again; again = undefined; go(s); }
        });
    };
    const flush = () => {
      if (settleTimer) { t.cancel(settleTimer); settleTimer = null; }
      heldSince = 0;
      if (!held.length) return undefined;
      const list = held;
      held = [];
      return list.length === 1 ? list[0] : Object.assign({}, list[list.length - 1], { all: list });
    };
    const fire = () => {
      settleTimer = null;
      if (isAway()) { if (held.length) waitsBack = true; return; }
      const s = flush(); if (s !== undefined) go(s);
    };
    const hear = (sig) => {
      if (over) return;
      if (fo.drop && sig) { try { if (fo.drop(sig)) return; } catch (_) { /* a broken filter drops nothing */ } }
      if (isAway()) {
        if (settleTimer) { t.cancel(settleTimer); settleTimer = null; }
        held.push(sig);
        waitsBack = true;
        return;
      }
      const settle = settleNow();
      if (!settle && !held.length) { go(sig); return; }
      held.push(sig);
      const now = Date.now();
      if (!heldSince) heldSince = now;
      const trail = typeof fo.trail === 'function' ? !!fo.trail() : !!fo.trail;
      if (settleTimer && !trail) return;
      if (settleTimer) t.cancel(settleTimer);
      const max = Number(fo.maxWait) > 0 ? Number(fo.maxWait) : 0;
      settleTimer = t.later(fire, trail && max ? Math.max(0, Math.min(settle, heldSince + max - now)) : settle);
    };
    // A catch-up or now(): what was held goes with it, at once.
    const goNow = () => { waitsBack = false; allBack = false; flush(); go(null); };
    // Seen again: what waited makes one run.
    const onBack = () => {
      if (over || !waitsBack || isAway()) return;
      if (allBack) { goNow(); return; }
      waitsBack = false;
      // not in the moment of the return itself: the press that brought the window to the front goes first
      if (!settleTimer && held.length) settleTimer = t.later(fire, Math.max(settleNow(), BACK_MS));
    };
    if (typeof fo.away === 'function') backs.add(onBack);
    const offs = (events || []).map((name) => src.on(name, (payload) => hear({ event: name, payload })));
    const watchLost = () => {
      if (lostTimer) { t.cancel(lostTimer); lostTimer = null; }
      if (src.isLive()) { setLost(false); return; }
      lostTimer = t.later(() => { lostTimer = null; if (!src.isLive() && !over) setLost(true); }, LOST_AFTER_MS);
    };
    // Live again: read everything once, unless the journal already handed over what was missed.
    const offLive = src.onLive((v, info) => {
      watchLost();
      if (!v || (info && info.caughtUp)) return;
      if (isAway()) { waitsBack = true; allBack = true; return; }
      goNow();
    });
    watchLost();
    return {
      stop() {
        over = true;
        backs.delete(onBack);
        offs.forEach((off) => off());
        offLive();
        if (lostTimer) { t.cancel(lostTimer); lostTimer = null; }
        if (settleTimer) { t.cancel(settleTimer); settleTimer = null; }
        held = [];
        setLost(false);
      },
      now() { goNow(); },
    };
  }

  global.LexAccountEvents = { create, createRelay, accountOf, back, LOST_AFTER_MS, HEARTBEAT_MS, RETRY_MS };
})(typeof self !== 'undefined' ? self : globalThis);
