// webchat/wc-model-row.js — the row under the field of every chat on a computer: the model on the left, its levels of
// thinking beside it, one press each (Gennady, 31.12.2026: «под блоком текстовым… кнопочка Opus 5.6… а рядом уровень
// размышления: Medium, High, X High и Max… понятно, какая из них выбрана»; STANDARD.md В7.174; the canvas
// https://claude.ai/artifact/LjTC8GkuZw8etGs2qu2XWt). Before it the level was three moves away: «+», the mouse on the
// model, a level.
//
// A computer is a mouse (MOUSE below, the same question lex-chat-window.js asks): a phone keeps the model in «+».
// The choice is the chat's own (31.12.2026, Gennady: «в каком-то чате выбрал один вариант, в другом… другой, чтобы они
// сохранялись»; WC_TEXT_MODEL, wc-app.js): a press moves the mark in this chat alone, a new chat begins with the last one
// picked. Which levels stand — LexComposer.levelRow.
//
// WcModelRow gives:
//   init({ pick(modelId), modelOf(chat) })  the row of this window's field (#wc-model-row, webchat/index.html); modelOf —
//                            the model of a chat as this device has it, a promise: '' — not known here
//   show(modelId)            'provider:model:level' as it stands now; '' — not known yet: the place stands empty
//   lock(on)                 the field takes no text now: the row is pale and not pressed
//   copy(chat)               a still row for the picture of a chat while its frame loads (wc-board-chat.js copyOf), with the
//                            model of that chat; not known here — its place stands empty, as in the chat itself
//   stands(), height()       is the row drawn in this window, and by how much it raises the field
(function (global) {
  'use strict';

  const { el, icon } = WcUI;
  const MOUSE = '(hover: hover) and (pointer: fine)';
  const mouse = global.matchMedia ? global.matchMedia(MOUSE) : { matches: false };
  const HEIGHT = 38;          // 6 over it and its 32 (wc-app.css .wc-model-row)
  const GAP = 8;              // from the model to the levels (wc-app.css .wc-model-levels)
  const FOLD_GAP = 2;

  let pick = () => {};
  let modelOf = () => Promise.resolve('');
  let now = '';
  let stay = '';              // a level under «medium» just left: its button waits for the mouse to leave the row
  let locked = false;
  let own = null;

  function read(modelId) {
    const [provider, api, level] = String(modelId || '').split(':');
    const R = global.LexModelRegistry;
    if (!provider || !api || !R) return null;
    const levels = R.effortSupport[api] || [];
    return { provider, api, levels, level: levels.includes(level) ? level : (R.defaultEffort[api] || levels[0] || '') };
  }
  const idOf = (provider, api, level) => `${provider}:${api}:${level}`;

  // ── One row ──────────────────────────────────────────────────────────────
  // Its buttons are kept and only their words and marks change: nothing in the row is drawn anew by a press.
  function make(host, still) {
    const tag = still ? 'span' : 'button';
    const button = (cls, props, kids) => el(`${tag}.wc-model-btn${cls}`, still ? {} : Object.assign({ type: 'button' }, props), kids);
    const name = el('span');
    const model = button('.is-model', { 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, [name, icon('down')]);
    const levels = el('.wc-model-levels', still ? {} : { role: 'group', 'aria-label': 'Thinking level' });
    const word = el('span');
    const fold = button('.is-fold.is-on', { 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, [word, icon('down')]);
    host.append(model, levels, fold);
    if (still) host.setAttribute('aria-hidden', 'true');
    const row = { host, still, model, name, levels, fold, word, button, modelId: '' };
    if (!still) {
      // The caret stays in the field: a level is changed in the middle of a sentence, and of a dictation.
      levels.addEventListener('mousedown', (e) => e.preventDefault());
      opens(model, 'Model', () => modelItems());
      opens(fold, 'Thinking level', () => levelItems());
      levels.addEventListener('mouseleave', () => { if (stay) { stay = ''; paintAll(); } });
      // The keys, as in a row of choices of a toolbar (W3C, WAI-ARIA APG «Radio Group»): Tab comes to the level that is
      // picked, ← → go over the others, Space or Enter picks — an arrow alone writes nothing to the account.
      levels.addEventListener('keydown', (e) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        const all = [...levels.children];
        const at = all.indexOf(document.activeElement);
        if (!step || at < 0) return;
        e.preventDefault();
        all[(at + step + all.length) % all.length].focus();
      });
    }
    if (global.ResizeObserver) new ResizeObserver(() => fit(row)).observe(host);
    host.__row = row;
    return row;
  }

  function paint(row) {
    const s = read(row.still ? row.modelId : now);
    row.host.classList.toggle('is-unknown', !s);
    if (!s) return;
    const label = global.LexModelRegistry.labelForModel(s.api);
    if (row.name.textContent !== label) row.name.textContent = label;
    const want = global.LexComposer.levelRow(s.levels, s.level, row.still ? '' : stay);
    const had = new Map([...row.levels.children].map((b) => [b.dataset.level, b]));
    want.forEach((level, i) => {
      const b = had.get(level) || levelButton(row, level);
      had.delete(level);
      if (row.levels.children[i] !== b) row.levels.insertBefore(b, row.levels.children[i] || null);
      b.classList.toggle('is-on', level === s.level);
      if (!row.still) { b.setAttribute('aria-pressed', String(level === s.level)); b.tabIndex = level === s.level ? 0 : -1; b.disabled = locked; }
    });
    had.forEach((b) => b.remove());
    const levelWord = s.levels.length > 1 ? global.LexComposer.levelWord(s.level) : '';
    if (row.word.textContent !== levelWord) row.word.textContent = levelWord;
    row.host.classList.toggle('is-plain', !levelWord);
    if (!row.still) {
      row.model.setAttribute('aria-label', `Model: ${label}`);
      row.fold.setAttribute('aria-label', `Thinking level: ${levelWord}`);
      row.model.disabled = locked;
      row.fold.disabled = locked;
    }
    row.host.classList.toggle('is-locked', locked);
    fit(row);
  }

  // Too narrow for the whole row — the levels fold into one button with a menu; too narrow for that as well — the level
  // alone (the model is in «+» → Models). What is folded away is laid out unseen, so its width is always known.
  function fit(row) {
    const room = row.host.clientWidth;
    if (!room || row.host.classList.contains('is-unknown')) return;
    const model = row.model.offsetWidth;
    const folded = model + GAP + row.levels.offsetWidth > room;
    row.host.classList.toggle('is-folded', folded);
    row.host.classList.toggle('is-tiny', folded && model + FOLD_GAP + row.fold.offsetWidth > room);
  }

  function levelButton(row, level) {
    const b = row.button('', {}, [global.LexComposer.levelWord(level)]);
    b.dataset.level = level;
    if (!row.still) b.addEventListener('click', () => pickLevel(level, true));
    return b;
  }

  // ── What a press does ────────────────────────────────────────────────────
  // inRow — pressed on a button of the row: a low level it leaves keeps its place till the mouse goes, so that the buttons
  // do not slide under the pointer.
  function pickLevel(level, inRow) {
    const s = read(now);
    if (!s || locked || level === s.level) return;
    if (inRow && !global.LexComposer.levelRow(s.levels, '', '').includes(s.level)) stay = s.level;
    pick(idOf(s.provider, s.api, level));
  }
  // Another model takes the level that stands (Gennady, 31.12.2026: «выбрал Sonnet, а до этого был Opus High — остаётся High»).
  function pickModel(m) {
    const s = read(now);
    if (locked || (s && s.api === m.apiModel)) return;
    stay = '';
    pick(idOf(m.provider, m.apiModel, global.LexModelRegistry.levelFor(m.apiModel, s ? s.level : '')));
  }
  // The models of Claude alone, their levels stand in the row; every model of every maker — «+» → Models. A model chosen
  // there that is not in this list stands first in it.
  function modelItems() {
    const s = read(now);
    const R = global.LexModelRegistry;
    const list = R.models.filter((m) => m.type === 'text' && !m.hidden && m.provider === 'anthropic');
    const items = list.map((m) => ({ label: m.label, checked: !!s && m.apiModel === s.api, onSelect: () => pickModel(m) }));
    if (s && !list.some((m) => m.apiModel === s.api)) items.unshift({ label: R.labelForModel(s.api), checked: true, onSelect() {} });
    return items;
  }
  function levelItems() {
    const s = read(now);
    return s ? s.levels.map((level) => ({ label: global.LexComposer.levelWord(level), checked: level === s.level, onSelect: () => pickLevel(level) })) : [];
  }

  // A button that opens a menu (В7.8) over itself; a press on it while the menu is open closes it. The caret goes back into
  // the field it was taken from.
  function opens(button, label, items) {
    let shut = false;         // the menu was closed by the press that is going on
    let skip = false;
    let field = null;         // the field, when the caret stood in it as the press began
    button.addEventListener('pointerdown', () => {
      skip = shut;
      const at = document.activeElement;
      field = at && at.id === 'wc-input' ? at : null;
    });
    button.addEventListener('click', () => {
      if (skip) { skip = false; return; }
      button.setAttribute('aria-expanded', 'true');
      WcUI.menu(button, items(), {
        label,
        onClose() {
          button.setAttribute('aria-expanded', 'false');
          shut = true;
          setTimeout(() => { shut = false; }, 0);
          if (field && !field.disabled) field.focus({ preventScroll: true });
        },
      });
    });
  }

  function paintAll() { if (own) paint(own); }

  global.WcModelRow = {
    init(hooks) {
      pick = hooks.pick;
      if (hooks.modelOf) modelOf = hooks.modelOf;
      const host = document.getElementById('wc-model-row');
      if (host && !own) own = make(host, false);
      paintAll();
    },
    show(modelId) { now = modelId || ''; paintAll(); },
    lock(on) { if (locked === !!on) return; locked = !!on; paintAll(); },
    copy(chat) {
      const row = make(el('.wc-model-row'), true);
      paint(row);
      modelOf(chat || '').then((modelId) => { row.modelId = modelId || ''; paint(row); }, () => { /* the place stays empty */ });
      return row.host;
    },
    stands: () => mouse.matches,
    height: () => (mouse.matches ? HEIGHT : 0),
  };
})(typeof self !== 'undefined' ? self : globalThis);
