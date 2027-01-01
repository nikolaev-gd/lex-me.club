// lex-turn-work.js — what the model does around its answer, drawn over it (28.11.2026, Gennady's mockup «Лента Lex:
// особое для ИИ»): how long it thought, the steps of its work, the box of a failure under it, the card of a task it
// gave an agent, the sources of its facts, and the card of what it did itself. One file for the page lex-me.club/app and the Mac app (the same page);
// the iPhone draws the same parts in Swift with the same words (ios/Lex/STANDARD.md, В7.98–В7.100, В7.104–В7.106). The extension does not load it (deferred surface):
// its line of a step carries the same sign «Lex thinks» (LexBusy.thinkSign, В7.137).
//
// The data:
//   - the stream: lex_proxy_think { phase: 'start' } and { phase: 'done', ms } (llm-proxy, _shared/think-span.ts),
//     lex_proxy_tool { phase: 'start', id, name, label, line?, cc? } and { phase: 'done', id, name, ok, ms };
//   - an answer read from history: lex_turn_steps_of(p_chat_key, p_turn_uids) → { turn_uid: [step, …] }, a step
//     { seq, id, name, label, line, cc, started_at, done_at, ok, ms } (supabase/migrations/chat_turn_steps_of.sql).
//     The step named 'think' is the thinking (its ms); every other one is a step of the work.
//
// LexTurnWork gives:
//   create({ fold, onUnder }) → { node, tail, begin(sign), think(phase, ms), step(msg), wait(on), boot(on), text(), grew(), stop(), set(rows, { running }),
//       finish(o), empty(), rows() }
//       wait(on) — the turn waits in the queue for a free place (lex_proxy_wait): the still dot «in queue» and «In queue» in
//       place of the sign and the words, until wait(false), the first words or the end.
//       boot(on) — the Mac starts Claude Code for this turn (lex_proxy_boot, 16.12.2026): the grey breathing dot and
//       «Connecting…» in place of the sign, until boot(false), the model's first event (thinking, a step) or words, or the end.
//       node — `.lex-turn-work`, to stand over the bubble of the answer; it is empty (hidden) until begin() or a frame.
//       tail — `.lex-turn-work-tail`, to stand in the kept place of the row of the actions under the answer (the caller puts
//       it there): from the first words while the turn lives, the sign «Lex thinks» under the last words, and beside it the
//       words of a step that runs after them (06.12.2026, «знак стоит, пока ход жив»); gone with the end, where the row comes.
//       fold false — a chat of a person, a group, an order or a feed: the line over the answer goes at the first words and
//       nothing is folded (the steps of these chats are not read from the server; their live steps come by the stream or
//       the follow of the answer and stand in the tail).
//       onUnder(node) — called once when the first step of the work comes after the first words (fold true): `node` is
//       a new one from then on, and the caller puts it under the words (the fold «1 шаг» never comes over words that are read).
//       begin() — the answer was asked (Send, an answer followed from the server): the sign «Lex thinks» alone.
//       begin(sign) — the same with the sign the answer before it in this turn gave (finish({ keepSign })): one node.
//       think('start') / think('done', ms) — the thinking: the sign alone while it runs.
//       step(msg) — a frame of the work: start adds a running step, done marks it Done or Error with its ms.
//       grew() — words of the answer came (received, not yet shown): a step that runs since before them is over for the
//       reader (Claude Code leaves its step open until the next one), its words leave the tail.
//       stop() — Stop pressed: the steps still running become Stopped, a thinking still running ends.
//       finish() — the answer ended: the head «Working · step i of n» becomes «N steps», folded.
//       finish({ keepSign: true }) — the same, and the node of its sign is taken out and returned (or null): the turn goes
//       on in a new answer under the messages it read (took), and the sign moves there.
//       set(rows, { running }) — the steps of an answer read from the server (fromRows).
//       rows() — what is drawn, as rows of the server: an answer drawn anew is set from them.
//   fromRows(rows, { running }) → { think: { ms } | null, steps: [{ id, label, status, ms }] }
//       helper(msg) — a frame of a helper of the turn (STREAM_HELPER: kind 'helper' { id, steps, ms, now, status, error?,
//       summary? } or kind 'step' { parent, id, phase, … }): the line of the helper (В7.138) while the answer has no words.
//       o.helpers — called once when the steps of the helpers are wanted and not here (the folded list or a helper opened
//       on an answer read from the server): the caller reads them (lex_turn_steps_of with p_with_helpers) and set()s them.
//   fromRows(rows, { running }) → { think: { ms } | null, steps: [{ id, label, status, ms, help? }], read } — a row with
//       `parent` is a step of a helper (in the list of its helper, not in the count), `meta` the helper's totals
//   helperWords(help, { live, fold }), helpersWords(n), spanWords — the words of В7.138, one place
//   thoughtWords(ms), stepsWords(steps, { running }), statusWords(status), msWords(ms) — the words, one place
//   errorBox({ net, text, onRetry }) → `.lex-turn-fail`: «Something went wrong» or «Connection lost», the text, Retry
//   isNetError(text) — a failure of the network (no connection, a fetch that broke), not of the model or the server
//   isTask(mark), tasksOf(marks), taskView(mark, line), taskCard(view, { onOpen }), taskCards({ read, open }) →
//       { node(mark), refresh(signal), live(), reset() } — the card of a task given to an agent (В7.104, below)
//   isSources(mark), sourcesOf(marks), citesOf(mark), sourcesView(mark, { open, lit, onToggle }), sources({ root }) →
//       { node(mark), show(uid, n), reset() } — the sources of an answer and its numbers in the words (В7.105, below)
//   isDeed(mark), deedsOf(marks), deedView(mark, press), deedCard(view, { onUndo }), deedCards({ undo, apply }) →
//       { node(mark), reset() } — the card of what Lex did itself, «Поставил» with «Отменить» (В7.106, below)
(function (global) {
  'use strict';

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('work: ' + place, err, code); };

  // The line over the answer while the Mac starts Claude Code for the turn (lex_proxy_boot, 16.12.2026); the iPhone's
  // AnswerFlow.bootWords — the same word (dev-tools/hod-svodka-cases.json «line»).
  const BOOT_WORDS = 'Connecting…';
  // The model thinks (29.12.2026, Gennady: «сначала появляются три точки, а потом… появляется thinking сразу справа. Можно так же
  // сделать?»): beside the sign from the provider's own block of thinking on. The sign alone — sent, the model has not begun.
  const THINK_NOW = 'Thinking…';
  const STATUS = { done: 'Done', error: 'Error', running: 'Running', pending: 'Pending', stopped: 'Stopped' };
  const SVG = 'http://www.w3.org/2000/svg';

  // A text with its links (lex-links.js): an address, a mail, a phone in it opens, as in a message.
  function linked(tag, cls, text, o) {
    const n = make(tag, cls);
    if (global.LexLinks) global.LexLinks.into(n, text || '', null, o); else n.textContent = text || '';
    return n;
  }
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
    // while the answer runs the words keep their form between two steps too (the last step stays the current one
    // until the next starts): «1 step» between them and back would move the chevron after the words to and fro
    if (o && o.running && n) return { text: `Working · step ${run >= 0 ? run + 1 : n} of ${n}`, bad: '' };
    const stopped = list.some((s) => s.status === 'stopped');
    return {
      text: `${n} ${n === 1 ? 'step' : 'steps'}${stopped ? ' · stopped' : ''}`,
      bad: failed ? `· ${failed} failed` : '',
    };
  }
  const labelOf = (s) => String((s && (s.line || s.label || s.name)) || 'Step').trim() || 'Step';
  // The words of the work since 05.12.2026 (Gennady: plain human Russian, no «Done», no ms, no counter): the line while it
  // works — what the step says (the server writes it, platforma/claude-code workLine, llm-proxy brain tools), no word at
  // all while it only thinks (the sign speaks, В7.137); folded — «3 шага».
  function stepCountWords(n) {
    const k = Math.abs(Number(n) || 0);
    const t = k % 100;
    const u = k % 10;
    const w = t >= 11 && t <= 14 ? 'шагов' : u === 1 ? 'шаг' : u >= 2 && u <= 4 ? 'шага' : 'шагов';
    return `${k} ${w}`;
  }
  // What a step says to the reader: the server's line, the label without the old «Extended Mind: » (an answer written
  // before 05.12.2026), Claude Code's thinking step — «Думаю». '' — a step with nothing to say (the server gives no words
  // for a tool the reader has nothing to do with: the state of an agent's chat, the search of tools).
  function stepWords(s) {
    if (!s) return '';
    if (s.name === 'thinking') return 'Думаю';
    const raw = String(s.line || s.label || '').trim();
    const v = raw.replace(/^Extended Mind:\s*/i, '').trim();
    return v;
  }

  // ── the turn in order: words — a fold of steps — words (16.12.2026, «ход как в Claude Code», вариант A «Сводка словами»)
  // The model writes a turn in order, and the feed keeps it: the steps between two pieces of words are one fold where they
  // were made, and its head says in words what was done — «Смотрел базу 5 раз, 1 сбой ›», «Запустил 3 команды, 1 помощник ›»
  // (Claude Code: «Read 3 files, ran 2 commands»). Where a step stands — its `pos`, how many characters of the answer were
  // written when it began (the server keeps it, chat_turn_steps_pos.sql; live — the words received by its frame). The plan
  // of the work (the tasks of Claude Code) is its own block «План · 2 из 4» at the place of its first call; the thinking before the first
  // words is the quiet line «Думал 6 с». A step written before the order was kept has no pos: such an answer has one fold
  // over its words, in these words.
  const plural = (n, one, few, many) => {
    const k = Math.abs(Number(n) || 0) % 100;
    const u = k % 10;
    return k >= 11 && k <= 14 ? many : u === 1 ? one : u >= 2 && u <= 4 ? few : many;
  };
  const times = (c) => `${c} ${plural(c, 'раз', 'раза', 'раз')}`;
  // The kinds of a step, by its tool; the words of a kind for its count. A step of the database's own loop (not Claude
  // Code: its tool has no prefix) looks into the base too.
  const KINDS = [
    { k: 'base', test: (s) => /^mcp__baza__/.test(s.name) || (!s.cc && !!s.name && !/^(Agent|Task|thinking|think)$/.test(s.name)),
      say: (c) => (c === 1 ? 'смотрел базу' : `смотрел базу ${times(c)}`) },
    { k: 'cmd', test: (s) => s.name === 'Bash', say: (c) => `запустил ${c} ${plural(c, 'команду', 'команды', 'команд')}` },
    { k: 'web', test: (s) => s.name === 'WebSearch', say: (c) => (c === 1 ? 'искал в интернете' : `искал в интернете ${times(c)}`) },
    { k: 'page', test: (s) => s.name === 'WebFetch', say: (c) => `прочитал ${c} ${plural(c, 'страницу', 'страницы', 'страниц')}` },
    { k: 'read', test: (s) => s.name === 'Read', say: (c) => `прочитал ${c} ${plural(c, 'файл', 'файла', 'файлов')}` },
    { k: 'edit', test: (s) => /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(s.name), say: (c) => `изменил ${c} ${plural(c, 'файл', 'файла', 'файлов')}` },
    { k: 'grep', test: (s) => /^(Grep|Glob)$/.test(s.name), say: (c) => (c === 1 ? 'искал в файлах' : `искал в файлах ${times(c)}`) },
    { k: 'tg', test: (s) => /^mcp__telegram__/.test(s.name), say: (c) => (c === 1 ? 'смотрел Telegram' : `смотрел Telegram ${times(c)}`) },
    { k: 'ya', test: (s) => /^mcp__yandex__/.test(s.name), say: (c) => (c === 1 ? 'смотрел Яндекс' : `смотрел Яндекс ${times(c)}`) },
    { k: 'hands', test: (s) => /^mcp__ruki__/.test(s.name), say: (c) => (c === 1 ? 'работал в браузере' : `работал в браузере ${times(c)}`) },
    { k: 'ask', test: (s) => s.name === 'AskUserQuestion', say: (c) => (c === 1 ? 'задал вопрос' : `задал ${c} ${plural(c, 'вопрос', 'вопроса', 'вопросов')}`) },
  ];
  const OTHER = { k: 'other', say: (c) => `сделал ${stepCountWords(c)}` };
  const kindOf = (s) => KINDS.find((x) => x.test({ name: String((s && s.name) || ''), cc: !!(s && s.cc) })) || OTHER;
  // «Смотрел базу 5 раз, 1 сбой», «Запустил 3 команды, 1 помощник», «Смотрел базу 18 раз, запустил 12 команд, прочитал 9
  // страниц, ещё 4 шага, 2 сбоя»: up to three kinds, the most first; then the helpers, then the failures.
  function summaryWords(steps) {
    const list = Array.isArray(steps) ? steps : [];
    const count = new Map();
    let helpers = 0;
    let stopped = 0;
    let fails = 0;
    for (const s of list) {
      if (!s) continue;
      if (isHelperStep(s)) {
        helpers += 1;
        const st = s.help ? s.help.status : (s.status === 'error' ? 'failed' : s.status);
        if (st === 'failed' || st === 'error') fails += 1;
        if (st === 'stopped') stopped += 1;
        continue;
      }
      if (s.status === 'error') fails += 1;
      const kind = kindOf(s);
      const c = count.get(kind) || { n: 0, at: count.size };
      c.n += 1;
      count.set(kind, c);
    }
    const kinds = [...count].sort((a, b) => b[1].n - a[1].n || a[1].at - b[1].at);
    const parts = kinds.slice(0, 3).map(([kind, c]) => kind.say(c.n));
    const rest = kinds.slice(3).reduce((n, [, c]) => n + c.n, 0);
    if (rest) parts.push(`ещё ${stepCountWords(rest)}`);
    if (helpers) parts.push(helpers === 1 && stopped === 1 ? '1 помощник остановлен' : `${helpers} ${plural(helpers, 'помощник', 'помощника', 'помощников')}`);
    if (fails) parts.push(`${fails} ${plural(fails, 'сбой', 'сбоя', 'сбоев')}`);
    const t = parts.join(', ');
    return t ? t[0].toUpperCase() + t.slice(1) : '';
  }
  // «Думал 6 с», from a minute «Думал 2 мин».
  function thinkWords(ms) {
    const sec = Math.max(1, Math.round((Number(ms) || 0) / 1000));
    return sec < 60 ? `Думал ${sec} с` : `Думал ${Math.floor(sec / 60)} мин`;
  }
  // The steps of a turn laid out by their places: `top` — before the first words (and every step of an answer whose places
  // are not known), `groups` — [{ pos, steps }] after them, `plan` — { pos, items } (the last list at the place of the
  // first call), `think` — the ms of the thinking before the first words (null — none).
  const isThinking = (s) => s && (s.name === 'thinking' || s.name === 'think');
  // the calls of the list of tasks of Claude Code (TaskCreate, TaskUpdate; TodoWrite before 2.1) are the plan, not steps
  const isPlan = (s) => !!s && /^(TodoWrite|TaskCreate|TaskUpdate|TaskGet|TaskList)$/.test(String(s.name || ''));
  function layoutOf(steps) {
    const list = Array.isArray(steps) ? steps : [];
    const known = list.some((s) => s && s.pos != null);
    const top = [];
    const groups = new Map();
    let plan = null;
    let planPos = null;
    let think = 0;
    let thinkN = 0;
    for (const s of list) {
      if (!s) continue;
      const pos = known && s.pos != null ? Math.max(0, Number(s.pos) || 0) : 0;
      if (isThinking(s)) {
        if (pos === 0 && s.status !== 'running' && (known || thinkN === 0)) { think += Number(s.ms) || 0; thinkN += 1; }
        continue;
      }
      if (isPlan(s)) {
        if (planPos == null) planPos = pos;
        if (Array.isArray(s.plan) && s.plan.length) plan = s.plan;
        continue;
      }
      if (pos === 0) top.push(s);
      else {
        if (!groups.has(pos)) groups.set(pos, []);
        groups.get(pos).push(s);
      }
    }
    return {
      top,
      groups: [...groups].map(([pos, g]) => ({ pos, steps: g })).sort((a, b) => a.pos - b.pos),
      plan: plan ? { pos: planPos || 0, items: plan } : null,
      think: thinkN ? think : null,
    };
  }
  // «План · 2 из 4».
  const planWords = (items) => `План · ${items.filter((x) => x && x.s === 'done').length} из ${items.length}`;

  // ── the helpers of a turn (В7.138, 06.12.2026) ─────────────────────────────
  // A helper is a subagent of Claude Code started by its tool Agent (Task before): its call is a step of the turn
  // («Помощник: <описание>»), its own steps come by frames of their own and are kept with `parent` = the id of the call.
  const HELPER_TOOL = /^(Agent|Task)$/;
  const isHelperStep = (s) => !!s && (!!s.help || HELPER_TOOL.test(String(s.name || '')));
  // «1 помощник работает», «2 помощника работают», «5 помощников работают», «21 помощник работает».
  function helpersWords(n) {
    const k = Math.abs(Number(n) || 0);
    const t = k % 100;
    const u = k % 10;
    if (t >= 11 && t <= 14) return `${k} помощников работают`;
    if (u === 1) return `${k} помощник работает`;
    if (u >= 2 && u <= 4) return `${k} помощника работают`;
    return `${k} помощников работают`;
  }
  // The time of a helper: under a minute «N с», then «N мин» (whole minutes, down).
  function helpTime(ms) {
    const sec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    return sec < 60 ? `${sec} с` : `${Math.floor(sec / 60)} мин`;
  }
  // The name of a helper: its words without «Помощник: » (a line of the list of several helpers), or with it.
  function helperName(label, prefix) {
    const bare = String(label || '').replace(/^Помощник:\s*/, '').trim();
    if (!prefix) return bare || 'Помощник';
    return bare ? `Помощник: ${bare}` : 'Помощник';
  }
  // The faint words after the name: « · готово · 12 шагов · 3 мин». live — the time runs on from the last frame;
  // fold — after the answer: no «готово» (the answer is there), only the count and the time.
  function helperWords(h, o) {
    if (!h) return '';
    const live = !!(o && o.live);
    const ms = h.status === 'running' && live && h.at ? h.ms + Math.max(0, Date.now() - h.at) : h.ms;
    const out = [];
    if (!(o && o.fold)) { if (h.status === 'done') out.push('готово'); else if (h.status === 'stopped') out.push(stopWords(h)); }
    const n = Math.max(Number(h.steps) || 0, h.list ? h.list.filter((x) => !x.said).length : 0);
    if (n) out.push(stepCountWords(n));
    if (ms > 0 || h.status === 'running') out.push(helpTime(ms));
    return out.length ? ` · ${out.join(' · ')}` : '';
  }
  // «остановлен», and why when the server says it (10.12.2026, Send now: «остановлен: ты попросил ответить сейчас»).
  function stopWords(h) {
    const why = /^остановлен:\s*(.+)$/i.exec(String((h && h.error) || '').trim());
    return why ? `остановлен: ${why[1]}` : 'остановлен';
  }
  // «Не вышло: сайт не пустил программу» — the reason in its own words, a capital lowered unless a short word in capitals.
  function failWords(h) {
    const e = String((h && h.error) || '').trim();
    if (!e) return 'Не вышло';
    const low = /^[A-ZА-ЯЁ][a-zа-яё]/.test(e) ? e[0].toLowerCase() + e.slice(1) : e;
    return `Не вышло: ${low}`;
  }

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
    const list = Array.isArray(rows) ? rows.filter((r) => r && typeof r === 'object') : [];
    // the helpers' own steps (lex_turn_steps_of p_with_helpers): by the id of their call, in the order of the turn
    const kids = new Map();
    let read = false;
    for (const r of list) {
      if ('meta' in r) read = true;
      if (r.parent == null || r.parent === '') continue;
      read = true;
      const pid = String(r.parent);
      // its own words (a step `text`, chat_turn_helper_text.sql): whole from meta, a paragraph among its steps
      const said = r.name === 'text' ? String((r.meta && r.meta.text) || r.line || r.label || '').trim() : '';
      const label = said || stepWords(r);
      if (!label) continue;
      if (!kids.has(pid)) kids.set(pid, []);
      kids.get(pid).push({ id: String(r.id || r.seq), label, status: said ? 'done' : statusOfRow(r, running), ...(said ? { said: true } : {}) });
    }
    let thought = '';
    for (const r of list) {
      if (r.parent != null && r.parent !== '') continue;
      if (!thought && typeof r.thought === 'string' && r.thought) thought = r.thought;
      if (r.name === 'think' || r.id === 'think') {
        if (!think) think = r.done_at || r.ok != null ? { ms: Number(r.ms) || 0, running: false } : { ms: 0, running };
        continue;
      }
      const label = stepWords(r);
      if (!label) continue;
      const step = { id: String(r.id || r.seq || steps.length), name: String(r.name || ''), label, status: statusOfRow(r, running),
        ms: Number.isFinite(Number(r.ms)) && r.ms != null ? Number(r.ms) : null,
        // its place in the words and the plan of the work (вариант A, chat_turn_steps_pos.sql)
        pos: r.pos != null && Number.isFinite(Number(r.pos)) ? Number(r.pos) : null, plan: Array.isArray(r.plan) ? r.plan : null, cc: r.cc === true };
      const meta = r.meta && typeof r.meta === 'object' ? r.meta : null;
      const own = kids.get(step.id) || null;
      if (meta || own) {
        // its state is the helper's own (meta), never the closing of its call: several calls of Agent in a row close
        // the first call early (docs/spec/20-chat.md «Помощник над ответом»)
        const st = meta && ['running', 'done', 'failed', 'stopped'].includes(meta.status) ? meta.status
          : r.ok === false ? 'failed' : r.done_at || r.ok === true ? 'done' : running ? 'running' : 'stopped';
        step.help = {
          steps: meta && Number.isFinite(Number(meta.steps)) ? Number(meta.steps) : (own ? own.length : 0),
          ms: meta && Number.isFinite(Number(meta.ms)) ? Number(meta.ms) : (Number(r.ms) || 0),
          status: st, error: meta && meta.error ? String(meta.error) : '', summary: meta && meta.summary ? String(meta.summary) : '',
          now: null, at: 0, list: own || [],
        };
      }
      steps.push(step);
    }
    return { think, steps, read, thought };
  }

  // ── the block over an answer ────────────────────────────────────────────────
  // One sign of the work at a time (05.12.2026, Gennady: the answer by the way was noisy — the dots, «Thinking…», the
  // head «Working · step 40 of 40», «Done 0 ms», the grey line under the words, all at once; then, the same day: the grey
  // «Думаю» looks awful — a living sign like Claude's, in the yellow of Lex, the variant «Волна»). Now:
  //   - from the send and while the model only thinks — the sign «Lex thinks» alone (LexBusy.thinkSign, В7.137): three
  //     yellow dots with a wave running through them; no word, no grey dots;
  //   - while a step of the work runs — the same sign and, 8 to its right, the grey words of the step in plain Russian
  //     («Ищу в базе», «Смотрю карточку Кирилл»), changed in place: the sign does not move;
  //   - the first words are shown — the sign goes and the line folds in place into a quiet «3 шага ›» (the same height:
  //     nothing moves), a press opens the list of the steps in plain words; no status, no ms, no counter. With no step of
  //     the work (the model only thought) the line goes and the words take its place;
  //   - from the first words while the turn lives (06.12.2026, «знак стоит, пока ход жив»; Claude and ChatGPT keep a live
  //     sign under an answer whose tools still run) — the same sign under the last words (the tail, in the kept place of
  //     the row of the actions), and beside it the words of a step that runs after them («Помощник: …»); in every chat,
  //     the fold over the words quiet. The end or Stop takes it away; the row of the actions comes in its place.
  // The thinking (lex_proxy_think) is a state of the line, not a step. A step of the server named 'thinking' (Claude Code's
  // «Думаю», a step of its own on the server) is a step of the list, and the sign alone in the line.
  function create(o) {
    const fold = !(o && o.fold === false);
    // The turn in order (вариант A): the steps after the first words stand in their places between the words (slotsAt,
    // mount — lex-markdown.js slots), the fold over the words keeps only the steps before them.
    const flow = !!(o && o.flow);
    const onSlots = o && typeof o.onSlots === 'function' ? o.onSlots : null;
    const wantHelpers = o && typeof o.helpers === 'function' ? o.helpers : null;
    let node = make('div', flow ? 'lex-turn-work is-flow' : 'lex-turn-work');
    node.hidden = true;
    // The sign under the last words while the turn lives (06.12.2026): absolute in the kept place of the row of the actions,
    // so it comes and goes without moving anything; the row comes in its place at the end.
    const tail = make('div', 'lex-turn-work-tail');
    tail.hidden = true;
    const model = { think: null, steps: [], running: true, texted: false, open: false, begun: false, fold, flow, queued: false, booting: false, under: false,
      // вариант A: the folds after the words by their place, the plan opened by a press (null — as the turn: open while it runs)
      gOpen: new Set(), gShut: new Set(), planOpen: null,
      // the words of the thinking (lex_proxy_thought; `thought` of a row of thinking), and whether they are open
      thought: '', thoughtOpen: false,
      // the helpers (В7.138): which are open, which show all their steps, whether their steps are here, whether asked
      helpOpen: new Set(), helpAll: new Set(), read: false, asked: false };

    // Drawn in place (03.12.2026, «без скачков»): one row, the same node from the first frame of the work to the end of the
    // answer; it is either the line (the sign and a span) or the folded head (a button) — the same height.
    const parts = { row: null, now: null, sign: null, head: null, words: null, list: null, steps: new Map(), tsign: null, tnow: null,
      // the helpers: the head of the one helper in the row (п.1), what stands under the row (п.1–3), their blocks by id
      hhead: null, under: null, live: new Map(), folded: new Map(), tick: 0,
      // вариант A: the line «Думал N с», the plan, the folds between the words by their place, the slots drawn last
      think: null, plan: null, groups: new Map(), slotSig: '' };
    const dropSign = () => { if (parts.sign) { parts.sign.remove(); parts.sign = null; } };
    const setText = (n, text) => { if (n.textContent !== text) n.textContent = text; };
    const setAttr = (n, k, v) => { if (n.getAttribute(k) !== v) n.setAttribute(k, v); };
    const helpers = () => model.steps.filter((s) => s.help);
    // The steps of the helpers are wanted (a list or a helper opened) and not here: asked once (the caller reads them);
    // while the turn runs — at every opening (a turn followed by reads: its helper goes on, no frame brings its steps; the
    // caller asks only for such a turn, 17.12.2026).
    function askHelpers() {
      if (model.read || model.asked || !wantHelpers || !model.steps.some(isHelperStep)) return;
      model.asked = !model.running;
      try { wantHelpers(); } catch (_) { /* the list stays as it is */ }
    }
    // A press opens or folds a list (В7.138): the head pressed stands where it stood and only what is under it moves — in
    // the lane of a chat its one owner holds the node (WcLane.change o.node); elsewhere nothing scrolls by itself.
    function still(node, fn) {
      const lane = global.WcLane && node && node.closest ? node.closest('#wc-thread') : null;
      if (lane && global.WcLane.owns(lane)) global.WcLane.change('steps', fn, { node }); else fn();
    }
    function toggleHelp(c) {
      still(c.head, () => {
        if (model.helpOpen.has(c.id)) model.helpOpen.delete(c.id); else model.helpOpen.add(c.id);
        askHelpers();
        paint();
      });
    }

    // ── one helper drawn (В7.138): the head — a quiet button with its name, the faint « · N шагов · M мин» and the chevron;
    // under it the current step, or «Не вышло: …», or open — its steps (the last six, «Ещё N шагов» over them) and, when it
    // is over, the card of its result. Kept by the id of its call: a new frame changes words in place, nothing is made anew.
    function helperBlock(map, s) {
      let c = map.get(s.id);
      if (c) return c;
      c = { id: s.id };
      c.head = make('button', 'lex-help-head');
      c.head.type = 'button';
      c.name = make('span', 'lex-help-name');
      c.meta = make('span', 'lex-help-meta');
      c.head.append(c.name, c.meta, ICON.chev());
      c.head.addEventListener('click', () => toggleHelp(c));
      c.below = make('div', 'lex-help-below');
      c.items = new Map();
      map.set(s.id, c);
      return c;
    }
    // o: { live — the time runs; prefix — «Помощник: » in the name; dot — the status dot (several helpers); fold — a row of
    // a fold (no «готово», nothing under a closed one); now — a row of a fold at work: the step it is at under it, shut }
    function paintHelper(c, s, o) {
      const h = s.help || null;
      const open = model.helpOpen.has(s.id);
      const st = h ? h.status : (s.status === 'running' ? 'running' : 'done');
      c.state = st;
      if (o.dot) {
        const want = st === 'running' ? 'working' : st === 'failed' ? 'failed' : 'ended';
        if (!c.dot) {
          const S = global.LexSection;
          // its class is the dot's own (set() writes it anew at each state): the place of it is the line's (.lex-help-line > .lex-status-dot)
          c.dot = S && S.statusDot ? S.statusDot(want) : make('span', 'lex-status-dot');
        }
        if (c.dot.set) c.dot.set(want);
      } else if (c.dot) { c.dot.remove(); c.dot = null; }
      const cls = `lex-help-head${o.dot ? ' is-item' : ''}${o.fold ? ' is-fold' : ''}${st !== 'running' && o.dot ? ' is-over' : ''}`;
      if (c.head.className !== cls) c.head.className = cls;
      setText(c.name, helperName(s.label, !!o.prefix));
      setText(c.meta, h ? helperWords(h, { live: o.live, fold: o.fold }) : '');
      setAttr(c.head, 'aria-expanded', String(open));
      // what stands under the head
      const want = [];
      if (open) {
        if (!c.nest) { c.nest = make('div', 'lex-help-nest'); c.list = make('ol', 'lex-help-steps'); c.nest.append(c.list); }
        const all = (h && h.list) || [];
        const full = model.helpAll.has(s.id);
        const shown = full || all.length <= 6 ? all : all.slice(-6);
        const hidden = all.length - shown.length;
        const hiddenSteps = all.slice(0, hidden).filter((x) => !x.said).length;
        const rows = [];
        if (hidden > 0) {
          if (!c.more) {
            c.more = make('button', 'lex-help-more');
            c.more.type = 'button';
            c.more.addEventListener('click', () => still(c.head, () => { model.helpAll.add(c.id); paint(); }));
          }
          setText(c.more, hiddenSteps ? `Ещё ${stepCountWords(hiddenSteps)}` : 'Ещё');
          rows.push(c.more);
        } else if (c.more) { c.more.remove(); c.more = null; }
        const keep = new Set();
        for (const x of shown) {
          let li = c.items.get(x.id);
          if (!li) { li = make('li', x.said ? 'lex-help-step is-said' : 'lex-help-step'); c.items.set(x.id, li); }
          // What a helper said is a text to read: its addresses open.
          if (!x.said || !global.LexLinks) setText(li, x.label);
          else if (li.textContent !== x.label) { li.replaceChildren(); global.LexLinks.into(li, x.label, null, { captions: false }); }
          keep.add(x.id);
          rows.push(li);
        }
        for (const [id, li] of c.items) if (!keep.has(id)) { li.remove(); c.items.delete(id); }
        placeIn(c.list, rows);
        // over: its result in a card, or why it did not
        const over = h && h.status !== 'running';
        const tail = [];
        if (over && h.status === 'failed') {
          if (!c.err) c.err = make('div', 'lex-help-err');
          setText(c.err, failWords(h));
          tail.push(c.err);
        } else if (c.err) { c.err.remove(); c.err = null; }
        if (over && h.status !== 'failed' && h.summary) {
          if (!c.sum) { c.sum = make('div', 'lex-help-sum'); c.sum.append(make('b', '', 'Итог помощника.'), make('span', '')); }
          setText(c.sum.lastChild, ` ${h.summary}`);
          tail.push(c.sum);
        } else if (c.sum) { c.sum.remove(); c.sum = null; }
        placeIn(c.nest, [c.list].concat(tail));
        want.push(c.nest);
      } else {
        if (c.nest) { c.nest.remove(); c.nest = null; c.list = null; c.more = null; c.err = null; c.sum = null; c.items.clear(); }
        if (!o.fold && h && h.status === 'failed') {
          if (!c.fail) c.fail = make('div', 'lex-help-now is-failed');
          setText(c.fail, failWords(h));
          want.push(c.fail);
        } else if (c.fail) { c.fail.remove(); c.fail = null; }
        // the step it is at, one line with no shimmer (В7.98); none — no line
        if ((!o.fold || o.now) && h && h.status === 'running' && h.now) {
          if (!c.now) c.now = make('div', 'lex-help-now');
          setText(c.now, h.now);
          want.push(c.now);
        } else if (c.now) { c.now.remove(); c.now = null; }
      }
      placeIn(c.below, want);
      return c;
    }
    // The children of `box` become `want`, in order, the ones there kept (moved, never made anew).
    function placeIn(box, want) {
      const keep = new Set(want);
      for (const n of [...box.children]) if (!keep.has(n)) n.remove();
      let at = box.firstElementChild;
      for (const n of want) {
        if (at === n) { at = n.nextElementSibling; continue; }
        box.insertBefore(n, at);
      }
    }

    function paintList() {
      if (!model.open || !parts.head) {
        if (parts.list) { parts.list.remove(); parts.list = null; parts.steps.clear(); }
        return;
      }
      if (!parts.list) { parts.list = make('ol', flow ? 'lex-steps-list is-nest' : 'lex-steps-list'); node.append(parts.list); }
      fillList(parts.list, flow ? layoutOf(model.steps).top : model.steps, parts.steps);
    }
    // The rows of a list of steps (the fold over the words, a fold between them): kept by id, never made anew. A step that
    // failed says so under its words, red (вариант A: «не вышло»).
    function fillList(list, steps, map) {
      const want = [];
      for (const s of steps) {
        let li = map.get(s.id);
        const helper = isHelperStep(s);
        if (li && (li.dataset.helper === '1') !== helper) { li.remove(); map.delete(s.id); li = null; }
        if (!li) {
          li = make('li', helper ? 'lex-step is-helper' : 'lex-step');
          if (helper) li.dataset.helper = '1'; else li.append(make('span', 'lex-step-label'));
          map.set(s.id, li);
        }
        if (helper) {
          // the row of a helper in the folded list: «Помощник: … · 45 шагов · 10 мин ›», open — its steps and its result;
          // at work (вариант A, 17.12.2026: one line of a helper, live, in its fold) — its time runs and, shut, the step it
          // is at under it
          const at = model.running && s.help && s.help.status === 'running';
          const c = paintHelper(helperBlock(parts.folded, s), s, { prefix: true, fold: true, live: at, now: at });
          placeIn(li, [c.head, c.below]);
        } else {
          setText(li.firstChild, s.label);
          const bad = flow && s.status === 'error';
          let b = li.querySelector(':scope > .lex-step-bad');
          if (bad && !b) { b = make('span', 'lex-step-bad', 'не вышло'); li.append(b); } else if (!bad && b) b.remove();
        }
        want.push(li);
      }
      const keep = new Set(want);
      for (const [id, li] of map) if (!keep.has(li)) { li.remove(); map.delete(id); }
      placeIn(list, want);
    }

    // ── вариант A: the parts of the turn in order ───────────────────────────────
    // The quiet line «Думал 6 с» (no press: Lex keeps no words of the thinking), the plan «План · 2 из 4» with its marks,
    // and a fold per place between the words — the same quiet button as the fold over them, its head the summary in words.
    const planOpen = () => (model.planOpen != null ? model.planOpen : model.running);
    function foldHead(onPress) {
      const head = make('button', 'lex-steps-head');
      head.type = 'button';
      const words = make('span', 'lex-steps-words');
      head.append(words, ICON.chev());
      head.addEventListener('click', () => still(head, onPress));
      return { head, words };
    }
    function groupBlock(pos) {
      let c = parts.groups.get(pos);
      if (c) return c;
      c = { pos, node: make('div', 'lex-flow-group'), map: new Map(), list: null };
      const h = foldHead(() => {
        if (groupOpen(pos)) { model.gOpen.delete(pos); model.gShut.add(pos); } else { model.gShut.delete(pos); model.gOpen.add(pos); askHelpers(); }
        paint();
      });
      c.head = h.head;
      c.words = h.words;
      c.node.append(c.head);
      parts.groups.set(pos, c);
      return c;
    }
    // The fold the turn is writing now (the last, while it runs) stands open: its steps come as a list, one under another,
    // as Claude Code shows them (16.12.2026); words after it or the end fold it. A press decides for good.
    const groupOpen = (pos) => (model.gOpen.has(pos) ? true : model.gShut.has(pos) ? false : model.running && pos === parts.liveGroup);
    function paintGroup(c, steps) {
      setText(c.words, summaryWords(steps));
      const open = groupOpen(c.pos);
      setAttr(c.head, 'aria-expanded', String(open));
      if (open) {
        if (!c.list) { c.list = make('ol', 'lex-steps-list is-nest'); c.node.append(c.list); }
        fillList(c.list, steps, c.map);
      } else if (c.list) { c.list.remove(); c.list = null; c.map.clear(); }
    }
    const MARK = {
      done: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle class="fill" cx="8" cy="8" r="7.2"/><path class="tick" d="M5 8.2l2 2 4-4.4"/></svg>',
      now: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle class="ring" cx="8" cy="8" r="7.2"/></svg>',
      wait: '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle class="ring" cx="8" cy="8" r="7.2"/></svg>',
    };
    const SAY = { done: 'Done', now: 'Working', wait: 'Not started' };
    function paintPlan(items) {
      let c = parts.plan;
      if (!c) {
        c = parts.plan = { node: make('div', 'lex-plan'), list: null, sig: '' };
        const h = foldHead(() => { model.planOpen = !planOpen(); paint(); });
        c.head = h.head;
        c.words = h.words;
        c.node.append(c.head);
      }
      setText(c.words, planWords(items));
      const open = planOpen();
      setAttr(c.head, 'aria-expanded', String(open));
      if (!open) { if (c.list) { c.list.remove(); c.list = null; c.sig = ''; c.rows = null; } return; }
      if (!c.list) { c.list = make('ol', 'lex-plan-list is-nest'); c.node.append(c.list); }
      const sig = JSON.stringify(items);
      if (c.sig === sig) return;
      c.sig = sig;
      // a row per item kept by its place: a new state changes its mark and class in place, the row is never made anew
      const rows = c.rows || (c.rows = []);
      items.forEach((x, i) => {
        const st = x.s === 'done' || x.s === 'now' ? x.s : 'wait';
        let r = rows[i];
        if (!r) {
          r = rows[i] = { li: make('li', 'lex-plan-row'), mark: make('span', 'lex-plan-mark'), words: make('span', 'lex-plan-words'), st: '' };
          r.mark.setAttribute('role', 'img');
          r.li.append(r.mark, r.words);
        }
        if (r.st !== st) {
          // the drawing changes only between a disc and a ring; the dot at work comes and goes on its own
          if (!r.st || (r.st === 'done') !== (st === 'done')) r.mark.innerHTML = MARK[st];
          const dot = r.mark.querySelector(':scope > .lex-status-dot');
          if (st === 'now' && !dot) {
            const S = global.LexSection;
            r.mark.append(S && S.statusDot ? S.statusDot('working') : make('span', 'lex-status-dot is-working'));
          } else if (st !== 'now' && dot) dot.remove();
          r.st = st;
          r.li.className = `lex-plan-row is-${st}`;
          r.mark.setAttribute('aria-label', SAY[st]);
        }
        setText(r.words, x.w);
      });
      rows.length = Math.min(rows.length, items.length);
      placeIn(c.list, rows.map((r) => r.li));
    }
    // A step of a fold between the words: every one, but the step the sign under the words says now (it joins its fold
    // when it ends or when words come after it).
    // A helper at work stays in its fold (16.12.2026, «по нажатию — его шаги»): its row opens its steps while it works, and
    // the sign under the words says what it does now.
    const inFold = (s) => !(model.running && s.status === 'running' && !s.passed && !s.help && !isHelperStep(s));
    function paintFlow() {
      if (!flow) return;
      const lay = layoutOf(model.steps);
      const ms = lay.think != null ? lay.think : (model.think && !model.think.running ? model.think.ms : null);
      if ((model.texted || !model.running) && ms != null && ms >= 500) {
        // «Думал 6 с» — a fold of its words when Lex has them (--thinking-display summarized, 16.12.2026), a quiet line when not
        const has = !!model.thought;
        if (parts.think && (parts.think.dataset.has === '1') !== has) { parts.think.remove(); parts.think = null; }
        if (!parts.think) {
          parts.think = make('div', 'lex-think-line');
          parts.think.dataset.has = has ? '1' : '0';
          if (has) {
            const h = foldHead(() => { model.thoughtOpen = !model.thoughtOpen; paint(); });
            parts.thinkHead = h;
            parts.think.append(h.head);
          }
        }
        if (has) {
          setText(parts.thinkHead.words, thinkWords(ms));
          setAttr(parts.thinkHead.head, 'aria-expanded', String(model.thoughtOpen));
          let body = parts.think.querySelector(':scope > .lex-think-text');
          if (model.thoughtOpen) {
            if (!body) { body = make('div', 'lex-think-text'); parts.think.append(body); }
            setText(body, model.thought);
          } else if (body) body.remove();
        } else setText(parts.think, thinkWords(ms));
      } else if (parts.think) { parts.think.remove(); parts.think = null; }
      if (lay.plan) paintPlan(lay.plan.items);
      else if (parts.plan) { parts.plan.node.remove(); parts.plan = null; }
      parts.planPos = lay.plan ? lay.plan.pos : null;
      const keep = new Set();
      // the fold being written: the last one after the words, or — before the first words — the steps over them (key 0)
      parts.liveGroup = lay.groups.length ? lay.groups[lay.groups.length - 1].pos : 0;
      if (model.running && !model.texted) {
        const done = lay.top.filter(inFold);
        if (done.length) { paintGroup(groupBlock(0), done); keep.add(0); }
      }
      for (const g of lay.groups) {
        const shown = g.steps.filter(inFold);
        if (!shown.length) continue;
        paintGroup(groupBlock(g.pos), shown);
        keep.add(g.pos);
      }
      for (const [pos, c] of parts.groups) if (!keep.has(pos)) { c.node.remove(); parts.groups.delete(pos); }
      // the top: the line of the thinking, the plan made before the words, the fold of the steps before them
      const live0 = parts.groups.get(0);
      const top = [parts.think, parts.plan && !parts.planPos ? parts.plan.node : null, live0 ? live0.node : null, parts.row, parts.list, parts.under].filter(Boolean);
      placeIn(node, top);
      // the places between the words changed: their owner draws the words again with them (lex-markdown.js slots)
      const sig = `${model.running ? 1 : 0}|${parts.plan && parts.planPos ? parts.planPos : ''}|${[...parts.groups.keys()].filter((k) => k > 0).join(',')}`;
      if (sig !== parts.slotSig) {
        parts.slotSig = sig;
        if (onSlots) { try { onSlots(); } catch (_) { /* the words stay as they are */ } }
      }
    }
    // While the answer has no words: the helpers (В7.138) under the line of the work.
    function paintLive(v) {
      if (v.kind !== 'help1' && v.kind !== 'helpN') {
        if (parts.under) { parts.under.remove(); parts.under = null; }
        if (parts.hhead) { parts.hhead.remove(); parts.hhead = null; }
        parts.live.clear();
        return;
      }
      if (!parts.under) { parts.under = make('div', 'lex-help-under'); node.append(parts.under); }
      const keep = new Set();
      if (v.kind === 'help1') {
        // п.1–2: the head of the one helper in the row beside the sign, its step (or its steps, open) under the row
        const s = model.steps.find((x) => x.id === v.id);
        const c = paintHelper(helperBlock(parts.live, s), s, { live: true, prefix: true });
        keep.add(s.id);
        if (parts.hhead !== c.head) { if (parts.hhead) parts.hhead.remove(); parts.hhead = c.head; }
        if (c.head.parentNode !== parts.row) parts.row.append(c.head);
        parts.under.className = 'lex-help-under is-one';
        placeIn(parts.under, [c.below]);
      } else {
        // п.3: «2 помощника работают» in the row, and a block per helper in the nested list under it
        if (parts.hhead) { parts.hhead.remove(); parts.hhead = null; }
        parts.under.className = 'lex-help-under is-many';
        if (!parts.nest) parts.nest = make('div', 'lex-help-nest');
        const items = [];
        for (const s of helpers()) {
          const c = paintHelper(helperBlock(parts.live, s), s, { live: true, dot: true });
          keep.add(s.id);
          if (!c.item) { c.item = make('div', 'lex-help-item'); c.line = make('div', 'lex-help-line'); c.item.append(c.line, c.below); }
          placeIn(c.line, [c.dot, c.head]);
          items.push(c.item);
        }
        placeIn(parts.nest, items);
        placeIn(parts.under, [parts.nest]);
      }
      for (const id of [...parts.live.keys()]) if (!keep.has(id)) parts.live.delete(id);
    }
    // The time of a running helper runs on between its frames (one beat a second, only while one is seen).
    function beat() {
      const live = model.running && helpers().some((s) => s.help.status === 'running');
      if (live && !parts.tick) {
        parts.tick = setInterval(() => {
          if (!node.isConnected && node.parentNode == null) { clearInterval(parts.tick); parts.tick = 0; return; }
          for (const [id, c] of parts.live) {
            const s = model.steps.find((x) => x.id === id);
            if (s && s.help && s.help.status === 'running') setText(c.meta, helperWords(s.help, { live: true }));
          }
          for (const [id, c] of parts.folded) {
            const s = model.steps.find((x) => x.id === id);
            if (s && s.help && s.help.status === 'running') setText(c.meta, helperWords(s.help, { live: true }));
          }
        }, 1000);
      } else if (!live && parts.tick) { clearInterval(parts.tick); parts.tick = 0; }
    }
    // The tail: the sign and, 8 to its right, the words of the step that runs after the words ('' — the sign alone).
    function paintTail(t) {
      if (t == null) {
        if (!tail.hidden) { tail.hidden = true; tail.replaceChildren(); parts.tsign = null; parts.tnow = null; }
        return;
      }
      // The sign over the place of the answer goes under the words as it is (the same node, its wave not restarted).
      if (!parts.tsign && parts.sign && parts.sign.dataset.look === 'think') { parts.tsign = parts.sign; parts.sign = null; }
      if (!parts.tsign && global.LexBusy && typeof global.LexBusy.thinkSign === 'function') parts.tsign = global.LexBusy.thinkSign();
      if (!parts.tnow) {
        parts.tnow = make('span', 'lex-work-now');
        parts.tnow.setAttribute('role', 'status');
      }
      if (parts.tsign && parts.tsign.parentNode !== tail) tail.prepend(parts.tsign);
      if (parts.tnow.parentNode !== tail) tail.append(parts.tnow);
      setText(parts.tnow, t);
      if (t) { if (parts.tnow.hasAttribute('aria-label')) parts.tnow.removeAttribute('aria-label'); }
      else if (parts.tnow.getAttribute('aria-label') !== 'Lex is thinking') parts.tnow.setAttribute('aria-label', 'Lex is thinking');
      if (tail.hidden) tail.hidden = false;
    }
    function paint() {
      const v = viewOf(model);
      paintTail(v.tail);
      if (!v.kind) {
        dropSign();
        if (parts.row) { parts.row.remove(); parts.row = null; parts.now = null; parts.head = null; parts.words = null; parts.hhead = null; }
        model.open = false;
        paintLive(v);
        paintList();
        paintFlow();
        beat();
        const none = !parts.think && !(parts.plan && !parts.planPos) && !parts.groups.get(0);
        if (node.hidden !== none) node.hidden = none;
        return;
      }
      if (!parts.row) { parts.row = make('div', 'lex-work-row'); node.prepend(parts.row); }
      if (v.kind === 'now' || v.kind === 'help1' || v.kind === 'helpN') {
        if (parts.head) { parts.head.remove(); parts.head = null; parts.words = null; model.open = false; }
        // The turn waits in the queue (2026-12-05): in place of the sign «Lex thinks» the still dot «in queue» of the lists
        // (STANDARD.md В7.136) in the same box 18 × 16 — the row keeps its height and place.
        // Claude Code starts on the Mac (16.12.2026): the breathing grey dot «working» of the lists in the same box.
        const want = v.queued ? 'queued' : v.booting ? 'boot' : 'think';
        if (parts.sign && parts.sign.dataset.look !== want) dropSign();
        if (!parts.sign && (v.queued || v.booting)) {
          parts.sign = make('span', v.queued ? 'lex-work-queued' : 'lex-work-boot');
          parts.sign.setAttribute('aria-hidden', 'true');
          parts.sign.dataset.look = want;
          parts.row.prepend(parts.sign);
        } else if (!parts.sign && global.LexBusy && typeof global.LexBusy.thinkSign === 'function') {
          parts.sign = global.LexBusy.thinkSign();
          parts.sign.dataset.look = 'think';
          parts.row.prepend(parts.sign);
        }
        // a sign handed over by the answer before (begin(sign)) or back from the tail: first in the row
        if (parts.sign && parts.sign.parentNode !== parts.row) parts.row.prepend(parts.sign);
        if (v.kind === 'help1') {
          // the head of the helper takes the place of the words (paintLive)
          if (parts.now) { parts.now.remove(); parts.now = null; }
        } else {
          if (parts.hhead) { parts.hhead.remove(); parts.hhead = null; }
          if (!parts.now) {
            parts.now = make('span', 'lex-work-now');
            parts.now.setAttribute('role', 'status');
            parts.row.append(parts.now);
          }
          setText(parts.now, v.text);
          // the sign has no words of its own: the reader of the screen hears «Lex is thinking» while the line is wordless
          if (v.text) { if (parts.now.hasAttribute('aria-label')) parts.now.removeAttribute('aria-label'); }
          else if (parts.now.getAttribute('aria-label') !== 'Lex is thinking') parts.now.setAttribute('aria-label', 'Lex is thinking');
        }
      } else {
        dropSign();
        if (parts.now) { parts.now.remove(); parts.now = null; }
        if (parts.hhead) { parts.hhead.remove(); parts.hhead = null; }
        if (!parts.head) {
          const head = make('button', 'lex-steps-head');
          head.type = 'button';
          parts.words = make('span', 'lex-steps-words');
          head.append(parts.words, ICON.chev());
          head.addEventListener('click', () => still(head, () => { model.open = !model.open; if (model.open) askHelpers(); paint(); }));
          parts.head = head;
          parts.row.append(head);
        }
        setText(parts.words, v.text);
        if (parts.head.getAttribute('aria-expanded') !== String(model.open)) parts.head.setAttribute('aria-expanded', String(model.open));
      }
      paintLive(v);
      paintList();
      paintFlow();
      beat();
      if (node.hidden) node.hidden = false;
    }
    const endThink = () => { if (model.think && model.think.running) model.think = { running: false, ms: Date.now() - (model.think.at || Date.now()) }; };
    // The helpers still running when the answer ends or stops: the server ends them too (stopped), here at once.
    const endHelpers = () => { for (const s of model.steps) if (s.help && s.help.status === 'running') { s.help.ms += s.help.at ? Math.max(0, Date.now() - s.help.at) : 0; s.help.status = 'stopped'; s.help.now = null; } };

    return {
      get node() { return node; },
      tail,
      // The answer was asked: the sign stands from this frame, before any frame of the stream.
      begin(sign) {
        if (model.begun) return;
        model.begun = true;
        // the sign of the answer before it in the same turn (took): the same node, its wave not restarted
        if (sign && !parts.sign) { sign.dataset.look = 'think'; parts.sign = sign; }
        paint();
      },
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
        // A frame of work ends the thinking that ran before it (the server says so too, by lex_proxy_think done); its last
        // line leaves the sign.
        if (msg.phase === 'start') { endThink(); model.thoughtAt = 0; model.thinksAt = 0; }
        if (msg.phase === 'start') {
          const label = stepWords(msg);
          if (!label) return;   // a step with nothing to say (ToolSearch): not a step for the reader
          const known = id && model.steps.find((s) => s.id === id);
          if (known) known.label = label;
          else {
            // The first step of the work after the first words: its fold stands under them, never over words that are read.
            // A node of its own under the words (the one over them, hidden since the first words, leaves): no node is
            // hidden in one place and shown in another.
            if (!flow && !model.steps.length && model.texted && model.fold && !model.under && o && typeof o.onUnder === 'function') {
              model.under = true;
              const was = node;
              node = make('div', 'lex-turn-work is-under');
              node.hidden = true;
              if (parts.row) node.append(parts.row);
              if (parts.list) node.append(parts.list);
              if (parts.under) node.append(parts.under);
              was.remove();
              o.onUnder(node);
            }
            model.steps.push({ id: id || `s${model.steps.length + 1}`, name: String(msg.name || ''), label, status: 'running', ms: null, at: Date.now(),
              pos: msg.pos != null && Number.isFinite(Number(msg.pos)) ? Number(msg.pos) : null, plan: null, cc: msg.cc === true });
          }
        } else {
          const s = id ? model.steps.find((x) => x.id === id) : model.steps.find((x) => x.status === 'running');
          if (!s) return;
          s.status = msg.ok === false ? 'error' : 'done';
          s.ms = Number.isFinite(Number(msg.ms)) && msg.ms != null ? Number(msg.ms) : (s.at ? Date.now() - s.at : null);
          s.endedAt = Date.now();
          // nothing after it in 1.5 s: its words leave the line (the model thinks)
          clearTimeout(parts.rest);
          parts.rest = setTimeout(() => { if (model.running) paint(); }, REST_MS + 50);
        }
        paint();
      },
      // The words of the thinking (STREAM_THOUGHT, 16.12.2026), a piece at a time.
      thought(msg) {
        if (!msg || typeof msg.d !== 'string' || !msg.d) return;
        const first = !model.thinksAt;
        model.thinksAt = Date.now();
        // full: the words are kept no more, but the model thinks all the same
        if (model.thought.length >= 4000) { if (first) paint(); return; }
        model.thought = (model.thought + msg.d).slice(0, 4000);
        model.thoughtAt = Date.now();
        paint();
      },
      // The plan of the work (STREAM_PLAN, вариант A): the list as it stands after a call of the tasks of Claude Code.
      plan(msg) {
        if (!msg || !msg.id || !Array.isArray(msg.items)) return;
        const id = String(msg.id);
        let s = model.steps.find((x) => x.id === id);
        if (!s) {
          s = { id, name: 'TaskCreate', label: 'Составляю план работы', status: 'done', ms: null, at: Date.now(),
            pos: msg.pos != null && Number.isFinite(Number(msg.pos)) ? Number(msg.pos) : null, plan: null, cc: true };
          model.steps.push(s);
        }
        s.plan = msg.items.map((x) => ({ w: String((x && x.w) || ''), s: x && x.s })).filter((x) => x.w);
        paint();
      },
      // A helper of the turn (STREAM_HELPER, В7.138): its state ({ kind: 'helper' }) or a step of it ({ kind: 'step' }).
      // Its state is its own — never the closing of its call (several calls of Agent close the first one early).
      helper(msg) {
        if (!msg || !msg.kind) return;
        const pid = String((msg.kind === 'helper' ? msg.id : msg.parent) || '');
        if (!pid) return;
        let s = model.steps.find((x) => x.id === pid);
        if (!s) {
          s = { id: pid, name: 'Agent', label: msg.label || 'Помощник', status: 'running', ms: null, at: Date.now(),
            pos: msg.pos != null && Number.isFinite(Number(msg.pos)) ? Number(msg.pos) : null, cc: true };
          model.steps.push(s);
        }
        if (!s.help) s.help = { steps: 0, ms: 0, status: 'running', error: '', summary: '', now: null, at: Date.now(), list: [] };
        const h = s.help;
        // its steps are told by the stream; the state of a turn followed by reads (`followed`) tells none — they are read
        if (!msg.followed) model.read = true;
        if (msg.kind === 'helper') {
          const st = ['running', 'done', 'failed', 'stopped'].includes(msg.status) ? msg.status : 'running';
          h.status = st;
          h.steps = Number(msg.steps) || h.steps;
          h.ms = Number.isFinite(Number(msg.ms)) ? Number(msg.ms) : h.ms;
          h.at = Date.now();
          // the step it is at stays until the next one (no blink between two steps); an end has none
          if (st === 'running') { if (msg.now) h.now = String(msg.now); } else h.now = null;
          if (msg.error) h.error = String(msg.error);
          if (msg.summary) h.summary = String(msg.summary);
        } else if (msg.phase === 'start' && msg.name === 'text') {
          // its own words (--forward-subagent-text, 16.12.2026): a paragraph among its steps, not a step, not «now»
          const said = String(msg.text || msg.line || msg.label || '').trim();
          const id = String(msg.id || '');
          if (!said || !id || h.list.some((x) => x.id === id)) return;
          h.list.push({ id, label: said, status: 'done', said: true });
        } else if (msg.phase === 'start') {
          const label = stepWords(msg);
          if (!label) return;
          const id = String(msg.id || `${pid}_${h.list.length + 1}`);
          const known = h.list.find((x) => x.id === id);
          if (known) known.label = label; else h.list.push({ id, label, status: 'running' });
          if (h.status === 'running') h.now = label;
        } else {
          const x = h.list.find((y) => y.id === String(msg.id || ''));
          if (x) x.status = msg.ok === false ? 'error' : 'done';
        }
        paint();
      },
      // The turn waits in the queue for a free place (STREAM_WAIT on) or its wait is over (off): «In queue» and the still dot.
      wait(on) {
        if (model.queued === !!on) return;
        model.queued = !!on;
        paint();
      },
      // The Mac starts Claude Code for this turn (STREAM_BOOT on) or the model began (off): «Connecting…» and the grey dot.
      boot(on) {
        if (model.booting === !!on) return;
        model.booting = !!on;
        paint();
      },
      // Words of the answer came: the steps running since before them say nothing more in the tail.
      grew() {
        let was = !!(model.thoughtAt || model.thinksAt);
        model.thoughtAt = 0;   // words came: the last line of the thinking leaves the sign
        model.thinksAt = 0;
        // a step ended before the words is passed too (вариант A: its words leave the sign under the words)
        for (const s of model.steps) if (!s.passed && (s.status === 'running' || flow)) { s.passed = true; was = true; }
        if (was && model.texted) paint();
      },
      // The first words of the answer are on the screen: the line folds, the sign goes under the words.
      text() {
        if (model.texted) return;
        model.texted = true;
        model.queued = false;
        model.booting = false;
        model.helpOpen.clear();
        model.helpAll.clear();
        endThink();
        paint();
      },
      stop() {
        model.queued = false;
        model.booting = false;
        for (const s of model.steps) if (s.status === 'running' || s.status === 'pending') s.status = 'stopped';
        endHelpers();
        endThink();
        model.running = false;
        paint();
      },
      finish(o) {
        model.queued = false;
        model.booting = false;
        endThink();
        // An answer that ended while a step had no «done»: the server closed it with the turn.
        for (const s of model.steps) if (s.status === 'running') s.status = 'stopped';
        endHelpers();
        model.running = false;
        // keep: the turn goes on in a new answer (took) — the sign is handed to it, not dropped and drawn anew
        const sign = o && o.keepSign ? (parts.tsign || (parts.sign && parts.sign.dataset.look === 'think' ? parts.sign : null)) : null;
        if (sign) { if (sign === parts.tsign) parts.tsign = null; else parts.sign = null; sign.remove(); }
        paint();
        return sign;
      },
      set(rows, o) {
        const v = fromRows(rows, o);
        // a helper told by the stream or by a reading keeps what it said when the steps are read again without its totals
        const had = new Map(model.steps.filter((s) => s.help).map((s) => [s.id, s.help]));
        for (const s of v.steps) if (!s.help && had.has(s.id)) s.help = had.get(s.id);
        model.think = v.think;
        model.steps = v.steps;
        if (v.thought) model.thought = v.thought;
        if (v.read) model.read = true;
        model.running = !!(o && o.running);
        if (!model.running || (o && o.texted)) model.texted = true;
        paint();
      },
      // вариант A — the places between the words of `len` characters drawn now: [{ pos, key }] for lex-markdown.js slots
      // (the plan first at a place it shares with a fold). An answer that is over keeps a fold made after its last words at
      // its end.
      slotsAt(len) {
        if (!flow) return [];
        const n = Math.max(0, Number(len) || 0);
        const out = [];
        const at = (pos) => (model.running ? pos : Math.min(pos, n));
        if (parts.plan && parts.planPos && at(parts.planPos) <= n) out.push({ pos: at(parts.planPos), key: 'plan' });
        for (const pos of [...parts.groups.keys()].sort((a, b) => a - b)) if (pos > 0 && at(pos) <= n) out.push({ pos: at(pos), key: `g${pos}` });
        return out;
      },
      // The nodes of the parts into the slots of the words drawn (lex-markdown.js calls it after each drawing).
      mount(host) {
        if (!flow || !host || !host.querySelectorAll) return;
        for (const slot of host.querySelectorAll('.lex-md-slot')) {
          const k = slot.getAttribute('data-slot') || '';
          const c = k === 'plan' ? (parts.plan && parts.plan.node) : ((parts.groups.get(Number(k.slice(1))) || {}).node || null);
          if (c) { if (slot.firstChild !== c || slot.childNodes.length !== 1) slot.replaceChildren(c); } else if (slot.firstChild) slot.replaceChildren();
        }
      },
      empty: () => !model.think && !model.steps.length,
      // The line of the work stands (the empty bubble gives way to it, wc-app.css).
      busy: () => { const k = viewOf(model).kind; return k === 'now' || k === 'help1' || k === 'helpN'; },
      // What is drawn, as rows of lex_turn_steps_of (set(rows) draws it again): a finished answer drawn anew keeps it —
      // the helpers with it (their steps with `parent`, their totals as `meta` on the row of the call).
      rows() {
        const out = [];
        if (model.think && !model.think.running) out.push({ id: 'think', name: 'think', ok: true, ms: model.think.ms, done_at: 'here' });
        let thoughtLeft = model.thought || '';
        if (thoughtLeft && out.length) { out[0].thought = thoughtLeft; thoughtLeft = ''; }
        for (const s of model.steps) {
          const row = { id: s.id, name: s.name || '', label: s.label, ms: s.ms,
            ok: s.status === 'done' ? true : s.status === 'error' ? false : null,
            done_at: s.status === 'running' || s.status === 'pending' ? null : 'here',
            ...(s.pos != null ? { pos: s.pos } : {}), ...(s.plan ? { plan: s.plan } : {}), ...(s.cc ? { cc: true } : {}) };
          const h = s.help;
          if (h) {
            row.meta = { steps: Math.max(h.steps, h.list.filter((x) => !x.said).length), ms: h.ms, status: h.status,
              ...(h.error ? { error: h.error } : {}), ...(h.summary ? { summary: h.summary } : {}) };
          }
          if (thoughtLeft && isThinking(s)) { row.thought = thoughtLeft; thoughtLeft = ''; }
          out.push(row);
          if (h) for (const x of h.list) out.push({ id: x.id, parent: s.id, label: x.label, ok: x.status === 'done' ? true : x.status === 'error' ? false : null, done_at: x.status === 'running' ? null : 'here', ...(x.said ? { name: 'text', meta: { text: x.label } } : {}) });
        }
        return out;
      },
    };
  }
  // What the block shows for its model: { kind: 'now', text } — the line of the work: the sign «Lex thinks», and the words
  // of the step beside it ('' — the sign alone); { kind: 'help1', id } — the one helper of the turn (В7.138 п.1–2);
  // { kind: 'helpN', text } — several helpers (п.3), text the words of the row; { kind: 'fold', text } — the folded
  // steps; { kind: null } — nothing over the words. `tail` — after the first words while the turn lives: the words beside
  // the sign under them ('' — the sign alone; a helper there is its step «Помощник: …»), null — no sign there.
  // Which of the helper views: two and more helpers seen in this turn — the list of all of them (a helper that ended or
  // failed stays in it) for the rest of the line's life, so nothing folds away while one of them still works; one helper —
  // its line while it runs and while it is the last step of the turn, then the line of the model again.
  // How long the words of a step that is over stay by the sign when nothing comes after it (the model thinks then).
  const REST_MS = 1500;
  // While the model thinks, by the sign — the last line of its thinking as it comes (--thinking-display summarized, 16.12.2026), for
  // 4 s after its last piece; '' — none.
  function thoughtNow(m) {
    if (!m.thought || !m.thoughtAt || Date.now() - m.thoughtAt > 4000) return '';
    const lines = m.thought.split('\n').map((x) => x.trim()).filter(Boolean);
    const t = lines.length ? lines[lines.length - 1] : '';
    return t.length > 140 ? `…${t.slice(-139)}` : t;
  }
  // The same between two steps: the words of the thinking while they come, then «Thinking…» till the next step or words; '' — no
  // word of a thinking since the last step: the sign alone.
  const thinkingNow = (m) => thoughtNow(m) || (m.thinksAt ? THINK_NOW : '');
  function viewOf(m) {
    const n = m.steps.length;
    // Claude Code's thinking step is a step of the list; in the line it is «Thinking…»
    const words = (s) => (!s ? '' : isThinking(s) ? THINK_NOW : s.label);
    if (m.running && !m.texted) {
      if (m.queued) return { kind: 'now', text: 'In queue', queued: true };
      // Claude Code starts on the Mac (lex_proxy_boot): until the model's first event — thinking, a step, a helper — or words
      if (m.booting && !n && !m.think) return { kind: 'now', text: BOOT_WORDS, booting: true };
      if (!n && !m.think && !m.begun) return { kind: null };
      const hs = m.steps.filter((s) => s.help);
      if (hs.length >= 2) {
        const on = hs.filter((s) => s.help.status === 'running').length;
        const last = m.steps[n - 1];
        return { kind: 'helpN', text: on ? helpersWords(on) : (last && !isHelperStep(last) && last.status === 'running' ? words(last) : '') };
      }
      if (hs.length === 1 && (hs[0].help.status === 'running' || hs[0] === m.steps[n - 1])) return { kind: 'help1', id: hs[0].id };
      const run = [...m.steps].reverse().find((s) => s.status === 'running');
      if (run) return { kind: 'now', text: words(run) };
      // over and no step after it: the words are on their way — the word stands till them, it does not blink away
      if (m.think && (m.think.running || !n)) return { kind: 'now', text: THINK_NOW };
      // between two steps the last one stays the current: the words do not blink away and back; a step over for 1.5 s
      // with nothing after it — the model thinks: the sign alone (16.12.2026, chat of Alina: «Смотрю события» stood two
      // minutes while the model thought)
      const last = n ? m.steps[n - 1] : null;
      const said = last && !(last.endedAt && Date.now() - last.endedAt > REST_MS) ? words(last) : '';
      return { kind: 'now', text: said || thinkingNow(m) };
    }
    // After the first words, while the turn lives: the sign under them (the tail), with the words of the step that runs
    // since the last words came — one sign of the work, so the fold over the words does not shimmer.
    let tail = null;
    if (m.running) {
      const run = [...m.steps].reverse().find((s) => s.status === 'running' && !s.passed && !isPlan(s));
      // вариант A: between two steps after the words the last one stays the current — its words do not blink away and back
      const last = m.flow && !run ? [...m.steps].reverse().find((s) => !isPlan(s) && !isThinking(s)) : null;
      // вариант A: a helper is one line, live, in its fold (17.12.2026) — under the words the sign alone, not it again
      const said = (s) => (m.flow && isHelperStep(s) ? '' : words(s));
      tail = run ? said(run) : last && !last.passed && !(last.endedAt && Date.now() - last.endedAt > REST_MS) ? said(last) : thinkingNow(m);
    }
    if (m.flow) {
      // the fold over the words keeps the steps before them; the rest stand between the words (slotsAt)
      const top = layoutOf(m.steps).top;
      return top.length ? { kind: 'fold', text: summaryWords(top), tail } : { kind: null, tail };
    }
    if (!n || m.fold === false) return { kind: null, tail };
    return { kind: 'fold', text: stepCountWords(n), tail };
  }

  // ── the pace of the words ───────────────────────────────────────────────────
  // The network brings an answer in bursts (a proxy, a server, a socket: nothing for 300 ms, then forty words). Drawn as
  // they come, the words jump. The pacer takes the network away from the screen (05.12.2026; industry: Vercel AI SDK
  // smoothStream — word chunking; the article «The model is streaming, why is the text still jumping» — the rate follows
  // the backlog, rate = clamp(pending / 0.25 s, 20, 800) characters a second, a budget of real elapsed time; Streamdown —
  // each new word fades in 150 ms): what came is held and let out on requestAnimationFrame at a steady pace, faster when
  // more is waiting; the end lets out all at once; Stop keeps exactly what was shown.
  // Nothing waits for the pace alone (29.12.2026, Gennady: «слово на экране сразу, как Claude его написал»): the first words
  // go out on the first frame; what came is out within 0.25 s of its coming (the rate a piece came with holds until it is
  // out, it does not fall with the backlog; a piece over 200 characters — by RATE_MAX); the last word is whole when it ends a
  // phrase or nothing was added to it for 0.25 s (the pauses of Opus inside a phrase are up to 0.15 s) — until then it stood
  // hidden to the end of the answer, 1–3 s after the model had said it. A mark of the markup still being written — the number
  // of a list, «##», a tag, a bracket — is no word (openEnd): shown bare it stood as text for a frame and the thread jumped.
  // Three looks (Gennady chooses, Settings → «Text while answering», LOOKS): 'words' — word by word, each word fading in;
  // 'lines' — a line of the bubble at a time; 'paras' — whole paragraphs.
  //   pacer({ paint(shown), look, lineChars() }) → { push(full), flush(), hold(), shown(), set(full), busy() }
  //     push(full) — the whole text received so far; paint(shown) is called on a frame when more is let out;
  //     flush() — the end: all of it now; hold() — Stop: nothing more, ever; set(full) — shown at once, no pace (a return
  //     to the chat, a read of the server).
  const LOOKS = ['words', 'lines', 'paras'];
  const LOOK_KEY = 'lexTextLook';
  function look() {
    try { const v = global.localStorage && global.localStorage.getItem(LOOK_KEY); return LOOKS.includes(v) ? v : 'words'; } catch (_) { return 'words'; }
  }
  function setLook(v) {
    try { if (global.localStorage) global.localStorage.setItem(LOOK_KEY, LOOKS.includes(v) ? v : 'words'); } catch (_) { /* private mode: the look lives with the page */ }
  }
  // The fade of a piece let out, by the look: a word shows softly, a line and a paragraph a little slower.
  const FADE = { words: 180, lines: 220, paras: 300 };
  const TAU_S = 0.25;
  const RATE_MIN = 20;
  const RATE_MAX = 800;
  const FIRST_CHARS = 40;  // the budget an answer begins with: its first words do not wait for the pace
  const TAIL_MS = 250;     // nothing added to the last word for so long: it is whole
  // a word that ends a phrase is whole at once (the marks of a bold after it too); «1.», «2026.» may be a number going on
  const PHRASE_END = /(?:^|[^\d])[.!?…»”)]+[*_~`]*$/;
  // The end of the text is a mark of the markup whose rest is still to come: the marker of a list, a heading or a quote alone in its
  // line, a box of a task, a tag not closed, a bracket of a link or a source not closed or just closed.
  const MARK_ALONE = /(?:^|\n)[ \t]*(?:\d{1,9}[.)]|[-*+](?:[ \t]+\[[ xX]?\]?)?|#{1,6}|>+|\|)$/;
  const TAG_OPEN = /<\/?[A-Za-z][^<>]*$|<\/?$/;
  const BRACKET_OPEN = /\[[^\]\s]*\]?$|\]\([^)\s]*$/;
  function openEnd(full) {
    const tail = full.slice(-200);
    return MARK_ALONE.test(tail) || TAG_OPEN.test(tail) || BRACKET_OPEN.test(tail);
  }
  const STALE_MS = 2500;   // a line or a paragraph whose end does not come for so long is let out by words…
  const PAUSE_MS = 600;    // …and so is one the model left for something else (a step of the work): nothing came for so long
  const LONG_WORD = 40;    // a «word» longer than this (an address, a code) is not waited for
  const now = () => ((global.performance && performance.now) ? performance.now() : Date.now());
  const raf = (f) => (global.requestAnimationFrame && !(global.document && global.document.hidden)
    ? global.requestAnimationFrame(f) : setTimeout(() => f(now()), 50));
  // The end of the next unit of `full` after `from`, no further than `max` characters on (a budget), or -1: not yet.
  function cutOf(full, from, budget, o) {
    const rest = full.length - from;
    if (rest <= 0) return -1;
    const kind = o.look;
    if (kind === 'paras' || kind === 'lines') {
      // the empty lines before the next unit go with it
      let s0 = from;
      while (full[s0] === '\n') s0 += 1;
      const span = kind === 'paras' ? full.indexOf('\n\n', s0) : (() => {
        const nl = full.indexOf('\n', s0);
        const width = Math.max(20, o.lineChars ? o.lineChars() : 70);
        if (nl >= 0 && nl - s0 <= width * 1.15) return nl;
        if (full.length - s0 <= width) return -1;
        const sp = full.lastIndexOf(' ', s0 + width);
        return sp > s0 ? sp : -1;
      })();
      if (span >= 0) {
        const end = kind === 'paras' ? span + 2 : span + 1;
        return end - from <= Math.max(budget, 1) || o.stale ? end : -2;
      }
      if (!o.stale) return -1;
    }
    // words: as many whole words as the budget holds; the last word that came may still be growing
    const ws = /\s/;
    const limit = from + Math.max(1, Math.floor(budget));
    if (limit >= full.length) {
      if (ws.test(full[full.length - 1]) || o.whole) return full.length;
      let back = full.length;
      while (back > from && !ws.test(full[back - 1])) back -= 1;
      if (back > from) return back;
      return o.stale || rest > LONG_WORD ? full.length : -1;
    }
    let back = limit;
    while (back > from && !ws.test(full[back - 1])) back -= 1;
    if (back > from) return back;
    return o.stale ? signEnd(full, from, limit) : -1;   // the budget does not hold the next word yet
  }
  // A cut inside a word never goes through a sign of several units (an emoji, a letter with its accent).
  function signEnd(full, from, at) {
    const inside = (i) => i < full.length && (/[\uDC00-\uDFFF\u200D\uFE00-\uFE0F\u0300-\u036F]/.test(full[i]) || full[i - 1] === '\u200D' || /[\uD800-\uDBFF]/.test(full[i - 1])
      || /^\uD83C[\uDFFB-\uDFFF]/.test(full.slice(i, i + 2)));
    let i = at;
    while (i > from && inside(i)) i -= 1;
    if (i > from) return i;
    i = at;
    while (i < full.length && inside(i)) i += 1;
    return i;
  }
  function pacer(o) {
    const st = { full: '', shown: 0, budget: FIRST_CHARS, rate: 0, came: 0, last: 0, frame: 0, held: false, paintMs: 0, skip: 0, since: 0 };
    const rateOf = (pending) => Math.min(RATE_MAX, Math.max(RATE_MIN, pending / TAU_S));
    const lk = o.look || look();
    function emit(to) {
      st.shown = to;
      st.since = now();
      const t0 = now();
      o.paint(st.full.slice(0, to), { fadeMs: FADE[lk] });
      st.paintMs = now() - t0;
    }
    function tick(t) {
      st.frame = 0;
      if (st.held) return;
      const pending = st.full.length - st.shown;
      if (pending <= 0) { st.last = 0; return; }
      const dt = st.last ? Math.min(0.1, Math.max(0, (t - st.last) / 1000)) : 1 / 60;
      st.last = t;
      st.budget += Math.max(st.rate, rateOf(pending)) * dt;
      // A long answer costs more to draw: a frame that drew for long skips the next few, the budget keeps growing.
      if (st.skip > 0) { st.skip -= 1; st.frame = raf(tick); return; }
      const quiet = now() - st.came;
      const open = openEnd(st.full);
      const cut = cutOf(st.full, st.shown, st.budget, {
        look: lk, lineChars: o.lineChars, stale: now() - st.since > STALE_MS || (quiet > PAUSE_MS && !open),
        whole: !open && (quiet >= TAIL_MS || PHRASE_END.test(st.full.slice(-12))),
      });
      if (cut > st.shown) {
        st.budget = Math.max(0, st.budget - (cut - st.shown));
        emit(cut);
        if (st.paintMs > 8) st.skip = Math.min(6, Math.floor(st.paintMs / 8));
      }
      if (st.full.length > st.shown) st.frame = raf(tick);
      else st.last = 0;
    }
    const kick = () => { if (!st.frame && !st.held) { st.since = st.since || now(); st.frame = raf(tick); } };
    return {
      push(full) {
        if (st.held) return;
        const was = st.full.length;
        st.full = String(full || '');
        if (st.full.length < st.shown) st.shown = 0;
        if (st.full.length !== was) { st.came = now(); st.rate = rateOf(st.full.length - st.shown); }
        kick();
      },
      flush() {
        if (st.held) return;
        if (st.full.length > st.shown) emit(st.full.length);
      },
      hold() { st.held = true; },
      set(full) { st.full = String(full || ''); st.shown = st.full.length; st.budget = FIRST_CHARS; },
      shown: () => st.full.slice(0, st.shown),
      busy: () => st.full.length > st.shown,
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

  // ── the card of a task given to an agent (В7.104) ───────────────────────────
  // A mark `task:<n>` of the answer (supabase/functions/_shared/brain-tasks.ts): data { ref, agent, name, title, chat }.
  // The state of the task is the line of its chat in the folder of the agent (lex_agent_chats, as the section «Agents»
  // reads it): state waiting | working | closed, stage, stageText, created, at, last. A chat the mirror has not brought yet
  // is drawn from the mark: working, «Taking the task…».
  const TASK_KIND = /^task:\d+$/;
  const isTask = (m) => !!m && TASK_KIND.test(String(m.kind || '')) && !!(m.data && m.data.ref);
  const seqOfTask = (m) => { const n = Number(m && m.data && m.data.seq); return Number.isFinite(n) ? n : 0; };
  function tasksOf(list) {
    return (Array.isArray(list) ? list : []).filter(isTask).sort((a, b) => seqOfTask(a) - seqOfTask(b));
  }
  const two = (n) => String(n).padStart(2, '0');
  const hm = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`;
  const dateOf = (v) => { const d = v ? new Date(v) : null; return d && Number.isFinite(d.getTime()) ? d : null; };
  // «6 мин», «1 ч 5 мин»: at least a minute.
  function spanWords(ms) {
    const m = Math.max(1, Math.round((Number(ms) || 0) / 60000));
    if (m < 60) return `${m} мин`;
    return `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ''}`;
  }
  // What a card says, from its mark and the line of its chat (null — not read yet). One place for the words.
  function taskView(mark, row) {
    const d = (mark && mark.data) || {};
    const state = row && (row.state === 'waiting' || row.state === 'closed') ? 'done' : 'working';
    const started = dateOf(row && row.created);
    const ended = dateOf(row && row.at);
    const v = {
      ref: String(d.ref || ''), agent: String(d.agent || ''), name: String(d.name || d.agent || 'Agent'),
      title: String((row && row.title) || d.title || ''), state, word: state === 'done' ? 'Done' : 'Working',
      stage: null, result: '', foot: '',
    };
    if (state === 'working') {
      v.stage = row && row.stageText ? { text: row.stageText } : { stage: (row && row.stage) || 'taken' };
      v.foot = `Идёт в фоне${started ? ` с ${hm(started)}` : ''} · можно уйти из чата, итог придёт сюда`;
    } else {
      v.result = String((row && row.last) || '').split('\n').map((x) => x.trim()).find(Boolean) || '';
      v.foot = started && ended ? `Готово за ${spanWords(ended - started)} · ${hm(started)} → ${hm(ended)}` : 'Готово';
    }
    return v;
  }
  // The drawing of one card: the face 40 and the name of the agent, the word of the state at the right; the title 15/600;
  // while it works the live line of a stage (LexSection.liveStage, В7.63); when it is done the first line of its answer;
  // the foot 12 and «Open agent's chat» — the second button (В7.7), 44.
  function taskCard(view, o) {
    const root = make('div', 'lex-agent-task');
    root.dataset.state = view.state;
    root.dataset.ref = view.ref;
    const S = global.LexSection;
    const head = make('div', 'lex-agent-task-head');
    if (S && S.agentFace) head.append(S.agentFace(view.agent, { size: 40 }));
    head.append(make('b', 'lex-agent-task-agent', view.name), make('span', `lex-agent-task-state is-${view.state}`, view.word));
    root.append(head);
    if (view.title) root.append(make('div', 'lex-agent-task-title', view.title));
    if (view.stage && S && S.liveStage) root.append(S.liveStage(view.stage));
    if (view.result) root.append(make('div', 'lex-agent-task-result', view.result));
    const foot = make('div', 'lex-agent-task-foot');
    foot.append(make('span', 'lex-agent-task-foot-words', view.foot));
    if (o && typeof o.onOpen === 'function' && global.LexMessage && global.LexMessage.button) {
      const b = global.LexMessage.button({ label: "Open agent's chat" });
      b.dataset.role = 'open';
      b.addEventListener('click', () => o.onOpen(view.ref));
      foot.append(b);
    }
    root.append(foot);
    return root;
  }
  // The cards of one chat view, by `uid|kind` of the mark: a node stays the same while its mark does, and is drawn anew
  // in place when the line of its chat changes. deps = {
  //   read(agent)   → Promise<lines of lex_agent_chats (and of lex_agent_archived) of the agent>
  //   open(ref)     the press on «Open agent's chat» (lex://chat/<ref>)
  // }
  // refresh(signal) — a signal «folders» ({ payload: { chatKey } }) or null (the channel is back, the chat opened): the
  // agents whose cards it may change are read once each — a signal naming a chat reads only the agent of the card with
  // that chat; a signal without a chat (a change of the line of a chat comes so) or null reads every agent with a card
  // still working. No timer asks anything (Gennady, 21.11.2026: news comes by a signal).
  function taskCards(deps) {
    const cards = new Map();      // uid|kind → { mark, node, row }
    let epoch = 0;
    const busy = new Map();       // agent → Promise
    // A card that says otherwise now (the task moved on, its chat answered) takes the fresh drawing in place
    // (LexMessage.morph, 03.12.2026, «без скачков»): the same node, only its changed words; its button opens the same ref.
    function paint(c) {
      const node = taskCard(taskView(c.mark, c.row), { onOpen: deps && deps.open });
      const M = global.LexMessage;
      if (c.node && M && M.morph) c.node = M.morph(c.node, node);
      else { if (c.node && c.node.parentNode) c.node.replaceWith(node); c.node = node; }
    }
    function readAgent(agent) {
      if (!deps || typeof deps.read !== 'function' || !agent) return Promise.resolve();
      if (busy.has(agent)) return busy.get(agent);
      const at = epoch;
      const p = Promise.resolve().then(() => deps.read(agent)).then((rows) => {
        if (at !== epoch || !Array.isArray(rows)) return;
        for (const c of cards.values()) {
          if (c.mark.data.agent !== agent) continue;
          const row = rows.find((r) => r && r.ref === c.mark.data.ref) || null;
          if (!row) { c.miss = (c.miss || 0) + 1; continue; }
          const archived = row.archived === true;
          const next = Object.assign({}, row, archived && row.state === 'working' ? { state: 'closed' } : {});
          if (JSON.stringify(next) === JSON.stringify(c.row)) continue;
          c.row = next;
          paint(c);
        }
      }).catch((err) => { fault('the marks of an agent were not read', err); }).finally(() => { busy.delete(agent); });
      busy.set(agent, p);
      return p;
    }
    // A chat not found after MISSES reads (the mirror never brought it: another account, no right to the agents) is asked
    // only when the channel is back, not at every signal.
    const MISSES = 10;
    const unknown = (c) => !c.row && (c.miss || 0) < MISSES;
    const working = (c) => unknown(c) || (!!c.row && taskView(c.mark, c.row).state === 'working');
    return {
      node(mark) {
        const key = `${mark.uid}|${mark.kind}`;
        let c = cards.get(key);
        if (c && JSON.stringify(c.mark.data) === JSON.stringify(mark.data)) return c.node;
        if (c) { c.mark = mark; c.miss = 0; } else { c = { mark, node: null, row: null, miss: 0 }; cards.set(key, c); }
        paint(c);
        if (!c.row) readAgent(String(mark.data.agent || ''));
        return c.node;
      },
      refresh(signal) {
        const chat = signal && signal.payload && signal.payload.chatKey;
        const agents = new Set();
        for (const c of cards.values()) {
          const asks = !signal ? (working(c) || !c.row) : chat ? (c.row && c.row.chatKey === chat) || unknown(c) : working(c);
          if (asks) agents.add(String(c.mark.data.agent || ''));
        }
        return Promise.all([...agents].map(readAgent));
      },
      live: () => [...cards.values()].some(working),
      reset() { cards.clear(); busy.clear(); epoch += 1; },
    };
  }

  // ── the sources of an answer (В7.105) ───────────────────────────────────────
  // One mark `sources` of the answer (supabase/functions/_shared/brain-sources.ts): data.items [{ n, id, kind, title,
  // sub, url, face }] — the ones its words cite first. Under the answer a folded row: the faces of the first three, «N
  // sources», a chevron; open — the list, a row per source: its number, the face, the title, the line under it, and a
  // press on a row with an address opens it (the question «Open link?» of lex-markdown.js). An id in the words
  // («[С123]», lex-markdown.js with the option cites) is a number 18; its press opens the list and lights its row.
  const isSources = (m) => !!m && m.kind === 'sources' && !!m.data && Array.isArray(m.data.items) && m.data.items.length > 0;
  const sourcesOf = (list) => (Array.isArray(list) ? list : []).find(isSources) || null;
  const FACES = 3;
  const srcCount = (n) => `${n} ${n === 1 ? 'source' : 'sources'}`;
  function itemsOf(mark) {
    return (isSources(mark) ? mark.data.items : []).filter((x) => x && x.id && Number(x.n) > 0)
      .map((x) => ({ n: Number(x.n), id: String(x.id), kind: String(x.kind || 'event'), title: String(x.title || x.id),
        sub: String(x.sub || ''), url: /^https?:\/\//.test(String(x.url || '')) ? String(x.url) : '', face: String(x.face || '·').slice(0, 2) }));
  }
  // What the words of the answer number: id → { n, title, sub, url } (lex-markdown.js, the option cites).
  function citesOf(mark) {
    const out = new Map();
    for (const x of itemsOf(mark)) if (!/^web:/.test(x.id)) out.set(x.id, { n: x.n, title: x.title, sub: x.sub, url: x.url });
    return out;
  }
  function sourcesView(mark, o) {
    const items = itemsOf(mark);
    const open = !!(o && o.open);
    const root = make('div', 'lex-src');
    root.dataset.uid = String((mark && mark.uid) || '');
    const head = make('button', 'lex-src-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(open));
    const pill = make('span', 'lex-src-pill');
    const faces = make('span', 'lex-src-faces');
    for (const x of items.slice(0, FACES)) faces.append(make('span', 'lex-src-face', x.face));
    const chev = ICON.chev();
    chev.setAttribute('class', 'lex-steps-chev');
    pill.append(faces, make('span', 'lex-src-words', srcCount(items.length)), chev);
    head.append(pill);
    head.addEventListener('click', () => { if (o && typeof o.onToggle === 'function') o.onToggle(); });
    root.append(head);
    if (open) {
      const list = make('ol', 'lex-src-list');
      for (const x of items) {
        const li = make('li', '');
        const row = make(x.url ? 'a' : 'div', `lex-src-item is-${x.kind}${o && o.lit === x.n ? ' is-lit' : ''}`);
        row.dataset.n = String(x.n);
        if (x.url) {
          row.classList.add('lex-link');
          row.href = x.url;
          row.target = '_blank';
          row.rel = 'noopener noreferrer';
          row.dataset.lexAsk = '1';
        }
        const words = make('span', 'lex-src-text');
        words.append(make('b', 'lex-src-title', x.title));
        if (x.sub) words.append(make('span', 'lex-src-sub', x.sub));
        row.append(make('span', 'lex-src-n', String(x.n)), make('span', 'lex-src-face', x.face), words);
        li.append(row);
        list.append(li);
      }
      root.append(list);
    }
    return root;
  }
  // The sources of the answers of one chat view, by the uid of the answer: a node is drawn anew when its mark comes
  // again (brainMarksNode builds the marks of an answer anew), and keeps whether it is open and which row is lit.
  // A press on a number in the words (.lex-md-cite) of an answer opens its list and lights the row (root — where the
  // presses are heard, the feed).
  function sources(deps) {
    const state = new Map();   // uid → { mark, node, open, lit }
    // A press opens or shuts the list under its chip, and the chip stands where the finger was: the lane's owner holds it
    // (WcLane.change o.node), as the steps do (still). Without it the lane at its end followed the list to its bottom
    // (14.12.2026, «30 sources»).
    function hold(c, fn) {
      const head = c.node && c.node.querySelector ? c.node.querySelector('.lex-src-head') : null;
      const lane = global.WcLane && head && head.closest ? head.closest('#wc-thread') : null;
      if (lane && global.WcLane.owns(lane)) global.WcLane.change('sources', fn, { node: head }); else fn();
    }
    function paint(c) {
      const node = sourcesView(c.mark, { open: c.open, lit: c.lit, onToggle: () => hold(c, () => { c.open = !c.open; c.lit = 0; paint(c); }) });
      // The same node keeps its place (the marks of the answer are not built anew for an open or a shut list); a mark that
      // says more is laid onto it (LexMessage.morph): the rows that say the same are not touched.
      const M = global.LexMessage;
      if (c.node && M && M.morph) M.morph(c.node, node);
      else if (c.node) c.node.replaceChildren(...node.childNodes);
      else c.node = node;
    }
    function show(uid, n) {
      const c = state.get(String(uid || ''));
      if (!c) return false;
      c.open = true;
      c.lit = Number(n) || 0;
      paint(c);
      const row = c.node.querySelector(`.lex-src-item[data-n="${c.lit}"]`);
      const lane = global.WcLane && row && row.closest ? row.closest('#wc-thread') : null;
      if (lane && global.WcLane.owns(lane)) global.WcLane.reveal(row);
      else if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return true;
    }
    const root = deps && deps.root;
    if (root && root.addEventListener) {
      const press = (e) => {
        const t = e.target && e.target.closest ? e.target.closest('.lex-md-cite') : null;
        if (!t || (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
        const turn = t.closest('[data-uid]');
        if (turn && show(turn.dataset.uid, t.dataset.cite)) { e.preventDefault(); e.stopPropagation(); }
      };
      root.addEventListener('click', press);
      root.addEventListener('keydown', press);
    }
    return {
      node(mark) {
        const uid = String(mark.uid || '');
        const c = state.get(uid) || { open: false, lit: 0, node: null };
        c.mark = mark;
        state.set(uid, c);
        paint(c);
        return c.node;
      },
      show,
      reset() { state.clear(); },
    };
  }

  // ── the card of what Lex did itself (В7.106) ───────────────────────────────
  // A mark `cal:<8 hex>` or `asg:<n>` of the answer (supabase/functions/_shared/brain-deeds.ts): a meeting, a reminder or
  // an alarm Lex put in the calendar of the base, or an assignment it gave itself — done without the owner's «да»
  // (Gennady, 28.11.2026), so the card says it is done and offers «Отменить». data { type, id, what, head, to, place,
  // text, seq }; state поставлено | отменено | выполнено; note — the base's last words.
  const DEED_KIND = /^(cal:[0-9a-f]{8}|asg:\d{1,18})$/;
  const isDeed = (m) => !!m && DEED_KIND.test(String(m.kind || '')) && !!(m.data && m.data.id);
  function deedsOf(list) {
    return (Array.isArray(list) ? list : []).filter(isDeed).sort((a, b) => seqOfTask(a) - seqOfTask(b));
  }
  const UNDONE_WORDS = {
    meeting: 'Отменено — встреча снята.', reminder: 'Отменено — напоминалка снята.',
    alarm: 'Отменено — будильник снят.', assignment: 'Отменено — поручение снято.',
  };
  // What a card says, from its mark and the press on it ({ busy, failed } of the controller). One place for the words.
  function deedView(mark, u) {
    const d = (mark && mark.data) || {};
    const state = String((mark && mark.state) || 'поставлено');
    const what = String(d.what || (d.type === 'asg' ? 'assignment' : 'meeting'));
    const v = {
      kind: String((mark && mark.kind) || ''), type: d.type === 'asg' ? 'asg' : 'cal', what,
      head: String(d.head || (d.type === 'asg' ? 'Поручение' : 'Календарь')), to: String(d.to || ''), place: String(d.place || ''),
      text: String(d.text || ''), state, result: null, undo: false, busy: !!(u && u.busy), failed: (u && u.failed) || '',
    };
    if (state === 'отменено') v.result = { ok: false, text: UNDONE_WORDS[what] || 'Отменено.' };
    else if (state === 'выполнено') v.result = { ok: true, text: 'Выполнено' };
    else { v.result = { ok: true, text: v.busy ? 'Снимаю…' : 'Поставил' }; v.undo = true; }
    return v;
  }
  const DEED_ICON = {
    cal: () => icon(['M6 5h12a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', 'M4 10h16M9 3v4M15 3v4']),
    asg: () => icon(['M12 4a8 8 0 1 1 0 16a8 8 0 1 1 0-16', 'M12 8v4l3 2']),
  };
  // The drawing of one card — the frame of the card of a confirmation (В7.51): the head (the mark, «Календарь» or
  // «Поручение», whom or what in bold, where or until when), the words, and the foot: a tick and «Поставил» with
  // «Отменить» (the second button, В7.7, 44) — or a cross and «Отменено — …» when it is taken back.
  function deedCard(view, o) {
    const root = make('div', `lex-deed is-${view.type}${view.state === 'отменено' ? ' is-undone' : ''}`);
    root.dataset.kind = view.kind;
    root.dataset.state = view.state;
    const head = make('div', 'lex-deed-head');
    head.append(DEED_ICON[view.type](), make('span', 'lex-deed-kind', view.head));
    if (view.to) head.append(make('b', 'lex-deed-to', view.to));
    if (view.place) head.append(make('span', 'lex-deed-place', view.place));
    root.append(head);
    if (view.text) root.append(linked('div', 'lex-deed-text', view.text));
    const foot = make('div', 'lex-deed-foot');
    const r = make('div', `lex-deed-result ${view.result.ok ? 'is-ok' : 'is-no'}`);
    r.setAttribute('role', 'status');
    r.append(view.result.ok ? ICON.done() : ICON.error(), make('span', '', view.result.text));
    foot.append(r);
    if (view.undo && o && typeof o.onUndo === 'function' && global.LexMessage && global.LexMessage.button) {
      const b = global.LexMessage.button({ label: 'Отменить' });
      b.dataset.role = 'undo';
      b.disabled = view.busy;
      b.addEventListener('click', () => { if (!b.disabled) o.onUndo(); });
      foot.append(b);
    }
    root.append(foot);
    if (view.failed) root.append(make('div', 'lex-deed-failed', view.failed));
    return root;
  }
  // The cards of one chat view, by `uid|kind` of the mark: a node stays the same while its mark does. deps = {
  //   undo(mark) → Promise<the answer of brain-action op «undo»: { ok, state, text, marks }> (throws when it did not
  //                get through)
  //   apply(marks)   the chat's marks from that answer: they redraw the card in its new state
  // }
  function deedCards(deeds) {
    const cards = new Map();      // uid|kind → { mark, node, busy, failed }
    let epoch = 0;
    const sig = (m) => JSON.stringify([m.data, m.state || '']);
    // Drawn in place (LexMessage.morph): «Поставил» → «Отменено» changes the words and the mark of the same card; its
    // «Отменить» presses the same card (c stays the card of its mark through every change of the mark).
    function paint(c) {
      const node = deedCard(deedView(c.mark, c), { onUndo: () => press(c) });
      const M = global.LexMessage;
      if (c.node && M && M.morph) c.node = M.morph(c.node, node);
      else { if (c.node && c.node.parentNode) c.node.replaceWith(node); c.node = node; }
    }
    async function press(c) {
      if (c.busy || !deeds || typeof deeds.undo !== 'function') return;
      const at = epoch;
      c.busy = true;
      c.failed = '';
      paint(c);
      let r = null, why = '';
      try { r = await deeds.undo(c.mark); } catch (e) { why = (e && e.message) || 'No connection.'; }
      if (at !== epoch) return;
      c.busy = false;
      if (!r || !r.ok) c.failed = `Не снято. ${String((r && r.text) || why || '').trim()}`.trim();
      paint(c);
      if (r && Array.isArray(r.marks) && typeof deeds.apply === 'function') deeds.apply(r.marks);
    }
    return {
      node(mark) {
        const key = `${mark.uid}|${mark.kind}`;
        let c = cards.get(key);
        if (c && sig(c.mark) === sig(mark)) return c.node;
        if (c) { c.mark = mark; c.busy = false; } else { c = { mark, node: null, busy: false, failed: '' }; cards.set(key, c); }
        if (mark.state === 'отменено') c.failed = '';
        paint(c);
        return c.node;
      },
      reset() { cards.clear(); epoch += 1; },
    };
  }

  global.LexTurnWork = { create, fromRows, thoughtWords, stepsWords, statusWords, msWords, errorBox, isNetError, STATUS,
    summaryWords, thinkWords, layoutOf, planWords, BOOT_WORDS, THINK_NOW,
    stepCountWords, stepWords, viewOf, helpersWords, helperWords, helperName, helpTime, failWords, isHelperStep, pacer, cutOf, look, setLook, LOOKS, FADE,
    isTask, tasksOf, taskView, taskCard, taskCards, isSources, sourcesOf, citesOf, sourcesView, sources,
    isDeed, deedsOf, deedView, deedCard, deedCards };
})(typeof window !== 'undefined' ? window : globalThis);
