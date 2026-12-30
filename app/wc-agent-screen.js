// wc-agent-screen.js — the agent's own screen, drawn from the base's description (26.11.2026, the contract «Scribe в
// Lex», p. 1; the first agent with one is Scribe, key `dictation`).
//
// The base describes the screen (folder-agents op «screen» → brain-tool /folders/agents/screen): {v, agent, rev,
// blocks: [{id, kind, v, place, …}]}. A block is typed (Airbnb's Ghost Platform): every kind has exactly one drawer
// here, the data come inside the block, the presses are typed too. A kind this page does not know is skipped with one
// grey line «Update Lex to see this». The words of the screen are the base's (English, as all of Lex).
//   place  card — the block stands in the passport after About; main — on the agent's main screen
//   kind   settings  rows: choice (a menu of options), text (a line of words; show_if {row: [values]}), switch (on/off);
//                     a row with `shell` keeps its value in the Mac program (`__lexShell.acts` names it): a page
//                     without that action does not draw the row, the base's value is the default
//          totals    weeks [{from, to, hours, usd, count}] · months [{month, hours, usd, count}]
//          list      items by pages of 50 (next — the base's mark, as `next_before` of the journal), search (q), group
//                     by day; fields [{key, as}] — as: title, time, meta, duration, money, badge, note; actions [{id,
//                     label, run: copy | server | shell, field?, shell?, on?, confirm?, icon?, audio?, options?}]; an
//                     item's `acts` — what it may do (the base decides). run shell with on:"device" — only on the Mac
//                     whose `__lexShell.device` is the item's `device`; elsewhere the line says `device_label` («On Mac
//                     Kenneth»). `open: true` (29.11.2026, Scribe's history as the old program had it) — a line is open
//                     (В7.114): the meta line, the whole text (Show more past 17 lines), the note, and the actions as
//                     a row of icon buttons under it instead of «⋯»; an action with `audio` (a shell act) is a player
//                     in the row (the Mac sends the sound), with `options` — a menu whose value goes with the press
//          a block's `title` — a group label over it («History», «Totals»)
// A press goes to the base (op «screen_act» {block, row?, action?, id?, value?}) and the block comes back drawn anew
// ({ok, block}) or the line goes ({ok, removed}). The Mac's own presses go to the program (LexMacDictation.act, the
// word `agent`). A signal `agent_screen` {agent} — the open screen reads its first page and the totals again.
//
// create(deps) → { read(), fetch(), take(answer) → changed, repaint(), cardBlocks(), paintMain(host), refresh(), blocks(), has() }
//   deps.agent            the agent's key
//   deps.call(body)       folder-agents (op screen / screen_act)
//   deps.menu(anchor, items)  the page's menu (WcUI.menu)
//   deps.toast(text, error)   the line that pops up
//   deps.confirm(title, body, opts) → Promise<true|null>;  deps.prompt(title, value, opts) → Promise<string|null>
//   deps.money(usd)       the money as the page writes it (WcUI.fmtMoney)
//   deps.onChange()       the blocks changed (the passport paints itself again)
//   deps.onAct(got)       the base took a press ({ block, removed }): another place that draws this screen hears it (heard)
//   deps.reread()         read the screen from the base now (a «Recognize again» of the Mac ended, its row written)
(function (global) {
  'use strict';

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('agents: ' + place, err, code); };

  const KINDS = new Set(['settings', 'totals', 'list']);
  const AS = new Set(['title', 'time', 'meta', 'duration', 'money', 'badge']);
  const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const MAX_TITLE = 400;

  // The Mac program's part of the agent (wc-mac-dictation.js): its device and its presses; null elsewhere.
  const shell = () => global.LexMacDictation || null;
  const canShell = (name) => { const s = shell(); return !!(s && typeof s.can === 'function' && s.can(name)); };
  // A node laid out and with its top above the bottom of its scroller (of the window); a hidden or detached one has no
  // client rects.
  function onScreen(el) {
    if (!el || !el.isConnected || !el.getClientRects().length) return false;
    const body = el.closest('.lex-section-body');
    return el.getBoundingClientRect().top < Math.min(global.innerHeight, body ? body.getBoundingClientRect().bottom : Infinity);
  }

  function duration(ms) {
    const n = Math.round(Number(ms) / 1000);
    if (!Number.isFinite(n) || n <= 0) return '';
    const h = Math.floor(n / 3600);
    const m = Math.floor((n % 3600) / 60);
    const s = String(n % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
  }
  const hhmm = (at) => {
    const d = new Date(at);
    if (!at || Number.isNaN(d.getTime())) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  function hours(h) {
    const n = Number(h);
    if (!Number.isFinite(n)) return '';
    return n >= 10 ? `${Math.round(n)} h` : `${(Math.round(n * 10) / 10).toFixed(1)} h`;
  }
  const count = (n) => `${Number(n) || 0} ${Number(n) === 1 ? 'dictation' : 'dictations'}`;
  // The formatters are made once per kind (a new Intl.DateTimeFormat is ~0.7 ms, LexSection.listTime says why).
  const fmts = {};
  const fmt = (k, o) => fmts[k] || (fmts[k] = new Intl.DateTimeFormat('en-GB', o));
  function weekWords(w) {
    const f = new Date(`${w.from}T12:00:00`);
    const t = new Date(`${w.to}T12:00:00`);
    if (Number.isNaN(f.getTime()) || Number.isNaN(t.getTime())) return `${w.from || ''} – ${w.to || ''}`;
    const day = (d) => fmt('day', { day: 'numeric' }).format(d);
    const month = (d) => fmt('month', { month: 'short' }).format(d);
    return f.getMonth() === t.getMonth() ? `${day(f)}–${day(t)} ${month(t)}` : `${day(f)} ${month(f)} – ${day(t)} ${month(t)}`;
  }
  function monthWords(m) {
    const d = new Date(`${m.month}-15T12:00:00`);
    if (Number.isNaN(d.getTime())) return String(m.month || '');
    return fmt('monthYear', { month: 'long', year: 'numeric' }).format(d);
  }

  function create(deps) {
    const S = global.LexSection;
    const make = S.make;
    let screen = null;            // the last answer of op «screen» without a block
    let hosts = [];               // where the main blocks stand now
    // The ends of the lists drawn: one observer, what each end asks for when it comes on the screen.
    const ends = new WeakMap();
    const seenEnds = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((es) => {
      for (const x of es) if (x.isIntersecting && ends.has(x.target)) ends.get(x.target)();
    }, { root: null, rootMargin: '400px' });
    const lists = new Map();      // the state of a list block: { items, next, q, reading, done }

    const money = (usd) => (usd == null || usd === '' ? '' : (deps.money ? deps.money(usd) : `$${Number(usd).toFixed(2)}`));
    const blocks = () => (screen && Array.isArray(screen.blocks) ? screen.blocks.filter((b) => b && b.id) : []);
    const say = (text, error) => { if (deps.toast) deps.toast(text, error); };
    const opId = () => (S.newOpId ? S.newOpId() : String(Date.now()));

    // The whole screen from the base (the first page of every list) — or from the copy of this device (wc-agents.js
    // reads it through LexReads.twice): take(got) puts it in place, true when it is not what the screen held.
    let taken = null;
    function take(got) {
      if (!got || !Array.isArray(got.blocks)) return false;
      let raw = null;
      try { raw = JSON.stringify(got); } catch (_) { raw = null; }
      if (raw && raw === taken && screen) return false;
      taken = raw;
      screen = got;
      // A list keeps its search and its further pages; its first page is the fresh one.
      for (const b of blocks()) if (b.kind === 'list') mergeFirst(b);
      return true;
    }

    // ── kind «settings» ─────────────────────────────────────────────────────────────────────────────────────────
    function rowValue(b, id) {
      const r = (b.rows || []).find((x) => x && x.id === id);
      return r ? r.value : undefined;
    }
    function shown(b, r) {
      if (!r.show_if || typeof r.show_if !== 'object') return true;
      return Object.entries(r.show_if).every(([k, vals]) => Array.isArray(vals) && vals.includes(rowValue(b, k)));
    }
    async function act(b, body, waitText) {
      let got;
      try {
        got = await deps.call(Object.assign({ op: 'screen_act', agent: deps.agent, block: b.id, opId: opId() }, body));
      } catch (e) {
        say(`${waitText || 'Not saved.'} ${(e && e.message) || ''}`.trim(), true);
        return null;
      }
      putBlock(got);
      if (got && deps.onAct) deps.onAct(Object.assign({ of: b.id }, got));
      return got || {};
    }
    function putBlock(got) {
      if (!got || !got.block || !got.block.id || !screen) return;
      taken = null;
      const i = screen.blocks.findIndex((x) => x && x.id === got.block.id);
      if (i >= 0) screen.blocks[i] = got.block; else screen.blocks.push(got.block);
      if (got.block.kind === 'list') mergeFirst(got.block);
    }
    // A press the base took in another place that draws this screen.
    function heard(got) {
      if (!screen) return;
      putBlock(got);
      const st = got.removed ? lists.get(got.of) : null;
      if (st) st.items = st.items.filter((x) => x.id !== got.removed);
      repaint();
    }
    function settingRow(b, r) {
      if (!r || !r.id || !shown(b, r)) return null;
      if (r.shell && !canShell(r.shell)) return null;
      const title = String(r.title || r.id);
      if (r.type === 'choice') {
        const opts = Array.isArray(r.options) ? r.options : [];
        const now = opts.find((o) => o && o.value === r.value);
        return S.settingRow({ id: r.id, title, note: r.note || undefined, menu: {
          value: now ? now.label : (r.value || '—'),
          onOpen: (anchor) => deps.menu(anchor, opts.map((o) => ({ label: o.label, note: o.note, checked: o.value === r.value,
            onSelect: async () => {
              if (o.value === r.value) return;
              const got = await act(b, { row: r.id, value: o.value });
              if (got) { say(`${title}: ${o.label}`); changed(); }
            } }))),
        } });
      }
      if (r.type === 'text') {
        const v = oneLine(r.value);
        return S.settingRow({ id: r.id, title, note: r.note || undefined, go: {
          value: v ? (v.length > 40 ? `${v.slice(0, 40)}…` : v) : (r.placeholder || 'None'),
          onClick: async () => {
            const next = await deps.prompt(title, String(r.value || ''), { maxlength: Number(r.max) || 1000, okText: 'Save',
              body: r.placeholder || undefined });
            if (next == null || next === String(r.value || '')) return;
            const got = await act(b, { row: r.id, value: next });
            if (got) changed();
          },
        } });
      }
      if (r.type === 'switch') {
        const local = r.shell && shell() && typeof shell().keysHere === 'function' ? shell().keysHere() : null;
        const on = typeof local === 'boolean' ? local : !!r.value;
        return S.settingRow({ id: r.id, title, note: r.note || undefined, toggle: { on,
          onChange: async (next, input) => {
            if (r.shell) {
              if (!shell().act(r.shell, null, next) && input) input.checked = !next;
              return;
            }
            const got = await act(b, { row: r.id, value: next });
            if (!got && input) input.checked = !next;
            else changed();
          } } });
      }
      return unknownRow();
    }
    const unknownRow = () => S.settingsBlock([S.row({ title: 'Update Lex to see this', cls: 'lex-agent-screen-unknown' })]);
    function settings(b) {
      return S.settingsBlock((b.rows || []).map((r) => settingRow(b, r)).filter(Boolean));
    }

    // ── kind «totals» ───────────────────────────────────────────────────────────────────────────────────────────
    function totals(b) {
      const n = make('div', 'lex-section-list lex-agent-screen-totals');
      if (b.title) n.appendChild(S.groupLabel(String(b.title)));
      const line = (title, x) => S.row({ title, sub: [hours(x.hours), count(x.count)].filter(Boolean).join(' · '), time: money(x.usd) });
      const weeks = Array.isArray(b.weeks) ? b.weeks : [];
      const months = Array.isArray(b.months) ? b.months : [];
      if (weeks.length) {
        n.appendChild(S.groupLabel('Weeks'));
        for (const w of weeks) n.appendChild(line(weekWords(w), w));
      }
      if (months.length) {
        n.appendChild(S.groupLabel('Months'));
        for (const m of months) n.appendChild(line(monthWords(m), m));
      }
      return n;
    }

    // ── kind «list» ─────────────────────────────────────────────────────────────────────────────────────────────
    const order = (x, y) => (Date.parse(y.at || '') || 0) - (Date.parse(x.at || '') || 0) || String(y.id).localeCompare(String(x.id));
    function stateOf(b) {
      if (!lists.has(b.id)) lists.set(b.id, { items: [], next: null, q: '', reading: false, done: false, block: b });
      return lists.get(b.id);
    }
    // The first page of the base: its lines replace the same lines, new ones come in; the further pages stay.
    function mergeFirst(b) {
      const st = stateOf(b);
      st.block = b;
      if (st.q) return;   // a search on the screen keeps its own lines; it reads again by itself
      const fresh = Array.isArray(b.items) ? b.items.filter((x) => x && x.id) : [];
      if (!st.items.length) { st.items = fresh; st.next = b.next || null; st.done = !b.next; return; }
      const by = new Map(st.items.map((x) => [x.id, x]));
      for (const x of fresh) by.set(x.id, x);
      const oldest = fresh.length ? fresh[fresh.length - 1] : null;
      // A line of the first page's span that the base no longer gives is gone (Delete on another surface).
      const keep = [...by.values()].filter((x) => fresh.some((f) => f.id === x.id) || !oldest || order(x, oldest) > 0);
      st.items = keep.sort(order);
    }
    async function page(b, host, fresh) {
      const st = stateOf(b);
      if (st.reading || (!fresh && (st.done || !st.next))) return;
      st.reading = true;
      try {
        const body = { op: 'screen', agent: deps.agent, block: b.id };
        if (!fresh && st.next) body.before = st.next;
        if (st.q) body.q = st.q;
        const asked = st.q;
        const got = await deps.call(body);
        if (asked !== st.q) return;
        const blk = got && Array.isArray(got.blocks) ? got.blocks.find((x) => x && x.id === b.id) : null;
        const items = blk && Array.isArray(blk.items) ? blk.items.filter((x) => x && x.id) : [];
        st.items = fresh ? items : st.items.concat(items.filter((x) => !st.items.some((y) => y.id === x.id)));
        st.next = (blk && blk.next) || null;
        st.done = !st.next || !items.length;
      } catch (e) {
        if (e && e.status) say(String(e.message || ''), true);
        else console.warn('[agent-screen] page:', e && e.message);
      } finally { st.reading = false; }
      paintList(b, host);
    }
    function actionsOf(b, item) {
      const all = Array.isArray(b.actions) ? b.actions : [];
      const may = Array.isArray(item.acts) ? item.acts : [];
      const sh = shell();
      const here = !!(sh && sh.device && item.device && sh.device === item.device);
      let elsewhere = false;
      const out = [];
      for (const a of all) {
        if (!a || !may.includes(a.id)) continue;
        if (a.run === 'shell') {
          if (a.on === 'device' && !here) { elsewhere = true; continue; }
          // The recording's own Mac with an older program: the press is not there yet — not «another Mac».
          if (!canShell(a.shell)) { if (!here) elsewhere = true; continue; }
        } else if (a.run !== 'copy' && a.run !== 'server') continue;
        out.push(a);
      }
      return { list: out, elsewhere };
    }
    async function run(b, a, item, host, value) {
      if (a.run === 'copy') {
        const text = String(item[a.field || 'text'] || '');
        // The shared copy of Lex (lex-message.js): the clipboard, and the command copy when WebKit refuses it.
        const M = global.LexMessage;
        let ok = false;
        try { ok = M && M.copyText ? await M.copyText(text) : (await navigator.clipboard.writeText(text), true); } catch (_) { ok = false; }
        if (ok) { if (!b.open) say('Copied'); return true; }
        say('Could not copy', true);
        return false;
      }
      if (a.run === 'shell') {
        if (!shell().act(a.shell, item.id, value)) { say('This Mac cannot do it', true); return false; }
        return true;
      }
      if (a.confirm) {
        const yes = await deps.confirm(a.confirm, oneLine(item.text).slice(0, 140) || undefined, { okText: a.label || 'OK', danger: a.id === 'delete' });
        if (!yes) return;
      }
      const got = await act(b, { action: a.id, id: item.id }, 'It did not work.');
      if (!got) return;
      if (got.removed) {
        const st = stateOf(b);
        st.items = st.items.filter((x) => x.id !== got.removed);
        // Delete on the Mac that holds the recording: its file and its note go too (amendment 2).
        const sh = shell();
        if (a.id === 'delete' && sh && sh.device && sh.device === item.device && canShell('dictation.delete')) sh.act('dictation.delete', item.id);
      }
      paintList(b, host);
    }
    function itemRow(b, item, host) {
      if (b.open) return openRow(b, item, host);
      const fields = (Array.isArray(b.fields) ? b.fields : []).filter((f) => f && AS.has(f.as));
      const val = (as) => { const f = fields.find((x) => x.as === as); return f ? item[f.key] : undefined; };
      let title = oneLine(val('title'));
      if (title.length > MAX_TITLE) title = `${title.slice(0, MAX_TITLE)}…`;
      const { list, elsewhere } = actionsOf(b, item);
      const badge = val('badge');
      // A line without words carries its badge as the title («Recognizing…»), not twice.
      const sub = [oneLine(val('meta')), duration(val('duration')), money(val('money')), badge && title ? oneLine(badge) : '',
        elsewhere && item.device_label ? oneLine(item.device_label) : ''].filter(Boolean).join(' · ');
      const row = S.row({ id: item.id, title: title || (badge ? oneLine(badge) : '—'), sub, time: hhmm(val('time')), wrap: true,
        cls: 'lex-agent-screen-item',
        more: list.length ? list.map((a) => ({ label: a.label || a.id, onSelect: () => { run(b, a, item, host); } })) : null });
      row.classList.add('lex-agent-screen-line');
      if (item.status && item.status !== 'ok') row.dataset.status = item.status;
      return row;
    }
    // ── В7.114 an open line (Scribe's history, 29.11.2026) ─────────────────────────────────────────────────────
    // Over the text the meta line 13 (time · length · recognizer · price · on which Mac) and the state in its colour;
    // the text 16 whole and selectable (past 17 lines — Show more, В7.82); the note of a failure 13; under it a row of
    // icon buttons В7.11 (zone 44, icon 18, `--fg-muted`): the player (play/pause, the line of time, «0:12 / 1:59»),
    // Copy, Recognize again (the menu of the recognizers), Save audio, Delete. Nothing is behind «⋯».
    const busy = new Map();   // id → the time «Recognize again» was pressed (the line says «Recognizing…»)
    const BUSY_MS = 5 * 60 * 1000;
    let playing = null;       // { id, audio, paint }
    function stopPlaying() {
      if (!playing) return;
      try { playing.audio.pause(); } catch (_) { /* noop */ }
      const p = playing;
      playing = null;
      p.paint();
    }
    function iconBtn(name, label, onClick) {
      const btn = make('button', 'lex-answer-row-btn lex-agent-entry-btn');
      btn.type = 'button';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      const ic = global.WcUI && global.WcUI.icon ? global.WcUI.icon(name) : make('span', '', label);
      ic.classList && ic.classList.add('lex-answer-row-icon');
      btn.appendChild(ic);
      btn.addEventListener('click', (e) => { e.stopPropagation(); onClick(btn, e); });
      return btn;
    }
    const clock = (sec) => duration(Math.max(0, sec) * 1000) || '0:00';
    function player(a, item) {
      const box = make('div', 'lex-agent-player');
      const total = Number(item.duration_ms) > 0 ? Number(item.duration_ms) / 1000 : 0;
      const line = make('input', 'lex-agent-player-line');
      line.type = 'range';
      line.min = '0';
      line.step = '0.1';
      line.max = String(total || 1);
      line.value = '0';
      line.setAttribute('aria-label', 'Position');
      // Still — the length alone («1:59»); playing or moved — where it is of how long («0:12 / 1:59»).
      const time = make('span', 'lex-agent-player-time', total ? clock(total) : '');
      let audio = null;
      let loading = false;
      const btn = iconBtn('play', a.label || 'Play', async () => {
        if (playing && playing.id === item.id) { if (audio && !audio.paused) audio.pause(); else if (audio) audio.play().catch((err) => { fault('the sound did not play', err); }); paint(); return; }
        if (loading) return;
        loading = true;
        btn.classList.add('is-wait');
        try {
          const url = await shell().audio(item.id);
          stopPlaying();
          audio = audio || new Audio();
          if (audio.src !== url) audio.src = url;
          audio.ontimeupdate = () => { if (!line.matches(':active')) line.value = String(audio.currentTime); paintTime(); };
          audio.onloadedmetadata = () => { if (Number.isFinite(audio.duration)) line.max = String(audio.duration); paintTime(); };
          audio.onended = () => { audio.currentTime = 0; line.value = '0'; paint(); };
          audio.onpause = paint;
          audio.onplay = paint;
          playing = { id: item.id, audio, paint };
          await audio.play();
        } catch (e) {
          say((e && e.message) || 'This recording does not play', true);
        } finally { loading = false; btn.classList.remove('is-wait'); paint(); }
      });
      btn.classList.add('lex-agent-player-btn');
      line.addEventListener('input', () => {
        if (audio && Number.isFinite(audio.duration)) { audio.currentTime = Number(line.value); paintTime(); }
      });
      function paintTime() {
        const len = audio && Number.isFinite(audio.duration) ? audio.duration : total;
        const at = audio ? audio.currentTime : Number(line.value);
        time.textContent = !at && (!audio || audio.paused) ? (len ? clock(len) : '') : (len ? `${clock(at)} / ${clock(len)}` : clock(at));
        line.style.setProperty('--lex-player-done', `${len ? Math.min(100, (at / len) * 100) : 0}%`);
      }
      function paint() {
        const on = !!(audio && !audio.paused && playing && playing.id === item.id);
        btn.replaceChildren();
        const ic = global.WcUI && global.WcUI.icon ? global.WcUI.icon(on ? 'pause' : 'play') : make('span', '', on ? '❚❚' : '▶');
        ic.classList && ic.classList.add('lex-answer-row-icon');
        btn.appendChild(ic);
        btn.title = on ? 'Pause' : (a.label || 'Play');
        btn.setAttribute('aria-label', btn.title);
        box.classList.toggle('is-on', on);
      }
      box.append(btn, line, time);
      return box;
    }
    function openRow(b, item, host) {
      const fields = (Array.isArray(b.fields) ? b.fields : []).filter((f) => f && (AS.has(f.as) || f.as === 'note'));
      const val = (as) => { const f = fields.find((x) => x.as === as); return f ? item[f.key] : undefined; };
      const { list, elsewhere } = actionsOf(b, item);
      const pressed = busy.get(item.id);
      const isBusy = !!(pressed && Date.now() - pressed < BUSY_MS);
      if (pressed && !isBusy) busy.delete(item.id);
      const row = make('div', 'lex-section-row lex-agent-screen-line is-open');
      row.dataset.id = item.id;
      if (item.status && item.status !== 'ok') row.dataset.status = item.status;
      const entry = make('div', 'lex-agent-entry');
      const head = make('div', 'lex-agent-entry-head');
      const metaWords = [hhmm(val('time')), duration(val('duration')), oneLine(val('meta')), money(val('money')),
        elsewhere && item.device_label ? oneLine(item.device_label) : ''].filter(Boolean).join(' · ');
      head.appendChild(make('span', 'lex-agent-entry-meta', metaWords));
      const badge = isBusy ? 'Recognizing…' : oneLine(val('badge'));
      if (badge) {
        const mark = make('span', 'lex-agent-entry-state', badge);
        mark.dataset.state = isBusy ? 'pending' : (item.status || '');
        head.appendChild(mark);
      }
      entry.appendChild(head);
      const text = String(val('title') == null ? '' : val('title')).trim();
      if (text) {
        const M = global.LexMessage;
        // The words of a line are the one body of a message as typed (LexMessage.body, format 'plain', 08.12.2026): Scribe's
        // lines are what Gennady said, and the stars a dictation puts for a swear word stay stars; links, dates, breaks found.
        const body = M && M.body ? M.body(make('div', 'lex-agent-entry-text'), text, { format: 'plain' }) : make('div', 'lex-agent-entry-text', text);
        entry.appendChild(M && M.readMore ? M.readMore(body, { key: `agent:${deps.agent}:${item.id}` }) : body);
      }
      const note = oneLine(val('note'));
      if (note) entry.appendChild(make('div', 'lex-agent-entry-note', note));
      if (list.length) {
        const acts = make('div', 'lex-answer-row lex-agent-entry-acts');
        for (const a of list) {
          if (a.audio && canShell(a.audio) && shell() && typeof shell().audio === 'function') { acts.appendChild(player(a, item)); continue; }
          const label = a.label || a.id;
          const icon = a.icon || ({ copy: 'copy', retry: 'retry', delete: 'trash', play: 'play', save: 'download' })[a.id] || 'dots';
          if (Array.isArray(a.options) && a.options.length && a.run === 'shell') {
            const btn = iconBtn(icon, label, (anchor) => {
              if (isBusy) return;
              const now = item.model_label;
              deps.menu(anchor, a.options.map((o) => ({ label: o.label, checked: !!now && o.label === now,
                onSelect: () => {
                  if (!shell().act(a.shell, item.id, o.value)) { say('This Mac cannot do it', true); return; }
                  busy.set(item.id, Date.now());
                  paintList(b, host);
                } })));
            });
            if (isBusy) btn.disabled = true;
            acts.appendChild(btn);
            continue;
          }
          const btn = iconBtn(icon, label, async (el) => {
            const ok = await run(b, a, item, host);
            if (ok && a.run === 'copy') {
              el.replaceChildren();
              const ic = global.WcUI.icon('check');
              ic.classList.add('lex-answer-row-icon');
              el.appendChild(ic);
              setTimeout(() => { el.replaceChildren(); const back = global.WcUI.icon(icon); back.classList.add('lex-answer-row-icon'); el.appendChild(back); }, 1500);
            }
          });
          if (a.id === 'delete') btn.classList.add('is-danger');
          acts.appendChild(btn);
        }
        entry.appendChild(acts);
      }
      row.appendChild(entry);
      return row;
    }
    // The Mac's word that a «Recognize again» ended (wc-mac-dictation.js): the line stops saying «Recognizing…». The
    // word comes after the row is written to the base (04.12.2026), and the screen reads it at once (deps.reread): the
    // lines held here are the ones before the retry — painted alone they said «Cancelled» over the new text.
    const onDictation = (e) => {
      const id = e && e.detail && e.detail.id;
      if (!id || !busy.has(id)) return;
      busy.delete(id);
      if (deps.reread) Promise.resolve().then(() => deps.reread()).catch((err) => console.warn('[agent-screen] reread:', err && err.message));
      for (const h of hosts) {
        if (!h.isConnected) continue;
        for (const b of blocks().filter((x) => x.kind === 'list' && x.open)) {
          const node = h.querySelector(`:scope > [data-block="${b.id}"]`);
          if (node) paintList(b, node);
        }
      }
    };
    global.addEventListener('lex-mac-dictation', onDictation);

    function searchBox(b, host) {
      const st = stateOf(b);
      const box = S.settingsBlock([]);
      box.classList.add('lex-agent-screen-search');
      const input = make('input', 'lex-check-input is-block');
      input.type = 'search';
      input.placeholder = 'Search';
      input.autocomplete = 'off';
      input.maxLength = 200;
      input.value = st.q;
      input.setAttribute('aria-label', 'Search');
      let timer = null;
      input.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const q = input.value.trim();
          if (q === st.q) return;
          st.q = q;
          st.items = [];
          st.next = null;
          st.done = false;
          if (!q) { const blk = blocks().find((x) => x.id === b.id); if (blk) mergeFirst(blk); paintList(b, host); return; }
          page(b, host, true);
        }, 300);
      });
      box.appendChild(input);
      return box;
    }
    function paintList(b, host) {
      const st = stateOf(b);
      let list = host.querySelector(':scope > .lex-agent-screen-items');
      if (!list) return;
      const M = global.LexMessage;
      const rows = [];
      let lastDay = '';
      for (const item of st.items) {
        if (b.group === 'day' && M && M.dayOf) {
          const day = M.dayOf(item.at);
          if (day && day !== lastDay) { rows.push(M.dayLine(item.at)); lastDay = day; }
        }
        rows.push(itemRow(b, item, host));
      }
      if (!rows.length && !st.reading) {
        rows.push(make('div', 'lex-section-empty', st.q ? 'Nothing found.' : 'Nothing yet.'));
      }
      // A repaint draws the lines anew: the one that plays keeps its sound only while it stands — stop it first.
      if (playing && !rows.some((r) => r.dataset && r.dataset.id === playing.id)) stopPlaying();
      else if (playing) {
        const old = list.querySelector(`.lex-agent-screen-line[data-id="${CSS.escape(playing.id)}"]`);
        const i = rows.findIndex((r) => r.dataset && r.dataset.id === playing.id);
        if (old && i >= 0) rows[i] = old;
      }
      list.replaceChildren(...rows);
      // The next page only while the end is really on the screen. A screen hidden under another one (a chat pushed over
      // it, another section) has no boxes, and its rect's top 0 is «on the screen»: Scribe's history read all its
      // ~460 pages, each painting all the lines again, the page at 100% CPU for minutes (29.11.2026). Shown again, the
      // IntersectionObserver of the end asks for the page.
      const end = host.querySelector(':scope > .lex-agents-runs-end');
      if (end && !st.done && st.next && onScreen(end)) page(b, host, false);
    }
    function listBlock(b) {
      const host = make('div', 'lex-agent-screen-list');
      host.classList.toggle('is-open', !!b.open);
      if (b.title) host.appendChild(S.groupLabel(String(b.title)));
      if (b.search) host.appendChild(searchBox(b, host));
      host.appendChild(make('div', 'lex-section-list lex-agent-screen-items'));
      const end = make('div', 'lex-agents-runs-end');
      host.appendChild(end);
      if (seenEnds) {
        ends.set(end, () => page(stateOf(b).block || b, host, false));
        seenEnds.observe(end);
      }
      // Drawn once it stands in the document (the end of the list is measured).
      requestAnimationFrame(() => paintList(stateOf(b).block || b, host));
      return host;
    }

    // ── the blocks ──────────────────────────────────────────────────────────────────────────────────────────────
    function draw(b) {
      if (!KINDS.has(b.kind)) return unknownRow();
      if (b.kind === 'settings') return settings(b);
      if (b.kind === 'totals') return totals(b);
      return listBlock(b);
    }
    const cardBlocks = () => blocks().filter((b) => b.place === 'card').map(draw);
    function paintMain(host) {
      hosts = hosts.filter((h) => h.isConnected && h !== host);
      hosts.push(host);
      const main = blocks().filter((b) => b.place === 'main');
      if (!main.length) { host.replaceChildren(); return; }
      host.replaceChildren(...main.map((b) => { const n = draw(b); n.dataset.block = b.id; return n; }));
    }
    function changed() {
      for (const h of hosts) if (h.isConnected) paintMain(h);
      if (deps.onChange) deps.onChange();
    }
    // The blocks taken anew stand in every place they are drawn: the main screen in place, the passport by onChange.
    function repaint() {
      for (const h of hosts) {
        if (!h.isConnected) continue;
        for (const b of blocks().filter((x) => x.place === 'main')) {
          const old = h.querySelector(`:scope > [data-block="${b.id}"]`);
          if (!old) { paintMain(h); break; }
          if (b.kind === 'list') {
            const st = stateOf(b);
            if (st.q) page(b, old, true); else paintList(b, old);
          } else {
            const n = draw(b);
            n.dataset.block = b.id;
            old.replaceWith(n);
          }
        }
      }
      if (deps.onChange) deps.onChange();
    }
    // The Mac's switch changed (`__lexShell.dictation.keysHere`): the card draws itself again.
    const sh = shell();
    const offShell = sh && typeof sh.onShell === 'function' ? sh.onShell(() => { if (deps.onChange) deps.onChange(); }) : null;
    function destroy() {
      stopPlaying();
      global.removeEventListener('lex-mac-dictation', onDictation);
      if (typeof offShell === 'function') offShell();
      if (seenEnds) seenEnds.disconnect();
      hosts = [];
    }

    return { take, heard, repaint, cardBlocks, paintMain, destroy, blocks, has: () => !!screen,
      get rev() { return screen ? screen.rev : null; } };
  }

  global.LexAgentScreen = { create };
})(typeof window !== 'undefined' ? window : globalThis);
