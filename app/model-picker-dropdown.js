// model-picker-dropdown.js — custom model+effort picker.
//
// Replaces the native <select> that used to list text models (grouped by
// provider) plus a second, separate <select> for effort. A native <select>
// can't show a hover submenu — the OS renders it, not us — so this is a
// hand-rolled popup: one row per model, and hovering a model with more than
// one supported effort opens a submenu to the side listing the efforts. Only
// the selected model's level carries a checkmark; another model's levels are
// bare. Clicking the selected model's row keeps its level; clicking another
// model's row takes «low» (Gennady, 23.11.2026) — or, for the model of the chats of
// the page (`keepLevel`), the level that stood (Gennady, 31.12.2026). The provider of the selected
// model stands first and open; the other providers are folded into rows with
// a submenu of their models — the same rule as `ModelMenuItems` on the iPhone.
//
// Two ways in: `mount(trigger, config)` turns a <button> into a full
// self-contained picker (its own popup panel, positioning, outside-click/
// Escape/scroll close). `populateModelRows(container, opts)` is the lower-
// level piece mount() is built on — it only fills an ALREADY-open,
// caller-owned container with the grouped rows + hover-submenu behavior,
// for callers (chat-surface.js's per-message re-ask menu) that already have
// their own anchored-menu open/close/positioning machinery and just need
// the row content and the hover-effort logic, not a second copy of it.
//
// Loaded via manifest content_scripts AFTER model-registry.js and BEFORE
// chat-model-picker.js. Exposes globalThis.LexModelPickerDropdown =
// { mount, open, close, populateModelRows, scrollClosesMenu, takeEscapeForMenu }
// — the last two are the close rules every anchored menu shares (see below).

(function (global) {
  'use strict';

  const ModelRegistry = global.LexModelRegistry;
  // The last place of the mouse in this window: a card of levels that appears under it waits for a move (armSubmenu).
  let lastPointer = null;
  try { document.addEventListener('pointermove', (e) => { lastPointer = [e.clientX, e.clientY]; }, { capture: true, passive: true }); } catch (_) { /* no document */ }
  const PROVIDER_ORDER = ['openai', 'google', 'anthropic'];

  // `only` — необязательное имя поставщика: список сужается до его моделей.
  // Нужен вкладкам поставщиков в панели настроек (2026-09-06): внутри вкладки
  // показываются модели ТОЛЬКО этого поставщика. Не передали — как было, все.
  function textModelsGrouped(only) {
    const groupLabels = ModelRegistry.providerGroupLabel || {};
    const groups = [];
    for (const provider of PROVIDER_ORDER) {
      if (only && provider !== only) continue;
      const models = ModelRegistry.models.filter(
        (m) => m.type === 'text' && !m.hidden && m.provider === provider,
      );
      if (!models.length) continue;
      groups.push({ provider, label: groupLabels[provider] || provider, models });
    }
    return groups;
  }

  async function resolveEffort(apiModel, opts) {
    const supported = ModelRegistry.effortSupport[apiModel] || ['none'];
    let stored = null;
    try { stored = await opts.getEffort(apiModel); } catch (_) { /* noop */ }
    const fallback = ModelRegistry.defaultEffort[apiModel] || supported[0] || 'none';
    return supported.includes(stored) ? stored : fallback;
  }

  // The level a press on a model row takes when the model is not the selected one (Gennady,
  // 23.11.2026): «low»; a model without «low» — its first level.
  function defaultPickEffort(supported) {
    return supported.includes('low') ? 'low' : (supported[0] || 'none');
  }

  // A model of a job that is not in the registry (03.12.2026): `extra_models` of a job of an agent — a model its program
  // calls itself, outside Anthropic («Microsoft-Decision-1.1» of the Person agent's Deadline check). Its id names the
  // maker first: «Microsoft-Decision-1.1» → provider «microsoft», group «Microsoft», label «Decision 1.1». It has no
  // levels and no fallback. The same rule on the iPhone: `ModelCatalog.extra`.
  function extraModel(id) {
    const api = String(id || '');
    const cut = api.indexOf('-');
    const maker = cut > 0 ? api.slice(0, cut) : '';
    const rest = cut > 0 ? api.slice(cut + 1) : api;
    return {
      provider: maker ? maker.toLowerCase() : 'other',
      apiModel: api,
      group: maker || 'Other',
      label: rest.replace(/-/g, ' ') || api,
    };
  }

  // The provider shown open: the selected model's, else Claude, else the first.
  function openProvider(selected, ids) {
    if (selected && ids.includes(selected)) return selected;
    return ids.includes('anthropic') ? 'anthropic' : (ids[0] || null);
  }

  // One open picker at a time, tracked module-wide so opening a second one
  // (or clicking outside, or Escape) always closes whatever was open first.
  let active = null;
  // Номер последнего open(): open() ждёт ответов (getSelected, leadRow, а у
  // меню под блоком «Subtitles» — tailRow.isVisible, до 1,5 с), и второе
  // нажатие за это время начинает новое открытие. Показывает меню только
  // последнее — иначе первое вставало бы на экран мимо `active` и его нечем
  // было бы закрыть.
  let openSeq = 0;

  function closeActive() {
    if (!active) return;
    active.cleanup();
    active = null;
  }
  // Close the open menu only if it was opened from inside `root` — a window
  // that is being hidden takes its own menu with it and leaves a neighbour's.
  function closeIfInside(root) {
    if (active && root && active.anchor && root.contains(active.anchor)) closeActive();
  }

  // ── When a menu opened at a button closes ──────────────────────────────
  //
  // ONE rule for every menu anchored to a button: the model menus of this file
  // (model buttons in settings, the model tree off the «+» menu, the Subtitles
  // block, the answer's model on lex-me.club) and the menus of chat-surface.js
  // openAnchoredMenu (the model under an answer, «+», the voice mode, action
  // presets). chat-surface calls these two functions — there is no second copy.

  // A scroll closes the menu only when it can move the menu's button: the page
  // itself (target = document) or an element that holds the button (the chat
  // feed, the settings window). The menu's own list and a neighbour that
  // scrolls by itself do not: the transcript panel follows the playing video
  // line by line, and closing on that shut every menu within a couple of
  // seconds of a playing video (until v1.262.0 the Subtitles block's too).
  // A button redrawn while the menu is open has no known place any more — then
  // any scroll closes it, as before. The same for a button that is in the page
  // but not on screen (its window was hidden: the side panel switched between
  // its ordinary window and the video chat by a click on the page).
  // isInside(node) — the node belongs to the menu (its list, its submenu).
  function scrollClosesMenu(target, anchor, isInside) {
    if (!target || target.nodeType !== 1) return true;
    if (isInside && isInside(target)) return false;
    if (!anchor || !anchor.isConnected) return true;
    if (typeof anchor.getClientRects === 'function' && anchor.getClientRects().length === 0) return true;
    return target.contains(anchor);
  }

  // Escape closes the open menu — and only it: the event is marked handled
  // (preventDefault) and stopped, so the settings window under the menu, the
  // small Lex window and YouTube itself do not act on the same press. Called
  // from capture-phase listeners: the small window and the side panel stop key
  // bubbling at their root (chat-surface isolateEvents), and a bubbling
  // listener never heard an Escape pressed inside them — the window closed
  // and the menu stayed hanging on the page. The price window (LexDialog) sits
  // above everything; its Escape is its own. Returns true when it took the key.
  function takeEscapeForMenu(e, close) {
    if (e.key !== 'Escape' || e.defaultPrevented) return false;
    try { if (global.LexDialog && typeof global.LexDialog.isOpen === 'function' && global.LexDialog.isOpen()) return false; } catch (_) { /* noop */ }
    e.preventDefault();
    e.stopPropagation();
    close();
    return true;
  }

  document.addEventListener('mousedown', (e) => {
    if (!active) return;
    if (active.contains(e.target)) return;
    closeActive();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (active) takeEscapeForMenu(e, closeActive);
  }, true);
  document.addEventListener('scroll', (e) => {
    if (!active) return;
    if (scrollClosesMenu(e.target, active.anchor, (n) => active.contains(n))) closeActive();
  }, true);

  // The top edge of a card: in a tile of the board — the bottom of its head (LexMessage.topEdge).
  const topEdge = () => (window.LexMessage && window.LexMessage.topEdge ? window.LexMessage.topEdge(4) : 4);

  function clampIntoViewport(el, preferLeft, preferTop) {
    const edge = topEdge();
    const r = el.getBoundingClientRect();
    let left = preferLeft;
    let top = preferTop;
    if (left + r.width > window.innerWidth - 4) left = Math.max(4, window.innerWidth - r.width - 4);
    if (left < 4) left = 4;
    if (top + r.height > window.innerHeight - 4) top = window.innerHeight - r.height - 4;
    if (top < edge) top = edge;
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(top) + 'px';
  }

  // Fills `container` with provider-grouped model rows, each carrying a
  // checkmark for the currently selected model and — for any model with
  // more than one supported effort — a hover submenu of efforts (also
  // checkmarked). This is the ONE place that logic lives; every caller that
  // needs a "pick a model, optionally pick its effort too" list (the bar's
  // own trigger+panel below, and chat-surface.js's per-message re-ask menu)
  // populates its own container through this instead of re-implementing the
  // hover-submenu dance — and the position:fixed-before-measuring-width fix
  // (see openSubmenu) only has to be right in one place.
  //
  // `container` owns its own visibility/positioning/outside-click handling;
  // this function only ever appends rows to it and portals the submenu to
  // <body> (so it isn't clipped by container's own overflow/size). Returns a
  // handle so the caller can fold the submenu into ITS OWN "is this click
  // still inside my menu" and "close everything" logic:
  //   { closeSubmenu(), containsNode(node) }
  //
  // opts.selected: {provider, apiModel} | null — which row gets the checkmark.
  // opts.leadRow: {label, selected, onPick()} | null — optional first row
  //   above the models (a choice that is not a model and has no efforts).
  // opts.tailRow: {label, onPick(row)} | null — optional last row below the
  //   models: an action, not a choice. It does not close the menu — onPick
  //   decides what happens next (see tailRow in open()).
  // opts.getEffort(apiModel): () => Promise<string|null> — persisted effort.
  // opts.onPick(provider, apiModel, effort): called on a committed choice.
  // opts.extra: [model id] | null — models outside the registry (`extraModel`), each a row without levels under the
  //   models, past a line, under its maker's name; onPick(provider, apiModel, '').
  function populateModelRows(container, opts) {
    // Open submenus, by level: 0 — beside a row of `container` (a folded provider, a model's
    // levels, a choice), 1 — beside a row of a level-0 submenu (the levels of a model of a
    // folded provider). Opening one at a level closes that level and the deeper ones.
    const subs = [];

    function closeSubmenu(level) {
      const from = level || 0;
      while (subs.length > from) subs.pop().el.remove();
    }

    // fill(sub) — puts the rows into the new submenu.
    function openSubmenuAt(level, rowEl, key, fill) {
      if (subs[level] && subs[level].key === key) { closeSubmenu(level + 1); return; }
      closeSubmenu(level);
      const sub = document.createElement('div');
      sub.className = 'ytvocab-model-picker-submenu';
      fill(sub);
      // position MUST be set before measuring offsetWidth below — until it
      // is, this is a plain static block appended to <body> and reports its
      // width as the full page width, not its shrink-to-fit content width.
      // That bogus width used to make the "does it fit on the right?" check
      // fail even with room to spare, flipping the submenu all the way to
      // the left edge of the viewport instead of hugging the row.
      sub.style.position = 'fixed';
      document.body.appendChild(sub);
      subs.push({ el: sub, key });
      const rr = rowEl.getBoundingClientRect();
      let left = rr.right + 2;
      const subW = sub.offsetWidth;
      const subH = sub.offsetHeight;
      if (left + subW > window.innerWidth - 4) left = rr.left - subW - 2;
      // Не вылезать за низ окна: у кнопки внизу панели подменю иначе режется.
      const edge = topEdge();
      let top = Math.min(rr.top, window.innerHeight - subH - 4);
      // Never over its own row (06.12.2026): a narrow tile of the board has no room at either side, and the levels lay
      // on the model's row with a level under the still mouse — the next click took it. Then above the row, or under.
      // No room below the row: wholly above it rather than pushed up beside it, where a level stood level with the row
      // and the mouse moving straight right took it (06.12.2026).
      if (left >= 4 && rr.top + subH > window.innerHeight - 4 && rr.top - 2 - subH >= edge) top = rr.top - 2 - subH;
      if (left < 4) {
        left = Math.min(rr.left, window.innerWidth - subW - 4);
        if (rr.top - 2 - subH >= edge) top = rr.top - 2 - subH;
        else if (rr.bottom + 2 + subH <= window.innerHeight - 4) top = rr.bottom + 2;
      }
      sub.style.top = Math.round(Math.max(edge, top)) + 'px';
      sub.style.left = Math.round(Math.max(4, left)) + 'px';
      armSubmenu(sub);
    }

    // A level takes a mouse click only after the mouse has moved over its card (06.12.2026): a card that appeared under
    // a still pointer must not take the click meant for the row under it. A finger, a pen and the keys pass.
    function armSubmenu(sub) {
      sub.__armed = false;
      const at = lastPointer;
      sub.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'mouse' || !at || Math.abs(e.clientX - at[0]) + Math.abs(e.clientY - at[1]) >= 2) sub.__armed = true;
      });
      sub.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') sub.__armed = true; }, true);
    }
    function clickHeld(item, e) {
      const sub = item.closest && item.closest('.ytvocab-model-picker-submenu');
      return !!(sub && sub.__armed === false && e && e.detail > 0);
    }

    // A submenu of choices with a tick on `current` (null — no tick). labelOf — the label of a
    // choice by its value (a level's label is its value).
    function openSubmenu(level, rowEl, key, values, current, onChoose, labelOf) {
      openSubmenuAt(level, rowEl, key, (sub) => {
        for (const eff of values) {
          const item = document.createElement('div');
          item.className = 'ytvocab-model-picker-effort-row';
          if (eff === current) item.classList.add('is-selected');
          const check = document.createElement('span');
          check.className = 'ytvocab-model-picker-check';
          check.textContent = eff === current ? '✓' : '';
          const label = document.createElement('span');
          label.className = 'ytvocab-model-picker-label';
          label.textContent = labelOf ? labelOf(eff) : eff;
          item.appendChild(check);
          item.appendChild(label);
          item.addEventListener('mousedown', (e) => e.stopPropagation());
          item.addEventListener('click', (e) => {
            e.stopPropagation();
            if (clickHeld(item, e)) return;
            onChoose(eff);
          });
          sub.appendChild(item);
        }
      });
    }

    function rowWith(className, labelText, ticked, chevron) {
      const row = document.createElement('div');
      row.className = className;
      if (ticked) row.classList.add('is-selected');
      const check = document.createElement('span');
      check.className = 'ytvocab-model-picker-check';
      check.textContent = ticked ? '✓' : '';
      const label = document.createElement('span');
      label.className = 'ytvocab-model-picker-label';
      label.textContent = labelText;
      row.appendChild(check);
      row.appendChild(label);
      if (chevron) {
        const ch = document.createElement('span');
        ch.className = 'ytvocab-model-picker-chevron';
        ch.textContent = '›';
        row.appendChild(ch);
      }
      return row;
    }

    // One model row at `level` (0 — in `container`, 1 — in a folded provider's submenu).
    // The levels submenu ticks a level only at the selected model; another model's levels are
    // bare (Gennady, 23.11.2026). A press on the row itself: the selected model keeps its level,
    // another model takes «low» (its lowest level when it has no «low»); with opts.keepLevel — the level now — it takes
    // that one (LexModelRegistry.levelFor).
    // opts.levels === false — the models alone, no levels (the screen of a job of an agent, 02.12.2026: its level is a
    // row of its own): no submenu, onPick gets the effort ''.
    // bare — a model outside the registry (opts.extra): no levels whatever opts.levels says.
    function modelRow(parent, provider, m, level, bare) {
      let selected = false;
      try { selected = !!(opts.selected && opts.selected.provider === provider && opts.selected.apiModel === m.apiModel); } catch (_) { /* noop */ }
      const noLevels = opts.levels === false || !!bare;
      const supported = noLevels ? ['none'] : (ModelRegistry.effortSupport[m.apiModel] || ['none']);
      const row = rowWith('ytvocab-model-picker-row', m.label, selected, supported.length > 1);
      let resolvedEffort = null;
      async function effortOfRow() {
        if (!selected) return opts.keepLevel ? ModelRegistry.levelFor(m.apiModel, opts.keepLevel) : defaultPickEffort(supported);
        if (resolvedEffort == null) resolvedEffort = await resolveEffort(m.apiModel, opts);
        return resolvedEffort;
      }
      if (supported.length > 1) {
        row.addEventListener('mouseenter', async () => {
          const ticked = selected ? await effortOfRow() : null;
          openSubmenu(level, row, m.apiModel, supported, ticked, (chosenEff) => {
            closeSubmenu();
            opts.onPick(provider, m.apiModel, chosenEff);
          });
        });
      } else {
        row.addEventListener('mouseenter', () => closeSubmenu(level));
      }
      if (level > 0) row.addEventListener('mousedown', (e) => e.stopPropagation());
      row.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (level > 0 && clickHeld(row, e)) return;
        const eff = noLevels ? '' : await effortOfRow();
        closeSubmenu();
        opts.onPick(provider, m.apiModel, eff);
      });
      parent.appendChild(row);
    }

    // opts.leadRow — необязательная первая строка над моделями: выбор, который
    // не модель и ступеней не имеет, например «(как основной чат)» у заготовки
    // действия. { label, selected, onPick() }.
    if (opts.leadRow) {
      const lead = opts.leadRow;
      const row = rowWith('ytvocab-model-picker-row ytvocab-model-picker-lead-row', lead.label, !!lead.selected, false);
      row.addEventListener('mouseenter', () => closeSubmenu());
      row.addEventListener('click', () => {
        closeSubmenu();
        lead.onPick();
      });
      container.appendChild(row);
    }

    // opts.provider — сузить до одного поставщика (вкладки в настройках).
    // Тогда заголовок группы не рисуется: он повторял бы имя открытой вкладки.
    //
    // Без него (решение Геннадия 23.11.2026, то же правило у айфона — `ModelMenuItems`):
    // поставщик выбранной модели — первым и развёрнутым, с заголовком; остальные свёрнуты —
    // строкой со стрелкой, модели в её подменю. Ничего не выбрано — развёрнут Claude.
    const only = opts.provider || null;
    const groups = textModelsGrouped(only);
    const openId = openProvider(opts.selected && opts.selected.provider, groups.map((g) => g.provider));
    const openGroups = only ? groups : groups.filter((g) => g.provider === openId);
    for (const group of openGroups) {
      if (!only) {
        const groupEl = document.createElement('div');
        groupEl.className = 'ytvocab-model-picker-group-label';
        groupEl.textContent = group.label;
        container.appendChild(groupEl);
      }
      for (const m of group.models) modelRow(container, group.provider, m, 0);
    }
    // opts.extra — the job's own models outside the registry: past a line, under the maker's name, without levels.
    const extra = (Array.isArray(opts.extra) ? opts.extra : []).filter(Boolean).map(extraModel);
    if (extra.length) {
      const sep = document.createElement('div');
      sep.className = 'ytvocab-model-picker-sep';
      container.appendChild(sep);
      for (const group of [...new Set(extra.map((m) => m.group))]) {
        const groupEl = document.createElement('div');
        groupEl.className = 'ytvocab-model-picker-group-label';
        groupEl.textContent = group;
        container.appendChild(groupEl);
        for (const m of extra.filter((x) => x.group === group)) {
          modelRow(container, m.provider, m, 0, true);
        }
      }
    }
    const folded = only ? [] : groups.filter((g) => g.provider !== openId);
    if (folded.length) {
      const sep = document.createElement('div');
      sep.className = 'ytvocab-model-picker-sep';
      container.appendChild(sep);
    }
    for (const group of folded) {
      const row = rowWith('ytvocab-model-picker-row ytvocab-model-picker-provider-row', group.label, false, true);
      const show = () => openSubmenuAt(0, row, '\u0000provider:' + group.provider, (sub) => {
        for (const m of group.models) modelRow(sub, group.provider, m, 1);
      });
      row.addEventListener('mouseenter', show);
      row.addEventListener('click', (e) => { e.stopPropagation(); show(); });
      container.appendChild(row);
    }

    // opts.choiceRow — необязательная строка под моделями, за чертой: выбор, который не модель,
    // из нескольких вариантов («Подписка или токены API», claude_route.sql). Наведение или нажатие
    // раскрывает подменю вариантов с галочкой на нынешнем, как ступени у модели.
    // { label, options: [{value, label}], current, onChoose(value) }.
    if (opts.choiceRow) {
      const ch = opts.choiceRow;
      const sep = document.createElement('div');
      sep.className = 'ytvocab-model-picker-sep';
      container.appendChild(sep);
      const row = document.createElement('div');
      row.className = 'ytvocab-model-picker-row ytvocab-model-picker-choice-row';
      const check = document.createElement('span');
      check.className = 'ytvocab-model-picker-check';
      const label = document.createElement('span');
      label.className = 'ytvocab-model-picker-label';
      label.textContent = ch.label;
      const chevron = document.createElement('span');
      chevron.className = 'ytvocab-model-picker-chevron';
      chevron.textContent = '›';
      row.appendChild(check);
      row.appendChild(label);
      row.appendChild(chevron);
      const labels = new Map(ch.options.map((o) => [o.value, o.label]));
      const show = () => openSubmenu(0, row, '\u0000choice', ch.options.map((o) => o.value), ch.current,
        (value) => { closeSubmenu(); ch.onChoose(value); }, (value) => labels.get(value) || value);
      row.addEventListener('mouseenter', show);
      row.addEventListener('click', show);
      container.appendChild(row);
    }

    // opts.tailRow — необязательная последняя строка под моделями, за чертой:
    // действие, а не выбор модели (пункт «Transcribe audio» под блоком
    // «Subtitles»). Ни галочки, ни ступеней; меню она не закрывает — что
    // дальше, решает onPick (пункт раскрывает под собой подтверждение).
    if (opts.tailRow) {
      const tail = opts.tailRow;
      const sep = document.createElement('div');
      sep.className = 'ytvocab-model-picker-sep';
      container.appendChild(sep);
      const row = document.createElement('div');
      row.className = 'ytvocab-model-picker-row ytvocab-model-picker-tail-row';
      const check = document.createElement('span');
      check.className = 'ytvocab-model-picker-check';
      const label = document.createElement('span');
      label.className = 'ytvocab-model-picker-label';
      label.textContent = tail.label;
      row.appendChild(check);
      row.appendChild(label);
      row.addEventListener('mouseenter', () => closeSubmenu());
      row.addEventListener('click', () => {
        closeSubmenu();
        tail.onPick(row);
      });
      container.appendChild(row);
    }

    return {
      closeSubmenu: () => closeSubmenu(),
      containsNode(node) {
        return subs.some((s) => s.el.contains(node));
      },
    };
  }

  function openPanel(trigger, opts) {
    closeActive();
    const panel = document.createElement('div');
    panel.className = 'ytvocab-model-picker-panel';
    document.body.appendChild(panel);

    // Закрыть именно это меню, если оно ещё открыто (не то, что открыли после).
    const closeThis = () => { if (active && active.panel === panel) closeActive(); };
    // Место на экране: под якорем, внизу места нет — над ним. Зовётся ещё раз,
    // когда меню меняет размер (последняя строка раскрыла подтверждение).
    const place = () => {
      if (!trigger.isConnected) {
        // Якорь перерисовали, пока меню открыто: остаёмся где стоим, только в
        // пределах окна.
        clampIntoViewport(panel, parseFloat(panel.style.left) || 4, parseFloat(panel.style.top) || 4);
        return;
      }
      const tr = trigger.getBoundingClientRect();
      // Внизу места нет (якорь у нижнего края, например «+» композера) — вверх.
      if (opts.side) {
        // Сбоку от строки чужого меню, как подменю: вправо, не влезает — влево.
        let left = tr.right + 2;
        if (left + panel.offsetWidth > window.innerWidth - 4) left = tr.left - panel.offsetWidth - 2;
        clampIntoViewport(panel, left, tr.top);
      } else {
        const below = tr.bottom + 4;
        const fitsBelow = below + panel.offsetHeight <= window.innerHeight - 4;
        clampIntoViewport(panel, tr.left, fitsBelow ? below : tr.top - panel.offsetHeight - 4);
      }
    };

    const rows = populateModelRows(panel, {
      selected: opts.selected,
      provider: opts.provider,
      levels: opts.levels,
      keepLevel: opts.keepLevel || null,
      extra: opts.extra || null,
      leadRow: opts.leadRow
        ? { ...opts.leadRow, onPick: () => { closeActive(); opts.leadRow.onPick(); } }
        : null,
      tailRow: opts.tailRow
        ? { label: opts.tailRow.label, onPick: (row) => opts.tailRow.onPick({ row, panel, relayout: place, close: closeThis }) }
        : null,
      choiceRow: opts.choiceRow
        ? { ...opts.choiceRow, onChoose: (value) => { closeActive(); opts.choiceRow.onChoose(value); } }
        : null,
      getEffort: opts.getEffort,
      onPick: (provider, apiModel, effort) => {
        closeActive();
        opts.onPick(provider, apiModel, effort);
      },
    });

    panel.style.position = 'fixed';
    place();

    active = {
      anchor: trigger,
      panel,
      contains(node) {
        return trigger.contains(node) || panel.contains(node) || rows.containsNode(node);
      },
      cleanup() {
        rows.closeSubmenu();
        panel.remove();
      },
    };
  }

  // trigger: the element (a <button>) that opens the picker on click.
  // opts.getSelected(): () => Promise<{provider, apiModel}|null> — which row
  //   gets the checkmark / .is-selected treatment.
  // opts.getEffort(apiModel): () => Promise<string|null> — the persisted
  //   effort for that model, or null (falls back to the registry default).
  // opts.onPick(provider, apiModel, effort): called once the user commits a
  //   choice, either by clicking the model row (effort = whatever was
  //   checked) or an effort row in the submenu (effort = that explicit pick).
  // opts.leadRow: {label, isSelected(): Promise<bool>, onPick()} — optional
  //   first row above the models, e.g. «(same as main chat)» of an action mode.
  // opts.tailRow: {label (string | () => string), isVisible(): bool |
  //   Promise<bool>, onPick(ctl)} — optional last row below the models, an
  //   action rather than a model («Transcribe audio» under the Subtitles
  //   block). isVisible is asked on every open; onPick gets
  //   ctl = {row, panel, relayout(), close()} and the menu stays open.
  // opts.choiceRow: {label, get(): Promise<{options:[{value,label}], current}|null>, onChoose(value)}
  //   — optional row below the models with a submenu of choices, e.g. «Подписка или токены API»;
  //   get() is asked on every open, null — no row.
  // opts.levels: false — the models without their levels: no submenu, onPick(provider, apiModel, '') (the screen of a
  //   job of an agent, where the level is a row of its own); none — the levels as always.
  // opts.extra: [model id] — the job's own models outside the registry, rows past a line (populateModelRows).
  function mount(trigger, config) {
    trigger.classList.add('ytvocab-model-picker-trigger');
    trigger.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (active && active.contains(trigger)) { closeActive(); return; }
      await open(trigger, config);
    });
  }

  // Открыть дерево под элементом без кнопки-триггера — для пункта чужого меню
  // (строка модели в меню «+» композера): само меню к этому моменту закрыто,
  // дерево встаёт под anchor. config — тот же, что у mount.
  // opts.side — встать сбоку от anchor (открытие по наведению на строку меню).
  async function open(anchor, config, openOpts) {
      if (openOpts && openOpts.side && active && active.anchor === anchor) return;
      closeActive();
      const seq = ++openSeq;
      // config.tailRow — { label, isVisible(), onPick(ctl) }: строка под
      // моделями. Показывать ли её, спрашивается на каждое открытие и сразу —
      // параллельно с остальными вопросами: ответ может идти до секунды.
      const tailShown = config.tailRow
        ? Promise.resolve().then(() => config.tailRow.isVisible()).then((v) => !!v, () => false)
        : null;
      let selected = null;
      try { selected = await config.getSelected(); } catch (_) { /* noop */ }
      // config.provider — строка или функция: вкладка настроек считает её на
      // момент нажатия, а не на момент подключения.
      let provider = null;
      try { provider = (typeof config.provider === 'function') ? config.provider() : (config.provider || null); } catch (_) { /* noop */ }
      // config.leadRow — { label, isSelected(), onPick() }: строка над
      // моделями; отмечена ли она, тоже считается на момент нажатия.
      let leadRow = null;
      if (config.leadRow) {
        let leadSelected = false;
        try { leadSelected = !!(await config.leadRow.isSelected()); } catch (_) { /* noop */ }
        leadRow = { label: config.leadRow.label, selected: leadSelected, onPick: config.leadRow.onPick };
      }
      const choiceGot = config.choiceRow
        ? Promise.resolve().then(() => config.choiceRow.get()).then((v) => v || null, () => null)
        : null;
      let tailRow = null;
      if (tailShown && await tailShown) {
        const label = (typeof config.tailRow.label === 'function') ? config.tailRow.label() : config.tailRow.label;
        tailRow = { label: String(label || ''), onPick: config.tailRow.onPick };
      }
      let choiceRow = null;
      const got = choiceGot ? await choiceGot : null;
      if (got && Array.isArray(got.options) && got.options.length) {
        choiceRow = { label: config.choiceRow.label, options: got.options, current: got.current, onChoose: config.choiceRow.onChoose };
      }
      // Пока ждали, началось другое открытие — показывает оно.
      if (seq !== openSeq) return;
      openPanel(anchor, {
        selected,
        provider,
        leadRow,
        tailRow,
        choiceRow,
        getEffort: config.getEffort,
        onPick: config.onPick,
        levels: config.levels,
        keepLevel: config.keepLevel || null,
        extra: config.extra || null,
        side: !!(openOpts && openOpts.side),
      });
  }

  global.LexModelPickerDropdown = {
    mount, open, close: closeActive, closeIfInside, populateModelRows,
    scrollClosesMenu, takeEscapeForMenu, extraModel,
  };
})(typeof self !== 'undefined' ? self : globalThis);
