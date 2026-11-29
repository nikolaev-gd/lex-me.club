// lex-long-press.js — «нажал и подержал» на одном органе управления.
//
// Общий с веб-страницей (webchat/index.html грузит этот же файл байт в байт).
// Жест один и тот же в трёх местах: круглая кнопка разговора (выбрать живой
// разговор или «нажми и говори»), чип режима отправки и — на телефоне — ход в
// ленте. Разъезжаться правилу нельзя: длительность удержания и то, сколько
// пальцу позволено проехать, человек чувствует как одно свойство продукта, а
// не как настройку конкретной кнопки.
//
// Pointer-события, а не touch: тем же жестом надо уметь пользоваться мышью —
// иначе автопрогон и проверка с ноутбука проверяют не то, чем пользуются.
//
// Расширение грузит файл через manifest content_scripts (и STANDALONE_CHAT_DEPS
// в background.js) до chat-surface.js. Отдаёт global.LexLongPress.
(function (global) {
  'use strict';

  // 480 мс — столько же держит веб-страница. Меньше — срабатывает на обычном
  // клике по кнопке с двойным назначением; больше — человек успевает решить,
  // что кнопка не отвечает.
  const HOLD_MS = 480;
  // Палец, который поехал, — это прокрутка, а не удержание.
  const MOVE_TOLERANCE_PX = 10;
  // Сколько после отпускания живёт отметка «удержание состоялось». Клик,
  // который браузер присылает следом за отпусканием, приходит за миллисекунды;
  // дальше отметка обязана погаснуть сама. Раньше её гасил только сам клик по
  // этому элементу — а его мог не получить вовсе: вызывающий глотает клик раньше
  // (глушилка в chat-surface.js висит на document в capture-фазе и зовёт
  // stopImmediatePropagation), или палец отпустили уже над меню, которое
  // открыло удержание. Отметка оставалась навсегда, и все следующие нажатия
  // на кнопку глотались как «хвост удержания» — кнопка молчала до
  // перезагрузки вкладки (2026-09-29).
  const CLICK_TAIL_MS = 400;

  // attach(el, fire, opts) → { didFire(), detach() }
  //
  // opts.when() — есть ли у удержания повод прямо сейчас (спрашивается при
  // нажатии). Нет повода — удержания нет вовсе, и клик после долгого нажатия
  // проходит как обычный: стрелка отправки держит меню только в чате заказа
  // и только с текстом в поле (lex-send-later.js), в остальных чатах долгое
  // нажатие на неё по-прежнему отправляет.
  //
  // fire(event) зовётся, когда удержание состоялось. Клик, который придёт
  // следом за состоявшимся удержанием, глотается здесь же (capture-фаза), но
  // вызывающему всё равно нужен didFire(): его собственный обработчик клика
  // мог быть повешен раньше нашего и на другом узле.
  function attach(el, fire, opts) {
    if (!el || typeof fire !== 'function') return { didFire: () => false, detach: () => {} };
    const holdMs = (opts && opts.holdMs) || HOLD_MS;
    let timer = 0;
    let fired = false;
    let tail = 0;
    let startX = 0;
    let startY = 0;

    const clear = () => { if (timer) { clearTimeout(timer); timer = 0; } };
    // Отметка гаснет сама — после клика-хвоста или через CLICK_TAIL_MS, если
    // этого клика не будет.
    const expire = (ms) => {
      if (!fired) return;
      if (tail) clearTimeout(tail);
      tail = setTimeout(() => { tail = 0; fired = false; }, ms);
    };

    // Слушатели заводятся списком, чтобы их можно было снять. Снимать
    // понадобилось, когда повод для жеста стал переменным: меню заготовок
    // открывается только со второй заготовки, и удалив её, жест надо ОТЦЕПИТЬ.
    // Оставленный висеть, он продолжал бы глотать клик после удержания —
    // кнопка молча не отправляла бы реплику.
    const bound = [];
    const on = (type, fn, opts) => { el.addEventListener(type, fn, opts); bound.push([type, fn, opts]); };

    const when = opts && typeof opts.when === 'function' ? opts.when : null;
    on('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      if (tail) { clearTimeout(tail); tail = 0; }
      fired = false;
      if (when && !when()) { clear(); return; }
      startX = e.clientX;
      startY = e.clientY;
      clear();
      timer = setTimeout(() => {
        timer = 0;
        fired = true;
        fire(e);
      }, holdMs);
    });
    on('pointermove', (e) => {
      if (!timer) return;
      if (Math.abs(e.clientX - startX) > MOVE_TOLERANCE_PX
        || Math.abs(e.clientY - startY) > MOVE_TOLERANCE_PX) clear();
    });
    // Мышь, в отличие от пальца, получает pointerleave и с зажатой кнопкой:
    // съехал с кнопки к открывшемуся меню и вернулся — отметка должна дожить до
    // отпускания, иначе клик после удержания пройдёт и запустит разговор.
    // Поэтому срок отметке ставит только отпускание (или уход без нажатия).
    ['pointerup', 'pointercancel'].forEach((t) => on(t, () => { clear(); expire(CLICK_TAIL_MS); }));
    on('pointerleave', (e) => { clear(); if (!(e.buttons & 1)) expire(CLICK_TAIL_MS); });
    // Клик-хвост глотается здесь, а отметка гаснет после всего его пути (0 мс
    // — следующая задача): обработчик клика вызывающего, повешенный на этот же
    // элемент, ещё видит didFire() === true и не запускает своё действие.
    on('click', (e) => {
      if (fired) { e.preventDefault(); e.stopPropagation(); expire(0); }
    }, true);

    return {
      didFire: () => fired,
      // The hold stops before it fires (a swipe of the same finger has begun).
      cancel: clear,
      detach: () => {
        clear();
        if (tail) { clearTimeout(tail); tail = 0; }
        fired = false;
        bound.splice(0).forEach(([type, fn, opts]) => el.removeEventListener(type, fn, opts));
      },
    };
  }

  // Swipe right — reply (29.11.2026, the canvas «Действия с сообщением»): a finger drawn to the right across a message
  // takes it along, at most SWIPE_MAX_PX; let go at SWIPE_REPLY_PX or further — the reply to it. The swipe is a swipe
  // only when the finger went more than MOVE_TOLERANCE_PX and mostly sideways (|dx| > SWIPE_SLOPE·|dy|); otherwise it is
  // a scroll, and the finger is left alone. A finger, never a mouse: a mouse drawn across a message selects its words.
  const SWIPE_MAX_PX = 90;
  const SWIPE_REPLY_PX = 56;
  const SWIPE_SLOPE = 1.4;

  // swipe(el, fire, opts) → { detach() }
  //   opts.when(e) — has the swipe a reason at this touch (asked at the touch); opts.start() — it has begun (the caller
  //   stops its hold); opts.move(d) — the message stands d px to the right now; opts.end(reply) — let go, reply: d ≥
  //   SWIPE_REPLY_PX. fire() — the reply. The click that follows a swipe is swallowed (capture phase).
  function swipe(el, fire, opts) {
    if (!el || typeof fire !== 'function') return { detach: () => {} };
    const o = opts || {};
    let st = null;
    let swallow = 0;
    const bound = [];
    const on = (type, fn, how) => { el.addEventListener(type, fn, how); bound.push([type, fn, how]); };
    const put = (d, smooth) => {
      el.style.transition = smooth ? 'transform .18s ease-out' : '';
      el.style.transform = d ? `translateX(${d}px)` : '';
    };
    on('pointerdown', (e) => {
      st = null;
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      if (e.button != null && e.button !== 0) return;
      if (typeof o.when === 'function' && !o.when(e)) return;
      st = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, d: 0 };
    });
    on('pointermove', (e) => {
      if (!st || e.pointerId !== st.id) return;
      const dx = e.clientX - st.x;
      const dy = e.clientY - st.y;
      if (!st.on) {
        if (Math.abs(dx) <= MOVE_TOLERANCE_PX && Math.abs(dy) <= MOVE_TOLERANCE_PX) return;
        if (!(dx > MOVE_TOLERANCE_PX && Math.abs(dx) > SWIPE_SLOPE * Math.abs(dy))) { st = null; return; }
        st.on = true;
        if (typeof o.start === 'function') o.start();
      }
      if (e.cancelable) e.preventDefault();
      st.d = Math.max(0, Math.min(dx, SWIPE_MAX_PX));
      put(st.d, false);
      if (typeof o.move === 'function') o.move(st.d);
    });
    const finish = (e, up) => {
      if (!st || (e && e.pointerId !== st.id)) return;
      const was = st;
      st = null;
      if (!was.on) return;
      const reply = !!up && was.d >= SWIPE_REPLY_PX;
      put(0, true);
      setTimeout(() => { if (!st) el.style.transition = ''; }, 220);
      if (typeof o.end === 'function') o.end(reply);
      swallow = Date.now() + CLICK_TAIL_MS;
      if (reply) fire();
    };
    on('pointerup', (e) => finish(e, true));
    on('pointercancel', (e) => finish(e, false));
    on('click', (e) => {
      if (swallow && Date.now() < swallow) { swallow = 0; e.preventDefault(); e.stopPropagation(); }
    }, true);
    return {
      detach: () => {
        st = null;
        bound.splice(0).forEach(([type, fn, how]) => el.removeEventListener(type, fn, how));
      },
    };
  }

  global.LexLongPress = { attach, swipe, HOLD_MS, SWIPE_MAX_PX, SWIPE_REPLY_PX };
})(typeof self !== 'undefined' ? self : globalThis);
