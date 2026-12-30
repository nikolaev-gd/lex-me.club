// wc-agents.js — the section «Agents» of the page and the Mac app (21.11.2026; by the boards of 22.11.2026: AgList,
// AgF2HeadA, AgF2Log, AgF2Wide, AgPassport, AgInstruction, AgMemory, AgAskRun; supabase/functions/folder-agents).
//
// Gennady, 21.11.2026: a folder for every agent of the base, in a folder one chat per task; 22.11.2026: the name of the
// agent in the middle of the head opens its passport (the settings), «Activity» on the right opens its journal, a new
// chat begins by a word in the field at the bottom of the folder — there are no lines «Model» and «New chat» any more.
// The section is the frame of every section (lex-section.js) and its parts (agentRow, groupLabel, settingRow, toggle,
// liveStage …); nothing is drawn here past them. Screens of the frame:
//   home         the list of the agents (agentRow): the waiting first, then the working, the rest by their last event,
//                the paused at the bottom
//   agent        the folder of one agent: the head in the middle, the chats in one list by their last movement — or
//                by date (the order of the list at the left of the head, В7.73, lex-list-order.js; no groups of the
//                states since 27.11.2026); the capsule «New chat» of the window at its bottom right begins a chat with the agent
//   log          the journal «Activity» (op runs, by pages, by days); a bubble at a line — a new chat about it
//   screen       the agent's own main screen (26.11.2026, the contract «Scribe в Lex»; an agent whose list line says
//                `screen: true`, Scribe first): the blocks of place «main» as the base describes them (wc-agent-screen.js)
//                — Scribe's totals and history; a press on such an agent's line opens it (the coordinator's rule of
//                26.11.2026, one for the page, the Mac and the iPhone), «Chats» at the right of its head opens the folder
//   passport     the face 96, the name, the state, About, the blocks of place «card» (Scribe: Model, Recording
//                description, Keys on this Mac), Text model (only an agent with a text model), Notify me, Paused,
//                Instruction, Memory
//   archived     the archived task chats of the agent (2026-11-23, chat_archive.sql): the row «Archived» at the top of
//                the folder opens it; the same lines, their menu says Unarchive; a word of the agent puts a chat back
//   instruction  the instruction of the agent, read only (Markdown)
//   memory       the notes of its memory, read only
// A task chat opens as a chat of a folder does (wc-app.js openFolderChat), and the arrow leads back to the folder. On a
// wide window the window puts the folder on the left of the open chat (wc-app.js paintSplit); the journal then stands on
// the right, in a frame of its own (aside), in the place of the chat.
// The extension has no such section: this file is the page's only (webchat/index.html).
//
// The section stands any number of times (webchat/wc-section-make.js): the data is one store of the window (createStore),
// each instance has its own frame, its own agent open and its own place in the lists.
//
// createSection(deps) — deps:
//   store                what the window holds of the agents (createStore); none — a store of its own
//   back, out            the arrow of the window (lex-back.js), or 'own' and the way out of its place (lex-section.js)
//   root()               a place that holds the screens of one agent: what stands outside it, or null (lex-section.js) — the list
//                        of the agents is no stop on the way
//   openFolder(agent)    «Chats» on the agent's own screen: its chats stand outside → true; none — its folder here
//   newChat(agent)       a new chat with the agent from the head of its screens; none — the window's capsule does it
//   signals              the channel of the database's signals (lex-account-events.js)
//   rpc(name, args)      a function of the database (lex_agent_chats, lex_agent_archived, chat_act)
//   call(body)           the edge function folder-agents: null — the list of the agents, { op, … } — the rest
//   kept(name, args)     the copy this device keeps of an answer (lex-reads.js; the call layer keeps the answers of
//                        lex_agent_chats, lex_agent_archived and folder-agents — the list, about, screen, the first runs)
//   openChat(agent, chatKey, wanted)   a press on a task chat
//   ask(agent, run)      a press on the bubble of a line of the journal: a new chat with the quote of the line
//   pickModel(anchor, modelId, onPick(modelId), o)   the common menu of the models, Anthropic only; o.extra — a job's own
//                        models that are not Anthropic's (its extra_models), rows past a line
//   menu(anchor, items)  the menu with notes (WcUI.menu, В7.60)
//   confirm(title, body, opts), prompt(title, value, opts)   the page's question (WcUI.confirm, WcUI.prompt): the
//                        agent's own screen asks with them (Delete, Recording description)
//   money(usd)           the money as the page writes it (WcUI.fmtMoney)
//   toast(text, error)   the line that pops up (В7.17)
//   markdown(host, text) the text of the instruction (WcMarkdown)
//   chatOpen()           → true while a task chat of this section is on the screen
//   openKey()            → the key of the task chat on the screen (its line stands picked on a wide window)
//   onScreen(id, agent)  the screen on top changed (the window paints its capsule, puts the folder beside the chat on a
//                        wide window)
//   wide()               → true when the window puts the folder beside the chat
//   onChange(payload)    a signal while that chat is open: it reads itself again (payload — of the signal «folders»)
(function (global) {
  'use strict';

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('agents: ' + place, err, code); };

  const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  // The words of an action of an agent: its subject, else the word of its kind (the contract of 22.11.2026) — one file
  // with the server and the iPhone (supabase/functions/_shared/lex-agent-words.js, a script of index.html before this one).
  const { KIND_WORDS, actionWords } = global.LexAgentWords;

  // What the agent may notify about (В7.60: the menu with notes).
  // The two engines of an agent's session (Gennady's words, 26.11.2026).
  const ENGINES = [{ value: 'claude-subscription', label: 'Claude по подписке' }, { value: 'claude-key', label: 'Claude по ключу API' }];
  const engineLabel = (e) => (ENGINES.find((x) => x.value === e) || ENGINES[0]).label;

  const NOTIFY = [
    { value: 'all', label: 'All messages', note: 'A banner and a number for every message' },
    { value: 'waiting', label: 'Only questions', note: 'A banner and a number only when it asks you' },
    // the dot of its line only (notification_levels.sql, 10.12.2026; the default of an agent): lex_agent_notify_set 'dot'
    { value: 'dot', label: 'Dots only', note: 'A dot on its line, no banner and no number' },
    { value: 'none', label: 'Never', note: 'No banner, no number, no dot' },
  ];
  // What the pause stops (pause_main of the base): the Profi agent, the teacher, the assistant go on with their main work.
  const PAUSE_NOTE = {
    queue: 'Stops its work and chats. Catches up after.',
    skip: 'Stops its work and chats. Skipped work is not redone.',
    none: 'Stops its task chats. Its main work goes on.',
  };
  const STATES = new Set(['waiting', 'working', 'failed', 'paused', 'idle']);
  // The marks of the head and of a line of the journal: the clock of Activity, the bubble of a question.
  const CLOCK = ['M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0', 'M12 7v5l3 2'];
  const PENCIL = ['M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7', 'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4Z'];
  const BUBBLE = ['M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z'];

  // The model of an agent as the menus of the models name it: «Opus 5.5 · high» (the registry: anthropic:<model>:<effort>).
  const modelId = (a) => (a && a.model ? `anthropic:${a.model}:${a.effort || ''}` : '');
  function modelLabel(a) {
    const id = modelId(a);
    if (!id) return 'Not set';
    const R = global.LexAnswerRow;
    return (R && R.modelLabel(id)) || `${a.model} · ${a.effort || ''}`;
  }
  // The model of a line of the journal, without its level: «Opus 5.5».
  function runModel(model) {
    if (!model) return '';
    const R = global.LexAnswerRow;
    // A model the registry does not know and not Anthropic's — a job's own model (extra_models: «Microsoft-Decision-1.1»
    // → «Decision 1.1»). A known one (a line of the journal on gpt-… or gemini-…) keeps its registry label.
    const known = R && R.modelIdOfCharge && String(R.modelIdOfCharge(model) || '').includes(':');
    if (!isAnthropic(model) && !known) {
      const D = global.LexModelPickerDropdown;
      return (D && D.extraModel && D.extraModel(model).label) || String(model);
    }
    return (R && R.modelLabel(`anthropic:${model}:`)) || String(model);
  }

  // A model of Anthropic (claude-…). Any other is a job's own model (extra_models): no levels, no fallback.
  function isAnthropic(model) { return /^claude-/.test(String(model || '')); }

  // The state of an agent: the base's word; an older base without it — from the numbers of the mirror.
  function stateOf(a) {
    if (a && STATES.has(a.state)) return a.state;
    if (a && a.paused) return 'paused';
    if (a && Number(a.waiting) > 0) return 'waiting';
    if (a && Number(a.working) > 0) return 'working';
    if (a && a.failed_reason) return 'failed';
    return 'idle';
  }
  const timeOf = (a) => (a && ((a.last_action && a.last_action.at) || a.last_at)) || null;
  // The order of the list (board AgList): the agents that wait for Gennady (a chat waits), the working ones, the rest by
  // the time of their last event (a failure stands at its time), the paused ones at the bottom.
  function rank(a) {
    const s = stateOf(a);
    if (s === 'paused') return 3;
    if (s === 'waiting' || Number(a.waiting) > 0) return 0;
    if (s === 'working') return 1;
    return 2;
  }
  function sortAgents(list) {
    const at = (a) => Date.parse(timeOf(a) || '') || 0;
    return list.map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || at(y.a) - at(x.a) || x.i - y.i).map((x) => x.a);
  }

  // «21 Nov», «21 Nov, 17:26» — the dates of the passport and of the instruction are English, as on the boards. The
  // formatter is made once (a new one is ~0.7 ms, LexSection.listTime says why).
  let dayMonthEn = null;
  function enDate(at, withTime) {
    const d = new Date(at);
    if (!at || Number.isNaN(d.getTime())) return '';
    if (!dayMonthEn) dayMonthEn = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
    const day = dayMonthEn.format(d);
    if (!withTime) return day;
    const pad = (x) => String(x).padStart(2, '0');
    return `${day}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const hhmm = (at) => {
    const d = new Date(at);
    if (!at || Number.isNaN(d.getTime())) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const RUNS_PAGE = 30;
  // ── what the agents of the base say, one for the window ──────────────────────────────────────────────────────
  // The list of the agents, the folders, the settings, the first pages of the journals and the own screens of the agents,
  // with the moment of every read: every instance of the section (the page's, a tile's) draws from the same answers, and a
  // change of one is on the screens of all. createStore(deps) — deps: signals, rpc, call, kept, toast (as createSection);
  // join(view) → leave(): a view is told of what came — list(), folder(key, newWord), about(key, set), runs(key, got),
  // screen(key), order(key); isHome() — its list is on the screen now.
  // The channel and the window are listened to while a view stands; the first one to come back after that holds every
  // copy for old.
  function createStore(deps) {
    const S = global.LexSection;
    const views = new Set();
    const each = (name, ...a) => {
      for (const v of [...views]) { try { if (v[name]) v[name](...a); } catch (e) { console.warn('[agents] view:', e && e.message); } }
    };
    // The agents of the base by key, as the last reading of the list brought them.
    let agents = [];
    const byKey = new Map();
    // Every folder read so far, by the agent's key: { chats, archived, raw } — the folder opens again from here at once.
    const folders = new Map();
    // What the list says under a waiting agent: the last word of its waiting chat (its folder, read ahead or opened).
    const waitWords = new Map();
    // The passport of an agent as the base gave it (op about), by key; aboutRaw — the answer as it came, to compare.
    const about = new Map();
    const aboutRaw = new Map();
    // The jobs of an agent as the base gave them (op jobs, 02.12.2026), by key; jobsRaw — the answer as it came.
    const jobs = new Map();
    const jobsRaw = new Map();
    // The kinds of notifications of the account (lex_notification_modes) as they came last: the summary of the row
    // Notifications of the Profi agent («7 on · 2 off»).
    let kinds = null;
    // The first page of the journal of each agent read so far: { got, raw }.
    const runsFirst = new Map();
    // The list of the agents as it came last, to compare.
    let listRaw = null;
    const keptOf = deps.kept || (() => Promise.resolve(null));
    // LexReads.twice with the server asked only once the copy is on the screen (or known to be none): the first frame
    // never waits for the network, and no request goes before it.
    function twice(copy, answer, show) {
      let drawn;
      const after = new Promise((r) => { drawn = r; });
      return global.LexReads.twice(
        async () => {
          let v = null;
          try { v = await copy(); } finally { if (v == null) drawn(); }
          return v;
        },
        async () => { await after; return answer(); },
        (v, isFresh, same) => { try { show(v, isFresh, same); } finally { if (!isFresh) drawn(); } });
    }

    // ── when a screen asks the server (27.11.2026) ─────────────────────────────────────────────────────────────
    // Every screen of the section draws at once from what this window holds, else from the copy of this device, and asks
    // the server only when what it holds may be old: a signal «folders» or «unread» came since it was read (an own screen
    // of an agent: a signal «agent_screen» of that agent), the window came back on the screen or to the network, the channel
    // opened again without the journal, or it is older than a minute. A press that changes nothing asks nothing; a new
    // window holds nothing in memory, so its first opening of a screen draws the copy and asks once.
    const MAX_AGE_MS = 60000;
    let signalled = 0;
    let woken = 0;
    const screenSignals = new Map();
    const readAt = new Map();
    const reading = new Map();
    const stats = { net: 0, skipped: 0, signals: 0, wakes: 0, aheadMax: 0 };
    const epochOf = (key) => (key.startsWith('screen:') ? `${woken}/s${screenSignals.get(key.slice(7)) || 0}` : `${woken}/${signalled}`);
    function fresh(key) {
      const r = readAt.get(key);
      return !!r && r.epoch === epochOf(key) && Date.now() - r.at < MAX_AGE_MS;
    }
    // One read of a key at a time; a press while it goes waits for the same answer (a change of this window — force —
    // asks anew: the read on its way may have left before the change). A signal that came while a read was on its way
    // is not lost in it (04.12.2026: the price of a dictation and its text signalled 30 ms apart, the second read was
    // swallowed by the first, and Scribe's history kept «Cancelled» over a text the base had): one more read after it.
    function once(key, run, force) {
      const going = reading.get(key);
      const epoch = epochOf(key);
      if (going && !force) {
        if (going.epoch === epoch) return going.p;
        return going.p.catch(() => { /* told to the one who asked for it */ }).then(() => once(key, run));
      }
      const p = run().then((v) => { readAt.set(key, { epoch, at: Date.now() }); return v; })
        .finally(() => { if (reading.get(key) && reading.get(key).p === p) reading.delete(key); });
      reading.set(key, { p, epoch });
      return p;
    }
    const asked = (call, n) => (...a) => { stats.net += n || 1; return call(...a); };
    const sameAs = (raw, v) => { try { return raw === JSON.stringify(v); } catch (_) { return false; } };
    const rawOf = (v) => { try { return JSON.stringify(v); } catch (_) { return null; } };
    let stopHearing = null;
    function hear() {
      if (stopHearing) return;
      const offs = [];
      if (deps.signals && typeof deps.signals.on === 'function') {
        const bump = () => { signalled += 1; stats.signals += 1; };
        offs.push(deps.signals.on('folders', bump), deps.signals.on('unread', bump), deps.signals.on('agent_screen', (p) => {
          const k = p && p.agent;
          if (k) screenSignals.set(k, (screenSignals.get(k) || 0) + 1);
        }));
        if (typeof deps.signals.onLive === 'function') {
          offs.push(deps.signals.onLive((live, info) => { if (live && !(info && info.caughtUp)) { woken += 1; stats.wakes += 1; } }));
        }
      }
      const doc = global.document;
      if (doc && doc.addEventListener && global.addEventListener) {
        const seen = () => { if (doc.visibilityState === 'visible') { woken += 1; stats.wakes += 1; } };
        const online = () => { woken += 1; stats.wakes += 1; };
        doc.addEventListener('visibilitychange', seen);
        global.addEventListener('online', online);
        offs.push(() => { doc.removeEventListener('visibilitychange', seen); global.removeEventListener('online', online); });
      }
      stopHearing = () => { for (const off of offs) if (typeof off === 'function') off(); };
    }
    function join(view) {
      if (!views.size && listRaw != null) woken += 1;
      views.add(view);
      hear();
      return () => {
        views.delete(view);
        if (views.size || !stopHearing) return;
        stopHearing();
        stopHearing = null;
        queue.length = 0;
        queued.clear();
        aboutWant.length = 0;
      };
    }

    // Read ahead (27.11.2026): while the list is on the screen, the folder and the own screen of every agent whose copy is
    // not fresh, never more than two requests at once; the first page of the journal while the screen of an agent is on
    // the screen. A folder is read ahead when the window holds nothing of it or its agent's line in the list is not the
    // one it was read under (a signal of another chat makes every copy old, and the agents send one every few seconds:
    // reading all of them at each would load the server; a press on such an agent draws what is held and reads after).
    const lineAtRead = new Map();
    const queue = [];
    const queued = new Set();
    let running = 0;
    let aheadEpoch = null;
    function pump() {
      while (running < 2 && queue.length) {
        const job = queue.shift();
        queued.delete(job.key);
        if (fresh(job.key)) continue;
        running += 1;
        stats.aheadMax = Math.max(stats.aheadMax, running);
        job.run().catch((e) => console.warn('[agents] ahead:', e && e.message)).finally(() => { running -= 1; pump(); });
      }
    }
    function later(key, run) {
      if (queued.has(key) || reading.has(key) || fresh(key)) return;
      queued.add(key);
      queue.push({ key, run });
      pump();
    }
    function ahead(keys) {
      if (![...views].some((v) => v.isHome())) return;
      if (!keys) {
        const e = epochOf('list');
        if (aheadEpoch === e) return;
        aheadEpoch = e;
      }
      for (const a of agents) {
        if (keys && !keys.has(a.key)) continue;
        if (!folders.has(a.key) || lineAtRead.get(a.key) !== rawOf(a)) later(`folder:${a.key}`, () => readFolderOf(a.key, { one: true }));
        if (a.screen && global.LexAgentScreen && !screenRefused) later(`screen:${a.key}`, () => aheadScreen(a.key));
        aheadAbout(a);
      }
    }
    // The own screen of an agent is read ahead only where this device already holds a copy of it: the base lets only its
    // own account see it (folder-agents, op screen: any other account gets 403), while the list says `screen: true` to
    // every account — a helper's stand read it ahead for every such agent and got 403 at each showing of the list (the
    // live pass of 29.11.2026, «All ›» of the tile Agents). A refusal stops the reading ahead for this window.
    let screenRefused = false;
    async function aheadScreen(key) {
      let copy = null;
      try { copy = await keptOf('folder_agents_screen', { agent: key }); } catch (_) { copy = null; }
      if (!copy) return;
      try { await readScreenOf(key); } catch (e) {
        if (e && e.status === 403) { screenRefused = true; return; }
        throw e;
      }
    }
    function aheadRuns(a) { if (a && a.key) later(`runs:${a.key}`, () => readRunsOf(a.key)); }
    // The settings ahead (27.11.2026): the copy of this device into the window (a read of the device, no request), the
    // server only for an agent with no copy — so the settings open whole in their first frame, as every screen of the
    // section. One agent at a time, after the frame on the screen is drawn (a copy carries the whole instruction: reading
    // all of them at once held the first frames of the list); `first` — the agent whose screen just opened goes first.
    // Once held, the settings are asked again only when they open and may be old (readAbout).
    const aboutWant = [];
    let aboutBusy = false;
    function aheadAbout(a, first) {
      if (!a || !a.key || about.has(a.key)) return;
      const i = aboutWant.indexOf(a.key);
      if (i >= 0 && !first) return;
      if (i >= 0) aboutWant.splice(i, 1);
      if (first) aboutWant.unshift(a.key); else aboutWant.push(a.key);
      if (!aboutBusy) { aboutBusy = true; setTimeout(nextAbout, 30); }
    }
    async function nextAbout() {
      const key = aboutWant.shift();
      if (key == null) { aboutBusy = false; return; }
      if (!about.has(key)) {
        let got = null;
        try { got = await keptOf('folder_agents_about', { agent: key }); } catch (_) { got = null; }
        if (!about.has(key)) {
          if (got && typeof got === 'object') takeAbout(key, got);
          else later(`about:${key}`, () => readAbout(byKey.get(key) || { key }));
        }
      }
      setTimeout(nextAbout, 20);
    }
    // The agents' own screens: the answer of the base as it came last, by key; the controllers that draw it (one for each
    // instance of the section) take it, and a press in one is heard by the others.
    const screenGot = new Map();
    const ctls = new Map();
    function addScreen(key, ctl) {
      if (!ctls.has(key)) ctls.set(key, new Set());
      ctls.get(key).add(ctl);
      if (screenGot.has(key)) ctl.take(screenGot.get(key));
      return () => { const s = ctls.get(key); if (s) s.delete(ctl); };
    }
    function screenActed(key, from, got) {
      for (const c of ctls.get(key) || []) if (c !== from) c.heard(got);
      each('screen', key);
    }
    // The own screen of an agent: the copy at once (when the window holds nothing of it), the server after it — only when
    // what is held may be old. Taken anew, it stands in place on the main screen and in the passport of every instance.
    function readScreenOf(key, opts) {
      if (!(opts && opts.force) && screenGot.has(key) && fresh(`screen:${key}`)) { stats.skipped += 1; return Promise.resolve(); }
      const copy = () => (screenGot.has(key) ? null : keptOf('folder_agents_screen', { agent: key }));
      return once(`screen:${key}`, () => twice(copy, asked(() => deps.call({ op: 'screen', agent: key })), (got) => {
        if (!got || !Array.isArray(got.blocks)) return;
        screenGot.set(key, got);
        let changed = false;
        for (const c of ctls.get(key) || []) if (c.take(got)) { c.repaint(); changed = true; }
        if (changed) each('screen', key);
      }));
    }

    async function muteAgent(a, on) {
      S.markAgentMuted(a.key, on);
      try {
        await deps.rpc('lex_notification_mode_set', { p_kind: 'agent', p_mode: on ? 'none' : 'inherit', p_scope: a.key });
      } catch (e) {
        S.markAgentMuted(a.key, !on);
        if (deps.toast) deps.toast((e && e.message) || 'It did not work.', true);
      }
    }
    // The last word of the waiting chat of a folder: what the list says under its waiting agent.
    function waitWord(list) {
      const w = (Array.isArray(list) ? list : []).find((c) => c && c.state === 'waiting' && c.last);
      return w ? oneLine(w.last) : null;
    }
    // The list from the copy of this device: the words of its waiting agents come from the copies of their folders before
    // the list is drawn (27.11.2026), so its first frame says what it will say after the server's answer — not the name of
    // the task first and the agent's last word a second later. Only the words: the folders themselves are read as before.
    async function primeWords(got) {
      const list = Array.isArray(got && got.agents) ? got.agents.filter((a) => a && a.key && stateOf(a) === 'waiting') : [];
      await Promise.all(list.filter((a) => !waitWords.has(a.key)).map(async (a) => {
        let chatsKept = null;
        try { chatsKept = await keptOf('lex_agent_chats', { p_agent: a.key }); } catch (_) { chatsKept = null; }
        const word = waitWord(chatsKept);
        if (word && !waitWords.has(a.key)) waitWords.set(a.key, word);
      }));
    }
    // The list as it came (the copy of this device, then the server): the agents whose line changed are read ahead.
    function takeList(got) {
      if (sameAs(listRaw, got)) return;
      const before = new Map(agents.map((a) => [a.key, rawOf(a)]));
      const had = listRaw != null;
      listRaw = rawOf(got);
      agents = sortAgents(Array.isArray(got && got.agents) ? got.agents.filter((a) => a && a.key) : []);
      byKey.clear();
      for (const a of agents) byKey.set(a.key, a);
      each('list');
      if (had) ahead(new Set(agents.filter((a) => before.get(a.key) !== rawOf(a)).map((a) => a.key)));
    }
    async function readList(opts) {
      if (!(opts && opts.force) && listRaw != null && fresh('list')) { stats.skipped += 1; return; }
      const copy = async () => {
        if (listRaw != null) return null;
        const got = await keptOf('folder_agents', {});
        if (got) await primeWords(got);
        return got;
      };
      await once('list', () => twice(copy, asked(() => deps.call(null)), (got) => takeList(got)), opts && opts.force);
    }
    // A folder as it came, [chats, archived]: what the window holds of it, and the screens on top that show it.
    function takeFolder(key, pair) {
      const [got, arch] = pair || [];
      const old = folders.get(key);
      const list = Array.isArray(got) ? got.filter((c) => c && c.chatKey) : [];
      // A base without the archive answers nothing, and the folder has no row «Archived».
      const off = Array.isArray(arch) ? arch.filter((c) => c && c.chatKey) : (old ? old.archived : []);
      const raw = rawOf([list, off]);
      if (old && old.raw === raw) return;
      folders.set(key, { chats: list, archived: off, raw });
      const word = waitWord(list);
      const wordWas = waitWords.get(key) || null;
      if (word) waitWords.set(key, word); else waitWords.delete(key);
      each('folder', key, word !== wordWas);
    }
    // The folder of an agent: the copy at once (when the window holds nothing of it), the server after it — only when what
    // is held may be old. one — the two functions one after the other (reading ahead: one request of it at a time).
    function readFolderOf(key, opts) {
      const o = opts || {};
      if (!o.force && folders.has(key) && fresh(`folder:${key}`)) { stats.skipped += 1; return Promise.resolve(); }
      const args = { p_agent: key };
      lineAtRead.set(key, rawOf(byKey.get(key)));
      const both = asked(async () => {
        const archived = () => deps.rpc('lex_agent_archived', args).catch(() => null);
        if (o.one) { const got = await deps.rpc('lex_agent_chats', args); return [got, await archived()]; }
        return Promise.all([deps.rpc('lex_agent_chats', args), archived()]);
      }, 2);
      const copy = async () => {
        if (folders.has(key)) return null;
        const [got, arch] = await Promise.all([keptOf('lex_agent_chats', args), keptOf('lex_agent_archived', args)]);
        return got == null ? null : [got, arch];
      };
      return once(`folder:${key}`, () => twice(copy, both, (pair) => takeFolder(key, pair)), o.force);
    }
    // The first page of the journal of an agent: the copy at once (when the window holds nothing of it), the server after
    // it — only when what is held may be old. The journal on the screen takes a page that is not what it drew.
    function readRunsOf(key, opts) {
      if (!(opts && opts.force) && runsFirst.has(key) && fresh(`runs:${key}`)) { stats.skipped += 1; return Promise.resolve(); }
      const copy = () => (runsFirst.has(key) ? null : keptOf('folder_agents_runs', { agent: key }));
      return once(`runs:${key}`, () => twice(copy, asked(() => deps.call({ op: 'runs', agent: key, limit: RUNS_PAGE })), (got) => {
        if (!got || typeof got !== 'object') return;
        const old = runsFirst.get(key);
        if (old && sameAs(old.raw, got)) return;
        runsFirst.set(key, { got, raw: rawOf(got) });
        each('runs', key, got);
      }));
    }
    // The settings of an agent: the copy at once (when the window holds nothing of them), the server after it — only when
    // what is held may be old.
    function takeAbout(key, got) {
      if (!got || typeof got !== 'object' || sameAs(aboutRaw.get(key), got)) return;
      aboutRaw.set(key, rawOf(got));
      about.set(key, got);
      each('about', key);
    }
    async function readAbout(a, opts) {
      const key = a.key;
      if (!(opts && opts.force) && about.has(key) && fresh(`about:${key}`)) { stats.skipped += 1; return; }
      const copy = () => (about.has(key) ? null : keptOf('folder_agents_about', { agent: key }));
      await once(`about:${key}`, () => twice(copy, asked(() => deps.call({ op: 'about', agent: key })), (got) => takeAbout(key, got)));
    }
    // The jobs of an agent (op jobs): the copy at once, the server after it — only when what is held may be old. A base
    // before the jobs (404) leaves them unknown: the passport keeps its one row «Text model» then.
    function takeJobs(key, got) {
      if (!got || !Array.isArray(got.jobs) || sameAs(jobsRaw.get(key), got)) return;
      jobsRaw.set(key, rawOf(got));
      jobs.set(key, got.jobs);
      each('jobs', key);
    }
    async function readJobs(a, opts) {
      const key = a.key;
      if (!(opts && opts.force) && jobs.has(key) && fresh(`jobs:${key}`)) { stats.skipped += 1; return; }
      const copy = () => (jobs.has(key) ? null : keptOf('folder_agents_jobs', { agent: key }));
      await once(`jobs:${key}`, () => twice(copy, asked(() => deps.call({ op: 'jobs', agent: key })), (got) => takeJobs(key, got)), opts && opts.force);
    }
    // One job with the text of its instruction (its sections), for the screen Instruction of the job: not kept.
    async function readJobText(key, job) {
      stats.net += 1;
      const got = await deps.call({ op: 'jobs', agent: key, job });
      return (got && Array.isArray(got.jobs) && got.jobs[0]) || null;
    }
    // A value of a job to the base (op job): a key with a value sets it, null — «as the agent» again. The job's row shows
    // what the base answered; a job on the agent's own row changes the agent too (its list line, its passport).
    async function saveJob(key, job, patch) {
      let got;
      try {
        got = await deps.call({ op: 'job', agent: key, job, ...patch });
      } catch (e) {
        deps.toast(`Not saved. ${(e && e.message) || ''}`.trim(), true);
        each('jobs', key);
        return false;
      }
      const list = (jobs.get(key) || []).map((j) => (j.job === job && got && got.job === job ? { ...j, ...got } : j));
      jobs.set(key, list);
      jobsRaw.delete(key);
      each('jobs', key);
      const j = list.find((x) => x.job === job);
      if (j && j.on_agent) {
        readAbout(byKey.get(key) || { key }, { force: true }).catch((e) => console.warn('[agents] about:', e && e.message));
        readList({ force: true }).catch((e) => console.warn('[agents] list:', e && e.message));
      }
      return true;
    }
    // The kinds of notifications: the copy, then the server (the summary of the Profi agent's row Notifications).
    async function readKinds() {
      await once('kinds', () => twice(() => (kinds ? null : keptOf('lex_notification_modes', {})),
        asked(() => deps.rpc('lex_notification_modes', {})), (got) => {
          if (!Array.isArray(got) || sameAs(rawOf(kinds), got)) return;
          kinds = got;
          each('kinds');
        }));
    }
    // A setting to the base: true — the base took it, and the passport and the list show what it answered.
    async function save(key, patch) {
      let got;
      try {
        got = await deps.call({ op: 'settings', agent: key, ...patch });
      } catch (e) {
        deps.toast(`Not saved. ${(e && e.message) || ''}`.trim(), true);
        each('about', key);
        return false;
      }
      const set = {};
      for (const k of ['model', 'effort', 'engine', 'paused', 'paused_at', 'notify', 'can_pause', 'pause_main']) if (got && got[k] !== undefined) set[k] = got[k];
      const a = byKey.get(key);
      if (a) Object.assign(a, set);
      if (about.has(key)) Object.assign(about.get(key), set);
      each('about', key, set);
      await readList({ force: true }).catch((e) => console.warn('[agents] list:', e && e.message));
      return true;
    }
    // The engine of an agent whose task chat is a session of Claude Code (26.11.2026; the base gives `engine` only then):
    // the subscription (the API key when its windows run out) or the API key alone. Only this screen of Gennady changes it.
    function saveEngine(key, engine) {
      const a = byKey.get(key);
      if (!ENGINES.some((x) => x.value === engine) || (a && a.engine === engine)) return Promise.resolve(false);
      return save(key, { engine }).then((ok) => {
        const b = byKey.get(key);
        if (ok && b) deps.toast(`${b.name || key}: ${engineLabel(b.engine)}`);
        return ok;
      });
    }
    function saveModel(key, model, effort) {
      if (!model) return Promise.resolve(false);
      return save(key, { model, ...(effort ? { effort } : {}) }).then((ok) => {
        const a = byKey.get(key);
        if (ok && a) deps.toast(`${a.name || key}: ${modelLabel(a)}`);
        return ok;
      });
    }

    return {
      join, each, byKey, folders, waitWords, about, runsFirst, twice, fresh, rawOf, sameAs, ahead, aheadRuns, aheadAbout,
      readList, readFolderOf, readScreenOf, readRunsOf, readAbout, addScreen, screenActed, muteAgent, saveEngine, saveModel, save,
      jobs, readJobs, readJobText, saveJob, readKinds, get kinds() { return kinds; },
      get agents() { return agents; },
      get known() { return listRaw != null; },
      stats: () => Object.assign({}, stats, { reading: reading.size, queued: queue.length }),
    };
  }

  // The agent of Profi.ru (brain.agents): its passport leads to the settings of the section Profi.ru.
  const PROFI_AGENT = 'profi-marketer';

  function createSection(deps) {
    const S = global.LexSection;
    const make = S.make;
    const store = deps.store || createStore(deps);
    const { byKey, folders, waitWords, about, runsFirst, fresh, aheadRuns, aheadAbout } = store;
    // A section in a place of its own (webchat/wc-section-make.js), not on the page.
    const placed = deps.back === 'own';
    // The agent whose folder is open, its chats and its archived chats (null — not read yet).
    let current = null;
    let chats = [];
    let archivedChats = null;
    // A list drawn anew under the eyes (a quiet answer of the server, 27.11.2026): what is on the screen stays where it
    // was — the first line seen keeps its height in the scroller (WebKit has no scroll anchoring, and a list replaced as a
    // whole leaves Chrome's nothing to hold). At the very top nothing is held: a new line on top comes into view.
    function keepPlace(scroller, draw) {
      if (!scroller || !(scroller.scrollTop > 0) || !scroller.isConnected) { draw(); return; }
      const ROW = '.lex-section-row-main[data-id]';
      const top = scroller.getBoundingClientRect().top;
      let id = null;
      let off = 0;
      for (const el of scroller.querySelectorAll(ROW)) {
        const r = el.getBoundingClientRect();
        if (r.bottom > top) { id = el.dataset.id; off = r.top - top; break; }
      }
      draw();
      if (id == null) return;
      const el = Array.from(scroller.querySelectorAll(ROW)).find((x) => x.dataset.id === id);
      if (!el) return;
      const moved = el.getBoundingClientRect().top - top - off;
      if (Math.abs(moved) >= 1) scroller.scrollTop += moved;
    }
    // The agent's own screen (wc-agent-screen.js) as this instance draws it, by key: its searches, its further pages, its
    // player; the answer of the base is the store's.
    const screens = new Map();
    function screenOf(a) {
      if (!a || !a.screen || !global.LexAgentScreen) return null;
      if (!screens.has(a.key)) {
        const ctl = global.LexAgentScreen.create({
          agent: a.key,
          call: deps.call,
          menu: deps.menu,
          toast: deps.toast,
          confirm: deps.confirm,
          prompt: deps.prompt,
          money: deps.money,
          onAct: (got) => store.screenActed(a.key, ctl, got),
          // A «Recognize again» of the Mac ended and its row is written: the screen reads the base now, not later.
          reread: () => store.readScreenOf(a.key, { force: true }),
          onChange: () => { if (frame.screen === 'passport' && current && current.key === a.key) paintPassport(); else paintCards(a.key); },
        });
        screens.set(a.key, { ctl, leave: store.addScreen(a.key, ctl) });
      }
      return screens.get(a.key).ctl;
    }

    const frame = S.createFrame({
      title: 'Agents',
      cls: 'lex-agents',
      back: deps.back,
      out: deps.out,
      root: deps.root || null,
      signals: deps.signals,
      // A task chat got a word, moved or was read (lex_folder_touch → «folders»); the numbers of the unread changed;
      // an agent's own screen changed (agent_screen {agent}: a dictation, its price, a press elsewhere).
      events: ['folders', 'unread', 'agent_screen'],
      check: (signal) => look(signal),
      onBack: (id) => {
        if (id === 'home') {
          current = null;
          if (listStale) paintList();
          readList().then(() => store.ahead()).catch((e) => console.warn('[agents] back:', e && e.message));
        }
        if (id === 'agent') {
          paintHead();
          if (folderStale) paintFolder();
          readFolder().catch((e) => console.warn('[agents] folder:', e && e.message));
          aheadRuns(current);
        }
        if (id === 'archived') { paintArchived(); readFolder().catch((e) => console.warn('[agents] archive:', e && e.message)); }
        if (id === 'passport') { paintPassport(); if (current) readMore(current); }
        if (id === 'job') paintJob();
        if (id === 'notifications') paintNotifications(false);
        if (id === 'screen') { paintMain(); if (current) readScreenOf(current.key).catch((e) => console.warn('[agents] screen:', e && e.message)); }
        told();
      },
    });
    const { say } = frame;
    // The window hears which screen is on top (the capsule of the agent, the folder beside the chat).
    const told = () => { if (deps.onScreen) deps.onScreen(frame.screen, current); };
    const push = (screen) => {
      const body = frame.push(screen);
      told();
      return body;
    };

    // A refusal of the server stands in the status line with its words; a call that did not go says nothing (Gennady,
    // 20.11.2026: the screen keeps what it has, the frame tries again).
    function refused(e) {
      if (e && e.status) say(String(e.message || ''));
      else throw e;
    }

    // ── the first screen: the agents (board AgList) ───────────────────────────────────────────────────────────
    // A line: the sign at the name, the time of the last event, the state line (В7.57) and the status dot of the agent
    // as a whole (В7.136, Gennady 05.12.2026 and 15.12.2026: yellow while a chat of it waits for him and its word is unread —
    // opened, it goes; grey while one works, blue while one is unread — LexSection.agentStatus); the bold name while a chat of it is unread. The second line is never empty: the
    // question of a waiting agent (no «Waiting for you:» — the dot says it), what a working one does or did last.
    // A paused agent is dimmed as a whole.
    function lineOf(a) {
      const state = stateOf(a);
      const o = { key: a.key, name: a.name || a.key, time: S.listTime(timeOf(a)), state, unread: Number(a.unread) || 0,
        waiting: Number(a.waiting) || 0, working: Number(a.working) || 0,
        waitingUnread: a.waiting_unread != null ? Number(a.waiting_unread) || 0 : null,
        onClick: () => (a.screen && global.LexAgentScreen ? openMain(a) : openFolder(a)) };
      if (state === 'waiting') o.text = waitWords.get(a.key) || actionWords(a.last_action) || oneLine(a.goal);
      else if (state === 'working') o.text = oneLine(a.stage_text || a.stageText) || actionWords(a.last_action) || oneLine(a.goal);
      else if (state === 'failed') o.reason = oneLine(a.failed_reason);
      else if (state === 'idle') o.text = actionWords(a.last_action) || oneLine(a.goal);
      return o;
    }
    // The menu of an agent's line (В7.33, chat_read_one.sql): Mute or Unmute of the agent as a whole — the level between
    // «Agents' words» and one task chat; its chats with a position of their own keep it. A server before it — no menu.
    function agentMenu(row, a) {
      if (!global.LexChatMenu || !S.isAgentMuted) return;
      global.LexChatMenu.attach(row, () => menuOf(a, true));
    }
    function menuOf(a, own) {
      const muted = S.isAgentMuted ? S.isAgentMuted(a.key) : null;
      if (typeof muted !== 'boolean') return own ? null : { title: a.name || a.key };
      return { title: a.name || a.key, muted, mute: (on) => store.muteAgent(a, on) };
    }
    // A list or a folder taken while another screen stands on top is painted when it comes back (listStale, folderStale):
    // what did not change is not painted again, and the place in it stays.
    let listStale = false;
    let folderStale = false;
    function paintList() {
      const body = frame.screen === 'home' ? frame.body : null;
      listStale = !body;
      if (!body) return;
      const list = make('div', 'lex-section-list');
      for (const a of store.agents) {
        const row = S.agentRow(lineOf(a));
        agentMenu(row, a);
        list.appendChild(row);
      }
      keepPlace(body, () => {
        body.replaceChildren(list);
        if (!store.agents.length) body.replaceChildren(S.emptyState({ section: 'agents', title: 'No agents yet' }));
      });
      say('');
    }
    // Who else draws the agents (the unit «list + open» of the board, wc-board-unit.js): told after a new list or folder.
    const watchers = new Set();
    const tell = () => { for (const fn of [...watchers]) { try { fn(); } catch (e) { console.warn('[agents] watcher:', e && e.message); } } };
    let logView = null;
    const leaveStore = store.join({
      isHome: () => frame.isShown() && frame.screen === 'home',
      list() {
        setTimeout(tell, 0);
        if (current && byKey.has(current.key)) current = byKey.get(current.key);
        paintList();
        if (frame.screen === 'agent') paintHead();
        if (frame.screen === 'screen') paintMainHead();
        if (frame.screen === 'passport') paintPassport();
      },
      folder(key, newWord) {
        setTimeout(tell, 0);
        if (current && current.key === key) {
          const f = folders.get(key);
          chats = f.chats;
          archivedChats = f.archived;
          paintFolder();
          paintArchived();
        }
        if (newWord) paintList();
      },
      about(key, set) {
        if (set && current && current.key === key && current !== byKey.get(key)) Object.assign(current, set);
        if (current && current.key === key) {
          paintPassport(key);
          if (frame.screen === 'about') paintAbout();
          if (frame.screen === 'job') paintJob();
          if (frame.screen === 'notifications') paintNotifications(false);
        } else paintCards(key);
      },
      screen(key) { if (frame.screen === 'passport' && current && current.key === key) paintPassport(); },
      jobs(key) {
        if (current && current.key === key) {
          if (frame.screen === 'passport') paintPassport(key);
          else { paintCards(key); if (frame.screen === 'job') paintJob(); }
        } else paintCards(key);
      },
      kinds() {
        if (frame.screen === 'passport') paintPassport(PROFI_AGENT); else paintCards(PROFI_AGENT);
        if (frame.screen === 'notifications') paintNotifications(false);
      },
      runs(key, got) { if (logView && logView.key === key) logView.first(got); },
      order(key) {
        if (!current || current.key !== key) return;
        order = L.load(orderKey(current));
        paintHead();
        paintFolder();
      },
    });
    const readList = (opts) => store.readList(opts).catch(refused);
    const readAbout = (a, opts) => store.readAbout(a, opts).catch(refused);

    // ── the head of the screen of an agent (board AgF2HeadA) ─────────────────────────────────────────────────
    // In the middle the name with the chevron (a press — the passport), under it only what is wrong with the agent as a
    // whole: «Paused» in grey, «Failed: <reason>» in red; an agent that waits, works or rests has no line (Gennady,
    // 27.11.2026: the waiting is said by the lines of the chats, the work by the spinner of the working chat). On the
    // right «Activity» — the journal.
    function stateLine(a) {
      const s = stateOf(a);
      if (s === 'paused') return { sub: 'Paused' };
      if (s === 'failed') {
        const why = oneLine(a.failed_reason);
        return { sub: why ? `Failed: ${why}` : 'Failed', subTone: 'danger' };
      }
      return {};
    }
    function folderHead(a) {
      return Object.assign({
        title: a.name || a.key,
        lead: orderButton(),
        onTitle: () => openPassport(a),
        titleLabel: `${a.name || a.key}: the passport`,
        action: { icon: (S.MARKS.tool && S.MARKS.tool.activity) || CLOCK, label: 'Activity', ariaLabel: 'Activity: what the agent did', onClick: () => openLog(a) },
        tail: newChatButton(a),
      }, stateLine(a));
    }
    // «New chat» with the agent in the head: a section in a place of its own has no capsule of the window.
    function newChatButton(a) {
      if (!deps.newChat) return null;
      const b = S.button('lex-section-icon', null, () => deps.newChat({ key: a.key, name: a.name || a.key }));
      b.appendChild(S.markSvg(PENCIL, 20, 2));
      b.title = 'New chat';
      b.setAttribute('aria-label', 'New chat');
      return b;
    }
    function paintHead() {
      if (frame.screen !== 'agent' || !current || typeof frame.setHead !== 'function') return;
      frame.setHead(folderHead(current));
    }

    // ── the folder of an agent ────────────────────────────────────────────────────────────────────────────────
    // The task chats in one list (27.11.2026). The state of a chat is its status dot by the one rule (LexSection.chatDot,
    // Gennady 15.12.2026): yellow while it waits for Gennady and its word is unread — opened, it goes; grey, breathing,
    // while the agent works; blue while a word of it is unread (the slot of its unread, read again at every signal); none
    // when it is read. Read — he himself read the chat to its end (wc-thread.js, heldAnswer). The second line says what
    // the agent says: the last word of a waiting or closed chat, the step of a working one — or its last word, or the
    // title of the task — never empty, never «Waiting for you:» or a stage word. The bold title is the unread's. The time
    // at the right. On a wide window the line of the chat on the right stands picked.
    function chatSub(c) {
      if (c.state === 'waiting' || c.state === 'closed') return oneLine(c.last) || oneLine(c.title);
      return oneLine(c.stageText) || oneLine(c.last) || oneLine(c.title);
    }
    const chatStatus = (c) => (c.state === 'waiting' ? 'waiting' : c.state === 'closed' ? null : 'working');
    // o — a list out of the folder draws the line (lex-flow.js): { agent: { key, name } — whose chat it is, face — the sign of
    // the agent, who, sub — «<agent>: <its last words>» under the topic (in the folder every chat is of one agent: no sign, no
    // name), open() — the press, after() — the list is read again after a change of the menu }.
    function chatLine(c, o) {
      const who = (o && o.agent) || current;
      const row = S.row({
        chat: true, topic: true,
        id: c.chatKey, title: c.title || 'Chat', face: (o && o.face) || null, who: (o && o.who) || '',
        sub: o && typeof o.sub === 'string' ? o.sub : chatSub(c),
        time: S.listTime(c.at), unread: { chat: c.chatKey }, status: { chat: c.chatKey, state: chatStatus(c) },
        onClick: () => (o && o.open ? o.open()
          : frame.open((wanted) => deps.openChat(current, c.chatKey, wanted), 'The chat did not open.')),
      });
      row.classList.add('lex-agent-chat');
      // The menu of a chat (В7.33): Open in new window (В7.79), Mark as read or unread, Archive or Unarchive. A task
      // chat has no pin and no Delete chat in its folder: its place is the agent's state. The Cmd-click and the drag
      // of the same part; the agent itself and its folder give no window.
      if (global.LexChatMenu && c.chatKey && who) {
        const agent = who.key;
        global.LexChatMenu.attach(row, () => ({
          title: c.title || 'Chat',
          window: { kind: 'folder_message', chatKey: c.chatKey, agent },
          pinned: null,
          unread: (Number((S.unread().chats || {})[c.chatKey]) || 0) > 0 || S.lexLast(c.chatKey),
          // A base before the archive gives no flag, and the menu has no Archive.
          archived: typeof c.archived === 'boolean' ? c.archived : undefined,
          // Mute of this one chat (chat_read_one.sql): absent while the server has none
          muted: S.isMuted ? S.isMuted(c.chatKey) : undefined,
          act: (name) => chatAct(c, name, o),
        }));
      }
      return row;
    }
    async function chatAct(c, act, o) {
      const mute = act === 'mute' || act === 'unmute';
      if (mute && S.markMuted) S.markMuted(c.chatKey, act === 'mute');
      try {
        await deps.rpc('chat_act', { p_op_id: S.newOpId(), p_chat_key: c.chatKey, p_act: act });
      } catch (e) {
        if (mute && S.markMuted) S.markMuted(c.chatKey, act !== 'mute');
        if (deps.toast) deps.toast((e && e.message) || 'It did not work.', true);
        return;
      }
      if (mute) return;
      if (o && o.after) { o.after(); return; }
      readFolder({ force: true }).catch((e) => console.warn('[agents] folder:', e && e.message));
    }
    // The row «Archived» at the top of the folder: the sign of the archive, how many chats it holds.
    function archivedRow(n, open) {
      return S.row({ chat: true, topic: true, face: { section: 'archive' }, title: `Archived · ${n}`, onClick: () => (open ? open() : openArchived()) });
    }
    function openArchived() {
      if (!current) return;
      push({ id: 'archived', title: 'Archived', head: { title: 'Archived', sub: current.name || current.key } });
      paintArchived();
      readFolder().catch((e) => say(`The chats did not come. ${(e && e.message) || ''}`.trim(), true));
    }
    function paintArchived() {
      if (frame.screen !== 'archived' || !current) return;
      if (!archivedChats) { frame.body.replaceChildren(); return; }
      if (!archivedChats.length) {
        frame.body.replaceChildren(S.emptyState({ section: 'archive', title: 'No archived chats.' }));
        return;
      }
      const list = make('div', 'lex-section-list');
      for (const c of archivedChats) list.appendChild(chatLine(c));
      keepPlace(frame.body, () => frame.body.replaceChildren(list));
      pick(deps.openKey ? deps.openKey() : null);
    }
    // The order of the folder (В7.73): Group by Date updated | Date created | None, Sort by Last updated | Date created |
    // Name, both ways. Each agent's folder has its own choice, kept on this device (`agent-chats:<agent>`); an agent never
    // set has one list, the last movement first.
    const orderKey = (a) => `agent-chats:${a.key}`;
    const L = global.LexListOrder;
    let order = L.norm();
    function orderButton() {
      return S.orderButton({ prefs: order, onClick: (anchor) => deps.menu(anchor, L.menuItems(order, (next) => {
        order = next;
        if (!current) return;
        L.save(orderKey(current), order);
        store.each('order', current.key);
      })) });
    }
    function chatGroups() {
      return L.arrange(chats, order, { at: (c) => c.at, created: (c) => c.created, name: (c) => c.title || 'Chat' });
    }
    // The actions of the Profi agent over its chats (02.12.2026: from the old «Profi.ru settings» — they are actions, not
    // settings): Monitor — Stop everything, Start everything, Update both Macs (Card topped up while paid replies wait for
    // money); Today — the reports of the day, each on the screen «report» of the section Profi.ru.
    function profiActions() {
      if (!current || current.key !== PROFI_AGENT || !deps.profi || !deps.profi() || !monitor()) return null;
      const st = profiStatus || {};
      const monitorItems = () => [
        { label: 'Stop everything', note: st.stopped ? oneLine(st.stopped) : 'The agent stops on both Macs', icon: 'pause', onSelect: () => profiRun('stop_all', {}, 'Stopped.') },
        { label: 'Start everything', note: 'The agent starts again on the working Mac', icon: 'play', onSelect: () => profiRun('start_all', {}, 'Started.') },
        { label: 'Update both Macs', note: 'The program of the agent updates on both Macs', icon: 'refresh', onSelect: () => profiRun('update_macs', {}, 'The Macs are updating.') },
        ...(st.noMoney ? [{ label: 'Card topped up', note: 'Paid replies are on pause: the card has no money', onSelect: () => profiRun('card_topped_up', {}, 'Paid replies go again.') }] : []),
      ];
      const reports = (global.LexProfi && global.LexProfi.REPORTS) || [];
      const todayItems = () => reports.map(([name, label]) => ({ label, onSelect: () => { const open = deps.profi(); if (open) open('report', name); } }));
      const monitorBtn = S.actionButton('Monitor', (b) => deps.menu(b, monitorItems()));
      const todayBtn = S.actionButton('Today', (b) => deps.menu(b, todayItems()));
      const box = document.createElement('div');
      box.className = 'lex-agent-actions';
      box.append(S.actionsRow([monitorBtn, todayBtn]));
      return box;
    }
    function paintFolder() {
      folderStale = frame.screen !== 'agent';
      if (frame.screen !== 'agent' || !current) return;
      const actions = profiActions();
      const list = make('div', 'lex-section-list');
      if (actions) list.appendChild(actions);
      if (archivedChats && archivedChats.length) list.appendChild(archivedRow(archivedChats.length));
      for (const g of chatGroups()) {
        if (!g.items.length) continue;
        if (g.title) list.appendChild(S.groupLabel(g.title, g.count));
        for (const c of g.items) list.appendChild(chatLine(c));
      }
      if (!chats.length && !(archivedChats && archivedChats.length) && !actions) {
        frame.body.replaceChildren(S.emptyState({ face: S.agentFace(current.key, { size: 48, quiet: true }), title: 'No chats yet',
          line: deps.newChat ? 'New chat above starts one.' : 'New chat below starts one.' }));
        return;
      }
      keepPlace(frame.body, () => frame.body.replaceChildren(list));
      pick(deps.openKey ? deps.openKey() : null);
    }
    // The line of the chat open beside the folder (a wide window) stands picked.
    function pick(chatKey) {
      for (const r of frame.el.querySelectorAll('.lex-agent-chat')) {
        const main = r.querySelector('.lex-section-row-main');
        r.classList.toggle('is-picked', !!chatKey && !!main && main.dataset.id === chatKey);
      }
    }
    function readFolder(opts) { return current ? store.readFolderOf(current.key, opts) : Promise.resolve(); }
    // ── the agent's own main screen (the contract «Scribe в Lex», p. 1) ─────────────────────────────────────────
    // The head: the name in the middle (the passport), Activity at the left, «Chats» at the right — the folder of its
    // task chats. The body: the blocks of place «main» (Scribe: the totals and the history), read from the base.
    function activityButton(a) {
      const b = S.button('lex-section-icon', null, () => openLog(a));
      b.appendChild(S.markSvg((S.MARKS.tool && S.MARKS.tool.activity) || CLOCK, 20, 2));
      b.title = 'Activity';
      b.setAttribute('aria-label', 'Activity: what the agent did');
      return b;
    }
    function mainHead(a) {
      return Object.assign({
        title: a.name || a.key,
        lead: activityButton(a),
        onTitle: () => openPassport(a),
        titleLabel: `${a.name || a.key}: the passport`,
        action: { icon: BUBBLE, label: 'Chats', ariaLabel: 'Chats with the agent', onClick: () => { if (!deps.openFolder || !deps.openFolder(a)) openFolder(a); } },
        tail: newChatButton(a),
      }, stateLine(a));
    }
    function paintMainHead() {
      if (frame.screen !== 'screen' || !current || typeof frame.setHead !== 'function') return;
      frame.setHead(mainHead(current));
    }
    function paintMain() {
      if (frame.screen !== 'screen' || !current) return;
      const ctl = screenOf(current);
      if (!ctl) return;
      ctl.paintMain(frame.body);
    }
    const readScreenOf = (key, opts) => store.readScreenOf(key, opts);
    function openMain(a) {
      current = a;
      push({ id: 'screen', title: a.name || a.key, head: mainHead(a) });
      const body = frame.body;
      body.replaceChildren();
      const ctl = screenOf(a);
      if (!ctl) return;
      ctl.paintMain(body);
      readScreenOf(a.key)
        .catch((e) => { if (e && e.status) say(String(e.message || ''), true); else console.warn('[agents] screen:', e && e.message); });
      aheadRuns(a);
      aheadAbout(a, true);
    }

    // The agent of the screen: its chats as the window holds them.
    function take(a) {
      current = a;
      order = L.load(orderKey(a));
      const f = folders.get(a.key);
      chats = f ? f.chats : [];
      archivedChats = f ? f.archived : null;
      return f;
    }
    function openFolder(a) {
      const f = take(a);
      if (a.key === PROFI_AGENT) readProfiStatus();
      push({ id: 'agent', title: a.name || a.key, head: folderHead(a) });
      if (f) paintFolder(); else frame.body.replaceChildren();
      readFolder().catch((e) => say(`The chats did not come. ${(e && e.message) || ''}`.trim(), true));
      aheadRuns(a);
      aheadAbout(a, true);
    }

    // ── the journal «Activity» (board AgF2Log) ────────────────────────────────────────────────────────────────
    // What the agent did by itself, from the newest, by days (the line of a day, as in a chat). A line: the time, what it
    // did (the subject, or the word of the kind), under it «12 s · Opus 5.5» or «7 min · Opus 5.5», «Failed: …», «Skipped: …», «Running…» or
    // «Queued»; the bubble at the right begins a new chat about this line (AgAskRun). The next page comes when the end of
    // the list comes on the screen (next_before of the base, as it is).
    // How long a run took: under a minute in seconds («28 s»), from a minute in whole minutes («7 min»).
    function runTime(secs) {
      if (!Number.isFinite(secs) || secs <= 0) return '';
      return secs < 60 ? `${Math.max(1, Math.round(secs))} s` : `${Math.round(secs / 60)} min`;
    }
    function runSub(r) {
      const why = oneLine(r.reason);
      // A failed or skipped run that spent tokens shows that too, after its reason.
      const spent = (r.result === 'failed' || r.result === 'skipped') ? runPrice(r) : null;
      const tail = spent ? [` ${why} · `, spent] : [` ${why}`];
      if (r.result === 'failed') return [make('span', 'lex-agent-run-failed', 'Failed:'), ...tail];
      if (r.result === 'skipped') return [make('span', 'lex-agent-run-skipped', 'Skipped:'), ...tail];
      if (r.result === 'running') return [S.agentState({ state: 'working', text: 'Running…' })];
      if (r.result === 'queued') return ['Queued'];
      const words = [runTime(Number(r.duration)), runModel(r.model)].filter(Boolean).join(' · ');
      const price = runPrice(r);
      return price ? [words ? `${words} · ` : '', price] : [words];
    }
    // The price of a run (03.12.2026, docs/spec/29-folders.md «Журнал Activity»): its total in the line — the step of the
    // base (`step`, the shape of answers[].step of list_chat_money) or, without one, its `cost`; a hover opens the window
    // of the step with its parts (lex-step-popup.js), as under a message. No price — no number (not «$0»). The server gives
    // `cost` and `step` to the developer only (folder-agents, op runs).
    function runPrice(r) {
      const Money = global.LexChatMoney;
      const step = r.step && typeof r.step === 'object' && Number.isFinite(Number(r.step.usd)) ? r.step : null;
      const usd = step ? Number(step.usd) : (r.cost != null && r.cost !== '' && Number.isFinite(Number(r.cost)) ? Number(r.cost) : null);
      if (usd == null || !Money) return null;
      const node = make('span', 'lex-agent-run-price', Money.format(usd));
      node.dataset.lexUsd = String(usd);
      const popup = global.LexStepPopup;
      if (popup) {
        // No step yet (a base of before): the window of its total, the model and the tokens of the line, no parts.
        const t = r.tokens && typeof r.tokens === 'object' ? r.tokens : {};
        const a = { api_usd: usd, model: r.model || null, step: step || { v: 1, usd, model: r.model || null,
          read_tokens: t.input != null ? t.input : null, written_tokens: t.output != null ? t.output : null, parts: [] } };
        popup.attach(node, () => Money.stepView(a, null, null));
      }
      return node;
    }
    function runLine(a, r) {
      const time = make('span', 'lex-agent-run-time', hhmm(r.at));
      const sub = make('span', 'lex-agent-run-sub');
      sub.append(...runSub(r));
      const row = S.row({ id: r.id, title: actionWords(r) || 'Run', sub, wrap: true, lead: time, cls: 'lex-agent-run-main' });
      row.classList.add('lex-agent-run');
      row.dataset.at = r.at || '';
      const ask = S.button('lex-section-icon lex-agent-run-ask', null, () => deps.ask(a, { id: r.id, at: r.at, title: actionWords(r) || 'Run' }));
      ask.appendChild(S.markSvg(BUBBLE, 20, 2));
      ask.title = 'Ask about this';
      ask.setAttribute('aria-label', `Ask about this: ${actionWords(r)}`);
      row.appendChild(ask);
      return row;
    }
    // The bottom of what is seen of a list: of its own scroller, or of the window.
    const floorOf = (el) => {
      const body = el.closest('.lex-section-body');
      return Math.min(window.innerHeight, body ? body.getBoundingClientRect().bottom : Infinity);
    };
    let seenEnd = null;
    // The journal painted into a body: a screen of the frame (a narrow window) or the frame beside the folder (aside).
    // The lines drawn are held (`held`, newest first): a quiet first page from the server takes the place of the first
    // page only — the pages read further down stay, and so does the place on the screen (27.11.2026).
    function logInto(host, a) {
      const list = make('div', 'lex-section-list lex-agents-runs');
      const end = make('div', 'lex-agents-runs-end');
      host.replaceChildren(list, end);
      let before = null;
      let done = false;
      let paging = false;
      let lastDay = '';
      let drawn = false;
      let pages = 0;
      let held = [];
      const M = global.LexMessage;
      const runsOf = (got) => (Array.isArray(got && got.runs) ? got.runs.filter((r) => r && r.id) : []);
      function line(r) {
        const day = M && M.dayOf ? M.dayOf(r.at) : '';
        if (day && day !== lastDay) { list.appendChild(M.dayLine(r.at)); lastDay = day; }
        list.appendChild(runLine(a, r));
      }
      function emptyIfNone() {
        if (done && !held.length) host.replaceChildren(S.emptyState({ face: S.agentFace(a.key, { size: 48, quiet: true }), title: 'Nothing done yet' }));
      }
      // A further page: its lines below, those already held skipped (a first page taken while it was on its way).
      function add(got) {
        const ids = new Set(held.map((r) => r.id));
        const runs = runsOf(got).filter((r) => !ids.has(r.id));
        for (const r of runs) line(r);
        held = held.concat(runs);
        before = (got && got.next_before) || null;
        done = !before || !runsOf(got).length;
        pages += 1;
        emptyIfNone();
      }
      // The first page: drawn from what is held, drawn again when the server's differs. With further pages read, the new
      // first page stands over the held lines older than its last one, and the next page still starts where it did.
      function first(got) {
        if (!host.isConnected) return;
        const page = runsOf(got);
        let runs = page;
        const deeper = drawn && pages > 1;
        if (deeper) {
          const ids = new Set(page.map((r) => r.id));
          const lastAt = page.length ? Date.parse(page[page.length - 1].at) || 0 : Infinity;
          runs = page.concat(held.filter((r) => !ids.has(r.id) && (Date.parse(r.at) || 0) <= lastAt));
        }
        keepPlace(host, () => {
          list.replaceChildren();
          host.replaceChildren(list, end);
          lastDay = '';
          for (const r of runs) line(r);
        });
        held = runs;
        drawn = true;
        if (!deeper) {
          before = (got && got.next_before) || null;
          done = !before || !page.length;
          pages = 1;
        }
        emptyIfNone();
        tail();
      }
      // The end still on the screen (a short page): one more. A hidden journal (a screen over it) has no client rects —
      // its rect's top 0 is not «on the screen» (29.11.2026, the same loop as Scribe's history in wc-agent-screen.js).
      function tail() { if (!done && end.isConnected && end.getClientRects().length && end.getBoundingClientRect().top < floorOf(end)) more(); }
      async function more() {
        if (paging || done || !drawn || !before || !host.isConnected) return;
        paging = true;
        try {
          add(await deps.call({ op: 'runs', agent: a.key, before, limit: RUNS_PAGE }));
        } catch (e) {
          if (e && e.status) say(String(e.message || ''));
          else console.warn('[agents] runs:', e && e.message);
        } finally { paging = false; }
        tail();
      }
      logView = { key: a.key, first };
      if (runsFirst.has(a.key)) first(runsFirst.get(a.key).got);
      if (typeof IntersectionObserver !== 'undefined') {
        if (seenEnd) seenEnd.disconnect();
        seenEnd = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) more(); }, { root: null, rootMargin: '400px' });
        seenEnd.observe(end);
      }
      return store.readRunsOf(a.key).catch((e) => {
        if (e && e.status) say(String(e.message || ''));
        else console.warn('[agents] runs:', e && e.message);
      });
    }
    // A press on «Activity»: a narrow window — a screen over the folder; a wide one — the frame beside it, in the place of
    // the chat (the window shows it: deps.onScreen('log-aside')).
    function openLog(a) {
      if (aside && deps.wide()) {
        aside.setHead({ title: 'Activity', sub: a.name || a.key });
        aside.el.hidden = false;
        if (deps.onScreen) deps.onScreen('log-aside', a);
        logInto(aside.body, a);
        return;
      }
      push({ id: 'log', title: 'Activity', head: { title: 'Activity', sub: a.name || a.key } });
      logInto(frame.body, a);
    }
    // The journal beside the folder on a wide window: a frame of its own, without an arrow (the folder is on the left).
    const aside = deps.wide ? S.createFrame({ title: 'Activity', cls: 'lex-agents lex-agents-log' }) : null;
    if (aside) aside.el.hidden = true;
    function closeAside() {
      if (!aside || aside.el.hidden) return false;
      aside.el.hidden = true;
      aside.body.replaceChildren();
      return true;
    }

    // ── the passport: the screen of the agent's settings (variant A, Gennady's choice 02.12.2026) ───────────────
    // One list, as iOS Settings: the face 96, the name, the state, what it is for in a line or two; About › (For, Wakes on,
    // Reads, Writes on a screen of its own); the agent's own blocks of the card (Scribe: Model, Recording description, Keys
    // on this Mac); Jobs — a row per job of the base (its words, «Sonnet 5.5 · high», ›) and under them «Chats with you use
    // your model.»; Behaviour — Paused, Engine, the Profi agent's Auto-send and Working Mac; Notifications › with its
    // summary and Memory ›. The instruction is inside each job. A setting goes to the base and the row shows what the base
    // answered; a refusal pops up with the base's words, the value stays as it was.
    function aboutOf(a) { return about.get(a.key) || {}; }
    // The state of the agent itself (27.11.2026): Working, Paused, Failed or Idle — no «Waiting for you», that is a chat's.
    function passportState(a) {
      const s = stateOf(a);
      if (s === 'working') return { text: 'Working' };
      if (s === 'paused') return { text: 'Paused' };
      if (s === 'failed') return { text: `Failed: ${oneLine(a.failed_reason)}`.trim(), tone: 'is-failed' };
      return { text: 'Idle' };
    }
    const listText = (v) => (Array.isArray(v) ? v.map(oneLine).filter(Boolean).join('; ') : oneLine(v));
    function aboutBlock(a, p) {
      const rows = [
        { caption: 'For', value: oneLine(p.goal || a.goal) || '—' },
        { caption: 'Wakes on', value: listText(p.wakes) || '—' },
        { caption: 'Reads', value: listText(p.reads) || '—' },
        { caption: 'Writes', value: listText(p.writes) || '—' },
      ];
      return S.aboutBlock('About', rows);
    }
    // The words of a job's model and level: «Sonnet 5.5», «high» (a job without thinking: «off»).
    const modelWord = (model) => runModel(model) || 'Not set';
    // A job on its own model outside Anthropic has no level: the model alone («Decision 1.1»).
    const levelWord = (j) => (j.model && !isAnthropic(j.model) ? '' : j.thinking === 'off' ? 'off' : String(j.effort || ''));
    const jobValue = (j) => [modelWord(j.model), levelWord(j)].filter(Boolean).join(' · ');
    const LEVEL_WORDS = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', off: 'Off' };
    const levelLabel = (v) => LEVEL_WORDS[v] || String(v || '');
    // The jobs of the agent as the window holds them: null — not read yet (or a base before the jobs).
    const jobsOf = (a) => (store.jobs.has(a.key) ? store.jobs.get(a.key) : null);
    const topJobs = (list) => list.filter((j) => !j.inside);
    // The agents whose server answered 404 or 400 to the jobs (a server before them): the passport keeps «Text model» for them.
    const noJobs = new Set();
    // The summary of the row Notifications: the Profi agent — its kinds («7 on · 2 off»); another — what its chats may
    // notify about.
    function profiKinds() {
      const g = (store.kinds || []).find((x) => x && x.group === 'profi');
      return g && Array.isArray(g.kinds) ? g.kinds : null;
    }
    function notifySummary(a, notify) {
      const k = a.key === PROFI_AGENT ? profiKinds() : null;
      if (k && k.length) return S.kindsSummary(k);
      return (NOTIFY.find((x) => x.value === notify) || NOTIFY[0]).label;
    }
    // What the monitor of Profi.ru says of itself (profi_home().status), for Auto-send, Working Mac and Monitor; one read
    // per opening of the agent's screens, painted when it comes.
    let profiStatus = null;
    let profiMonitor = null;
    function monitor() {
      if (!profiMonitor && global.LexProfi && global.LexProfi.monitorOf) profiMonitor = global.LexProfi.monitorOf({ rpc: deps.rpc, signals: deps.signals });
      return profiMonitor;
    }
    function readProfiStatus() {
      const m = monitor();
      if (!m || !deps.profi || !deps.profi()) return;
      m.status().then((st) => {
        profiStatus = st || {};
        if (frame.screen === 'passport') paintPassport(PROFI_AGENT); else paintCards(PROFI_AGENT);
        if (frame.screen === 'agent' && current && current.key === PROFI_AGENT) paintFolder();
      }).catch((e) => console.warn('[agents] profi status:', e && e.message));
    }
    // A command to the monitor from a screen of the agent: the line says it goes, then what came of it.
    async function profiRun(kind, args, done) {
      const m = monitor();
      if (!m) return false;
      deps.toast('Going to the monitor…');
      const res = await m.run(kind, args);
      if (res && res.ok === false) { deps.toast(res.error || 'It did not work.', true); return false; }
      deps.toast(done);
      readProfiStatus();
      return true;
    }
    // The Profi agent's own rows of Behaviour: Auto-send (the monitor's «Sending») and Working Mac (the Mac that keeps
    // Profi.ru open: a choice of the Macs the monitor knows).
    function profiRows() {
      const st = profiStatus;
      if (!st) return [];
      const macs = Array.isArray(st.macs) ? st.macs : [];
      const working = macs.find((m) => m.working);
      return [
        S.settingRow({ id: 'auto', title: 'Auto-send', note: st.noMoney ? 'Paid replies are on pause: the card has no money.' : 'Sends a reply by itself when it is sure.',
          toggle: { on: !!st.auto, onChange: (on, input) => {
            if (input) input.disabled = true;
            profiRun(on ? 'auto_on' : 'auto_off', {}, on ? 'Auto-send is on.' : 'Auto-send is off.').then((ok) => {
              if (input) { input.disabled = false; if (!ok) input.checked = !on; }
            });
          } } }),
        S.settingRow({ id: 'mac', title: 'Working Mac', note: st.switching ? 'A switch is going on.' : 'The Mac that keeps Profi.ru open', menu: {
          value: working ? working.name : (macs.length ? 'None' : '—'),
          onOpen: (anchor) => deps.menu(anchor, macs.map((m) => ({ label: m.name, checked: !!m.working,
            note: m.working ? 'Working now' : 'Switches here: about a minute',
            onSelect: () => { if (!m.working) profiRun('switch_mac', { mac: m.id }, 'Switching: it takes about a minute.'); } }))),
        } }),
      ];
    }
    // The row of a job: its name, what it does, «Sonnet 5.5 · high» and ›.
    function jobRow(a, j, go) {
      return S.settingRow({ id: `job|${j.job}`, title: j.name || j.job, note: oneLine(j.description), go: { value: jobValue(j),
        onClick: () => (go ? go(`job:${j.job}`) : openJob(a, j.job)) } });
    }
    // The passport of an agent as a node: the screen «passport» of the section, and the screen of the agent beside its
    // task chat on the board (passportCard, webchat/wc-board-chat.js). go(what) — where its rows lead ('about',
    // 'job:<job>', 'notifications', 'memory'); none — the screens of this section.
    function passportRoot(a, go) {
      const p = aboutOf(a);
      const merged = Object.assign({}, a, p.state ? { state: p.state } : {});
      const root = make('div', 'lex-agent-passport');
      const st = passportState(merged);
      const top = make('div', 'lex-agent-top');
      top.append(S.agentFace(a.key, { size: 96, name: a.name || a.key }), make('div', 'lex-agent-name', a.name || a.key),
        make('div', `lex-agent-state${st.tone ? ` ${st.tone}` : ''}`, st.text));
      const goal = oneLine(p.goal || a.goal);
      if (goal) top.appendChild(make('div', 'lex-agent-for', goal));
      root.appendChild(top);
      root.appendChild(S.settingsBlock([S.settingRow({ id: 'about', title: 'About', note: 'For · Wakes on · Reads · Writes',
        go: { value: '', onClick: () => (go ? go('about') : openAbout(a)) } })]));
      // The agent's own blocks of the card (Scribe: Model, Recording description, Keys on this Mac), after About.
      const ctl = screenOf(a);
      if (ctl) for (const n of ctl.cardBlocks()) root.appendChild(n);
      const model = { model: p.model || a.model, effort: p.effort || a.effort };
      // An agent with a text model has jobs (model_kind «none» gives model null and no jobs: Scribe has recognizers).
      const textModel = !!model.model;
      const list = jobsOf(a);
      if (list && topJobs(list).length) {
        root.appendChild(S.settingsGroup('Jobs', [S.settingsBlock(topJobs(list).map((j) => jobRow(a, j, go))),
          S.settingsFoot('Chats with you use your model.')]));
      } else if (textModel && !list && !noJobs.has(a.key)) {
        // The jobs not held yet (no copy on this device): the skeleton of their rows holds their place (В7.87).
        const K = global.LexSkeleton;
        if (K && K.list && K.settingRow) root.appendChild(S.settingsGroup('Jobs', [K.list(K.settingRow, 2)]));
      } else if (textModel && !list) {
        // A base before the jobs (404): the agent's one model, as before them.
        root.appendChild(S.settingsBlock([S.settingRow({ id: 'model', title: 'Text model', note: 'Its own work. Chats with you use your model.', menu: { value: modelLabel(model),
          onOpen: (anchor) => deps.pickModel(anchor, modelId(model), (id) => {
            const [, m, effort] = String(id).split(':');
            store.saveModel(a.key, m, effort);
          }) } })]));
      }
      const engine = p.engine || a.engine || null;
      const notify = p.notify || a.notify || 'all';
      const paused = p.paused != null ? !!p.paused : !!a.paused;
      const pauseMain = p.pause_main || a.pause_main || 'queue';
      const mem = Array.isArray(p.memory) ? p.memory : null;
      root.appendChild(S.settingsGroup('Behaviour', [S.settingsBlock([
        S.settingRow({ id: 'paused', title: 'Paused', note: PAUSE_NOTE[pauseMain] || PAUSE_NOTE.queue, toggle: { on: paused,
          onChange: (on, input) => store.save(a.key, { paused: on }).then((ok) => { if (!ok && input) input.checked = !on; }) } }),
        ...(engine ? [S.settingRow({ id: 'engine', title: 'Engine', menu: { value: engineLabel(engine),
          onOpen: (anchor) => deps.menu(anchor, ENGINES.map((x) => ({ label: x.label, checked: x.value === engine,
            onSelect: () => { store.saveEngine(a.key, x.value); } }))) } })] : []),
        ...(a.key === PROFI_AGENT ? profiRows() : []),
      ])]));
      root.appendChild(S.settingsBlock([
        S.settingRow({ id: 'notify', title: 'Notifications', go: { value: notifySummary(a, notify),
          onClick: () => (go ? go('notifications') : openNotifications(a)) } }),
        S.settingRow({ id: 'memory', title: 'Memory', go: { value: mem ? (mem.length ? `${mem.length} ${mem.length === 1 ? 'note' : 'notes'}` : 'No notes') : '',
          onClick: () => (go ? go('memory') : openMemory(a)) } }),
      ]));
      return root;
    }
    // ── About: what the agent is for, what wakes it, what it reads and writes ─────────────────────────────────
    function openAbout(a) {
      push({ id: 'about', title: 'About', head: { title: 'About', sub: a.name || a.key } });
      paintAbout();
      readAbout(a).catch((e) => console.warn('[agents] about:', e && e.message));
    }
    function paintAbout() {
      if (frame.screen !== 'about' || !current) return;
      const root = make('div', 'lex-agent-passport');
      root.appendChild(aboutBlock(current, aboutOf(current)));
      frame.body.replaceChildren(root);
    }
    // ── a job: what it does, its instruction, its model, level and fallback, how often it runs ─────────────────────
    // A value set on the job itself is the job's own; an empty one is the agent's («Same as the agent» under the row),
    // and every menu of a job not on the agent's own row has «Same as the agent» to give its own value back.
    let openJobKey = null;
    function jobOf(a, key) { return (jobsOf(a) || []).find((j) => j.job === key) || null; }
    function openJob(a, key) {
      openJobKey = key;
      const j = jobOf(a, key);
      push({ id: 'job', title: (j && j.name) || key, head: { title: (j && j.name) || key, sub: a.name || a.key } });
      paintJob();
      store.readJobs(a).catch(refused);
    }
    // «Used about 180 times a day.» — the mean of the last 7 days; no count — no line.
    function usedLine(n) {
      if (n == null || !Number.isFinite(Number(n))) return '';
      const v = Number(n);
      if (v <= 0) return 'Not used in the last 7 days.';
      if (v < 1) return 'Used less than once a day.';
      return `Used about ${Math.round(v)} ${Math.round(v) === 1 ? 'time' : 'times'} a day.`;
    }
    const levelsOf = (model) => {
      const R = global.LexModelRegistry;
      const all = (R && R.effortSupport && R.effortSupport[model]) || ['low', 'medium', 'high', 'xhigh', 'max'];
      return all.filter((x) => LEVEL_WORDS[x] && x !== 'off');
    };
    function jobRoot(a, j) {
      const root = make('div', 'lex-agent-passport lex-agent-job');
      const p = aboutOf(a);
      const agentModel = p.model || a.model;
      const agentEffort = p.effort || a.effort;
      const own = !j.on_agent;
      const save = (patch) => store.saveJob(a.key, j.job, patch);
      const same = 'Same as the agent';
      if (j.description) root.appendChild(S.settingsLead(oneLine(j.description)));
      // Instruction: the one of the base — its name, the date of its last edit, › to its text (the job's sections);
      // a file beside the program's code — its name, no way in (Lex does not read the Macs' files).
      const ins = j.instruction;
      const insRow = ins ? S.settingRow({ id: 'instruction', title: ins.name, note: ins.updated_at ? `Updated ${enDate(ins.updated_at)}` : '',
        go: { value: '', onClick: () => openInstruction(a, j.job) } })
        : S.settingRow({ id: 'instruction', title: j.instruction_file ? String(j.instruction_file).split('/').pop() : 'None',
          note: j.instruction_file ? 'A file of its program on the Macs' : 'This job has no instruction' });
      root.appendChild(S.settingsGroup('Instruction', [S.settingsBlock([insRow])]));
      // The job's own models outside Anthropic (extra_models, 03.12.2026: the Person agent's Deadline check on
      // Microsoft-Decision-1.1) stand in its menu past a line; on such a model Thinking and Fallback are rows without a
      // choice, and a pick of the model sends the model alone.
      const extra = (Array.isArray(j.extra_models) ? j.extra_models : []).filter((m) => typeof m === 'string' && m && !isAnthropic(m));
      const onExtra = !!j.model && !isAnthropic(j.model);
      const D = global.LexModelPickerDropdown;
      const idOf = (m) => (!m ? '' : isAnthropic(m) ? `anthropic:${m}:` : `${(D && D.extraModel ? D.extraModel(m).provider : 'other')}:${m}:`);
      const rows = [
        S.settingRow({ id: 'model', title: 'Model', note: own && !j.model_own ? same : '', menu: { value: modelWord(j.model),
          onOpen: (anchor) => deps.pickModel(anchor, idOf(j.model), (id) => {
            const m = String(id).split(':')[1];
            if (m && (m !== j.model || !j.model_own)) save({ model: m });
          }, { levels: false, extra, lead: own ? { label: `${same} · ${modelWord(agentModel)}`, selected: !j.model_own,
            onPick: () => { if (j.model_own) save({ model: null }); } } : null }) } }),
        onExtra
          ? S.settingRow({ id: 'thinking', title: 'Thinking', note: `${modelWord(j.model)} answers without thinking` })
          : S.settingRow({ id: 'thinking', title: 'Thinking', note: own && !j.effort_own && !j.thinking_own ? same : 'How long it thinks before it answers',
            menu: { value: levelLabel(levelWord(j)), onOpen: (anchor) => deps.menu(anchor, [
              ...(own ? [{ label: same, note: levelLabel(agentEffort), checked: !j.effort_own && !j.thinking_own,
                onSelect: () => { if (j.effort_own || j.thinking_own) save({ effort: null, thinking: null }); } }] : []),
              ...(own ? [{ label: 'Off', note: 'Answers at once, without thinking', checked: j.thinking === 'off' && j.thinking_own,
                onSelect: () => { if (j.thinking !== 'off') save({ thinking: 'off' }); } }] : []),
              ...levelsOf(j.model).map((v) => ({ label: levelLabel(v), checked: j.thinking !== 'off' && j.effort === v && (j.effort_own || !own),
                onSelect: () => { if (j.effort !== v || j.thinking === 'off' || !j.effort_own) save({ effort: v, ...(j.thinking_own ? { thinking: null } : {}) }); } })),
            ]) } }),
      ];
      // Fallback: only a job whose program can go to a fallback model (uses_fallback); on a model outside Anthropic —
      // a row without a choice.
      if (j.uses_fallback && onExtra) {
        rows.push(S.settingRow({ id: 'fallback', title: 'Fallback', note: `${modelWord(j.model)} has no fallback` }));
      } else if (j.uses_fallback) {
        rows.push(S.settingRow({ id: 'fallback', title: 'Fallback', note: own && !j.fallback_own ? same : 'When the model does not answer',
          menu: { value: j.fallback_model ? modelWord(j.fallback_model) : 'None',
            onOpen: (anchor) => deps.pickModel(anchor, j.fallback_model ? `anthropic:${j.fallback_model}:` : '', (id) => {
              const m = String(id).split(':')[1];
              if (m && (m !== j.fallback_model || !j.fallback_own)) save({ fallback_model: m });
            }, { levels: false, lead: own ? { label: `${same} · ${p.fallback_model ? modelWord(p.fallback_model) : 'its fallback'}`, selected: !j.fallback_own,
              onPick: () => { if (j.fallback_own) save({ fallback_model: null }); } } : null }) } }));
      }
      const used = usedLine(j.calls_per_day);
      root.appendChild(S.settingsGroup('Model', [S.settingsBlock(rows), used ? S.settingsFoot(used) : null]));
      // A job shown inside this one (Edit on request: the button Rewrite under old messages).
      const inner = (jobsOf(a) || []).filter((x) => x.inside === j.job);
      if (inner.length) {
        root.appendChild(S.settingsGroup('Inside this job', [S.settingsBlock(inner.map((x) => jobRow(a, x)))]));
      }
      return root;
    }
    function paintJob() {
      if (frame.screen !== 'job' || !current || !openJobKey) return;
      const j = jobOf(current, openJobKey);
      if (!j) { frame.body.replaceChildren(); return; }
      if (typeof frame.setHead === 'function') frame.setHead({ title: j.name || j.job, sub: current.name || current.key });
      const keep = frame.body.scrollTop;
      frame.body.replaceChildren(jobRoot(current, j));
      frame.body.scrollTop = keep;
    }
    // ── Notifications: what the chats with the agent may notify about, then the kinds of the agent's own messages ──
    // (the Profi agent: the kinds of the group Profi.ru, the same rows as Settings → Notifications — LexSection.kindsList).
    function openNotifications(a) {
      push({ id: 'notifications', title: 'Notifications', head: { title: 'Notifications', sub: a.name || a.key } });
      paintNotifications(true);
    }
    let kindsView = null;
    function paintNotifications(fresh) {
      if (frame.screen !== 'notifications' || !current) return;
      const a = current;
      const p = aboutOf(a);
      const notify = p.notify || a.notify || 'all';
      const now = NOTIFY.find((x) => x.value === notify) || NOTIFY[0];
      const root = make('div', 'lex-agent-passport');
      root.appendChild(S.settingsGroup('From chats with the agent', [S.settingsBlock([
        S.settingRow({ id: 'notify', title: 'Chats', note: now.note, menu: { value: now.label,
          onOpen: (anchor) => deps.menu(anchor, NOTIFY.map((x) => ({ label: x.label, note: x.note, checked: x.value === notify,
            onSelect: () => { if (x.value !== notify) store.save(a.key, { notify: x.value }); } }))) } }),
      ])]));
      if (a.key === PROFI_AGENT) {
        if (fresh || !kindsView) {
          kindsView = S.kindsList({ rpc: deps.rpc, only: 'profi', menu: deps.menu, tell: (text, error) => say(text, error),
            kept: deps.kept ? () => deps.kept('lex_notification_modes', {}) : null });
          kindsView.load();
        }
        const k = profiKinds();
        root.appendChild(S.settingsGroup(k && k.length ? `What it tells you · ${S.kindsSummary(k)}` : 'What it tells you',
          [kindsView.node, S.settingsFoot('Alarm rings even in silent mode and focus.')]));
      }
      const keep = frame.body.scrollTop;
      frame.body.replaceChildren(root);
      frame.body.scrollTop = keep;
    }
    // key — the agent whose settings changed (its passports on the board paint too); none — the agent on the screen.
    function paintPassport(key) {
      paintCards(key || (current && current.key));
      if (frame.screen !== 'passport' || !current) return;
      const root = passportRoot(current);
      const keep = frame.body.scrollTop;
      frame.body.replaceChildren(root);
      frame.body.scrollTop = keep;
    }
    // The passports standing beside task chats on the board: { key, host, go }; each paints again when its agent's
    // settings come or change (the section's own passport paints them too).
    const cards = new Set();
    function paintCard(c) {
      const a = byKey.get(c.key) || (current && current.key === c.key ? current : c.agent);
      const keep = c.host.scrollTop;
      c.host.replaceChildren(passportRoot(a, c.go));
      c.host.scrollTop = keep;
    }
    function paintCards(key) {
      for (const c of cards) if (!key || c.key === key) paintCard(c);
    }
    // The passport of an agent in a box of its own (the board): → { el, release() } — release when the box goes.
    function passportCard(key, go) {
      const c = { key, agent: byKey.get(key) || { key, name: key }, host: make('div', 'lex-agents lex-board-passport'), go: go || null };
      cards.add(c);
      paintCard(c);
      const read = (a) => {
        readAbout(a).catch((e) => console.warn('[agents] about:', e && e.message));
        readMore(a);
        if (screenOf(a)) readScreenOf(a.key).catch((e) => console.warn('[agents] screen:', e && e.message));
      };
      if (byKey.has(key)) read(byKey.get(key));
      else readList().then(() => { if (!cards.has(c)) return; paintCard(c); read(byKey.get(key) || c.agent); }).catch((e) => console.warn('[agents] list:', e && e.message));
      return { el: c.host, release: () => { cards.delete(c); } };
    }
    // What the passport holds besides About: the jobs, the kinds of notifications and the monitor of the Profi agent.
    function readMore(a) {
      store.readJobs(a).catch((e) => {
        if (e && (e.status === 404 || e.status === 400) && !store.jobs.has(a.key)) { noJobs.add(a.key); paintPassport(a.key); return; }
        console.warn('[agents] jobs:', e && e.message);
      });
      if (a.key === PROFI_AGENT) {
        store.readKinds().catch((e) => console.warn('[agents] kinds:', e && e.message));
        readProfiStatus();
      }
    }
    function openPassport(a) {
      current = byKey.get(a.key) || a;
      push({ id: 'passport', title: a.name || a.key, head: { title: placed ? 'Agent' : '' } });
      paintPassport();
      readAbout(current).catch((e) => console.warn('[agents] about:', e && e.message));
      readMore(current);
      if (screenOf(current)) readScreenOf(current.key).catch((e) => console.warn('[agents] screen:', e && e.message));
    }
    // ── the instruction and the memory (boards AgInstruction, AgMemory): read only ────────────────────────────
    async function ensureAbout(a) {
      if (about.has(a.key)) readAbout(a).catch((e) => console.warn('[agents] about:', e && e.message));
      else await readAbout(a);
      return aboutOf(a);
    }
    // The instruction of a job (its sections of the base's instruction, as the job takes them): under «Instruction» its
    // name and the time of its last edit (board AgInstruction). No job — the agent's own instruction (About).
    let openInstructionJob = null;
    async function openInstruction(a, job) {
      openInstructionJob = job || null;
      const j = job ? jobOf(a, job) : null;
      const sub = (ins) => [ins && ins.name ? ins.name : (a.name || a.key), ins && ins.updated_at ? `updated ${enDate(ins.updated_at, true)}` : ''].filter(Boolean).join(' · ');
      const body = push({ id: 'instruction', title: 'Instruction', head: { title: 'Instruction', sub: sub(j ? j.instruction : aboutOf(a).instruction) } });
      let ins = null;
      try {
        if (job) ins = ((await store.readJobText(a.key, job)) || {}).instruction || null;
        else ins = (await ensureAbout(a)).instruction || null;
      } catch (e) {
        if (frame.body === body) say(`The instruction did not come. ${(e && e.message) || ''}`.trim(), true);
        return;
      }
      if (frame.body !== body) return;
      if (typeof frame.setHead === 'function') frame.setHead({ title: 'Instruction', sub: sub(ins) });
      const text = ins && ins.text ? String(ins.text) : '';
      if (!text) { body.replaceChildren(S.emptyState({ section: 'agents', title: 'No instruction' })); return; }
      const box = make('div', 'lex-agent-doc');
      deps.markdown(box, text);
      body.replaceChildren(box);
    }
    async function openMemory(a) {
      const notes = (p) => (Array.isArray(p.memory) ? p.memory : null);
      const sub = (p) => {
        const m = notes(p);
        return [a.name || a.key, m ? (m.length ? `${m.length} ${m.length === 1 ? 'note' : 'notes'}` : 'No notes') : ''].filter(Boolean).join(' · ');
      };
      const body = push({ id: 'memory', title: 'Memory', head: { title: 'Memory', sub: sub(aboutOf(a)) } });
      const p = await ensureAbout(a);
      if (frame.body !== body) return;
      if (typeof frame.setHead === 'function') frame.setHead({ title: 'Memory', sub: sub(p) });
      const m = (notes(p) || []).slice();
      if (!m.length) { body.replaceChildren(S.emptyState({ section: 'agents', title: 'No notes' })); return; }
      // The main note first, then the newest.
      m.sort((x, y) => (y.main ? 1 : 0) - (x.main ? 1 : 0) || (Date.parse(y.updated_at || '') || 0) - (Date.parse(x.updated_at || '') || 0));
      const list = make('div', 'lex-section-list lex-agent-memory');
      for (const n of m) {
        list.appendChild(S.row({ title: oneLine(n.title) || 'Note', sub: oneLine(n.text || n.description), time: S.listTime(n.updated_at),
          wrap: true, subLines: 3, cls: 'lex-agent-note' }));
      }
      body.replaceChildren(list);
    }

    // The screens of the passport by their names in a place kept or asked for: 'about', 'notifications', 'job:<job>',
    // 'instruction:<job>'.
    const deeper = (what) => what === 'about' || what === 'notifications' || /^(job|instruction):[a-z][a-z0-9-]{1,40}$/.test(String(what || ''));
    function into(a, what) {
      if (what === 'about') openAbout(a);
      else if (what === 'notifications') openNotifications(a);
      else if (String(what).startsWith('job:')) openJob(a, String(what).slice(4));
      else if (String(what).startsWith('instruction:')) openInstruction(a, String(what).slice(12)).catch((e) => console.warn('[agents] instruction:', e && e.message));
    }

    // The screen on top read again (a signal, the section shown again); a task chat on the screen reads itself.
    // Each read asks the server only when what it holds may be old (a signal came: it is).
    async function readScreen() {
      if (frame.screen === 'agent' || frame.screen === 'archived') await Promise.all([readFolder(), readList()]);
      else if (frame.screen === 'screen' && current && screenOf(current)) await Promise.all([readScreenOf(current.key), readList()]);
      else await readList();
    }
    async function look(signal) {
      // An agent's own screen changed: only that screen reads again, the first page and the totals.
      if (signal && signal.event === 'agent_screen') {
        const key = signal.payload && signal.payload.agent;
        if (frame.isShown() && current && current.key === key && (frame.screen === 'screen' || frame.screen === 'passport')) {
          if (screenOf(current)) await readScreenOf(key);
        }
        return;
      }
      if (deps.chatOpen && deps.chatOpen()) {
        const ev = signal && signal.event;
        await deps.onChange(ev === 'folders' ? (signal.payload || null) : null);
      }
      if (frame.isShown()) await readScreen();
    }

    return {
      el: frame.el,
      // The frame of the journal beside the folder (a wide window): the window puts it in the place of the chat.
      aside: aside && aside.el,
      closeAside,
      stopOpening: frame.stopOpening,
      // The section entered from its button: the list; back from a task chat (opts.back) — the screen it was left on.
      async show(opts) {
        if (!(opts && opts.back)) { frame.reset(); current = null; }
        frame.enter();
        told();
        if (frame.screen === 'home' && store.known) paintList();
        try { await readScreen(); } catch (e) { console.warn('[agents] show:', e && e.message); }
        if (frame.isShown()) { frame.watch(); store.ahead(); }
      },
      // The server names the section: its list is read before it is shown (and the model of an agent is known in its chats).
      async warm() { if (!frame.isShown()) await readList(); },
      hide() { frame.unwatch(); },
      // A task chat of the section follows the signals while it is open (wc-app.js enterProfiChat); left — it stops.
      watch() { frame.watch(); },
      unwatch() { frame.unwatch(); },
      // A notification, a link, Today, the place the Mac app comes back to: the frame stands on the agent's own main
      // screen when it has one (Scribe: its history — 29.11.2026, Gennady landed on an empty folder of chats), else on
      // its folder; a chat opens over it, so the arrow of the chat leads there. → the agent ({ key, name }).
      async enter(key) {
        if (!byKey.has(key)) await readList().catch((e) => console.warn('[agents] list:', e && e.message));
        const a = byKey.get(key) || { key, name: key };
        frame.reset();
        if (a.screen && global.LexAgentScreen) openMain(a); else openFolder(a);
        return a;
      },
      // One screen of an agent as the lowest one of this section (a tile of the board): 'passport' | 'log' | 'archived' |
      // 'instruction' | 'memory' | 'screen' | 'folder'; a screen of the passport ('about', 'notifications', 'job:<job>',
      // 'instruction:<job>') stands over the passport; none — its own main screen, else its folder. → the agent.
      async at(key, what) {
        if (!byKey.has(key)) await readList().catch((e) => console.warn('[agents] list:', e && e.message));
        const a = byKey.get(key) || { key, name: key };
        frame.reset();
        const own = !!(a.screen && global.LexAgentScreen);
        if (what === 'passport') openPassport(a);
        else if (deeper(what)) { openPassport(a); into(a, what); }
        else if (what === 'log') { take(a); openLog(a); }
        else if (what === 'archived') { take(a); openArchived(); }
        else if (what === 'instruction') openInstruction(a).catch((e) => console.warn('[agents] instruction:', e && e.message));
        else if (what === 'memory') openMemory(a).catch((e) => console.warn('[agents] memory:', e && e.message));
        else if (own && what !== 'folder') openMain(a);
        else openFolder(a);
        return a;
      },
      // The agent's own main screen (right Cmd+H of Scribe, `agent_screen` of a notification): an agent without one —
      // its folder. → the agent.
      async enterScreen(key) {
        if (!byKey.has(key)) await readList().catch((e) => console.warn('[agents] list:', e && e.message));
        const a = byKey.get(key) || { key, name: key };
        frame.reset();
        if (a.screen && global.LexAgentScreen) openMain(a); else openFolder(a);
        return a;
      },
      agent: (key) => byKey.get(key) || null,
      // Every agent of the list as read so far (a move said in words, wc-app.js goByWords).
      agentsAll: () => [...byKey.values()],
      // An agent as a link names it (lex-links.js go, «?go=agent/<id or name>»): its key, its id, or its name as the base writes
      // it (case and ё aside); null — none of the list.
      agentNamed: (x) => {
        const fold = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/ё/g, 'е');
        const w = fold(x);
        if (!w) return null;
        if (byKey.has(String(x))) return byKey.get(String(x));
        for (const a of byKey.values()) if (fold(a.id) === w || fold(a.key) === w || fold(a.name) === w) return a;
        return null;
      },
      // The agent of the screen on top: its folder, its journal, its passport, its instruction or memory; null on the list.
      // The capsule «New chat» on these screens begins a chat with it (wc-app.js openQuick → newAgentChat).
      // profile, talk — where its arrow sends and what its field takes, as the server's list says (LexChatProfile.profileOfAgent).
      currentAgent: () => {
        if (!current) return null;
        const a = byKey.get(current.key) || current;
        return { key: current.key, name: current.name || current.key, profile: a.profile || null, talk: a.talk || null };
      },
      // The screen on top: home, screen, agent, log, passport, instruction, memory.
      get screen() { return frame.screen; },
      // The passport of an agent from the head of its task chat (the chat leaves, the passport stands over its folder).
      passport(key) {
        const a = byKey.get(key) || (current && current.key === key ? current : { key, name: key });
        if (!current || current.key !== key || frame.screen === 'home') {
          frame.reset();
          if (a.screen && global.LexAgentScreen) openMain(a); else openFolder(a);
        } else while (frame.screen !== 'agent' && frame.screen !== 'screen' && frame.screen !== 'home') frame.pop();
        openPassport(a);
      },
      // The passport of an agent beside its task chat on the board (wc-board-chat.js): → { el, release() }.
      passportCard,
      // ── for the unit «list + open» of the board (wc-board-unit.js): the agents and their folders, read as the section
      // reads them (the copy first, the server when what is held may be old) ──
      // agents() → the list in the section's order, or null before the first reading (one is asked for then);
      // folderOf(key) → { chats, archived } or null (read then); line(a, open) — the agent's line; onList(fn) → stop() — the list read again.
      agents() { if (!store.known || !fresh('list')) readList().catch((err) => { fault('the list was not read', err); }); return store.known ? store.agents.slice() : null; },
      folderOf(key) {
        if (!key) return null;
        if (!folders.has(key) || !fresh(`folder:${key}`)) store.readFolderOf(key).catch((err) => { fault('the chats of an agent were not read', err); });
        const f = folders.get(key);
        return f ? { chats: f.chats.slice(), archived: (f.archived || []).slice() } : null;
      },
      agentLine(a, open) {
        const row = S.agentRow(Object.assign(lineOf(a), { onClick: open }));
        // The menu of its line in the section (lex-chat-menu.js).
        if (global.LexChatMenu) global.LexChatMenu.attach(row, () => menuOf(a));
        return row;
      },
      // The menu of an agent's line, for a row of it another block draws («Your move», the small tile «Agents»).
      menuOf: (a) => menuOf(a),
      // The row «Archived» of a folder of n chats, and whether the agent has a screen of its own.
      archivedLine: (n, open) => archivedRow(n, open),
      hasScreen: (key) => { const a = byKey.get(key); return !!(a && a.screen && global.LexAgentScreen); },
      // What the head and the order button of its folder say, for a column of the board: the line under the name («Paused»,
      // «Failed: …») and its chats as the folder arranges them — null while the order is the default (the board's own days).
      stateLine: (key) => { const a = byKey.get(key); return a ? stateLine(a) : {}; },
      groupsOf(key, list) {
        const p = L.load(orderKey({ key }));
        return L.isDefault(p) ? null : L.arrange(list, p, { at: (c) => c.at, created: (c) => c.created, name: (c) => c.title || 'Chat' });
      },
      // ⋯ of a tile that shows this agent: what its line and the head of its folder have — Mute, the order.
      items(key) {
        const a = byKey.get(key) || { key };
        const m = menuOf(a);
        const p = L.load(orderKey(a));
        return [
          m && typeof m.muted === 'boolean' ? { label: m.muted ? 'Unmute' : 'Mute', icon: m.muted ? 'bell' : 'bellOff', onSelect: () => m.mute(!m.muted) } : null,
          { label: 'Group and sort', svg: S.markSvg(S.MARKS.tool.order, 18, 2), items: L.menuItems(p, (next) => { L.save(orderKey(a), next); store.each('order', key); setTimeout(tell, 0); }) },
        ].filter(Boolean);
      },
      onList(fn) { watchers.add(fn); return () => watchers.delete(fn); },
      // The screens over the list of the agents and whose they are (the place of a tile after a reload); restore — the same
      // screens again, one over another.
      where: () => (frame.ids.length > 1 && current ? { agent: current.key, ids: frame.ids.slice(1).map((id) => (id === 'job' && openJobKey ? `job:${openJobKey}`
        : id === 'instruction' && openInstructionJob ? `instruction:${openInstructionJob}` : id)) } : null),
      async restore(w) {
        const ids = Array.isArray(w.ids) ? w.ids : [];
        if (!w.agent || !ids.length) return;
        if (!byKey.has(w.agent)) await readList().catch((e) => console.warn('[agents] list:', e && e.message));
        const a = byKey.get(w.agent);
        if (!a) return;
        frame.reset();
        take(a);
        for (const id of ids) {
          if (id === 'agent') openFolder(a);
          else if (id === 'screen') openMain(a);
          else if (id === 'passport') openPassport(a);
          else if (deeper(id)) into(a, id);
          else if (id === 'log') openLog(a);
          else if (id === 'archived') openArchived();
          else if (id === 'instruction') openInstruction(a).catch((e) => console.warn('[agents] instruction:', e && e.message));
          else if (id === 'memory') openMemory(a).catch((e) => console.warn('[agents] memory:', e && e.message));
        }
      },
      // The journal «Activity» of an agent (its head on the board): the section on that screen.
      log(key) {
        const a = byKey.get(key) || { key, name: key };
        frame.reset();
        if (a.screen && global.LexAgentScreen) openMain(a); else openFolder(a);
        openLog(a);
      },
      // A row pressed in the passport of an agent on the board (About, a job, Notifications, Memory): the section on
      // that screen, over the passport.
      go(key, what) {
        this.passport(key);
        const a = current;
        if (what === 'instruction') openInstruction(a).catch((e) => console.warn('[agents] instruction:', e && e.message));
        else if (what === 'memory') openMemory(a).catch((e) => console.warn('[agents] memory:', e && e.message));
        else if (deeper(what)) into(a, what);
      },
      // The open chat changed (a wide window): its line in the folder stands picked.
      pick,
      // The line of a task chat for a list out of the folder («Flow», lex-flow.js): see chatLine.
      line: (c, o) => chatLine(c, o || {}),
      // The arrow of the window as the screens of the section want it (a wide window: the folder beside the chat).
      arrow: () => frame.enter(),
      // The agent's model (the passport, «+ → Text model» in its chats): to the base, the list and the passport show it.
      saveModel: store.saveModel,
      saveEngine: store.saveEngine,
      readList,
      // What the reads did so far (the checks of the section: dev-tools, a press that changes nothing asks nothing).
      stats: store.stats,
      destroy() {
        leaveStore();
        watchers.clear();
        cards.clear();
        logView = null;
        if (seenEnd) seenEnd.disconnect();
        for (const x of screens.values()) { x.leave(); x.ctl.destroy(); }
        screens.clear();
        if (aside) aside.destroy();
        frame.destroy();
      },
    };
  }

  global.WcAgents = { createSection, createStore, modelId, modelLabel, stateOf, sortAgents, KIND_WORDS, NOTIFY, PAUSE_NOTE, ENGINES };
})(typeof window !== 'undefined' ? window : globalThis);
