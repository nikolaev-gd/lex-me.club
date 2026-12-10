// webchat/wc-settings.js — the settings sheet.
//
// WHAT IS NOT HERE, AND WHY. No model picker, no prompt editor, no request
// log, no answer comparison. The prompt editor and the log are the owner's
// instruments and stay in the extension (docs/PLAN-NEW-CHAT.md, «Чего не
// делаем»). The price is not a setting either: a developer sees it in the row of
// actions under every message (wc-thread.js paintMoney) — the server decides
// who sees money (list_chat_money show_money). The model is chosen outside this
// sheet: «Text model» in the «+» menu sets the default one, and the model
// button under the last answer re-asks it with another (lex-answer-row.js).
//
// What is left is what a reader actually owns: how the page looks, what
// language it speaks to them in, and how the voice sounds. Each block is its
// own field with its own label, per the house rule that different features do
// not share a row.
(function (global) {
  'use strict';

  const { el, sheet, fmtMoney } = WcUI;

  const THEMES = [
    ['system', 'System'],
    ['light', 'Light'],
    ['dark', 'Dark'],
  ];

  function applyTheme(value) {
    const root = document.documentElement;
    if (value === 'light' || value === 'dark') {
      root.dataset.theme = value;
      root.style.colorScheme = value;
    } else {
      delete root.dataset.theme;
      root.style.colorScheme = 'light dark';
    }
  }

  function applyTextScale(value) {
    // Scales the whole page from one number. Bounded because the layout stops
    // being a chat somewhere past 130% and unreadable below 85%.
    const n = Math.max(85, Math.min(130, Number(value) || 100));
    // ⚠️ ПИШЕТСЯ МНОЖИТЕЛЬ, А НЕ ГОТОВЫЙ РАЗМЕР.
    //
    // Здесь стоял `style.fontSize = 15 * n / 100`, и ползунок НЕ РАБОТАЛ
    // вовсе — не «плохо работал», а не двигал в переписке ни одной буквы
    // (замерено в приложении: на 130% корень отдавал 19.5px, а `body`, поле
    // ввода и лента — прежние 15/16/15). Причина: размер ставился только на
    // корне, а `html, body` в таблице стилей задавала `body` свои 15px
    // напрямую, и наследовать было нечего; `rem` в этом файле стилей не
    // встречается ни разу, так что и через единицы измерения корень ни на что
    // не влиял.
    //
    // Теперь база живёт в стилях (`--wc-font-base`, у телефона своя), а отсюда
    // уходит только во сколько раз её увеличили. Ползунок и поверхность
    // перестали спорить за одно и то же свойство: они множатся.
    document.documentElement.style.setProperty('--wc-font-scale', (n / 100).toFixed(4));
  }

  // Строку настроек рисует ОБЩИЙ с расширением модуль (lex-settings-fields.js).
  // Своей вёрстки `.wc-field` здесь больше нет: пока она была своя, страница и
  // расширение разъезжались по кеглю, цвету и устройству строки.
  const field = (label, hint, control) =>
    LexSettingsFields.fieldNode({ label, hint, control });

  // Какая сборка сейчас открыта. До этой строки узнать это было нельзя ничем:
  // номер существовал, но уходил только в базу. А открыт этот чат в трёх
  // местах сразу — в браузере, в программе для Мака и на телефоне, — и все
  // трое берут страницу с сервера, поэтому «у меня старое» и «у тебя новое»
  // раньше не различались никак.
  //
  // `webchat-dev` значит, что страницу отдают прямо из папки репозитория, а не
  // из сборки: у неотштампованной страницы номера нет и взяться ему неоткуда.
  function buildLine() {
    const b = global.WC_BUILD;
    if (!b || !b.version) return 'webchat-dev';
    return b.version + ' · ' + b.commit;
  }

  // ── The switch ────────────────────────────────────────────────────────────
  // The common switch of the standard (В7.59, LexSection.toggle, lex-section.css): 52 × 32 in a zone of 44, the
  // native checkbox under its look — it brings the role, the focus, the space bar and the state for a reader.
  function toggle(checked, onChange) {
    return global.LexSection.toggle(!!checked, (on) => onChange(!!on));
  }

  function select(options, value, onChange) {
    const s = el('select', { onchange: (e) => onChange(e.target.value) },
      options.map(([v, t]) => el('option', { value: v, text: t, selected: v === value })));
    return s;
  }

  // The screen of notifications: its words, the line of what it says and the rows of the kinds (the sheet, the tile).
  // The list stands from the copy this device kept (lex-reads.js, `lex_notification_modes`); no copy — the ladder
  // of loading with the skeleton of its rows (lex-skeleton.js), never a word of its own.
  function kindsScreen(ctx) {
    const say = el('.wc-notify-say', { text: '' });
    const tell = (text, error) => { say.textContent = text || ''; say.classList.toggle('is-error', !!error); };
    const list = LexSection.kindsList({
      rpc: ctx.rpc, menu: (anchor, items) => WcUI.menu(anchor, items), tell,
      kept: ctx.kept ? () => ctx.kept('lex_notification_modes', {}) : null,
    });
    return { nodes: [el('.wc-notify-intro', { text: 'For each kind: how Lex tells you.' }), say, list.node], load: () => list.load() };
  }

  const WcSettings = {
    // Read and applied before the first paint, so nothing flashes in the wrong
    // theme on the way in.
    //
    // Default is 'dark', not 'system': the product has no light identity of
    // its own — the extension this page has to read as the same product
    // (wc-app.css, top of file) is a dark ground with white laid over it and
    // never shows anything else. 'System'/'Light' stay in the picker below
    // for anyone who wants them; only the out-of-the-box look changed.
    async applyStored() {
      const s = await WcStore.get(['wcTheme', 'wcTextScale']);
      applyTheme(s.wcTheme || 'dark');
      applyTextScale(s.wcTextScale || 100);
    },

    // The rows of the settings, the same in the sheet and in a tile of the board (createSection). on — what leads out of
    // them: { notifications(), signOut() }.
    async fields(ctx, on) {
      const stored = await WcStore.get(['wcTheme', 'wcTextScale', WcWordPick.STORAGE_KEY]);
      const account = (ctx && ctx.account) || {};

      const scaleValue = el('span', { text: (stored.wcTextScale || 100) + '%' });
      const scale = el('input', {
        type: 'range', min: '85', max: '130', step: '5',
        value: String(stored.wcTextScale || 100),
        // 'input', not 'change': a slider that only reacts on release gives no
        // feedback while it is being dragged, which is the whole point of one.
        oninput: (e) => {
          const v = Number(e.target.value);
          scaleValue.textContent = v + '%';
          applyTextScale(v);
          WcStore.set({ wcTextScale: v });
        },
      });

      const body = [
        // Who is signed in and how much is on the account; the top-up is the row under it.
        LexSettingsFields.identityNode({
          email: account.email,
          emptyLabel: 'Not signed in',
          balance: account.signedIn ? 'Balance ' + fmtMoney(account.balanceUsd) : '',
        }),
      ];
      // Top up balance (09.12.2026, the drawer of a narrow window lost its foot — Gennady: «баланс — в настройках»): the row
      // of the settings with the sum and a button, the one way to the top-up where the window has no rail.
      if (account.signedIn && ctx && typeof ctx.topUp === 'function') {
        body.push(LexSettingsFields.fieldNode({
          label: 'Top up balance',
          hint: fmtMoney(account.balanceUsd),
          control: el('button.lex-field-btn#wc-settings-topup', { type: 'button', text: 'Top up', onclick: () => on.topUp() }),
        }));
      }
      body.push(

        field('Appearance', 'Light, dark, or follow the system',
          select(THEMES, stored.wcTheme || 'dark', (v) => {
            applyTheme(v);
            WcStore.set({ wcTheme: v });
          })),

        LexSettingsFields.fieldNode({
          label: 'Text size',
          hint: 'Changes the whole page',
          control: scale,
          value: scaleValue,
        }),

        // Своя настройка, свой блок с заголовком — правило дома: разные вещи
        // не делят строку. Рисуется тем же общим модулем, что и соседние
        // строки (`field` выше → LexSettingsFields.fieldNode): своей вёрстки
        // у настроек этой страницы больше нет.
        //
        // Значение живёт в хранилище ЭТОЙ поверхности, то есть включённое в
        // браузере не включается на Маке и на телефоне: у каждой оболочки своя
        // IndexedDB, даже когда адрес страницы один и тот же.
        field('Tap words', 'Tap a word in any message to ask about it',
          toggle(stored[WcWordPick.STORAGE_KEY] !== false, (on) => {
            // Применяем СРАЗУ, не дожидаясь записи: лист настроек полупрозрачен
            // и лента под ним видна — человек видит, что произошло, тем же
            // движением.
            WcWordPick.setEnabled(on);
            WcStore.set({ [WcWordPick.STORAGE_KEY]: on });
          })),
      );
      // How the words of an answer come out while it is written (05.12.2026, «спокойный ход ответа»; LexTurnWork.pacer):
      // three looks for Gennady to choose from — word by word with a soft fade, a line at a time, whole paragraphs. The
      // next answer takes it; kept on this device (localStorage), as the iPhone keeps its own.
      const LT = global.LexTurnWork;
      if (LT && typeof LT.look === 'function') {
        body.push(field('Text while answering', 'How the words of an answer appear while it is written',
          select([['words', 'Word by word'], ['lines', 'Line by line'], ['paras', 'Paragraph by paragraph']], LT.look(), (v) => LT.setLook(v))));
      }

      // Voice settings are step 4 and register themselves — the sheet does not
      // need to know what is in them.
      if (global.WcVoice && WcVoice.settingsFields) {
        (await WcVoice.settingsFields()).forEach((f) => body.push(f));
      }

      // The notifications of the account, for every device: the Mac app and the iPhone show them, the page
      // shows the numbers. Their own screen in the place of this one.
      if (ctx && ctx.rpc) {
        body.push(field('Notifications', 'For each kind: alarm, banner, dot or off',
          el('button.lex-field-btn', {
            type: 'button', text: 'Open',
            onclick: () => on.notifications(),
          })));
      }

      const signOutBtn = el('button.lex-field-btn.lex-field-btn--danger', {
        type: 'button', text: 'Sign out',
        onclick: () => on.signOut(),
      });
      body.push(LexSettingsFields.fieldNode({
        label: 'Sign out',
        hint: 'On this device only',
        control: signOutBtn,
      }));

      // Последней строкой, самым мелким — номер сборки. Он не настройка, его
      // не крутят; он нужен ровно в тот момент, когда спрашивают «а у тебя
      // какая версия», и тогда его надо найти, а не искать.
      const buildField = LexSettingsFields.fieldNode({ hint: 'Build', value: buildLine() });
      buildField.classList.add('wc-build');
      body.push(buildField);
      return body;
    },

    async open(ctx) {
      let handle = null;
      const body = await WcSettings.fields(ctx, {
        notifications: () => { handle.close(); WcSettings.openNotifications(ctx); },
        signOut: () => { handle.close(); ctx.onSignOut(); },
        topUp: () => { handle.close(); ctx.topUp(); },
      });
      handle = sheet('wc-settings', 'Settings', body);
      // The number of the build in the sheet, by its id (the checks of the page).
      const build = handle.body.querySelector('.wc-build');
      const value = build && build.querySelector('.lex-field-value');
      if (build) build.id = 'wc-build';
      if (value) value.id = 'wc-build-value';
      return handle;
    },

    // The settings as a section in a place of its own: a tile of the board (wc-section-make.js, docs/spec/20-chat.md,
    // «Каталог «Add block»»). The rows are the sheet's; «Notifications» is a screen inside it, «‹» back to the rows.
    createSection(deps) {
      const S = global.LexSection;
      let dead = false;
      const frame = S.createFrame({ title: 'Settings', cls: 'lex-settings-sec', back: deps.back, out: deps.out });
      const bodyOf = (nodes) => el('.wc-sheet-body.lex-fields', {}, nodes);
      async function notifications() {
        const host = frame.push({ id: 'notifications', title: 'Notifications' });
        const list = kindsScreen(deps.ctx());
        host.appendChild(bodyOf(list.nodes));
        await list.load();
      }
      async function paint() {
        const host = frame.screen === 'home' ? frame.body : null;
        const ctx = deps.ctx();
        const nodes = await WcSettings.fields(ctx, {
          notifications: () => { notifications().catch((e) => console.warn('[settings] notifications:', e && e.message)); },
          signOut: () => ctx.onSignOut(),
          topUp: () => ctx.topUp(),
        });
        // A control under the hand stays: drawn again at the next showing.
        if (dead || !host || (host.contains(document.activeElement) && document.activeElement !== document.body)) return;
        const top = host.scrollTop;
        host.replaceChildren(bodyOf(nodes));
        host.scrollTop = top;
      }
      return {
        el: frame.el,
        stopOpening: frame.stopOpening,
        async show() {
          frame.enter();
          if (frame.screen === 'home') await paint();
        },
        hide() {},
        // What is open over its rows (the place of its tile after a reload).
        where: () => (frame.screen === 'home' ? null : { at: frame.screen }),
        restore: (w) => (w.at === 'notifications' && frame.screen === 'home' ? notifications() : null),
        destroy() { dead = true; frame.destroy(); },
      };
    },

    // The screen of notifications in one list (chat_read_one.sql, 25.11.2026): the kinds of messages by the sections of
    // Lex — Profi.ru, each folder, Agents, Questions, Extended Mind, Chats, Calendar — each a row with one menu of four
    // positions (В7.59, В7.60; the boards NotifSettings and NotifMenu), and at the end «Set apart»: the chats and the
    // agents with a position of their own (Mute in the menu of a chat or of an agent), with «As the rest» to give it
    // back. The rows are LexSection.kindsList, the same as in the settings of Profi.ru. The sections and kinds come from
    // the server (`lex_notification_modes`), the same screen as the iPhone's.
    async openNotifications(ctx) {
      const list = kindsScreen(ctx);
      const handle = sheet('wc-settings', 'Notifications', list.nodes);
      await list.load();
      return handle;
    },
  };

  global.WcSettings = WcSettings;
})(typeof self !== 'undefined' ? self : globalThis);
