// lex-stop.js — one Stop for every chat of Lex (docs/spec/21-chat-canvas.md, «Стоп»; plan PLAN-CHAT-UNIFY, stage 5).
//
// Three things can be stopped from a chat, and they are one control with one parameter — WHOSE it is:
//   turn  — the answer of the model being written (the page's own stream, or one followed from the server's read): the
//           door sends the characters seen (WC_STOP → llm-proxy), the answer stops on the screen at once;
//   agent — the agent of a task chat while its copy says «Working» (folder-agents, op stop): the chat is drawn stopped at
//           once — while the press is on its way and AFTER_MS after (the relay of the base a moment behind) a copy that
//           still says «Working» is drawn stopped;
//   task  — a development task of Lex, its row «mac:N» while it streams (lex_dev_stop, dev_tasks.sql).
// Whose the round button of the field stops is the profile of the chat (`stop` of lex-chat-profile.js: turn | agent |
// null) and what is going on: the page's own answer holds the button over the agent. The task's Stop is never the
// field's (ios/Lex/STANDARD.md В7.77): it stands under its row, and goes through the same controller and the same words.
// A refusal says one thing everywhere: «Not stopped. <why>».
//
// The iPhone mirrors this file: ios/Lex/Lex/LexStop.swift (the same whose, the same hold, the same words). The voice of a
// talk has no Stop of this kind: its round button hangs the talk up (wc-voice.js, VoiceSession.stop) — another action.
//
// No DOM, no chrome.*: lex-message.js (and the extension through it) may read `refusal` when it is loaded.
//   LexStop.WHO, LexStop.AFTER_MS
//   LexStop.fieldWho(profile, { answering, agentWorks, task }) → 'turn' | 'agent' | 'task' | null — whose the field's
//     button stops now (task — the number of a development task running in the chat, its row mac:<N>)
//   LexStop.idOf(who, key) / LexStop.parse(id) → the number the field's button carries ({ who, key })
//   LexStop.refusal(err) → 'Not stopped. <why>' (the words of the server's JSON «message» when it sent one)
//   LexStop.create({ doors: { turn(key), agent(key), task(key) }, changed(who, key) }) → {
//     stop(who, key) → Promise<true>; a refusal rejects with an Error whose message (and .words) is refusal(err);
//                      a press while the last one is on its way resolves false and asks nobody;
//     holding(who, key) — pressed: on its way or in the AFTER_MS after (the copy is drawn stopped);
//     pending(who, key) — on its way;
//     settle(who, key)  — the copy says it does not work: the hold after a stop is over (one on its way stays);
//     forget(who, key)  — a new word starts it anew: no hold at all }
//   LexStop.turns — the answers stopped on this page, by the number of the turn, for as long as the page lives (as the agent's
//     hold): no reading of the chat draws such an answer as going on, and none draws words of it that were not seen at the
//     Stop. stop(op, seen, uid), release(op) (the Stop was refused), stopped(op), asStopped(turn) → the turn as it is drawn;
//     end(op) / ended(op) — an answer that has just ended here (ENDED_MS: a reading made a moment before its end).
//     uid — the answer that was being written: a turn that read a message sent meanwhile writes several, all by its number
//     (chat_queue.sql, lex_queue_take), and the seen characters are of that one alone. The ones it had ended before stand
//     whole (29.12.2026: Stop on the empty new answer took the finished one above it off the screen). taken(op) — the
//     server took the Stop: what it still calls done is whole.
//   LexStop.deliver(send, { pauses, wait, within, now }) → the answer of send(ms), asked again after each pause till the server
//     took it (at once, at 1, 3, 6 and 9 s; ms — how long one attempt may wait), no longer than WITHIN_MS (10 s); a refusal
//     for good (4xx) is not asked again
(function (root) {
  'use strict';

  const WHO = ['turn', 'agent', 'task'];
  // How long after a Stop went through a copy that still says it works is drawn stopped (agent only: a turn and a task
  // are rewritten by the server's own read).
  const AFTER_MS = 15000;
  const AFTER = { turn: 0, agent: AFTER_MS, task: 0 };
  const WORDS = 'Not stopped. ';

  function fieldWho(profile, o) {
    const s = o || {};
    if (s.answering) return 'turn';
    if (profile && profile.stop === 'agent' && s.agentWorks) return 'agent';
    // A development task running in the chat (05.12.2026): the field's Stop stops it too, as the Stop under its row.
    if (s.task != null && s.task !== '' && Number.isFinite(Number(s.task))) return 'task';
    return null;
  }

  // The field's button carries a number: a turn — its request (as it always did), the others — «who:key».
  const idOf = (who, key) => (who === 'turn' ? String(key == null ? '' : key) : `${who}:${key}`);
  function parse(id) {
    const s = String(id == null ? '' : id);
    for (const who of WHO) if (who !== 'turn' && s.startsWith(who + ':')) return { who, key: s.slice(who.length + 1) };
    return { who: 'turn', key: s };
  }

  function why(err) {
    const m = String((err && err.message) || (typeof err === 'string' ? err : '') || '').trim();
    const said = /"message"\s*:\s*"([^"]+)"/.exec(m);
    if (said) return said[1];
    if (/failed to fetch|load failed|networkerror|aborted|timed out/i.test(m)) return 'No connection to the server.';
    const http = /^HTTP (\d{3})\b/.exec(m);
    return http ? `The server answered ${http[1]}.` : (m || 'Try again.');
  }
  function refusal(err) {
    if (err && typeof err.words === 'string') return err.words;
    const w = why(err);
    return w.startsWith(WORDS) ? w : WORDS + w;
  }

  // ── The answers stopped on this page ──────────────────────────────────────
  const ENDED_MS = 5000;
  const KEPT = 300;
  const stops = new Map();    // op → { seen — the characters seen, uid — the answer they are of (null — any) }
  const ends = new Map();     // op → the moment it ended here
  function keep(map, key, value) {
    map.delete(key);
    map.set(key, value);
    if (map.size > KEPT) map.delete(map.keys().next().value);
  }
  const turns = {
    stop(op, seen, uid) {
      if (op) keep(stops, String(op), { seen: Math.max(0, Math.round(Number(seen)) || 0), uid: uid ? String(uid) : null });
    },
    release(op) { stops.delete(String(op)); },
    stopped(op) { return !!op && stops.has(String(op)); },
    // A turn of a reading (opId, live, state, text): the same one when it was not stopped here.
    asStopped(t) {
      if (!t || !t.opId || !stops.has(String(t.opId))) return t;
      const { seen, uid, taken } = stops.get(String(t.opId));
      if (taken && !t.live && t.state === 'done') return t;
      // Another answer of the same turn: ended before the stopped one — whole, as the server says; begun after it, while
      // the press was on its way — with the words the server left in it, never going on.
      if (uid && t.uid && String(t.uid) !== uid) return t.live ? Object.assign({}, t, { live: null, state: 'stopped' }) : t;
      const text = String(t.text || '');
      if (!t.live && t.state === 'stopped' && text.length <= seen) return t;
      return Object.assign({}, t, { live: null, state: 'stopped', text: text.slice(0, seen) });
    },
    // The server took the Stop: an answer it still calls done had ended whole before it (the turn had read a message while
    // the press was on its way, and the Stop was of the next answer) — it stands as the server has it.
    taken(op) { const s = stops.get(String(op)); if (s) s.taken = true; },
    end(op) { if (op) keep(ends, String(op), Date.now()); },
    ended(op) { const at = ends.get(String(op)); return at !== undefined && Date.now() - at < ENDED_MS; },
  };

  // The attempts: at once, at 1, 3, 6 and 9 s; whatever is not taken in WITHIN_MS is not taken — the person hears it then.
  const PAUSES = [1000, 2000, 3000, 3000];
  const WITHIN_MS = 10000;
  const TRY_MS = 4000;
  const forGood = (err) => { const n = err && Number(err.status); return n >= 400 && n < 500 && ![401, 408, 425, 429].includes(n); };
  async function deliver(send, o) {
    const pauses = (o && o.pauses) || PAUSES;
    const wait = (o && o.wait) || ((ms) => new Promise((done) => setTimeout(done, ms)));
    const now = (o && o.now) || (() => Date.now());
    const end = now() + ((o && o.within) || WITHIN_MS);
    for (let i = 0; ; i += 1) {
      // send(ms) — the longest this attempt may wait for its answer.
      try { return await send(Math.max(500, Math.min(TRY_MS, end - now()))); } catch (err) {
        if (forGood(err) || i >= pauses.length || now() + pauses[i] >= end) throw err;
        await wait(pauses[i]);
      }
    }
  }

  function create(o) {
    const doors = (o && o.doors) || {};
    const changed = (o && typeof o.changed === 'function') ? o.changed : () => {};
    const held = new Map();   // 'who:key' → the moment the hold ends; Infinity while the press is on its way
    const k = (who, key) => `${who}:${key}`;
    function holding(who, key) {
      const until = held.get(k(who, key));
      if (!until) return false;
      if (until !== Infinity && Date.now() > until) { held.delete(k(who, key)); return false; }
      return true;
    }
    const pending = (who, key) => held.get(k(who, key)) === Infinity;
    function settle(who, key) { if (!pending(who, key)) held.delete(k(who, key)); }
    function forget(who, key) { held.delete(k(who, key)); }
    async function stop(who, key) {
      const door = doors[who];
      if (typeof door !== 'function' || pending(who, key)) return false;
      held.set(k(who, key), Infinity);
      changed(who, key);
      try {
        await door(key);
      } catch (err) {
        held.delete(k(who, key));
        changed(who, key);
        const words = refusal(err);
        const e = new Error(words);
        e.words = words;
        throw e;
      }
      const after = AFTER[who] || 0;
      if (after > 0) held.set(k(who, key), Date.now() + after);
      else held.delete(k(who, key));
      changed(who, key);
      return true;
    }
    return { stop, holding, pending, settle, forget };
  }

  root.LexStop = { WHO, AFTER_MS, fieldWho, idOf, parse, refusal, create, turns, deliver };
})(typeof window !== 'undefined' ? window : globalThis);
