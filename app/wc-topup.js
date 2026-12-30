// webchat/wc-topup.js — пополнение баланса.
//
// ── Что здесь чинится ───────────────────────────────────────────────────────
//
// Внутри приложения кнопка «Пополнить» уводила в Safari на
// `lex-me.club/checkout/`, и там человек читал «Please sign in first» — хотя в
// чат он вошёл. Причина не в потерянном токене, а в том, что Safari это
// отдельная программа со своим хранилищем: вход, сделанный в веб-вью
// приложения, туда не доезжает и доезжать не должен.
//
// ── Почему НЕ «передать сессию в Safari» ────────────────────────────────────
//
// Ровно это и делали до 2026-08-12, и от этого ушли (коммит 6762a1b): в
// localStorage обычной страницы клался `refresh_token`, который не истекает, —
// то есть полный доступ к аккаунту, читаемый любым скриптом, который туда
// попадёт. Задание прямо просит не повторять этот способ.
//
// ── Как сделано ─────────────────────────────────────────────────────────────
//
// Так же, как в расширении после того же коммита: сумма выбирается ЗДЕСЬ,
// сервер зовётся напрямую токеном этой страницы, и открывается касса
// ПРОВАЙДЕРА, а не наша страница. Передавать сессию некуда, потому что
// передавать её больше некому — на кассе провайдера нашего входа нет и не
// требуется.
//
// В обеих оболочках `window.open` перехватывается и уходит в системный
// браузер — и для кассы провайдера это ПРАВИЛЬНО: там человек вводит карту, и
// он должен видеть адресную строку и настоящий сертификат, а не безымянное
// окно внутри чужого приложения. Банковское подтверждение платежа внутри
// стороннего окна к тому же часто не проходит вовсе.
//
// «В обеих» — с недавнего времени. На iPhone так было с самого начала
// (`UIApplication.shared.open`), а Мак грузил кассу В ТО ЖЕ ОКНО, подменяя ею
// чат: `createWebViewWith` в `macos/.../WebHost.swift` отдаёт ссылку
// `NSWorkspace` только теперь.
//
// ── Чего здесь нет ──────────────────────────────────────────────────────────
// Платёжной формы. Ни полей карты, ни чужого платёжного SDK: сумма едет на наш
// сервер, тот открывает заказ у провайдера и отдаёт ссылку. Карта вводится на
// стороне провайдера — он же merchant of record.
(function (global) {
  'use strict';

  const { el, toast } = WcUI;

  // Те же границы, что у сервера (payments-webhook: MIN_USD/MAX_USD) и что на
  // /checkout/ сайта. Здесь они — вежливость: сервер проверяет сам.
  const MIN_USD = 10;
  const MAX_USD = 200;
  const DEFAULT_USD = 10;

  // Ждём зачисления до 5 минут. Деньги зачисляет вебхук провайдера, и в тот же миг
  // база шлёт сигнал «balance» (supabase/migrations/account_signals.sql): по нему —
  // один вопрос о заказе (WC_PAYMENT_STATUS), и ещё один, когда канал сигналов
  // открылся снова после обрыва. По таймеру не спрашиваем (решение Геннадия
  // 2026-11-13). Без канала (заглушка сборки) — прежний опрос раз в 2,5 с.
  const POLL_MS = 2500;
  const WAIT_CAP_MS = 5 * 60 * 1000;

  let waiting = false;

  function waitUntilPaid(orderId, onState) {
    if (!orderId || waiting) return;
    waiting = true;
    const signals = global.WcSignals;
    let over = false;
    let follower = null;
    let pollTimer = null;
    const finish = (state) => {
      if (over) return;
      over = true;
      waiting = false;
      clearTimeout(cap);
      clearTimeout(pollTimer);
      if (follower) follower.stop();
      onState(state);
    };
    // Потолок 5 минут: заказ, не оплаченный к этому времени, скорее всего
    // брошен. Если деньги придут позже (ретрай вебхука, медленный банк),
    // баланс всё равно обновится по сигналу «balance».
    const cap = setTimeout(() => finish('timeout'), WAIT_CAP_MS);
    const look = async () => {
      if (over) return;
      let paid = false;
      try {
        const r = await WcBus.call('WC_PAYMENT_STATUS', { orderId });
        paid = !!(r && r.paid);
      } catch (_) { /* сеть моргнула — следующий сигнал спросит снова */ }
      if (paid) finish('paid');
    };
    if (signals) {
      follower = signals.follow(['balance'], look);
      return;
    }
    const round = () => { pollTimer = setTimeout(async () => { await look(); if (!over) round(); }, POLL_MS); };
    round();
  }

  const WcTopup = {
    open(ctx) {
      const opts = ctx || {};
      const host = document.getElementById('wc-modal');

      const amount = el('input', {
        type: 'number', inputmode: 'decimal',
        min: String(MIN_USD), max: String(MAX_USD), step: '1',
        value: String(DEFAULT_USD),
        'aria-label': 'Top-up amount in dollars',
      });
      const status = el('.wc-topup-status', { role: 'status', 'aria-live': 'polite' });
      const pay = el('button.wc-btn.wc-btn-primary', { type: 'button', text: 'Pay' });
      const cancel = el('button.wc-btn.wc-btn-ghost', { type: 'button', text: 'Cancel' });

      function close() { host.hidden = true; host.replaceChildren(); }
      cancel.addEventListener('click', close);

      pay.addEventListener('click', async () => {
        const v = Number(amount.value);
        if (!Number.isFinite(v) || v < MIN_USD || v > MAX_USD) {
          status.textContent = `Amount between $${MIN_USD} and $${MAX_USD}.`;
          status.classList.add('is-error');
          return;
        }
        status.classList.remove('is-error');
        status.textContent = 'Opening checkout…';
        pay.disabled = true;
        amount.disabled = true;

        // ⚠️ Окно открывается ДО ожидания ответа сервера и потом
        // перенаправляется. Открыть его после `await` значит открыть не по
        // жесту человека — и любой браузер такое окно заблокирует.
        //
        // ВНУТРИ ОБОЛОЧКИ так делать нельзя. Там `window.open` не открывает
        // окно, а отдаёт адрес системному браузеру — и пустой `about:blank`
        // ушёл бы туда отдельной вкладкой, до и помимо кассы. Блокировщика
        // всплывающих окон, ради которого нужен этот приём, внутри оболочки
        // нет вовсе, поэтому там просто ждём ответа сервера.
        const inShell = !!(global.LexComposerInput && LexComposerInput.shellPlatform());
        const win = inShell ? null : global.open('', '_blank');

        let r;
        try {
          r = await WcBus.call('WC_CREATE_PAYMENT', { amount: v });
        } catch (err) {
          r = { ok: false, error: String((err && err.message) || err) };
        }

        if (!r || !r.ok) {
          try { if (win) win.close(); } catch (_) { /* he closed it himself */ }
          pay.disabled = false;
          amount.disabled = false;
          status.classList.add('is-error');
          // Служебный код кассы (`HTTP 400`) человеку ничего не объясняет и
          // читается как поломка, хотя деньги не тронуты. Карта человеческих
          // текстов пришла из расширения (topup-window.js) и живёт теперь одна
          // на оба дерева — lex-error-text.js. Код уходит с экрана, но не из
          // журнала: без него не разобрать, почему касса не открылась.
          const rawErr = (r && r.error) || 'no response';
          if (typeof lexLog === 'function') lexLog('[wc-topup] create payment failed:', String(rawErr));
          if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('balance: the payment was not opened', new Error(String(rawErr)));
          status.textContent = global.LexErrorText
            ? global.LexErrorText.topup(rawErr, { min: MIN_USD, max: MAX_USD })
            : 'Could not start the payment. Nothing was charged — please try again.';
          return;
        }

        if (win) win.location = r.checkoutUrl;
        else global.open(r.checkoutUrl, '_blank', 'noopener');   // окно заблокировали — пробуем прямо

        status.textContent = 'Waiting for the payment. You can close that window — the balance updates itself.';
        waitUntilPaid(r.orderId, (state) => {
          if (state === 'paid') {
            // Единственное место во всём чате, где уместен `success`. Деньги
            // человек вводил НЕ ЗДЕСЬ — касса открылась в системном браузере,
            // и в наше окно он возвращается, не зная, дошло ли. Отклик и есть
            // ответ на этот вопрос, ещё до того, как он прочтёт плашку.
            //
            // Сигнал не выдуманный: `state === 'paid'` приходит от нашего же
            // сервера (`WC_PAYMENT_STATUS` по номеру заказа), а не от кассы и
            // не по возврату из браузера.
            WcHaptics.success();
            toast('Balance topped up');
            if (opts.onPaid) opts.onPaid();
            close();
          } else {
            // Не ошибка: заказ мог быть просто брошен, а мог и дозачислиться
            // позже. Врать «не оплачено» нельзя.
            status.textContent = 'No payment seen yet. If it went through, the balance will update itself.';
          }
        });
      });

      host.replaceChildren(el('.wc-modal-card', {}, [
        el('h3', { text: 'Top up balance' }),
        el('p', { text: `From $${MIN_USD} to $${MAX_USD}. Payment happens on the provider's page.` }),
        el('.wc-topup-row', {}, [el('span', { class: 'wc-topup-cur', text: '$' }), amount]),
        status,
        el('.wc-modal-actions', {}, [cancel, pay]),
      ]));
      host.hidden = false;
      try { amount.focus(); amount.select(); } catch (_) { /* the window is gone already */ }
    },

    MIN_USD,
    MAX_USD,
  };

  global.WcTopup = WcTopup;
})(typeof self !== 'undefined' ? self : globalThis);
