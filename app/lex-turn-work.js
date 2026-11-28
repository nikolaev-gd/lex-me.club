// lex-turn-work.js — what the model does around its answer, drawn over it (28.11.2026, Gennady's mockup «Лента Lex:
// особое для ИИ»): how long it thought, the steps of its work, and the box of a failure under it. One file for the
// page lex-me.club/app and the Mac app (the same page); the iPhone draws the same parts in Swift with the same words
// (ios/Lex/STANDARD.md, В7.98–В7.100). The extension does not load it (deferred surface): it keeps its grey line.
//
// The data:
//   - the stream: lex_proxy_think { phase: 'start' } and { phase: 'done', ms } (llm-proxy, _shared/think-span.ts),
//     lex_proxy_tool { phase: 'start', id, name, label, line?, cc? } and { phase: 'done', id, name, ok, ms };
//   - an answer read from history: lex_turn_steps_of(p_chat_key, p_turn_uids) → { turn_uid: [step, …] }, a step
//     { seq, id, name, label, line, cc, started_at, done_at, ok, ms } (supabase/migrations/chat_turn_steps_of.sql).
//     The step named 'think' is the thinking (its ms); every other one is a step of the work.
//
// LexTurnWork gives:
//   create() → { node, think(phase, ms), step(msg), stop(), set(rows, { running }), finish(), empty(), rows() }
//       node — `.lex-turn-work`, to stand over the bubble of the answer; it is empty (hidden) until something comes.
//       think('start') — «Thinking…» with a shimmer; think('done', ms) — «Thought for Ns».
//       step(msg) — a frame of the work: start adds a running step, done marks it Done or Error with its ms.
//       stop() — Stop pressed: the steps still running become Stopped, a thinking still running ends.
//       finish() — the answer ended: the head «Working · step i of n» becomes «N steps», folded.
//       set(rows, { running }) — the steps of an answer read from the server (fromRows).
//       rows() — what is drawn, as rows of the server: an answer drawn anew is set from them.
//   fromRows(rows, { running }) → { think: { ms } | null, steps: [{ id, label, status, ms }] }
//   thoughtWords(ms), stepsWords(steps, { running }), statusWords(status), msWords(ms) — the words, one place
//   errorBox({ net, text, onRetry }) → `.lex-turn-fail`: «Something went wrong» or «Connection lost», the text, Retry
//   isNetError(text) — a failure of the network (no connection, a fetch that broke), not of the model or the server
(function (global) {
  'use strict';

  const STATUS = { done: 'Done', error: 'Error', running: 'Running', pending: 'Pending', stopped: 'Stopped' };
  const SVG = 'http://www.w3.org/2000/svg';

  function make(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function icon(paths, o) {
    const s = document.createElementNS(SVG, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', String((o && o.size) || 16));
    s.setAttribute('height', String((o && o.size) || 16));
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', String((o && o.width) || 1.8));
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    s.setAttribute('aria-hidden', 'true');
    if (o && o.cls) s.setAttribute('class', o.cls);
    for (const d of paths) {
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('d', d);
      s.appendChild(p);
    }
    return s;
  }
  const ICON = {
    spark: () => icon(['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z', 'M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z']),
    list: () => icon(['M4 6h10M4 12h16M4 18h8']),
    chev: () => icon(['M6 9l6 6 6-6'], { size: 14, width: 2, cls: 'lex-steps-chev' }),
    done: () => icon(['M5 12.5l4.5 4.5L19 7'], { width: 2.2 }),
    error: () => icon(['M6 6l12 12M18 6L6 18'], { width: 2.2 }),
    stopped: () => icon(['M7 7h10v10H7z'], { size: 14, width: 2 }),
    pending: () => icon(['M12 4a8 8 0 1 1 0 16a8 8 0 1 1 0-16'], { size: 14, width: 2, cls: 'is-dashed' }),
    alert: () => icon(['M12 4l9 16H3z', 'M12 10v4M12 17v.5'], { size: 18, width: 2 }),
  };
  function spinner() {
    return make('span', 'lex-busy-ring is-inline lex-spin is-12');
  }

  // ── the words ───────────────────────────────────────────────────────────────
  // «Thought for 12s»: whole seconds, at least 1; from a minute — «Thought for 1m 5s».
  function thoughtWords(ms) {
    const s = Math.max(1, Math.round((Number(ms) || 0) / 1000));
    if (s < 60) return `Thought for ${s}s`;
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `Thought for ${m}m${r ? ` ${r}s` : ''}`;
  }
  // The ms of a step: «850 ms», «1.2s», «14s», «2m 5s».
  function msWords(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n < 0) return '';
    if (n < 1000) return `${Math.round(n)} ms`;
    if (n < 10000) return `${(Math.round(n / 100) / 10).toFixed(1)}s`;
    const s = Math.round(n / 1000);
    if (s < 60) return `${s}s`;
    return `${Math.floor(s / 60)}m${s % 60 ? ` ${s % 60}s` : ''}`;
  }
  const statusWords = (st) => STATUS[st] || STATUS.done;
  // The head of the block: while it works — «Working · step 2 of 4» (the first step still running); after the answer —
  // «1 step», «4 steps», then « · 1 failed» (red, `bad`) and « · stopped».
  function stepsWords(steps, o) {
    const list = Array.isArray(steps) ? steps : [];
    const n = list.length;
    const failed = list.filter((s) => s.status === 'error').length;
    const run = list.findIndex((s) => s.status === 'running');
    if (o && o.running && run >= 0) return { text: `Working · step ${run + 1} of ${n}`, bad: '' };
    const stopped = list.some((s) => s.status === 'stopped');
    return {
      text: `${n} ${n === 1 ? 'step' : 'steps'}${stopped ? ' · stopped' : ''}`,
      bad: failed ? `· ${failed} failed` : '',
    };
  }
  const labelOf = (s) => String((s && (s.line || s.label || s.name)) || 'Step').trim() || 'Step';

  // A row of the server → its status. ok true — Done, false — Error; ended with no word of its own (the turn was
  // closed around it: Stop, a broken stream) — Stopped; still open — Running while the answer runs, else Stopped.
  function statusOfRow(r, running) {
    if (r.ok === true) return 'done';
    if (r.ok === false) return 'error';
    if (r.done_at) return 'stopped';
    return running ? 'running' : 'stopped';
  }
  function fromRows(rows, o) {
    const running = !!(o && o.running);
    let think = null;
    const steps = [];
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r || typeof r !== 'object') continue;
      if (r.name === 'think' || r.id === 'think') {
        if (!think) think = r.done_at || r.ok != null ? { ms: Number(r.ms) || 0, running: false } : { ms: 0, running };
        continue;
      }
      steps.push({ id: String(r.id || r.seq || steps.length), label: labelOf(r), status: statusOfRow(r, running),
        ms: Number.isFinite(Number(r.ms)) && r.ms != null ? Number(r.ms) : null });
    }
    return { think, steps };
  }

  // ── the block over an answer ────────────────────────────────────────────────
  function create() {
    const node = make('div', 'lex-turn-work');
    node.hidden = true;
    const model = { think: null, steps: [], running: true, open: false };

    function paint() {
      const kids = [];
      if (model.think) {
        const t = model.think;
        const row = make('div', 'lex-think');
        row.setAttribute('role', 'status');
        row.dataset.state = t.running ? 'running' : 'done';
        row.append(ICON.spark(), make('span', `lex-think-words${t.running ? ' is-shimmer' : ''}`, t.running ? 'Thinking…' : thoughtWords(t.ms)));
        kids.push(row);
      }
      if (model.steps.length) {
        const box = make('div', 'lex-steps');
        const w = stepsWords(model.steps, { running: model.running });
        const head = make('button', 'lex-steps-head');
        head.type = 'button';
        head.setAttribute('aria-expanded', String(model.open));
        head.append(ICON.list(), make('span', 'lex-steps-words', w.text));
        if (w.bad) head.append(make('span', 'lex-steps-bad', w.bad));
        head.append(ICON.chev());
        head.addEventListener('click', () => { model.open = !model.open; paint(); });
        box.append(head);
        if (model.open) {
          const ol = make('ol', 'lex-steps-list');
          for (const s of model.steps) {
            const li = make('li', `lex-step is-${s.status}`);
            li.dataset.status = s.status;
            const mark = make('span', 'lex-step-mark');
            mark.append(s.status === 'running' ? spinner() : (ICON[s.status] || ICON.done)());
            li.append(mark, make('span', 'lex-step-label', s.label), make('span', 'lex-step-status', statusWords(s.status)));
            const ms = s.ms != null ? msWords(s.ms) : '';
            if (ms) li.append(make('span', 'lex-step-ms', ms));
            ol.append(li);
          }
          box.append(ol);
        }
        kids.push(box);
      }
      node.replaceChildren(...kids);
      node.hidden = !kids.length;
    }

    return {
      node,
      think(phase, ms) {
        if (phase === 'start') {
          if (model.think) return;
          model.think = { running: true, ms: 0, at: Date.now() };
        } else if (phase === 'done') {
          const at = model.think && model.think.at;
          const n = Number.isFinite(Number(ms)) ? Number(ms) : (at ? Date.now() - at : 0);
          model.think = { running: false, ms: n };
        } else return;
        paint();
      },
      step(msg) {
        if (!msg || (msg.phase !== 'start' && msg.phase !== 'done')) return;
        const id = String(msg.id || '');
        // A frame of work ends the thinking that ran before it (the server says so too, by lex_proxy_think done).
        if (model.think && model.think.running && msg.phase === 'start') model.think = { running: false, ms: Date.now() - (model.think.at || Date.now()) };
        if (msg.phase === 'start') {
          const known = id && model.steps.find((s) => s.id === id);
          if (known) known.label = labelOf(msg);
          else model.steps.push({ id: id || `s${model.steps.length + 1}`, label: labelOf(msg), status: 'running', ms: null, at: Date.now() });
        } else {
          const s = id ? model.steps.find((x) => x.id === id) : model.steps.find((x) => x.status === 'running');
          if (!s) return;
          s.status = msg.ok === false ? 'error' : 'done';
          s.ms = Number.isFinite(Number(msg.ms)) && msg.ms != null ? Number(msg.ms) : (s.at ? Date.now() - s.at : null);
        }
        paint();
      },
      stop() {
        for (const s of model.steps) if (s.status === 'running' || s.status === 'pending') s.status = 'stopped';
        if (model.think && model.think.running) model.think = { running: false, ms: Date.now() - (model.think.at || Date.now()) };
        model.running = false;
        paint();
      },
      finish() {
        if (model.think && model.think.running) model.think = { running: false, ms: Date.now() - (model.think.at || Date.now()) };
        // An answer that ended while a step had no «done»: the server closed it with the turn.
        for (const s of model.steps) if (s.status === 'running') s.status = 'stopped';
        model.running = false;
        paint();
      },
      set(rows, o) {
        const v = fromRows(rows, o);
        model.think = v.think;
        model.steps = v.steps;
        model.running = !!(o && o.running);
        paint();
      },
      empty: () => !model.think && !model.steps.length,
      // What is drawn, as rows of lex_turn_steps_of (set(rows) draws it again): a finished answer drawn anew keeps it.
      rows() {
        const out = [];
        if (model.think && !model.think.running) out.push({ id: 'think', name: 'think', ok: true, ms: model.think.ms, done_at: 'here' });
        for (const s of model.steps) {
          out.push({ id: s.id, label: s.label, ms: s.ms,
            ok: s.status === 'done' ? true : s.status === 'error' ? false : null,
            done_at: s.status === 'running' || s.status === 'pending' ? null : 'here' });
        }
        return out;
      },
    };
  }

  // ── the box of a failure ────────────────────────────────────────────────────
  const NET_RE = /Failed to fetch|Load failed|NetworkError|network connection was lost|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|No connection|net::|offline|The Internet connection appears to be offline/i;
  function isNetError(text) {
    if (global.navigator && global.navigator.onLine === false) return true;
    return NET_RE.test(String(text || ''));
  }
  // «Something went wrong» (the model or the server failed) or «Connection lost» (the network), the words of
  // lex-error-text.js under it, Retry — the second button (В7.7) — when the caller can ask again.
  function errorBox(o) {
    const root = make('div', 'lex-turn-fail');
    root.setAttribute('role', 'alert');
    root.dataset.kind = o && o.net ? 'net' : 'model';
    const words = make('div', 'lex-turn-fail-words');
    words.append(make('b', 'lex-turn-fail-title', o && o.net ? 'Connection lost' : 'Something went wrong'));
    // A broken network says nothing useful in its own words («TypeError: Failed to fetch»): the box says what to do.
    const text = o && o.net ? 'The answer stopped coming. Check the internet and try again.' : (o && o.text);
    if (text) words.append(make('span', 'lex-turn-fail-text', String(text)));
    root.append(ICON.alert(), words);
    if (o && typeof o.onRetry === 'function' && global.LexMessage && global.LexMessage.button) {
      const b = global.LexMessage.button({ label: 'Retry' });
      b.dataset.role = 'retry';
      b.addEventListener('click', () => { b.disabled = true; o.onRetry(); });
      root.append(b);
    }
    return root;
  }

  global.LexTurnWork = { create, fromRows, thoughtWords, stepsWords, statusWords, msWords, errorBox, isNetError, STATUS };
})(typeof window !== 'undefined' ? window : globalThis);
