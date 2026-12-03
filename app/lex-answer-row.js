// lex-answer-row.js — строка под ответом учителя. ОДНА на все браузерные окна:
// расширение (чат у видео, Shorts, маленькое окно Lex) и страница
// lex-me.club/app (её же показывает программа для Мака). Айфон родной и общего
// кода с браузерами не имеет — там та же строка написана на Swift
// (ios/Lex/Lex/MessageRow.swift) по тому же правилу.
//
// Что в строке, слева направо (порядок — решение владельца 2026-09-25):
//   1. кнопка копирования — под КАЖДЫМ текстовым ответом, копирует текст
//      ответа в том виде, в каком его написала модель (разметка как есть);
//   2. переключатель версий «‹ 1 / 2 ›» — если версий больше одной;
//   3. кнопка выбора модели — подпись «модель · уровень» ответа; нажатие
//      открывает меню моделей окна, выбор переспрашивает этот ответ выбранной
//      моделью (сам переспрос и меню — у окна, модуль их не знает).
// Под своим сообщением впереди всех ещё карандаш правки.
// С 23.11.2026 строка — строка действий под КАЖДЫМ сообщением чата с Lex, как в claude.ai
// (ios/Lex/STANDARD.md В7.78): под ответом — копирование, «Listen» (ответ вслух, lex-speak.js), «Retry» (последний
// ответ, который можно переспросить), версии, модель, «⋯» меню сообщения; под своим сообщением — время, карандаш,
// копирование, «⋯». Где строка видна (последний ответ — всегда, остальные — по наведению или касанию),
// решает окно своими стилями; «⋯» в строку ставит LexMessage.attachMenu({ row }).
//
// The price of the step (only the developer: the server's show_money) is the last of the row, after «⋯»; in the row of
// one's own message, at the right, — the first (setPrice, 01.12.2026). The extension draws its own beside the row
// (shared.js pricePill).
//
// Правило «какой ответ последний» — здесь же (sync), чтобы окна не решали его
// каждое по-своему: кнопка модели стоит под последним ответом ленты, и только
// если этот ответ готов и текстовый. Последним в ленте оказался голосовой
// ответ, ответ с ошибкой или ответ, который ещё пишется, — кнопки модели нет
// нигде: переспросить можно только то, что стоит в самом конце беседы.
//
// Без chrome.*, без подписей на своём языке: тексты кнопок окно передаёт само
// (расширение — из своих словарей, страница — по-английски).
(function (global) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  // Те же рисунки, что у кнопок страницы (webchat/wc-ui.js ICONS).
  const ICON_PATHS = {
    copy: 'M9 9h10v10H9zM5 15V5h10',
    check: 'M4 12l5 5L20 6',
    chevron: 'M7 10l5 5 5-5',
    // Карандаш правки. Рисованный значок, а не знак шрифта: цветной эмодзи
    // ✏️ не берёт цвет строки и рядом с рисованными значками выглядит чужим.
    pencil: 'M4 20h4L19 9l-4-4L4 16v4zM15 5l4 4',
    prev: 'M14 6l-6 6 6 6',
    next: 'M10 6l6 6-6 6',
    // Retry: two arrows round a circle, as under an answer of claude.ai (23.11.2026).
    retry: 'M3 12a9 9 0 0 1 15.4-6.4L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.4 6.4L3 16M3 21v-5h5',
    // Listen (lex-speak.js): a speaker with its waves; while reading — pause.
    speaker: 'M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12',
    pause: 'M9 5v14M15 5v14',
  };
  const COPIED_MS = 1400;

  function icon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'lex-answer-row-icon');
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', ICON_PATHS[name]);
    svg.appendChild(p);
    return svg;
  }

  // Копирование в буфер. Основной путь — Clipboard API; он бывает запрещён
  // (страница без безопасного адреса, рамка без разрешения), тогда — старый
  // execCommand через скрытое поле. Возвращает, удалось ли.
  async function copyText(text) {
    const value = String(text == null ? '' : text);
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch (_) { /* пробуем запасной путь */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch (_) {
      return false;
    }
  }

  function button(cls, label) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lex-answer-row-btn ' + cls;
    if (label) {
      b.title = label;
      b.setAttribute('aria-label', label);
    }
    return b;
  }

  /**
   * Собрать строку под одним ответом. Кнопки модели в ней ещё нет — её ставит
   * sync (или setModel), когда известно, последний ли это ответ.
   * @param {{getText: () => string, copy?: () => Promise<boolean>, copyLabel?: string, onCopied?: (ok: boolean) => void}} opts
   * @returns {HTMLElement}
   */
  function create(opts) {
    const o = opts || {};
    const row = document.createElement('div');
    row.className = 'lex-answer-row';
    const copy = button('lex-answer-row-copy', o.copyLabel || 'Copy');
    copy.appendChild(icon('copy'));
    let resetTimer = null;
    copy.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      // o.copy — the answer's own copy (block 2, 2026-11-18): the formatted text and the plain one without the
      // marks of Markdown, both kinds on the clipboard (LexMessage.copyText); without it — getText as it is.
      let ok = false;
      if (typeof o.copy === 'function') { try { ok = !!(await o.copy()); } catch (_) { ok = false; } }
      else ok = await copyText(typeof o.getText === 'function' ? o.getText() : '');
      if (ok) {
        // Отметка «скопировано» — галочкой на месте значка, а не всплывашкой:
        // так она видна ровно там, куда человек только что нажал.
        copy.replaceChildren(icon('check'));
        copy.classList.add('is-copied');
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          copy.replaceChildren(icon('copy'));
          copy.classList.remove('is-copied');
        }, COPIED_MS);
      }
      if (typeof o.onCopied === 'function') {
        try { o.onCopied(ok); } catch (_) { /* noop */ }
      }
      try { copy.blur(); } catch (_) { /* noop */ }
    });
    row.appendChild(copy);
    return row;
  }

  /**
   * Поставить, обновить или снять кнопку выбора модели в строке.
   * @param {HTMLElement} row строка из create
   * @param {{label: string, title?: string, onClick: (btn: HTMLElement) => void}|null} spec
   *   null — кнопки в этой строке нет.
   * @returns {HTMLElement|null} кнопка
   */
  function setModel(row, spec) {
    if (!row) return null;
    let btn = row.querySelector(':scope > .lex-answer-row-model');
    if (!spec) {
      if (btn) btn.remove();
      return null;
    }
    if (!btn) {
      btn = button('lex-answer-row-model', spec.title || '');
      const text = document.createElement('span');
      text.className = 'lex-answer-row-model-label';
      btn.appendChild(text);
      btn.appendChild(icon('chevron'));
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof btn._lexOnClick === 'function') btn._lexOnClick(btn);
      });
      // Модель — за копированием и переключателем версий; «⋯» меню сообщения (если он в строке) и цена — после неё.
      row.insertBefore(btn, tailOf(row));
    }
    if (spec.title) {
      btn.title = spec.title;
      btn.setAttribute('aria-label', spec.title + ': ' + (spec.label || ''));
    }
    btn.querySelector('.lex-answer-row-model-label').textContent = spec.label || '';
    btn._lexOnClick = spec.onClick;
    return btn;
  }

  /**
   * Поставить, обновить или снять кнопку правки. Строка под сообщением
   * человека несёт её слева от копирования; строка под ответом учителя — нет.
   * @param {HTMLElement} row строка из create
   * @param {{title?: string, onClick: (btn: HTMLElement) => void}|null} spec
   * @returns {HTMLElement|null}
   */
  function setEdit(row, spec) {
    if (!row) return null;
    let btn = row.querySelector(':scope > .lex-answer-row-edit');
    if (!spec) {
      if (btn) btn.remove();
      return null;
    }
    if (!btn) {
      btn = button('lex-answer-row-edit', spec.title || '');
      btn.appendChild(icon('pencil'));
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof btn._lexOnClick === 'function') btn._lexOnClick(btn);
      });
      // First of the buttons; the time of the message, when it is there, stays before it.
      const time = row.querySelector(':scope > .lex-answer-row-time');
      row.insertBefore(btn, time ? time.nextSibling : headOf(row));
    }
    if (spec.title) {
      btn.title = spec.title;
      btn.setAttribute('aria-label', spec.title);
    }
    btn._lexOnClick = spec.onClick;
    return btn;
  }

  /**
   * Retry under an answer (23.11.2026, the row of claude.ai): the answer asked again by the model it was written
   * with. Right after Copy, before the version switcher and the model button. The window decides where it stands
   * (the last answer that can be asked again) and what the press does.
   * @param {HTMLElement} row строка из create
   * @param {{title?: string, onClick: (btn: HTMLElement) => void}|null} spec null — no Retry in this row
   * @returns {HTMLElement|null}
   */
  function setRetry(row, spec) {
    if (!row) return null;
    let btn = row.querySelector(':scope > .lex-answer-row-retry');
    if (!spec) {
      if (btn) btn.remove();
      return null;
    }
    if (!btn) {
      btn = button('lex-answer-row-retry', spec.title || 'Retry');
      btn.appendChild(icon('retry'));
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof btn._lexOnClick === 'function') btn._lexOnClick(btn);
        try { btn.blur(); } catch (_) { /* noop */ }
      });
      // After Copy and Listen.
      const before = row.querySelector(':scope > .lex-answer-row-listen') || row.querySelector(':scope > .lex-answer-row-copy');
      row.insertBefore(btn, before ? before.nextSibling : headOf(row));
    }
    if (spec.title) {
      btn.title = spec.title;
      btn.setAttribute('aria-label', spec.title);
    }
    btn._lexOnClick = spec.onClick;
    return btn;
  }

  /**
   * Listen under an answer of Lex (lex-speak.js): the answer read aloud, its words lighting up as they are read.
   * Between Copy and Retry. The window decides under which answers it stands; the press goes to the window
   * (LexSpeak.press), and LexSpeak paints the button back through paintListen.
   * @param {HTMLElement} row строка из create
   * @param {{title?: string, onClick: (btn: HTMLElement) => void}|null} spec null — no Listen in this row
   * @returns {HTMLElement|null}
   */
  function setListen(row, spec) {
    if (!row) return null;
    let btn = row.querySelector(':scope > .lex-answer-row-listen');
    if (!spec) {
      if (btn) btn.remove();
      return null;
    }
    if (!btn) {
      btn = button('lex-answer-row-listen', '');
      btn._lexLabel = spec.title || 'Listen';
      paintListen(btn, { mode: 'idle' });
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (typeof btn._lexOnClick === 'function') btn._lexOnClick(btn);
      });
      const copy = row.querySelector(':scope > .lex-answer-row-copy');
      row.insertBefore(btn, copy ? copy.nextSibling : headOf(row));
    }
    if (spec.title && spec.title !== btn._lexLabel) {
      btn._lexLabel = spec.title;
      if (!btn.classList.contains('is-active')) paintListen(btn, { mode: 'idle' });
    }
    btn._lexOnClick = spec.onClick;
    return btn;
  }

  /**
   * The look of Listen: idle — the speaker and «Listen»; loading or playing — pause and «0:04 / 0:12»; paused — the
   * speaker and the time.
   * @param {HTMLElement} btn
   * @param {{mode: 'idle'|'loading'|'playing'|'paused', pos?: number, dur?: number}} st
   */
  function paintListen(btn, st) {
    if (!btn) return;
    const mode = (st && st.mode) || 'idle';
    const label = btn._lexLabel || 'Listen';
    const clock = (sec) => {
      const s = Math.max(0, Math.floor(Number(sec) || 0));
      return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    };
    const playing = mode === 'playing' || mode === 'loading';
    const text = mode === 'idle' ? label : clock(st.pos) + ' / ' + clock(Math.max(st.dur || 0, st.pos || 0));
    const iconName = playing ? 'pause' : 'speaker';
    if (btn._lexIcon !== iconName) {
      const old = btn.querySelector(':scope > .lex-answer-row-icon');
      const next = icon(iconName);
      if (old) old.replaceWith(next); else btn.insertBefore(next, btn.firstChild);
      btn._lexIcon = iconName;
    }
    let span = btn.querySelector(':scope > .lex-answer-row-listen-label');
    if (!span) {
      span = document.createElement('span');
      span.className = 'lex-answer-row-listen-label';
      btn.appendChild(span);
    }
    if (span.textContent !== text) span.textContent = text;
    btn.classList.toggle('is-active', mode !== 'idle');
    btn.classList.toggle('is-on', playing);
    btn.classList.toggle('is-loading', mode === 'loading');
    const aria = mode === 'idle' ? label : playing ? 'Pause' : 'Resume';
    if (btn.getAttribute('aria-label') !== aria) {
      btn.setAttribute('aria-label', aria);
      btn.title = aria;
    }
    btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
  }

  /**
   * The time of one's own message at the start of its row (23.11.2026, as in claude.ai: the time shows with the
   * row, on hover). text '' or null — no time.
   * @param {HTMLElement} row строка из create
   * @param {string|null} text the time as the window writes it («21:08», «Вчера, 21:08»)
   * @param {string} [title] the whole date under the cursor
   * @returns {HTMLElement|null}
   */
  function setTime(row, text, title) {
    if (!row) return null;
    let node = row.querySelector(':scope > .lex-answer-row-time');
    if (!text) {
      if (node) node.remove();
      return null;
    }
    if (!node) {
      node = document.createElement('span');
      node.className = 'lex-answer-row-time';
      node.setAttribute('data-lex-skip', '');
      row.insertBefore(node, headOf(row));
    }
    if (node.textContent !== text) node.textContent = text;
    if (title) node.title = title; else node.removeAttribute('title');
    return node;
  }

  // The price keeps its edge of the row: what comes first in the row comes after a price at the start, what comes last —
  // before «⋯» and before a price at the end.
  const PRICE = ':scope > .lex-answer-row-price';
  function headOf(row) {
    const price = row.querySelector(PRICE + '.is-start');
    return price ? price.nextSibling : row.firstChild;
  }
  function tailOf(row) {
    return row.querySelector(':scope > .lex-msg-more') || row.querySelector(PRICE + ':not(.is-start)');
  }

  /**
   * The row of actions under a message: the one the window gives a turn of the talk with Lex (.wc-turn-foot), else the
   * common part's own (LexMessage.attachMenu, .lex-msg-foot). null — the message has none (a voice answer).
   * @param {HTMLElement} turn
   * @returns {HTMLElement|null}
   */
  function rowOf(turn) {
    if (!turn) return null;
    return turn.querySelector(':scope > .wc-turn-foot > .lex-answer-row') || turn.querySelector('.lex-msg-foot > .lex-answer-row');
  }

  /**
   * The price of the step in the row (01.12.2026, ios/Lex/STANDARD.md В7.78): at the end, after «⋯», under what stands at
   * the left; at the start, before the time, under one's own message at the right — so its buttons stay level with the
   * bubble. It shows and hides with the row, and is never copied or selected. Whether there is a price, and which number,
   * the server says (LexChatMoney.drawPrice).
   * @param {HTMLElement} row a row of create; a message with no row (a voice answer) — the foot of its turn
   * @param {{text: string, side?: 'start'|'end', node?: HTMLElement}|null} spec null — no price here; node — the price
   *   of this message drawn before (it may stand elsewhere: its row came later)
   * @returns {HTMLElement|null}
   */
  function setPrice(row, spec) {
    if (!row) return null;
    let node = (spec && spec.node) || row.querySelector(PRICE);
    if (!spec) {
      if (node) node.remove();
      return null;
    }
    if (!node) {
      node = document.createElement('span');
      node.className = 'lex-answer-row-price';
      node.setAttribute('data-lex-skip', '');
    }
    const start = spec.side === 'start';
    node.classList.toggle('is-start', start);
    if (node.textContent !== spec.text) node.textContent = spec.text;
    const stands = node.parentNode === row && (start ? row.firstElementChild : row.lastElementChild) === node;
    if (!stands) row.insertBefore(node, start ? row.firstChild : null);
    return node;
  }

  /**
   * Переключатель версий: «‹ 1 / 2 ›», стоит за копированием и перед
   * кнопкой модели. Версия одна — переключателя нет вовсе.
   *
   * Класс has-flip на строке говорит окну «переключатель здесь есть»;
   * раскладкой он больше не управляет — где стоит вся строка целиком, решает
   * её контейнер (под своим сообщением в расширении — у правого края, под
   * ответом учителя — у левого).
   *
   * @param {HTMLElement} row строка из create
   * @param {{idx: number, total: number, onPrev: () => void, onNext: () => void,
   *          prevTitle?: string, nextTitle?: string}|null} spec
   * @returns {HTMLElement|null}
   */
  function setVersions(row, spec) {
    if (!row) return null;
    let box = row.querySelector(':scope > .lex-answer-row-flip');
    const total = spec ? Number(spec.total) || 0 : 0;
    const idx = spec ? Number(spec.idx) || 0 : 0;
    if (!spec || total < 2 || idx < 1) {
      if (box) box.remove();
      row.classList.remove('has-flip');
      return null;
    }
    if (!box) {
      box = document.createElement('div');
      box.className = 'lex-answer-row-flip';
      const prev = button('lex-answer-row-flip-btn lex-answer-row-flip-prev', spec.prevTitle || '');
      prev.appendChild(icon('prev'));
      const count = document.createElement('span');
      count.className = 'lex-answer-row-count';
      const next = button('lex-answer-row-flip-btn lex-answer-row-flip-next', spec.nextTitle || '');
      next.appendChild(icon('next'));
      prev.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        if (typeof box._lexPrev === 'function') box._lexPrev();
      });
      next.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        if (typeof box._lexNext === 'function') box._lexNext();
      });
      // Наведение мыши — не действие, а предупреждение о нём. Окно пользуется
      // им, чтобы разбудить спящий служебный процесс расширения заранее: от
      // наведения до нажатия проходит больше времени, чем стоит пробуждение.
      // Ничего не рисует и ничего не меняет.
      const hover = () => { if (typeof box._lexHover === 'function') box._lexHover(); };
      prev.addEventListener('pointerenter', hover);
      next.addEventListener('pointerenter', hover);
      box.appendChild(prev);
      box.appendChild(count);
      box.appendChild(next);
      // Перед кнопкой модели, если она уже стоит: правее модели — только «⋯» и цена.
      row.insertBefore(box, row.querySelector(':scope > .lex-answer-row-model') || tailOf(row));
    }
    row.classList.add('has-flip');
    box.querySelector('.lex-answer-row-count').textContent = idx + ' / ' + total;
    box._lexPrev = spec.onPrev;
    box._lexNext = spec.onNext;
    box._lexHover = spec.onHover;
    const prevBtn = box.querySelector('.lex-answer-row-flip-prev');
    const nextBtn = box.querySelector('.lex-answer-row-flip-next');
    // Края цепочки: на первой версии некуда влево, на последней — вправо.
    prevBtn.disabled = idx <= 1;
    nextBtn.disabled = idx >= total;
    if (spec.prevTitle) { prevBtn.title = spec.prevTitle; prevBtn.setAttribute('aria-label', spec.prevTitle); }
    if (spec.nextTitle) { nextBtn.title = spec.nextTitle; nextBtn.setAttribute('aria-label', spec.nextTitle); }
    return box;
  }

  /**
   * Правило одной ленты: кнопка модели — только под последним ответом и
   * только если он готовый текстовый. Копирование уже стоит в каждой строке.
   * @param {Array<{row: HTMLElement|null, eligible: boolean, model?: object}>} entries
   *   ВСЕ ответы ленты в порядке показа, включая голосовые, ошибки и тот, что
   *   ещё пишется (у них row: null или eligible: false).
   */
  function sync(entries, opts) {
    const list = Array.isArray(entries) ? entries : [];
    const last = list.length ? list[list.length - 1] : null;
    // everyAnswer — кнопка модели под КАЖДЫМ готовым текстовым ответом, а не
    // только под последним. Так переспросить можно любой ответ беседы, и из
    // него вырастет своя версия. Окно, которое версий не показывает, зовёт
    // sync без этого признака и остаётся с прежним правилом.
    const every = !!(opts && opts.everyAnswer);
    for (const e of list) {
      if (!e || !e.row) continue;
      const wants = every ? (e.eligible && e.model) : (e === last && e.eligible && e.model);
      setModel(e.row, wants ? e.model : null);
    }
  }

  /**
   * Подпись кнопки модели: «модель · уровень» тем же правилом, что меню «плюс»
   * (реестр моделей). Принимает синтетический id «поставщик:модель:уровень»
   * или имя модели у поставщика плюс уровень отдельно.
   * @param {string} modelStr
   * @param {string} [effort]
   * @returns {string} пустая строка, если модель неизвестна
   */
  function modelLabel(modelStr, effort) {
    const s = String(modelStr || '');
    if (!s) return '';
    let api = s;
    let eff = effort || null;
    const parts = s.split(':');
    if (parts.length >= 2) {
      api = parts[1] || '';
      if (!eff && parts.length >= 3) eff = parts[2] || null;
    }
    const reg = global.LexModelRegistry;
    if (reg && typeof reg.modelEffortLabel === 'function') return reg.modelEffortLabel(api, eff);
    // Ступень пишется всегда, включая «none» — как на кнопках выбора модели
    // (modelEffortLabel в model-registry.js).
    return eff ? api + ' · ' + eff : api;
  }

  /**
   * Id модели ответа из истории: сервер отдаёт в расходах беседы
   * (list_chat_money) имя модели у поставщика («gpt-5.6-terra» или с датой
   * «gpt-5.6-terra-2026-…») и уровень отдельно; подпись кнопки и галочка в
   * меню ждут «поставщик:модель:уровень». Модель ищется в реестре: точное имя,
   * иначе самое длинное имя, с которого начинается датированное.
   * @returns {string} '' — имени нет; голое имя — модели нет в реестре
   */
  function modelIdOfCharge(apiModel, effort) {
    const api = String(apiModel || '');
    if (!api) return '';
    const reg = global.LexModelRegistry;
    const models = (reg && Array.isArray(reg.models)) ? reg.models : [];
    let m = models.find((x) => x.apiModel === api);
    if (!m) {
      m = models
        .filter((x) => x.apiModel && api.indexOf(x.apiModel + '-') === 0)
        .sort((a, b) => b.apiModel.length - a.apiModel.length)[0];
    }
    if (!m) return api;
    return m.provider + ':' + m.apiModel + ':' + String(effort || 'none');
  }

  // ── Пометки под ответом модели в чатах с базой Extended Mind ─────────────
  // (supabase/migrations/brain_consent.sql). Сервер отдаёт их рядом с деньгами
  // беседы: yes — модель ждёт согласия Геннадия, под ответом кнопка «Да»; send —
  // база поставила сообщение от его имени в очередь: кому, номер, когда, и
  // состояние задачи. Узел собирается здесь, окно ставит его под ответ.
  // С 20.11.2026 сообщение человеку, которое подготовила модель, стоит под ответом окошком
  // (пометка вида box:<n>, lex-draft-box.js, В7.51): пузырь с текстом и кнопка, которая
  // отправляет долгим нажатием, как в чате заказа Профи. Окошки рисует общая часть
  // LexDraftBox, здесь они только встают первыми в узел. Старые пометки send и yes
  // рисуются как раньше; «Да» у yes с data.draft скрыта: на старое согласие на черновик
  // ответить уже нечем.
  //   marks      — пометки этого ответа (массив);
  //   o.isLast   — ответ последний в беседе и уже дописан: только под ним «Да»;
  //   o.onYes()  — нажата «Да» (окно отправляет «Да» следующим сообщением);
  //   o.onCancel(uid) → Promise<{ ok, state, text }> — нажата «Отменить»;
  //   o.boxes    — контроллер окошек окна (LexDraftBox.create); без него окошек нет;
  //   o.tasks    — контроллер карточек задач агентам (пометки task:<n>, LexTurnWork.taskCards, В7.104): страница и
  //                программа для Мака; без него (расширение) карточек нет;
  //   o.deeds    — контроллер карточек того, что Lex сделал сам (пометки cal:<номер>, asg:<номер>,
  //                LexTurnWork.deedCards, В7.106): «Поставил» и «Отменить»; без него (расширение) карточек нет.
  // Источники ответа (пометка sources, В7.105) здесь не рисуются: их строка — своя, под строкой ответа (webchat/wc-thread.js).
  // Подписи старых пометок — по-русски: это разговор Геннадия с базой о людях и сообщениях.
  const SEND_LINE = {
    'идёт': 'Сообщение уже взяли в отправку — отменить нельзя.',
    'ушло': 'Сообщение ушло.',
    'отправлено': 'Сообщение ушло.',
    'отменено': 'Отменено — сообщение не уйдёт.',
    'не отправлено': 'Сообщение не ушло.',
  };
  function brainMarksNode(marks, o) {
    const list = Array.isArray(marks) ? marks : [];
    const boxes = o && o.boxes && global.LexDraftBox ? global.LexDraftBox.boxesOf(list) : [];
    const tasks = o && o.tasks && global.LexTurnWork && global.LexTurnWork.tasksOf ? global.LexTurnWork.tasksOf(list) : [];
    const deeds = o && o.deeds && global.LexTurnWork && global.LexTurnWork.deedsOf ? global.LexTurnWork.deedsOf(list) : [];
    const yes = o && o.isLast ? list.find((m) => m && m.kind === 'yes' && !(m.data && m.data.draft)) : null;
    const sends = list.filter((m) => m && m.kind === 'send' && m.data);
    if (!yes && !sends.length && !boxes.length && !tasks.length && !deeds.length) return null;
    const kids = [];
    for (const m of boxes) kids.push(o.boxes.node(m));
    for (const m of tasks) kids.push(o.tasks.node(m));
    for (const m of deeds) kids.push(o.deeds.node(m));
    for (const m of sends) {
      const d = m.data || {};
      const row = document.createElement('div');
      row.className = 'lex-brain-send';
      row.dataset.state = m.state || '';
      if (m.uid) row.dataset.uid = String(m.uid);
      const who = document.createElement('div');
      who.className = 'lex-brain-send-who';
      who.textContent = `Кому: ${d.name || '—'}${d.phone ? ', ' + d.phone : ''} · Когда: ${d.when || '—'} по Москве`;
      row.appendChild(who);
      const state = m.state || 'ждёт';
      if (state === 'ждёт') {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'lex-choice lex-brain-cancel';
        b.textContent = 'Отменить';
        const note = document.createElement('div');
        note.className = 'lex-brain-send-line';
        b.addEventListener('click', async () => {
          if (!o || !o.onCancel) return;
          b.disabled = true;
          b.classList.add('is-busy');
          note.textContent = 'Отменяю…';
          try {
            const r = await o.onCancel(m.uid);
            if (!r || !r.state) {
              b.disabled = false;
              b.classList.remove('is-busy');
              note.classList.add('is-error');
              note.textContent = 'Не отменилось: ' + ((r && r.text) || 'база не ответила');
            }
          } catch (e) {
            b.disabled = false;
            b.classList.remove('is-busy');
            note.classList.add('is-error');
            note.textContent = 'Не отменилось: ' + ((e && e.message) || 'нет связи');
          }
        });
        row.appendChild(b);
        row.appendChild(note);
      } else {
        const line = document.createElement('div');
        line.className = 'lex-brain-send-line';
        line.textContent = SEND_LINE[state] || ('Состояние: ' + state);
        row.appendChild(line);
      }
      kids.push(row);
    }
    if (yes) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lex-choice lex-brain-yes';
      b.textContent = 'Да';
      b.addEventListener('click', () => {
        b.disabled = true;
        b.classList.add('is-busy');
        if (o && o.onYes) o.onYes();
      });
      kids.push(b);
    }
    const cls = boxes.length || tasks.length || deeds.length ? 'lex-brain-marks has-boxes' : 'lex-brain-marks';
    if (o && o.onto) return layMarks(o.onto, cls, kids);
    const box = document.createElement('div');
    box.className = cls;
    box.append(...kids);
    return box;
  }

  // The marks that stand take their fresh drawing in place (o.onto, 03.12.2026, «без скачков»): the windows and the cards
  // of the tasks and the deeds are the nodes their controllers keep (they are not taken out to be put back), a line of a
  // send (by its uid) and «Да» take the fresh drawing onto themselves (LexMessage.morph) — only what says otherwise
  // changes: the answer stops being the last, a send goes from «ждёт» on. The container stays.
  const OWN_MARK_ROWS = ['lex-brain-send', 'lex-brain-yes'];
  function layMarks(old, cls, fresh) {
    if (old.className !== cls) old.className = cls;
    const M = global.LexMessage;
    const used = new Set();
    const want = fresh.map((f) => {
      const kind = f.parentNode ? null : OWN_MARK_ROWS.find((c) => f.classList.contains(c));
      if (!kind || !M || !M.morph) return f;
      const was = [...old.children].find((x) => !used.has(x) && x.classList.contains(kind) && (x.dataset.uid || '') === (f.dataset.uid || ''));
      if (!was) return f;
      used.add(was);
      return M.morph(was, f);
    });
    const keep = new Set(want);
    for (const n of [...old.childNodes]) if (!keep.has(n)) n.remove();
    let at = old.firstChild;
    for (const n of want) {
      if (at === n) { at = n.nextSibling; continue; }
      old.insertBefore(n, at);
    }
    return old;
  }

  // ── Дело ответа (ветки по делам, 23.11.2026) ─────────────────────────────
  //
  // Над каждым ответом — строка «к какому делу он»: сервер на каждом сообщении решает, продолжает
  // оно текущее дело, переходит к другому, открывает новое, задевает несколько или просит обзор
  // (supabase/functions/_shared/chat-branches.ts, таблица chat_turn_branches). Ошиблись — нажать
  // строку: под ней список дел беседы и «Новое дело»; выбор переносит ход (lex_chat_branch_set),
  // и следующий ответ в том деле его видит. Одна часть на все окна: страница, Мак, расширение.
  //   label    — { op_id, branch_id, branches, title, label, confidence, via, corrected } (lex_chat_branch_labels);
  //   branches — [{ branch_id, title }] дел беседы (lex_chat_branches);
  //   o.onMove(opId, branchId, newTitle) → Promise<boolean> — перенести ход; null — строка без выбора.
  const BRANCH_HEAD = { overview: 'Обзор дел', several: 'Несколько дел', unclear: 'Похоже, ', chitchat: '' };
  function branchTitleOf(label, branches) {
    const byId = new Map((branches || []).map((b) => [String(b.branch_id), String(b.title || '')]));
    const ids = Array.isArray(label.branches) && label.branches.length ? label.branches : [label.branch_id];
    const titles = ids.map((id) => byId.get(String(id)) || (String(id) === String(label.branch_id) ? label.title : '')).filter(Boolean);
    if (label.label === 'overview' && !label.corrected) return BRANCH_HEAD.overview;
    if (label.label === 'several' && titles.length > 1) return `${BRANCH_HEAD.several}: ${titles.join(' · ')}`;
    const t = titles[0] || label.title || 'Дело';
    if (label.label === 'unclear' && !label.corrected) return `${BRANCH_HEAD.unclear}${t}?`;
    return t;
  }
  function branchLabelNode(label, branches, o) {
    if (!label || !label.op_id) return null;
    const box = document.createElement('div');
    box.className = 'lex-branch-label';
    box.dataset.label = label.label || '';
    if (label.corrected) box.classList.add('is-corrected');
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'lex-branch-label-head';
    head.textContent = branchTitleOf(label, branches);
    head.title = 'Дело этого ответа. Нажмите, чтобы перенести в другое';
    box.appendChild(head);
    if (!o || !o.onMove) { head.disabled = true; return box; }
    let menu = null;
    const close = () => { if (menu) { menu.remove(); menu = null; } };
    const move = async (branchId, newTitle) => {
      if (!menu) return;
      menu.classList.add('is-busy');
      let ok = false;
      try { ok = !!(await o.onMove(label.op_id, branchId, newTitle)); } catch (_) { ok = false; }
      if (!menu) return;
      menu.classList.remove('is-busy');
      if (ok) { close(); return; }
      let note = menu.querySelector('.lex-branch-label-note');
      if (!note) { note = document.createElement('div'); note.className = 'lex-branch-label-note'; menu.appendChild(note); }
      note.textContent = 'Не перенеслось: нет связи с сервером.';
    };
    head.addEventListener('click', () => {
      if (menu) { close(); return; }
      menu = document.createElement('div');
      menu.className = 'lex-branch-label-choices';
      const current = new Set((Array.isArray(label.branches) && label.branches.length ? label.branches : [label.branch_id]).map(String));
      for (const b of (branches || [])) {
        if (!b || !b.branch_id || current.has(String(b.branch_id))) continue;
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'lex-choice lex-branch-label-item';
        item.textContent = String(b.title || 'Дело');
        item.addEventListener('click', () => move(String(b.branch_id), null));
        menu.appendChild(item);
      }
      const fresh = document.createElement('button');
      fresh.type = 'button';
      fresh.className = 'lex-choice lex-branch-label-item is-new';
      fresh.textContent = 'Новое дело';
      fresh.addEventListener('click', () => {
        const row = document.createElement('div');
        row.className = 'lex-branch-label-new';
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'lex-branch-label-input';
        input.placeholder = 'Как назвать дело';
        input.maxLength = 80;
        const ok = document.createElement('button');
        ok.type = 'button';
        ok.className = 'lex-choice lex-branch-label-item';
        ok.textContent = 'Перенести';
        const go = () => { const t = input.value.trim(); if (t) move(null, t); };
        ok.addEventListener('click', go);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } if (e.key === 'Escape') close(); });
        row.appendChild(input);
        row.appendChild(ok);
        fresh.replaceWith(row);
        input.focus();
      });
      menu.appendChild(fresh);
      box.appendChild(menu);
    });
    return box;
  }

  global.LexAnswerRow = { create, setModel, setEdit, setRetry, setListen, paintListen, setTime, setPrice, rowOf, setVersions, sync, modelLabel, modelIdOfCharge, copyText, brainMarksNode, branchLabelNode, branchTitleOf };
})(typeof window !== 'undefined' ? window : globalThis);
