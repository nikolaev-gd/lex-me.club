// lex-error-text.js — одно правило на два кодовых дерева: что человек читает
// вместо служебного кода отказа.
//
// Служебные коды нужны разработчику и бесполезны человеку. `EMAIL_TAKEN`,
// `HTTP 400`, `Anthropic 529: {"type":"overloaded_error"}` — это не сообщения, а
// внутренние маркеры: они ничего не объясняют и выглядят как поломка, хотя
// чаще всего ничего не сломалось (адрес занят, сервис занят, попробуйте
// через минуту).
//
// Тот же приём, что в `lex-billing-gate.js`: код с экрана уходит, но не
// пропадает — каждое место логирует сырую строку через `lexLog` ПЕРЕД тем, как
// нарисовать человеческую. Без этого в журнале не отличить один отказ от
// другого.
//
// Мест, где такие коды доходили до человека, три, и кодовых деревьев за ними
// два (расширение и страница `lex-me.club/app`, а через неё обе оболочки
// Apple) — поэтому карта лежит здесь, а места только зовут:
//
//   1. вход и регистрация      — `popup.js`, `login-frame.js`, `webchat/wc-app.js`
//   2. окно пополнения         — `topup-window.js`, `webchat/wc-topup.js`
//   3. ответ провайдера в чате — `chat-surface.js`
//
// Подключён в `manifest.json` (оба блока content_scripts), `popup.html`,
// `login-frame.html`, `lex-surface-deps.js` и `webchat/index.html`.
(function (global) {
  'use strict';

  if (global.LexErrorText) return;

  // Английский запасной текст. В расширении есть переводчик, на странице его
  // нет — поэтому ключ сперва спрашивается у `LexI18n`, а сюда падаем, когда
  // переводчика нет. Значения обязаны совпадать с `i18n/en.js` СЛОВО В СЛОВО:
  // две разных формулировки на двух поверхностях — ровно то, что чинит этот
  // файл.
  const FALLBACK = {
    'err.auth.emailTaken': 'That address is already taken — sign in instead.',
    'err.auth.badCredentials': 'Wrong email or password.',
    'err.auth.weakPassword': 'The password is too short — use at least 6 characters.',
    'err.auth.badCode': 'That code is wrong or has expired — request a new one.',
    'err.auth.rateLimited': 'Too many attempts. Please try again in a minute.',
    'err.auth.generic': "Couldn't do that right now. Please try again.",
    'topup.errAuth': 'Please sign in first.',
    'topup.errAmount': 'Enter an amount between ${min} and ${max}.',
    'topup.errProvider': 'Could not start the payment. Nothing was charged — please try again.',
    'err.prompt.notPublished': 'This preset has not been published yet — the teacher has no instructions. You were not charged.',
    'err.preset.noLine': 'This preset has no short line yet — nothing was sent and you were not charged. The owner has to add it in the preset settings.',
    'err.model.unpriced': 'This model is unavailable right now — pick another one. You were not charged.',
    'err.chat.conversationReset': 'This conversation was reset — reopen it to continue. You were not charged.',
    'err.chat.regenTargetGone': 'This answer has already changed — reopen the conversation to see the latest one. You were not charged.',
    'err.chat.chatMoved': 'This chat has changed on another device — the latest version is on screen now. Nothing was sent.',
    'err.provider.busy': 'The service is overloaded right now. Please try again in a minute.',
    'err.provider.generic': 'The answer did not come through. Please try again.',
    'err.send.refused': 'The server of Lex did not take it. Try again.',
  };

  // Подстановка `{min}` / `{max}` в запасном тексте — тем же видом скобок, что
  // и у переводчика (`i18n/index.js`), иначе запасная строка разъедется с
  // переведённой.
  function format(str, params) {
    if (!params) return str;
    return String(str).replace(/\{(\w+)\}/g, (m, k) => (params[k] != null ? String(params[k]) : m));
  }

  function t(key, params) {
    try {
      if (global.LexI18n && typeof global.LexI18n.t === 'function') {
        const s = global.LexI18n.t(key, params);
        // Переводчик отдаёт сам ключ, когда строки нет, — это не перевод.
        if (s && s !== key) return s;
      }
    } catch (_) { /* noop */ }
    return format(FALLBACK[key] || key, params);
  }

  function str(raw) {
    return String(raw == null ? '' : (raw && raw.message) || raw);
  }

  // ── 1. Вход и регистрация ─────────────────────────────────────────────────
  //
  // На вход приходит либо наш код (`EMAIL_TAKEN` / `RATE_LIMITED` из
  // `authSignUp`), либо дословный текст GoTrue (`gotrue()` берёт `msg` /
  // `error_description` / `error_code`), либо строка вида `signup failed: 500`.
  // Первые два узнаём, остальное — общий текст.
  function auth(raw) {
    const s = str(raw);
    if (/EMAIL_TAKEN|user_already_exists|already registered/i.test(s)) return t('err.auth.emailTaken');
    if (/RATE_LIMITED|rate_limit|too many requests|\b429\b/i.test(s)) return t('err.auth.rateLimited');
    if (/invalid login credentials|invalid_credentials|invalid_grant|bad_credentials/i.test(s)) {
      return t('err.auth.badCredentials');
    }
    if (/weak_password|password should be at least|password is too short/i.test(s)) {
      return t('err.auth.weakPassword');
    }
    // Восстановление пароля по коду: GoTrue отвечает «Token has expired or is
    // invalid» — человеку нужно знать, что код просрочен, а не «что-то не так».
    if (/otp_expired|token has expired|invalid.{0,12}(otp|token)|token.{0,12}invalid/i.test(s)) {
      return t('err.auth.badCode');
    }
    return t('err.auth.generic');
  }

  // ── 2. Окно пополнения ────────────────────────────────────────────────────
  //
  // Карта родилась в `topup-window.js` (расширение) и переехала сюда целиком,
  // чтобы страница показывала ТО ЖЕ, а не `HTTP 400`. Коды ставит сервер
  // (`create-payment`), поэтому список закрытый: всё, что не «не вошёл» и не
  // «не та сумма», для человека одно и то же — касса не открылась, деньги не
  // тронуты.
  function topup(code, params) {
    switch (str(code)) {
      case 'not_signed_in': return t('topup.errAuth');
      case 'bad_amount': return t('topup.errAmount', params);
      default: return t('topup.errProvider');
    }
  }

  // ── 3. Ответ провайдера в пузыре чата ─────────────────────────────────────
  //
  // Адаптеры в `lex-teacher-core.js` складывают отказ провайдера в строку вида
  // `Anthropic 529: {"type":"overloaded_error",…}` — имя, HTTP-код, начало тела.
  // llm-proxy пропускает статус и тело провайдера насквозь (см. комментарий
  // «Provider error → pass status + body through unchanged»), поэтому у живого
  // пользователя приезжает ровно эта форма.
  //
  // Узнаём её ПО КОДУ, а не по имени провайдера: строка
  // `OpenAI API key not set. Open extension settings.` тоже начинается с имени,
  // но это не ответ сервиса, а понятное указание разработчику — его трогать
  // нельзя.
  const PROVIDER_RE = /^[A-Za-z][A-Za-z0-9 .-]*\s(\d{3}):/;

  // Ответ ли это провайдера. `null` — значит нет, место рисует своё прежнее.
  function providerStatus(raw) {
    const m = PROVIDER_RE.exec(str(raw).trim());
    return m ? Number(m[1]) : null;
  }

  function isProviderError(raw) {
    return providerStatus(raw) != null;
  }

  // Занятость сервиса — отдельным текстом от остальных отказов: это не поломка,
  // а «сейчас не влезли», и человеку важно, что повторять имеет смысл.
  // 429 — превышена частота, 529 (Anthropic) / 503 / 502 / 504 — перегрузка.
  function isBusyStatus(status) {
    return status === 429 || status === 529 || status === 503 || status === 502 || status === 504;
  }

  // У поставщика кончились деньги (30.12.2026): Anthropic отвечает 400 «credit balance
  // is too low», OpenAI — 429 insufficient_quota или «no credits remaining», Google —
  // «prepayment credits are depleted». Повтор не поможет, поможет другая модель — тот
  // же текст, что у модели без цены. Проверяется раньше занятости: 429 у OpenAI тут не
  // очередь. «You exceeded your current quota» — деньги только у OpenAI: Gemini этими же
  // словами отвечает на минутный предел («Please retry in 45 s»), там верно подождать.
  const MONEY_OUT_RE = /credit balance (?:is )?too low|insufficient_quota|no credits remaining|prepayment credits are depleted|^OpenAI\b[\s\S]*exceeded your current quota/i;

  // Текст для ответа провайдера, либо `null`, если строка на ответ провайдера
  // не похожа.
  function provider(raw) {
    const status = providerStatus(raw);
    if (status == null) return null;
    if (MONEY_OUT_RE.test(str(raw).trim())) return t('err.model.unpriced');
    if (isBusyStatus(status) || /overloaded|rate.?limit/i.test(str(raw))) return t('err.provider.busy');
    return t('err.provider.generic');
  }

  // ── 4. Промпт не опубликован ──────────────────────────────────────────────
  //
  // llm-proxy отвечает 424 + stage 'prompt', адаптеры в `lex-teacher-core.js`
  // превращают это в маркер `LEX_PROMPT_MISSING`. Маркер служебный — человеку
  // он не говорит ничего, поэтому обе поверхности спрашивают текст здесь.
  //
  // Отдельным текстом от «ответ не пришёл»: это не сбой и не перегрузка, а
  // состояние, которое чинится действием владельца (опубликовать заготовку), и
  // человеку важно, что денег с него не взяли.
  //
  // Тем же путём идёт отказ «у заготовки нет короткой строки» (424 + stage
  // 'preset_line', маркер `LEX_PRESET_NO_LINE`): тоже заготовка, которую
  // владелец не дописал, тоже без денег, но свой текст — чего именно нет.
  function isPromptMissing(raw) {
    const s = str(raw);
    return s.includes('LEX_PROMPT_MISSING') || s.includes('LEX_PRESET_NO_LINE');
  }

  function promptMissing(raw) {
    return str(raw).includes('LEX_PRESET_NO_LINE') ? t('err.preset.noLine') : t('err.prompt.notPublished');
  }

  // ── 4а. У модели нет цены ────────────────────────────────────────────────
  //
  // Сервер отказал ДО поставщика: у выбранной модели (или распознавалки) нет
  // строки цены, посчитать ход нечем (решение владельца 2026-09-11 — такая
  // модель просто недоступна). llm-proxy отвечает 424 + stage 'pricing',
  // адаптеры `lex-teacher-core.js` ставят маркер `LEX_MODEL_UNPRICED` и
  // дописывают текст отказа сервера — в нём имя модели. Человеку — что
  // модель недоступна и денег не взяли; разработчику — какая именно: имя
  // уходит в скобках в ту же строку, отдельного окна для него нет.
  function isModelUnpriced(raw) {
    return str(raw).includes('LEX_MODEL_UNPRICED');
  }

  // Имя модели из текста отказа («no price: <модель>: <чего нет>»). Имя само
  // бывает с двоеточием (`openai:gpt-5.6-luna`), но без пробела после него —
  // поэтому граница имени — первое «: ».
  function unpricedModelOf(raw) {
    const s = str(raw);
    const at = s.indexOf('no price: ');
    if (at < 0) return '';
    const rest = s.slice(at + 'no price: '.length);
    const end = rest.indexOf(': ');
    return (end > 0 ? rest.slice(0, end) : '').trim();
  }

  function modelUnpriced(raw) {
    const model = unpricedModelOf(raw);
    return model ? `${t('err.model.unpriced')} (${model})` : t('err.model.unpriced');
  }

  // ── 5. Разговор сброшен ───────────────────────────────────────────────────
  //
  // Разработчик стёр данные по ролику или странице (content-reset), а этот
  // разговор остался открытым здесь. Сервер отказал ДО денег; маркер ставит
  // `lex-teacher-core.js` (LEX_CONVERSATION_RESET), сверившись с базой. Как и
  // у промпта, отдельным текстом: это не сбой, а состояние, и лечится оно
  // одним действием человека — открыть разговор заново.
  // Чат заказа Profi.ru отказал до модели (424 + stage 'profi'). Текст отказа —
  // уже строка для человека, её пишет сервер: показываем как есть.
  function isProfiRefused(raw) {
    return str(raw).includes('LEX_PROFI_REFUSED');
  }

  function profiRefused(raw) {
    const s = str(raw);
    const at = s.indexOf('LEX_PROFI_REFUSED');
    return (at < 0 ? s : s.slice(at + 'LEX_PROFI_REFUSED'.length)).trim() || t('err.provider.generic');
  }

  function isConversationReset(raw) {
    return str(raw).includes('LEX_CONVERSATION_RESET');
  }

  function conversationReset() {
    return t('err.chat.conversationReset');
  }

  // ── 6. Переспрашиваемого ответа уже нет в беседе ──────────────────────────
  //
  // Переспрос выбором модели заменяет ответ в беседе на сервере. Сервер сперва
  // проверяет, что заменяемый ответ там есть и не заменён и не снят: иначе
  // новый ответ встал бы вторым под тем же вопросом. Не нашёл — отказ ДО денег:
  // llm-proxy отвечает 409 со стадией 'regen_target_gone'. Так бывает, когда
  // этот ответ уже переспросили или сняли на другом устройстве. Лечится одним
  // действием — открыть беседу заново; деньги не списаны. Обе поверхности
  // узнают отказ здесь.
  function isRegenTargetGone(raw) {
    return str(raw).includes('regen_target_gone');
  }

  function regenTargetGone() {
    return t('err.chat.regenTargetGone');
  }

  // ── 6а. Беседу поменяли на другом устройстве ──────────────────────────────
  //
  // Сообщение несёт уид последнего сообщения экрана (afterUid), и сервер в момент
  // записи сверяет его с беседой (lex_op_claim, chat_turn_fate.sql): на другом
  // устройстве выбрали другую версию или дописали беседу — 409 со стадией
  // 'chat_moved', ничего не отправлено и не списано.
  function isChatMoved(raw) {
    return str(raw).includes('chat_moved');
  }

  function chatMoved() {
    return t('err.chat.chatMoved');
  }

  // ── 7. Места в очереди не дождались ───────────────────────────────────────
  //
  // Сервер держал запрос, пока не освободится место в очереди платных вызовов
  // аккаунта (до 30 секунд, supabase/functions/_shared/call-slot.ts), и не
  // дождался: 429 со стадией 'inflight'. Для человека это то же «сервис занят,
  // попробуй ещё раз», что и перегрузка поставщика, — один текст на все пути,
  // где он встречается: чат, голос, диктовка.
  function isQueueBusy(status, stage) {
    return Number(status) === 429 && String(stage || '') === 'inflight';
  }

  function busy() {
    return t('err.provider.busy');
  }

  // ── Отказ отправки человеку ───────────────────────────────────────────────
  //
  // Одно чтение отказа для ЛЮБОЙ двери, которая шлёт человеку (12.12.2026): чат
  // заказа Profi.ru (profi_send, profi_send_at, profi_send_text — база через
  // PostgREST), чат папок (folder-send), окошко базы. Слова сервера — `message`
  // базы (PostgREST), иначе `error` функции; их нет — `err.send.refused`. Не
  // `err.provider.generic`: тот про ответ модели, а отправка, которой отказали,
  // показывала сырое «HTTP 400 /rest/v1/rpc/profi_send_text {…}». Айфон читает
  // так же (LexError.sendWords), слово в слово.
  function sendRefusal(raw) {
    if (raw && typeof raw === 'object' && typeof raw.body === 'string') {
      const own = wordsOf(raw.body);
      if (own) return own;
    }
    const s = str(raw).trim();
    if (!s) return t('err.send.refused');
    if (!/^HTTP \d/.test(s)) return s;   // уже человеческие слова (folder-send, «No connection…»)
    const at = s.indexOf('{');
    const own = at < 0 ? '' : wordsOf(s.slice(at));
    return own || t('err.send.refused');
  }
  function wordsOf(body) {
    try {
      const o = JSON.parse(body);
      const w = o && (o.message || o.error);
      return typeof w === 'string' && w.trim() ? w.trim() : '';
    } catch (_) {
      // обрезанное тело (сообщение ошибки несёт 160 знаков): слова — что успело прийти
      const m = /"(?:message|error)"\s*:\s*"((?:[^"\\]|\\.)+)/.exec(String(body || ''));
      if (!m) return '';
      try { return JSON.parse('"' + m[1] + '"').trim(); } catch (_e) { return m[1].trim(); }
    }
  }

  global.LexErrorText = Object.freeze({
    sendRefusal,
    auth,
    topup,
    provider,
    isProviderError,
    providerStatus,
    isPromptMissing,
    promptMissing,
    isModelUnpriced,
    modelUnpriced,
    isProfiRefused,
    profiRefused,
    isConversationReset,
    conversationReset,
    isRegenTargetGone,
    regenTargetGone,
    isChatMoved,
    chatMoved,
    isQueueBusy,
    busy,
  });
})(typeof self !== 'undefined' ? self : globalThis);
