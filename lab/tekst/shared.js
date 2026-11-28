// Shared utilities for YouTube content script

// 1.5.66: double-injection guard (mirrors content.js). shared.js declares
// VocabShared at module scope; a second injection into the same isolated
// world would re-run the whole IIFE — re-registering its top-level
// chrome.storage.onChanged listener. `const` is swapped to `var` so the
// re-declaration itself doesn't throw a SyntaxError, and the IIFE is only
// invoked when the guard flag is absent — otherwise the existing
// VocabShared (from the first injection) is kept untouched. Distinct flag
// from content.js's __lexInjected: shared.js runs first in the bundle, so
// a shared flag would make content.js wrongly skip its own setup.
var VocabShared = window.__lexSharedInjected ? VocabShared : (function () {
  'use strict';

  // i18n shortcut (Этап 2). window.LexI18n is loaded before shared.js
  // (manifest content_scripts order). `|| key` guard keeps it safe otherwise.
  var LXT = function (key, params) {
    return (window.LexI18n && typeof window.LexI18n.t === 'function') ? window.LexI18n.t(key, params) : key;
  };

  // Имена кадров транспорта голосовой сессии — из общего модуля
  // (lex-voice-events.js), а не своей строкой; он грузится раньше по порядку
  // content_scripts. Копий этого имени по репозиторию было пять, и в трёх из
  // них стояла лишняя приставка `response.` — условие не совпадает никогда и
  // не даёт ошибки, ветка просто молча не срабатывает.
  const VoiceEvents = window.LexVoiceEvents;

  let activePopup = null;
  let currentPopupWord = null;
  let currentPopupContext = '';
  let currentPopupVideoTitle = '';
  let currentPopupVideoUrl = '';
  let streamedText = '';
  let subtitles = [];
  let TAG = '[Vocab]';
  let isEnabled = true;
  let currentRequestId = 0;
  // 1.5.57: standalone word-click popup. handleWordClick claims a fresh
  // currentRequestId and stores it here; the onMessage listener routes
  // STREAM_* with this exact requestId to handleWordPopupStream instead
  // of the chat panel — so the chat path stays completely untouched.
  let wordPopupRequestId = -1;
  let wordPopupStreamedText = '';
  // Meta-row inputs for the word popup, mirroring the chat's per-message
  // byline / timing / cost pills. wordPopupActualModel — the apiModel
  // string the provider echoed via STREAM_CHUNK._debug_model;
  // wordPopupModelId — the registry id we requested (byline fallback).
  let wordPopupActualModel = null;
  let wordPopupModelId = null;
  // Word-popup typing pipeline — a self-contained mirror of the chat's
  // typingTick (appendToPopupBody → typingBuffer → rAF). Reveals the
  // streamed answer at a steady pace and re-renders markdown on every
  // tick so formatting (bold, lists, headings) appears as it streams,
  // exactly like the chat. Separate state so it never touches the chat
  // pipeline.
  let wordPopupTypingBuffer = '';
  let wordPopupTypingRaf = null;
  let wordPopupTypingLastMs = null;
  let wordPopupTypingBudget = 0;
  let wordPopupTypingFlushCb = null;
  // Счётчиков денег в этом модуле нет. Сколько списано по беседе, считает
  // сервер (дверь list_chat_money), окно показывает (chat-surface.js,
  // «Деньги беседы на экране»).

  // Smooth-typing pipeline (1.5.37+): STREAM_CHUNK text goes into typingBuffer
  // and a requestAnimationFrame loop drains it at ~80 chars/sec so the bubble
  // appears at a steady pace regardless of how jittery the provider chunks
  // arrive. streamedText keeps mirroring the verbatim model output for cache,
  // telemetry and cost — those callers see the same string they always did,
  // no smoothing applied. flushTypingAndThen() lets STREAM_DONE/STREAM_ERROR
  // wait until the buffer drains before finalizing the bubble.
  const TYPING_CHARS_PER_SEC = 100;
  const TYPING_MAX_CHARS_PER_FRAME = 8; // guard for long inactive-tab gaps
  let typingBuffer = '';
  let typingRafId = null;
  let typingLastFrameMs = null;
  let typingCharBudget = 0;
  let typingFlushCallback = null;

  // Smooth-typing for the teacher's voice transcript (1.5.38+). Same shape
  // as the chat-typing pipeline above but with a faster cadence and an
  // explicit (targetBubble, getFullText) pair (OpenAI Realtime: per-itemId
  // bubble + entry.text; the old direct Gemini Live path is gone). Only the
  // assistant (teacher) transcript flows through this — the user-speech
  // transcripts keep the immediate-write path. Speed is deliberately above
  // natural speech (~150 cps) so the text stays slightly ahead of the
  // audio, matching the previous behaviour.
  const VOICE_TYPING_CHARS_PER_SEC = 60;
  const VOICE_TYPING_MAX_CHARS_PER_FRAME = 16;
  let voiceTypingBuffer = '';
  let voiceTypingTargetBubble = null;
  let voiceTypingGetFullText = null;
  let voiceTypingRafId = null;
  let voiceTypingLastFrameMs = null;
  let voiceTypingCharBudget = 0;
  let voiceTypingFlushCallback = null;

  // 1.3.2.d: signals the STREAM_DONE/STREAM_ERROR handler to skip the
  // responseCache writes for chat-flow on OpenAI thread-path. Set in
  // sendChatMessage, cleared on stream completion. word-click path leaves
  // it false so cache.set keeps running for visited highlights.
  let isChatFlowStreaming = false;

  // 1.3.2.d: videoId getter. Set by content.js bootstrap via
  // VocabShared.setVideoIdProvider(fn) BEFORE any chat-message can fire,
  // so sendChatMessage always has a videoId. Earlier (1.3.2.d) this was
  // set only inside handleWordClick — meaning chat-messages sent before
  // the first word-click went through the legacy non-thread path with
  // videoId=null and were never persisted in the per-video conversation
  // (see docs/LESSONS.md "state-передача через первый word-click").
  let getCurrentVideoIdHook = null;

  // Multi-lesson per video: the THREAD key can differ from the bare video id —
  // it's the ACTIVE lesson's key ('<vid>__<sessionId>'), provided by
  // content.js via setThreadKeyProvider. Thread-writing paths (transcript
  // seed, legacy word-popup send/voice) use currentThreadKey(); video-scoped
  // lookups (preprocess/ASR costs, service pills, model memory) keep the bare
  // getCurrentVideoIdHook. Falls back to the bare id when no provider is set
  // (superchat bundle) or the provider yields nothing — legacy behavior.
  let getThreadKeyHook = null;
  // Awaited before legacy thread-writing sends so the FIRST send of a lesson
  // mints the lesson key (content.js ensureVideoLessonKey — the same hook
  // chat-surface awaits as config.ensureSendContext). Best-effort, never throws.
  let ensureThreadKeyHook = null;

  function currentThreadKey() {
    try {
      if (typeof getThreadKeyHook === 'function') {
        const k = getThreadKeyHook();
        if (k) return k;
      }
    } catch (_) { /* fall through to the bare id */ }
    return (typeof getCurrentVideoIdHook === 'function') ? getCurrentVideoIdHook() : null;
  }

  async function ensureThreadKey() {
    try {
      if (typeof ensureThreadKeyHook === 'function') await ensureThreadKeyHook();
    } catch (_) { /* best-effort — the send proceeds on whatever key we have */ }
  }

  // Ролики, у которых субтитры получены расшифровкой звука: по нему
  // обработка тех же субтитров подписывается «(транскрибация)», а не
  // «(родные)», и после перезагрузки вкладки тоже (storage.session).
  // lastTrackedVideoId — ролик, на котором мы сейчас: по нему
  // notifyVideoChange снимает записи прошлого ролика.
  let asrSourceVideoIds = new Set();
  let lastTrackedVideoId = null;

  // v1.64.0: ASR subtitles now flow through the SAME preprocess chain as native.
  // Hold the acquisition stage times (link/download/transcribe) from the ASR
  // cost report until the preprocess one for the same video lands, then render ONE combined
  // 4-stage pill. pendingAsrTimers is the fallback: if no preprocess arrives
  // (e.g. it errored), the 3-stage pill is rendered alone so timing isn't lost.
  const pendingAsrByVideoId = {};
  const pendingAsrTimers = {};

  // Серверные числа плашки обработки субтитров, пришедшие ДО конца обработки
  // (сообщение PREPROCESS_TIMING от фонового воркера). Ключ — метка прогона.
  // Лежат здесь ровно до того мгновения, когда прогон нарисовал на экране
  // первое предложение: тогда собираются все шесть чисел и плашка встаёт в
  // ленту. Цены в ней ещё нет — она дописывается в ту же запись позже.
  const earlyPreprocessTimingByRunId = {};
  // Сколько меток держим. Прогонов у часового ролика три десятка, и без потолка
  // те из них, чьё первое предложение так и не нарисовалось, копились бы всю
  // сессию. Та же причина и то же число, что у карты прогонов в content.js.
  const EARLY_TIMING_CAP = 40;

  // Плашка очистки длинного видео — одна на все куски одного включения:
  // куски идут по несколько сразу, а в журнале вызовов очистка ролика — одна
  // запись. Встаёт с первым нарисованным куском (его числа), цена всех кусков
  // копится и показывается одной суммой, когда очищен весь ролик. Группа —
  // захват (content.js mintPreprocessRun); прогон → группа хранится здесь:
  // ранние числа прогона стираются, а цена его куска едет позже.
  const runGroupById = {};
  const doneGroups = {};
  function findServicePillByGroup(videoId, group) {
    const list = servicePillsByVideoId[videoId];
    if (!group || !Array.isArray(list)) return null;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i] && list[i].group === group) return list[i];
    }
    return null;
  }
  function tagGroupPill(rec, group) {
    if (!rec) return;
    rec.group = group;
    rec.capture = group;   // по нему лента, перерисованная с сервера, узнаёт эту плашку
    rec.groupCostUsd = Number(rec.groupCostUsd) || 0;
  }
  function addToGroupPill(videoId, group, r, ctx, runTiming, ts) {
    let rec = findServicePillByGroup(videoId, group);
    if (!rec) {
      // Цена приехала раньше, чем встала плашка группы (первое предложение
      // куска так и не нарисовалось по одному): плашку заводит она.
      appendServicePill({
        type: 'preprocess', runId: r.runId, chatKey: r.chatKey || null, ref: r.turnRef || null,
        model: r.apiModel || '', durationMs: Number(r.durationMs) || 0, realMs: null,
        acquireMs: runTiming ? runTiming.acquireMs : null, reprocess: false,
        totalMs: runTiming ? runTiming.totalMs : null,
        enterMs: Number.isFinite(r.enterMs) ? r.enterMs : null,
        serverPrepMs: Number.isFinite(r.serverPrepMs) ? r.serverPrepMs : null,
        serverModelMs: Number.isFinite(r.serverModelMs) ? r.serverModelMs : null,
        costUsd: null, costPending: true, failed: false, asrSource: false, ts,
      });
      rec = findServicePillByRunId(videoId, r.runId);
      if (!rec) return;
      tagGroupPill(rec, group);
    }
    rec.groupCostUsd = (Number(rec.groupCostUsd) || 0) + (Number(ctx.costUsd) || 0);
    if (!rec.model && r.apiModel) rec.model = r.apiModel;
    if (!rec.chatKey && r.chatKey) rec.chatKey = r.chatKey;
    // Браузерные числа — только в строку журнала того куска, чья плашка стоит
    // в ленте: по этим числам лента, перерисованная с сервера, покажет ту же
    // плашку (list_chat_charges берёт числа куска, в чьей строке они есть).
    // Остальные куски по отдельности не показываются нигде — их числа не нужны.
    const own = rec.runId === r.runId;
    if (r.turnRef && (own || !rec.ref)) rec.ref = r.turnRef;
    if (own) {
      reportPillTiming(r.turnRef, {
        subAcquireMs: Number.isFinite(rec.acquireMs) ? rec.acquireMs : null,
        subEnterMs:   Number.isFinite(r.enterMs) ? r.enterMs : null,
        subTotalMs:   Number.isFinite(rec.totalMs) ? rec.totalMs : null,
      });
    }
    // Ролик уже очищен весь, а цена куска опоздала — итог поправляется.
    if (doneGroups[group]) finalizeGroupPill(videoId, group);
  }
  function finalizeGroupPill(videoId, group) {
    const rec = findServicePillByGroup(videoId, group);
    if (!rec) return;
    rec.costUsd = Number(rec.groupCostUsd) || 0;
    rec.costPending = false;
    // Не списано ни цента (все куски — повтор оплаченного) — записи нет, как не
    // будет её и после перезагрузки.
    if (rec.costUsd === 0) { dropServicePill(videoId, rec); return; }
    refreshServicePillDom(rec);
  }
  // Очищен весь ролик — зовёт content.js. Цены последних кусков едут следом за
  // их ответами, поэтому итог встаёт чуть позже; опоздавшая цена его поправит.
  function notePreprocessGroupDone(videoId, group) {
    if (!videoId || !group) return;
    doneGroups[group] = true;
    setTimeout(() => finalizeGroupPill(videoId, group), 1500);
  }

  // v1.5.249: per-video service-pill records — visual markers in the chat
  // stream for events that have no chat bubble of their own (subtitle
  // preprocess + mic dictation). Each entry:
  //   { type, model, durationMs, costUsd, ts, afterTurnCount }
  // Module-level only (no storage.session): survives model switch and Lex
  // toggle since the chat-history DOM persists on the same lifecycle.
  // Resets on real video change (notifyVideoChange) and on page reload
  // (content-script restart wipes IIFE state). NEVER fed to videoThreads.
  // appendTurn — the model must not see these events. The afterTurnCount
  // (bubble count at fire-time) anchors a pill so the renderChatHistory
  // replay path (word-flow triggerModelRequest) can put it back in place.
  let servicePillsByVideoId = {};
  if (typeof chrome !== 'undefined' && chrome?.storage?.session) {
    chrome.storage.session.get(['asrSourceVideoIds'], (res) => {
      if (res && Array.isArray(res.asrSourceVideoIds)) {
        for (const v of res.asrSourceVideoIds) asrSourceVideoIds.add(String(v));
      }
    });
  }
  // Transcript-cues provider for transcript seeding. content.js sets this to a
  // function returning the subtitle cues for the currently-active video —
  // CLEANED (preprocess-model output: entry.sentences/processed, the same text
  // the transcript panel + overlay show), falling back to raw cues only until
  // cleanup lands. Used by currentTranscriptSeedText / maybeSeedTranscriptIntoThread
  // to build the `[Video transcript]\n<cues>` context handed to the teacher.
  // Without it the model would answer the user's first action not knowing what's
  // playing. Cues carry `.text`; both cleaned and raw shapes satisfy that.
  let getCurrentTranscriptCuesHook = null;

  function setTranscriptCuesProvider(fn) {
    if (typeof fn === 'function') getCurrentTranscriptCuesHook = fn;
  }

  // Idempotent transcript seeding. Call from any code path that's about
  // to send EXPLAIN_WORD / CHAT_MESSAGE / start a voice session. If the
  // thread for `videoId` is empty (no turns yet), prepends a synthetic
  // user-turn with the transcript. Cross-hydrate paths in background.js
  // and prepareSeedEvents in shared.js then deliver this turn to whichever
  // provider is about to act, without any teacher-intro round trip.
  // Build the "[Video transcript]\n<cues>" seed string from the CURRENT
  // video's raw cues, or null if none are available yet (e.g. ASR is still
  // transcribing — its cues only land ~10s after activation). ONE source of
  // truth for the seed text + its "[Video transcript]" prefix, shared by the
  // persisting seeder below AND the read-time voice synthesis in
  // chat-surface.js getLocalVoiceHistory (which guarantees the voice model
  // always gets video context regardless of which surface was touched first).
  // Расшифровка ролика из ДРУГОГО документа. Боковая панель показывает чат у
  // видео, а ролик и его субтитры — во вкладке: панель спрашивает текст у
  // вкладки по каналу (sidepanel-video.js), и ответ приходит не сразу. Поэтому
  // у голоса и бейджа — асинхронный вход: есть такой поставщик — ждём его,
  // нет — прежний синхронный путь по субтитрам этого документа.
  let getTranscriptSeedAsyncHook = null;
  function setTranscriptSeedAsyncProvider(fn) {
    getTranscriptSeedAsyncHook = (typeof fn === 'function') ? fn : null;
  }
  async function currentTranscriptSeedTextAsync() {
    if (typeof getTranscriptSeedAsyncHook === 'function') {
      try {
        const t = await getTranscriptSeedAsyncHook();
        if (typeof t === 'string' && t) return t;
      } catch (_) { /* поставщик не ответил — ниже свой путь */ }
    }
    return currentTranscriptSeedText();
  }

  function currentTranscriptSeedText() {
    if (typeof getCurrentTranscriptCuesHook !== 'function') return null;
    const cues = getCurrentTranscriptCuesHook();
    if (!Array.isArray(cues) || cues.length === 0) return null;
    const plainText = cues
      .map((c) => (c?.text || '').replace(/\s+/g, ' ').trim())
      .filter((t) => t.length > 0)
      .join('\n');
    if (!plainText) return null;
    return `[Video transcript]\n${plainText}`;
  }

  // ⚠ ПОСЕВА МАТЕРИАЛА В ТРЕД БОЛЬШЕ НЕТ. Здесь жили две функции —
  // maybeSeedTranscriptIntoThread (положить расшифровку первой репликой) и
  // refreshTranscriptSeedInThread (переписать её, когда расшифровка выросла).
  // Обе сняты: материал урока теперь собирает и вклеивает СЕРВЕР, одинаково
  // для расширения, веб-страницы, Мака и айфона (llm-proxy, resolveMaterial).
  // Устройство отдаёт серверу сам материал — расшифровку в public.video_subtitles,
  // текст страницы в public.page_texts, — а скрытую реплику не строит и не
  // обновляет никто. Расшифровка выросла — сервер возьмёт свежую сам, отдельного
  // обновления реплики больше не существует.
  //
  // currentTranscriptSeedText выше ОСТАЁТСЯ: голосовой разговор идёт своим
  // каналом мимо llm-proxy и по-прежнему собирает материал на устройстве
  // (chat-surface.js getLocalVoiceHistory).

  // ── Отсечка сессии СНЯТА (решение владельца 2026-08-14) ──────────────────
  //
  // Здесь жила read-side отсечка: заход на видео считался началом нового
  // урока, и всё, написанное до него, пряталось от модели (в хранилище
  // оставаясь целым). Вместе с ней жил потолок в 20 реплик на подобранный
  // урок (`LESSON_REPLAY_TURNS` в content.js — тоже снят).
  //
  // Обе сняты. Единица учёта — ЧАТ, он живёт неделями и человек видит его на
  // экране целиком; учитель обязан видеть ровно то же. Своего потолка размера
  // мы не вводим: границу назначает окно модели, и упор в неё показывается
  // человеком читаемым сообщением (см. LEX_ERR_CONTEXT_OVERFLOW).
  //
  // Что от механизма ОСТАЛОСЬ и почему. Читать ленту «как есть» нельзя:
  // сидов в треде может оказаться два (`[Video transcript]` у видео и
  // `[Attached page]` у прикреплённой страницы), а до модели должен доехать
  // ровно один и первым. Раньше это делала та же функция, что и отсечку, —
  // теперь за это отвечает `chatVisibleTurns` ниже, и только за это.

  // ── Служебный первый ход («сид контекста») — КАНОН ────────────────────────
  //
  // Сид — это материал, который принёс ученик, а не его реплика: он не рисуется
  // пузырём, не считается настоящим ходом при синхронизации с аккаунтом, всегда
  // стоит первым и переживает отсечку сессии. Видов ДВА, и оба обязаны
  // опознаваться одним предикатом:
  //   [Video transcript] — субтитры видео (currentTranscriptSeedText);
  //   [Attached page]    — снимок прикреплённой страницы (page-context.js).
  //
  // Префиксы — стабильный контракт, а не деталь: тот же список продублирован
  // там, где shared.js не грузится, — video-threads.js (SEED_PREFIXES, порядок
  // реплик), chat-history-server.js (_CH_SEED_PREFIXES, облако) и
  // text-call-io-log.js (SEED_PREFIX_RE, вьюер лога). Правишь здесь — правь все
  // четыре: расхождение проявляется не ошибкой, а дампом страницы в ленте.
  const CONTEXT_SEED_PREFIXES = ['[Video transcript]', '[Attached page]'];

  // Сид ЛЮБОГО вида. Это тот предикат, который нужен почти везде.
  function isContextSeedTurn(t) {
    if (!t || t.role !== 'user' || typeof t.content !== 'string') return false;
    for (const p of CONTEXT_SEED_PREFIXES) if (t.content.startsWith(p)) return true;
    return false;
  }

  // Сид ИМЕННО субтитров. Отдельный предикат нужен ровно там, где транскрипт
  // переписывается свежим (голосовой путь, refreshTranscriptSeedInThread):
  // подменять снимок страницы транскриптом текущего видео нельзя — это и есть
  // «текущая страница подмешалась в чужой разговор».
  function isTranscriptSeedTurn(t) {
    return !!(t && t.role === 'user' && typeof t.content === 'string'
      && t.content.startsWith('[Video transcript]'));
  }

  // Сид снимка страницы. Разговор с таким сидом привязан к СВОЕЙ странице —
  // ни живые субтитры текущей вкладки, ни её текст к нему не подмешиваются.
  function isPageSeedTurn(t) {
    return !!(t && t.role === 'user' && typeof t.content === 'string'
      && t.content.startsWith('[Attached page]'));
  }

  // Лента, как её видит модель: ВСЕ реплики треда. Ничего не прячет и не режет —
  // сколько реплик в треде, столько и уходит. Хранилище не трогает, возвращает
  // свежий массив.
  //
  // МАТЕРИАЛА ЗДЕСЬ БОЛЬШЕ НЕТ. Раньше функция выносила скрытую реплику с
  // материалом вперёд и оставляла ровно одну; теперь материал вклеивает сервер
  // (llm-proxy, resolveMaterial), и всё, что осталось от прежнего механизма на
  // устройстве, — старые скрытые реплики в уже лежащих тредах. Они
  // ВЫБРАСЫВАЮТСЯ: иначе беседа, начатая до этой правки, уехала бы к учителю с
  // материалом дважды — своим старым и серверным свежим. Из хранилища их
  // вычищает разовая уборка (video-threads.js purgeContextSeeds), но
  // рассчитывать на неё здесь нельзя: тред мог приехать раньше уборки.
  function chatVisibleTurns(allTurns) {
    const turns = Array.isArray(allTurns) ? allTurns : [];
    return turns.filter((t) => t && !isContextSeedTurn(t));
  }

  function setVideoIdProvider(fn) {
    if (typeof fn !== 'function') return;
    getCurrentVideoIdHook = fn;
    LexChatModelPicker.setVideoIdProvider(fn);
  }

  // Multi-lesson per video (see currentThreadKey above): content.js registers
  // the active-lesson key provider + the lazy mint hook at bootstrap, right
  // after setVideoIdProvider. NOT forwarded to LexChatModelPicker — per-video
  // model memory deliberately stays keyed by the bare video id.
  function setThreadKeyProvider(fn) {
    if (typeof fn !== 'function') return;
    getThreadKeyHook = fn;
  }

  function setEnsureThreadKeyHook(fn) {
    if (typeof fn !== 'function') return;
    ensureThreadKeyHook = fn;
  }

  // Беседа, открытая в маленьком окне Lex (standalone-chat.js регистрирует
  // её ключ). Живая служебная плашка встаёт в то окно, где открыта беседа, в
  // чей счёт работа: маленькое окно — по этому ключу, лента видеорежима — по
  // currentThreadKey(). Без него плашка диктовки из маленького окна жила только
  // в памяти и появлялась в окне лишь после перерисовки ленты.
  let getFloatThreadKeyHook = null;
  function setFloatThreadKeyProvider(fn) {
    if (typeof fn !== 'function') return;
    getFloatThreadKeyHook = fn;
  }
  function floatThreadKey() {
    try {
      return (typeof getFloatThreadKeyHook === 'function') ? (getFloatThreadKeyHook() || null) : null;
    } catch (_) { return null; }
  }

  // Лента окна по его СОБСТВЕННОМУ имени (data-surface-id), а не по общей
  // метке .ytvocab-explain-panel: её носят все окна чата сразу (у видео,
  // маленькое окно Lex, произношение, слово), и querySelector по ней отдаёт
  // первое в DOM — маленькое окно, заведённое раньше окна у видео, забирало
  // себе чужую запись. Два окна с одним именем — поломка страницы: на
  // дев-сборке падаем, а не выбираем наугад.
  function surfaceHistoryEl(surfaceId) {
    const roots = document.querySelectorAll('.ytvocab-chat-surface[data-surface-id="' + surfaceId + '"]');
    if (roots.length > 1 && isDevBuild()) {
      throw new Error('[lex] ' + roots.length + ' chat windows named "' + surfaceId + '" — expected one');
    }
    return roots.length ? roots[0].querySelector('.ytvocab-chat-history') : null;
  }

  // Куда встаёт живая служебная запись беседы chatKey: маленькое окно Lex,
  // если оно видно и в нём эта беседа, иначе лента у видео — если там
  // открыта она же (или беседы ещё нет). Иначе null: запись живёт в памяти.
  //
  // TODO: имён здесь знают ровно два — 'standalone' и 'shorts-main'. Беседу,
  // открытую в окне произношения или в окне по слову, эта функция не находит
  // ни по одному из них и отдаёт null: деньги за неё спишутся, а служебная
  // запись (в том числе красная строка «цена не показана») не нарисуется
  // нигде. Число общего расхода это не задевает — оно считается счётчиком.
  // Чинить вместе с тем, как окно беседы вообще называет себя служебным
  // записям: список имён здесь — следствие, а не причина.
  function serviceTargetHistoryEl(chatKey) {
    const floatHist = surfaceHistoryEl('standalone');
    if (floatHist && floatHist.getClientRects().length && chatKey && floatThreadKey() === chatKey) return floatHist;
    const shownKey = currentThreadKey();
    return (!shownKey || !chatKey || shownKey === chatKey) ? surfaceHistoryEl('shorts-main') : null;
  }

  // chat-model-picker.js (LexChatModelPicker) — model-id resolution and
  // selection-state primitives, extracted as wave 2 of the chat-settings
  // decomposition. The module is loaded before shared.js; its functions are
  // re-bound here as bare names so the call sites below read unchanged. The
  // stateful model-BAR wiring (initModelsBar, applyActiveModelToBar, …) is
  // deliberately NOT extracted — it mutates IIFE state used file-wide.
  const {
    getActiveModelId, setActiveModelId, clearActiveModelId,
    getLastUsedModelId, getModelIdForVideo, resolveActiveModelId,
    buildSyntheticModelId, parseSyntheticModelId, providerOfModelId,
    getRowApiModel, setRowApiModel, getApiModelEffort, setApiModelEffort,
    providerOfVoiceModelId, resolveVoiceModelApi, isNativeAudioVoiceModel,
    getActiveVoiceModelId, setVoiceModelButtonsDisabled,
  } = LexChatModelPicker;

  // chat-knobs.js (LexChatKnobs) — stateless knob data + logic, extracted
  // alongside chat-model-picker.js. Loaded before shared.js; re-bound here
  // as bare names. The stateful knob-panel wiring (applyKnobsToPanel,
  // initKnobsBar, refreshVoiceOptions, pushVoiceKnobsToActiveSession) stays
  // in this file.
  const {
    getChatKnobs, setKnob, knobSupports,
    buildOpenAIRealtimeAudioConfig,
    KNOB_DEFAULTS,
  } = LexChatKnobs;

  // chat-prompts.js (LexChatPrompts) — stateless prompt-slot accessors.
  // The prompt EDITOR (applyActivePromptToBar, initPromptBar,
  // initPromptEditor, open/save/cancelPromptEditor) is stateful DOM wiring
  // and stays in this file.
  const {
    getActiveWordClickPrompt, getActiveChatPromptId, getChatPromptText,
  } = LexChatPrompts;

  // Teacher-stream state (1.3.2.b.3.2). Independent from the word/chat
  // 1.5.10: teacher-stream state removed. The model is no longer asked for
  // an intro summary; chat opens silent and the model gets transcript
  // context lazily on the user's first action.

  // Prompt editor state — shared across the one open card (popup OR persistent
  // Shorts panel, never both simultaneously). Null when not editing.
  // Two independent 2-slot prompt groups, each with its own active id.
  // The pencil editor exposes all six slots as tabs; bar buttons expose
  // them as three groups (chat/voice/transcription) with one active per group.
  let editingDraft = null;   // { chatB1: {name,text}, chatB2, voice1, voice2, transcription1, transcription2 }
  let editingTab = null;     // any one of the six ids above
  const CHAT_PROMPT_IDS  = ['chatB1', 'chatB2'];
  const VOICE_PROMPT_IDS = ['voice1', 'voice2'];
  // Out-of-band transcription prompt slots. Read by background.js
  // getActiveTranscriptionPrompt() and shipped to OpenAI Realtime as the
  // `instructions` field on every OOB response.create. Bar/editor are
  // wired in this file alongside the chat/voice prompt UIs.
  const TRANSCRIPTION_PROMPT_IDS = ['transcription1', 'transcription2'];
  // 1.5.57: word-click popup prompt slots. Drive the standalone popup
  // that opens when the user clicks a word in the subtitles (separate
  // from the chat panel). Stored under wordClickPrompts /
  // activeWordClickPromptId; bar + editor wired alongside the others.
  const WORD_CLICK_PROMPT_IDS = ['wordClick1', 'wordClick2'];
  const ALL_PROMPT_IDS   = [...CHAT_PROMPT_IDS, ...VOICE_PROMPT_IDS, ...TRANSCRIPTION_PROMPT_IDS, ...WORD_CLICK_PROMPT_IDS];
  const DEFAULT_CHAT_PROMPT_NAMES  = { chatB1: 'Чат 1',   chatB2: 'Чат 2'   };
  const DEFAULT_VOICE_PROMPT_NAMES = { voice1: 'Voice 1', voice2: 'Voice 2' };
  const DEFAULT_TRANSCRIPTION_PROMPT_NAMES = { transcription1: 'Verbatim', transcription2: 'Custom' };
  const DEFAULT_WORD_CLICK_PROMPT_NAMES = { wordClick1: 'Chunk', wordClick2: 'Слово' };
  const ALL_DEFAULT_PROMPT_NAMES = {
    ...DEFAULT_CHAT_PROMPT_NAMES,
    ...DEFAULT_VOICE_PROMPT_NAMES,
    ...DEFAULT_TRANSCRIPTION_PROMPT_NAMES,
    ...DEFAULT_WORD_CLICK_PROMPT_NAMES,
  };

  // Models bar state. No persistent default — currentModelId starts null on
  // every video. Set only after the user clicks a model button. Persisted in
  // chrome.storage.session (cleared on extension reload / browser restart)
  // and additionally cleared on yt-navigate-finish so each video opens
  // pristine. See setActiveModelId / handleNavReset.
  let currentModelId = null;
  let isStreaming = false;
  // Telemetry grouping: one word click = one DB record with N modelCalls.
  // Null after a fresh handleWordClick; set from STREAM_DONE/STREAM_ERROR so
  // follow-up model buttons re-use the same record.
  let currentClickId = null;

  // Per-card response cache (step 4d). Key is `${modelId}::${promptId}` —
  // re-clicking the same model+prompt pair within one card session shows the
  // stored answer instantly without a new API call. lastModelByPrompt tracks
  // which model was last used under each prompt, so switching prompts can
  // restore the right model selection. Both maps + the actual-model snapshot
  // are cleared in handleWordClick and closePopup.
  // Cache entries (chat MVP):
  //   { messages: [{role:'user'|'assistant', content}, …],
  //     systemPromptSnapshot: <string>,   // active prompt text at first answer
  //     actualModel?: <string>,
  //     error?: <string> }
  // For first-click EXPLAIN_WORD the cache is seeded in STREAM_DONE with two
  // messages — the canonical "Word: …\nContext: …" user message reconstructed
  // here on the client (matching background.js exactly) and the assistant
  // reply. Chat follow-ups (Etap 5) append further user/assistant pairs.
  const responseCache = new Map();
  const lastModelByPrompt = new Map();
  let lastSeenActualModel = null;
  // OpenAI Responses API server-side conversation id from the latest stream.
  // Captured in the STREAM_RESPONSE_ID listener and persisted on the
  // responseCache entry in STREAM_DONE so the next chat-turn on the same
  // (modelId, promptId) can chain via previous_response_id. null for any
  // non-Responses path (Chat Completions, Anthropic, Gemini).
  let lastSeenResponseId = null;
  // Snapshot of activePromptId at the moment a request is sent — used to
  // build the cache key in STREAM_DONE/STREAM_ERROR even if the user has
  // since switched to a different prompt tab.
  let currentPromptIdSnapshot = null;
  // Snapshot of the active system prompt's text at request-send time. Reused
  // by every chat-turn within the same card session so editing the prompt
  // mid-conversation doesn't change tone partway through.
  let currentSystemPromptSnapshot = '';
  // DOM ref to the assistant bubble currently receiving STREAM_CHUNKs, or
  // null when no stream is in flight. Wiped in closePopup / handleWordClick.
  let currentAssistantBubble = null;

  // Mic-status badge auto-hide timer. The mic-status element (shared with
  // the voice session) is painted by showMicStatus / hideMicStatus below.
  // Voice dictation itself (recorder, transcription, paste) now lives in the
  // LexDictation module — see mainChatDictation.
  let micStatusHideTimer = null;
  // Mirror of background.js DEFAULT_API_KEY — used as fallback when the user
  // hasn't set their own key in chrome.storage.local. Shared between the mic
  // (transcription) and voice (Realtime API) features. Keep in sync until a
  // shared settings module lands.
  // Removed from the client 2026-08-06 together with the provider TTS keys:
  // the etalon path was the last live consumer here. Everything else that
  // still calls getOpenAIKey is either proxied (dictation goes through
  // openai-asr, chat through llm-proxy, live voice through ephemeral tokens)
  // or explicitly deprecated. A user-supplied key in chrome.storage.local
  // still works, so a dev can put one back without editing source.
  const OPENAI_API_KEY_FALLBACK = null;

  // ── Provider TTS is OFF ────────────────────────────────────────────────
  // Word audio is produced by the system voice (speakEtalonViaSystem, below).
  // The provider paths — Gemini TTS / Gemini Live / OpenAI TTS / OpenAI
  // Realtime / ElevenLabs — are kept on purpose: the owner intends to come
  // back to them. What they no longer have is a key. Every provider key that
  // fed them was removed from the client and now lives in Supabase secrets
  // (ELEVENLABS_API_KEY, OPENAI_API_KEY, GOOGLE_API_KEY), where a future
  // server-side revival will read it.
  //
  // Each provider entry point refuses up front with this reason instead of
  // failing somewhere deep in a fetch with a 401 — a switched-off path must
  // say so, not die quietly.
  const PROVIDER_TTS_OFF_REASON = 'provider TTS is switched off — its keys moved to Supabase secrets (server-side). Word audio now uses the system voice.';
  function providerTtsOff(engineLabel) {
    const err = new Error(`[${engineLabel}] ${PROVIDER_TTS_OFF_REASON}`);
    err.code = 'PROVIDER_TTS_OFF';
    console.warn('[lex-speech]', err.message);
    return err;
  }

  // ── Client-side provider keys were removed ─────────────────────────────
  // The hardcoded fallbacks (OPENAI_API_KEY_FALLBACK, ELEVENLABS_API_KEY) are
  // null now; the Google one went with the direct Gemini paths (2026-09-29). Every live feature was already off them —
  // chat via llm-proxy, dictation via openai-asr, live voice via a server-minted
  // ephemeral token — so what is left reading them is deprecated code. If one of
  // those paths ever does run, it must say WHY it stopped and what would fix it,
  // not die with a bare 'No API key' or, worse, a "try again" that can never
  // succeed. Same contract as providerTtsOff above.
  const CLIENT_CRED_REMOVED_REASON = 'the hardcoded provider key was removed from the client (it lives in Supabase secrets now). This path is deprecated — live features go through the server. To run it anyway, put your own key in chrome.storage.local';
  function clientKeyRemoved(pathLabel, storageKey) {
    const err = new Error(`[${pathLabel}] ${CLIENT_CRED_REMOVED_REASON}.${storageKey ? ' Key: ' + storageKey + '.' : ''}`);
    err.code = 'CLIENT_KEY_REMOVED';
    console.error('[lex-keys]', err.message);
    return err;
  }

  // Removed from the client 2026-08-06: ElevenLabs key. See above.
  const ELEVENLABS_API_KEY = null;

  // --- Realtime session (voice + PTT, OpenAI Realtime over WebRTC) -------
  // Single state machine for both modes. sessionMode discriminates:
  //   'voice' — server VAD turn detection, idle-disconnect timer, no popup
  //   'ptt'   — manual commit, popup with the big round button, no idle timer
  // PTT-only behaviour (popup UI, mute remote receivers, manual commit) is
  // gated by `sessionMode === 'ptt'` inside helpers; voice path skips it.
  let sessionMode = null; // 'voice' | 'ptt' | null when no session
  let sessionPc = null;
  let sessionDc = null;
  let sessionLocalStream = null;
  let sessionAudioEl = null;
  let sessionActive = false;
  let sessionConnecting = false;
  let sessionIdleTimer = null;
  // 1.5.12: client-side auto-disconnect duration (seconds), snapshotted from
  // the voiceIdleDisconnectSec knob on session start. null = timer disabled
  // (knob empty or < 5). Mid-session knob change updates this via
  // setSessionIdleDisconnectSec → resetIdleTimer.
  let sessionIdleDisconnectSec = null;
  let sessionMaxDurationTimer = null;
  let sessionRemoteReceivers = [];   // populated for PTT mute path
  // Transcript buffer — finalized user/assistant turns from the realtime
  // session, flushed into the per-video conversation thread on close
  // (clean stop or disconnect). Items shape: {role, text, item_id}.
  let sessionTranscriptBuffer = [];
  // videoId snapshot taken when the session opens. flushTranscriptBuffer
  // uses THIS, not getCurrentVideoIdHook() — at the moment of flush
  // location.href may have already moved on (e.g. yt-navigate-finish on
  // a Shorts swipe fires before stopSession), and we must persist the
  // transcripts into the thread of the video the user was actually
  // talking about.
  let sessionVideoId = null;
  // Word-click mirror dedup. STREAM_DONE pipes a finished word-click pair
  // (user + assistant) into the realtime session via dc.send so the spoken
  // model gets the same context. The server-side conversation thread,
  // however, ALREADY contains those turns from the text-API path. We must
  // not let mirrored items flow back into sessionTranscriptBuffer when the
  // session closes — that would double-write them. The counter tracks how
  // many `conversation.item.create` we issued whose server-assigned ids
  // should be marked "do-not-buffer".
  let mirrorAcksPending = 0;
  // Last apiModel string echoed by the OpenAI Realtime server in response.done
  // (response.model). Used to put a byline under each voice assistant bubble,
  // matching the text-mode behaviour. Null until the first response.done lands.
  let lastSeenRealtimeModel = null;
  const mirroredItemIds = new Set();
  // PTT-only UI state (popup with the big speak/cancel button):
  let pttButtonState = 'ready'; // 'ready' | 'speaking'
  // v1.5.253: inline pill replaced the modal popup.
  // v1.5.257: pill is now shared across all three voice controls — PTT,
  // live voice, dictation. modePillMode picks the variant (drives the
  // action button visibility + close handler + EQ source picker).
  // .ytvocab-chat-mode-slot host on mount, equalizer subsystem below.
  let modePillEl = null;
  let modePillMode = null;             // 'ptt' | 'voice' | 'dictation' | null
  let modePillDictationStream = null;  // MediaStream — set by mainChatDictation onStreamReady
  let modePillTranscribing = false;    // dictation only — true between Send click and onPasted
  let modePillBars = null;             // NodeList of 12 .ytvocab-chat-mode-pill-eq-bar
  let modePillActionBtn = null;        // .ytvocab-chat-mode-pill-action (send|stop)
  // Two analysers: one for mic (lives on mic ctx) and one for Gemini's 24kHz
  // playback ctx — AnalyserNode must share a context with its source nodes,
  // and the two ctxs differ in sample rate. RAF reads from the "active" one,
  // which swaps when the pill state changes (listening ↔ speaking).
  let modePillAnalyser = null;         // primary — mic taps + OpenAI remote-track taps
  let modePillAnalyserCtx = null;
  let modePillAnalyserCtxOwned = false;
  let modePillActiveAnalyser = null;   // RAF reads from this — points to one of the two
  let modePillRafId = null;
  let modePillUserSource = null;
  let modePillModelSource = null;
  let modePillSpeechDetected = false;    // latch — enables send-action once mic energy crosses threshold

  // 1.5.13: time-to-first-audio per turn (OpenAI Realtime).
  //   userCommittedAt — performance.now() set on input_audio_buffer.committed.
  //   ttfAudioMs      — captured on output_audio_buffer.started (first audio
  //                     packet leaving the server). Consumed by finalizeBubble.
  let realtimeUserCommittedAt = null;
  let realtimePendingTtfAudioMs = null;

  // 1.5.23/1.5.24/1.5.25: cost-pill plumbing for OpenAI Realtime.
  //
  // Event order per OpenAI docs (verified live):
  //   ... response.audio_transcript.done   → finalizeBubble (assistant)
  //   ... response.output_item.done
  //   ... response.done                    → usage lives here
  //
  // 1.5.23 attached pills inside finalizeBubble — wrong, response.done was
  // last and usage was still null at finalize time. 1.5.24 moved the work
  // to the response.done branch but stashed the assistant bubble inside a
  // .then(getActiveVoiceModelId)() — the next ws-event (response.done
  // itself) was firing BEFORE the microtask ran, so the bubble slot was
  // still null when response.done read it. 1.5.25: stash the bubble
  // SYNCHRONOUSLY (no .then), and resolve the apiModel asynchronously
  // inside response.done's own getActiveVoiceModelId().then.
  let realtimePendingUsage = null;

  // 1.5.41: per-turn telemetry state for the Supabase calls mirror.
  // These are independent of the existing TTFAudio / cost-pill plumbing —
  // we don't want to fight that code's reset semantics. Reset slots run
  // at every fresh turn boundary; snapshot slots run once per session.
  let voiceTurnIndex = 0;
  let voiceTurnStartedAt = null;       // performance.now() on first commit/audio of turn
  let voiceTurnTtfAudioMs = null;      // first output_audio_buffer.started − voiceTurnStartedAt
  let voiceTurnUserText = '';          // last input_audio_transcription.completed transcript (or OOB transcript when transcriptionModeSnapshot==='out_of_band')
  let voiceTurnAssistantText = '';     // last response.output_audio_transcript.done transcript
  let voiceInstructionsSnapshot = '';  // exact instructions sent on session.config
  let voiceModelIdSnapshot = null;     // 'gpt-realtime' / 'gpt-realtime-mini' / etc.
  let voiceMaxResponseTokensSnapshot = null;
  let voiceEffortSnapshot = null;      // Gemini Live thinkingLevel; null for OpenAI Realtime
  let realtimePendingAssistantBubble = null;

  // Out-of-band transcription state (in-flight on each turn). When the
  // user is on out_of_band mode, every input_audio_buffer.committed kicks
  // off a parallel response.create with conversation:'none' that asks
  // the same Realtime model to transcribe the user's last speech turn
  // verbatim. The text comes back via response.output_text.delta /
  // .done events, distinguished from the main speech-to-speech response
  // by metadata.purpose='lex_oob_transcription' (and tracked by the
  // response_id captured on response.created).
  let transcriptionModeSnapshot = 'mini_transcribe'; // 'mini_transcribe' | 'out_of_band'
  let transcriptionPromptIdSnapshot = null;          // slot id e.g. 'transcription1'
  let transcriptionPromptTextSnapshot = '';          // verbatim prompt text sent to OOB
  let oobTranscriptionUserItemId = null;             // captured from conversation.item.added (role=user, status=completed)
  let oobTranscriptionResponseId = null;             // captured from response.created with metadata.purpose
  let oobTranscriptionTextBuffer = '';               // accumulator for response.output_text.delta
  let oobTranscriptionStartedAt = null;              // performance.now() when we sent response.create
  let oobTranscriptionFirstDeltaAt = null;           // first delta time → ttft
  // Race-defer: in out_of_band mode the main speech-to-speech
  // response.done can fire BEFORE the OOB response.done. If we ship
  // RECORD_VOICE_CALL on main-done with the current empty
  // voiceTurnUserText, the OOB transcript would arrive too late to
  // populate input_text on the right voice-row, and would bleed into
  // the next turn instead. Workaround: when main-done lands in OOB
  // mode and OOB hasn't completed yet, stash the fully-computed
  // payload here and let the OOB-done branch fire it (with the freshly
  // resolved input_text). Watchdog below catches the case where OOB
  // never completes (server error, ws close mid-flight).
  let pendingMainVoiceCallPayload = null;
  let pendingMainVoiceCallTimer = null;


  // item_id → { bubble: <div>, role: 'user'|'assistant', text: <string> }
  // One entry per in-flight transcription. Created on the first delta for a
  // new item_id, dropped on .completed / .done / .truncated. Shared between
  // voice and PTT modes — only one session runs at a time, so no key collision.
  const itemBubbles = new Map();
  // Voice / Realtime model maps — id → apiModel and id → provider. Derived
  // from the model registry (model-registry.js); add a voice model there.
  const VOICE_MODEL_API = LexModelRegistry.voiceModelApi;
  const VOICE_MODEL_PROVIDER = LexModelRegistry.voiceModelProvider;
  const DEFAULT_VOICE_MODEL_ID = LexModelRegistry.defaultVoiceModel;
  const VOICE_MSG_LISTENING = 'Голос включён, говорите';
  const VOICE_MSG_SPEAKING = 'Модель отвечает...';
  const VOICE_MSG_CONNECTING = 'Подключение...';
  const VOICE_MSG_CONNECT_FAIL = 'Не удалось подключиться. Попробуйте ещё раз.';
  const VOICE_MSG_IDLE_DISCONNECT = 'Сессия закрыта по таймауту тишины';
  const VOICE_MSG_MAX_DURATION = 'Сессия закрыта: лимит 5 минут';
  const VOICE_MAX_DURATION_MS = 300000;
  const PTT_MSG_CONNECTING = 'Подключение...';
  const PTT_MSG_CONNECT_FAIL = 'Не удалось подключиться. Попробуйте ещё раз.';
  const PTT_MSG_MAX_DURATION = 'Сессия закрыта: лимит 5 минут';
  // v1.5.253: SVG-icons for the pill's right-side action button. Send (arrow
  // up) is the speak-then-commit affordance; stop (square in circle) is the
  // barge-in affordance while the model is responding.
  const PTT_PILL_SEND_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>';
  const PTT_PILL_STOP_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="7" width="10" height="10" rx="1"/></svg>';
  const PTT_MAX_DURATION_MS = 300000;
  const MIC_STATUS_HIDE_MS = 5000;

  // Check enabled state from storage
  if (typeof chrome !== 'undefined' && chrome.storage) {
    chrome.storage.local.get(['enabled'], (result) => {
      isEnabled = result.enabled !== false;
    });
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.enabled) {
        isEnabled = changes.enabled.newValue !== false;
      }
    });
  }

  function setTag(tag) {
    TAG = tag;
  }

  function setSubtitles(subs) {
    subtitles = subs;
  }

  function getSubtitles() {
    return subtitles;
  }

  // --- HTML escaping ---
  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }


  // R2: Lex is Shorts-only; the persistent explain panel is the only popup
  // surface. isExplainPanel always returns true — kept as a stub so existing
  // callsites (markdown rendering, voice/PTT bubbles, etc.) continue to
  // work without touching their conditionals.
  function isExplainPanel() {
    return true;
  }

  // --- Popup ---

  function closePopup() {
    if (!activePopup) return;
    // Close card → always abandon any in-progress prompt editor and drop the
    // per-card response cache (no cross-session leakage).
    resetEditorDOM(activePopup);
    editingDraft = null;
    editingTab = null;
    responseCache.clear();
    lastModelByPrompt.clear();
    lastSeenActualModel = null;
    lastSeenResponseId = null;
    currentPromptIdSnapshot = null;
    currentSystemPromptSnapshot = '';
    currentAssistantBubble = null;
    stopTyping();
    // 1.5.8: clear "last clicked word" so a model switch after panel
    // close doesn't re-trigger word-flow on a stale word.
    currentPopupWord = null;
    currentPopupContext = '';
    currentPopupVideoTitle = '';
    currentPopupVideoUrl = '';
    // R2 Shorts-only: activePopup is always the persistent explain panel.
    // Don't remove from DOM — clear content and restore the placeholder.
    // Title text "Lex" is hard-coded into the panel HTML and stays put
    // — clearing it on closePopup caused visible flicker on every open.
    const body = activePopup.querySelector('.ytvocab-chat-history');
    if (body) {
      body.innerHTML = '';
      body.classList.remove('ytvocab-popup-error');
      const placeholder = activePopup.dataset.placeholder;
      if (placeholder) {
        const ph = document.createElement('div');
        ph.className = 'ytvocab-popup-placeholder';
        ph.textContent = placeholder;
        body.appendChild(ph);
      }
    }
    // 1.5.10 fix: reset textarea content but DO NOT disable. New flow has
    // chat-input always available — disabled would persist across re-open
    // until the next createPopup, breaking the open-by-default behaviour.
    const ta = activePopup.querySelector('.ytvocab-chat-textarea');
    if (ta) {
      ta.value = '';
      ta.style.height = '';
    }
    activePopup = null;
  }

  // Ensure main is visible and editor is hidden. Called on close / new click
  // to guarantee a fresh card never opens stuck in edit mode.
  function resetEditorDOM(container) {
    if (!container) return;
    const main = container.querySelector('.ytvocab-popup-main');
    const editor = container.querySelector('.ytvocab-popup-editor');
    if (main) main.hidden = false;
    if (editor) editor.hidden = true;
    delete container.dataset.editing;
  }

  // R2: Lex is Shorts-only. Popup is the persistent explain panel
  // (window.__lexExplainPanel) created by content.js when the Shorts pipeline
  // mounts. createPopup reuses that single panel — content reset, header
  // updated, returns the panel. If the panel hasn't been registered yet
  // (e.g. caller invoked before mount), returns null.
  function createPopup(word) {
    closePopup();
    currentPopupWord = word;

    const persistent = window.__lexExplainPanel || null;
    if (!persistent || !document.body.contains(persistent)) {
      console.error('[lex] createPopup: persistent panel not registered');
      return null;
    }

    // Un-hide if user previously dismissed it with X.
    if (persistent.dataset.hidden === '1') {
      delete persistent.dataset.hidden;
      persistent.style.display = '';
      if (typeof persistent.__lexRefresh === 'function') {
        persistent.__lexRefresh();
      }
    }
    // Abandon any unsaved edit state when a new word is clicked.
    editingDraft = null;
    editingTab = null;
    resetEditorDOM(persistent);
    // Header title is locked to "Lex" (hard-coded in the panel HTML).
    // Word-click-as-title was a previous-iteration UX where the clicked
    // word served as the card heading — Shorts panel doesn't do that
    // anymore; it's a single persistent surface. Leave the static text
    // alone to avoid flicker.
    const body = persistent.querySelector('.ytvocab-chat-history');
    if (body) {
      body.innerHTML = '';
      body.classList.remove('ytvocab-popup-error');
    }
    applyActivePromptToBar(persistent);
    applyActiveModelToBar(persistent);
    activePopup = persistent;
    // Welcome / fresh-card mount: surface the hint bubble + lock textarea
    // when no model is selected yet. After the user picks one, the click
    // handler removes the hint and unlock follows from STREAM_DONE.
    refreshPanelChromeForSelection();
    return persistent;
  }

  // Stream callback: every STREAM_CHUNK lands here. We still mirror the full
  // verbatim text into streamedText (cache, telemetry and cost callers all
  // expect this), but the bubble DOM is written from typingTick at a steady
  // ~80 chars/sec instead of immediately. The bubble itself is created in
  // beginAssistantBubble BEFORE the request is sent, so typingTick always
  // has a target.
  function appendToPopupBody(text) {
    if (!activePopup) return;
    if (!text) return;
    streamedText += text;
    typingBuffer += text;
    startTypingLoopIfIdle();
  }

  // Idempotent — calling while the loop is already running is a no-op.
  function startTypingLoopIfIdle() {
    if (typingRafId !== null) return;
    if (typeof requestAnimationFrame !== 'function') {
      // Fallback for non-DOM environments — drain synchronously.
      drainTypingBufferSync();
      return;
    }
    typingLastFrameMs = null;
    typingCharBudget = 0;
    typingRafId = requestAnimationFrame(typingTick);
  }

  // Per-frame: top up the character budget from real elapsed time, write up
  // to TYPING_MAX_CHARS_PER_FRAME characters into the bubble, autoscroll
  // once per frame. When the buffer empties we either fire a pending flush
  // callback (STREAM_DONE / STREAM_ERROR's finalize block) or stop the loop
  // until the next appendToPopupBody wakes it.
  function typingTick(nowMs) {
    typingRafId = null;
    if (typingLastFrameMs === null) typingLastFrameMs = nowMs;
    const dtMs = nowMs - typingLastFrameMs;
    typingLastFrameMs = nowMs;
    typingCharBudget += (dtMs / 1000) * TYPING_CHARS_PER_SEC;

    let stepN = Math.floor(typingCharBudget);
    if (stepN > TYPING_MAX_CHARS_PER_FRAME) stepN = TYPING_MAX_CHARS_PER_FRAME;
    if (stepN > 0) {
      typingCharBudget -= stepN;
      if (typingBuffer.length > 0 && currentAssistantBubble) {
        const portion = typingBuffer.slice(0, stepN);
        typingBuffer = typingBuffer.slice(stepN);
        // Visible text = full streamedText minus whatever is still queued.
        const visibleSoFar = streamedText.slice(0, streamedText.length - typingBuffer.length);
        // The visible prefix is drawn again on every tick, as a text still coming (lex-markdown.js mends its last
        // line: «**bol» is bold at once, the caret stands at its end).
        setBubbleMarkdown(currentAssistantBubble, visibleSoFar, { streaming: true });
      } else if (typingBuffer.length > 0) {
        // No bubble target (closed mid-stream): drop the queue silently.
        typingBuffer = '';
      }
    }

    if (typingBuffer.length === 0) {
      typingCharBudget = 0;
      typingLastFrameMs = null;
      const cb = typingFlushCallback;
      typingFlushCallback = null;
      if (cb) {
        try { cb(); } catch (err) { console.error('[lex-typing] flush callback failed:', err); }
      }
      return; // loop stops; restarts on next appendToPopupBody / flushTypingAndThen
    }
    typingRafId = requestAnimationFrame(typingTick);
  }

  // Run `callback` after the typing buffer drains. If it's already empty,
  // run synchronously to preserve event ordering for the common case
  // (cached / very short answers).
  function flushTypingAndThen(callback) {
    if (typingBuffer.length === 0 && typingRafId === null) {
      try { callback(); } catch (err) { console.error('[lex-typing] flush callback failed:', err); }
      return;
    }
    typingFlushCallback = callback;
    startTypingLoopIfIdle();
  }

  // Reset point for a new turn or a closed panel. Cancels the loop and
  // wipes the queue (the in-flight callback, if any, is forgotten — its
  // caller is responsible for re-issuing the finalize step).
  function stopTyping() {
    if (typingRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(typingRafId);
      typingRafId = null;
    }
    typingBuffer = '';
    typingCharBudget = 0;
    typingLastFrameMs = null;
    typingFlushCallback = null;
  }

  // Last-resort path used when requestAnimationFrame isn't available.
  function drainTypingBufferSync() {
    if (typingBuffer.length > 0 && currentAssistantBubble) {
      // 1.5.49: mirror the rAF-tick path — render markdown so the sync
      // fallback doesn't regress to raw `**`/`` ` ``.
      setBubbleMarkdown(currentAssistantBubble, streamedText);
    }
    typingBuffer = '';
    const cb = typingFlushCallback;
    typingFlushCallback = null;
    if (cb) {
      try { cb(); } catch (err) { console.error('[lex-typing] flush callback failed:', err); }
    }
  }

  // ----- Smooth-typing pipeline for voice teacher text ----------------------
  // Mirrors the chat-typing pipeline above. Caller hands in (delta, bubble,
  // getFullText): delta goes into the queue, bubble is remembered as the
  // render target, getFullText is a closure that returns the verbatim full
  // assistant text accumulated so far on the provider side (entry.text for
  // OpenAI Realtime). Visible
  // text at any frame = getFullText() − voiceTypingBuffer.length. That way
  // we never have to copy the full text into our own state.
  function appendToVoiceTyping(text, bubble, getFullText) {
    if (!text) return;
    if (!bubble || typeof getFullText !== 'function') return;
    voiceTypingBuffer += text;
    voiceTypingTargetBubble = bubble;
    voiceTypingGetFullText = getFullText;
    startVoiceTypingLoopIfIdle();
  }

  function startVoiceTypingLoopIfIdle() {
    if (voiceTypingRafId !== null) return;
    if (typeof requestAnimationFrame !== 'function') {
      drainVoiceTypingBufferSync();
      return;
    }
    voiceTypingLastFrameMs = null;
    voiceTypingCharBudget = 0;
    voiceTypingRafId = requestAnimationFrame(voiceTypingTick);
  }

  function voiceTypingTick(nowMs) {
    voiceTypingRafId = null;
    if (voiceTypingLastFrameMs === null) voiceTypingLastFrameMs = nowMs;
    const dtMs = nowMs - voiceTypingLastFrameMs;
    voiceTypingLastFrameMs = nowMs;
    voiceTypingCharBudget += (dtMs / 1000) * VOICE_TYPING_CHARS_PER_SEC;

    let stepN = Math.floor(voiceTypingCharBudget);
    if (stepN > VOICE_TYPING_MAX_CHARS_PER_FRAME) stepN = VOICE_TYPING_MAX_CHARS_PER_FRAME;
    if (stepN > 0) {
      voiceTypingCharBudget -= stepN;
      if (voiceTypingBuffer.length > 0 && voiceTypingTargetBubble && voiceTypingGetFullText) {
        voiceTypingBuffer = voiceTypingBuffer.slice(stepN);
        const full = voiceTypingGetFullText() || '';
        const visibleSoFar = full.slice(0, full.length - voiceTypingBuffer.length);
        setBubbleContent(voiceTypingTargetBubble, visibleSoFar);
      } else if (voiceTypingBuffer.length > 0) {
        // Lost the bubble / getter mid-stream — drop the queue silently.
        voiceTypingBuffer = '';
      }
    }

    if (voiceTypingBuffer.length === 0) {
      voiceTypingCharBudget = 0;
      voiceTypingLastFrameMs = null;
      const cb = voiceTypingFlushCallback;
      voiceTypingFlushCallback = null;
      if (cb) {
        try { cb(); } catch (err) { console.error('[lex-voice-typing] flush callback failed:', err); }
      }
      return;
    }
    voiceTypingRafId = requestAnimationFrame(voiceTypingTick);
  }

  function flushVoiceTypingAndThen(callback) {
    if (voiceTypingBuffer.length === 0 && voiceTypingRafId === null) {
      try { callback(); } catch (err) { console.error('[lex-voice-typing] flush callback failed:', err); }
      return;
    }
    voiceTypingFlushCallback = callback;
    startVoiceTypingLoopIfIdle();
  }

  function stopVoiceTyping() {
    if (voiceTypingRafId !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(voiceTypingRafId);
      voiceTypingRafId = null;
    }
    voiceTypingBuffer = '';
    voiceTypingCharBudget = 0;
    voiceTypingLastFrameMs = null;
    voiceTypingFlushCallback = null;
    voiceTypingTargetBubble = null;
    voiceTypingGetFullText = null;
  }

  function drainVoiceTypingBufferSync() {
    if (voiceTypingBuffer.length > 0 && voiceTypingTargetBubble && voiceTypingGetFullText) {
      setBubbleContent(voiceTypingTargetBubble, voiceTypingGetFullText() || '');
    }
    voiceTypingBuffer = '';
    const cb = voiceTypingFlushCallback;
    voiceTypingFlushCallback = null;
    if (cb) {
      try { cb(); } catch (err) { console.error('[lex-voice-typing] flush callback failed:', err); }
    }
  }

  function getChatHistoryEl() {
    // 1.5.10 fix: self-heal activePopup from window.__lexExplainPanel so
    // voice transcript bubbles render even if a yt-navigate-finish or
    // similar path nulled activePopup between panel mount and the first
    // voice/chat event.
    if (!activePopup && typeof window !== 'undefined' && window.__lexExplainPanel) {
      activePopup = window.__lexExplainPanel;
    }
    return activePopup ? activePopup.querySelector('.ytvocab-chat-history') : null;
  }

  // Build a bubble DOM element. Plain text only — assistant bubbles are
  // upgraded to markdown HTML by finalizePopup / renderChatHistory after the
  // stream completes.
  function createChatBubble(role, content) {
    const div = document.createElement('div');
    div.className = `ytvocab-chat-msg ytvocab-chat-msg-${role}`;
    // Author prefix (first child) — visually hidden but captured by clipboard
    // when the user selects + copies. Makes it possible to paste a chat snippet and
    // see who said what without manual annotation.
    const author = document.createElement('span');
    author.className = 'ytvocab-chat-msg-author';
    author.textContent = role === 'user' ? 'User: ' : 'Lex: ';
    div.appendChild(author);
    if (content) div.appendChild(document.createTextNode(content));
    return div;
  }

  // Append a small byline under an assistant bubble showing the model that
  // actually generated the answer. Source of truth is the raw actualModel
  // string the provider's API echoed back (lastSeenActualModel for chat /
  // word-click, message.actualModel for teacher). Fallback to the registry
  // id only when the API didn't echo anything. Idempotent — re-calling
  // overwrites the existing byline. No fancy mapping: we surface what the
  // API said, verbatim.
  function applyModelByline(bubble, actualModel, fallbackModelId) {
    if (!bubble || !document.body.contains(bubble)) return;
    const label = (actualModel || fallbackModelId || '').toString().trim();
    if (!label) return;
    let byline = bubble.querySelector(':scope > .ytvocab-chat-msg-byline');
    if (!byline) {
      byline = document.createElement('div');
      byline.className = 'ytvocab-chat-msg-byline';
      bubble.appendChild(byline);
    }
    byline.textContent = label;
  }

  // Плашка времени рядом с подписью модели — на второстепенных поверхностях
  // (попап слова, легаси-лента). ОДНО число в обоих режимах:
  //   текст  — от ухода запроса до первого куска ответа;
  //   голос  — до первого звука (timing.ttfAudioMs).
  // Разностей по разным часам здесь нет: каждое число снято одними часами.
  // Подробная разбивка из пяти чисел живёт только в чипе основного чата.
  // Отрисовка — через общие timingPartNode/fmtTimingNum (см. ниже), объявлены
  // как function-декларации и потому доступны здесь по подъёму (hoisting).
  function applyTimingPill(bubble, timing) {
    if (!bubble || !document.body.contains(bubble) || !timing) return;
    let pill = bubble.querySelector(':scope > .ytvocab-chat-msg-timing');
    if (!pill) {
      pill = document.createElement('div');
      pill.className = 'ytvocab-chat-msg-timing';
      bubble.appendChild(pill);
    }
    let ms, tip;
    if (typeof timing.ttfAudioMs === 'number') {
      // Voice mode: one number — time-to-first-audio.
      ms = timing.ttfAudioMs;
      // Подсказка здесь обязательна, и не ради единообразия: отсчёт начинается
      // с «человек ЗАГОВОРИЛ», а не «договорил», и без этой строчки число
      // читается как скорость учителя, хотя внутри лежит и своя же фраза.
      tip = LXT('service.voiceAnswerTime');
    } else if (typeof timing.totalMs === 'number') {
      ms = timing.totalMs;
      tip = LXT('chat.timing.total');
    } else {
      pill.remove();
      return;
    }
    pill.replaceChildren(timingPartNode(fmtTimingNum(ms), tip));
  }

  // 1.5.16: cost pill mounted under the user bubble (input cost) AND the
  // assistant bubble (output cost). Background.js computes the dollar
  // amount via computeCost and ships it pre-formatted in STREAM_DONE.
  // null cost (apiModel missing from MODEL_PRICING) renders as '$?'.
  //
  // Display rounding (1.5.40+):
  //   - >= $0.01 → standard money format with two decimals (e.g. $1.25,
  //     $0.10, $0.05). Trailing zeros are preserved so prices read
  //     naturally as currency.
  //   - <  $0.01 → round to the first significant digit only (e.g.
  //     $0.00057475 → $0.0006, $0.000051 → $0.00005, $0.002868 → $0.003).
  //   - boundary case: sub-cent rounding that crosses 1¢ (e.g. 0.0095 →
  //     0.01) is promoted to the cents-format so we don't print "$0.009"
  //     next to other "$0.01"s.
  // Internal accounting is untouched — full-precision values stay in
  // memory and in IDB/Supabase; this only changes what's shown on screen.
  function formatCost(cost) {
    // Одно правило на все поверхности — lex-chat-money.js.
    if (window.LexChatMoney) return window.LexChatMoney.format(cost);
    if (typeof cost !== 'number' || !Number.isFinite(cost)) return '$?';
    return '$' + cost.toFixed(4);
  }
  // Единый блок «нет денег». Сервер (llm-proxy) отвечает 402 на ЛЮБОМ платном
  // пути — чат, голос, препроцесс субтитров, ASR, диктовка, — и человек должен
  // всюду видеть одно и то же: спокойную строку и кнопку пополнения рядом.
  // Раньше перевод 402 в человеческий текст жил только в четырёх текстовых
  // адаптерах, поэтому голос печатал в ленту сырое «OpenAI SDP broker failed:
  // balance depleted», а субтитры — «Preprocess API 402: {…}».
  //
  // Кнопка поднимает окно пополнения прямо здесь (topup-window.js): сумма и
  // обязательные согласия — в расширении, заказ у провайдера открывает SW
  // после нажатия. Раньше она слала LEX_OPEN_PAYMENT, и SW открывал вкладку
  // сайта с сессией внутри. Прежний текст до того отправлял к значку
  // расширения — тупик: клик по значку открывает тот же суперчат.
  // Сам блок строит общий модуль lex-billing-gate.js — он же строит его на
  // странице lex-me.club/app, чтобы надпись и кнопка не разъезжались между
  // двумя кодовыми деревьями. Здесь остаётся только вызов: имена классов,
  // текст и адрес кассы живут там.
  function createBillingGateElement(opts) {
    return window.LexBillingGate.createElement(opts);
  }

  // Единый признак «это отказ по деньгам» для строк, приходящих с той стороны
  // сообщения. Маркер LEX_BILLING_GATE ставит background.js на всех платных
  // путях; сырой текст сервера ('balance depleted' + stage) проверяем тоже —
  // на случай пути, который маркер ещё не проставляет.
  function isBillingGateError(raw) {
    return window.LexBillingGate.isGateError(raw);
  }

  // tip (необязательно) — { modelLabel, effort, timing: () => Node } для
  // подсказки к цене; тот же вид, что даёт pricePill (setCostTip).
  //
  // Кто сюда ходит: живой голосовой разговор в окне чата
  // (onAssistantTurnComplete в chat-surface.js) — цена ответа под пузырём
  // учителя, цена вопроса под пузырём человека. Поэтому деньги отсюда идут в
  // счётчик голоса. Появится другой вид траты — ему нужен свой вид в счётчике,
  // молча записывать его в голос нельзя.
  function applyCostPill(bubble, cost, tip) {
    if (!bubble || !document.body.contains(bubble)) return;
    let pill = bubble.querySelector(':scope > .ytvocab-chat-msg-cost');
    if (!pill) {
      pill = document.createElement('div');
      pill.className = 'ytvocab-chat-msg-cost';
      bubble.appendChild(pill);
    }
    // The EXACT number lives on the element; only the text is rounded.
    pill.textContent = formatCost(cost);
    if (Number.isFinite(cost)) pill.dataset.lexUsd = String(cost);
    else delete pill.dataset.lexUsd;   // '$?' — unknown price
    if (tip) setCostTip(pill, tip);
  }

  // Hook called by content.js on yt-navigate-finish (and on first mount):
  // drops the prior video's service-pill records and points at the new video.
  // Итог беседы вверху окна обнуляет само окно (clearPanel) — он про беседу.
  function notifyVideoChange(newVideoId) {
    if (lastTrackedVideoId && lastTrackedVideoId !== newVideoId) {
      delete servicePillsByVideoId[lastTrackedVideoId];
    }
    lastTrackedVideoId = newVideoId || null;
  }

  // Остаток на счету — для раздела аккаунта в настройках (getBalanceUsd);
  // content.js кормит его из LEX_ACCOUNT_STATE. К деньгам беседы не относится.
  let lexBalanceUsd = null;
  // Block 3: set the account balance — read by the settings-panel account
  // section (getBalanceUsd), fed by content.js from LEX_ACCOUNT_STATE. Does
  // NOT touch the input-row pill any more (that shows session spend again).
  function setBalanceUsd(v) {
    lexBalanceUsd = (typeof v === 'number' && Number.isFinite(v)) ? v : null;
  }
  function getBalanceUsd() { return lexBalanceUsd; }

  // Подсказка к итогу беседы: по строке на каждый вид трат с суммой больше
  // нуля. Строки и их порядок отдаёт общий разбор (LexChatMoney.breakdown) —
  // из итога, который посчитал сервер; здесь только подписи. Вид, которого
  // эта версия не знает, подписан своим именем.
  const COST_KIND_LABEL_KEYS = {
    preprocess: 'cost.preprocess',
    chat: 'cost.chat',
    voice: 'cost.voice',
    transcription: 'cost.transcription',
    dictation: 'cost.dictation',
    title: 'cost.title',
  };
  function renderCostBreakdown(totalEl, rows) {
    if (!totalEl) return;
    const old = totalEl.querySelector(':scope > .ytvocab-cost-breakdown');
    if (old) old.remove();
    const list = Array.isArray(rows) ? rows : [];
    // Ничего не списано — подсказки нет, пустое окошко не всплывает.
    if (!list.length) return;
    const tip = document.createElement('div');
    tip.className = 'ytvocab-cost-breakdown';
    for (const r of list) {
      const row = document.createElement('div');
      row.className = 'ytvocab-cost-breakdown-row';
      const label = document.createElement('span');
      const key = COST_KIND_LABEL_KEYS[r.kind];
      label.textContent = key ? LXT(key) : String(r.kind);
      const value = document.createElement('span');
      value.textContent = formatCost(r.usd);
      row.appendChild(label);
      row.appendChild(value);
      tip.appendChild(row);
    }
    totalEl.appendChild(tip);
  }

  // ── ONE entry point for every paid action's price ────────────────────────
  // Until this existed, a price reached the screen by four unrelated routes,
  // each with its own message type and its own receiver: the bubble pill
  // (applyCostPill), the running total (it is the server's now), the voice pill
  // (applyVoiceCostPills) and the service pills (createServicePillElement).
  // Wiring a paid action meant remembering BOTH a sender and a receiver — and
  // twice it was not remembered: mic dictation and in-session speech
  // transcription had receivers (DICTATION_COST / TRANSCRIPTION_COST) that
  // nothing in the repo ever sent, so the balance was debited and the screen
  // showed nothing at all.
  //
  // Now the service worker sends ONE message (LEX_COST) and in-page callers
  // call ONE function (receiveCost). The registry below is the whole contract:
  // a new paid action is one row here plus one call, and an action MISSING from
  // it is a loud error instead of a silent zero.
  //
  //   pill — where the number is drawn:
  //     'bubble'   under a message (report.bubble is required)
  //     'service'  own block in the chat feed (appendServicePill)
  //
  // Денег эта дверь не запоминает и итог не считает: итог беседы отдаёт
  // сервер. Живая служебная запись (обработка субтитров, расшифровка звука,
  // диктовка) — событие «деньги беседы изменились», и окна беседы
  // перечитывают их у сервера (событие lex-money-dirty на корне окна).
  const COST_ACTIONS = {
    // Старые пути без окна чата (попап по слову, прежний голосовой путь):
    // узел цены под пузырём, как пришёл.
    chat:          { pill: 'bubble' },
    voice:         { pill: 'bubble' },
    wordClick:     { pill: 'bubble' },
    preprocess:    { pill: 'service' },
    asr:           { pill: 'service' },
    dictation:     { pill: 'service' },
  };

  // Unpacked build = development. A store build carries update_url (added by the
  // Web Store), an unpacked one never does.
  function isDevBuild() {
    try { return !chrome.runtime.getManifest().update_url; } catch (_) { return false; }
  }

  // Safe by default: a price with no known action must FAIL VISIBLY in
  // development rather than vanish. console.error is unconditional (lex-debug
  // never gates warn/error), and on a dev build a red block lands in the chat
  // feed so it cannot be missed while testing.
  function reportUnknownCostAction(report) {
    const name = (report && report.action) ? String(report.action) : '(missing)';
    console.error('[lex-cost] unknown paid action "' + name + '" — its price was NOT shown'
      + ' anywhere. Add a row to COST_ACTIONS in shared.js.', report);
    if (!isDevBuild()) return;
    // Outside the try: two windows with one name must throw, not be swallowed.
    const historyEl = serviceTargetHistoryEl((report && report.chatKey) || currentThreadKey());
    if (!historyEl) return;
    try {
      const el = document.createElement('div');
      el.className = 'ytvocab-chat-service-pill ytvocab-chat-service-pill--message'
        + ' ytvocab-chat-service-pill--failed';
      el.dataset.servicePill = 'cost-intake-error';
      const text = document.createElement('div');
      text.className = 'ytvocab-chat-service-pill-text';
      text.textContent = '[dev] цена не показана: неизвестное платное действие «' + name + '»';
      el.appendChild(text);
      historyEl.appendChild(el);
    } catch (_) { /* the console.error above is the guarantee */ }
  }

  // The intake. report:
  //   { action, inputCost, outputCost, bubble?, videoId?, apiModel?,
  //     durationMs?, ts?, failed?, … per-action extras }
  // inputCost/outputCost are ALWAYS the marked-up figures the balance was
  // actually debited (raw × price_multiplier) — the server is the only source
  // of a price now; the client never multiplies anything itself. null/absent
  // costs are legitimate ("price unknown") and render as '$?'.
  function receiveCost(report) {
    const r = report || {};
    const spec = COST_ACTIONS[r.action];
    if (!spec) { reportUnknownCostAction(r); return; }
    const inC = Number.isFinite(r.inputCost) ? r.inputCost : null;
    const outC = Number.isFinite(r.outputCost) ? r.outputCost : null;
    // null (not 0) when BOTH halves are unknown — that is the '$?' case, and a
    // price we don't have must never be drawn as a zero.
    const sum = (inC == null && outC == null) ? null : (inC || 0) + (outC || 0);
    const videoId = r.videoId || ((typeof getCurrentVideoIdHook === 'function') ? getCurrentVideoIdHook() : null);
    // Подпись «(транскрибация)» у обработки субтитров этого ролика.
    if (r.action === 'asr' && videoId && !asrSourceVideoIds.has(videoId)) {
      asrSourceVideoIds.add(videoId);
      try { chrome.storage.session.set({ asrSourceVideoIds: Array.from(asrSourceVideoIds) }); } catch (_) {}
    }
    if (spec.pill === 'bubble') {
      if (r.bubble) applyCostPill(r.bubble, sum);
      else console.warn('[lex-cost] action "' + r.action + '" wants a bubble pill but got no bubble');
    } else if (spec.pill === 'service') {
      renderCostServicePill(r, { videoId, costUsd: sum });
      markChatMoneyDirty(r.chatKey || null);
    }
  }

  // Деньги беседы изменились (пришла живая служебная запись): окна, которые
  // показывают эту беседу, перечитывают её деньги у сервера. Ключ не известен
  // — перечитывают все окна страницы (каждое — свою беседу).
  function markChatMoneyDirty(chatKey) {
    try {
      document.querySelectorAll('.ytvocab-chat-surface[data-surface-id]').forEach((root) => {
        root.dispatchEvent(new CustomEvent('lex-money-dirty', { detail: { chatKey: chatKey || null, settleMs: 5000 } }));
      });
    } catch (_) { /* окна нет — перечитывать нечего */ }
  }

  // Service-pill rendering per action. The preprocess / ASR pair carries the
  // pre-existing fold logic (ASR stages wait for the cleanup pass so both land
  // in ONE four-stage pill; repeated billed-but-failed runs merge into one red
  // pill) — moved here verbatim from the two message handlers it used to live in.
  // Досылка браузерных чисел плашки в её строку журнала вызовов. Строку пишет
  // сервер в момент, когда поток закончился, — то есть РАНЬШЕ, чем эти числа
  // существуют: последнее из них снимается, когда первое предложение уже
  // нарисовано на экране. Сшивка по метке прогона, которую фон придумал до
  // запроса и получил обратно вместе с ценой.
  //
  // Дверь та же самая, что у чата учителя и у голоса, — LEX_REPORT_CLIENT_TIMING.
  // Диагностика, не деньги: нет фона (веб-страница), нет метки, не доехало —
  // ничего не ломается, в колонке остаётся пусто.
  //
  // ref — метка прогона (строка) либо { captureId } у порции транскрибации,
  // которую не сложили с разбором: строки разбора у неё нет, и её числа
  // ложатся в строку её куска (запасной таймер в renderCostServicePill).
  function reportPillTiming(ref, timings) {
    const key = (typeof ref === 'string' && ref) ? { turnRef: ref }
      : (ref && typeof ref === 'object' && typeof ref.captureId === 'string' && ref.captureId)
        ? { captureId: ref.captureId } : null;
    if (!key) return;
    const clean = {};
    for (const [k, v] of Object.entries(timings || {})) {
      if (Number.isFinite(v) && v >= 0) clean[k] = Math.round(v);
    }
    if (Object.keys(clean).length === 0) return;
    try {
      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;
      chrome.runtime.sendMessage(
        Object.assign({ type: 'LEX_REPORT_CLIENT_TIMING', timings: clean }, key),
        () => { void chrome.runtime.lastError; },
      );
    } catch (_) { /* без фона отчёта просто нет */ }
  }

  // ── Плашка субтитров встаёт в ленту вместе с первым предложением ─────────
  //
  // Раньше её рождала ЦЕНА: отчёт о стоимости приходит, когда поток дочитан до
  // конца, а это на длинном ролике минута и больше после того, как человек уже
  // читает расшифровку. Числа при этом меряли время ДО первого предложения —
  // то есть были готовы давно и ехали в чужом отчёте пассажирами.
  //
  // Теперь плашку рождает ГОТОВНОСТЬ ЧИСЕЛ. Источников два, и оба наступают
  // раньше конца обработки:
  //   • сервер шлёт свои два (подготовка и работа модели) сразу, как дождался
  //     от модели первой буквы, — сообщением PREPROCESS_TIMING;
  //   • страница ставит свои два (получение субтитров и итог прогона) в тот
  //     миг, когда первое предложение нарисовано, — noteRunFirstRender.
  // Что пришло вторым, то плашку и показывает; порядок значения не имеет.
  // Цена дописывается в ЭТУ ЖЕ плашку позже, когда обработка закончилась.
  //
  // Считать серверные числа самим здесь нельзя и не пытаться: часы страницы и
  // часы сервера расходятся, и разность между ними — не замер, а расхождение.

  // Найти запись плашки этого прогона. Метка прогона живёт в записи, и по ней
  // же помечен узел в ленте (data-run-id).
  function findServicePillByRunId(videoId, runId) {
    if (!videoId || !runId) return null;
    const list = servicePillsByVideoId[videoId];
    if (!Array.isArray(list)) return null;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i] && list[i].runId === runId) return list[i];
    }
    return null;
  }

  // Перерисовать уже стоящую плашку из её же записи. Собирается тем же
  // createServicePillElement, что и при появлении, — второго способа рисовать
  // плашку не заводим, иначе дописанная цена начнёт выглядеть иначе, чем
  // приехавшая сразу.
  function refreshServicePillDom(rec) {
    if (!rec || !rec.runId) return;
    noteSubsRecord(rec);
    const subsVids = new Set();
    document.querySelectorAll('.ytvocab-chat-service-pill[data-run-id]').forEach((el) => {
      if (el.dataset.runId !== String(rec.runId) || !el.parentNode) return;
      // Запись о субтитрах ролика перерисовывается вместе с блоком вариантов:
      // блок может показывать этот прогон как пересборку, которая идёт.
      if (el.dataset.subsVideo) { subsVids.add(el.dataset.subsVideo); return; }
      el.parentNode.replaceChild(createServicePillElement(rec), el);
    });
    for (const vid of subsVids) rerenderSubsBlocks(vid);
  }

  // Снять плашку и из ленты, и из записей. Нужна ровно в одном месте — если
  // прогон всё-таки оказался сборной плашкой пути «расшифровали звук сами»
  // (см. ниже): две плашки об одной работе показывать нельзя.
  function dropServicePill(videoId, rec) {
    const list = servicePillsByVideoId[videoId];
    if (Array.isArray(list)) {
      const i = list.indexOf(rec);
      if (i >= 0) list.splice(i, 1);
    }
    if (!rec || !rec.runId) return;
    const redo = subsRedoByVideo[videoId];
    if (redo && redo.record === rec) redo.record = null;
    let subs = false;
    document.querySelectorAll('.ytvocab-chat-service-pill[data-run-id]').forEach((el) => {
      if (el.dataset.runId !== String(rec.runId) || !el.parentNode) return;
      if (el.dataset.subsBlock === '1') { subs = true; return; }
      el.parentNode.removeChild(el);
    });
    if (subs) rerenderSubsBlocks(videoId);
  }

  // The transcription pill with no cleanup to fold into: the 90 s fallback
  // below, and the small window, which buys the audio for the teacher and
  // never cleans it (flushPendingAsrPill — at the worker's answer, not 90 s
  // later). One pill with the sum of every chunk's price.
  function showAsrPillAlone(s) {
    appendServicePill({
      type: 'asr', model: s.apiModel, durationMs: s.transcribeMs,
      linkMs: s.linkMs, downloadMs: s.downloadMs, providerMs: s.providerMs,
      costUsd: s.costUsd, ts: s.ts,
      chatKey: s.chatKey || null, capture: s.capture || null,
      // A run id of its own, so a chunk report arriving after the pill is up
      // can redraw it with the grown price (refreshServicePillDom).
      runId: s.capture ? `asr-${s.capture}` : null,
    });   // без очистки шести чисел не собрать — остаётся прежняя короткая плашка
    // Её числа — в журнал, в строку куска этой же порции: строки разбора
    // у неё нет, и без досылки лента после перезагрузки показала бы блок
    // без единого числа, а вживую их четыре. Досылаем ровно нарисованное.
    if (s.capture) {
      reportPillTiming({ captureId: s.capture }, {
        asrLinkMs:     s.linkMs,
        asrDownloadMs: s.downloadMs,
        asrChunkMs:    s.transcribeMs,
        asrProviderMs: s.providerMs,
      });
    }
  }
  function flushPendingAsrPill(videoId) {
    if (!videoId) return false;
    const s = pendingAsrByVideoId[videoId];
    if (pendingAsrTimers[videoId]) { clearTimeout(pendingAsrTimers[videoId]); delete pendingAsrTimers[videoId]; }
    delete pendingAsrByVideoId[videoId];
    if (!s) return false;
    showAsrPillAlone(s);
    return true;
  }
  function findFlushedAsrPill(videoId, captureId) {
    const list = servicePillsByVideoId[videoId];
    if (!Array.isArray(list) || !captureId) return null;
    for (let i = list.length - 1; i >= 0; i--) {
      const rec = list[i];
      if (rec && rec.type === 'asr' && rec.capture === captureId && rec.runId === `asr-${captureId}`) return rec;
    }
    return null;
  }

  // Серверные числа приехали. Кладём и пробуем показать: может быть, первое
  // предложение уже на экране.
  function noteEarlyPreprocessTiming(msg) {
    const runId = msg && msg.runId;
    if (!runId) return;
    // Пустое место числом не притворяется: `Number(null)` — это ноль, и
    // недоехавший замер встал бы в плашку нулём вместо того, чтобы честно её
    // не показать.
    const num = (v) => ((typeof v === 'number' && Number.isFinite(v)) ? v : null);
    earlyPreprocessTimingByRunId[runId] = {
      videoId: msg.videoId || null,
      apiModel: msg.apiModel || '',
      effort: msg.effort || null,
      enterMs: num(msg.enterMs),
      serverPrepMs: num(msg.serverPrepMs),
      serverModelMs: num(msg.serverModelMs),
    };
    const keys = Object.keys(earlyPreprocessTimingByRunId);
    while (keys.length > EARLY_TIMING_CAP) delete earlyPreprocessTimingByRunId[keys.shift()];
    maybeShowEarlyPreprocessPill(runId);
  }

  // Первое предложение прогона нарисовано — зовёт content.js. Второе из двух
  // условий; если серверные числа уже пришли, плашка встаёт прямо сейчас.
  function noteRunFirstRender(runId) {
    maybeShowEarlyPreprocessPill(runId);
  }

  // Числа прогона, снятые страницей ролика (content.js publishRunTiming):
  // получение субтитров, целое до первого предложения, круг разбора, отметки
  // расшифровки звука. По ним плашка встаёт с первым предложением со всеми
  // числами, и в неё же потом дописывается цена. Кладёт их сюда вкладка — и в
  // свою страницу, и в боковую панель: своих часов прогона у панели нет, и без
  // этих чисел её плашка ждала цену и показывала одно общее число вместо
  // разбивки, пока ленту не перерисуют.
  function noteRunTiming(runId, timing) {
    if (!runId || !timing || typeof timing !== 'object') return;
    try {
      window.__lexRunTiming = window.__lexRunTiming || {};
      window.__lexRunTiming[runId] = timing;
    } catch (_) { /* нет окна — числа взять некому */ }
  }

  // «Нажал → первое предложение на экране» по ролику (content.js) — скобка у
  // сборной плашки расшифровки звука, рождённой ценой. Та же доставка, что у
  // чисел прогона: вкладка кладёт её и к себе, и в боковую панель.
  function noteRealMs(videoId, ms) {
    if (!videoId || !Number.isFinite(ms)) return;
    try {
      window.__lexRealMs = window.__lexRealMs || {};
      window.__lexRealMs[videoId] = ms;
    } catch (_) { /* нет окна — скобку взять некому */ }
  }

  function maybeShowEarlyPreprocessPill(runId) {
    if (!runId) return;
    const early = earlyPreprocessTimingByRunId[runId];
    if (!early) return;
    const videoId = (typeof getCurrentVideoIdHook === 'function') ? getCurrentVideoIdHook() : null;
    if (!videoId) return;
    // Человек ушёл на другое видео, пока шла обработка: плашка принадлежит
    // прежнему ролику, и вставлять её в чужую ленту нельзя.
    if (early.videoId && early.videoId !== videoId) return;
    const run = (typeof window !== 'undefined' && window.__lexRunTiming)
      ? window.__lexRunTiming[runId] : null;
    if (!run) return;
    // Путь «расшифровали звук сами»: плашка сборная, и встаёт она тоже с первым
    // предложением — своей веткой (showEarlyAsrPill). До 2026-09-12 у этого
    // пути ранней плашки не было вовсе, и она ждала цену; ролик с одними
    // субтитрами автора с v1.216.0 идёт сюда, и его плашка «вернулась» к
    // появлению в самом конце.
    const pendingAsr = pendingAsrByVideoId[videoId];
    if (pendingAsr) { showEarlyAsrPill(videoId, runId, early, run, pendingAsr); return; }
    const acquireMs = Number.isFinite(run.acquireMs) ? run.acquireMs : null;
    const totalMs = Number.isFinite(run.totalMs) ? run.totalMs : null;
    // У пересборки первого числа нет по замыслу (content.js mintReprocessRun):
    // её набор — пять, и без «получения субтитров» он полный.
    const reprocess = run.reprocess === true;
    // Шесть или ни одного. Неполный набор увёл бы плашку в короткую ветку с
    // единственным числом, и в ленте встала бы не та плашка, которую потом
    // нечем исправить.
    if ((acquireMs == null && !reprocess) || totalMs == null
        || !Number.isFinite(early.enterMs)
        || !Number.isFinite(early.serverPrepMs)
        || !Number.isFinite(early.serverModelMs)) return;
    if (findServicePillByRunId(videoId, runId)) return;
    // Кусок длинного видео: плашка очистки ролика одна на все куски включения.
    // Встала уже — этот кусок новой не заводит; его цена допишется к ней
    // (addToGroupPill), а числа прогона дождутся её в карте страницы.
    const ppGroup = run.group || null;
    if (ppGroup) {
      runGroupById[runId] = ppGroup;
      if (findServicePillByGroup(videoId, ppGroup)) { delete earlyPreprocessTimingByRunId[runId]; return; }
    }
    delete earlyPreprocessTimingByRunId[runId];
    // Карта прогонов страницы больше не нужна: числа переехали в запись плашки,
    // и оттуда же их возьмёт досылка в журнал вызовов, когда приедет цена.
    try { delete window.__lexRunTiming[runId]; } catch (_) {}
    appendServicePill({
      type:          'preprocess',
      runId,
      model:         early.apiModel || '',
      effort:        early.effort || null,
      durationMs:    0,
      realMs:        null,
      acquireMs,
      reprocess,
      totalMs,
      enterMs:       early.enterMs,
      serverPrepMs:  early.serverPrepMs,
      serverModelMs: early.serverModelMs,
      // Цены ещё нет — она приедет, когда обработка закончится, и допишется
      // сюда же. До тех пор в плашке стоит «$?»: ноль здесь был бы враньём.
      costUsd:       null,
      costPending:   true,
      failed:        false,
      asrSource:     asrSourceVideoIds.has(videoId),
      ts:            Date.now(),
    });
    if (ppGroup) tagGroupPill(findServicePillByRunId(videoId, runId), ppGroup);
  }

  // Сборная плашка пути «расшифровали звук сами» — с первым предложением, как и
  // плашка готовых субтитров. Числа добычи звука (ссылка, закачка, первый кусок)
  // и цена звука лежат в pendingAsr: отчёты о кусках приходят раньше, чем разбор
  // вообще начинается. Число модели принёс ранний кадр, остальное сняла
  // страница. Цена разбора приедет в конце и допишется к цене звука в ту же
  // плашку (renderCostServicePill). Семь чисел или ни одного: неполный набор
  // оставляет прежний путь — плашку рождает цена.
  function showEarlyAsrPill(videoId, runId, early, run, pendingAsr) {
    const fin = (v) => (typeof v === 'number' && Number.isFinite(v));
    const detectMs = fin(run.asrDetectMs) ? run.asrDetectMs : null;
    const modelMs = fin(early.serverModelMs) ? early.serverModelMs : null;
    const roundMs = fin(run.roundTripMs) ? run.roundTripMs : null;
    const restMs = (roundMs != null && modelMs != null)
      ? (fin(run.asrGapMs) ? run.asrGapMs : 0) + (fin(run.asrTailMs) ? run.asrTailMs : 0)
        + Math.max(0, roundMs - modelMs)
      : null;
    if (detectMs == null || !fin(pendingAsr.linkMs) || !fin(pendingAsr.downloadMs)
        || !fin(pendingAsr.firstChunkMs) || modelMs == null || restMs == null) return;
    if (findServicePillByRunId(videoId, runId)) return;
    if (pendingAsrTimers[videoId]) { clearTimeout(pendingAsrTimers[videoId]); delete pendingAsrTimers[videoId]; }
    delete pendingAsrByVideoId[videoId];
    delete earlyPreprocessTimingByRunId[runId];
    try { delete window.__lexRunTiming[runId]; } catch (_) {}
    appendServicePill({
      type:          'asr',
      runId,
      model:         pendingAsr.apiModel,
      // Модель ОЧИСТКИ этого прогона: её имя принёс ранний кадр разбора, и
      // именно она стоит на кнопке записи и второй строкой в подсказке.
      // Распознавалка (model выше) разбором не занимается.
      hasCleanup:    true,
      cleanupModel:  early.apiModel || '',
      cleanupEffort: early.effort || null,
      durationMs:    pendingAsr.transcribeMs,
      linkMs:        pendingAsr.linkMs,
      downloadMs:    pendingAsr.downloadMs,
      detectMs,
      chunkMs:       pendingAsr.firstChunkMs,
      providerMs:    fin(pendingAsr.providerMs) ? pendingAsr.providerMs : null,
      serverModelMs: modelMs,
      restMs,
      realMs:        null,
      costUsd:       null,
      costPending:   true,
      asrCostUsd:    fin(pendingAsr.costUsd) ? pendingAsr.costUsd : null,
      failed:        false,
      ts:            Date.now(),
    });
  }

  function renderCostServicePill(r, ctx) {
    const videoId = ctx.videoId;
    const ts = Number.isFinite(r.ts) ? r.ts : Date.now();
    if (r.action === 'dictation') {
      // Не списано ни цента — записи нет: её не будет и после перезагрузки
      // (list_chat_charges такие не отдаёт), значит и живой тоже.
      if (ctx.costUsd === 0) return;
      appendServicePill({
        type: 'dictation', model: r.apiModel || '',
        durationMs: r.durationMs || 0, costUsd: ctx.costUsd, ts,
        // Беседа, в чей счёт диктовка, и метка хода: по ним живая плашка
        // узнаёт свою строку расхода, когда лента перерисуется с сервера.
        chatKey: r.chatKey || null, ref: r.turnRef || null,
      });
      return;
    }
    if (!videoId) return;   // preprocess / ASR pills are per-video by nature
    if (r.action === 'asr') {
      // A chunk of the small window's purchase (noCleanupFollows) whose report
      // came after the window already put the pill up (flushPendingAsrPill at
      // the worker's answer): its price joins that pill instead of starting a
      // second one.
      if (r.noCleanupFollows && r.captureId) {
        const done = findFlushedAsrPill(videoId, r.captureId);
        if (done) {
          if (Number.isFinite(ctx.costUsd)) {
            done.costUsd = (Number(done.costUsd) || 0) + ctx.costUsd;
            refreshServicePillDom(done);
          }
          return;
        }
      }
      // v1.64.0: ASR feeds the same preprocess chain, so DON'T render the
      // acquisition pill yet — hold the stages and let the preprocess report
      // fold them into ONE combined pill. The fallback timer renders the
      // acquisition pill alone if no preprocess lands (e.g. it errored) so
      // timing is never lost.
      //
      // КОПИМ, А НЕ ПЕРЕЗАПИСЫВАЕМ. Порция уходит шестью кусками одновременно,
      // и каждый кусок присылает свой отчёт. Присваивание оставляло на экране
      // последний из шести: время одного куска вместо картины всей порции и,
      // что хуже, цена одного куска вместо всех — при том что общий счётчик
      // расхода считал верно (он копится отдельно, в receiveCost выше), и
      // расхождение выглядело как ошибка счётчика, а не плашки.
      const cur = pendingAsrByVideoId[videoId] || {
        apiModel: '', linkMs: null, downloadMs: null,
        firstChunkMs: null, providerMs: null, transcribeMs: 0, costUsd: null, ts,
      };
      cur.apiModel = r.apiModel || cur.apiModel;
      // Беседа и прогон порции — с первого же куска: по ним сборная плашка
      // встаёт в свою беседу и узнаёт свою запись с сервера.
      if (r.chatKey) cur.chatKey = r.chatKey;
      if (r.captureId) cur.capture = r.captureId;
      // Ссылка и закачка — общие на всю порцию: файл добыт один раз, и все куски
      // приносят одни и те же числа. Берём у первого, кто их принёс.
      if (cur.linkMs == null && Number.isFinite(r.linkMs)) cur.linkMs = r.linkMs;
      if (cur.downloadMs == null && Number.isFinite(r.downloadMs)) cur.downloadMs = r.downloadMs;
      // Показываем время ПЕРВОГО куска — того, с которого начинается порция.
      // Остальные шли одновременно с ним; их ожидание учтено отдельно, в
      // «сети и браузере», и вторым временем распознавания не притворяется.
      if ((Number.isFinite(r.chunkIndex) ? r.chunkIndex : 0) === 0) {
        cur.firstChunkMs = r.durationMs || 0;
        // Часы СЕРВЕРА вокруг вызова провайдера — то же самое число для всех
        // трёх распознавалок (llm-proxy: startedAt перед fetch к провайдеру,
        // totalMs после чтения его ответа). Без него firstChunkMs — это ещё и
        // закачка куска, и накладные Edge Function, а не чистое распознавание.
        cur.providerMs = Number.isFinite(r.providerMs) ? r.providerMs : null;
      }
      cur.transcribeMs = Number.isFinite(cur.firstChunkMs) ? cur.firstChunkMs : (r.durationMs || 0);
      // Цену, которой мы не знаем, складывать не с чем: она остаётся null и
      // рисуется как «$?». Ноль вместо неё — единственное, чего этому месту
      // делать нельзя: деньги ушли в любом случае.
      if (Number.isFinite(ctx.costUsd)) cur.costUsd = (Number(cur.costUsd) || 0) + ctx.costUsd;
      pendingAsrByVideoId[videoId] = cur;
      // Long fallback (90s): preprocess can legitimately take 20s+ on a slow
      // model, so the timer must only fire when preprocess genuinely never
      // arrives (login gate / error). A short timer would race a slow
      // preprocess and split the pill in two.
      if (pendingAsrTimers[videoId]) clearTimeout(pendingAsrTimers[videoId]);
      pendingAsrTimers[videoId] = setTimeout(() => {
        const s = pendingAsrByVideoId[videoId];
        delete pendingAsrByVideoId[videoId];
        delete pendingAsrTimers[videoId];
        if (!s) return;
        showAsrPillAlone(s);
      }, 90000);
      return;
    }
    // preprocess
    // Honest wall-clock "click → first rendered subtitle", stamped content-side
    // (handleLexToggle → first PREPROCESS_SENTENCE render) and handed over via
    // window.__lexRealMs. Shown in parentheses next to the sum so a hidden stage
    // can't make the pill under-report the real wait.
    const realMs = (window.__lexRealMs && Number.isFinite(window.__lexRealMs[videoId]))
      ? window.__lexRealMs[videoId] : null;
    // Разбивка времени ЭТОГО прогона. Числа 1 и 6 сняты в странице (content.js
    // положил их по runId), числа 2–4 приехали с отчётом о цене. Забираем и
    // сразу убираем за собой: плашка запоминает готовые числа в своей записи,
    // второй раз карта не понадобится.
    let runTiming = null;
    if (r.runId && window.__lexRunTiming && window.__lexRunTiming[r.runId]) {
      runTiming = window.__lexRunTiming[r.runId];
      try { delete window.__lexRunTiming[r.runId]; } catch (_) {}
    }
    // Плашка этого прогона уже стоит в ленте — она встала вместе с первым
    // предложением, со всеми шестью числами и с «$?» вместо цены. Приехала
    // цена: дописываем её В ТУ ЖЕ запись. Второй плашки не заводим.
    // Кусок длинного видео: цена копится в одной плашке очистки ролика и
    // показывается одной суммой, когда очищен весь ролик
    // (notePreprocessGroupDone). Сбой куска — по-старому, своей красной плашкой.
    const ppGroup = (runTiming && runTiming.group) || runGroupById[r.runId] || null;
    if (ppGroup && r.failed !== true && !pendingAsrByVideoId[videoId]) {
      addToGroupPill(videoId, ppGroup, r, ctx, runTiming, ts);
      return;
    }
    const earlyPill = findServicePillByRunId(videoId, r.runId);
    const pendingAsr = pendingAsrByVideoId[videoId];
    // Сборная плашка встала с первым предложением (showEarlyAsrPill). Цена
    // порции — звук плюс разбор, как у сборной, рождённой ценой.
    if (earlyPill && earlyPill.type === 'asr') {
      const asrCost = Number.isFinite(earlyPill.asrCostUsd) ? earlyPill.asrCostUsd : null;
      earlyPill.costUsd = (Number.isFinite(ctx.costUsd) || asrCost != null)
        ? ((Number(ctx.costUsd) || 0) + (Number(asrCost) || 0))
        : null;
      earlyPill.costPending = false;
      // Доля очистки в сумме — вторая строка подсказки. Цена звука уже лежит
      // в asrCostUsd, и вычитанием её из суммы обошлось бы, но отчёт о цене
      // разбора приходит прямо здесь: берём число, а не разность.
      earlyPill.cleanupCostUsd = Number.isFinite(ctx.costUsd) ? ctx.costUsd : null;
      earlyPill.hasCleanup = true;
      if (!earlyPill.cleanupModel && r.apiModel) earlyPill.cleanupModel = r.apiModel;
      if (!earlyPill.cleanupEffort && r.effort) earlyPill.cleanupEffort = r.effort;
      earlyPill.preprocessMs = Number(r.durationMs) || 0;
      if (r.failed === true) earlyPill.failed = true;
      earlyPill.ts = ts;
      // Метка хода и беседа приехали с ценой — по ним плашка узнает свою
      // запись, когда лента перерисуется с сервера.
      if (r.turnRef) earlyPill.ref = r.turnRef;
      if (r.chatKey) earlyPill.chatKey = r.chatKey;
      refreshServicePillDom(earlyPill);
      reportPillTiming(r.turnRef, {
        asrDetectMs:   earlyPill.detectMs,
        asrLinkMs:     earlyPill.linkMs,
        asrDownloadMs: earlyPill.downloadMs,
        asrChunkMs:    earlyPill.chunkMs,
        // Время распознавалки на первом куске: без него лента после
        // перезагрузки не разделит круг куска так, как делит живая плашка.
        asrProviderMs: earlyPill.providerMs,
        asrRestMs:     earlyPill.restMs,
      });
      return;
    }
    if (earlyPill && !pendingAsr) {
      // Ровно та же арифметика, что и у плашки, рождённой ценой: цену, которой
      // нет, эта ветка печатает так же, как печатала раньше.
      earlyPill.costUsd = Number(ctx.costUsd) || 0;
      earlyPill.costPending = false;
      earlyPill.durationMs = Number(r.durationMs) || 0;
      if (!earlyPill.model && r.apiModel) earlyPill.model = r.apiModel;
      if (!earlyPill.effort && r.effort) earlyPill.effort = r.effort;
      // Прогон оплачен, но разбор не удался: плашка та же самая, к ней
      // добавляется красная пометка — заводить рядом вторую значило бы
      // показать одну работу дважды.
      if (r.failed === true) earlyPill.failed = true;
      earlyPill.ts = ts;
      if (r.turnRef) earlyPill.ref = r.turnRef;
      if (r.chatKey) earlyPill.chatKey = r.chatKey;
      // Не списано ни цента (вход уже оплачен) — записи в ленте нет, как не
      // будет её и после перезагрузки. Неизвестная цена сюда не попадает:
      // отчёт о цене без суммы не приходит вовсе.
      if (ctx.costUsd === 0 && !earlyPill.failed) dropServicePill(videoId, earlyPill);
      else refreshServicePillDom(earlyPill);
      // Браузерные числа — в строку журнала вызовов этого прогона, как и на
      // прежнем пути. Берём их ИЗ ЗАПИСИ ПЛАШКИ: карта прогонов страницы отдана
      // и стёрта ещё тогда, когда плашка встала в ленту, и чтение из неё
      // положило бы в базу две пустые колонки при верной картинке на экране.
      reportPillTiming(r.turnRef, {
        subAcquireMs: Number.isFinite(earlyPill.acquireMs) ? earlyPill.acquireMs : null,
        subEnterMs:   Number.isFinite(r.enterMs) ? r.enterMs : null,
        subTotalMs:   Number.isFinite(earlyPill.totalMs) ? earlyPill.totalMs : null,
      });
      return;
    }
    // Прогон всё-таки оказался сборной плашкой пути «расшифровали звук сами».
    // Штатно сюда не попасть — ранняя плашка на этом пути не заводится вовсе,
    // — но если состояние сложилось, снимаем раннюю: две плашки об одной работе
    // человеку показывать нельзя.
    if (earlyPill && pendingAsr) dropServicePill(videoId, earlyPill);
    // failed: the call was billed server-side but died client-side (e.g. the
    // model returned malformed JSON) — render the pill anyway, with a failure
    // marker, so the debit is never invisible.
    const ppFailed = r.failed === true;
    if (pendingAsr) {
      if (pendingAsrTimers[videoId]) { clearTimeout(pendingAsrTimers[videoId]); delete pendingAsrTimers[videoId]; }
      delete pendingAsrByVideoId[videoId];
      // ── Шесть замеров пути «расшифровали звук сами» ────────────────────────
      //
      // Общего секундомера у этой плашки нет. Каждое число — свой шаг со своей
      // парой отметок: отправили — получили. Итог за знаком равенства получается
      // сложением шести, а не отдельным замером «сколько ждал человек».
      //
      // Отсюда главное следствие: время, пока человек читает окно выбора порции,
      // не попадает никуда — оно лежит между замерами, а не внутри одного из
      // них. Вычитать его ниоткуда не надо, и раньше времени начатая подготовка
      // звука (она идёт как раз пока он читает) честно показывается числами 2 и
      // 3, а не прячется в чужом ожидании.
      //
      // Числа 1–4 сняты часами устройства (страница и фоновый воркер — один и
      // тот же Date.now()), число 5 — часами сервера. Число 6 складывается из
      // трёх своих отрезков: дорога от решения до похода за ссылкой, ожидание
      // остальных кусков распознавания и круг разбора за вычетом того, что
      // сервер провёл у модели. Последнее — единственное место, где одна
      // длительность вычитается из другой, и это именно длительности, а не
      // отметки разных часов: смещение часов сюда попасть не может.
      const asrGapMs = (runTiming && Number.isFinite(runTiming.asrGapMs)) ? runTiming.asrGapMs : 0;
      const asrTailMs = (runTiming && Number.isFinite(runTiming.asrTailMs)) ? runTiming.asrTailMs : 0;
      const asrRoundMs = (runTiming && Number.isFinite(runTiming.roundTripMs)) ? runTiming.roundTripMs : null;
      const asrModelMs = Number.isFinite(r.serverModelMs) ? r.serverModelMs : null;
      const asrRestMs = (asrRoundMs != null && asrModelMs != null)
        ? asrGapMs + asrTailMs + Math.max(0, asrRoundMs - asrModelMs)
        : null;
      const asrTotalUsd = (Number.isFinite(ctx.costUsd) || Number.isFinite(pendingAsr.costUsd))
        ? ((Number(ctx.costUsd) || 0) + (Number(pendingAsr.costUsd) || 0))
        : null;
      // Не списано ни цента — записи нет (как и после перезагрузки).
      if (asrTotalUsd !== 0 || ppFailed) appendServicePill({
        type:         'asr',
        chatKey:      r.chatKey || pendingAsr.chatKey || null,
        ref:          r.turnRef || null,
        capture:      pendingAsr.capture || null,
        model:        pendingAsr.apiModel,
        // Очистка в этой записи есть — её отчётом о цене запись и рождена.
        hasCleanup:   true,
        cleanupModel: r.apiModel || '',
        cleanupEffort: r.effort || null,
        durationMs:   pendingAsr.transcribeMs,
        linkMs:       pendingAsr.linkMs,
        downloadMs:   pendingAsr.downloadMs,
        preprocessMs: r.durationMs || 0,
        // Шесть чисел новой разбивки. Нет хотя бы одного — плашка возвращается к
        // прежней короткой (этапы через «+»), а не печатает дырку.
        detectMs:      (runTiming && Number.isFinite(runTiming.asrDetectMs)) ? runTiming.asrDetectMs : null,
        chunkMs:       Number.isFinite(pendingAsr.firstChunkMs) ? pendingAsr.firstChunkMs : null,
        providerMs:    Number.isFinite(pendingAsr.providerMs) ? pendingAsr.providerMs : null,
        serverModelMs: asrModelMs,
        restMs:        asrRestMs,
        realMs:       realMs,
        // Deepgram/Groq acquisition can be $0, but the OpenAI Whisper-1 fallback
        // IS billed — add its cost instead of assuming acquisition is free.
        costUsd:      asrTotalUsd,
        // Две доли общей суммы — по строке на модель в подсказке к цене.
        asrCostUsd:   Number.isFinite(pendingAsr.costUsd) ? pendingAsr.costUsd : null,
        cleanupCostUsd: Number.isFinite(ctx.costUsd) ? ctx.costUsd : null,
        failed:       ppFailed,
        ts,
      });
      // Шесть чисел этой плашки — в строку журнала того же прогона. Итог не
      // шлём: своего замера у него нет, он складывается из этих шести (и число
      // 5 уже лежит в строке — его записал сервер).
      reportPillTiming(r.turnRef, {
        asrDetectMs:   (runTiming && Number.isFinite(runTiming.asrDetectMs)) ? runTiming.asrDetectMs : null,
        asrLinkMs:     pendingAsr.linkMs,
        asrDownloadMs: pendingAsr.downloadMs,
        asrChunkMs:    pendingAsr.firstChunkMs,
        asrProviderMs: pendingAsr.providerMs,
        asrRestMs:     asrRestMs,
      });
      return;
    }
    if (ppFailed && mergeIntoFailedPreprocessPill(videoId, r.apiModel || '', ctx.costUsd, ts)) {
      // Repeated billed-but-failed runs of the same model (the chunk watcher
      // retries a failing chunk on every timeupdate tick) merge into ONE red
      // pill with an accumulating cost instead of spamming the history.
      return;
    }
    // Не списано ни цента — записи нет (как и после перезагрузки).
    if (ctx.costUsd !== 0 || ppFailed) appendServicePill({
      type:       'preprocess',
      chatKey:    r.chatKey || null,
      ref:        r.turnRef || null,
      model:      r.apiModel || '',
      effort:     r.effort || null,
      durationMs: r.durationMs || 0,
      // Скобки с «настоящим временем» у этой плашки больше нет. Она бралась из
      // __lexRealMs — числа НА ВИДЕО, а не на прогоне, и стояла там однократно:
      // на пересборке и на втором куске в ней показывалось время самого первого
      // прогона. Целое теперь стоит за знаком равенства и считается по прогону.
      // Сборная плашка ASR выше — единственная, кто эту скобку сохранил: она
      // складывает свои этапы сама, и её замер задача трогать запретила.
      realMs:     null,
      // Пять слагаемых и целое — см. createServicePillElement. Нет хотя бы
      // одного — плашка возвращается к одному числу.
      acquireMs:     runTiming ? runTiming.acquireMs : null,
      reprocess:     !!(runTiming && runTiming.reprocess === true),
      totalMs:       runTiming ? runTiming.totalMs : null,
      enterMs:       Number.isFinite(r.enterMs) ? r.enterMs : null,
      serverPrepMs:  Number.isFinite(r.serverPrepMs) ? r.serverPrepMs : null,
      serverModelMs: Number.isFinite(r.serverModelMs) ? r.serverModelMs : null,
      costUsd:    ctx.costUsd,
      failed:     ppFailed,
      // Label honesty: a re-run after the ASR pill already rendered is still a
      // cleanup of TRANSCRIBED subtitles — «(родные)» would be a lie.
      asrSource:  asrSourceVideoIds.has(videoId),
      ts,
    });
    // Три браузерных числа этой плашки — в строку журнала того же прогона.
    // «Сеть и браузер» не шлём: это остаток от целого, то есть разность отметок
    // с разных часов, и хранить её значило бы записать расхождение часов под
    // видом замера. Числа 3 и 4 в строке уже лежат — их записал сервер.
    reportPillTiming(r.turnRef, {
      subAcquireMs: runTiming ? runTiming.acquireMs : null,
      subEnterMs:   Number.isFinite(r.enterMs) ? r.enterMs : null,
      subTotalMs:   runTiming ? runTiming.totalMs : null,
    });
  }

  // v1.5.249: friendly display name for a model — used by the chat
  // service-pill ("Препроцесс · Gemini 3.5 Flash · 3.6с · $0.0087").
  // Short model label ("3.5 Flash", "5.5", "Opus 4.8", "Groq whisper-large-v3")
  // — same as the model bar / re-ask menu / answer byline.
  function bareModelLabel(apiModel) {
    const reg = (typeof LexModelRegistry !== 'undefined') ? LexModelRegistry : null;
    return (reg && typeof reg.labelForModel === 'function')
      ? reg.labelForModel(apiModel) : (apiModel || '');
  }

  // Какая модель ЧИСТИЛА субтитры в этой записи — и была ли очистка вообще.
  // Возвращает имя модели ('' — чистила, но имя ещё не известно) либо null,
  // когда очистки в записи нет и менять в ней нечего.
  //
  // Двум записям ленты это отвечает по-разному, потому что у них разное
  // устройство. «Subtitle processing (native)» — это одна работа одной модели,
  // и record.model у неё и есть модель очистки. «Subtitle processing
  // (transcribed)» покрывает ДВЕ работы: record.model там — распознавалка
  // звука (Deepgram, Microsoft, Gemini), а модель очистки лежит отдельно, в
  // record.cleanupModel. Менять из ленты имеет смысл только вторую:
  // распознавалка выбирается в настройках и переделкой текста не занимается.
  function cleanupModelOfRecord(record) {
    const r = record || {};
    if (r.type === 'preprocess') return r.model || '';
    // Плашка добычи звука без разбора (разбор не начался или не дошёл) —
    // очистки в ней нет, кнопке нечего менять.
    if (r.type === 'asr') return r.hasCleanup === true ? (r.cleanupModel || '') : null;
    return null;
  }

  // ── Блок «Subtitles» с вариантами ────────────────────────────────────────
  //
  // Каждая пересборка кнопкой модели под блоком — новый вариант того же блока,
  // как «переспросить» у ответа учителя: стрелки «‹ i / n ›», под блоком —
  // модель с уровнем, «скопировать» и цена варианта на экране. Какие варианты
  // есть и какой выбран, решает сервер (lex_subtitles_variants: беседа
  // '__lex_subs__<ролик>' в таблице реплик, subtitle_variants.sql); здесь —
  // только раскладка по ленте.
  //
  // Записи ленты об обработке субтитров — живые и из денег беседы — это
  // прогоны. Вариант узнаёт свой прогон по метке хода (meta.ref =
  // calls.turn_ref), вариант 1 — ещё и по захвату. Прогоны, ставшие вариантами,
  // рисуются ОДНИМ блоком на месте самого раннего из них; прогон без варианта
  // (старые уроки, где пересборка давала второй блок; оплаченная, но неудавшаяся
  // пересборка) — своим блоком, как раньше.
  //
  // Кнопка модели, «скопировать» и стрелки есть там, где страница умеет
  // пересобрать и показать субтитры (content.js, window.__lexPreprocessModelPicker);
  // видна строка только в режиме разработчика (styles.css), как и весь блок.
  //
  // Блок стоит в КАЖДОМ уроке ролика, а не только в том, где субтитры
  // оплачены: урок без своего прогона (новый урок того же ролика после
  // «Нового чата») получает его наверх ленты — раздел «Блок в уроке без своих
  // прогонов» ниже.
  const subsVariantsByVideo = {};    // vid → { head, variants:[{ uid, idx, total, at, meta }] }
  const subsRecordByRef = new Map(); // метка хода → запись прогона
  const subsRedoByVideo = {};        // vid → { runId, record } — пересборка кнопкой идёт
  // vid → записи прогонов обработки субтитров ролика из ВСЕХ уроков человека
  // на нём: поле runs двери вариантов (subtitle_runs_every_lesson.sql), записи
  // той же формы, что из денег беседы. По ним блок стоит и в уроке без своего
  // прогона, и цену варианта, оплаченного в другом уроке, есть откуда взять.
  const subsRunsByVideo = {};

  function isSubsRecord(r) { return !!r && (r.type === 'preprocess' || r.type === 'asr'); }
  function lessonVideoOfKey(k) {
    const m = /^([A-Za-z0-9_-]{11})(?:__[0-9]{1,18})?$/.exec(String(k || ''));
    return m ? m[1] : null;
  }
  function subsVideoOfRecord(r) {
    return lessonVideoOfKey(r && r.chatKey)
      || ((typeof getCurrentVideoIdHook === 'function') ? getCurrentVideoIdHook() : null);
  }
  function noteSubsRecord(r) { if (isSubsRecord(r) && r.ref) subsRecordByRef.set(String(r.ref), r); }

  // Вариант, которым стал этот прогон, или null.
  function subsVariantOf(vid, r) {
    const V = subsVariantsByVideo[vid];
    if (!V || !r) return null;
    return V.variants.find((v) => {
      const m = v.meta || {};
      if (m.ref && r.ref && String(m.ref) === String(r.ref)) return true;
      // Вариант 1 — то, что стояло до первой пересборки; у длинного ролика это
      // сборная запись по захвату (пересборки несут тот же захват — их не берём).
      // Так же — вариант, которым сервер сделал обычное сохранение, стёршее бы
      // что-то из лежащей записи (auto 'save', subtitle_keep_before_overwrite.sql):
      // метки хода у сборной записи кусков к моменту сохранения может ещё не
      // быть, захват есть всегда.
      return !!((m.base || m.auto === 'save') && m.capture && r.capture
        && String(m.capture) === String(r.capture) && !r.reprocess);
    }) || null;
  }
  function subsSelected(vid) {
    const V = subsVariantsByVideo[vid];
    if (!V || !V.variants.length) return null;
    return V.variants.find((v) => v.uid === V.head) || V.variants[V.variants.length - 1];
  }
  // Запись прогона варианта — из тех, что знает страница: сначала того же
  // урока, что и блок (host), потом любого урока этого ролика (runs двери
  // вариантов). Прогон из другого урока даёт блоку свою цену с пометкой
  // «оплачено в другом уроке» (subsPaidElsewhere): в итоге этого урока его
  // денег нет. Прогона не знает никто — подпись из самого варианта, без цены.
  function subsSameLesson(r, host) {
    return !r || !host || !r.chatKey || !host.chatKey || r.chatKey === host.chatKey;
  }
  function subsRecordOfVariant(vid, v, host) {
    if (!v) return null;
    const m = v.meta || {};
    const live = Array.isArray(servicePillsByVideoId[vid]) ? servicePillsByVideoId[vid] : [];
    const runs = Array.isArray(subsRunsByVideo[vid]) ? subsRunsByVideo[vid] : [];
    const find = (ok) => {
      const byRef = m.ref ? subsRecordByRef.get(String(m.ref)) : null;
      if (byRef && ok(byRef)) return byRef;
      for (const r of live) if (isSubsRecord(r) && ok(r) && subsVariantOf(vid, r) === v) return r;
      for (const r of subsRecordByRef.values()) if (ok(r) && subsVariantOf(vid, r) === v) return r;
      for (const r of runs) if (ok(r) && subsVariantOf(vid, r) === v) return r;
      return null;
    };
    return find((r) => !!r && subsSameLesson(r, host)) || find((r) => !!r);
  }
  // Пересборка, которая идёт, — только в блоке того урока, где её нажали.
  function subsRedoFor(vid, host) {
    const redo = subsRedoByVideo[vid];
    return (redo && redo.record && subsSameLesson(redo.record, host)) ? redo : null;
  }
  // Прогон оплачен не в том уроке, в чьей ленте стоит блок: цена его, но в
  // итог этого урока она не входит — подсказка к цене так и говорит. Урок
  // ленты — у хозяина блока; у блока в уроке без своих прогонов до первой
  // отправки урока ещё нет, и тогда это урок, открытый в окне сейчас.
  function subsPaidElsewhere(rec, host) {
    if (!rec || !rec.chatKey || !host) return false;
    const lesson = host.chatKey || (host.foreign ? currentThreadKey() : null);
    return !!lesson && String(rec.chatKey) !== String(lesson);
  }

  // ── Блок в уроке без своих прогонов ──────────────────────────────────────
  //
  // Субтитры — у ролика, а деньги за их обработку — у урока, где она была.
  // Новый урок того же ролика («Новый чат») своих прогонов не имеет: субтитры
  // на экране те же, заново не обрабатываются и не оплачиваются. Раньше блока
  // «Subtitles» у такого урока не было вовсе. Теперь он стоит наверху ленты —
  // с теми же стрелками вариантов, кнопкой пересборки, «скопировать» и ценой
  // прогона, по которому получены субтитры на экране (решение владельца
  // 2026-09-25). Хозяин такого блока — прогон ролика из другого урока (src) с
  // ключом урока этой ленты и пометкой foreign: пересборка, нажатая здесь,
  // встаёт в него (subsRedoFor), первая пересборка берёт из него вариант 1
  // (subsBaseMeta), цена под ним — с пометкой «оплачено в другом уроке».
  //
  // Прогоны ролика, известные окну: runs двери вариантов и живые записи этой
  // вкладки, по времени; один прогон — один раз (по метке хода, у записи без
  // неё — по захвату и виду).
  function subsKnownRuns(vid) {
    const out = [];
    const refs = new Set();
    const caps = new Set();
    const add = (r) => {
      if (!isSubsRecord(r)) return;
      const cap = r.capture ? r.type + ':' + r.capture : null;
      if (r.ref ? refs.has(String(r.ref)) : (cap && caps.has(cap))) return;
      if (r.ref) refs.add(String(r.ref));
      if (cap) caps.add(cap);
      out.push(r);
    };
    (Array.isArray(subsRunsByVideo[vid]) ? subsRunsByVideo[vid] : []).forEach(add);
    (Array.isArray(servicePillsByVideoId[vid]) ? servicePillsByVideoId[vid] : []).forEach(add);
    return out.sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));
  }
  // Хозяин блока для урока lessonKey (null — урок ещё не заведён) или null:
  // ни одного прогона ролика окну не известно. У ролика с вариантами — прогон,
  // ставший вариантом (блок всё равно покажет выбранный); без вариантов —
  // прогон, чьи субтитры на экране (subsBaseIndex).
  function videoSubsHost(vid, lessonKey) {
    const runs = subsKnownRuns(vid);
    if (!runs.length) return null;
    const V = subsVariantsByVideo[vid];
    const src = ((V && V.variants.length) ? runs.find((r) => subsVariantOf(vid, r)) : null)
      || runs[subsBaseIndex(runs)] || null;
    if (!src) return null;
    return Object.assign({}, src, { chatKey: lessonKey || null, foreign: true, src });
  }
  // Что рисовать за хозяина: у блока в уроке без своих прогонов — сам прогон
  // (src), а не копия: цена прогона, который ещё в пути, дописывается в его
  // запись, и копия бы её не увидела.
  function subsHostRecord(h) { return (h && h.foreign && h.src) ? h.src : h; }
  // Элемент такого блока: блок вариантов, если они есть, иначе запись прогона.
  function foreignSubsElement(vid, host) {
    const V = subsVariantsByVideo[vid];
    if (V && V.variants.length) return subsBlockElement(vid, host);
    const rec = subsHostRecord(host);
    return createServicePillElement(rec, { subsVideo: vid, host, elsewhere: subsPaidElsewhere(rec, host) });
  }
  // «Новый чат» на ролике: лента нового урока пуста, субтитры на экране те же —
  // блок встаёт наверх сразу, до первой отправки. Лента — чата у видео (на
  // странице — её чат, в боковой панели — её). Блок этого ролика в ленте уже
  // есть или прогонов ролика окну не известно — ничего.
  function placeVideoSubsBlock(vid) {
    const historyEl = surfaceHistoryEl('shorts-main');
    if (!historyEl || !vid) return false;
    const has = Array.from(historyEl.querySelectorAll(':scope > .ytvocab-chat-service-pill[data-subs-video]'))
      .some((x) => x.dataset.subsVideo === vid);
    if (has) return false;
    const host = videoSubsHost(vid, null);
    if (!host) return false;
    historyEl.insertBefore(foreignSubsElement(vid, host), historyEl.firstChild);
    try { window.LexChatSurface && window.LexChatSurface.notifyFeedChanged(historyEl); } catch (_) { /* положение ленты — не повод терять блок */ }
    return true;
  }
  // Данные под окнами стёрты (смена человека за компьютером, выход): прогоны,
  // варианты и записи о расходах — прошлого человека. Блок нового урока берёт
  // их из памяти окна, и, переживи они смену человека, он показал бы новому
  // чужие прогоны и цены. Вкладке это говорит воркер (LEX_ACCOUNT_WIPED ниже),
  // боковой панели — смена ролика и выход (sidepanel-video.js).
  // opts.screen — и с экрана: блок, поставленный в пустую ленту по прогонам
  // прошлого человека (выход из аккаунта в чате у видео чистит ленту раньше,
  // чем воркер скажет о стёртых данных), уходит вместе с ними.
  function forgetSubsMemory(opts) {
    if (opts && opts.screen) {
      try {
        document.querySelectorAll('.ytvocab-chat-service-pill[data-subs-video]').forEach((el) => el.remove());
      } catch (_) { /* нет DOM — нечего снимать */ }
    }
    servicePillsByVideoId = {};
    for (const o of [subsVariantsByVideo, subsRedoByVideo, subsRunsByVideo]) {
      for (const k of Object.keys(o)) delete o[k];
    }
    subsRecordByRef.clear();
  }
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'LEX_ACCOUNT_WIPED') forgetSubsMemory({ screen: true }); });
    }
  } catch (_) { /* не расширение — стирать нечего */ }

  // Меню моделей под блоком и то, что оно делает, — у content.js (там живёт
  // состояние обработки субтитров); здесь только строка.
  function subsModelLabel(model, effort) {
    const AR = (typeof window !== 'undefined') ? window.LexAnswerRow : null;
    const label = (AR && model) ? AR.modelLabel(AR.modelIdOfCharge(model, effort)) : '';
    return label || LXT('chat.action.modelUnknown');
  }
  // Меню моделей под блоком — то же, что в разделе субтитров настроек
  // (hook.pickerConfig), и только здесь внизу пункт «Transcribe audio»: то же
  // действие, что кнопка в разделе Debug, с тем же подтверждением
  // (chat-account-menu.js openTranscribeInMenu). Показывать ли пункт, решает
  // hook.transcribeAvailable на каждое открытие меню: разработчику, у ролика
  // этой страницы и только при английской автодорожке YouTube.
  function subsPickerConfig(hook, vid) {
    const cfg = hook.pickerConfig();
    const AM = (typeof window !== 'undefined') ? window.LexAccountMenu : null;
    if (!cfg || typeof hook.transcribeAvailable !== 'function'
      || !AM || !AM.transcribe || typeof AM.transcribe.openInMenu !== 'function') return cfg;
    // От прокрутки панели расшифровки, которая идёт за видео, меню не
    // закрывается — это общее правило всех меню (model-picker-dropdown.js
    // scrollClosesMenu), своего флага у блока больше нет.
    return Object.assign({}, cfg, {
      tailRow: {
        label: () => LXT('popup.account.transcribeBtn'),
        isVisible: () => hook.transcribeAvailable(vid),
        onPick: (ctl) => AM.transcribe.openInMenu(ctl, { videoId: vid }),
      },
    });
  }
  function paintSubsRow(meta, record, vid, ctx) {
    const hook = (typeof window !== 'undefined') ? window.__lexPreprocessModelPicker : null;
    if (!hook) return;   // страница не YouTube: пересобрать и показать нечем
    const cleanupModel = cleanupModelOfRecord(record);
    const effort = record.type === 'asr' ? (record.cleanupEffort || null) : (record.effort || null);
    const v = ctx && ctx.versions;
    paintMessageRow(meta, {
      getText: () => (typeof hook.copyText === 'function' ? String(hook.copyText(vid) || '') : ''),
      copyLabel: LXT('service.copySubtitles'),
      rowClass: 'ytvocab-service-pill-model-btn',
      model: cleanupModel === null ? null : {
        label: subsModelLabel(cleanupModel, effort),
        title: LXT('service.reprocessModel'),
        onClick: null,
        picker: subsPickerConfig(hook, vid),
      },
      versions: v ? {
        idx: v.idx,
        total: v.total,
        prevTitle: LXT('chat.version.prev'),
        nextTitle: LXT('chat.version.next'),
        onPrev: () => subsSwitch(vid, -1),
        onNext: () => subsSwitch(vid, +1),
        onHover: subsWake,
      } : null,
    });
  }
  // Наведение на стрелку будит служебный процесс расширения заранее — как у
  // стрелок версий ответа (chat-surface.js wakeWorkerSoon).
  let subsWakeAt = 0;
  function subsWake() {
    const now = Date.now();
    if (now - subsWakeAt < 5000) return;
    subsWakeAt = now;
    try { chrome.runtime.sendMessage({ type: 'LEX_WAKE_PING' }, () => { void chrome.runtime.lastError; }); } catch (_) {}
  }

  // Элемент блока: показывает пересборку, пока она идёт, иначе выбранный
  // вариант. host — прогон, на месте которого блок стоит в ленте.
  function subsBlockElement(vid, host) {
    const redo = subsRedoFor(vid, host);
    const sel = subsSelected(vid);
    let shown = subsHostRecord(host);
    let versions = null;
    let noPrice = false;
    if (redo && redo.record) {
      shown = redo.record;
    } else if (sel) {
      const rec = subsRecordOfVariant(vid, sel, host);
      if (rec) shown = rec;
      else {
        const m = sel.meta || {};
        noPrice = true;
        shown = Object.assign({}, subsHostRecord(host), {
          type: m.type || host.type, model: m.model || '', effort: m.effort || null,
          cleanupModel: m.model || '', cleanupEffort: m.effort || null,
          // Вариант прогона кнопки Transcribe — очищенная расшифровка звука:
          // в m.model модель очистки, её и показывает кнопка модели.
          ...(m.transcribe === true ? { hasCleanup: true } : {}),
          ref: m.ref || null, runId: null, costUsd: null, costPending: false, failed: false,
        });
      }
      if (!redo && Number(sel.total) > 1) versions = { idx: Number(sel.idx) || 1, total: Number(sel.total) };
    }
    return createServicePillElement(shown, {
      subsVideo: vid, block: true, host, versions, noPrice,
      elsewhere: !noPrice && subsPaidElsewhere(shown, host),
    });
  }

  // Какой прогон стоит на экране, пока у ролика нет вариантов: последняя
  // обработка, которая не была пересборкой кнопкой. Пересборки до вариантов
  // нигде не сохранялись, а обработка после «Пересобрать субтитры этого видео»
  // или после сброса — сохранялась; в записи ролика лежит именно её текст.
  // Её подпись уходит серверу как вариант 1, и в её блок встаёт пересборка.
  // Красная запись оплаченного, но неудавшегося прогона текста не давала — на
  // экране не она; запись без метки хода и захвата серверу не опознать.
  function subsBaseIndex(hosts) {
    const pick = (labelledOnly) => {
      let best = -1;
      let bestTs = -Infinity;
      hosts.forEach((h, i) => {
        if (!h || h.reprocess === true || h.failed === true) return;
        if (labelledOnly && !h.ref && !h.capture) return;
        const ts = Number(h.ts) || 0;
        if (ts >= bestTs) { best = i; bestTs = ts; }
      });
      return best;
    };
    const labelled = pick(true);
    if (labelled >= 0) return labelled;
    const any = pick(false);
    return any >= 0 ? any : hosts.length - 1;
  }

  // Перерисовать блоки субтитров ролика во всех окнах. В каждой ленте — один
  // блок вариантов: первый прогон, ставший вариантом (или, пока идёт первая
  // пересборка, прогон, стоящий на экране, — subsBaseIndex); остальные
  // прогоны-варианты из ленты уходят, прогоны без варианта остаются своими
  // записями.
  // opts.carry — запись пересборки, которая только что стала вариантом, а в
  // ленте её узла нет (она стояла в блоке, пока шла): если в ленте, где стоял
  // блок, после перерисовки блока вариантов нет, он встаёт на месте прежнего
  // блока с ней. opts.carryPlain — оплаченная пересборка, которая вариантом не
  // стала: встаёт своей записью за прежним блоком, в каждой ленте, где он был.
  function rerenderSubsBlocks(vid, opts) {
    if (!vid) return;
    const o = opts || {};
    const byHistory = new Map();
    document.querySelectorAll('.ytvocab-chat-service-pill[data-subs-video]').forEach((el) => {
      if (el.dataset.subsVideo !== vid || !el.parentNode) return;
      if (!byHistory.has(el.parentNode)) byHistory.set(el.parentNode, []);
      byHistory.get(el.parentNode).push(el);
    });
    for (const els of byHistory.values()) {
      const hosts = els.map((el) => el._lexSubsHost || null);
      const prevBlockEl = els.find((el) => el.dataset.subsBlock === '1') || null;
      let blockAt = hosts.findIndex((h) => h && subsVariantOf(vid, h));
      const redoRec = subsRedoByVideo[vid] && subsRedoByVideo[vid].record;
      if (blockAt < 0 && redoRec && hosts.some((h) => subsSameLesson(redoRec, h))) {
        blockAt = subsBaseIndex(hosts.map((h) => (h === redoRec ? null : h)));
      }
      const lessonOf = (r) => hosts.some((h) => subsSameLesson(r, h));
      let carryBlock = null;
      if (blockAt < 0 && prevBlockEl && o.carry && subsVariantOf(vid, o.carry) && lessonOf(o.carry)) {
        carryBlock = subsBlockElement(vid, o.carry);
      }
      const carryPlain = (prevBlockEl && o.carryPlain && !subsVariantOf(vid, o.carryPlain) && lessonOf(o.carryPlain))
        ? createServicePillElement(o.carryPlain, { subsVideo: vid }) : null;
      els.forEach((el, i) => {
        const h = hosts[i];
        if (!h) return;
        const extra = (el === prevBlockEl) ? [carryBlock, carryPlain].filter(Boolean) : [];
        let next;
        if (i === blockAt) next = subsBlockElement(vid, h);
        else if (blockAt >= 0 && subsVariantOf(vid, h)) next = null;
        // Запись пересборки, которая идёт или стала вариантом, живёт в блоке.
        else if (blockAt >= 0 && redoRec === h) next = null;
        else {
          const rec = subsHostRecord(h);
          next = createServicePillElement(rec, { subsVideo: vid, host: h, elsewhere: subsPaidElsewhere(rec, h) });
        }
        if (next) el.replaceWith(next, ...extra);
        else if (extra.length) el.replaceWith(...extra);
        else el.remove();
      });
    }
  }

  // Сервер назвал варианты ролика (открытие беседы, пересборка, стрелка).
  function noteSubsVariants(vid, brief, opts) {
    if (!vid || !brief || !Array.isArray(brief.variants)) return;
    // Прогоны ролика из всех уроков приносит только дверь чтения; ответы
    // пересборки и выбора варианта их не несут — тогда известное остаётся. В
    // память записей по метке хода кладём только то, чего там нет: запись
    // своей ленты и живая запись этой вкладки главнее.
    if (Array.isArray(brief.runs)) {
      subsRunsByVideo[vid] = brief.runs
        .filter((e) => e && typeof e === 'object')
        .map((e) => servicePillRecordFromCharge(e));
      for (const r of subsRunsByVideo[vid]) {
        if (r.ref && !subsRecordByRef.has(String(r.ref))) noteSubsRecord(r);
      }
    }
    subsVariantsByVideo[vid] = {
      head: brief.head || null,
      variants: brief.variants
        .filter((v) => v && v.uid)
        .map((v) => ({
          uid: String(v.uid), idx: Number(v.idx) || 0, total: Number(v.total) || 0, at: v.at || null,
          meta: (v.meta && typeof v.meta === 'object') ? v.meta : {},
        }))
        .sort((a, b) => a.idx - b.idx),
    };
    rerenderSubsBlocks(vid, opts);
  }

  // То, что стоит на экране сейчас, — чем оно было получено. Первая пересборка
  // ролика отдаёт это серверу: стоящие субтитры становятся вариантом 1, и
  // блок узнает его прогон и цену. Это прогон subsBaseIndex среди записей о
  // субтитрах ролика в первой ленте, где они есть.
  // skipCapture — прогон, который сам становится новым вариантом (кнопка
  // Transcribe в разделе Debug): его запись уже стоит в ленте, но вариант 1 —
  // то, что было на экране до него.
  function subsBaseMeta(vid, skipCapture) {
    const els = Array.from(document.querySelectorAll('.ytvocab-chat-service-pill[data-subs-video]'))
      .filter((x) => x.dataset.subsVideo === vid && x._lexSubsHost);
    if (!els.length) return null;
    const first = els[0].parentNode;
    const hosts = els.filter((x) => x.parentNode === first).map((x) => x._lexSubsHost)
      .filter((h) => !(skipCapture && h && h.capture && String(h.capture) === String(skipCapture)));
    if (!hosts.length) return null;
    const h = hosts[subsBaseIndex(hosts)] || null;
    return subsMetaOfHost(h);
  }
  function subsMetaOfHost(h) {
    if (!h) return null;
    return {
      type: h.type || null,
      model: (h.type === 'asr' ? h.cleanupModel : h.model) || null,
      effort: (h.type === 'asr' ? h.cleanupEffort : h.effort) || null,
      ref: h.ref || null,
      capture: h.capture || null,
    };
  }
  // Подпись записи прогона по его захвату — последней в первой ленте, где он
  // есть, или null. Кнопка Transcribe даёт её своему варианту: по метке хода
  // блок узнаёт в ленте запись варианта и его цену.
  function subsRunMeta(vid, capture) {
    if (!vid || !capture) return null;
    const els = Array.from(document.querySelectorAll('.ytvocab-chat-service-pill[data-subs-video]'))
      .filter((x) => x.dataset.subsVideo === vid && x._lexSubsHost);
    if (!els.length) return null;
    const first = els[0].parentNode;
    const own = els.filter((x) => x.parentNode === first).map((x) => x._lexSubsHost)
      .filter((h) => h && h.capture && String(h.capture) === String(capture) && h.failed !== true);
    return own.length ? subsMetaOfHost(own[own.length - 1]) : null;
  }

  // Пересборка кнопкой началась (content.js runReprocess): её запись встанет в
  // блок, а не вторым блоком; стрелки на это время не работают.
  function noteSubsRedoStart(vid, runId) {
    if (!vid || !runId) return;
    subsRedoByVideo[vid] = { runId, record: null };
    rerenderSubsBlocks(vid);
  }
  // Пересборка закончилась. Стала вариантом — блок показывает его (сервер уже
  // сделал его выбранным). Не стала (отказ, сбой) — блок возвращается к
  // выбранному варианту, а оплаченная работа, если деньги ушли, стоит своей
  // записью за блоком.
  function noteSubsRedoEnd(vid, runId, res) {
    const redo = subsRedoByVideo[vid];
    if (redo && (!runId || redo.runId === runId)) delete subsRedoByVideo[vid];
    const rec = (redo && redo.record) || findServicePillByRunId(vid, runId);
    const variant = res && res.variant;
    if (variant && variant.brief) {
      if (rec && res.ref && !rec.ref) rec.ref = res.ref;
      noteSubsRecord(rec);
      noteSubsVariants(vid, variant.brief, { carry: rec || null });
      return;
    }
    const billed = !!(rec && (rec.failed || rec.costPending || Number(rec.costUsd) > 0));
    rerenderSubsBlocks(vid, { carryPlain: billed ? rec : null });
  }

  // Стрелка: сразу ставим соседний вариант выбранным в блоке, субтитры на
  // экране меняет ответ сервера (content.js). Сервер не записал выбор —
  // возвращаем прежний: на экране он и остался.
  function subsSwitch(vid, delta) {
    const V = subsVariantsByVideo[vid];
    const sel = subsSelected(vid);
    const hook = (typeof window !== 'undefined') ? window.__lexPreprocessModelPicker : null;
    if (!V || !sel || subsRedoByVideo[vid] || !hook || typeof hook.selectVariant !== 'function') return;
    const target = V.variants[V.variants.indexOf(sel) + delta];
    if (!target) return;
    const prevHead = V.head;
    V.head = target.uid;
    rerenderSubsBlocks(vid);
    const revert = () => {
      const cur = subsVariantsByVideo[vid];
      if (cur && cur.head === target.uid) { cur.head = prevHead; rerenderSubsBlocks(vid); }
      console.warn('[lex-subs] variant switch was not saved — the previous variant stays');
    };
    Promise.resolve(hook.selectVariant(vid, target.uid))
      .then((res) => { if (res && res.ok && res.brief) noteSubsVariants(vid, res.brief); else revert(); })
      .catch(revert);
  }

  // ── Подсказки к числам плашки времени ────────────────────────────────────
  //
  // Числа плашки («0.7, 0.3, 0.7, 1.3, 0.7 = 3.7») подписаны: наведение на
  // число рассказывает, что за отрезок это был. Подсказка своя, а не штатный
  // title: у браузера задержка около секунды, а числа читаются подряд — пока
  // ждёшь подсказку, успеваешь забыть, к какому числу она относится.
  //
  // Задача ровно та же, что у подсказки к «?» в попапе настроек, и решается
  // так же (positionKnobTip в settings-popover.js): рамка, в которую надо
  // попасть, — не вьюпорт, а окно Lex, поэтому чистым CSS не выходит и место
  // считается руками. Отличие одно: узел лежит на body с position: fixed —
  // иначе его режет лента (overflow-x: clip, overflow-y: auto). Пока подсказка
  // рисовалась на ::after прямо в ленте, у плашки, оказавшейся ПЕРВОЙ в ленте,
  // места сверху не было (замерено: 49 px под подсказку высотой 82 px), и её
  // верх уходил под соседнее окно — читались только нижние строки.
  //
  // Сверху, не влезло — снизу, не влезло нигде — прижимаем к ближней границе
  // рамки. Вбок — по центру числа, тоже в пределах рамки. Заодно ушёл прежний
  // костыль «отсчёт от левого края чипа»: вбок подсказку больше ничто не режет.
  const TIMING_TIP_GAP = 6;   // зазор между числом и подсказкой
  const TIMING_TIP_EDGE = 8;  // отступ от края рамки
  const TIMING_TIP_SELECTOR = '.ytvocab-timing-part[data-lex-tip]';

  let timingTipEl = null;
  let timingTipAnchor = null;

  function timingTipNode() {
    if (timingTipEl && timingTipEl.isConnected) return timingTipEl;
    timingTipEl = document.createElement('div');
    timingTipEl.className = 'ytvocab-timing-tip';
    (document.body || document.documentElement).appendChild(timingTipEl);
    return timingTipEl;
  }

  // Рамка, за которую подсказку не пускаем. Считать её обходом ВСЕХ предков с
  // overflow нельзя: окно Lex позиционировано (absolute), и предки, из коробки
  // которых оно вышло, его не режут — на YouTube это body и html, у которых
  // высота 0, и «места снизу» получалось бы минус полтысячи пикселей.
  // Поэтому, как и у подсказки в настройках, рамку берём по имени: лента, а
  // если её нет — само окно.
  function timingTipBounds(part) {
    const box = part.closest('.ytvocab-chat-history')
      || part.closest('.ytvocab-explain-panel, .ytvocab-pron-mini-chat, .ytvocab-word-popup');
    const r = box ? box.getBoundingClientRect() : null;
    const vw = window.innerWidth || 0;
    const vh = window.innerHeight || 0;
    // Пересечение с вьюпортом, а не голая рамка: окно может стоять частично за
    // экраном, и за краем экрана подсказка так же нечитаема.
    return {
      left: (r ? Math.max(r.left, 0) : 0) + TIMING_TIP_EDGE,
      right: (r ? Math.min(r.right, vw) : vw) - TIMING_TIP_EDGE,
      top: (r ? Math.max(r.top, 0) : 0) + TIMING_TIP_EDGE,
      bottom: (r ? Math.min(r.bottom, vh) : vh) - TIMING_TIP_EDGE,
    };
  }

  function placeTimingTip() {
    if (!timingTipAnchor || !timingTipEl) return;
    if (!timingTipAnchor.isConnected) { hideTimingTip(); return; }
    // Число внутри подсказки цены: вторая подсказка встаёт над (или под) всей
    // первой, а не над числом — иначе закрывает строку с моделью. Рамка — та
    // же лента, что у цены: сама подсказка цены лежит на body.
    const inCost = costTipEl && costTipEl.contains(timingTipAnchor) && costTipAnchor;
    placeTipNear(timingTipEl, timingTipAnchor, inCost ? costTipEl : null, inCost ? costTipAnchor : null);
  }

  // Общая раскладка обеих подсказок (чисел и цены): сверху от якоря, не
  // влезло — снизу, в пределах рамки окна Lex.
  function placeTipNear(tipEl, anchor, vAnchor, boundsOf) {
    const timingTipEl = tipEl;
    const timingTipAnchor = anchor;
    const b = timingTipBounds(boundsOf || timingTipAnchor);
    // Прижимаем ширину к тому, что реально осталось от рамки, ДО замера —
    // иначе на узкой рамке (попап слова, мини-чат) даже max-width из CSS мог
    // оказаться шире неё, и левый/правый зажим ниже был бы бессилен: сузить
    // сам элемент он не умеет, только двигает его. Без этого длинная
    // однострочная подсказка вылезала за правый край панели молча. 280 —
    // тот же предел читаемой ширины, что и в CSS; здесь он на случай, если
    // рамка ещё уже него.
    timingTipEl.style.maxWidth = Math.max(40, Math.min(280, Math.round(b.right - b.left))) + 'px';
    const w = timingTipEl.offsetWidth;
    const h = timingTipEl.offsetHeight; // размер от координат не зависит — меряем до сдвига
    const hr = timingTipAnchor.getBoundingClientRect();
    const vr = vAnchor ? vAnchor.getBoundingClientRect() : hr;
    const ar = { left: hr.left, width: hr.width, top: vr.top, bottom: vr.bottom };

    let left = ar.left + ar.width / 2 - w / 2;
    if (left + w > b.right) left = b.right - w;
    if (left < b.left) left = b.left;

    let top = ar.top - TIMING_TIP_GAP - h;
    if (top < b.top) {
      const below = ar.bottom + TIMING_TIP_GAP;
      if (below + h <= b.bottom) top = below;
      else top = Math.max(b.top, b.bottom - h);
    }

    timingTipEl.style.left = Math.round(left) + 'px';
    timingTipEl.style.top = Math.round(top) + 'px';
  }

  function showTimingTip(part) {
    const text = (part && part.dataset) ? (part.dataset.lexTip || '') : '';
    if (!text) return;
    const tip = timingTipNode();
    tip.textContent = text;
    tip.style.display = 'block';
    timingTipAnchor = part;
    placeTimingTip();
  }

  function hideTimingTip() {
    timingTipAnchor = null;
    if (timingTipEl) timingTipEl.style.display = 'none';
  }

  // Делегируем на document: плашки приходят и уходят вместе с сообщениями, и
  // вешать по слушателю на каждое число значит держать их сотнями.
  document.addEventListener('mouseover', (e) => {
    const t = e.target;
    const part = (t && typeof t.closest === 'function') ? t.closest(TIMING_TIP_SELECTOR) : null;
    if (part === timingTipAnchor) return;
    if (part) showTimingTip(part);
    else if (timingTipAnchor) hideTimingTip();
  }, true);
  // Курсор ушёл за пределы окна — mouseover больше не придёт, прятать некому.
  document.addEventListener('mouseout', (e) => {
    if (timingTipAnchor && !e.relatedTarget) hideTimingTip();
  }, true);
  // Лента едет под курсором — число уезжает, подсказка обязана ехать за ним.
  document.addEventListener('scroll', () => { if (timingTipAnchor) placeTimingTip(); }, true);
  window.addEventListener('resize', hideTimingTip);

  // ── Подсказка к цене под ответом ─────────────────────────────────────────
  //
  // Под ответом из технических пилюль осталась одна цена; модель, её уровень
  // размышления и разбивка времени переехали в подсказку к ней. Содержимое —
  // не текст, а узлы: числа времени внутри подсказки — те же
  // .ytvocab-timing-part, и наведение на них поднимает вторую подсказку
  // (механика выше, её узел лежит слоем выше этого).
  //
  // Поэтому эта подсказка, в отличие от подсказки чисел, ловит мышь: курсор
  // должен дойти от цены до чисел внутри неё. Переход через зазор между ценой
  // и подсказкой прощается короткой задержкой перед скрытием.
  //
  // Кто рисует цену, вешает на узел pill._lexCostTip = () => Node | null.
  const COST_TIP_HIDE_DELAY_MS = 180;
  let costTipEl = null;
  let costTipAnchor = null;
  let costTipHideTimer = null;

  function costTipNode() {
    if (costTipEl && costTipEl.isConnected) return costTipEl;
    costTipEl = document.createElement('div');
    costTipEl.className = 'ytvocab-timing-tip ytvocab-cost-tip';
    (document.body || document.documentElement).appendChild(costTipEl);
    return costTipEl;
  }
  function showCostTip(pill) {
    const content = pill._lexCostTip();
    if (!content) return;
    const tip = costTipNode();
    tip.textContent = '';
    tip.appendChild(content);
    tip.style.display = 'block';
    costTipAnchor = pill;
    placeTipNear(tip, pill);
  }
  function hideCostTip() {
    clearTimeout(costTipHideTimer);
    costTipHideTimer = null;
    costTipAnchor = null;
    if (costTipEl) costTipEl.style.display = 'none';
    // Вторая подсказка висит на числе из первой — уходит вместе с ней.
    if (timingTipAnchor && costTipEl && costTipEl.contains(timingTipAnchor)) hideTimingTip();
  }
  document.addEventListener('mouseover', (e) => {
    const t = e.target;
    if (!t || typeof t.closest !== 'function') return;
    if (costTipEl && costTipEl.contains(t)) {
      clearTimeout(costTipHideTimer); costTipHideTimer = null;
      return;
    }
    const pill = t.closest('.ytvocab-chat-msg-cost');
    if (pill && typeof pill._lexCostTip === 'function') {
      clearTimeout(costTipHideTimer); costTipHideTimer = null;
      if (pill !== costTipAnchor) showCostTip(pill);
      return;
    }
    if (costTipAnchor && !costTipHideTimer) {
      costTipHideTimer = setTimeout(hideCostTip, COST_TIP_HIDE_DELAY_MS);
    }
  }, true);
  document.addEventListener('mouseout', (e) => {
    if (costTipAnchor && !e.relatedTarget) hideCostTip();
  }, true);
  document.addEventListener('scroll', (e) => {
    if (!costTipAnchor) return;
    if (!costTipAnchor.isConnected) { hideCostTip(); return; }
    placeTipNear(costTipEl, costTipAnchor);
  }, true);
  window.addEventListener('resize', hideCostTip);

  // Содержимое подсказки цены: строка на каждую модель, сделавшую работу, и
  // разбивка времени (узел renderTimingChip или null) под ними.
  //
  // Моделей может быть больше одной, потому что одна запись в ленте иногда
  // покрывает две РАЗНЫЕ работы двух разных моделей. Сейчас такая запись одна —
  // «Subtitle processing (transcribed)»: звук ролика расшифровала распознавалка,
  // а её текст разобрала модель очистки, и на экране стоит общая сумма. Одно
  // имя в подсказке скрывало половину работы и всю её цену, поэтому строка
  // модели знает и свою долю суммы: «Deepgram nova-3 · $0.04».
  //
  // models: [{ label, effort, usd }, …] — label обязателен, остальное нет.
  // Доля не указана (обычный ход учителя, где модель одна и цена одна) — цена
  // в строке не пишется: она и так стоит на самой пилюле.
  function buildCostTipContent(models, timingNode, note) {
    const box = document.createElement('div');
    (Array.isArray(models) ? models : []).forEach((m) => {
      if (!m || !m.label) return;
      const line = document.createElement('div');
      line.className = 'ytvocab-cost-tip-model';
      // Ступень «не размышлять» не пишется — одно имя, как в меню «+».
      // Ступень пишется всегда, включая «none» — как на кнопках выбора модели.
      let text = m.effort ? m.label + ' · ' + m.effort : m.label;
      if (typeof m.usd === 'number' && Number.isFinite(m.usd)) text += ' · ' + formatCost(m.usd);
      line.textContent = text;
      box.appendChild(line);
    });
    if (timingNode) box.appendChild(timingNode);
    // Строка-пояснение под всем остальным: чья это цена, если не этого урока.
    if (note) {
      const line = document.createElement('div');
      line.className = 'ytvocab-cost-tip-note';
      line.textContent = note;
      box.appendChild(line);
    }
    return box.childNodes.length ? box : null;
  }

  // Цена под ответом — ОДИН строитель на все три места, где она стоит:
  // текстовый ответ учителя (chat-surface.js), служебная запись в ленте
  // (обработка субтитров, распознавание звука, диктовка —
  // createServicePillElement ниже) и голосовой ответ. На экране только сумма;
  // модель с уровнем размышления и разбивка времени — в подсказке к ней. Это
  // прибор разработчика: у обычного человека цену прячет .ytvocab-hide-tech.
  // Раньше каждое место собирало свои пилюли модели, времени и цены, и правка
  // вида легла только в первое — под служебными записями остался старый.
  //
  // opts: { usd, modelLabel, effort, timing: () => Node | null, className, note }
  // timing — фабрика, а не узел: подсказка собирается заново на каждый показ,
  // один и тот же узел не может жить в двух подсказках.
  function pricePill(opts) {
    const o = opts || {};
    const pill = document.createElement('div');
    pill.className = 'ytvocab-chat-msg-cost' + (o.className ? ' ' + o.className : '');
    const usd = (typeof o.usd === 'number' && Number.isFinite(o.usd)) ? o.usd : null;
    // Цены нет — '$?', никогда не $0: деньги ушли в любом случае.
    pill.textContent = formatCost(usd);
    if (usd != null) pill.dataset.lexUsd = String(usd);
    setCostTip(pill, o);
    return pill;
  }
  // Подсказка к цене: «модель · уровень» и разбивка времени. Одно место, где
  // она вешается на узел, — и для нового узла (pricePill), и для уже стоящего
  // (applyCostPill под голосовым ответом).
  function setCostTip(pill, tip) {
    const o = tip || {};
    // Одна модель (ход учителя, голос, диктовка) описывается парой
    // modelLabel/effort — она сводится к списку из одной строки без цены, и
    // подсказка у этих мест не меняется ни на знак. Несколько моделей
    // (запись с расшифровкой и очисткой) приходят готовым списком `models`.
    const models = Array.isArray(o.models) && o.models.length
      ? o.models
      : [{ label: o.modelLabel || '', effort: o.effort || null }];
    pill._lexCostTip = () => buildCostTipContent(models,
      (typeof o.timing === 'function') ? o.timing() : null, o.note || null);
  }
  // ── Строка под сообщением ленты — ОДНА на ответ учителя и на блок «Subtitles» ──
  //
  // [модель · уровень ▾] [скопировать] [‹ i / n ›] и правее — цена (прибор
  // разработчика). Кнопки рисует общий LexAnswerRow (он же у страницы
  // lex-me.club/app), цену — pricePill выше; складываются они в строку только
  // здесь. Под ответом учителя её зовёт chat-surface.js (decorateAnswerRows —
  // строка и версии, paintReplyPrice — цена), под блоком «Subtitles» —
  // createServicePillElement. Правка вида строки — здесь, и она сразу действует
  // в обоих местах (задание 2026-09-23: у блока субтитров была своя копия).
  //
  // host — контейнер строки: подвал пузыря ответа или низ блока. spec, каждое
  // поле — «нет» значит не трогать:
  //   getText    — что копирует «скопировать»; без него строка не заводится
  //                (вызов «только цена» строку не создаёт);
  //   copyLabel, rowClass — подпись копирования, доп. класс строки;
  //   model      — { label, title, onClick?, picker? } | null (кнопки нет);
  //                picker — меню моделей (LexModelPickerDropdown), вешается на
  //                кнопку один раз;
  //   versions   — как у LexAnswerRow.setVersions | null (переключателя нет);
  //   price      — узел или { usd, modelLabel, effort, models, timing,
  //                className } | null (цены нет).
  function paintMessageRow(host, spec) {
    if (!host) return null;
    const s = spec || {};
    const AR = (typeof window !== 'undefined') ? window.LexAnswerRow : null;
    let row = host.querySelector(':scope > .lex-answer-row');
    if (!row && AR && typeof s.getText === 'function') {
      row = AR.create({ getText: s.getText, copyLabel: s.copyLabel });
      if (s.rowClass) String(s.rowClass).split(/\s+/).filter(Boolean).forEach((c) => row.classList.add(c));
      host.insertBefore(row, host.firstChild);
    }
    if (row && AR && s.model !== undefined) {
      const btn = AR.setModel(row, s.model);
      // Меню моделей — один раз на кнопку: mount вешает свой обработчик
      // нажатия, и второй превратил бы нажатие в «открыть и сразу закрыть».
      const dd = (typeof window !== 'undefined') ? window.LexModelPickerDropdown : null;
      if (btn && s.model && s.model.picker && dd && btn.dataset.lexPickerMounted !== '1') {
        dd.mount(btn, s.model.picker);
        btn.dataset.lexPickerMounted = '1';
      }
    }
    if (row && AR && s.versions !== undefined) AR.setVersions(row, s.versions);
    if (s.price !== undefined) {
      const old = host.querySelector(':scope > .ytvocab-chat-msg-cost');
      if (old) old.remove();
      if (s.price) host.appendChild(s.price.nodeType === 1 ? s.price : pricePill(s.price));
    }
    return row;
  }

  // Время голосового ответа для подсказки к цене: одно число — до первого звука.
  function voiceAnswerTimingNode(ttfAudioMs) {
    if (typeof ttfAudioMs !== 'number' || !Number.isFinite(ttfAudioMs)) return null;
    return renderTimingChip({ total: { ms: ttfAudioMs, tip: LXT('service.voiceAnswerTime') } });
  }

  // Единый чип времени — ОДНО место, которое решает, как секунды выглядят на
  // экране: точка внутри числа, запятая между слагаемыми, «=» перед итогом,
  // один знак после точки, мгновенная подсказка у каждого числа (эта же
  // TIMING_TIP_SELECTOR-механика выше). Арифметика (что с чем складывается,
  // какое слагаемое как округляется) сюда не переехала — она разная у разных
  // мест и обоснована каждый раз в своём комментарии; эта функция получает уже
  // готовые миллисекунды и только рисует.
  //
  // spec = {
  //   parts: [{ ms, tip, paren:{ms,tip} }, …],  — слагаемые через запятую;
  //   total: { ms, tip, paren:{ms,tip} } | null, — после «=» (или единственное
  //     число, если parts пуст/не передан);
  //   mark: { text, tip } | null,                — короткая пометка в конце
  //     строки после « · » (сейчас — только запоздавший посев голосовой связи).
  // }
  // paren — «(число)» СРАЗУ ЗА тем слагаемым или итогом, к которому оно
  // относится: это и есть разница между «настоящее время по часам» (paren на
  // итоге) и «своё время назвал провайдер» (paren на слагаемом) — вид один и
  // тот же, а к чему он приклеен, видно по месту, плюс у каждого своя подсказка.
  function fmtTimingNum(ms) {
    return (Math.max(0, Number(ms) || 0) / 1000).toFixed(1);
  }
  function timingPartNode(text, tip) {
    const sp = document.createElement('span');
    sp.className = 'ytvocab-timing-part';
    sp.textContent = text;
    if (tip) sp.dataset.lexTip = tip;
    return sp;
  }
  function appendTimingParen(container, paren) {
    if (!paren || !Number.isFinite(paren.ms)) return;
    container.appendChild(document.createTextNode(' '));
    container.appendChild(timingPartNode('(' + fmtTimingNum(paren.ms) + ')', paren.tip));
  }
  function renderTimingChip(spec) {
    const tp = document.createElement('div');
    tp.className = 'ytvocab-chat-msg-timing';
    const parts = (spec && Array.isArray(spec.parts)) ? spec.parts : [];
    parts.forEach((p, i) => {
      if (i > 0) tp.appendChild(document.createTextNode(', '));
      tp.appendChild(timingPartNode(fmtTimingNum(p.ms), p.tip));
      appendTimingParen(tp, p.paren);
    });
    const total = spec && spec.total;
    if (total && Number.isFinite(total.ms)) {
      if (parts.length) tp.appendChild(document.createTextNode(' = '));
      tp.appendChild(timingPartNode(fmtTimingNum(total.ms), total.tip));
      appendTimingParen(tp, total.paren);
    }
    if (spec && spec.mark && spec.mark.text) {
      tp.appendChild(document.createTextNode(' · '));
      tp.appendChild(timingPartNode(spec.mark.text, spec.mark.tip));
    }
    return tp;
  }

  // Build the DOM element for one service pill (subtitle preprocess, ASR caption
  // fallback, or mic dictation). ALL types render as a teacher-style message: a
  // text line with the model / time / cost shown as SEPARATE pills below (same
  // classes as the answer footer). preprocess shows "Обработка субтитров
  // (родные)", asr shows "Обработка субтитров (транскрибация)" — the header
  // discloses the source (v1.66.0); dictation shows "Диктовка". Keeps the
  // .ytvocab-chat-service-pill base class so the append / replay / anchor
  // plumbing AND the hide-tech whole-block hide are untouched; the --message
  // modifier does the message + separate-pills layout. (v1.5.249 introduced this
  // for preprocess; the old combined one-liner "• Category · Model · Ns · $" is
  // gone — every service pill is a message block now.)
  function createServicePillElement(record, ctx) {
    const c = ctx || {};
    const type = (record && record.type) || '';
    const el = document.createElement('div');
    el.className = 'ytvocab-chat-service-pill ytvocab-chat-service-pill--message';
    el.dataset.servicePill = type;
    if (Number.isFinite(record.ts)) el.dataset.ts = String(record.ts);
    // Метка прогона на узле: по ней плашку находят, чтобы дописать в неё цену,
    // когда обработка закончилась.
    if (record.runId) el.dataset.runId = String(record.runId);
    if (record.entryKey) el.dataset.lexEntryKey = String(record.entryKey);
    // Запись о субтитрах ролика: по этим меткам блок вариантов находит себя в
    // ленте (rerenderSubsBlocks). host — прогон, на месте которого запись стоит.
    const subsVid = isSubsRecord(record) ? (c.subsVideo || subsVideoOfRecord(record)) : null;
    if (subsVid) {
      el.dataset.subsVideo = subsVid;
      el._lexSubsHost = c.host || record;
      if (c.block) el.dataset.subsBlock = '1';
    }
    const text = document.createElement('div');
    text.className = 'ytvocab-chat-service-pill-text';
    // v1.66.0: the header discloses the subtitle source — native YouTube tracks
    // vs our Groq transcription — so we no longer need to ask up front which one
    // to use. "Обработка субтитров (родные)" / "(транскрибация)". A standalone
    // preprocess pill for ASR-sourced subtitles (record.asrSource — e.g. a
    // re-run after the acquisition pill already rendered) is labelled
    // "(транскрибация)" too, not "(родные)".
    text.textContent = (type === 'dictation') ? LXT('cost.dictation')
      : (type === 'voice_connect') ? LXT('service.voiceConnect')
      // Деньги за разговор, поднятые с сервера одной строкой на весь звонок:
      // так приходит отчёт приложения (Gemini Live и всё, к чему слушатель
      // звонка не подключается). Там, где считает слушатель, цена каждого хода
      // стоит под ответом учителя, и этой записи не бывает.
      : (type === 'voice') ? LXT('service.voice')
      // Один заголовок на обе записи о субтитрах — «Субтитры» (решение
      // владельца 2026-09-20). Откуда взялся текст, в заголовке больше не
      // пишется: раньше стояло «(родные)» и «(транскрибация)», и человеку это
      // не говорило ничего, что нельзя прочесть ниже. Кто расшифровывал и кто
      // чистил, видно в подсказке к цене, по строке на модель.
      : (type === 'asr' || type === 'preprocess' || record.asrSource) ? LXT('service.subtitles')
      // Вид, которого эта версия не знает: новый оплаченный вызов с ключом
      // беседы, который list_chat_charges отдаёт как есть. Подписываем его
      // своим именем, а не выдаём за обработку субтитров.
      : LXT('service.other', { kind: type || '?' });
    // Billed-but-failed run (record.failed): the call was debited server-side
    // but produced no usable subtitles — say so instead of hiding the spend.
    if (record.failed) {
      el.classList.add('ytvocab-chat-service-pill--failed');
      text.textContent += ' · ' + LXT('service.failed');
    }
    el.appendChild(text);
    const meta = document.createElement('div');
    meta.className = 'ytvocab-chat-service-pill-meta';
    const modelLabel = bareModelLabel(record.model);
    // Кнопка стоит там, где в записи есть работа очистки, — а не у одного
    // заранее названного вида записи. Раньше здесь стояло «type ===
    // 'preprocess'», и запись «(transcribed)» оставалась без кнопки, хотя
    // очистку делала точно такую же.
    const cleanupModel = cleanupModelOfRecord(record);
    // Строка под блоком «Subtitles» — та же, что под ответом учителя
    // (paintMessageRow): модель с уровнем, «скопировать», стрелки вариантов;
    // цена встаёт правее неё (putPrice ниже).
    if (subsVid) paintSubsRow(meta, record, subsVid, c);
    // Строки моделей подсказки. Одна работа — одна строка без цены (цена и так
    // на пилюле). Две работы в одной записи (расшифровка звука + очистка её
    // текста) — две строки, и у каждой своя доля суммы: иначе из общей цифры не
    // видно, что распознавалка стоит дороже разбора.
    const tipModels = (() => {
      const asrUsd = Number.isFinite(record.asrCostUsd) ? record.asrCostUsd : null;
      const sumUsd = Number.isFinite(record.costUsd) ? record.costUsd : null;
      // Ступень размышления стоит рядом с именем — ровно как под ответом
      // учителя: подсказку строит один и тот же кусок, и расходиться им
      // незачем. Ступени нет у распознавалки звука (её там не бывает) и у
      // модели, которая не размышляет.
      if (type !== 'asr' || cleanupModel === null) {
        return [{ label: modelLabel, effort: record.effort || null }];
      }
      const cleanupUsd = Number.isFinite(record.cleanupCostUsd)
        ? record.cleanupCostUsd
        : ((asrUsd != null && sumUsd != null) ? Math.max(0, sumUsd - asrUsd) : null);
      return [
        { label: modelLabel, effort: null, usd: asrUsd },
        { label: bareModelLabel(cleanupModel), effort: record.cleanupEffort || null, usd: cleanupUsd },
      ];
    })();
    // Под записью — одна цена тем же строителем, что под ответом учителя
    // (pricePill): модели и разбивка времени — в подсказке к ней. Разбивка
    // собирается заново на каждый показ подсказки из того же описания.
    // Цена — в ту же строку, правее кнопок. Вариант, оплаченный в другом уроке
    // этого ролика, цены под блоком не несёт (c.noPrice).
    const putPrice = (node) => { if (!c.noPrice) paintMessageRow(meta, { price: node }); };
    const servicePrice = (timingSpec) => pricePill({
      usd: Number.isFinite(record.costUsd) ? record.costUsd : null,
      models: tipModels,
      timing: timingSpec ? () => renderTimingChip(timingSpec) : null,
      // Прогон оплачен в другом уроке этого ролика (блок в уроке без своих
      // прогонов, вариант из другого урока): в итоге этого урока его нет.
      note: c.elsewhere ? LXT('service.paidElsewhere') : null,
    });
    // Timing. An ASR pill with per-stage data shows ONE chip spelling out the
    // sum: "0.4, 1.0, 2.7 = 4.1" — each addend is a hover-labelled span
    // (link / download / transcribe). The total is the sum of the DISPLAYED
    // (rounded) addends so the equation always reads consistently. Every other
    // pill (and ASR without stage data) keeps its single duration chip.
    const linkMs = Number.isFinite(record.linkMs) ? record.linkMs : null;
    const downloadMs = Number.isFinite(record.downloadMs) ? record.downloadMs : null;
    const preprocessMs = Number.isFinite(record.preprocessMs) ? record.preprocessMs : null;
    // Honest wall-clock "click → first rendered subtitle" — shown in parentheses
    // next to the sum. It can't be under-reported by a hidden stage.
    const realMs = Number.isFinite(record.realMs) ? record.realMs : null;
    // Голосовая связь: три отрезка подряд, покрывающие окно без щелей.
    const micMs = Number.isFinite(record.micMs) ? record.micMs : null;
    const serverMs = Number.isFinite(record.serverMs) ? record.serverMs : null;
    const mediaMs = Number.isFinite(record.mediaMs) ? record.mediaMs : null;
    // Посев истории — не слагаемое, а отдельная пометка. См. ниже, где она
    // считается: на экране она есть, только когда посев кончился позже, чем
    // то, что уже стоит в строке.
    const seedMs = Number.isFinite(record.seedMs) ? record.seedMs : null;
    const dur = Math.max(0, Number(record.durationMs) || 0);
    // ── Обработка субтитров: пять слагаемых и целое ──────────────────────
    //
    //     0.9, 0.1, 0.0, 1.4, 0.3 = 2.7
    //
    //   1 — получение субтитров: кэш, дорожки, перехват, нарезка;
    //   2 — вход и сессия: пропуск, сессия, сборка текста для модели;
    //   3 — сервер: подготовка;
    //   4 — сервер: ожидание модели;
    //   5 — сеть и браузер, вычитанием: целое минус первые четыре;
    //   6 — после «=» целое: от начала работы до первого предложения на экране.
    //
    // Числа 1, 2 и 6 сняты часами УСТРОЙСТВА (страница и фоновый воркер — один
    // и тот же Date.now()), числа 3 и 4 — часами СЕРВЕРА, и ни одно из них не
    // получено вычитанием разных часов. Единственное такое вычитание — число 5,
    // и оно живёт только на экране: дорога туда-обратно по определению
    // начинается на одних часах и кончается на других.
    //
    // Арифметика сходится по построению, и вот как. Округляем не сами отрезки,
    // а ГРАНИЦЫ между ними, и показываем разности соседних границ. Округление
    // не переставляет границы местами, поэтому все пять разностей неотрицательны
    // и в сумме дают ровно округлённое целое — при любых входных числах.
    //
    // Округлять каждый отрезок по себе было бы неверно: четыре ошибки
    // округления по полдесятой каждая складываются в четверть секунды, и когда
    // «сеть и браузер» короче этой четверти, пять чисел на экране перестают
    // давать шестое. Проверено перебором — расхождение ловится сразу.
    //
    // Ожидание рекламы в числах не участвует: content.js вычел его ещё до того,
    // как выложил числа 1 и 6.
    //
    // Хотя бы одного числа нет — непотоковый путь (там кадра с серверными
    // часами не бывает), прогон без единого нарисованного предложения, плашка
    // из истории — показываем одно число, как раньше.
    const subAcquire = Number.isFinite(record.acquireMs) ? record.acquireMs : null;
    const subEnter = Number.isFinite(record.enterMs) ? record.enterMs : null;
    const subPrep = Number.isFinite(record.serverPrepMs) ? record.serverPrepMs : null;
    const subModel = Number.isFinite(record.serverModelMs) ? record.serverModelMs : null;
    const subTotal = Number.isFinite(record.totalMs) ? record.totalMs : null;
    // Пересборка по требованию человека: те же правила, без первого числа —
    // «получения субтитров» у неё нет (субтитры на руках). Слагаемых четыре.
    const noAcquire = record.reprocess === true;
    if (type === 'preprocess'
        && (subAcquire != null || noAcquire) && subEnter != null && subPrep != null
        && subModel != null && subTotal != null) {
      // Десятые целым числом — чтобы складывалось.
      const ds = (ms) => Math.round(Math.max(0, Number(ms) || 0) / 100);
      const totMs = Math.max(0, Number(subTotal) || 0);
      // Граница не может уехать за конец: у сервера свои часы, и при их
      // расхождении с часами устройства отрезок 3+4 формально вылезал бы за
      // целое. Прижимаем здесь, один раз и в одном месте, а не пятью
      // испорченными числами на экране.
      const bound = (ms) => Math.min(Math.max(0, Number(ms) || 0), totMs);
      const b1 = noAcquire ? 0 : bound(subAcquire);
      const b2 = bound(b1 + subEnter);
      const b3 = bound(b2 + subPrep);
      const b4 = bound(b3 + subModel);
      const marks = [0, ds(b1), ds(b2), ds(b3), ds(b4), ds(totMs)];
      const tips = [
        'service.subTiming.acquire',
        'service.subTiming.enter',
        'service.subTiming.serverPrep',
        'service.subTiming.serverModel',
        'service.subTiming.rest',
      ];
      // marks — целые десятые; * 100 переводит их обратно в мс для общего
      // рисовальщика, который сам делит на 1000 и берёт toFixed(1) — то же
      // самое число, что fmtDs печатал здесь раньше.
      const parts = [];
      tips.forEach((tip, i) => {
        if (noAcquire && i === 0) return;
        parts.push({ ms: (marks[i + 1] - marks[i]) * 100, tip: LXT(tip) });
      });
      putPrice(servicePrice({ parts, total: { ms: marks[5] * 100, tip: LXT('service.subTiming.total') } }));
      el.appendChild(meta);
      return el;
    }

    // ── Расшифровали звук сами: шесть слагаемых и итог ──────────────────────
    //
    //     1.2, 4.7, 1.0, 9.3, 1.4, 3.1 = 20.7
    //
    //   1 — определение, что субтитров нет: от начала работы над субтитрами
    //       этого ролика до решения добывать текст распознаванием;
    //   2 — получение ссылки на звук: отправили запрос — ссылка вернулась;
    //   3 — скачивание звука: начали закачку — файл у нас;
    //   4 — распознавание ПЕРВОГО куска: отправили — получили текст;
    //   5 — работа модели при разборе, часами сервера (то же число, что в двух
    //       других разбивках);
    //   6 — сеть и браузер: три своих отрезка (см. renderCostServicePill);
    //   7 — итог за знаком равенства: сложение первых шести.
    //
    // Общего секундомера здесь НЕТ, и это отличает плашку от разбивки готовых
    // субтитров. Итог — не «сколько ждал человек», а сумма шести измеренных
    // шагов. Отсюда и берётся то, ради чего так сделано: время, пока человек
    // читает окно выбора порции, лежит МЕЖДУ шагами и не попадает ни в один из
    // них — вычитать его ниоткуда не нужно. По той же причине не нужно вычитать
    // и рекламу: работа над субтитрами начинается уже после неё.
    //
    // Складывается по построению: округляем каждое слагаемое до десятой и
    // печатаем итогом сумму ОКРУГЛЁННЫХ. Приём чужой разбивки — округлять
    // границы — здесь неприменим и не нужен: там целое было отдельным замером,
    // с которым приходилось сходиться, а тут целого до сложения не существует.
    const asrDetect = Number.isFinite(record.detectMs) ? record.detectMs : null;
    const asrChunk = Number.isFinite(record.chunkMs) ? record.chunkMs : null;
    const asrModel = Number.isFinite(record.serverModelMs) ? record.serverModelMs : null;
    const asrRest = Number.isFinite(record.restMs) ? record.restMs : null;
    if (type === 'asr' && asrDetect != null && linkMs != null && downloadMs != null
        && asrChunk != null && asrModel != null && asrRest != null) {
      const tenths = (ms) => Math.round(Math.max(0, Number(ms) || 0) / 100) / 10;
      // asrChunk — весь круг «отправили кусок — получили текст»: закачка
      // на наш Edge Function, его накладные, сам вызов провайдера и скачивание
      // ответа. providerMs — часы СЕРВЕРА вокруг ТОЛЬКО вызова провайдера
      // (llm-proxy, одинаково у всех трёх). Раньше asrChunk целиком подписывался
      // как «распознавание» — а распознаванием была лишь его часть. Известен
      // providerMs — делим тот же отрезок на две строки, сумма не меняется;
      // нет (старый прогон без этого поля) — показываем как раньше, одной строкой.
      const asrProvider = Number.isFinite(record.providerMs) ? record.providerMs : null;
      const chunkSplit = (asrProvider != null && asrProvider >= 0 && asrProvider <= asrChunk);
      const chunkRows = chunkSplit
        ? [[tenths(asrChunk - asrProvider), 'service.asrTiming.chunkOverhead'],
          [tenths(asrProvider), 'service.asrTiming.chunk']]
        : [[tenths(asrChunk), 'service.asrTiming.chunk']];
      const rows = [
        [tenths(asrDetect), 'service.asrTiming.detect'],
        [tenths(linkMs), 'service.asrTiming.link'],
        [tenths(downloadMs), 'service.asrTiming.download'],
        ...chunkRows,
        [tenths(asrModel), 'service.asrTiming.model'],
        [tenths(asrRest), 'service.asrTiming.rest'],
      ];
      // Сумма считается по тем же округлённым числам, что стоят на экране, —
      // поэтому равенство читается верно всегда. toFixed снимает и хвост
      // двоичного сложения десятых (0.1 + 0.2 = 0.30000000000000004).
      const total = rows.reduce((acc, [value]) => acc + value, 0);
      // value уже округлён до десятой — *1000 переводит его обратно в мс для
      // общего рисовальщика без повторного округления.
      const parts = rows.map(([value, tip]) => ({ ms: value * 1000, tip: LXT(tip) }));
      putPrice(servicePrice({ parts, total: { ms: Number(total.toFixed(1)) * 1000, tip: LXT('service.asrTiming.total') } }));
      el.appendChild(meta);
      return el;
    }

    const stages = [];
    if (type === 'asr') {
      if (linkMs != null) stages.push({ ms: linkMs, title: LXT('service.stage.link') });
      if (downloadMs != null) stages.push({ ms: downloadMs, title: LXT('service.stage.download') });
      if (dur > 0) {
        // dur — весь круг «отправили кусок — получили текст» (закачка + наши
        // накладные + сам провайдер + скачивание ответа). providerMs — часы
        // СЕРВЕРА вокруг ТОЛЬКО вызова провайдера, одинаково у всех трёх
        // распознавалок. Известен — делим dur на две строки той же суммой;
        // нет (старый прогон без этого поля) — одна строка, как раньше.
        const providerMs = Number.isFinite(record.providerMs) ? record.providerMs : null;
        if (providerMs != null && providerMs >= 0 && providerMs <= dur) {
          const overheadMs = dur - providerMs;
          if (overheadMs > 0) stages.push({ ms: overheadMs, title: LXT('service.stage.transcribeOverhead') });
          stages.push({ ms: providerMs, title: LXT('service.stage.transcribe') });
        } else {
          stages.push({ ms: dur, title: LXT('service.stage.transcribe') });
        }
      }
      // v1.64.0: 4th stage — the LLM cleanup ASR now goes through, same as native.
      if (preprocessMs != null && preprocessMs > 0) stages.push({ ms: preprocessMs, title: LXT('service.stage.process') });
    }
    // Голосовая связь. Три отрезка идут ПОДРЯД и вместе покрывают всё окно
    // «нажатие → звук пошёл», поэтому их сумма сходится с целым (расхождение
    // только от округления каждого слагаемого, оно и видно в скобке).
    // Кладём их ТОЛЬКО все втроём: два отрезка под знаком «=» читались бы как
    // полная сумма и занижали бы её молча.
    if (type === 'voice_connect' && micMs != null && serverMs != null && mediaMs != null) {
      stages.push({ ms: micMs, title: LXT('service.stage.voiceMic') });
      stages.push({ ms: serverMs, title: LXT('service.stage.voiceServer') });
      stages.push({ ms: mediaMs, title: LXT('service.stage.voiceMedia') });
    }
    // Целые десятые — чтобы честно сравнивать «посев» с тем, что уже стоит на
    // экране, и чтобы отрезки давали ровно то же целое, что и раньше.
    const tenths = (ms) => Math.round(Math.max(0, Number(ms) || 0) / 100);
    let timingSpec = null;
    // Пометка запоздавшего посева. На экране она есть ТОЛЬКО когда посев
    // кончился позже, чем то число, что уже стоит в строке (итог отрезков или
    // единственное число без разбивки), — это и значит, что учитель успел
    // заговорить раньше, чем получил расшифровку видео и историю разговора.
    // В обычном случае (посев уложился внахлёст, до итога) он ничего не
    // добавляет к тому, что человек и так видит, — и на экране его нет вовсе.
    const seedMark = (displayedTotalTenths) => {
      if (type !== 'voice_connect' || seedMs == null || seedMs <= 0) return null;
      if (tenths(seedMs) <= displayedTotalTenths) return null;
      return { text: LXT('service.seedLateMark') + ' ' + fmtTimingNum(seedMs), tip: LXT('service.stage.voiceSeedLate') };
    };
    if (stages.length >= 2) {
      const stageTenths = stages.map((s) => tenths(s.ms));
      const totalTenths = stageTenths.reduce((a, b) => a + b, 0);
      const parts = stages.map((s, i) => ({ ms: stageTenths[i] * 100, tip: s.title }));
      const totalSpec = { ms: totalTenths * 100 };
      if (type === 'voice_connect') {
        totalSpec.tip = LXT('service.voiceTotal');
        // Скобку у голосовой плашки показываем ТОЛЬКО когда она и правда
        // что-то сообщает: отрезки покрывают окно без щелей, и целое
        // расходится с суммой лишь на округлении. Печатать «= 1.9 (1.9)»
        // каждый раз — шум, в котором настоящее расхождение потом никто не
        // заметит.
        if (tenths(dur) !== totalTenths) totalSpec.paren = { ms: dur, tip: LXT('service.realTimeVoice') };
      } else if (realMs != null && realMs > 0) {
        totalSpec.paren = { ms: realMs, tip: LXT('service.realTime') };
      }
      timingSpec = { parts, total: totalSpec, mark: seedMark(totalTenths) };
    } else if (dur > 0) {
      const durTenths = tenths(dur);
      const totalSpec = { ms: durTenths * 100 };
      if (realMs != null && realMs > 0) totalSpec.paren = { ms: realMs, tip: LXT('service.realTime') };
      timingSpec = { total: totalSpec, mark: seedMark(durTenths) };
    }
    if (type === 'voice_connect') {
      // Голосовая связь не платная — цены у неё нет, и повесить модель и
      // время некуда: они остаются на виду отдельными пилюлями.
      const byline = document.createElement('div');
      byline.className = 'ytvocab-chat-msg-byline';
      byline.textContent = modelLabel;
      meta.appendChild(byline);
      if (timingSpec) meta.appendChild(renderTimingChip(timingSpec));
    } else {
      // Цены нет — '$?', никогда не $0 (pricePill): деньги ушли в любом случае.
      putPrice(servicePrice(timingSpec));
    }
    el.appendChild(meta);
    return el;
  }

  // v1.5.249: store a service-pill record in the per-video map and
  // append its DOM element to the open explain-panel chat history (if
  // any). afterTurnCount is captured from the chat-history bubble count
  // RIGHT NOW so the pill can be replayed at the correct anchor when
  // triggerModelRequest wipes the history (word-flow model switch).
  function appendServicePill(record) {
    const vid = (typeof getCurrentVideoIdHook === 'function') ? getCurrentVideoIdHook() : null;
    if (!vid) return;
    // Беседа, в чей счёт была работа. Приехала с отчётом о цене — она; нет —
    // беседа, открытая сейчас: ранняя плашка встаёт до цены, а ключ, ушедший с
    // запросом, и есть открытый урок. В ленту плашка встаёт, только если
    // открыта именно эта беседа: записи одной беседы в другой не появляются.
    const chatKey = record.chatKey || currentThreadKey() || null;
    // Окно, где открыта эта беседа и которое видно (serviceTargetHistoryEl).
    // Не открыта нигде — плашка живёт в памяти и встанет в ленту при её
    // перерисовке.
    const historyEl = serviceTargetHistoryEl(chatKey);
    const afterTurnCount = historyEl
      ? historyEl.querySelectorAll(':scope > .ytvocab-chat-msg').length
      : 0;
    const enriched = {
      type:           record.type || '',
      model:          record.model || '',
      durationMs:     Number(record.durationMs) || 0,
      linkMs:         Number.isFinite(record.linkMs) ? record.linkMs : null,
      downloadMs:     Number.isFinite(record.downloadMs) ? record.downloadMs : null,
      preprocessMs:   Number.isFinite(record.preprocessMs) ? record.preprocessMs : null,
      realMs:         Number.isFinite(record.realMs) ? record.realMs : null,
      // Шесть чисел пути «расшифровали звук сами». Обязаны пережить этот список,
      // иначе перерисовка истории вернула бы плашке прежние два числа.
      detectMs:       Number.isFinite(record.detectMs) ? record.detectMs : null,
      chunkMs:        Number.isFinite(record.chunkMs) ? record.chunkMs : null,
      // Часы СЕРВЕРА вокруг ТОЛЬКО вызова провайдера (одинаково у всех трёх
      // распознавалок) — известно, делит chunkMs выше на «наши накладные» и
      // «сам провайдер» в createServicePillElement. Тоже обязано пережить
      // список, иначе перерисовка истории откатила бы плашку к нераздельному
      // chunkMs.
      providerMs:     Number.isFinite(record.providerMs) ? record.providerMs : null,
      restMs:         Number.isFinite(record.restMs) ? record.restMs : null,
      // Разбивка времени обработки субтитров: пять слагаемых и целое. Должна
      // пережить этот список, иначе перерисовка истории (renderServicePillsFor
      // Video) вернула бы плашке одно число.
      acquireMs:      Number.isFinite(record.acquireMs) ? record.acquireMs : null,
      totalMs:        Number.isFinite(record.totalMs) ? record.totalMs : null,
      enterMs:        Number.isFinite(record.enterMs) ? record.enterMs : null,
      serverPrepMs:   Number.isFinite(record.serverPrepMs) ? record.serverPrepMs : null,
      serverModelMs:  Number.isFinite(record.serverModelMs) ? record.serverModelMs : null,
      // Метка прогона — по ней в эту плашку допишется цена, когда обработка
      // закончится. Плашки, у которых прогона нет (диктовка, добыча звука),
      // хранят null и ищутся, как раньше, по времени.
      runId:          record.runId || null,
      // Плашка встала раньше цены и ждёт её. Печатается «$?»; ноль здесь был бы
      // враньём — деньги ушли, просто отчёт о них ещё в пути. Для всех
      // остальных плашек правило прежнее, до последнего знака.
      costPending:    record.costPending === true,
      costUsd:        record.costPending === true
        ? (Number.isFinite(record.costUsd) ? record.costUsd : null)
        : (Number(record.costUsd) || 0),
      // Billed-but-failed marker + "subtitles came via ASR" label flag — must
      // survive this whitelist so replay (renderServicePillsForVideo) keeps
      // the failure tint and the honest (транскрибация) label.
      failed:         record.failed === true,
      asrSource:      record.asrSource === true,
      // Пересборка: плашка без первого числа. Обязана пережить этот список,
      // иначе перерисовка истории вернула бы плашке одно число.
      reprocess:      record.reprocess === true,
      // Цена звука сборной плашки, вставшей раньше цены разбора: к ней
      // допишется цена разбора (renderCostServicePill).
      asrCostUsd:     Number.isFinite(record.asrCostUsd) ? record.asrCostUsd : null,
      // Вторая работа сборной записи: чем чистили текст расшифровки и сколько
      // это стоило. Обязаны пережить этот список — без них перерисовка ленты
      // вернула бы записи одну модель без цены и сняла бы с неё кнопку.
      hasCleanup:     record.hasCleanup === true,
      cleanupModel:   record.cleanupModel || '',
      cleanupEffort:  record.cleanupEffort || null,
      effort:         record.effort || null,
      cleanupCostUsd: Number.isFinite(record.cleanupCostUsd) ? record.cleanupCostUsd : null,
      ts:             Number(record.ts) || Date.now(),
      afterTurnCount: afterTurnCount,
      // Беседа и опознавательные метки: по ним перерисовка ленты с сервера
      // (servicePillElementsForReplay) узнаёт, что эта плашка там уже есть.
      chatKey,
      ref:            record.ref || null,
      capture:        record.capture || null,
    };
    if (!Array.isArray(servicePillsByVideoId[vid])) servicePillsByVideoId[vid] = [];
    servicePillsByVideoId[vid].push(enriched);
    noteSubsRecord(enriched);
    // Пересборка кнопкой модели второго блока не заводит: пока идёт, она стоит
    // в блоке «Subtitles» этого ролика, а потом становится его вариантом.
    // Оплаченная, но неудавшаяся — своей записью, как раньше. Пересборку
    // узнаём и по тому, что прогон уже стал вариантом ролика: боковая панель
    // замеров прогона от вкладки не получает (window.__lexRunTiming живёт во
    // вкладке), и отметки «пересборка» у её записи нет — без этого её цена
    // вставала отдельной записью под лентой, а блок оставался без цены.
    if (historyEl && isSubsRecord(enriched) && !enriched.failed
        && (enriched.reprocess || subsVariantOf(vid, enriched))) {
      const subsEls = Array.from(historyEl.querySelectorAll(':scope > .ytvocab-chat-service-pill[data-subs-video]'))
        .filter((x) => x.dataset.subsVideo === vid);
      const redo = subsRedoByVideo[vid];
      const inFlight = !!(redo && redo.runId && redo.runId === enriched.runId);
      // Уже вариант (цена пересборки пришла позже её ответа) — и блок вариантов
      // в этой ленте стоит: он её и покажет.
      const variantWithBlock = !!subsVariantOf(vid, enriched)
        && subsEls.some((x) => x._lexSubsHost && subsVariantOf(vid, x._lexSubsHost));
      if (subsEls.length && (inFlight || variantWithBlock)) {
        if (inFlight) redo.record = enriched;
        rerenderSubsBlocks(vid);
        return;
      }
    }
    if (historyEl) {
      // Insert BEFORE the scroll-spacer sentinel (chat-surface factory) so the
      // spacer stays the last child — otherwise a pill appended after it sits
      // below the grown spacer during streaming and the follow targets the
      // pill at the absolute bottom (empty spacer in view). Falls back to
      // appendChild on legacy histories that have no spacer.
      const pillEl = createServicePillElement(enriched);
      const spacer = historyEl.querySelector(':scope > .ytvocab-chat-scroll-spacer');
      if (spacer) historyEl.insertBefore(pillEl, spacer);
      else historyEl.appendChild(pillEl);
      // Запись легла в ленту ТОГО окна, что выбрано по имени выше. Двигает
      // ленту её хозяин — движок этого окна: у ленты один хозяин на все узлы,
      // и служебная запись подчиняется тем же правилам, что обычное сообщение.
      try { window.LexChatSurface && window.LexChatSurface.notifyFeedChanged(historyEl); }
      catch (_) { /* положение ленты — не повод ронять запись о расходе */ }
    }
  }

  // Billed-but-failed preprocess runs can repeat (the long-video chunk watcher
  // retries a failing chunk on every timeupdate tick, and every billed attempt
  // reports its debit). Merge a repeat into the existing failed pill of the
  // same model — record.costUsd accumulates and the DOM chip is updated in
  // place — so the history holds ONE red pill with the total burn, not an
  // unbounded stream. Returns false when there is nothing to merge into
  // (first failure → caller appends a fresh pill).
  function mergeIntoFailedPreprocessPill(videoId, model, costUsd, ts) {
    const list = servicePillsByVideoId[videoId];
    if (!Array.isArray(list)) return false;
    for (let i = list.length - 1; i >= 0; i--) {
      const rec = list[i];
      if (rec && rec.failed === true && rec.type === 'preprocess' && (rec.model || '') === model) {
        const prevTs = rec.ts;
        rec.costUsd = (Number(rec.costUsd) || 0) + (Number(costUsd) || 0);
        rec.ts = Number(ts) || Date.now();
        // Update the live DOM pill in place (matched by the ts stamp the
        // element carries); replay rebuilds from the record anyway.
        const pillEl = Array.from(document.querySelectorAll('.ytvocab-chat-service-pill--failed'))
          .find((el) => el.dataset.ts === String(prevTs));
        if (pillEl) {
          const cp = pillEl.querySelector('.ytvocab-chat-msg-cost');
          if (cp) cp.textContent = formatCost(rec.costUsd);
          pillEl.dataset.ts = String(rec.ts);
        }
        return true;
      }
    }
    return false;
  }

  // v1.5.249: render every stored service pill for a video into a
  // freshly-built chat history, interleaved with the existing bubbles by
  // the pill's afterTurnCount anchor. Called from renderChatHistory
  // after the bubble loop. Idempotent — pills are recreated from the
  // store each call.
  function renderServicePillsForVideo(historyEl, videoId) {
    if (!historyEl || !videoId) return;
    // Только плашки открытой беседы: у ролика бывает несколько уроков.
    const shownKey = currentThreadKey();
    const pills = (Array.isArray(servicePillsByVideoId[videoId]) ? servicePillsByVideoId[videoId] : [])
      .filter((p) => !p.chatKey || !shownKey || p.chatKey === shownKey);
    if (pills.length === 0) return;
    const bubbles = historyEl.querySelectorAll(':scope > .ytvocab-chat-msg');
    // Sort by afterTurnCount (ts tiebreaker) so the order is deterministic
    // even when two events landed in the same gap.
    const ordered = pills.slice().sort((a, b) => {
      const ac = Number(a.afterTurnCount) || 0;
      const bc = Number(b.afterTurnCount) || 0;
      if (ac !== bc) return ac - bc;
      return (Number(a.ts) || 0) - (Number(b.ts) || 0);
    });
    for (const rec of ordered) {
      const anchor = Math.max(0, Number(rec.afterTurnCount) || 0);
      const pillEl = createServicePillElement(rec);
      if (anchor >= bubbles.length) {
        // Keep the scroll-spacer sentinel last (see appendServicePill).
        const spacer = historyEl.querySelector(':scope > .ytvocab-chat-scroll-spacer');
        if (spacer) historyEl.insertBefore(pillEl, spacer);
        else historyEl.appendChild(pillEl);
      } else {
        historyEl.insertBefore(pillEl, bubbles[anchor]);
      }
    }
  }

  // Служебная запись из денег беседы (list_chat_money) → запись плашки в
  // той же форме, что у живой. Числа замеров — те, что лежат в строке журнала
  // вызовов: свои записал сервер, браузерные дослала плашка (report-client-timing).
  function servicePillRecordFromCharge(e) {
    const num = (v) => (typeof v === 'number' && Number.isFinite(v)) ? v : null;
    const kind = String((e && e.kind) || '');
    const cost = Number(e && e.cost);
    const base = {
      model: String((e && e.model) || ''),
      costUsd: Number.isFinite(cost) ? cost : null,
      costPending: false,
      failed: false,
      ts: Date.parse((e && e.at) || '') || 0,
      chatKey: (e && e.chat_key) || null,
      ref: (e && e.ref) || null,
      capture: (e && e.capture) || null,
      // Ключ записи на сервере: по нему окно узнаёт, что эта запись уже в
      // ленте, когда деньги беседы перечитываются вживую.
      entryKey: (e && e.key) || null,
    };
    if (kind === 'preprocess') {
      const acquireMs = num(e.acquire_ms);
      const totalMs = num(e.total_ms);
      return Object.assign(base, {
        type: 'preprocess',
        effort: (e && e.effort) || null,
        asrSource: e.asr_source === true,
        acquireMs,
        totalMs,
        // У пересборки по требованию человека «получения субтитров» нет вовсе.
        reprocess: acquireMs == null && totalMs != null,
        enterMs: num(e.enter_ms),
        serverPrepMs: num(e.prep_ms),
        serverModelMs: num(e.model_ms),
        durationMs: num(e.duration_ms) || 0,
      });
    }
    if (kind === 'asr') {
      return Object.assign(base, {
        type: 'asr',
        detectMs: num(e.detect_ms),
        linkMs: num(e.link_ms),
        downloadMs: num(e.download_ms),
        chunkMs: num(e.chunk_ms),
        // Время распознавалки на первом куске — то же число, которым живая
        // плашка делит круг куска на «накладные» и «распознавание». Нет его
        // (строка старше колонки asr_provider_ms) — круг стоит одним числом,
        // как у живой плашки прогона без этого замера.
        providerMs: num(e.provider_ms),
        serverModelMs: num(e.model_ms),
        restMs: num(e.rest_ms),
        durationMs: num(e.chunk_ms) || 0,
        preprocessMs: num(e.cleanup_ms),
        // Вторая работа записи — очистка текста расшифровки. Сервер сам
        // говорит, была ли она, какой моделью и сколько стоила: приложение
        // это не выводит и не вычитает (правило «сервер отдаёт то, что надо
        // показать» — CLAUDE.md, «Устройство»). Строка старше этих полей —
        // очистки как бы нет: кнопки и второй строки подсказки не будет, но
        // сама запись и её сумма стоят как прежде.
        hasCleanup: e.cleanup === true,
        cleanupModel: String((e && e.cleanup_model) || ''),
        cleanupEffort: (e && e.cleanup_effort) || null,
        asrCostUsd: num(e.asr_cost),
        cleanupCostUsd: num(e.cleanup_cost),
      });
    }
    // Живая плашка диктовки показывает длину звука, которую посчитал сервер
    // (заголовок X-Lex-Audio-Seconds, итоговый кадр потока, кадр итога живой
    // диктовки), — и то же число он пишет в audio_seconds. Время работы сервера
    // (duration_ms = total_ms) длиной звука не является и сюда не
    // подставляется: так после перезагрузки однажды стояло 1.3s вместо 4.5s.
    const audioMs = num(e.audio_seconds) != null ? Math.round(e.audio_seconds * 1000) : null;
    if (kind === 'dictation') return Object.assign(base, { type: kind, durationMs: audioMs || 0 });
    // Незнакомый вид: длина звука, если она есть, иначе время работы.
    return Object.assign(base, { type: kind, durationMs: (audioMs != null ? audioMs : num(e.duration_ms)) || 0 });
  }

  // Плашки служебных записей для ленты беседы chatKey, перерисованной с
  // сервера: записи из её расходов плюс живые плашки этой же беседы, которых
  // сервер ещё не знает (цена ещё в пути — «$?», — или строка расхода
  // пишется прямо сейчас). Живая и серверная узнают друг друга по метке хода,
  // сборная плашка транскрибации — ещё и по прогону. Не списано ни цента —
  // записи нет ни с сервера, ни из памяти. Отдаёт [{at, el}] по времени.
  // opts.noLive — только записи сервера, без живых плашек (окно дорисовывает
  // в уже стоящую ленту запись, которой в ней нет).
  const LIVE_PILL_GRACE_MS = 2 * 60 * 1000;
  function servicePillElementsForReplay(chatKey, entries, opts) {
    const out = [];
    const refs = new Set();
    const captures = new Set();
    // Ролики, чей блок «Subtitles» с вариантами уже стоит в этой ленте: прогоны,
    // ставшие вариантами, рисуются одним блоком — на месте самого раннего.
    const subsBlockVids = new Set();
    const subsItem = (rec, at) => {
      const svid = subsVideoOfRecord(rec);
      noteSubsRecord(rec);
      if (svid && subsVariantOf(svid, rec)) {
        if (subsBlockVids.has(svid)) return null;
        subsBlockVids.add(svid);
        return { at, el: subsBlockElement(svid, rec) };
      }
      return { at, el: createServicePillElement(rec, { subsVideo: svid }) };
    };
    const recs = [];
    for (const e of (Array.isArray(entries) ? entries : [])) {
      if (e) recs.push(servicePillRecordFromCharge(e));
    }
    recs.sort((x, y) => (Number(x.ts) || 0) - (Number(y.ts) || 0));
    // Все прогоны урока — в память до того, как собрать блок: блок стоит на
    // месте самого раннего варианта, а показывает выбранный, чья запись может
    // идти в списке позже.
    recs.forEach((r) => noteSubsRecord(r));
    // Урок ролика без своего прогона обработки субтитров (новый урок того же
    // ролика): блок «Subtitles» ролика стоит наверху ленты, хозяин — прогон
    // из другого урока (videoSubsHost). Свои пересборки урока, ставшие
    // вариантами, встают в него, а не вторым блоком. Есть у урока свой прогон,
    // не бывший пересборкой, — блок, как всегда, на его месте. Ленту, которую
    // только дорисовывают (opts.noLive), не трогаем.
    const lessonVid = (opts && opts.noLive) ? null : lessonVideoOfKey(chatKey);
    if (lessonVid) {
      const liveOwn = (Array.isArray(servicePillsByVideoId[lessonVid]) ? servicePillsByVideoId[lessonVid] : [])
        .filter((r) => r && r.chatKey === chatKey);
      // Свой прогон — «основной», если субтитры ролика на экране получены им:
      // вариант 1 (base) или сохранение, ставшее вариантом само (auto). Прогон,
      // ставший вариантом с кнопки модели, — пересборка, даже если отметки
      // «пересборка» у записи нет (у пересборки из боковой панели сервер не
      // знает её замеров). Прогон не вариант — по отметке, как раньше.
      const ownBase = recs.concat(liveOwn).some((r) => {
        if (!isSubsRecord(r) || subsVideoOfRecord(r) !== lessonVid) return false;
        const v = subsVariantOf(lessonVid, r);
        return v ? !!(v.meta && (v.meta.base || v.meta.auto)) : r.reprocess !== true;
      });
      const host = ownBase ? null : videoSubsHost(lessonVid, chatKey);
      if (host) {
        out.push({ at: -Infinity, el: foreignSubsElement(lessonVid, host) });
        const V = subsVariantsByVideo[lessonVid];
        if (V && V.variants.length) subsBlockVids.add(lessonVid);
      }
    }
    for (const rec of recs) {
      if (rec.ref) refs.add(rec.ref);
      // Сборная плашка транскрибации и очистка длинного видео одной записью
      // (list_chat_charges склеивает её куски по захвату) узнаются по захвату.
      if ((rec.type === 'asr' || rec.type === 'preprocess') && rec.capture) captures.add(rec.capture);
      const item = isSubsRecord(rec) ? subsItem(rec, rec.ts) : { at: rec.ts, el: createServicePillElement(rec) };
      if (item) out.push(item);
    }
    const vid = (typeof getCurrentVideoIdHook === 'function') ? getCurrentVideoIdHook() : null;
    const live = (!(opts && opts.noLive) && vid && Array.isArray(servicePillsByVideoId[vid])) ? servicePillsByVideoId[vid] : [];
    const now = Date.now();
    for (const rec of live) {
      if (!rec || !chatKey || rec.chatKey !== chatKey) continue;
      if (rec.ref && refs.has(rec.ref)) continue;
      if (rec.capture && captures.has(rec.capture)) continue;
      if (!rec.costPending && Number(rec.costUsd) === 0) continue;
      if (!rec.costPending && now - (Number(rec.ts) || 0) > LIVE_PILL_GRACE_MS) continue;
      // Пересборка, которая идёт, стоит в блоке ролика, если он в ленте есть.
      const redo = subsRedoByVideo[vid];
      if (redo && redo.record === rec && subsBlockVids.has(vid)) continue;
      const item = isSubsRecord(rec) ? subsItem(rec, Number(rec.ts) || 0)
        : { at: Number(rec.ts) || 0, el: createServicePillElement(rec) };
      if (item) out.push(item);
    }
    out.sort((a, b) => a.at - b.at);
    return out;
  }

  // Walk back from the assistant bubble to find the user bubble belonging
  // to the same turn. previousElementSibling covers the standard layout;
  // the loop fallback handles future cases where service nodes (status
  // banners, hints) get injected between turns.
  function findPrevUserBubble(assistantBubble) {
    if (!assistantBubble) return null;
    let prev = assistantBubble.previousElementSibling;
    while (prev) {
      if (prev.classList && prev.classList.contains('ytvocab-chat-msg-user')) return prev;
      prev = prev.previousElementSibling;
    }
    return null;
  }

  // 1.5.23: voice cost pills. Same idea as text mode — inputCost under the
  // user bubble, outputCost under the assistant bubble. Skips silently when no
  // counters are positive (interrupted before any work, or usage not
  // delivered for that turn — e.g. some Gemini Live cancel paths).
  //
  // The price comes from the SERVER (VOICE_COST_QUOTE → llm-proxy
  // voice-cost-quote → public.models × price_multiplier), not from a local
  // tariff table. Before that it was computed in the SW from its own copy of
  // the prices and the markup was never applied, so a live conversation showed
  // HALF of what the balance was debited. `modelId` is the internal voice model
  // id — the server owns the api_model.
  // Прежний голосовой путь страницы: цену хода отдаёт сервер — окна беседы
  // перечитывают её деньги.
  function applyVoiceCostPills(assistantBubble) {
    if (!assistantBubble || !document.body.contains(assistantBubble)) return;
    markChatMoneyDirty(null);
  }

  // 1.5.23: pull the modality breakdown out of an OpenAI Realtime
  // response.done.usage object. Cached_tokens has no modality split per
  // OpenAI's schema (one number for the whole prompt) — proportion it
  // across audio/text by their share of input. Approximation, not exact:
  // cached prefix on Realtime sessions tends to mix system text with
  // accumulated audio history in similar proportion to the current input.
  function extractRealtimeVoiceBreakdown(usage) {
    if (!usage) return null;
    const det = usage.input_token_details || {};
    const out = usage.output_token_details || {};
    const audioIn = det.audio_tokens ?? 0;
    const textIn  = det.text_tokens ?? 0;
    const cached  = det.cached_tokens ?? 0;
    const total   = audioIn + textIn;
    const audioRatio = total > 0 ? audioIn / total : 0;
    return {
      audioInput:       audioIn,
      textInput:        textIn,
      audioCachedInput: cached * audioRatio,
      textCachedInput:  cached * (1 - audioRatio),
      audioOutput:      out.audio_tokens ?? 0,
      textOutput:       out.text_tokens ?? 0,
      thoughtsOutput:   0,
    };
  }



  // Update bubble content while preserving the author-prefix span. textContent
  // and innerHTML setters replace all children, so plain `bubble.textContent =`
  // or `bubble.innerHTML =` would wipe the author. This helper captures the
  // author node, mutates content, then re-inserts the author at the top.
  // Order at end: byline → timing → cost (matches DOM order created by
  // applyModelByline/applyTimingPill/applyCostPill).
  function setBubbleContent(bubble, value, isHtml) {
    if (!bubble) return;
    keepBubbleParts(bubble, () => {
      if (isHtml) bubble.innerHTML = value;
      else bubble.textContent = value;
    });
  }
  function keepBubbleParts(bubble, fill) {
    const author = bubble.querySelector('.ytvocab-chat-msg-author');
    const byline = bubble.querySelector(':scope > .ytvocab-chat-msg-byline');
    const timing = bubble.querySelector(':scope > .ytvocab-chat-msg-timing');
    const cost   = bubble.querySelector(':scope > .ytvocab-chat-msg-cost');
    fill();
    if (author) bubble.insertBefore(author, bubble.firstChild);
    if (byline) bubble.appendChild(byline);
    if (timing) bubble.appendChild(timing);
    if (cost)   bubble.appendChild(cost);
  }

  // The words of a model in a bubble: the common text of Lex (lex-markdown.js), the same nodes and the same look
  // (lex-markdown.css) as on the page lex-me.club/app — the extension has no Markdown of its own. They are built into a
  // body of their own (.ytvocab-chat-msg-md, class lex-md), so the author and the pills of the bubble stay its siblings
  // and the rhythm of the text does not reach them. `opts.streaming` — the text is still coming: its last line is
  // mended, the caret stands at its end; the finished text is drawn once more without it. The body is kept from frame
  // to frame of a stream: the fade of what came last lives on it.
  function setBubbleMarkdown(bubble, text, opts) {
    if (!bubble) return;
    let body = bubble.__lexMdBody;
    if (!body || body.parentNode !== bubble) {
      body = document.createElement('div');
      body.className = 'ytvocab-chat-msg-md';
      bubble.__lexMdBody = body;
    }
    keepBubbleParts(bubble, () => {
      bubble.replaceChildren(body);
      const words = text == null ? '' : String(text);
      if (window.LexMarkdown && typeof window.LexMarkdown.into === 'function') window.LexMarkdown.into(body, words, opts);
      else body.textContent = words;
    });
  }

  // Drop the existing chat history and render the cached messages into it.
  // Skips messages[0] when role==='user' — that's the canonical
  // Word/Context/Video user prompt that the model needs but the user shouldn't
  // see (decision B). Assistant messages are upgraded to markdown HTML so the
  // restored conversation looks identical to a freshly-streamed one.
  function renderChatHistory(historyEl, messages) {
    if (!historyEl) return;
    historyEl.innerHTML = '';
    if (!Array.isArray(messages)) return;
    let lastAssistantBubble = null;
    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      if (i === 0 && m.role === 'user') continue;
      const bubble = createChatBubble(m.role, m.content);
      if (m.role === 'assistant') {
        setBubbleMarkdown(bubble, m.content || '');
        lastAssistantBubble = bubble;
      }
      historyEl.appendChild(bubble);
    }
    // v1.5.249: re-render the video's service pills (preprocess +
    // dictation) at their afterTurnCount anchors. triggerModelRequest is
    // currently the only path that calls renderChatHistory; live
    // appendServicePill keeps the DOM right during normal chat without
    // needing this.
    const cvid = (typeof getCurrentVideoIdHook === 'function') ? getCurrentVideoIdHook() : null;
    if (cvid) renderServicePillsForVideo(historyEl, cvid);
    return lastAssistantBubble;
  }

  // --- Chat input row ----------------------------------------------------
  // Three small helpers around the textarea/Send pair: lock during streams,
  // unlock (with optional auto-focus) after a turn completes, autoresize so
  // the textarea grows up to its max-height as the user types.
  function lockChatInput() {
    if (!activePopup) return;
    const ta = activePopup.querySelector('.ytvocab-chat-textarea');
    const send = activePopup.querySelector('.ytvocab-chat-send');
    if (ta) ta.disabled = true;
    if (send) send.disabled = true;
  }

  function unlockChatInput({ focus = false } = {}) {
    if (!activePopup) return;
    // No model picked → input must stay disabled regardless of teacher
    // state. The hint bubble (refreshPanelChromeForSelection) prompts the
    // user to pick a model first.
    if (!currentModelId) {
      lockChatInput();
      refreshPanelChromeForSelection();
      return;
    }
    const ta = activePopup.querySelector('.ytvocab-chat-textarea');
    const send = activePopup.querySelector('.ytvocab-chat-send');
    if (ta) ta.disabled = false;
    if (send) {
      // In the Shorts composer the Send icon mirrors textarea content —
      // empty input renders a muted/disabled circle, has-text turns it
      // bright white. Outside Shorts the legacy "Send" text button just
      // unlocks with the textarea (its previous behaviour).
      if (activePopup.classList.contains('ytvocab-explain-panel')) {
        send.disabled = !(ta && ta.value.trim());
      } else {
        send.disabled = false;
      }
    }
    if (focus && ta) ta.focus();
  }

  // Mount/remove the "Pick a model above to start" hint bubble and lock or
  // unlock the textarea according to currentModelId. Idempotent — safe to
  // call from multiple state-change callsites (resetSelectedModel,
  // createPopup, model-bar click, teacher-stream-done).
  function refreshPanelChromeForSelection() {
    if (!activePopup) return;
    const historyEl = getChatHistoryEl();
    const isWelcome = !currentPopupWord && historyEl
      && historyEl.querySelectorAll('.ytvocab-chat-msg:not(.ytvocab-chat-msg-hint)').length === 0;
    let hint = historyEl?.querySelector('.ytvocab-chat-msg-hint') || null;
    if (!currentModelId && isWelcome) {
      if (!hint && historyEl) {
        hint = createChatBubble('assistant', LXT('wordpopup.pickModelHint'));
        hint.classList.add('ytvocab-chat-msg-hint');
        historyEl.appendChild(hint);
      }
      lockChatInput();
    } else if (hint) {
      hint.remove();
    }
  }

  // Public getter for the currently-mounted popup. Returns the DOM element
  // when a popup (or persistent Shorts panel) is active, otherwise null.
  // content.js uses this to skip welcome-popup if the user has already opened
  // a word-popup mid-flight.
  function getActivePopup() {
    return activePopup || null;
  }


  function autoResizeTextarea(ta) {
    if (!ta) return;
    // Окошко ввода раскладывает общий модуль (lex-composer-box.js): одна
    // строка или текст над рядом кнопок, рост до 15 строк.
    if (window.LexComposerBox && typeof window.LexComposerBox.fit === 'function') {
      window.LexComposerBox.fit(ta);
      return;
    }
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 120) + 'px';
  }

  // Sync the Send button's disabled state to the current textarea value.
  // Called after any PROGRAMMATIC change to the textarea (clear after send,
  // mic-paste insert, etc.) — programmatic .value writes don't fire the
  // 'input' event, so the input-listener that normally tracks this state
  // wouldn't run.
  function refreshSendButton(ta) {
    if (!ta) return;
    const explain = ta.closest('.ytvocab-explain-panel');
    if (!explain) return;
    const send = explain.querySelector('.ytvocab-chat-send');
    if (send) send.disabled = !ta.value.trim();
  }

  // Delegated listeners for the chat input. One pair of listeners on document
  // covers both the floating popup AND the Shorts persistent panel (their
  // textareas live inside a .ytvocab-popup; matching closest works for both).
  function initChatInputBar() {
    document.addEventListener('input', (e) => {
      const ta = e.target.closest && e.target.closest('.ytvocab-chat-textarea');
      if (!ta) return;
      autoResizeTextarea(ta);
      // Inside the Shorts composer, the Send icon tracks whether there's
      // anything to send (empty → muted disabled, has-text → bright white).
      // Skip outside Shorts so the legacy "Send" text button keeps the
      // simpler always-enabled-when-not-streaming behaviour. The voice
      // button stays visible while a session is active even when send is
      // shown — that hide-on-send rule in styles.css excludes the
      // .ytvocab-chat-voice-active state.
      const explain = ta.closest('.ytvocab-explain-panel');
      if (explain && !ta.disabled) {
        const send = explain.querySelector('.ytvocab-chat-send');
        if (send) send.disabled = !ta.value.trim();
      }
    });
    document.addEventListener('keydown', (e) => {
      const ta = e.target.closest && e.target.closest('.ytvocab-chat-textarea');
      if (!ta) return;
      // Enter — send. Shift+Enter — newline (default browser behaviour).
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendChatMessage();
      }
    });
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.ytvocab-chat-send');
      if (!btn) return;
      if (btn.disabled) return;
      e.stopPropagation();
      sendChatMessage();
    });
    // Mic — open the dictation pill + start recording. v1.5.257: instead
    // of click-to-toggle the icon, clicking opens the inline pill
    // (×|EQ|send), and clicks inside the pill drive the lifecycle.
    // The mic icon is hidden behind .ytvocab-chat-mode-slot-pill class
    // once the pill is mounted, so a second click on the icon can't
    // happen; the defensive isRecording / isBusy checks below cover the
    // rare race window between click and host-class application.
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.ytvocab-chat-mic');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      if (mainChatDictation.isRecording() || mainChatDictation.isBusy()) return;
      // Defensive — bail if any pill is already mounted (PTT, voice or
      // another dictation), so we don't overlap audio streams.
      if (modePillEl) return;
      // Show the pill first so the slot host-class is on by the time
      // onStreamReady fires and wires the source into the equalizer.
      showModePill({ mode: 'dictation' });
      mainChatDictation.start();
    });

    // Voice — click-to-toggle. First click opens a Realtime API session
    // over WebRTC (server VAD turn detection); second click closes it.
    // Mutually exclusive with PTT — PTT session must be off first.
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.ytvocab-chat-voice');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      if (sessionConnecting) return;
      if (sessionActive && sessionMode !== 'voice') return; // PTT in flight
      if (!sessionActive) {
        startActiveVoiceSession();
      } else {
        stopActiveVoiceSession();
      }
    });

    // PTT toggle — click on the small icon (when pill is NOT mounted)
    // opens an explicit turn-by-turn session. Second click on the same
    // icon would close (but the icon is hidden once the pill mounts, so
    // the close path runs through the pill's × button). Mutually
    // exclusive with voice — voice session must be off first.
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.ytvocab-chat-ptt');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      if (sessionConnecting) return;
      if (sessionActive && sessionMode !== 'ptt') return; // voice in flight
      if (!sessionActive) {
        startActivePttSession();
      } else {
        stopActivePttSession();
      }
    });

    // v1.5.253/257: mode-pill × close — dispatches by modePillMode.
    // PTT  → stopActivePttSession (tears down WebRTC/WS session)
    // voice → stopActiveVoiceSession (same fork)
    // dictation → mainChatDictation.abort() (drops audio without
    //   transcribing) + hideModePill.
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.ytvocab-chat-mode-pill-close');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      // v1.11.0/Этап 2 + v1.12.0/Этап 3: pill × click must close active
      // LexVoice handle (main chat OR wordchat surface). chat-surface.js
      // регистрирует proxy в window.__lexActiveVoiceHandle при
      // ensureLocalVoiceHandle, сбрасывает на onDisconnected. Legacy
      // stopActive*Session путь fall-through для редких случаев когда
      // proxy не set (например, dictation pill).
      try {
        const proxy = (typeof window !== 'undefined') ? window.__lexActiveVoiceHandle : null;
        if (proxy && typeof proxy.isMainVoiceActive === 'function' && proxy.isMainVoiceActive()) {
          if (typeof proxy.stopMainVoice === 'function') {
            proxy.stopMainVoice();
            return;
          }
        }
      } catch (_) { /* fall through to legacy paths */ }
      if (modePillMode === 'voice') {
        stopActiveVoiceSession();
      } else if (modePillMode === 'dictation') {
        try { mainChatDictation.abort(); } catch {}
        hideModePill();
      } else {
        stopActivePttSession();
      }
    });

    // v1.5.253/257: mode-pill action button — only PTT and dictation use
    // it (voice has no action button, CSS hides via data-mode="voice").
    // PTT runs through handlePttButtonClick (which forks by provider and
    // reads pttButtonState). Dictation flips the pill into
    // 'transcribing' visual + calls dictation.stop() — the pill closes
    // on onTranscribeDone (success or failure).
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.ytvocab-chat-mode-pill-action');
      if (!btn) return;
      if (btn.disabled) return;
      e.preventDefault();
      e.stopPropagation();
      if (modePillMode === 'dictation') {
        setModePillTranscribing(true);
        try { mainChatDictation.stop(); } catch {}
        return;
      }
      // v1.11.0/Этап 2 + v1.12.0/Этап 3: action button (PTT commit/cancel)
      // → активный LexVoice handle (main chat OR wordchat). Proxy
      // зарегистрирован в window.__lexActiveVoiceHandle (см. chat-surface.js
      // ensureLocalVoiceHandle).
      try {
        const proxy = (typeof window !== 'undefined') ? window.__lexActiveVoiceHandle : null;
        if (proxy && typeof proxy.isMainVoiceActive === 'function' && proxy.isMainVoiceActive()) {
          if (typeof proxy.getMainVoiceMode === 'function' && proxy.getMainVoiceMode() === 'ptt'
              && typeof proxy.commitMainVoiceTurn === 'function') {
            proxy.commitMainVoiceTurn();
            return;
          }
        }
      } catch (_) { /* fall through to legacy */ }
      handlePttButtonClick();
    });
  }

  // Read the OpenAI key the same way background.js does: prefer the user-
  // provided value in chrome.storage.local, fall back to the hardcoded
  // default. Returns null if neither is available (shouldn't normally happen).
  function getOpenAIKey() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(['apiKey'], (result) => {
          resolve(result?.apiKey || OPENAI_API_KEY_FALLBACK || null);
        });
      } catch (err) {
        resolve(OPENAI_API_KEY_FALLBACK || null);
      }
    });
  }


  // Voice dictation for the main chat / Shorts panel mic button — the
  // recorder, MIME pick, transcription and textarea paste all live in the
  // LexDictation module (dictation.js). Status display is delegated to
  // showMicStatus / hideMicStatus so dictation and the voice session keep
  // sharing one mic-status badge and one auto-hide timer.
  const mainChatDictation = LexDictation.create({
    surface: 'main',
    // Attribution of the paid dictation call (calls.video_id + the ledger ref).
    getVideoId: () => ((typeof getCurrentVideoIdHook === 'function') ? getCurrentVideoIdHook() : null),
    micButtons: () => document.querySelectorAll('.ytvocab-chat-mic'),
    textarea: () => {
      // Prefer the active card's textarea; fall back to the first in the DOM.
      if (activePopup) {
        const ta = activePopup.querySelector('.ytvocab-chat-textarea');
        if (ta) return ta;
      }
      return document.querySelector('.ytvocab-chat-textarea');
    },
    showStatus: showMicStatus,
    hideStatus: hideMicStatus,
    // v1.5.257: expose the recording MediaStream so the dictation-mode
    // pill can tap it for the equalizer. Released paired with stop().
    onStreamReady: (stream) => {
      modePillDictationStream = stream;
      // If the pill is already mounted (mic click sequence:
      // showModePill → start), wire the stream into the analyser.
      if (modePillMode === 'dictation') {
        swapModePillEqSource('mic');
      }
    },
    onStreamReleased: () => {
      modePillDictationStream = null;
    },
    onPasted: (ta) => {
      // Fire 'input' so the delegated autoresize + send-button-state listener
      // in initChatInputBar picks the change up as if the user had typed.
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    },
    // v1.5.257: close the pill whether transcription succeeded, failed,
    // or returned empty. The user committed by clicking Send — they
    // shouldn't be stuck staring at a frozen pill if the server hiccups.
    onTranscribeDone: () => {
      if (modePillMode === 'dictation') hideModePill();
    },
    messages: {
      permissionDenied: 'Нет доступа к микрофону. Разрешите доступ в настройках сайта.',
      deviceFail: 'Не удалось включить микрофон. Проверьте устройство.',
      startFail: 'Не удалось включить микрофон. Проверьте устройство.',
      transcribeFail: 'Не удалось распознать речь. Попробуйте ещё раз.',
      networkFail: 'Не удалось распознать речь. Попробуйте ещё раз.',
      emptyResult: 'Не удалось распознать речь. Попробуйте ещё раз.',
      noKey: 'Не удалось распознать речь. Попробуйте ещё раз.',
      limitReached: 'Запись остановлена: лимит 60 секунд.',
    },
    logTag: '[lex-mic]',
  });

  // text — message to show; persistent — when true, skip the auto-hide timer
  // (used by voice mode where the badge should stay until session ends).
  // Either way, any previous auto-hide timer is cleared.
  function showMicStatus(text, persistent = false) {
    const els = document.querySelectorAll('.ytvocab-chat-mic-status');
    if (!els.length) return;
    els.forEach((el) => {
      el.textContent = text;
      el.classList.add('ytvocab-chat-mic-status-visible');
    });
    if (micStatusHideTimer) {
      clearTimeout(micStatusHideTimer);
      micStatusHideTimer = null;
    }
    if (!persistent) {
      micStatusHideTimer = setTimeout(() => hideMicStatus(), MIC_STATUS_HIDE_MS);
    }
  }

  function hideMicStatus() {
    if (micStatusHideTimer) {
      clearTimeout(micStatusHideTimer);
      micStatusHideTimer = null;
    }
    const els = document.querySelectorAll('.ytvocab-chat-mic-status');
    els.forEach((el) => {
      el.classList.remove('ytvocab-chat-mic-status-visible');
      el.textContent = '';
    });
  }

  // --- Realtime session (voice + PTT) ----------------------------------
  // Open a WebRTC connection to OpenAI's Realtime API: SDP offer goes to
  // /v1/realtime/calls?model=<id>, the SDP answer comes back as raw text
  // and is fed straight into the peer connection. A data channel
  // ("oai-events") carries server events both ways. The remote audio track
  // is piped into a hidden <audio autoplay> element so the model's voice
  // plays through the user's speakers.
  //
  // Two modes via session.update.audio.input.turn_detection:
  //   'voice' → server VAD (auto-segment turns by silence)
  //   'ptt'   → null (manual commit via input_audio_buffer.commit + the
  //             popup's big button)
  // PTT also opens a popup with the speak/cancel button. Voice runs an
  // idle-disconnect timer; PTT relies on explicit user action.

  async function startSession(mode) {
    // v1.11.0 / Этап 2: legacy singleton OpenAI Realtime path. Main chat
    // moved to LexVoice module — should NOT land here. Word-chat (Этап 4)
    // still routes through this via pass-through. Log a deprecation
    // marker so any forgotten call-site shows up in console.
    console.warn('[lex-session][DEPRECATED] startSession() called — main chat must use LexVoice (Этап 2). Word-chat pass-through still routes here until Этап 4.');
    if (sessionActive || sessionConnecting) return;
    if (mode !== 'voice' && mode !== 'ptt') {
      console.error('[lex-session] startSession: invalid mode', mode);
      return;
    }
    sessionMode = mode;
    sessionConnecting = true;
    // v1.5.256: pill mounts IMMEDIATELY on click (instead of waiting for
    // the WebRTC handshake to finish). The pill is in 'connecting' state
    // — bars pulse muted via CSS, action button hidden. setupComplete (=
    // data channel open in OpenAI's case) clears the state.
    // v1.5.257: same pattern for voice mode (mode === 'voice') — pill
    // mounts with no action button (CSS hides it via data-mode="voice").
    showModePill({ mode, connecting: true });
    // 1.5.25: reset cost-pill state at session start so leftovers from a
    // previous session can't leak into the first turn here.
    realtimePendingUsage = null;
    realtimePendingAssistantBubble = null;
    // Snapshot the thread key NOW so the transcript flush at session close
    // routes to the right thread even if the URL has changed by then
    // (Shorts swipe fires yt-navigate-finish → stopAllVoice → stopSession
    // → flushTranscriptBuffer; the providers at that point resolve to the
    // NEW video). Multi-lesson: mint the lesson key first — a voice-first
    // conversation is a lesson too — then snapshot the ACTIVE lesson's key.
    await ensureThreadKey();
    sessionVideoId = currentThreadKey();
    setVoicePromptButtonsDisabled(true);
    setVoiceModelButtonsDisabled(true);
    lexLog(`[lex-session] starting ${mode} session`);

    // W3C Audio Session API draft: tell the OS "this is voice chat, not
    // a phone call" so macOS doesn't auto-duck system output. Tiny try
    // block — silently no-ops on browsers that don't support the API.
    if (typeof navigator.audioSession === 'object' && navigator.audioSession !== null) {
      try {
        navigator.audioSession.type = 'play-and-record';
      } catch (err) {
        console.warn('[lex-session] audioSession.type assignment failed:', err);
      }
    }

    let apiKey;
    let localStream;
    let pc;
    let dc;
    let audioEl;

    const teardown = () => {
      try { if (pc) pc.close(); } catch {}
      if (localStream) localStream.getTracks().forEach((t) => t.stop());
      if (audioEl && audioEl.parentNode) audioEl.parentNode.removeChild(audioEl);
      setConnectingClass(mode, false);
      showMicStatus(VOICE_MSG_CONNECT_FAIL);
      // v1.5.257: pill was mounted on click in 'connecting' state for
      // BOTH modes — tear it down on failure (hideModePill is a no-op
      // when no pill is present).
      hideModePill();
      sessionConnecting = false;
      sessionMode = null;
      sessionRemoteReceivers = [];
      setVoicePromptButtonsDisabled(false);
      setVoiceModelButtonsDisabled(false);
    };

    try {
      apiKey = await getOpenAIKey();
      if (!apiKey) {
        clientKeyRemoved('lex-session / legacy OpenAI Realtime', 'apiKey');
        teardown();
        // teardown() puts up "не удалось подключиться, попробуйте ещё раз",
        // which is wrong here: retrying can never succeed. Overwrite it with
        // the actual cause AFTER teardown so the cause is what stays.
        showMicStatus(LXT('status.clientKeyRemoved'), true);
        return;
      }

      // Visual hint — handshake can take 1–3s and without this the button
      // just sits idle the whole time.
      setConnectingClass(mode, true);
      showMicStatus(VOICE_MSG_CONNECTING, true);

      // Separate getUserMedia from the mic-transcription flow — different
      // lifecycle (held open for the whole session). echoCancellation:true
      // is required (without it the model hears its own response on speakers
      // and self-loops); AGC/NS off so macOS Chrome doesn't switch the OS
      // audio session into a "voice call" category and duck system volume.
      try {
        localStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            autoGainControl: false,
            noiseSuppression: false,
          },
        });
      } catch (err) {
        console.error('[lex-session] getUserMedia failed:', err);
        teardown();
        return;
      }

      pc = new RTCPeerConnection();
      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;
        lexLog('[lex-session] pc.connectionState =', state);
        // Connection lost mid-session — try to flush whatever we managed to
        // collect before bubbles disappear with the session teardown that
        // typically follows. Guarded by sessionActive so the flush only
        // runs once even if the same state lands twice.
        if ((state === 'failed' || state === 'disconnected') && sessionActive) {
          flushTranscriptBuffer();
          // 1.5.41: also persist whatever in-flight voice turn the user
          // had open as an error row in public.calls. No-op if there's
          // nothing in flight.
          flushVoiceTurnAsError(`pc.connectionState=${state}`);
        }
      };
      pc.oniceconnectionstatechange = () => {
        lexLog('[lex-session] pc.iceConnectionState =', pc.iceConnectionState);
      };

      // Remote audio: pipe model's voice into a hidden <audio autoplay>.
      audioEl = document.createElement('audio');
      audioEl.autoplay = true;
      // Some browsers / extension contexts spawn audio elements at volume 0
      // or muted; force-set both up front and again on srcObject swap.
      audioEl.volume = 1.0;
      audioEl.muted = false;
      audioEl.style.display = 'none';
      document.body.appendChild(audioEl);

      // Reset receiver list — populated by ontrack below for PTT mute path.
      sessionRemoteReceivers = [];
      pc.ontrack = (event) => {
        lexLog('[lex-session] remote track received:', event.track.kind);
        // Collect receivers regardless of mode — PTT muteRemote/unmuteRemote
        // reads from this list, voice never calls them (mode-gated).
        if (event.receiver && !sessionRemoteReceivers.includes(event.receiver)) {
          sessionRemoteReceivers.push(event.receiver);
        }
        if (event.streams && event.streams[0]) {
          const stream = event.streams[0];
          audioEl.srcObject = stream;
          audioEl.volume = 1.0;
          audioEl.muted = false;
          // Some autoplay-policy paths refuse to start until an explicit
          // play() is called — force it.
          audioEl.play().catch((err) =>
            console.error('[lex-session] play() rejected:', err.name, err.message)
          );
        }
      };

      // Local mic track → peer connection.
      localStream.getAudioTracks().forEach((track) => {
        pc.addTrack(track, localStream);
      });

      // Pre-fetch instructions, model id, and seed events so dc.onopen (sync
      // handler) can fire everything synchronously after the handshake.
      // Empty instructions is a valid value; empty seed array is the
      // graceful-degradation case (no thread, fetch failed, etc.).
      //
      // Wave 3.5 stage 3 / task 1: OpenAI Realtime now reads the active
      // voice-prompt slot (voicePrompts.[activeVoicePromptId]) just like
      // Gemini Live, instead of chatPrompts. The "speak naturally" suffix
      // stays on the OpenAI side — Realtime tends to write markdown
      // without it, Gemini Live behaves naturally already.
      //
      // Wave 3.5 stage 3 / task 2: external surfaces (the word-chat) inject
      // their own slot text via setPendingVoiceInstructions before this
      // session starts. One-shot — main chat clicks consume nothing and
      // fall through to voicePrompts.
      const customVoiceInstructions = consumePendingVoiceInstructions();
      const voiceBaseInstructions = (customVoiceInstructions !== null)
        ? customVoiceInstructions
        : (await getActiveVoiceInstructions());
      const voiceInstructions = voiceBaseInstructions + VOICE_INSTRUCTION_SUFFIX;
      const voiceModelId = await getActiveVoiceModelId();
      const voiceApiModel = resolveVoiceModelApi(voiceModelId);
      const knobsAtStart = await getChatKnobs();
      // Voice knobs from gear popover. voiceName: stored value if it's in
      // OPENAI_REALTIME_VOICES (refreshVoiceOptions guarantees consistency
      // when the user picked it under an OpenAI voice model); otherwise
      // fallback to the per-model default (marin/cedar).
      const fallbackVoice = voiceModelId === 'gpt-realtime-mini' ? 'cedar' : 'marin';
      const voiceName = (knobsAtStart.voiceName && OPENAI_REALTIME_VOICES.includes(knobsAtStart.voiceName))
        ? knobsAtStart.voiceName
        : fallbackVoice;
      // voiceSpeed: 0.25–1.5 from the slider; only applied when set to a
      // non-default value (saves a round-trip when the user didn't touch it).
      const voiceSpeed = (typeof knobsAtStart.voiceSpeed === 'number' && knobsAtStart.voiceSpeed !== 1)
        ? knobsAtStart.voiceSpeed
        : null;
      const { events: seedEvents, stats: seedStats } = await prepareSeedEvents();

      // 1.5.41: snapshot voice-session telemetry context before any turn
      // events fire. voiceInstructionsSnapshot is the EXACT text sent to
      // the Realtime API as session.config.instructions; we'll record it
      // verbatim against every turn of this session so the calls table
      // can show what the model actually saw.
      voiceTurnIndex = 0;
      voiceTurnStartedAt = null;
      voiceTurnTtfAudioMs = null;
      voiceTurnUserText = '';
      voiceTurnAssistantText = '';
      voiceInstructionsSnapshot = voiceInstructions || '';
      voiceModelIdSnapshot = voiceModelId;
      voiceMaxResponseTokensSnapshot = (typeof knobsAtStart.voiceMaxResponseTokens === 'number'
        && knobsAtStart.voiceMaxResponseTokens > 0)
        ? knobsAtStart.voiceMaxResponseTokens : null;
      voiceEffortSnapshot = null; // OpenAI Realtime has no thinking axis

      // Read transcription mode + active OOB prompt from storage / SW.
      // Both pinned for the lifetime of the session — switching mid-session
      // would require tearing down the WebRTC peer connection (transcription
      // is a session-create field, not session.update). The prompt is
      // captured once and reused on every turn's response.create — the
      // active slot can change between sessions but not within one.
      // Source of truth for OOB-vs-built-in is the "Распознавалка" knob
      // value (knobsAtStart.voiceTranscriptionModel). The legacy
      // chrome.storage.local.transcriptionMode key is migrated to this
      // knob on SW boot (see background.js migrateLegacyTranscriptionMode).
      transcriptionModeSnapshot = (knobsAtStart.voiceTranscriptionModel === 'out_of_band')
        ? 'out_of_band'
        : 'mini_transcribe';
      if (transcriptionModeSnapshot === 'out_of_band') {
        const promptResp = await new Promise((resolve) => {
          try {
            chrome.runtime.sendMessage({ type: 'GET_ACTIVE_TRANSCRIPTION_PROMPT' }, (r) => resolve(r || null));
          } catch (_) { resolve(null); }
        });
        transcriptionPromptIdSnapshot = promptResp?.promptId || null;
        // Hardcoded fallback if the SW round-trip failed entirely
        // (e.g. SW asleep + chrome.runtime.lastError). Empty
        // instructions on response.create would defeat the point of
        // OOB — the model would generate an open-ended assistant
        // reply instead of a verbatim transcript. The literal text
        // here mirrors TRANSCRIPTION_PROMPT_1_DEFAULT in background.js.
        const FALLBACK = "Return verbatim transcript of the user's last speech turn. " +
          "Do not correct grammar. Do not add or remove articles. " +
          "Do not change verb tenses. Preserve every error exactly as said. " +
          "Return only the transcript, no commentary.";
        transcriptionPromptTextSnapshot = (promptResp?.text && promptResp.text.trim().length > 0)
          ? promptResp.text
          : FALLBACK;
      } else {
        transcriptionPromptIdSnapshot = null;
        transcriptionPromptTextSnapshot = '';
      }
      oobTranscriptionUserItemId = null;
      oobTranscriptionResponseId = null;
      oobTranscriptionTextBuffer = '';
      oobTranscriptionStartedAt = null;
      oobTranscriptionFirstDeltaAt = null;

      // 1.4.3: build audio config from gear-popover knobs (max-response,
      // noise-reduction, transcription model/lang/prompt, VAD threshold/
      // padding/silence/idle). Defaults inside buildOpenAIRealtimeAudioConfig
      // mirror the historical hard-coded values when knobs are unset.
      // The OOB switch is read from knobs.voiceTranscriptionModel inside
      // the builder — same source of truth as transcriptionModeSnapshot.
      const knobAudio = buildOpenAIRealtimeAudioConfig(knobsAtStart);

      // turn_detection differs by mode — server VAD for voice, null for PTT.
      const turnDetection = (mode === 'voice')
        ? {
            ...knobAudio.audio.input.turn_detection,
            create_response: true,
            interrupt_response: true,
          }
        : null;

      // Session config — sent ATOMICALLY with the SDP offer in the multipart
      // POST below. Previously this was delivered as a session.update over
      // the data channel right after dc.onopen, but that creates a race:
      // session.created fires with server-default VAD (silence_duration_ms
      // 200, threshold 0.5), audio capture begins on those defaults, and our
      // override only takes effect on the NEXT turn. The multipart form
      // ensures the server starts the session already with our config.
      // type:'realtime' required on the WebRTC transport.
      const audioInput = {
        turn_detection: turnDetection,
      };
      // Same omit-vs-null reasoning as in buildOpenAIRealtimeAudioConfig:
      // OOB mode drops the transcription field entirely (knobAudio's
      // builder leaves it undefined in that case).
      if (knobAudio.audio.input.transcription) {
        audioInput.transcription = knobAudio.audio.input.transcription;
      }
      if (knobAudio.audio.input.noise_reduction) {
        audioInput.noise_reduction = knobAudio.audio.input.noise_reduction;
      }
      const sessionConfig = {
        type: 'realtime',
        model: voiceApiModel,
        instructions: voiceInstructions,
        audio: {
          input: audioInput,
          output: voiceSpeed != null
            ? { voice: voiceName, speed: voiceSpeed }
            : { voice: voiceName },
        },
      };
      if (knobAudio.maxResponseOutputTokens != null) {
        sessionConfig.max_response_output_tokens = knobAudio.maxResponseOutputTokens;
      }

      // Data channel for client/server events. Must be created BEFORE
      // createOffer so the SDP includes the data-channel m-line.
      dc = pc.createDataChannel('oai-events');
      dc.onopen = () => {
        lexLog(`[lex-session] datachannel open, mode = ${mode}, model = ${voiceApiModel}, voice = ${voiceName}`);
        // session config was already applied via the multipart POST — no
        // session.update needed here. Just seed prior conversation history
        // (if any). DataChannel preserves order, so items append in the
        // sequence we send them. Server processes them before any
        // user-speech audio arrives (mic capture begins on the next JS
        // tick at earliest, and the data channel "open" event fires before
        // RTP starts flowing).
        if (seedEvents.length > 0) {
          let sent = 0;
          for (const evt of seedEvents) {
            try {
              dc.send(JSON.stringify(evt));
              sent++;
            } catch (err) {
              console.error('[lex-session] seed dc.send failed:', err);
            }
          }
          lexLog(`[lex-session] seeded ${sent}/${seedEvents.length} history items (fetched=${seedStats.fetched}, skipped=${seedStats.skipped})`);
        } else if (seedStats.reason) {
          lexLog(`[lex-session] no seed history: ${seedStats.reason}`);
        }
      };
      dc.onmessage = (event) => {
        let parsed;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          lexLog('[lex-session] datachannel message (raw):', event.data);
          return;
        }
        lexLog('[lex-session] event:', parsed.type, parsed);
        try {
          handleServerEvent(parsed);
        } catch (err) {
          console.error('[lex-session] handler error:', err);
        }
      };
      dc.onerror = (err) => console.error('[lex-session] datachannel error:', err);
      dc.onclose = () => {
        lexLog('[lex-session] datachannel closed');
        // DataChannel closed unexpectedly — last chance to ship buffered
        // transcripts. stopSession will run flush again, but the buffer is
        // emptied on first call so the second flush is a no-op.
        if (sessionActive) flushTranscriptBuffer();
      };

      // SDP handshake. Body is multipart/form-data with two fields:
      //   sdp     — application/sdp, the offer
      //   session — application/json, full session config (instructions,
      //             VAD, voice, etc.) applied atomically at session creation.
      // Documented in OpenAI Realtime API "Calls" reference. fetch sets
      // multipart Content-Type + boundary automatically when body is
      // FormData, so we do NOT set Content-Type manually here.
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      // No ?model= query string — model now lives in session JSON.
      // Build the multipart body by hand: FormData + Blob auto-injects a
      // filename= attribute into Content-Disposition, which makes the
      // server's parser treat the part as a file upload and report the
      // expected field as "missing". The OpenAI docs example uses curl's
      // `-F field=value;type=mime` form, which produces a part WITHOUT
      // filename — the same shape we need to reproduce here.
      const url = `https://api.openai.com/v1/realtime/calls`;
      const boundary = '----LexBoundary' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      // 1.5.6: trace the voice session start. Body is the JSON sessionConfig
      // (audio binary part is the SDP offer, omitted here — too long).
      // Gated whole: sessionConfig.instructions is the entire voice system
      // prompt and seedEvents is the entire prior conversation, so neither the
      // print nor the stringify may happen while the gate is closed. These go
      // to the PAGE console, not the service worker — the SW never sees the
      // voice calls, so logContextTrace's guard does not cover them.
      if (lexDebug.enabled) {
        const sessionConfigStr = JSON.stringify(sessionConfig);
        lexLog('[lex-context-trace]', JSON.stringify({
          ts: new Date().toISOString(),
          provider: 'openai-realtime',
          model: voiceApiModel,
          mode: 'voice-session-start',
          sent_chars: sessionConfigStr.length,
          sent_messages: seedEvents?.length ?? null,
          hydration: { from_provider: 'cross', turns_added: seedEvents?.length || 0, total_in_payload: seedEvents?.length || 0 },
        }));
        lexLog('[lex-context-trace-body]', sessionConfigStr);
        if (seedEvents?.length) {
          lexLog('[lex-context-trace-seed-events]', JSON.stringify(seedEvents));
        }
      }
      const body =
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="sdp"\r\n` +
        `Content-Type: application/sdp\r\n\r\n` +
        offer.sdp + `\r\n` +
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="session"\r\n` +
        `Content-Type: application/json\r\n\r\n` +
        JSON.stringify(sessionConfig) + `\r\n` +
        `--${boundary}--\r\n`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        },
        body,
      });
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        console.error(`[lex-session] /realtime/calls HTTP ${resp.status}:`, errBody.substring(0, 500));
        teardown();
        return;
      }
      const answerSdp = await resp.text();
      await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });

      // Handshake succeeded — wire module state.
      sessionPc = pc;
      sessionDc = dc;
      sessionLocalStream = localStream;
      sessionAudioEl = audioEl;
      sessionActive = true;
      sessionConnecting = false;
      setConnectingClass(mode, false);
      setActiveClass(mode, true);

      // Per-mode post-handshake setup. v1.5.257: both modes flip the
      // pill out of connecting state here — voice pill has no action
      // button (CSS hides via data-mode="voice"), PTT pill exposes
      // send/stop.
      setModePillConnecting(false);
      if (mode === 'voice') {
        // Hard cap on total session length — backstop against forgotten
        // sessions. Idle timer normally fires first.
        sessionMaxDurationTimer = setTimeout(() => {
          if (!sessionActive) return;
          stopSession();
          showMicStatus(VOICE_MSG_MAX_DURATION);
        }, VOICE_MAX_DURATION_MS);
      } else {
        pttButtonState = 'ready';
        sessionMaxDurationTimer = setTimeout(() => {
          if (!sessionActive) return;
          stopSession();
          showMicStatus(PTT_MSG_MAX_DURATION);
        }, PTT_MAX_DURATION_MS);
      }
      // 1.5.12: client-side idle auto-disconnect — snapshot the knob value
      // and arm. null/<5 = no timer. Active for both voice and PTT.
      sessionIdleDisconnectSec = (typeof knobsAtStart.voiceIdleDisconnectSec === 'number' && knobsAtStart.voiceIdleDisconnectSec >= 5)
        ? knobsAtStart.voiceIdleDisconnectSec
        : null;
      resetIdleTimer();
      lexLog(`[lex-session] ${mode} session open`);
    } catch (err) {
      console.error('[lex-session] startSession failed:', err);
      teardown();
    }
  }

  // v1.10.0 ФИКС 1 / v1.12.0 cleanup: noPersistentThread gating ушёл в
  // LexVoice модуль (config.noPersistentThread в voice/index.js). Legacy
  // path безусловно пишет в thread — он dead code после Этапа 2.
  function stopSession() {
    _stopSessionInternal();
  }
  function _stopSessionInternal() {
    if (!sessionActive) return;
    const mode = sessionMode;
    sessionActive = false;

    // Clear timers first so a manual close doesn't race with near-due fires
    // (which would queue stale notices on top of whatever the user does next).
    if (sessionIdleTimer) {
      clearTimeout(sessionIdleTimer);
      sessionIdleTimer = null;
    }
    if (sessionMaxDurationTimer) {
      clearTimeout(sessionMaxDurationTimer);
      sessionMaxDurationTimer = null;
    }

    if (sessionDc) {
      try { sessionDc.close(); } catch {}
      sessionDc = null;
    }
    if (sessionPc) {
      try { sessionPc.close(); } catch {}
      sessionPc = null;
    }
    if (sessionLocalStream) {
      sessionLocalStream.getTracks().forEach((t) => t.stop());
      sessionLocalStream = null;
    }
    if (sessionAudioEl) {
      try {
        sessionAudioEl.pause();
        sessionAudioEl.srcObject = null;
        if (sessionAudioEl.parentNode) sessionAudioEl.parentNode.removeChild(sessionAudioEl);
      } catch {}
      sessionAudioEl = null;
    }
    sessionRemoteReceivers = [];
    // Flush voice transcripts into the per-video conversation thread before
    // we drop in-flight bubbles. flushTranscriptBuffer harvests any
    // not-yet-finalized items first, so assistant turns cut off mid-stream
    // by the close still make it into the thread.
    flushTranscriptBuffer();
    // In-flight transcription bubbles stay in the chat history (part of the
    // conversation log); just drop the Map so a future session starts clean.
    itemBubbles.clear();
    // Reset mirror dedup state for the next session.
    mirroredItemIds.clear();
    mirrorAcksPending = 0;
    // Clear the videoId snapshot — next session re-snapshots in startSession.
    sessionVideoId = null;

    // Mode-specific cleanup.
    if (mode === 'ptt') {
      pttButtonState = 'ready';
    }
    // v1.5.257: pill mounted for both voice and PTT — drop unconditionally.
    hideModePill();
    if (mode) setActiveClass(mode, false);

    sessionMode = null;
    hideMicStatus();
    setVoicePromptButtonsDisabled(false);
    setVoiceModelButtonsDisabled(false);
    lexLog(`[lex-session] ${mode} session closed`);
  }

  // v1.13.0 PM-fix: SCOPED variants — paint только внутри переданного
  // surface root. Раньше document-wide querySelectorAll красил кнопки
  // ВСЕХ surface'ов (main + wordchat + tutor) → визуально "Live активен
  // везде" даже когда реальный handle был в одном. callers (chat-surface
  // .js callbacks) теперь передают this surface'а root.
  //
  // Если scope не передан (null/undefined) — fallback на document для
  // обратной совместимости с legacy callers (старый main-chat path
  // через shared.js singleton'ы). Новые callers (factory) всегда
  // передают root.
  function setActiveClass(mode, active, scope) {
    const root = scope || document;
    const btnSel = `.ytvocab-chat-${mode}`;
    root.querySelectorAll(btnSel).forEach((b) =>
      b.classList.toggle(`ytvocab-chat-${mode}-active`, !!active)
    );
    // .ytvocab-explain-panel-${mode}-active — старый CSS hook
    // (main-chat amber background). Применяем только если scope сам
    // имеет класс .ytvocab-explain-panel (или scope === document для
    // legacy).
    if (scope && scope.classList && scope.classList.contains('ytvocab-explain-panel')) {
      scope.classList.toggle(`ytvocab-explain-panel-${mode}-active`, !!active);
    } else if (!scope) {
      document.querySelectorAll('.ytvocab-explain-panel').forEach((p) =>
        p.classList.toggle(`ytvocab-explain-panel-${mode}-active`, !!active)
      );
    }
  }

  function setConnectingClass(mode, connecting, scope) {
    const root = scope || document;
    const btnSel = `.ytvocab-chat-${mode}`;
    root.querySelectorAll(btnSel).forEach((b) =>
      b.classList.toggle(`ytvocab-chat-${mode}-connecting`, !!connecting)
    );
  }

  // Disable Voice 1/Voice 2 prompt-bar buttons while a session is active.
  // v1.13.0: scoped — только текущий surface. Раньше document-wide
  // блокировал кнопки во ВСЕХ surface'ах при сессии в одном.
  function setVoicePromptButtonsDisabled(disabled, scope) {
    const root = scope || document;
    root.querySelectorAll('.ytvocab-voice-prompt-btn').forEach((b) => {
      if (disabled) b.setAttribute('disabled', '');
      else b.removeAttribute('disabled');
    });
  }

  // Same idea as setVoicePromptButtonsDisabled but for the Realtime model
  // selector buttons (RT / RT m). Switching the model mid-session would
  // require tearing down the WebRTC peer connection — easier to lock the
  // bar while a session is live and defer the change to the next start.
  // setVoiceModelButtonsDisabled, resolveVoiceModelApi → chat-model-picker.js

  function resolveVoiceProvider(modelId) {
    return VOICE_MODEL_PROVIDER[modelId] || VOICE_MODEL_PROVIDER[DEFAULT_VOICE_MODEL_ID];
  }






  // 1.5.41: emit a mid-turn error row to public.calls when the connection
  // dies before the provider's natural turn-end event (OpenAI Realtime,
  // pc.connectionState='failed'/'disconnected'). Skips silently when
  // there's no in-flight turn at all. "Real exchange" = at least one
  // transcript landed; just having started the turn is too weak.
  function flushVoiceTurnAsError(reason) {
    if (!voiceModelIdSnapshot) return;
    const userInFlight = (voiceTurnUserText || '').trim();
    const asstInFlight = (voiceTurnAssistantText || '').trim();
    if (!userInFlight && !asstInFlight) return;
    const breakdown = null;
    const total_ms = (voiceTurnStartedAt != null)
      ? Math.round(performance.now() - voiceTurnStartedAt)
      : null;
    try {
      chrome.runtime.sendMessage({
        type: 'RECORD_VOICE_CALL',
        payload: {
          voiceModelId: voiceModelIdSnapshot,
          promptText: voiceInstructionsSnapshot,
          turn_index: voiceTurnIndex,
          input_text: userInFlight || null,
          output_text: asstInFlight || null,
          ttft_ms: voiceTurnTtfAudioMs != null ? Math.round(voiceTurnTtfAudioMs) : null,
          total_ms,
          breakdown,
          effort: voiceEffortSnapshot,
          max_tokens: voiceMaxResponseTokensSnapshot,
          error_message: reason || 'voice session disconnected mid-turn',
          http_status: null,
          transcription_mode: transcriptionModeSnapshot || 'mini_transcribe',
        },
      }).catch(() => {});
    } catch (_) { /* non-fatal */ }
    voiceTurnIndex += 1;
    voiceTurnStartedAt = null;
    voiceTurnTtfAudioMs = null;
    voiceTurnUserText = '';
    voiceTurnAssistantText = '';
  }







  // Provider-aware wrappers used by the wave-button click-handler and by
  // any timer that auto-closes a voice session.
  // Голоса Google у этого старого пути больше нет (2026-09-29): он ходил к
  // Google напрямую, ключом с устройства. Голос Google — только через сервер,
  // voice/gemini-live.js; кнопки разговора чата ведёт chat-surface.js.
  async function startActiveVoiceSession() {
    const id = await getActiveVoiceModelId();
    const provider = resolveVoiceProvider(id);
    if (provider === 'google') { console.warn('[lex-voice] legacy shared.js voice has no Google path — the chat surface runs Gemini voice'); return; }
    return startSession('voice');
  }

  function stopActiveVoiceSession() {
    // 1.5.8: clear stale word-click state so the next text-model click
    // doesn't trigger word-flow re-explain.
    currentPopupWord = null;
    currentPopupContext = '';
    return stopSession();
  }

  // v1.5.252: PTT counterparts of startActiveVoiceSession /
  // stopActiveVoiceSession. OpenAI → Realtime (turn_detection: null); the
  // Google fork is gone with the direct Gemini path (see above).
  async function startActivePttSession() {
    const id = await getActiveVoiceModelId();
    const provider = resolveVoiceProvider(id);
    if (provider === 'google') { console.warn('[lex-voice] legacy shared.js voice has no Google path — the chat surface runs Gemini voice'); return; }
    return startSession('ptt');
  }

  function stopActivePttSession() {
    // Mirror stopActiveVoiceSession: clear stale word-click state so the
    // next text-model click doesn't trigger word-flow re-explain.
    currentPopupWord = null;
    currentPopupContext = '';
    return stopSession();
  }

  // Public teardown for ALL voice transports — used by content.js on SPA
  // navigation (yt-navigate-finish) to release the mic, close peer
  // connections / WebSockets, flush the transcript buffer into the old
  // video's thread, and clear UI state. Idempotent: no-op when nothing
  // is running.
  function stopAllVoice() {
    // 1.5.8: same currentPopupWord cleanup as stopActiveVoiceSession.
    currentPopupWord = null;
    currentPopupContext = '';
    if (sessionActive) stopSession();
  }

  // getActiveVoiceModelId → chat-model-picker.js

  // Read the active voice prompt's text from storage. Used by both
  // OpenAI Realtime (startSession) and Gemini Live (startGeminiVoiceSession)
  // to populate session.update.instructions / setup.systemInstruction.
  // Returns an empty string if storage is empty or the active slot has
  // no text — both providers accept that and fall back to built-in
  // behaviour. The OpenAI Realtime call site appends VOICE_INSTRUCTION_SUFFIX
  // on top; Gemini Live takes the raw text.
  function getActiveVoiceInstructions() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(['voicePrompts', 'activeVoicePromptId'], (res) => {
          const id = res.activeVoicePromptId || 'voice1';
          const text = res.voicePrompts && res.voicePrompts[id] && res.voicePrompts[id].text;
          resolve(text || '');
        });
      } catch (err) {
        resolve('');
      }
    });
  }

  // Short hint appended to OpenAI Realtime voice instructions so the model
  // speaks naturally instead of writing markdown. Gemini Live behaves OK
  // without it (different default mode), so its session doesn't tack it on.
  const VOICE_INSTRUCTION_SUFFIX = '\n\n---\n\nYou are now speaking out loud, not writing. Keep replies short and natural — like spoken conversation, not a textbook. No markdown, no lists, no bullet points. One or two sentences usually enough.';

  // Wave 3.5 stage 3 / task 2: caller-supplied voice instructions override.
  // The word-chat surface's voice-click handler calls setPendingVoiceInstructions
  // with the active wordClickPrompts slot text right before letting the
  // bubble-phase document listener take the click. startSession /
  // startGeminiVoiceSession consume it and fall back to getActiveVoiceInstructions
  // (voicePrompts) for main chat callers that don't override. One-shot: cleared
  // on first read so a stale override from a previous click can't leak into
  // a later main-chat session.
  let pendingVoiceInstructions = null;
  function setPendingVoiceInstructions(text) {
    pendingVoiceInstructions = (typeof text === 'string') ? text : null;
  }
  function consumePendingVoiceInstructions() {
    const v = pendingVoiceInstructions;
    pendingVoiceInstructions = null;
    return v;
  }

  // v1.12.0: noPersistentThread gating переехал в LexVoice модуль —
  // voice/index.js принимает config.noPersistentThread, voice/thread-
  // writer.js гейтит запись внутри. Legacy startSession /
  // startGeminiVoiceSession / sendChatMessage в этом файле остались
  // dead code после Этапа 2, gating им больше не нужен.

  // Realtime API conversation.item.create payload format. The WebRTC and
  // WebSocket transports of /v1/realtime have DIFFERENT content-type
  // contracts despite sharing the event name:
  //   WebRTC (this code path):
  //     user      → content[0].type = 'input_text'
  //     assistant → content[0].type = 'output_text' (+ status: 'completed')
  //   WebSocket (used by our standalone probes):
  //     user      → content[0].type = 'input_text'
  //     assistant → content[0].type = 'text'        (+ status: 'completed')
  // role=developer is REJECTED on both — instructions live in
  // session.update.session.instructions instead.
  function makeRealtimeItem(role, text) {
    const ctype = (role === 'assistant') ? 'output_text' : 'input_text';
    const item = {
      type: 'message',
      role,
      content: [{ type: ctype, text }],
    };
    if (role === 'assistant') item.status = 'completed';
    return { type: 'conversation.item.create', item };
  }

  // Pull the first text-bearing content node out of a Conversations API
  // item. Items can carry input_text (user/developer/system inputs),
  // output_text (assistant outputs), or 'text' (some Realtime echoes).
  // Anything else (input_image, input_file, audio refs) is unsupported
  // for realtime seed and gets skipped.
  function extractItemText(item) {
    if (!Array.isArray(item.content)) return '';
    for (const c of item.content) {
      if ((c.type === 'input_text' || c.type === 'output_text' || c.type === 'text') && c.text) {
        return c.text;
      }
    }
    return '';
  }

  // Fetch the current video's conversation history and prepare seed events
  // for the realtime DataChannel. Resolves to { events: [...], stats: {...} }.
  // Never throws — every failure path returns a non-empty `stats.reason` and
  // an empty events array so the voice session can start without history
  // (graceful degradation).
  async function prepareSeedEvents() {
    const stats = { fetched: 0, seeded: 0, skipped: 0, reason: null };
    try {
      // Multi-lesson: history is read from the ACTIVE lesson's thread (bare
      // video id when no lesson key exists — legacy fallback).
      const videoId = currentThreadKey();
      if (!videoId) {
        stats.reason = 'no videoId';
        return { events: [], stats };
      }
      // 1.5.7: seed directly from videoThreads.turns — the local mirror is
      // the single source of truth for cross-provider history. Previous
      // implementation went through OpenAI's GET_CONVERSATION_ITEMS via
      // thread.conversationId, which only worked when the video was first
      // touched by an OpenAI text model. Gemini-only / Anthropic-only
      // threads got an empty seed → voice woke up amnesiac.
      const thread = (typeof videoThreads === 'object' && videoThreads.getVideoThread)
        ? await videoThreads.getVideoThread(videoId)
        : null;
      if (!thread || !Array.isArray(thread.turns) || thread.turns.length === 0) {
        stats.reason = thread ? 'thread has no turns' : 'no thread for video';
        return { events: [], stats };
      }
      stats.fetched = thread.turns.length;
      const events = [];
      for (const t of thread.turns) {
        if (t.role !== 'user' && t.role !== 'assistant') { stats.skipped++; continue; }
        if (!t.content) { stats.skipped++; continue; }
        events.push(makeRealtimeItem(t.role, t.content));
      }
      stats.seeded = events.length;
      return { events, stats };
    } catch (err) {
      stats.reason = `prepareSeedEvents threw: ${err.message || err}`;
      return { events: [], stats };
    }
  }

  // 1.5.12: client-side auto-disconnect — guards against forgotten open
  // sessions quietly billing minutes. Active for all three voice modes
  // (OpenAI voice/PTT + Gemini Live), gated by the sessionIdleDisconnectSec
  // module variable (snapshotted from the voiceIdleDisconnectSec knob at
  // session start; null = timer off). Re-armed on user activity (speech /
  // PTT click) and on response/turn complete; cancelled while the model is
  // actively talking.
  function cancelIdleTimer() {
    if (sessionIdleTimer) {
      clearTimeout(sessionIdleTimer);
      sessionIdleTimer = null;
    }
  }
  function resetIdleTimer() {
    cancelIdleTimer();
    if (!sessionActive) return;
    if (typeof sessionIdleDisconnectSec !== 'number' || sessionIdleDisconnectSec < 5) return;
    sessionIdleTimer = setTimeout(() => {
      if (!sessionActive) return;
      stopActiveVoiceSession();
      showMicStatus(VOICE_MSG_IDLE_DISCONNECT);
    }, sessionIdleDisconnectSec * 1000);
  }
  // Mid-session knob change: update the cached value + re-arm. Called from
  // the voiceIdleDisconnectSec wire after storage write. Outside an active
  // session this just primes the next session.
  function setSessionIdleDisconnectSec(secsOrNull) {
    sessionIdleDisconnectSec = (typeof secsOrNull === 'number' && secsOrNull >= 5) ? secsOrNull : null;
    if (sessionActive) resetIdleTimer();
  }

  // Lazy-create a chat bubble the first time we see a delta for an item_id.
  // Returns the entry; subsequent deltas just append to entry.bubble.
  // Shared between voice and PTT — bubble rendering is identical for both.
  function getOrCreateBubble(itemId, role) {
    if (!itemId) return null;
    let entry = itemBubbles.get(itemId);
    if (entry) return entry;
    const historyEl = getChatHistoryEl();
    if (!historyEl) return null;
    const bubble = createChatBubble(role, '');
    bubble.classList.add('ytvocab-chat-msg-voice');
    historyEl.appendChild(bubble);
    entry = { bubble, role, text: '' };
    itemBubbles.set(itemId, entry);
    return entry;
  }

  function appendDelta(itemId, role, deltaText) {
    if (!deltaText) return;
    const entry = getOrCreateBubble(itemId, role);
    if (!entry) return;
    entry.text += deltaText;
    if (role === 'assistant') {
      // Smooth-typing for the teacher voice transcript — queue the delta
      // and let the voice-typing loop write the bubble at ~200 cps. User
      // transcripts (role === 'user', including the OOB pipeline that
      // calls us with role='user') stay on the immediate-write path.
      appendToVoiceTyping(deltaText, entry.bubble, () => entry.text);
    } else {
      setBubbleContent(entry.bubble, entry.text);
    }
  }

  function finalizeBubble(itemId, finalText) {
    const entry = itemBubbles.get(itemId);
    if (!entry) return;
    if (typeof finalText === 'string' && finalText.length > 0) {
      entry.text = finalText;
      setBubbleContent(entry.bubble, finalText);
    }
    // Empty bubble (transcript came back empty and no deltas streamed in) —
    // pull it out of the DOM so we don't leave a hollow row in the chat.
    if (!entry.text || entry.text.trim().length === 0) {
      if (entry.bubble.parentNode) entry.bubble.parentNode.removeChild(entry.bubble);
      itemBubbles.delete(itemId);
      return;
    }
    // Assistant turns get the same markdown upgrade as a streamed text reply,
    // but only inside the Shorts panel (matching finalizePopup's behaviour).
    if (entry.role === 'assistant' && isExplainPanel()) {
      try {
        setBubbleMarkdown(entry.bubble, entry.text);
      } catch (err) {
        console.error('[lex-session] drawing the text failed:', err);
      }
      // Voice byline — Realtime API echoes the actual model name in
      // response.done (captured into lastSeenRealtimeModel above). Falls
      // back to the active voice model registry id if response.done has
      // not landed yet (rare race — finalize before done event).
      const bubbleRef = entry.bubble;
      // 1.5.13: capture the TTFAudio snapshot now and reset module state
      // synchronously, then apply both pills inside the .then() so the
      // DOM order matches text-mode bubbles (byline FIRST, timing SECOND).
      const ttfMs = realtimePendingTtfAudioMs;
      realtimePendingTtfAudioMs = null;
      realtimeUserCommittedAt = null;
      // 1.5.25: stash the bubble for response.done SYNCHRONOUSLY. 1.5.24
      // had this inside the .then, but response.done can fire as the very
      // next ws-event before the microtask runs — bubble slot was still
      // null when response.done read it. apiModel is resolved later
      // inside response.done's own getActiveVoiceModelId().then.
      realtimePendingAssistantBubble = bubbleRef;
      getActiveVoiceModelId().then((vid) => {
        applyModelByline(bubbleRef, lastSeenRealtimeModel, vid);
        if (ttfMs != null) {
          applyTimingPill(bubbleRef, { ttfAudioMs: ttfMs });
        }
      }).catch(() => {});
    }
    // Push finalized turn into the buffer that flushes into the per-video
    // conversation thread on session close. User turns get a [voice] prefix
    // so the text-mode model can tell apart spoken vs written input;
    // assistant turns go in as-is. Only push during an active realtime
    // session — finalizeBubble shouldn't run otherwise, but the guard makes
    // it explicit. Mirrored items (word-click pair already in the thread
    // via the text-API path) are explicitly skipped.
    if (sessionMode === 'voice' || sessionMode === 'ptt') {
      const trimmed = entry.text.trim();
      if (trimmed.length > 0) {
        if (mirroredItemIds.has(itemId)) {
          mirroredItemIds.delete(itemId);
        } else {
          const text = entry.role === 'user' ? `[voice] ${trimmed}` : trimmed;
          sessionTranscriptBuffer.push({ role: entry.role, text, item_id: itemId });
        }
      }
    }
    itemBubbles.delete(itemId);
  }

  // Pin the current streamed text as-is and detach. Used when the user
  // interrupts the model mid-response (conversation.item.truncated).
  function truncateBubble(itemId) {
    const entry = itemBubbles.get(itemId);
    if (!entry) return;
    finalizeBubble(itemId, undefined);
  }

  // Flush the accumulated voice/PTT transcript buffer into the per-video
  // conversation thread. Called on clean stop AND on disconnect events
  // (dc.onclose, pc.connectionState 'failed'/'disconnected'). Idempotent:
  // calling twice in a row second time finds an empty buffer and no-ops.
  // Fire-and-forget — stopSession isn't async, and a network error here
  // shouldn't block teardown. Safe across modes (voice / ptt / no-session).
  function flushTranscriptBuffer() {
    // First, harvest any in-flight bubbles whose finalize event never
    // arrived (assistant cut off mid-stream when session closed, or
    // user-transcription still pending). Same shaping rule as
    // finalizeBubble: [voice] prefix for user, raw for assistant.
    for (const [itemId, entry] of itemBubbles) {
      if (!entry || !entry.text) continue;
      const trimmed = entry.text.trim();
      if (trimmed.length === 0) continue;
      // Skip mirrored items (see finalizeBubble for rationale).
      if (mirroredItemIds.has(itemId)) {
        mirroredItemIds.delete(itemId);
        continue;
      }
      const text = entry.role === 'user' ? `[voice] ${trimmed}` : trimmed;
      sessionTranscriptBuffer.push({ role: entry.role, text, item_id: itemId });
    }
    if (sessionTranscriptBuffer.length === 0) return;
    const items = sessionTranscriptBuffer.slice();
    sessionTranscriptBuffer = [];
    // Use the videoId captured at session start, NOT the current one —
    // by the time we flush, location may have changed (Shorts swipe).
    const videoId = sessionVideoId;
    if (!videoId) {
      lexLog(`[lex-session] flush skipped: no videoId (${items.length} items dropped)`);
      return;
    }
    try {
      chrome.runtime.sendMessage({
        type: 'APPEND_CONVERSATION_ITEMS',
        videoId,
        items,
        // v1.10.0 ФИКС 1 / v1.12.0 cleanup: legacy path всегда пишет в
        // thread — noPersistentThread gating ушёл в LexVoice модуль
        // (voice/thread-writer.js).
        noPersistentThread: false,
      });
      lexLog(`[lex-session] flush: sent ${items.length} items for ${videoId}`);
    } catch (err) {
      console.error('[lex-session] flush sendMessage failed:', err);
    }
  }

  // Single server-event handler for both voice and PTT modes. Common path:
  // user/assistant transcript bubbles (delta/completed/done), barge-in. Mode-
  // specific branches:
  //   voice → idle-timer reset on activity, status-badge state machine
  //   ptt   → button state machine, remote-receiver mute/unmute on RTP
  //           start/stop, mic re-enable on response end
  function handleServerEvent(evt) {
    if (!evt || !evt.type) return;
    const type = evt.type;
    // Server-side error — surface the full payload so we can see what
    // OpenAI rejected (most often a malformed session.update).
    if (type === 'error') {
      console.error('[lex-session] server error:', JSON.stringify(evt));
      return;
    }
    // 1.5.12: client-side idle-disconnect timer (both voice + PTT).
    // Re-arm on user activity (speech_started — voice/server-VAD only)
    // and on response.done (model finished). Cancel while the model is
    // actively talking (response.created / output_audio_buffer.started)
    // — the response itself counts as "not silent". resetIdleTimer is a
    // no-op when the knob is empty / < 5 (timer disabled).
    if (
      type === 'input_audio_buffer.speech_started' ||
      type === 'response.done'
    ) {
      resetIdleTimer();
    }
    if (
      type === 'response.created' ||
      type === VoiceEvents.OUTPUT_AUDIO_STARTED
    ) {
      cancelIdleTimer();
    }
    // Mark mirror item ids as "do-not-buffer". Server emits
    // conversation.item.added (or .created on older API revs) for every
    // conversation.item.create we send. We only consume slots reserved in
    // STREAM_DONE word-click mirror — other item.added events (e.g. seed
    // history at session start) are ignored because mirrorAcksPending == 0.
    if (
      (type === 'conversation.item.added' || type === 'conversation.item.created') &&
      mirrorAcksPending > 0
    ) {
      const id = evt.item && evt.item.id;
      if (id) mirroredItemIds.add(id);
      mirrorAcksPending--;
      // fall through — this branch has no other consumers today
    }
    // VAD detected speech start — pre-create the user-bubble NOW (before the
    // assistant transcript begins streaming). speech_started carries the
    // item_id that all later transcription events use, so getOrCreateBubble
    // here and on input_audio_transcription.delta below land on the same
    // entry. This is the documented OpenAI path; ChatGPT uses it too.
    if (
      type === 'input_audio_buffer.speech_started' &&
      evt.item_id &&
      !mirroredItemIds.has(evt.item_id) &&
      (sessionMode === 'voice' || sessionMode === 'ptt')
    ) {
      getOrCreateBubble(evt.item_id, 'user');
    }
    // Whisper couldn't make sense of the audio — the bubble we created on
    // speech_started has no transcript and never will. Drop it from DOM.
    if (type === 'conversation.item.input_audio_transcription.failed' && evt.item_id) {
      const entry = itemBubbles.get(evt.item_id);
      if (entry && entry.bubble && entry.bubble.parentNode) {
        entry.bubble.parentNode.removeChild(entry.bubble);
      }
      itemBubbles.delete(evt.item_id);
      return;
    }
    // User speech transcription (shared path). delta is a string per API;
    // .completed carries the full transcript.
    if (type === 'conversation.item.input_audio_transcription.delta') {
      appendDelta(evt.item_id, 'user', evt.delta || '');
      return;
    }
    if (type === 'conversation.item.input_audio_transcription.completed') {
      voiceTurnUserText = evt.transcript || '';
      finalizeBubble(evt.item_id, evt.transcript || '');
      return;
    }
    // Assistant speech transcript (shared path).
    if (type === 'response.output_audio_transcript.delta') {
      appendDelta(evt.item_id, 'assistant', evt.delta || '');
      return;
    }
    if (type === 'response.output_audio_transcript.done') {
      voiceTurnAssistantText = evt.transcript || '';
      // 1.5.39+: capture the bubble reference for response.done's cost-pill
      // logic SYNCHRONOUSLY here. response.done arrives within ms after
      // this event and reads realtimePendingAssistantBubble; the typing-
      // smoothing pipeline pushes finalizeBubble (which used to write the
      // slot) behind the queue-drain, so by the time response.done lands
      // the slot would still be null and the cost pill would be dropped.
      // The rest of finalize (markdown swap, byline, timing, conversation-
      // thread push) still waits for the typing buffer to drain — that's
      // what flushVoiceTypingAndThen below buys us.
      const entry = itemBubbles.get(evt.item_id);
      if (entry?.bubble) realtimePendingAssistantBubble = entry.bubble;
      flushVoiceTypingAndThen(() => {
        finalizeBubble(evt.item_id, evt.transcript || '');
      });
      return;
    }
    // Out-of-band transcription text stream. Two event names cover both
    // GA naming conventions OpenAI has shipped — the cookbook samples
    // accumulate from both. We route by response_id (captured on
    // response.created with our metadata.purpose) so deltas from the
    // main speech-to-speech response (none of these events come back
    // for it under normal operation, but we filter defensively) don't
    // pollute the user-bubble.
    if (
      (type === 'response.output_text.delta' || type === 'response.text.delta') &&
      oobTranscriptionResponseId &&
      evt.response_id === oobTranscriptionResponseId
    ) {
      const piece = evt.delta || '';
      if (piece) {
        if (oobTranscriptionFirstDeltaAt == null) {
          oobTranscriptionFirstDeltaAt = performance.now();
        }
        oobTranscriptionTextBuffer += piece;
        // Optimistic streaming: feed the same delta into the user-bubble
        // so the user sees the transcript materializing as the model
        // works on it (parity with mini_transcribe.delta path).
        if (oobTranscriptionUserItemId) {
          appendDelta(oobTranscriptionUserItemId, 'user', piece);
        }
      }
      return;
    }
    // Barge-in: model cut off mid-response. Pin whatever streamed so far
    // as a finalized bubble — it's part of the conversation history.
    if (type === 'conversation.item.truncated') {
      // If the voice-typing loop was still drawing this bubble, drop the
      // unwritten tail from entry.text so finalizeBubble's markdown swap
      // doesn't flash the post-barge-in transcript back onto the screen.
      const entry = itemBubbles.get(evt.item_id);
      if (entry && voiceTypingTargetBubble === entry.bubble && voiceTypingBuffer.length > 0) {
        entry.text = entry.text.slice(0, entry.text.length - voiceTypingBuffer.length);
      }
      stopVoiceTyping();
      truncateBubble(evt.item_id);
      return;
    }
    // response.created — model started replying.
    //   voice → status badge "Модель отвечает..."
    //   ptt   → big button flips to "speaking"
    if (type === 'response.created') {
      if (!sessionActive) return;
      // OOB transcription path: distinguish OUR side-call from the main
      // speech-to-speech response by the metadata.purpose marker we set
      // in the response.create payload. Capture the response_id so all
      // subsequent response.* events can be routed to the right pile
      // (main → audio + bubble cost pill; OOB → text buffer + transcript
      // user-bubble + transcription-row insert). Cookbook recommends
      // metadata as the official way to distinguish.
      const purpose = evt.response?.metadata?.purpose;
      if (purpose === 'lex_oob_transcription') {
        oobTranscriptionResponseId = evt.response?.id || null;
        // Don't flip the assistant-status badge for our side-call —
        // it'd flicker between "speaking"/"listening" without the user
        // hearing anything.
        return;
      }
      // 1.5.23/1.5.24/1.5.25: new turn — drop any leftover cost-pill
      // plumbing from the prior response. (Pending bubble bumps fresh
      // in finalizeBubble on the new assistant turn.)
      realtimePendingUsage = null;
      realtimePendingAssistantBubble = null;
      if (sessionMode === 'voice') {
        showMicStatus(VOICE_MSG_SPEAKING, true);
        // v1.5.257: voice-mode pill — model started replying, flip EQ to
        // model playback.
        swapModePillEqSource('model');
      }
      else if (sessionMode === 'ptt') setPttButtonState('speaking');
      return;
    }
    // 1.5.13: input_audio_buffer.committed marks the moment the server has
    // accepted the user's turn — for both voice (server VAD auto-commit)
    // and PTT (manual input_audio_buffer.commit). Stamp so the next
    // output_audio_buffer.started can compute TTFAudio.
    if (type === 'input_audio_buffer.committed') {
      realtimeUserCommittedAt = performance.now();
      realtimePendingTtfAudioMs = null;
      // 1.5.41: independent turn-start stamp for the calls.total_ms field.
      // Only the FIRST commit per turn counts — barge-in / cancel-replay
      // re-commits keep the original turn boundary.
      if (voiceTurnStartedAt == null) voiceTurnStartedAt = realtimeUserCommittedAt;
      // Out-of-band transcription: kick off the parallel response.create
      // immediately after commit. Per OpenAI cookbook this is the
      // documented timing — sending earlier risks the server not yet
      // having materialized the user item; sending later wastes the
      // round-trip. conversation:'none' isolates the response from the
      // main speech-to-speech dialogue (no audio output, no entry in
      // session conversation). metadata.purpose lets us distinguish
      // OUR response from the main one when both are in flight.
      if (
        transcriptionModeSnapshot === 'out_of_band' &&
        sessionDc && sessionDc.readyState === 'open' &&
        evt.item_id
      ) {
        try {
          oobTranscriptionUserItemId = evt.item_id;
          oobTranscriptionTextBuffer = '';
          oobTranscriptionResponseId = null;
          oobTranscriptionStartedAt = performance.now();
          oobTranscriptionFirstDeltaAt = null;
          // Pre-create the user-bubble keyed by the user item_id, same
          // way speech_started does in mini_transcribe mode. The OOB
          // text will land in this bubble when it arrives.
          getOrCreateBubble(evt.item_id, 'user');
          const oobReq = {
            type: 'response.create',
            response: {
              conversation: 'none',
              output_modalities: ['text'],
              max_output_tokens: 1000,
              metadata: { purpose: 'lex_oob_transcription', user_item_id: evt.item_id },
              instructions: transcriptionPromptTextSnapshot,
              // Scope to ONLY the just-committed user turn — without
              // input/[item_reference], the model would consider the
              // entire session history (cookbook caveat: "supply only
              // that item_id to avoid full session context").
              input: [{ type: 'item_reference', id: evt.item_id }],
            },
          };
          sessionDc.send(JSON.stringify(oobReq));
        } catch (err) {
          console.warn('[lex-session] OOB response.create send failed:', err?.message || err);
        }
      }
    }
    // PTT-only WebRTC events: fresh RTP flow / stop. .started fires before
    // first audio_transcript event — right moment to unmute the receiver
    // after a previous cancel + clear cycle. .stopped fires when playback
    // truly ended (NOT when generation ended) — right moment to flip the
    // button back to ready.
    if (type === VoiceEvents.OUTPUT_AUDIO_STARTED) {
      if (sessionMode === 'ptt' && sessionActive) unmuteRemote();
      // 1.5.13: first audio packet leaving the server — capture TTFAudio.
      // Only the FIRST .started per turn counts; subsequent (interruptions /
      // cancel-replay) reuse the stamp until response.done resets it.
      if (realtimeUserCommittedAt != null && realtimePendingTtfAudioMs == null) {
        realtimePendingTtfAudioMs = performance.now() - realtimeUserCommittedAt;
      }
      // 1.5.41: same metric, separate slot for the calls mirror.
      if (voiceTurnStartedAt != null && voiceTurnTtfAudioMs == null) {
        voiceTurnTtfAudioMs = performance.now() - voiceTurnStartedAt;
      }
      return;
    }
    if (type === VoiceEvents.OUTPUT_AUDIO_STOPPED) {
      if (sessionMode === 'ptt' && sessionActive) setPttButtonState('ready');
      return;
    }
    // Server-side acknowledgement of output_audio_buffer.clear. Logged for
    // debugging — no UI work needed, audio is already silent.
    if (type === VoiceEvents.OUTPUT_AUDIO_CLEARED) {
      if (sessionMode === 'ptt') lexLog('[lex-session] output audio buffer cleared');
      return;
    }
    // response.done / cancelled — model finished or was canceled.
    //   voice → status badge back to "Голос включён, говорите"
    //   ptt   → re-enable mic tracks (button state is driven by
    //           output_audio_buffer.stopped, NOT by this event)
    // Realtime API sends the actual model name ONLY in session.created /
    // session.updated (inside session.model, per Microsoft Learn / OpenAI
    // ref). response.done has NO model field — verified live. Capture here,
    // remember for the rest of the session, byline reuses the value.
    if (type === 'session.created' || type === 'session.updated') {
      const m = evt.session?.model;
      if (m) {
        lastSeenRealtimeModel = m;
      }
    }
    if (type === 'response.done' || type === 'response.cancelled' || type === 'response.canceled') {
      if (!sessionActive) return;
      // OOB transcription path: this response.done belongs to OUR
      // side-call, not the main speech-to-speech response. Finalize
      // the user-bubble with the buffered text, ship a transcription
      // side-row to Supabase, and reset OOB state. Don't fall through
      // to the main-response logic below — none of voice-turn slots
      // (TTFAudio, voiceTurnAssistantText, etc.) belong to us.
      if (oobTranscriptionResponseId && evt.response?.id === oobTranscriptionResponseId) {
        const finalText = oobTranscriptionTextBuffer.trim();
        const itemId = oobTranscriptionUserItemId;
        if (finalText && itemId) {
          // Override anything appendDelta streamed into the bubble with
          // the canonical final text — same shape mini_transcribe does
          // on .completed (rare cases the streamed concatenation doesn't
          // exactly match the final text, e.g. trailing punctuation).
          finalizeBubble(itemId, finalText);
          voiceTurnUserText = finalText;
        } else if (itemId) {
          // Empty OOB result — drop the pre-created bubble. Same UX as
          // mini_transcribe's input_audio_transcription.failed branch.
          const entry = itemBubbles.get(itemId);
          if (entry && entry.bubble && entry.bubble.parentNode) {
            entry.bubble.parentNode.removeChild(entry.bubble);
          }
          itemBubbles.delete(itemId);
          console.warn('[lex-session] OOB transcription returned empty for response_id=' + evt.response.id);
        }
        // Side-row in calls. SW computes cost from the OOB usage block
        // using the SAME voice-model pricing entry — these tokens are
        // billed at the voice model's text rate by OpenAI.
        const oobUsage = evt.response?.usage || null;
        const oobBreakdown = oobUsage ? extractRealtimeVoiceBreakdown(oobUsage) : null;
        const oobTtft = oobTranscriptionFirstDeltaAt != null && oobTranscriptionStartedAt != null
          ? Math.round(oobTranscriptionFirstDeltaAt - oobTranscriptionStartedAt) : null;
        const oobTotal = oobTranscriptionStartedAt != null
          ? Math.round(performance.now() - oobTranscriptionStartedAt) : null;
        const oobErr = (evt.response?.status === 'failed')
          ? (evt.response?.status_details?.error?.message || 'OOB response failed')
          : (!finalText && oobBreakdown ? null : (!finalText ? 'OOB returned empty' : null));
        try {
          chrome.runtime.sendMessage({
            type: 'RECORD_TRANSCRIPTION_CALL',
            payload: {
              voiceModelId: voiceModelIdSnapshot,
              promptText: transcriptionPromptTextSnapshot,
              turn_index: voiceTurnIndex,
              output_text: finalText || null,
              ttft_ms: oobTtft,
              total_ms: oobTotal,
              breakdown: oobBreakdown,
              max_tokens: 1000,
              error_message: oobErr,
            },
          }).catch(() => {});
        } catch (_) { /* non-fatal */ }
        // Race-defer flush: if main response.done already landed and
        // stashed a voice-payload waiting for our transcript, fill it
        // in now and ship.
        if (pendingMainVoiceCallPayload) {
          if (pendingMainVoiceCallTimer) {
            clearTimeout(pendingMainVoiceCallTimer);
            pendingMainVoiceCallTimer = null;
          }
          pendingMainVoiceCallPayload.input_text = finalText || null;
          try {
            chrome.runtime.sendMessage({
              type: 'RECORD_VOICE_CALL',
              payload: pendingMainVoiceCallPayload,
            }).catch(() => {});
          } catch (_) { /* non-fatal */ }
          pendingMainVoiceCallPayload = null;
          voiceTurnIndex += 1;
        }
        // Reset OOB per-turn slots — the main response.done (which still
        // arrives, from the main speech-to-speech response with
        // create_response:true) will go through the normal branch below.
        oobTranscriptionResponseId = null;
        oobTranscriptionUserItemId = null;
        oobTranscriptionTextBuffer = '';
        oobTranscriptionStartedAt = null;
        oobTranscriptionFirstDeltaAt = null;
        return;
      }
      // 1.5.25: response.done is the LAST event of a response sequence
      // (after response.audio_transcript.done which already triggered
      // finalizeBubble for the assistant). usage is in evt.response.usage
      // and is always present per OpenAI docs ("emitted no matter the
      // final state") — partial counts on cancel/truncate are still
      // useful. finalizeBubble already stashed the assistant bubble
      // synchronously into realtimePendingAssistantBubble; here we
      // resolve the apiModel asynchronously and mount the pills inside
      // the .then.
      const usage = evt.response?.usage || null;
      const bubbleRef = realtimePendingAssistantBubble;
      // Snapshot for the closure below. Reset module slots immediately
      // so the next response.created starts clean even if applyVoice
      // CostPills's microtask runs after it.
      realtimePendingUsage = null;
      realtimePendingAssistantBubble = null;
      if (usage && bubbleRef) {
        const breakdown = extractRealtimeVoiceBreakdown(usage);
        getActiveVoiceModelId().then((vid) => {
          // Internal model id — the server owns the api_model (see the quote).
          applyVoiceCostPills(bubbleRef, breakdown, vid);
        }).catch(() => {});
      }
      // 1.5.41: ship a row to public.calls for this finished turn. We pack
      // every per-turn slot we accumulated (transcripts, TTFAudio, total
      // duration, full usage breakdown) plus the session-level snapshots
      // (modelId, instructions, max-response-tokens). The SW resolves
      // session_id, upserts the prompt, computes cost, and inserts.
      // .cancelled / .canceled count as a successful turn — that's a user
      // barge-in / PTT cancel, not an error.
      //
      // Empty-turn guard: response.cancelled / response.canceled can fire
      // before any audio or transcript exchange happened (instant cancel,
      // session glitch). With nothing to record we skip the row.
      const rtBreakdown = usage ? extractRealtimeVoiceBreakdown(usage) : null;
      const rtHasContent = !!(voiceTurnUserText || voiceTurnAssistantText || rtBreakdown);
      if (rtHasContent) {
        const total_ms = (voiceTurnStartedAt != null)
          ? Math.round(performance.now() - voiceTurnStartedAt)
          : null;
        const buildVoicePayload = (inputTextOverride) => ({
          voiceModelId: voiceModelIdSnapshot,
          promptText: voiceInstructionsSnapshot,
          turn_index: voiceTurnIndex,
          input_text: (inputTextOverride !== undefined ? inputTextOverride : voiceTurnUserText) || null,
          output_text: voiceTurnAssistantText || null,
          ttft_ms: voiceTurnTtfAudioMs != null ? Math.round(voiceTurnTtfAudioMs) : null,
          total_ms,
          breakdown: rtBreakdown,
          effort: voiceEffortSnapshot,
          max_tokens: voiceMaxResponseTokensSnapshot,
          error_message: null,
          http_status: null,
          transcription_mode: transcriptionModeSnapshot, // 'mini_transcribe' | 'out_of_band'
        });
        // OOB-mode race-defer: if main response.done arrived BEFORE the
        // OOB transcription completed, voiceTurnUserText is still empty
        // and we'd record input_text=null. Stash the payload and let
        // the OOB-done branch fire it with the resolved transcript.
        // Watchdog forces the row out after 5s even if OOB never
        // completes (server timeout / ws close mid-flight) — better a
        // row with input_text=null than a permanently lost turn.
        if (transcriptionModeSnapshot === 'out_of_band' && oobTranscriptionResponseId) {
          pendingMainVoiceCallPayload = buildVoicePayload();
          if (pendingMainVoiceCallTimer) clearTimeout(pendingMainVoiceCallTimer);
          pendingMainVoiceCallTimer = setTimeout(() => {
            if (!pendingMainVoiceCallPayload) return;
            try {
              chrome.runtime.sendMessage({
                type: 'RECORD_VOICE_CALL',
                payload: pendingMainVoiceCallPayload,
              }).catch(() => {});
            } catch (_) { /* non-fatal */ }
            pendingMainVoiceCallPayload = null;
            pendingMainVoiceCallTimer = null;
            voiceTurnIndex += 1;
          }, 5000);
        } else {
          try {
            chrome.runtime.sendMessage({
              type: 'RECORD_VOICE_CALL',
              payload: buildVoicePayload(),
            }).catch(() => {});
          } catch (_) { /* non-fatal */ }
          voiceTurnIndex += 1;
        }
      }
      // Reset per-turn slots whether or not we recorded — the next turn
      // starts fresh either way. Session-level snapshots stay put until
      // session end.
      voiceTurnStartedAt = null;
      voiceTurnTtfAudioMs = null;
      voiceTurnUserText = '';
      voiceTurnAssistantText = '';
      if (sessionMode === 'voice') {
        showMicStatus(VOICE_MSG_LISTENING, true);
        // v1.5.257: voice-mode pill — model done, flip EQ back to mic.
        swapModePillEqSource('mic');
      } else if (sessionMode === 'ptt' && sessionLocalStream) {
        sessionLocalStream.getAudioTracks().forEach((t) => { t.enabled = true; });
      }
      return;
    }
  }

  // --- Remote audio mute (PTT-only) -------------------------------------
  // Mute/unmute the remote audio track at the RTP receiver level — the
  // only way to silence WebRTC playback instantly (the jitter buffer
  // keeps decoding regardless of <audio> pause state). Voice mode never
  // calls these — mode guard makes calling them from a shared handler safe.
  function muteRemote() {
    if (sessionMode !== 'ptt') return;
    sessionRemoteReceivers.forEach((r) => {
      if (r && r.track) r.track.enabled = false;
    });
  }
  function unmuteRemote() {
    if (sessionMode !== 'ptt') return;
    sessionRemoteReceivers.forEach((r) => {
      if (r && r.track) r.track.enabled = true;
    });
  }

  // v1.5.253: drive the inline pill's right-side action button. State
  // machine is unchanged ('ready' = listening to user, 'speaking' = model
  // responding); only the DOM swap moved from popup → pill. Also re-routes
  // the equalizer source so the bars track mic during 'ready' and the
  // model playback during 'speaking'.
  function setPttButtonState(state) {
    const prev = pttButtonState;
    pttButtonState = state;
    if (!modePillEl || !modePillActionBtn) return;
    if (state === 'speaking') {
      modePillActionBtn.dataset.action = 'stop';
      modePillActionBtn.innerHTML = PTT_PILL_STOP_SVG;
      modePillActionBtn.disabled = false;
      modePillActionBtn.setAttribute('aria-label', LXT('action.stop'));
      modePillActionBtn.title = LXT('action.stop');
      if (prev !== 'speaking') swapModePillEqSource('model');
    } else {
      modePillActionBtn.dataset.action = 'send';
      modePillActionBtn.innerHTML = PTT_PILL_SEND_SVG;
      // Latch reset — re-arm the speech detector for the next turn.
      // v1.13.x: с factory voice handle mic-RMS analyser больше не
      // привязан к shared.js sessionLocalStream, и латч не re-arm'ится
      // через tick(). Поэтому кнопка Send активна сразу после "ready" —
      // юзер может послать новый turn в любой момент (модель договорила,
      // юзер сам остановил). Латч оставлен на случай восстановления
      // mic-RMS pipeline'а — он dead code, но безвреден.
      modePillSpeechDetected = false;
      modePillActionBtn.disabled = false;
      modePillActionBtn.setAttribute('aria-label', LXT('common.send'));
      modePillActionBtn.title = LXT('common.send');
      if (prev !== 'ready') swapModePillEqSource('mic');
    }
  }

  // Click on the big PTT button: ready → commit + ask for response,
  // speaking → cancel the in-flight response. The state machine flips
  // back automatically on response.done (handled in handleServerEvent).
  // PTT-only — guarded by sessionMode === 'ptt' since the button only
  // exists inside the PTT popup.
  function handlePttButtonClick() {
    if (sessionMode !== 'ptt' || !sessionActive) return;
    if (!sessionDc) return;
    // 1.5.12: any PTT button click counts as user activity — re-arm the
    // client-side idle timer. PTT has no server VAD, so this is the only
    // explicit "user is here" signal we get.
    resetIdleTimer();
    if (pttButtonState === 'ready') {
      // Commit accumulated audio + ask the model to reply. Mute mic so
      // the model's response audio (echo / hot mic) doesn't leak into
      // the next user turn.
      if (sessionLocalStream) {
        sessionLocalStream.getAudioTracks().forEach((t) => { t.enabled = false; });
      }
      try { sessionDc.send(JSON.stringify({ type: 'input_audio_buffer.commit' })); } catch (err) {
        console.error('[lex-session] commit failed:', err);
      }
      try { sessionDc.send(JSON.stringify({ type: 'response.create' })); } catch (err) {
        console.error('[lex-session] response.create failed:', err);
      }
      setPttButtonState('speaking');
    } else {
      // Speaking → cancel mid-flight. Order matters here:
      //   1. Mute the remote receiver locally — the jitter buffer keeps
      //      decoding even after the server stops sending, and pausing
      //      the <audio> element doesn't help. Only receiver.track.enabled
      //      = false silences playback instantly.
      //   2. Tell the server to stop generating (response.cancel) and
      //      drop any queued packets (output_audio_buffer.clear, WebRTC-
      //      only). These also keep the server-side conversation history
      //      in sync with what the user actually heard.
      //   3. Re-enable the mic and flip the button to ready immediately
      //      — don't wait for response.cancelled, the user has already
      //      moved on.
      muteRemote();
      try { sessionDc.send(JSON.stringify({ type: 'response.cancel' })); } catch (err) {
        console.error('[lex-session] response.cancel failed:', err);
      }
      try { sessionDc.send(JSON.stringify({ type: VoiceEvents.OUTPUT_AUDIO_CLEAR })); } catch (err) {
        console.error('[lex-session] ' + VoiceEvents.OUTPUT_AUDIO_CLEAR + ' failed:', err);
      }
      if (sessionLocalStream) {
        sessionLocalStream.getAudioTracks().forEach((t) => { t.enabled = true; });
      }
      setPttButtonState('ready');
    }
  }


  // v1.5.253: mount the inline pill inside .ytvocab-chat-mode-slot, hiding
  // the three mode icons (mic / voice / ptt) via the host class. Textarea
  // + ⚙ + cost + send stay visible — user can still type while a voice
  // session or dictation is active.
  //
  // v1.5.256: opts.connecting=true mounts in the loading state — bars
  // pulse muted via CSS, action button hidden via opacity:0, equalizer
  // RAF NOT started yet (CSS animation drives the visual). On
  // setupComplete, setModePillConnecting(false) flips the state and
  // arms the real equalizer.
  //
  // v1.5.257: opts.mode picks the variant — 'ptt' (× + EQ + send/stop),
  // 'voice' (× + EQ, no action button — CSS hides via data-mode), or
  // 'dictation' (× + EQ + send-only). modePillMode drives downstream
  // dispatch in click handlers and the EQ source picker.
  function showModePill(opts) {
    if (!activePopup) return;
    const slot = activePopup.querySelector('.ytvocab-chat-mode-slot');
    if (!slot) return;
    const connecting = !!(opts && opts.connecting);
    const mode = (opts && opts.mode) || 'ptt';
    if (modePillEl) {
      // Already mounted (e.g. session resume) — just refresh state.
      modePillEl.dataset.state = connecting ? 'connecting' : '';
      return;
    }
    modePillMode = mode;
    slot.classList.add('ytvocab-chat-mode-slot-pill');
    const pill = document.createElement('div');
    pill.className = 'ytvocab-chat-mode-pill';
    pill.dataset.mode = mode;
    if (connecting) pill.dataset.state = 'connecting';
    const bars = Array.from({ length: 12 })
      .map(() => '<span class="ytvocab-chat-mode-pill-eq-bar"></span>')
      .join('');
    // Action button is always rendered for layout uniformity, but CSS
    // hides it via data-mode for variants that don't use it (voice).
    // PTT and dictation start with a disabled send (speech-latch
    // un-disables on first audible mic energy — see startModePill
    // Equalizer).
    pill.innerHTML = [
      `<button class="ytvocab-chat-mode-pill-close" aria-label="${LXT('common.close')}" title="${LXT('common.close')}">×</button>`,
      '<span class="ytvocab-chat-mode-pill-eq">' + bars + '</span>',
      `<button class="ytvocab-chat-mode-pill-action" data-action="send" disabled aria-label="${LXT('common.send')}" title="${LXT('common.send')}">` + PTT_PILL_SEND_SVG + '</button>',
    ].join('');
    slot.appendChild(pill);
    modePillEl = pill;
    modePillBars = pill.querySelectorAll('.ytvocab-chat-mode-pill-eq-bar');
    modePillActionBtn = pill.querySelector('.ytvocab-chat-mode-pill-action');
    modePillSpeechDetected = false;
    modePillTranscribing = false;
    // Only start the equalizer when we're past connecting — during
    // connecting the CSS keyframe handles bar visuals.
    if (!connecting) startModePillEqualizer();
  }

  // v1.5.256: setupComplete handler in both providers calls this to clear
  // the loading state. Arms the equalizer if it wasn't already running.
  function setModePillConnecting(connecting) {
    if (!modePillEl) return;
    modePillEl.dataset.state = connecting ? 'connecting' : '';
    if (!connecting && !modePillAnalyser) {
      startModePillEqualizer();
    }
  }

  // v1.5.257: dictation-only — flip the pill into a transcribing visual
  // while we wait for the OpenAI transcription round-trip. Bars freeze
  // muted, action button hidden via CSS (data-state="transcribing").
  function setModePillTranscribing(on) {
    modePillTranscribing = !!on;
    if (!modePillEl) return;
    modePillEl.dataset.state = on ? 'transcribing' : '';
  }

  function hideModePill() {
    stopModePillEqualizer();
    if (modePillEl && modePillEl.parentNode) {
      modePillEl.parentNode.removeChild(modePillEl);
    }
    modePillEl = null;
    modePillBars = null;
    modePillActionBtn = null;
    modePillMode = null;
    modePillSpeechDetected = false;
    modePillTranscribing = false;
    if (activePopup) {
      const slot = activePopup.querySelector('.ytvocab-chat-mode-slot');
      if (slot) slot.classList.remove('ytvocab-chat-mode-slot-pill');
    }
  }

  // v1.5.253: equalizer subsystem — single AnalyserNode shared between the
  // user-mic and model-playback taps. Bars are 12 thin spans inside the
  // pill; height set inline on each RAF tick from the frequency bins.
  // Speech-detect latch — once mic energy crosses the threshold, send-
  // action enables and STAYS enabled until the next state transition.
  function startModePillEqualizer() {
    // v1.13.x: REMOVED. The old equalizer opened an AnalyserNode + RAF that
    // read frequency bins off sessionLocalStream / geminiVoiceLocalStream /
    // the playback analyser — all empty under the factory voice handle, so the
    // bars never moved (the "half-working" equalizer). Bars are now
    // driven by the REAL mic RMS level via onMicLevel in chat-surface.js (see
    // startMicEqualizer there). Kept as a no-op so the call sites (showModePill
    // / setModePillConnecting) stay safe; modePillAnalyser stays null, which
    // also keeps swapModePillEqSource / stopModePillEqualizer / ensureModePill
    // PlaybackAnalyser inert (they all early-return when the analyser is null).
  }

  function stopModePillEqualizer() {
    if (modePillRafId) {
      cancelAnimationFrame(modePillRafId);
      modePillRafId = null;
    }
    try { if (modePillUserSource) modePillUserSource.disconnect(); } catch {}
    try { if (modePillModelSource) modePillModelSource.disconnect(); } catch {}
    modePillUserSource = null;
    modePillModelSource = null;
    modePillActiveAnalyser = null;
    if (modePillAnalyserCtx && modePillAnalyserCtxOwned) {
      try { modePillAnalyserCtx.close(); } catch {}
    }
    modePillAnalyser = null;
    modePillAnalyserCtx = null;
    modePillAnalyserCtxOwned = false;
  }

  // Disconnect previous source, connect the new one. 'mic' taps the local
  // stream (dictation owns its own; otherwise OpenAI sessionLocalStream).
  // 'model' taps the OpenAI remote-receiver track (via
  // createMediaStreamSource on a wrapping MediaStream).
  // v1.5.257: dictation mode adds modePillDictationStream as the first
  // mic candidate so the EQ taps the recording stream that LexDictation
  // owns (separate from the voice-session streams).
  function swapModePillEqSource(which) {
    if (!modePillAnalyser || !modePillAnalyserCtx) return;
    try { if (modePillUserSource) modePillUserSource.disconnect(); } catch {}
    try { if (modePillModelSource) modePillModelSource.disconnect(); } catch {}
    modePillUserSource = null;
    modePillModelSource = null;
    if (which === 'mic') {
      modePillActiveAnalyser = modePillAnalyser;
      // Prefer dictation stream when the pill is in dictation mode —
      // dictation has its own recorder with its own MediaStream.
      const stream = (modePillMode === 'dictation' && modePillDictationStream)
        ? modePillDictationStream
        : sessionLocalStream;
      if (!stream) return;
      try {
        modePillUserSource = modePillAnalyserCtx.createMediaStreamSource(stream);
        modePillUserSource.connect(modePillAnalyser);
      } catch (err) {
        console.warn('[lex-ptt-pill] mic source tap failed:', err);
      }
    } else if (which === 'model') {
      if (sessionRemoteReceivers && sessionRemoteReceivers.length > 0) {
        modePillActiveAnalyser = modePillAnalyser;
        try {
          const track = sessionRemoteReceivers[0].track;
          if (track) {
            const remoteStream = new MediaStream([track]);
            modePillModelSource = modePillAnalyserCtx.createMediaStreamSource(remoteStream);
            modePillModelSource.connect(modePillAnalyser);
          }
        } catch (err) {
          console.warn('[lex-ptt-pill] model source tap failed:', err);
        }
      }
    }
  }


  // Append an empty assistant bubble and remember it for streaming chunks.
  // Called BEFORE chrome.runtime.sendMessage for the first answer or any
  // chat-turn — so STREAM_CHUNK has a target the moment the first chunk lands.
  function beginAssistantBubble() {
    const historyEl = getChatHistoryEl();
    if (!historyEl) return;
    // New turn — drop any leftover queue from a previous answer (model switch
    // mid-stream, error retry, etc) so the new typing starts from a clean slate.
    stopTyping();
    const bubble = createChatBubble('assistant', '');
    historyEl.appendChild(bubble);
    currentAssistantBubble = bubble;
  }

  // Append a user bubble with the literal request text. Used by word-click
  // flow so the user sees the same payload that gets sent to the API
  // ("Extract a chunk with this word and explain it. Word: ... Context: ..."),
  // matching the rendering of plain chat-textarea messages above.
  function appendUserBubble(text) {
    const historyEl = getChatHistoryEl();
    if (!historyEl || !text) return;
    const bubble = createChatBubble('user', text);
    historyEl.appendChild(bubble);
  }

  // After STREAM_DONE: upgrade the streamed bubble's plain text to markdown
  // HTML (during streaming we keep textContent for speed; a one-shot
  // innerHTML at the end is cheap).
  function finalizePopup() {
    if (!activePopup || !currentAssistantBubble) return;
    setBubbleMarkdown(currentAssistantBubble, streamedText);
  }

  // Send a chat turn. 1.3.2.d: for OpenAI models, the per-video conversation
  // thread carries history continuity (chat sees teacher summary + word
  // clicks naturally) — we no longer build a messages[] array client-side
  // and stop touching responseCache. For non-OpenAI models, the legacy
  // responseCache + previousResponseId path stays alive (continuity will
  // come when those providers get thread support).
  async function sendChatMessage() {
    // 1.5.10 fix: self-heal activePopup / currentModelId at entry. resetSelectedModel
    // (yt-navigate-finish) and similar paths can null both out between the
    // panel mount and the user's first send — recover them before bailing.
    if (!activePopup && typeof window !== 'undefined' && window.__lexExplainPanel) {
      activePopup = window.__lexExplainPanel;
    }
    if (!activePopup) return;
    if (!currentModelId) {
      currentModelId = await resolveActiveModelId();
    }
    const ta = activePopup.querySelector('.ytvocab-chat-textarea');
    if (!ta) return;
    const text = ta.value.trim();
    if (!text) return;

    // v1.11.0/Этап 2 + v1.12.0/Этап 3: активный LexVoice handle (main
    // chat OR wordchat surface) через глобальный proxy. chat-surface.js
    // sendMessage обычно route'ит сам ДО этого пути, но если кто-то
    // дёргает shared.js sendChatMessage (legacy) — мы тоже отдаём текст
    // активному голосу.
    try {
      const proxy = (typeof window !== 'undefined') ? window.__lexActiveVoiceHandle : null;
      if (proxy && typeof proxy.isMainVoiceActive === 'function' && proxy.isMainVoiceActive()) {
        ta.value = '';
        autoResizeTextarea(ta);
        refreshSendButton(ta);
        const historyEl = getChatHistoryEl();
        if (historyEl) {
          const userBubble = createChatBubble('user', text);
          historyEl.appendChild(userBubble);
        }
        try { proxy.sendMainVoiceText && proxy.sendMainVoiceText(text); }
        catch (err) { console.error('[lex-voice] chat→handle sendUserText failed:', err); }
        return;
      }
    } catch (_) { /* fall through to legacy paths */ }

    // Voice/PTT session active → route the typed message into realtime
    // instead of the text API. The model answers by voice; transcripts of
    // its reply land in the chat through the normal voice flow
    // (response.output_audio_transcript.* events → finalizeBubble).
    // We send response.create to trigger a reply, unlike word-click
    // mirroring which omits it.
    if (sessionActive && (sessionMode === 'voice' || sessionMode === 'ptt') && sessionDc) {
      ta.value = '';
      autoResizeTextarea(ta);
      refreshSendButton(ta);
      const historyEl = getChatHistoryEl();
      if (historyEl) {
        const userBubble = createChatBubble('user', text);
        historyEl.appendChild(userBubble);
      }
      try {
        sessionDc.send(JSON.stringify(makeRealtimeItem('user', text)));
        sessionDc.send(JSON.stringify({ type: 'response.create' }));
        lexLog('[lex-session] chat message → realtime + response.create');
      } catch (err) {
        console.error('[lex-session] chat→realtime dc.send failed:', err);
      }
      return;
    }

    if (!currentModelId) return;

    const chatPromptId = await getActiveChatPromptId();
    const chatPromptText = await getChatPromptText(chatPromptId);
    const isOpenAI = !!(activePopup && activePopup.querySelector(
      `.ytvocab-models-bar-openai .ytvocab-model-btn[data-model-id="${currentModelId}"]`
    ));

    // Legacy cache path lives on for non-OpenAI providers (no thread).
    const cacheKey = `${currentModelId}::${chatPromptId}`;
    let cached = null;
    if (!isOpenAI) {
      cached = responseCache.get(cacheKey);
      if (!cached || !Array.isArray(cached.messages)) {
        cached = { messages: [], systemPromptSnapshot: chatPromptText, actualModel: null };
        responseCache.set(cacheKey, cached);
      }
    }
    currentPromptIdSnapshot = chatPromptId;
    currentSystemPromptSnapshot = cached ? cached.systemPromptSnapshot : '';

    // Clear textarea + render user bubble.
    ta.value = '';
    autoResizeTextarea(ta);
    refreshSendButton(ta);
    const historyEl = getChatHistoryEl();
    if (historyEl) {
      const userBubble = createChatBubble('user', text);
      historyEl.appendChild(userBubble);
    }

    // Push user into legacy cache (non-OpenAI only).
    if (cached) cached.messages.push({ role: 'user', content: text });
    const userCount = cached ? cached.messages.filter((m) => m.role === 'user').length : 1;
    const turnIndex = userCount - 1;

    lockChatInput();
    streamedText = '';
    lastSeenResponseId = null;
    currentRequestId++;
    isStreaming = true;
    isChatFlowStreaming = true;  // signals STREAM_DONE to skip cache writes for this turn
    beginAssistantBubble();

    const previousResponseId = cached ? (cached.responseId ?? null) : null;
    // Multi-lesson: mint the lesson key on the first send (same hook the
    // factory surfaces await as ensureSendContext), then route this legacy
    // word-popup send into the ACTIVE lesson's thread.
    await ensureThreadKey();
    const videoId = currentThreadKey();
    const knobs = await getChatKnobs();

    chrome.runtime.sendMessage({
      type: 'CHAT_MESSAGE',
      word: currentPopupWord,
      modelId: currentModelId,
      promptId: chatPromptId,
      systemPrompt: chatPromptText,           // legacy path
      messages: cached ? cached.messages : [], // legacy path
      text,                                    // 1.3.2.d thread path
      videoId,                                 // 1.3.2.d thread path
      previousResponseId,                      // legacy path
      requestId: currentRequestId,
      turnIndex,
      clickId: currentClickId,
      knobs,
    });
  }

  // Append an error bubble to the chat history. Used both during a live
  // STREAM_ERROR and on cache-hit replay when the cached turn ended in an
  // error. Distinct .ytvocab-chat-msg-error class lets CSS render it with a
  // warning color so it stands out from regular assistant bubbles.
  function showPopupError(error) {
    if (!activePopup) return;
    const historyEl = getChatHistoryEl();
    if (!historyEl) return;
    const bubble = document.createElement('div');
    bubble.className = 'ytvocab-chat-msg ytvocab-chat-msg-error';
    bubble.textContent = error;
    historyEl.appendChild(bubble);
  }

  // --- Word utilities ---

  // Очистка слова от того, что словом не является. Набор — БУКВЫ И ЦИФРЫ ЛЮБОГО
  // ЯЗЫКА плюс апостроф и дефис (они живут внутри слова: don't, well-known).
  //
  // Было `[^\w'-]`, и это молча портило всё нелатинское: `\w` — это ASCII
  // [A-Za-z0-9_], поэтому русское слово превращалось в пустую строку целиком,
  // «café» в «caf», «naïve» в «nave». Флаг `u` эту беду НЕ лечит (проверено
  // запуском: в JS `\w` остаётся ASCII и под `u`, в отличие от `\d`/`\s` он не
  // расширяется) — нужны именно свойства символов \p{L} и \p{N}.
  //
  // Побочно из набора выпал `_`: он не буква и не цифра. Для текста субтитров и
  // выделений это безразлично, а держать подчёркивание внутри слова было
  // артефактом `\w`, а не решением.
  function stripPunctuation(word) {
    return String(word == null ? '' : word).replace(/[^\p{L}\p{N}'-]/gu, '').toLowerCase();
  }

  // Накрыло ли выделение этот элемент. Нужно карандашу, когда он ищет границы
  // куска в НАШИХ словах — и в тексте чужой страницы (page-word-pick.js
  // spanOfRange), и в ленте чата (chat-surface.js chatPickOfRange). Правило
  // одно на обе поверхности намеренно: оно держится на тонкости, которую
  // легко потерять при копировании.
  //
  // Перекрытие считается через range.comparePoint, а НЕ intersectsNode:
  // двойной клик в Chrome сплошь и рядом прихватывает хвостовой пробел, и
  // «касание» соседнего слова обвело бы лишнее. comparePoint отвечает про
  // ТОЧКУ (−1 до выделения / 0 внутри / 1 после), поэтому элемент отбрасывается
  // только когда он целиком по одну сторону.
  function rangeCoversEl(range, el) {
    try {
      const kids = el.childNodes ? el.childNodes.length : 0;
      if (range.comparePoint(el, kids) < 0) return false;   // весь элемент ДО выделения
      if (range.comparePoint(el, 0) > 0) return false;       // весь элемент ПОСЛЕ
      return true;
    } catch (_) { return false; }
  }

  // getActiveWordClickPrompt → chat-prompts.js

  // --- word-popup typing pipeline --------------------------------------
  // Self-contained mirror of the chat's typingTick. Reveals
  // wordPopupStreamedText into the popup body at a steady pace and
  // re-renders markdown every tick, so the answer "writes itself" with
  // live formatting — the same feel as the chat.
  function wordPopupBodyEl() {
    const popup = window.__lexWordPopup;
    return popup ? popup.querySelector('.ytvocab-word-popup-body') : null;
  }
  function wordPopupAppend(text) {
    if (!text) return;
    wordPopupStreamedText += text;
    wordPopupTypingBuffer += text;
    if (wordPopupTypingRaf === null && typeof requestAnimationFrame === 'function') {
      wordPopupTypingLastMs = null;
      wordPopupTypingBudget = 0;
      wordPopupTypingRaf = requestAnimationFrame(wordPopupTypingTick);
    } else if (typeof requestAnimationFrame !== 'function') {
      // Non-DOM fallback: reveal everything at once.
      wordPopupTypingBuffer = '';
      const bodyEl = wordPopupBodyEl();
      if (bodyEl) setBubbleMarkdown(bodyEl, wordPopupStreamedText);
    }
  }
  function wordPopupTypingTick(nowMs) {
    wordPopupTypingRaf = null;
    if (wordPopupTypingLastMs === null) wordPopupTypingLastMs = nowMs;
    const dtMs = nowMs - wordPopupTypingLastMs;
    wordPopupTypingLastMs = nowMs;
    wordPopupTypingBudget += (dtMs / 1000) * TYPING_CHARS_PER_SEC;
    let stepN = Math.floor(wordPopupTypingBudget);
    if (stepN > TYPING_MAX_CHARS_PER_FRAME) stepN = TYPING_MAX_CHARS_PER_FRAME;
    const bodyEl = wordPopupBodyEl();
    if (stepN > 0 && wordPopupTypingBuffer.length > 0) {
      wordPopupTypingBudget -= stepN;
      wordPopupTypingBuffer = wordPopupTypingBuffer.slice(stepN);
      // Visible = full streamed text minus what's still queued — render
      // markdown on the visible prefix so bold/lists/headings collapse to
      // styled HTML the moment their closing token streams in.
      const visibleSoFar = wordPopupStreamedText.slice(
        0, wordPopupStreamedText.length - wordPopupTypingBuffer.length
      );
      if (bodyEl) {
        setBubbleMarkdown(bodyEl, visibleSoFar, { streaming: true });
        bodyEl.scrollTop = bodyEl.scrollHeight;
      }
    }
    if (wordPopupTypingBuffer.length === 0) {
      wordPopupTypingBudget = 0;
      wordPopupTypingLastMs = null;
      const cb = wordPopupTypingFlushCb;
      wordPopupTypingFlushCb = null;
      if (cb) { try { cb(); } catch (err) { console.error('[lex-word-popup] flush cb failed:', err); } }
      return; // loop stops; re-armed by the next wordPopupAppend / flush
    }
    wordPopupTypingRaf = requestAnimationFrame(wordPopupTypingTick);
  }
  // Run cb once the typing buffer drains (STREAM_DONE finalize). Runs
  // synchronously when the buffer is already empty.
  function wordPopupFlushThen(cb) {
    if (wordPopupTypingBuffer.length === 0 && wordPopupTypingRaf === null) {
      try { cb(); } catch (err) { console.error('[lex-word-popup] flush cb failed:', err); }
      return;
    }
    wordPopupTypingFlushCb = cb;
    if (wordPopupTypingRaf === null && typeof requestAnimationFrame === 'function') {
      wordPopupTypingLastMs = null;
      wordPopupTypingBudget = 0;
      wordPopupTypingRaf = requestAnimationFrame(wordPopupTypingTick);
    }
  }
  // Reset the pipeline for a fresh word click — cancels the loop, wipes
  // the queue and the streamed text.
  function wordPopupStopTyping() {
    if (wordPopupTypingRaf !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(wordPopupTypingRaf);
      wordPopupTypingRaf = null;
    }
    wordPopupTypingBuffer = '';
    wordPopupTypingBudget = 0;
    wordPopupTypingLastMs = null;
    wordPopupTypingFlushCb = null;
    wordPopupStreamedText = '';
  }

  // Route STREAM_* messages tagged with wordPopupRequestId. Feeds chunks
  // through the typing pipeline (smooth reveal + live markdown), shows
  // the cost line on DONE (this request only) and folds the cost into
  // the chat header running total.
  function handleWordPopupStream(message) {
    const popup = window.__lexWordPopup;
    if (!popup) return;
    const bodyEl = popup.querySelector('.ytvocab-word-popup-body');
    const metaEl = popup.querySelector('.ytvocab-word-popup-meta');
    if (!bodyEl) return;
    if (message.type === 'STREAM_CHUNK') {
      // Capture the provider-echoed model name (same channel the chat
      // uses) — surfaced in the meta byline on STREAM_DONE.
      if (message._debug_model) wordPopupActualModel = message._debug_model;
      wordPopupAppend(message.text || '');
    } else if (message.type === 'STREAM_DONE') {
      // Let the typing loop finish drawing the queue, then do the final
      // markdown render + meta row — same drain-first guarantee the
      // chat's STREAM_DONE uses via flushTypingAndThen.
      wordPopupFlushThen(() => {
        setBubbleMarkdown(bodyEl, wordPopupStreamedText || '');
        bodyEl.scrollTop = bodyEl.scrollHeight;
        // Meta row — model byline + timing + cost pills, exactly like the
        // chat. applyModelByline / applyTimingPill / applyCostPill append
        // .ytvocab-chat-msg-{byline,timing,cost} children to metaEl, so it
        // gets the same pill styling (CSS scopes .ytvocab-word-popup too).
        if (metaEl) {
          applyModelByline(metaEl, wordPopupActualModel, wordPopupModelId);
          if (typeof message.ttftMs === 'number') {
            applyTimingPill(metaEl, { totalMs: message.ttftMs });
          }
          if ('outputCost' in message || 'inputCost' in message) {
            // One intake (action 'wordClick'): the pill mounts on the popup's
            // meta row and shows THIS request only (input + output combined),
            // while the money rides the wordClicks counter — the popup lives
            // outside the panel, so its pill is not DOM-summed.
            receiveCost({
              action: 'wordClick', bubble: metaEl,
              inputCost: message.inputCost, outputCost: message.outputCost,
            });
          }
          metaEl.hidden = false;
        }
      });
    } else if (message.type === 'STREAM_ERROR') {
      wordPopupStopTyping();
      bodyEl.classList.add('ytvocab-popup-error');
      bodyEl.textContent = message.error || LXT('status.requestError');
    }
    // STREAM_RESPONSE_ID — no thread chaining for the word popup; ignore.
  }

  // getActiveChatPromptId, getChatPromptText → chat-prompts.js

  // getActiveModelId, setActiveModelId, clearActiveModelId, getLastUsedModelId,
  // getModelIdForVideo → chat-model-picker.js

  // KNOB_KEYS, KNOB_DEFAULTS → chat-knobs.js

  // OpenAI Realtime voices (gpt-realtime + gpt-realtime-mini).
  const OPENAI_REALTIME_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse', 'marin', 'cedar'];
  // v1.5.100: subset of OPENAI_REALTIME_VOICES that ALSO works with
  // /v1/audio/speech (gpt-4o-mini-tts). verse / marin / cedar are
  // Realtime-only — picked here only when the user picks them in the
  // selector for voice mode, but the pronunciation tutor's TTS step
  // falls back to 'alloy' on those.
  const OPENAI_TTS_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer'];
  // Gemini Live prebuilt voices (per Google docs — 30 names).
  const GEMINI_LIVE_VOICES = [
    'Achernar', 'Achird', 'Algenib', 'Algieba', 'Alnilam', 'Aoede',
    'Autonoe', 'Callirrhoe', 'Charon', 'Despina', 'Enceladus', 'Erinome',
    'Fenrir', 'Gacrux', 'Iapetus', 'Kore', 'Laomedeia', 'Leda',
    'Orus', 'Puck', 'Pulcherrima', 'Rasalgethi', 'Sadachbia', 'Sadaltager',
    'Schedar', 'Sulafat', 'Umbriel', 'Vindemiatrix', 'Zephyr', 'Zubenelgenubi',
  ];

  // Model bar + effort data — all derived from the model registry
  // (model-registry.js), the single place to add or edit a model:
  //   PROVIDER_API_MODELS — provider → ordered apiModels shown in the bar
  //   API_MODEL_LABEL     — apiModel → UI label
  //   EFFORT_SUPPORT      — apiModel → accepted effort/thinkingLevel values
  //   DEFAULT_EFFORT      — apiModel → default effort/thinkingLevel
  // activeModelId stores a synthetic `<provider>:<apiModel>:<effort>` id.
  const PROVIDER_API_MODELS = LexModelRegistry.providerApiModels;
  const API_MODEL_LABEL = LexModelRegistry.apiModelLabel;
  const EFFORT_SUPPORT = LexModelRegistry.effortSupport;
  const DEFAULT_EFFORT = LexModelRegistry.defaultEffort;
  // Display labels for effort values (kept short to fit dropdowns).
  const EFFORT_LABELS = {
    'none': 'none', 'minimal': 'minimal', 'low': 'low',
    'medium': 'medium', 'high': 'high', 'max': 'max', 'xhigh': 'xhigh',
  };
  // buildSyntheticModelId, parseSyntheticModelId → chat-model-picker.js
  // getRowApiModel, setRowApiModel → chat-model-picker.js

  // EFFORT_BY_API_MODEL_KEY, getApiModelEffort, setApiModelEffort → chat-model-picker.js

  // providerOfModelId, providerOfVoiceModelId → chat-model-picker.js

  // knobSupports → chat-knobs.js

  // 1.5.9: knobs persist in chrome.storage.local (was: session). Session
  // wipes on extension reload — all knob values reset to
  // defaults after every chrome://extensions reload. Now they survive
  // reloads, browser restarts, and SW eviction. Active model / row-effort /
  // popover position / session resumption handle stay in session — those
  // are temporary state that shouldn't outlive a reload.
  // v1.5.100: per-provider voiceName lookup. Replaces the legacy single
  // knobVoiceName key. The active voice provider (openai / google) drives
  // which slot of voiceNamesByProvider we return.
  async function getActiveVoiceProvider() {
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) { resolve('openai'); return; }
      chrome.storage.local.get(['activeVoiceModelId'], (r) => {
        resolve(providerOfVoiceModelId(r.activeVoiceModelId) || 'openai');
      });
    });
  }
  async function getVoiceNamesByProvider() {
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) {
        resolve({ openai: 'alloy', google: 'Kore' });
        return;
      }
      chrome.storage.local.get(['voiceNamesByProvider'], (r) => {
        const m = (r && r.voiceNamesByProvider) || {};
        resolve({ openai: m.openai || 'alloy', google: m.google || 'Kore' });
      });
    });
  }
  async function setVoiceNameForProvider(provider, value) {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
    const map = await getVoiceNamesByProvider();
    map[provider === 'google' ? 'google' : 'openai'] = value;
    return new Promise((resolve) => {
      chrome.storage.local.set({ voiceNamesByProvider: map }, () => resolve());
    });
  }

  // Эталон «по умолчанию» шёл в Gemini Live напрямую; выключен 2026-08-06,
  // тело убрано 2026-09-29.
  async function fetchTutorEtalonBlob({ voiceName, text }) {
    throw providerTtsOff('etalon-blob');
  }

  // v1.5.109/.115: locked-down instruction set. The model must produce
  // EXACTLY the requested word, nothing else — no "Sure", no "Here it
  // is", no repetition, no spelling.
  // v1.5.115: dropped the "stay silent if input is noisy" line. It
  // caused Gemini Live to occasionally return 0 chunks for ambiguous
  // inputs (e.g. brand names like "Whoop") because the model
  // classified them as noise and refused to speak. Now the contract
  // is unconditional: ANY word the user names, ALWAYS pronounce it.
  const ETALON_INSTRUCTIONS = 'You are a text-to-speech pronunciation reference. Your ONLY job is to pronounce the exact word the user gives you, exactly once, in standard American English, naturally and clearly. ALWAYS pronounce whatever word you receive — brand names, foreign words, proper nouns, anything. Never refuse. Never reply with silence. Output nothing else besides the pronunciation. No greeting. No introduction. No spelling. No example sentence. No "sure" or "here it is". Do not repeat the word. One word, one pronunciation, done.';

  async function fetchTutorEtalonBlobOpenAIRealtime({ voiceName, text }) {
    throw providerTtsOff('openai-realtime');
    /* eslint-disable no-unreachable */
    const apiKey = await getOpenAIKey();
    if (!apiKey) throw new Error('No OpenAI API key');
    const voice = OPENAI_REALTIME_VOICES.includes(voiceName) ? voiceName : 'alloy';
    const model = 'gpt-realtime-2.1-mini';
    const url = 'https://api.openai.com/v1/realtime/calls';
    lexLog('[lex-tutor] etalon URL:', url, '| model:', model, '| voice:', voice);
    lexLog('[VOICE-TRACE] fetchTutorEtalonBlobOpenAIRealtime REQUEST | requested voiceName:', voiceName, '| picked:', voice, '| model:', model, '| text:', text);

    return new Promise((resolve, reject) => {
      let done = false;
      let pc = null, dc = null, recorder = null, sinkEl = null;
      let audioContext = null, oscillator = null, silentTrack = null;
      let audioDoneSeen = false;
      const chunks = [];

      const cleanup = () => {
        try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch (e) {}
        try { if (sinkEl) { sinkEl.srcObject = null; sinkEl.remove(); } } catch (e) {}
        try { if (oscillator) oscillator.stop(); } catch (e) {}
        try { if (silentTrack) silentTrack.stop(); } catch (e) {}
        try { if (audioContext) audioContext.close(); } catch (e) {}
        try { if (dc) dc.close(); } catch (e) {}
        try { if (pc) pc.close(); } catch (e) {}
      };
      const fail = (msg) => {
        if (done) return;
        done = true;
        cleanup();
        console.warn('[lex-tutor] etalon (OpenAI Realtime) failed:', msg);
        reject(new Error(msg));
      };
      const timeout = setTimeout(() => fail('OpenAI Realtime etalon timeout (30s)'), 30000);

      const stopRecorderSoon = (delayMs) => {
        setTimeout(() => {
          try {
            if (recorder && recorder.state === 'recording') {
              try { recorder.requestData(); } catch (e) {}
              recorder.stop();
            }
          } catch (err) {}
        }, delayMs);
      };

      (async () => {
        try {
          pc = new RTCPeerConnection();

          // Silent local audio track — Realtime SDP expects sendrecv
          // audio in the offer, but we don't want a mic permission
          // prompt just to play one word. Generate a 0-gain oscillator
          // and feed its MediaStreamDestination track into pc.
          audioContext = new (window.AudioContext || window.webkitAudioContext)();
          const dest = audioContext.createMediaStreamDestination();
          oscillator = audioContext.createOscillator();
          const gain = audioContext.createGain();
          gain.gain.value = 0;
          oscillator.connect(gain).connect(dest);
          oscillator.start();
          silentTrack = dest.stream.getAudioTracks()[0];
          pc.addTrack(silentTrack, dest.stream);

          pc.ontrack = (e) => {
            if (e.track.kind !== 'audio' || !e.streams || !e.streams[0]) return;
            // Silent sink: remote WebRTC track must be "consumed" by
            // an <audio> element or WebAudio source before MediaRecorder
            // sees any data. Without this, ondataavailable yields an
            // empty webm container (~110 bytes — just EBML header).
            // Muted so we don't double-play (the cached Blob plays
            // explicitly via playTutorBlobOnce after this resolves).
            try {
              sinkEl = document.createElement('audio');
              sinkEl.muted = true;
              sinkEl.autoplay = true;
              sinkEl.style.display = 'none';
              sinkEl.setAttribute('data-lex-etalon-sink', '1');
              sinkEl.srcObject = e.streams[0];
              document.body.appendChild(sinkEl);
            } catch (err) {
              console.warn('[lex-tutor] etalon silent sink setup failed:', err);
            }
            try {
              recorder = new MediaRecorder(e.streams[0], { mimeType: 'audio/webm;codecs=opus' });
            } catch (err) {
              try { recorder = new MediaRecorder(e.streams[0]); } catch (err2) {
                fail('MediaRecorder unavailable: ' + (err2 && err2.message || err2));
                return;
              }
            }
            recorder.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
            recorder.onstop = () => {
              if (done) return;
              done = true;
              clearTimeout(timeout);
              const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
              lexLog('[lex-tutor] etalon ready (OpenAI Realtime): chunks:', chunks.length, '| bytes:', blob.size, '| type:', blob.type);
              cleanup();
              resolve(blob);
            };
            // 100ms timeslice → ondataavailable fires regularly and the
            // webm container gets meaningful cluster segments instead
            // of one giant final chunk.
            recorder.start(100);
          };

          dc = pc.createDataChannel('oai-events');
          dc.onopen = () => {
            try {
              // v1.5.111: dropped redundant session.update — VAD and
              // transcription are already disabled in sessionConfig at
              // POST time (audio.input.turn_detection:null /
              // .transcription:null). The session.update we had in
              // .109/.110 used WRONG nesting (top-level instead of
              // under audio.input) and triggered server errors.
              // Also dropped response.create.modalities/max_output_tokens
              // — those keys can throw the same way; default response
              // behavior (audio + text) is fine, we just don't read text.
              dc.send(JSON.stringify({
                type: 'conversation.item.create',
                item: {
                  type: 'message',
                  role: 'user',
                  content: [{ type: 'input_text', text: `Pronounce this word, exactly once, nothing else: ${text}` }],
                },
              }));
              dc.send(JSON.stringify({ type: 'response.create' }));
            } catch (err) { fail('dc.send failed: ' + (err && err.message || err)); }
          };
          dc.onmessage = (e) => {
            try {
              const msg = JSON.parse(e.data);
              if (msg.type === 'error') {
                // v1.5.111: expand error so we don't see "{…}" in console.
                console.warn('[lex-tutor] etalon Realtime server error:', JSON.stringify(msg));
              }
              // Stop on whichever audio-done event arrives first.
              // response.output_audio.done = audio stream finished.
              // output_audio_buffer.stopped = server-side playback flushed.
              // response.done = whole response finished (catch-all).
              if (msg.type === 'response.output_audio.done' || msg.type === VoiceEvents.OUTPUT_AUDIO_STOPPED) {
                if (!audioDoneSeen) {
                  audioDoneSeen = true;
                  lexLog('[lex-tutor] etalon audio-done event:', msg.type);
                  stopRecorderSoon(700);
                }
              } else if (msg.type === 'response.done') {
                if (!audioDoneSeen) {
                  audioDoneSeen = true;
                  lexLog('[lex-tutor] etalon fallback stop on response.done');
                  stopRecorderSoon(700);
                }
              }
            } catch (err) { /* ignore */ }
          };

          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);

          const sessionConfig = {
            type: 'realtime',
            model,
            instructions: ETALON_INSTRUCTIONS,
            audio: {
              // v1.5.109: input.turn_detection:null disables server-side
              // VAD. We don't want the model to react to our silent
              // oscillator's encoding noise — it should only speak in
              // response to the explicit text turn we send via DC.
              // v1.5.110: max_response_output_tokens removed from top
              // level — POST /v1/realtime/calls rejects it (400 unknown
              // parameter). Still applied via DC session.update + in
              // response.create.max_output_tokens.
              input: {
                turn_detection: null,
                transcription: null,
              },
              output: { voice },
            },
          };
          const boundary = '----LexEtalon' + Math.random().toString(36).slice(2);
          const body =
            `--${boundary}\r\n` +
            `Content-Disposition: form-data; name="sdp"\r\n` +
            `Content-Type: application/sdp\r\n\r\n` +
            offer.sdp + `\r\n` +
            `--${boundary}\r\n` +
            `Content-Disposition: form-data; name="session"\r\n` +
            `Content-Type: application/json\r\n\r\n` +
            JSON.stringify(sessionConfig) + `\r\n` +
            `--${boundary}--\r\n`;

          const resp = await fetch(url, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${apiKey}`,
              'Content-Type': `multipart/form-data; boundary=${boundary}`,
            },
            body,
          });
          if (!resp.ok) {
            const errText = await resp.text().catch(() => '');
            fail(`OpenAI Realtime etalon SDP HTTP ${resp.status}: ${errText.substring(0, 200)}`);
            return;
          }
          const answerSdp = await resp.text();
          await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
          lexLog('[lex-tutor] etalon Realtime session open, awaiting audio');
        } catch (err) {
          fail('OpenAI Realtime etalon exception: ' + (err && err.message || err));
        }
      })();
    });
  }

  // Эталон Gemini TTS — прямой поход к Google, выключен 2026-08-06 и убран
  // 2026-09-29; заглушка для content.js, который ловит отказ.
  async function fetchTutorEtalonBlobGoogleTts({ text }) {
    throw providerTtsOff('gemini-tts');
  }

  async function fetchTutorEtalonBlobOpenAITts({ text }) {
    throw providerTtsOff('openai-tts');
    /* eslint-disable no-unreachable */
    const apiKey = await getOpenAIKey();
    if (!apiKey) throw new Error('No OpenAI API key');
    const url = 'https://api.openai.com/v1/audio/speech';
    lexLog('[lex-tutor] etalon URL:', url, '| model: gpt-4o-mini-tts | voice: alloy');
    lexLog('[VOICE-TRACE] fetchTutorEtalonBlobOpenAITts REQUEST | hardcoded voice: alloy | text:', text);
    let resp = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice: 'alloy', input: text, response_format: 'mp3' }),
    });
    if (!resp.ok && resp.status === 403) {
      console.warn('[lex-tutor] gpt-4o-mini-tts denied (403) → falling back to tts-1');
      resp = await fetch(url, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'tts-1', voice: 'alloy', input: text, response_format: 'mp3' }),
      });
    }
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`OpenAI TTS HTTP ${resp.status}: ${errText.substring(0, 200)}`);
    }
    return await resp.blob();
  }


  // ── System voice (Web Speech API) — the ONLY speech path in the client ──
  //
  // Every place Lex speaks English out loud goes through speakEtalonViaSystem:
  // the Play plate on a hovered subtitle word, the speaker button on a text
  // selection, and the pronunciation popup. None of them owns an
  // implementation — they all reach this function via content.js
  // runEtalonAndCacheForEngine. Provider TTS (Gemini / OpenAI / ElevenLabs)
  // is switched off and its keys now live in Supabase secrets; see
  // PROVIDER_TTS_OFF_REASON below.
  //
  // Voice and rate are settings now (2026-08-07) — «Озвучка слова» in the main
  // settings panel, storage keys speechVoiceName / speechRate. See
  // docs/SPEECH.md. Both are read through getSpeechPrefs() below.
  //
  // What did NOT change: with no voice chosen, `utterance.voice` is left unset
  // and only `utterance.lang` is given. That is what hands the choice to the
  // browser, which then uses the system's own default voice for that language,
  // and it stays the default. A HARDCODED name would still be wrong — a curated
  // list ('Google US English', 'Samantha', …) is a macOS/Chrome inventory, and
  // on a Russian Windows box none of it exists. A name the USER picked from
  // their own installed voices is a different thing entirely, and when it is
  // missing (profile moved to another machine) we fall back to exactly the
  // unset-voice behaviour rather than going silent.
  const SYSTEM_VOICE_LANG = 'en-US';
  const SYSTEM_VOICE_RATE = 1.0;
  const SYSTEM_VOICE_RATE_MIN = 0.5;
  const SYSTEM_VOICE_RATE_MAX = 1.5;
  const SYSTEM_VOICE_PITCH = 1.0;
  const SYSTEM_VOICE_VOLUME = 1.0;
  // getVoices() is asynchronous in Chrome: the very first call on a fresh page
  // routinely returns [] and the real list only lands with `voiceschanged`.
  // We still wait for it — not to choose a voice, but to answer "does this
  // system have an English voice at all", which decides whether the button
  // exists. Never longer than this, in case the event never fires.
  const SYSTEM_VOICES_WAIT_MS = 3000;
  // Repeat clicks cancel the utterance in flight. The browser reports that
  // cancellation to the OLD utterance as an error — it is the expected outcome
  // of "click again to start over", not a failure worth surfacing.
  const SYSTEM_VOICE_BENIGN_ERRORS = ['interrupted', 'canceled', 'cancelled'];
  // How long a CHOSEN voice may stay silent before we give up on it and speak
  // with the browser default instead (docs/SPEECH.md §2а).
  //
  // Why a clock at all, when there is an `error` event: the failure that
  // actually happens with Chrome's network voices is not an error. Chrome sits
  // on the utterance and fires nothing — no `start`, no `end`, no `error` — and
  // the word is simply never spoken. An error handler cannot see that; only a
  // timeout can. Handling both is the point: `error` covers the polite failure,
  // this covers the silent one.
  //
  // 2000 ms, chosen from what the two sides cost. A network voice that IS going
  // to speak starts well inside a second on a working connection (measured on
  // this machine: first `start` at ~0.25–0.6 s for the Google voices, ~0.02 s
  // for local ones), so 2 s clears the healthy case with room to spare and will
  // not steal a slow-but-alive request from the voice the user picked. Longer,
  // and a dead voice reads as a broken button. Shorter, and a slow connection
  // loses the chosen voice for no reason.
  const SYSTEM_VOICE_START_TIMEOUT_MS = 2000;
  // Nothing to retry after the fallback, so its clock is only there to unstick
  // a caller's "working…" state. Same 4 s the single-attempt version used.
  const SYSTEM_VOICE_GUARD_MS = 4000;
  // cancel() immediately followed by speak() is dropped by Chrome often enough
  // to be a well-known workaround target — the queue has not finished tearing
  // down when the new utterance arrives. A short gap makes the retry land.
  const SYSTEM_VOICE_RETRY_GAP_MS = 250;

  let systemVoicesPromise = null;   // Promise<SpeechSynthesisVoice[]>
  // The utterance that currently owns the caller's "playing" indicator. Only
  // its events may drive that indicator — see the ownership note in
  // speakEtalonViaSystem.
  let currentUtterance = null;

  function speechSynthesisAvailable() {
    return typeof window !== 'undefined'
      && typeof window.speechSynthesis !== 'undefined'
      && typeof window.SpeechSynthesisUtterance !== 'undefined';
  }

  // Resolve with a non-empty voice list, or with whatever we have once the
  // wait is over. Memoised: the wait happens at most once per page.
  function ensureSystemVoices() {
    if (systemVoicesPromise) return systemVoicesPromise;
    systemVoicesPromise = new Promise((resolve) => {
      if (!speechSynthesisAvailable()) { resolve([]); return; }
      const read = () => window.speechSynthesis.getVoices() || [];
      const ready = read();
      if (ready.length) { resolve(ready); return; }
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { window.speechSynthesis.removeEventListener('voiceschanged', finish); } catch (e) {}
        resolve(read());
      };
      const timer = setTimeout(finish, SYSTEM_VOICES_WAIT_MS);
      try { window.speechSynthesis.addEventListener('voiceschanged', finish); }
      catch (e) { finish(); }
    });
    return systemVoicesPromise;
  }

  const isEnglishVoice = (v) => /^en\b|^en[-_]/i.test(v.lang || '');

  // A voice CHROME brings, as opposed to one the operating system installed.
  // This is the single definition of that test — the settings picker
  // (chat-surface.js initSpeechSettings) and the speaker below both call it, so
  // "what may be chosen" and "what may be spoken with" cannot drift apart.
  //
  // Why the distinction decides anything: only Chrome's own voices are the same
  // on every machine, which is what makes the chosen name publishable at all
  // (docs/SPEECH.md §2–3). The OS inventory is not — this Mac lists ~170 Apple
  // voices, a Windows box lists none of them.
  //
  // TWO signals, both required (measured over all 189 voices this browser
  // reports — 19 match both, 170 match neither, none matches only one):
  //   • localService === false — the audio is not synthesised on this machine.
  //     The structural half: it is what "comes from Chrome, not from the OS"
  //     amounts to at the API.
  //   • the name begins with "Google " — Chrome's own naming for that service
  //     ("Google US English", "Google UK English Female" / "… Male", and the
  //     non-English ones). The naming half.
  // Requiring both is the conservative read: a remote voice from some other
  // vendor is not admitted on `localService` alone, and a local voice someone
  // named "Google…" is not admitted on the name alone.
  const isGoogleVoice = (v) => !!v
    && v.localService === false
    && /^Google\s/.test(String(v.name || ''));

  // ── Speech preferences (voice name + rate) ────────────────────────────────
  // Read from chrome.storage.local, memoised, and invalidated by the storage
  // change event so a settings edit takes effect on the very next click without
  // a reload. Memoised rather than read per utterance because the read sits in
  // the click→sound path.
  let speechPrefsPromise = null;
  function getSpeechPrefs() {
    if (speechPrefsPromise) return speechPrefsPromise;
    speechPrefsPromise = new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) {
        resolve({ voiceName: '', rate: SYSTEM_VOICE_RATE });
        return;
      }
      chrome.storage.local.get(['speechVoiceName', 'speechRate'], (r) => {
        const raw = Number(r && r.speechRate);
        const rate = Number.isFinite(raw)
          ? Math.min(SYSTEM_VOICE_RATE_MAX, Math.max(SYSTEM_VOICE_RATE_MIN, raw))
          : SYSTEM_VOICE_RATE;
        const voiceName = (r && typeof r.speechVoiceName === 'string') ? r.speechVoiceName : '';
        resolve({ voiceName, rate });
      });
    });
    return speechPrefsPromise;
  }
  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.speechVoiceName || changes.speechRate) speechPrefsPromise = null;
    });
  }

  // Does this system have an English voice at all? That is the ONLY question we
  // ask the voice list — which English voice to use is the browser's call, made
  // from utterance.lang. A `false` here means the control must be disabled;
  // there is no fallback to a paid provider.
  async function hasSystemEnglishVoice() {
    const voices = await ensureSystemVoices();
    const en = voices.filter(isEnglishVoice);
    lexLog('[lex-speech] English voices installed:', en.length, 'of', voices.length,
      '| system default for English:', (en.find((v) => v.default) || {}).name || '(browser decides)');
    return en.length > 0;
  }

  // For UI that needs to know whether the speaker button can work at all.
  // available:false ⇒ hide/disable the control. The extra fields are
  // diagnostics only — nothing branches on them, and `systemDefault` is what
  // the browser reports as default, not a voice we selected.
  async function systemVoiceAvailability() {
    if (!speechSynthesisAvailable()) {
      return { available: false, englishVoiceCount: 0, systemDefault: null };
    }
    const voices = await ensureSystemVoices();
    const en = voices.filter(isEnglishVoice);
    const dflt = en.find((v) => v.default) || null;
    return {
      available: en.length > 0,
      englishVoiceCount: en.length,
      systemDefault: dflt ? `${dflt.name} (${dflt.lang})` : null,
    };
  }

  // ONE attempt at speaking `text`. Resolves — never rejects — with:
  //
  //   'started' — audio demonstrably began (`start` fired). onFirstAudio has
  //               already run, and this attempt's own handlers own onEnd from
  //               here on. The caller must NOT retry: sound exists.
  //   'failed'  — it did not begin: a synthesis error before `start`, or `end`
  //               without `start`, or nothing at all within `timeoutMs`. In
  //               every one of those the user heard NOTHING, which is exactly
  //               what makes a retry safe — there is no audio to double up on.
  //   'aborted' — something else took ownership: a newer click (currentUtterance
  //               moved on) or the caller's stop(). Do nothing further; the new
  //               owner drives the UI now.
  //
  // The three-way answer is the whole double-speak defence. A two-way
  // "worked / did not work" would have to guess about the interrupted case, and
  // guessing wrong either retries over live audio (two voices at once) or drops
  // the retry when the word was never spoken.
  function speakOneUtterance({ text, voice, lang, rate, timeoutMs, hangIsFailure, onFirstAudio, onEnd }) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    if (voice) u.voice = voice;
    u.rate = rate;
    u.pitch = SYSTEM_VOICE_PITCH;
    u.volume = SYSTEM_VOICE_VOLUME;
    // Whoever spoke last owns the UI. The caller cancels before getting here,
    // and the cancelled utterance's 'interrupted' lands AFTER this line — so by
    // then currentUtterance already points at this one and the old one's
    // handlers know to stay quiet. Without the ownership check a stale
    // utterance would switch the indicator off underneath the one speaking.
    currentUtterance = u;
    const isCurrent = () => currentUtterance === u;
    const release = () => { if (isCurrent()) currentUtterance = null; };

    return new Promise((resolve) => {
      let settled = false;
      let didStart = false;
      const done = (outcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(outcome);
      };
      const fireEnd = () => { if (onEnd) { try { onEnd(); } catch (e) {} } };

      const timer = setTimeout(() => {
        if (didStart) return;                    // speaking; the clock is moot
        if (!isCurrent()) { done('aborted'); return; }
        done(hangIsFailure ? 'failed' : 'started');
      }, timeoutMs);

      u.onstart = () => {
        didStart = true;
        const mine = isCurrent();
        done(mine ? 'started' : 'aborted');
        if (mine && onFirstAudio) { try { onFirstAudio(); } catch (e) {} }
      };

      u.onend = () => {
        const mine = isCurrent();
        // `end` without `start` = nothing was heard. Report it as a failure so
        // the caller may retry, and do NOT fire onEnd: there was no beginning
        // for it to be the end of.
        if (!didStart) { done(mine ? 'failed' : 'aborted'); return; }
        done(mine ? 'started' : 'aborted');
        release();
        if (mine) fireEnd();
      };

      u.onerror = (e) => {
        const code = (e && e.error) || 'unknown';
        const benign = SYSTEM_VOICE_BENIGN_ERRORS.includes(code);
        if (!benign) console.warn('[lex-speech] speechSynthesis error:', code);
        const mine = isCurrent();
        if (!didStart) {
          // Cut off before any sound. A benign code means somebody cancelled us
          // on purpose — a newer click, or stop(), or our own retry — so this is
          // 'aborted', never a failure to retry: retrying here would fight the
          // very thing that cancelled us. A real error is a genuine 'failed'.
          done(benign ? 'aborted' : 'failed');
          release();
          return;
        }
        // It HAD started, so it ended — by being cut off, or by erroring
        // mid-flight. Either way onEnd must fire, or a caller that lit a
        // "playing" indicator on start would never hear that playback stopped
        // and the indicator would sit lit forever with nothing speaking. And
        // 'started' either way: sound existed, so no retry.
        done(mine ? 'started' : 'aborted');
        release();
        if (mine) fireEnd();
      };

      window.speechSynthesis.speak(u);
    });
  }

  // Speak `text` in English, with the voice the user chose when there is one.
  //
  // TWO attempts at most, and the second one is silent to the user: if the
  // chosen voice makes no sound — an error, or the network voice hanging with
  // no event at all — the word is spoken by the browser default instead, with
  // no message and no visible difference beyond the delay. Exactly one of the
  // two is ever heard; see the outcome contract on speakOneUtterance above for
  // why that holds.
  //
  // Returns { stop, started } synchronously. `started` settles when the browser
  // actually began producing sound — after the fallback, when there was one —
  // or rejects (no English voice, no Web Speech API, both attempts silent);
  // callers use it for a "working…" state. onFirstAudio / onEnd / onError
  // mirror the callbacks the other etalon engines used, so call sites did not
  // have to change shape.
  //
  // NOTE: `text` is always spoken as en-US. Lex teaches one language today, so
  // that is correct today — but it is a hardcode, not a deduction. See
  // docs/BACKLOG.md for what has to change when a second study language lands.
  function speakEtalonViaSystem({ text, onFirstAudio, onEnd, onError }) {
    let stopped = false;
    const stop = () => {
      stopped = true;
      try { window.speechSynthesis.cancel(); } catch (e) {}
    };

    const started = (async () => {
      if (!speechSynthesisAvailable()) throw new Error('Web Speech API not available');
      if (!(await hasSystemEnglishVoice())) throw new Error('no English system voice installed');
      if (stopped) return;

      // A fresh click takes over from whatever is still speaking: cancel first,
      // then speak. The cancelled utterance reports 'interrupted' to its own
      // handler, which speakOneUtterance treats as benign.
      try { window.speechSynthesis.cancel(); } catch (e) {}

      const prefs = await getSpeechPrefs();
      // Resolve the user's chosen voice against what this browser ACTUALLY
      // offers, every time. A name that no longer resolves (profile moved, the
      // list narrowed to Google voices, the component is missing) simply does
      // not match — and then `voice` is left unset, which is the pre-picker
      // behaviour: lang alone, browser picks its default for it. That is the
      // "missing voice → still speaks, never silence" path, and it costs one
      // array scan.
      let chosen = null;
      if (prefs.voiceName) {
        const voices = await ensureSystemVoices();
        // The same three-part test the picker offers by, isGoogleVoice included
        // — otherwise a name left over from before the list narrowed (an Apple
        // voice, say) would still be spoken while the control shows "Default",
        // and the two would disagree about what is happening. A stale name is
        // simply not resolved; nothing is rewritten in storage.
        chosen = voices.find((v) => v.name === prefs.voiceName
          && isEnglishVoice(v) && isGoogleVoice(v)) || null;
        if (!chosen) {
          lexLog('[lex-speech] stored voice', JSON.stringify(prefs.voiceName),
            'is not offered by this browser — falling back to the default for', SYSTEM_VOICE_LANG);
        }
      }

      const common = { text, rate: prefs.rate, onFirstAudio, onEnd };

      // ── Attempt 1: the voice the user picked ──
      // Only runs when a voice actually resolved. When none did, attempt 1 IS
      // the fallback and there is nothing to fall back from, so we go straight
      // to the second block.
      if (chosen) {
        lexLog('[lex-speech] speak | lang:', chosen.lang || SYSTEM_VOICE_LANG,
          '| rate:', prefs.rate, '| voice:', chosen.name, '| text:', text);
        const outcome = await speakOneUtterance({
          ...common,
          voice: chosen,
          // Keep lang consistent with the voice actually selected: an en-GB
          // voice driven by an en-US lang is a contradiction some engines
          // resolve by ignoring the voice.
          lang: chosen.lang || SYSTEM_VOICE_LANG,
          timeoutMs: SYSTEM_VOICE_START_TIMEOUT_MS,
          hangIsFailure: true,
        });
        // 'started' → it spoke, and its own handlers own onEnd from here.
        // 'aborted' → a newer click or stop() took over; do nothing at all.
        if (outcome !== 'failed') return;
        if (stopped) return;
        // 'failed' means NOTHING WAS HEARD — no start event ever fired. That is
        // the only outcome that reaches here, and it is what makes the retry
        // safe: there is no audio to double up on. Silent for the user, by the
        // task's terms: no toast, no error, just the default voice speaking.
        lexLog('[lex-speech] chosen voice', JSON.stringify(chosen.name),
          'produced no audio — speaking with the browser default instead');
        // Drop the dead utterance from the queue so it cannot start late and
        // speak over the retry. This is the one lever the platform gives us
        // against a wedged network voice.
        try { window.speechSynthesis.cancel(); } catch (e) {}
        await new Promise((r) => setTimeout(r, SYSTEM_VOICE_RETRY_GAP_MS));
        if (stopped) return;
      }

      // ── Attempt 2 (or the only attempt): browser default voice ──
      // `voice` left unset on purpose — that hands the choice to the browser,
      // which uses the system default for this lang. Nothing to retry after
      // this one, so a hang here only unsticks the caller's "working…" state
      // instead of counting as a failure (what the old 4 s guard did).
      lexLog('[lex-speech] speak | lang:', SYSTEM_VOICE_LANG, '| rate:', prefs.rate,
        '| voice: (browser picks default)', '| text:', text);
      const outcome = await speakOneUtterance({
        ...common,
        voice: null,
        lang: SYSTEM_VOICE_LANG,
        timeoutMs: SYSTEM_VOICE_GUARD_MS,
        hangIsFailure: false,
      });
      if (outcome === 'failed') throw new Error('speechSynthesis produced no audio');
    })();

    started.catch((err) => {
      if (onError) { try { onError(err); } catch (e) {} }
    });

    return { stop, started };
  }

  // Which engine speaks the word. The cell is `speechEngine`, and it lives in
  // the MAIN settings panel (publishable, scope 'shorts-main') — see
  // docs/SPEECH.md. The old `etalonEngine` cell belonged to the pronunciation
  // popup's settings basket, which is being dismantled; it is deliberately NOT
  // read and NOT migrated (owner's call 2026-08-07: the extension has no users
  // besides him, so there is nothing to carry over). The legacy value 'system'
  // is gone with it — the whitelist in background.js initSpeechStorage is the
  // one place that decides what a valid id is.
  //
  // Returns the stored id AS IS; routing is the dispatcher's job
  // (content.js runEtalonAndCacheForEngine). NOTE that today the dispatcher
  // ignores the id entirely — PROVIDER_TTS_ENABLED is false, so every id is
  // spoken by the system voice.
  //
  // Not memoised, unlike getSpeechPrefs above: this is read once per click
  // path, not per utterance.
  async function getSpeechEngine() {
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) { resolve('system-default'); return; }
      chrome.storage.local.get(['speechEngine'], (r) => {
        const v = r && r.speechEngine;
        const out = (typeof v === 'string' && v) ? v : 'system-default';
        lexLog('[VOICE-TRACE] getSpeechEngine storage READ | raw value:', JSON.stringify(v), '| returning:', out);
        resolve(out);
      });
    });
  }
  function setSpeechEngine(engine) {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
    // Accept any string id — background.js initSpeechStorage validates it and
    // says out loud when it rejects one.
    const v = (typeof engine === 'string' && engine) ? engine : 'system-default';
    chrome.storage.local.set({ speechEngine: v }, () => {});
  }

  // Эталон голосом Gemini Live — прямой поход к Google с устройства, выключен
  // с 2026-08-06 (providerTtsOff) и убран 2026-09-29. Заглушка — для выбора
  // эталона в content.js, который ловит этот отказ.
  async function streamEtalonGoogleLive({ voiceName, text, onFirstAudio, onBlobReady, onEnd }) {
    throw providerTtsOff('gemini-live-stream');
  }

  // ElevenLabs Flash v2.5 streaming TTS. Returns a Promise<Blob> (full MP3)
  // for the "Слушать" replay cache, AND starts playback via <audio> +
  // MediaSource as soon as the first MP3 chunk arrives — first-audio
  // latency is dominated by the network RTT + ElevenLabs ~75ms processing,
  // typically ~300-600 ms warm.
  //
  // Callbacks mirror streamEtalonGoogleLive:
  //   onFirstAudio()    — fires on the <audio> 'playing' event (first
  //                       sample about to leave the speaker). Use it for
  //                       [lex-tutor-timing] click → first audio play.
  //   onBlobReady(blob) — fires when the stream is fully drained and the
  //                       Blob is assembled for replay caching.
  //
  // voiceId — required, ElevenLabs voice id (e.g. '21m00Tcm4TlvDq8ikWAM').
  // voiceLabel — optional human-readable name for logs.
  async function streamEtalonElevenLabs({ voiceId, voiceLabel, text, onFirstAudio, onBlobReady, onEnd }) {
    throw providerTtsOff('elevenlabs');
    /* eslint-disable no-unreachable */
    if (!ELEVENLABS_API_KEY) throw new Error('No ElevenLabs API key');
    if (!voiceId) throw new Error('streamEtalonElevenLabs: voiceId required');
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream`
      + '?optimize_streaming_latency=3'
      + '&output_format=mp3_22050_32'
      + '&apply_text_normalization=off';
    lexLog('[lex-tutor] etalon stream URL: https://api.elevenlabs.io/v1/text-to-speech/.../stream | model: eleven_flash_v2_5 | voice:', voiceLabel || voiceId);
    lexLog('[VOICE-TRACE] streamEtalonElevenLabs REQUEST | voiceId:', voiceId, '| voiceLabel:', voiceLabel, '| text:', text);

    return new Promise((resolve, reject) => {
      // MediaSource lets us append MP3 bytes as they arrive and start
      // playback before the full file is downloaded. MIME 'audio/mpeg'
      // is universally supported by Chrome's MSE.
      if (typeof window.MediaSource === 'undefined'
          || !window.MediaSource.isTypeSupported
          || !window.MediaSource.isTypeSupported('audio/mpeg')) {
        reject(new Error('MediaSource audio/mpeg not supported in this browser'));
        return;
      }
      const audioEl = new Audio();
      audioEl.preload = 'auto';
      const ms = new MediaSource();
      const objectUrl = URL.createObjectURL(ms);
      audioEl.src = objectUrl;

      let sourceBuffer = null;
      const collectedChunks = []; // all MP3 bytes, for blob cache
      const queue = [];           // chunks waiting for appendBuffer
      let streamEnded = false;
      let firstAudioFired = false;
      let resolved = false;
      let done = false;

      const cleanup = () => {
        try { URL.revokeObjectURL(objectUrl); } catch (e) {}
      };
      const fail = (err) => {
        if (done) return;
        done = true;
        cleanup();
        console.warn('[lex-tutor] etalon ElevenLabs failed:', err && err.message);
        reject(err instanceof Error ? err : new Error(String(err)));
      };
      const timeout = setTimeout(() => fail(new Error('ElevenLabs etalon stream timeout (30s)')), 30000);

      audioEl.addEventListener('playing', () => {
        if (firstAudioFired) return;
        firstAudioFired = true;
        if (onFirstAudio) { try { onFirstAudio(); } catch (e) {} }
      });
      audioEl.addEventListener('ended', () => {
        if (onEnd) { try { onEnd(); } catch (e) {} }
      });
      audioEl.addEventListener('error', () => {
        if (!done) console.warn('[lex-tutor] etalon ElevenLabs <audio> error:', audioEl.error);
      });

      const finalizeBlob = () => {
        let totalBytes = 0;
        for (const c of collectedChunks) totalBytes += c.length;
        const all = new Uint8Array(totalBytes);
        let off = 0;
        for (const c of collectedChunks) { all.set(c, off); off += c.length; }
        const blob = new Blob([all], { type: 'audio/mpeg' });
        lexLog('[lex-tutor] etalon ElevenLabs done: mp3 bytes:', totalBytes, '| chunks:', collectedChunks.length, '| firstAudioFired:', firstAudioFired);
        if (onBlobReady) { try { onBlobReady(blob); } catch (e) {} }
        resolve(blob);
      };

      const flushQueue = () => {
        if (!sourceBuffer || sourceBuffer.updating) return;
        if (queue.length > 0) {
          try {
            sourceBuffer.appendBuffer(queue.shift());
          } catch (e) {
            fail(e);
          }
          return;
        }
        if (streamEnded && !resolved && ms.readyState === 'open') {
          resolved = true;
          done = true;
          clearTimeout(timeout);
          try { ms.endOfStream(); } catch (e) {}
          finalizeBlob();
        }
      };

      ms.addEventListener('sourceopen', async () => {
        try {
          sourceBuffer = ms.addSourceBuffer('audio/mpeg');
          sourceBuffer.addEventListener('updateend', flushQueue);
          sourceBuffer.addEventListener('error', (e) => console.warn('[lex-tutor] ElevenLabs SourceBuffer error:', e));

          const resp = await fetch(url, {
            method: 'POST',
            headers: {
              'xi-api-key': ELEVENLABS_API_KEY,
              'Content-Type': 'application/json',
              'Accept': 'audio/mpeg',
            },
            body: JSON.stringify({ text, model_id: 'eleven_flash_v2_5' }),
          });
          if (!resp.ok) {
            const errText = await resp.text().catch(() => '');
            throw new Error(`ElevenLabs HTTP ${resp.status}: ${errText.substring(0, 200)}`);
          }
          if (!resp.body) throw new Error('ElevenLabs: no response body (streaming unavailable)');

          const reader = resp.body.getReader();
          let isFirst = true;
          while (true) {
            const { done: readerDone, value } = await reader.read();
            if (readerDone) break;
            if (!value || value.length === 0) continue;
            collectedChunks.push(value);
            queue.push(value);
            if (isFirst) {
              isFirst = false;
              // Kick off playback once the first chunk is queued. <audio>
              // will start as soon as the first decodable MP3 frame is
              // appended to the SourceBuffer.
              audioEl.play().catch((err) => {
                console.warn('[lex-tutor] ElevenLabs audio.play failed:', err);
              });
            }
            flushQueue();
          }
          streamEnded = true;
          flushQueue();
        } catch (err) {
          fail(err);
        }
      });
    });
  }


  // v1.5.101: Stripped-down OpenAI Realtime session for the pronunciation
  // tutor — no telemetry, no chat-UI routing, no thread seeding, no
  // transcript buffering. Mirrors the SDP-exchange + WebRTC pattern of
  // startSession() but with a minimal session config.
  //
  // opts:
  //   voiceName     — Realtime voice (any of OPENAI_REALTIME_VOICES)
  //   voiceApiModel — 'gpt-realtime-2' (default) | 'gpt-realtime-mini'
  //   instructions  — system prompt for the tutor
  //
  // Returns:
  //   { sendUserTurn(text), mute(on), close(), isOpen() }
  async function openTutorRealtimeSession(opts) {
    // v1.13.0 / Этап 4: tutor migrated to LexChatSurface + LexVoice.
    // Voice button clicks go through factory's capture-phase handler
    // (usesLexVoiceHandle('tutor') === true) → toggleLocalVoice →
    // LexVoice.create. This legacy direct-call path is dead code,
    // kept until Этап 5 cleanup. Warning helps catch stragglers.
    console.warn('[lex-tutor-rt][DEPRECATED] VocabShared.openTutorRealtimeSession() — tutor uses LexVoice via factory since v1.13.0. Should not be called.');
    lexLog('[lex-tutor-rt] >>> VocabShared.openTutorRealtimeSession ENTRY');
    const apiKey = await getOpenAIKey();
    if (!apiKey) throw clientKeyRemoved('lex-tutor-rt / deprecated tutor Realtime', 'apiKey');
    const voiceApiModel = (opts && opts.voiceApiModel) || 'gpt-realtime-2';
    const voiceName = (opts && opts.voiceName) || 'alloy';
    const instructions = (opts && opts.instructions) || '';
    // Stage 7 (teacher popup PTT): when set, server VAD is disabled in the
    // session config and the caller drives each turn via the handle's
    // commitTurn(). Default false → unchanged server-VAD voice behaviour.
    const pushToTalk = !!(opts && opts.pushToTalk);
    // Teacher takes initiative: when set, a bare response.create is sent as
    // soon as the data channel opens so the model speaks first. The session
    // already carries `instructions` (POSTed to /realtime/calls below), so
    // the trigger never races the context.
    const autoStart = !!(opts && opts.autoStart);

    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.style.display = 'none';
    audioEl.setAttribute('data-lex-tutor-audio', '1');
    document.body.appendChild(audioEl);

    const pc = new RTCPeerConnection();
    pc.ontrack = (e) => {
      if (e.track.kind === 'audio' && e.streams && e.streams[0]) {
        audioEl.srcObject = e.streams[0];
      }
    };

    let localStream;
    try {
      // echoCancellation:true matches voice-mode (avoids the tutor's own
      // voice looping into its mic when it speaks back). AGC/NS off keeps
      // macOS Chrome from ducking system volume into "voice call" mode.
      localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, autoGainControl: false, noiseSuppression: false },
      });
    } catch (err) {
      try { pc.close(); } catch (e) {}
      try { audioEl.remove(); } catch (e) {}
      throw err;
    }
    const micTrack = localStream.getAudioTracks()[0];
    pc.addTrack(micTrack, localStream);

    // v1.5.X+ mini-chat support: optional onEvent callback turns the session
    // into a normalised event stream so the pron mini-chat (or any future
    // surface) can render bubbles without touching the chat-side singletons.
    // Event shape:
    //   { type: 'user-speech-started' | 'user-transcript-delta' |
    //           'user-transcript-final' | 'user-speech-failed' |
    //           'assistant-transcript-delta' | 'assistant-transcript-final' |
    //           'turn-complete' | 'model-info' | 'error',
    //     itemId?, text?, model?, voice?, message? }
    // Backward-compatible: when onEvent is omitted nothing new is emitted.
    const onEvent = (opts && typeof opts.onEvent === 'function') ? opts.onEvent : null;
    const emit = (e) => { if (onEvent) { try { onEvent(e); } catch (err) { console.warn('[lex-tutor-rt] onEvent threw:', err); } } };

    const dc = pc.createDataChannel('oai-events');
    let dcOpen = false;
    let dcOpenWaiters = [];
    dc.onopen = () => {
      dcOpen = true;
      const ws = dcOpenWaiters; dcOpenWaiters = [];
      for (const w of ws) { try { w(); } catch (e) {} }
      // Teacher takes initiative: the session was created with `instructions`
      // (incl. the SpeechAce-attempt context) in the /realtime/calls POST, so
      // by the time the channel is open the context is fully in place — a
      // bare response.create here makes the model speak first.
      if (autoStart) {
        try {
          dc.send(JSON.stringify({ type: 'response.create' }));
          lexLog('[lex-tutor-rt] auto-start: response.create sent');
        } catch (err) {
          console.warn('[lex-tutor-rt] auto-start response.create failed:', err);
        }
      }
    };
    dc.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch (err) { return; }
      if (!msg) return;
      const type = msg.type;
      if (type === 'error') {
        console.warn('[lex-tutor-rt] server error:', msg);
        emit({ type: 'error', message: (msg.error && (msg.error.message || JSON.stringify(msg.error))) || 'unknown' });
        return;
      }
      // model + voice arrive once in session.created (echoed in session.updated).
      // See LESSONS 2026-05-05 — response.done never carries the model name.
      if (type === 'session.created' || type === 'session.updated') {
        const sess = msg.session || {};
        const sessVoice = (sess.audio && sess.audio.output && sess.audio.output.voice) || sess.voice;
        emit({ type: 'model-info', model: sess.model || voiceApiModel, voice: sessVoice || voiceName });
        return;
      }
      // VAD confirmed real speech — pre-create user bubble (same pattern
      // as the main-chat speech_started path, LESSONS 2026-05-05).
      if (type === 'input_audio_buffer.speech_started' && msg.item_id) {
        emit({ type: 'user-speech-started', itemId: msg.item_id });
        return;
      }
      if (type === 'conversation.item.input_audio_transcription.delta' && msg.item_id) {
        emit({ type: 'user-transcript-delta', itemId: msg.item_id, text: msg.delta || '' });
        return;
      }
      if (type === 'conversation.item.input_audio_transcription.completed' && msg.item_id) {
        emit({ type: 'user-transcript-final', itemId: msg.item_id, text: msg.transcript || '' });
        return;
      }
      if (type === 'conversation.item.input_audio_transcription.failed' && msg.item_id) {
        emit({ type: 'user-speech-failed', itemId: msg.item_id });
        return;
      }
      if (type === 'response.output_audio_transcript.delta' && msg.item_id) {
        emit({ type: 'assistant-transcript-delta', itemId: msg.item_id, text: msg.delta || '' });
        return;
      }
      if (type === 'response.output_audio_transcript.done' && msg.item_id) {
        emit({ type: 'assistant-transcript-final', itemId: msg.item_id, text: msg.transcript || '' });
        return;
      }
      if (type === 'response.done') {
        emit({ type: 'turn-complete' });
        return;
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    // Transcription enabled unconditionally — mini-chat (and any future
    // surface) needs the user-side text. gpt-4o-mini-transcribe is the
    // cheapest Whisper-class transcriber and matches the main voice-chat
    // default in MODEL_PRICING. Without input.transcription OpenAI Realtime
    // never emits input_audio_transcription.* events.
    const sessionConfig = {
      type: 'realtime',
      model: voiceApiModel,
      instructions,
      audio: {
        input: {
          transcription: { model: 'gpt-4o-mini-transcribe' },
        },
        output: { voice: voiceName },
      },
    };
    // Stage 7 (teacher popup PTT): disable server VAD so the user commits
    // each turn manually via the handle's commitTurn(). turn_detection:null
    // at POST time is the project's proven switch-off — startSession and the
    // etalon sessionConfig path use the same.
    if (pushToTalk) sessionConfig.audio.input.turn_detection = null;

    const boundary = '----LexTutor' + Math.random().toString(36).slice(2);
    const body =
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="sdp"\r\n` +
      `Content-Type: application/sdp\r\n\r\n` +
      offer.sdp + `\r\n` +
      `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="session"\r\n` +
      `Content-Type: application/json\r\n\r\n` +
      JSON.stringify(sessionConfig) + `\r\n` +
      `--${boundary}--\r\n`;

    const resp = await fetch('https://api.openai.com/v1/realtime/calls', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body,
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      try { pc.close(); } catch (e) {}
      try { localStream.getTracks().forEach((t) => t.stop()); } catch (e) {}
      try { audioEl.remove(); } catch (e) {}
      throw new Error(`Tutor Realtime SDP HTTP ${resp.status}: ${errText.substring(0, 200)}`);
    }
    const answerSdp = await resp.text();
    await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
    lexLog('[lex-tutor-rt] session open, model=', voiceApiModel, 'voice=', voiceName);

    let closed = false;
    return {
      sendUserTurn(text) {
        if (closed) return;
        const send = () => {
          try {
            dc.send(JSON.stringify({
              type: 'conversation.item.create',
              item: {
                type: 'message',
                role: 'user',
                content: [{ type: 'input_text', text }],
              },
            }));
            dc.send(JSON.stringify({ type: 'response.create' }));
          } catch (err) {
            console.warn('[lex-tutor-rt] sendUserTurn failed:', err);
          }
        };
        if (dcOpen) send();
        else dcOpenWaiters.push(send);
      },
      // Stage 7 (teacher popup PTT): commit the buffered mic audio as one
      // user turn and ask for a reply. Mirrors the main chat's PTT commit
      // (handlePttButtonClick). No-op unless opened with pushToTalk.
      commitTurn() {
        if (closed) return;
        const send = () => {
          try {
            dc.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
            dc.send(JSON.stringify({ type: 'response.create' }));
          } catch (err) {
            console.warn('[lex-tutor-rt] commitTurn failed:', err);
          }
        };
        if (dcOpen) send();
        else dcOpenWaiters.push(send);
      },
      mute(on) {
        if (closed) return;
        try { micTrack.enabled = !on; } catch (e) {}
      },
      isOpen() { return !closed; },
      close() {
        if (closed) return;
        closed = true;
        try { dc.close(); } catch (e) {}
        try { pc.close(); } catch (e) {}
        try { localStream.getTracks().forEach((t) => t.stop()); } catch (e) {}
        try { audioEl.srcObject = null; audioEl.remove(); } catch (e) {}
        lexLog('[lex-tutor-rt] session closed');
      },
    };
  }

  // Прямой голос Google у окна произношения убран 2026-09-29: он ходил к
  // Google ключом с устройства. Окно произношения говорит голосом Google
  // через сервер (voice/gemini-live.js). Заглушка оставлена для старого
  // вызова в content.js — тот ловит ошибку и пишет её в окно.
  async function openTutorGeminiLiveSession(opts) {
    throw clientKeyRemoved('lex-tutor-live / deprecated tutor Gemini Live', 'googleApiKey');
  }

  // getChatKnobs, setKnob → chat-knobs.js

  // v1.5.100: Build the voice-name <select> based on the active voice
  // model. OpenAI → 10 voices split into two <optgroup>'s ("Активные" =
  // Realtime+TTS, "Только Realtime" = verse/marin/cedar without TTS
  // support). Gemini → flat list of 30 (Live and TTS share the catalog).
  // Per-provider storage: switching providers restores the user's saved
  // voice for that side instead of resetting.
  async function refreshVoiceOptions(panel) {
    if (!panel) return;
    const provider = await getActiveVoiceProvider();
    // v1.5.144: populate BOTH the hidden legacy knob select AND the new
    // voice-models-bar select (with .ytvocab-settings-voice-name-select class).
    // They share the same storage (voiceNamesByProvider), so handlers
    // already work for both — we just need to put options in both.
    const selects = [
      panel.querySelector('.ytvocab-settings-knob[data-knob="voiceName"] .ytvocab-settings-knob-input'),
      panel.querySelector('.ytvocab-settings-voice-name-select'),
    ].filter(Boolean);
    if (!selects.length) return;
    const select = selects[0]; // use legacy as source-of-truth for building options
    const voiceMap = await getVoiceNamesByProvider();
    const stored = voiceMap[provider] || '';

    select.innerHTML = '';
    let chosen;

    if (provider === 'openai') {
      const activeVoices = OPENAI_REALTIME_VOICES.filter((v) => OPENAI_TTS_VOICES.includes(v));
      const inactiveVoices = OPENAI_REALTIME_VOICES.filter((v) => !OPENAI_TTS_VOICES.includes(v));
      chosen = (stored && OPENAI_REALTIME_VOICES.includes(stored)) ? stored : activeVoices[0];

      const activeGroup = document.createElement('optgroup');
      activeGroup.label = LXT('voice.optgroup.active');
      for (const v of activeVoices) {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = v;
        if (v === chosen) opt.selected = true;
        activeGroup.appendChild(opt);
      }
      select.appendChild(activeGroup);

      const inactiveGroup = document.createElement('optgroup');
      inactiveGroup.label = LXT('voice.optgroup.realtimeOnly');
      for (const v of inactiveVoices) {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = v;
        // v1.5.112: re-enabled. After v1.5.107 the etalon goes through
        // Realtime API (not gpt-4o-mini-tts), so verse/marin/cedar work
        // for both the tutor and the etalon. Kept in a separate optgroup
        // just as a visual label for these three Realtime-original voices.
        if (v === chosen) opt.selected = true;
        inactiveGroup.appendChild(opt);
      }
      select.appendChild(inactiveGroup);
    } else {
      // Gemini: Live and TTS share the same 30-voice catalog — all active.
      const voices = GEMINI_LIVE_VOICES;
      chosen = (stored && voices.includes(stored)) ? stored : voices[0];
      for (const v of voices) {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = v;
        if (v === chosen) opt.selected = true;
        select.appendChild(opt);
      }
    }

    if (stored !== chosen) await setVoiceNameForProvider(provider, chosen);
    // v1.5.144: clone built options into the new voice-models-bar select.
    if (selects.length > 1) {
      const newSel = selects[1];
      newSel.innerHTML = select.innerHTML;
      newSel.value = chosen;
    }
  }

  // Reflect: (a) capability matrix → grey out unavailable knobs;
  // (b) stored values → init UI controls.
  async function applyKnobsToPanel(panel) {
    if (!panel) return;
    const knobs = await getChatKnobs();
    const activeText = await getActiveModelId();
    const setDisabled = (knobName, disabled) => {
      const el = panel.querySelector(`.ytvocab-settings-knob[data-knob="${knobName}"]`);
      if (el) el.dataset.disabled = disabled ? '1' : '0';
    };
    setDisabled('temperature', !knobSupports('temperature', activeText));
    setDisabled('maxTokens', !knobSupports('maxTokens', activeText));
    setDisabled('seed', !knobSupports('seed', activeText));
    setDisabled('verbosity', !knobSupports('verbosity', activeText));
    setDisabled('serviceTier', !knobSupports('serviceTier', activeText));
    // Voice knobs: voiceName always available (provider determines list);
    // voiceSpeed only OpenAI Realtime supports it.
    const activeVoiceId = await new Promise((resolve) => {
      if (!chrome?.storage?.local) { resolve(null); return; }
      chrome.storage.local.get(['activeVoiceModelId'], (r) => resolve(r.activeVoiceModelId || null));
    });
    const voiceProvider = providerOfVoiceModelId(activeVoiceId);
    // 1.4.5: capability map is per-knob-per-(provider+model). The model
    // axis is needed for thinkingLevel — only Gemini 3.1 Flash Live Preview
    // exposes that field; on 2.5 native-audio it has no effect.
    // Per-knob-per-(provider+model) availability — sourced from the model
    // registry (model-registry.js).
    const VOICE_KNOB_AVAILABILITY = LexModelRegistry.voiceKnobAvailability;
    Object.entries(VOICE_KNOB_AVAILABILITY).forEach(([knob, cfg]) => {
      let ok = !!voiceProvider && cfg.providers.includes(voiceProvider);
      if (ok && cfg.models) ok = cfg.models.includes(activeVoiceId);
      setDisabled(knob, !ok);
    });
    // Out-of-band override: when the user picked the synthetic
    // 'out_of_band' value in the "Распознавалка" knob, the parallel
    // response.create pipeline takes over — the built-in
    // audio.input.transcription field is omitted entirely. That makes
    // the language and prompt knobs (which both write into that same
    // built-in transcription block) inert. Mark them disabled so the
    // user sees the dependency at a glance instead of crafting prompts
    // that silently get dropped.
    if (knobs.voiceTranscriptionModel === 'out_of_band' && voiceProvider === 'openai') {
      setDisabled('voiceTranscriptionLanguage', true);
      setDisabled('voiceTranscriptionPrompt', true);
    }

    // Hydrate visible controls from stored values (or defaults).
    const tempInput = panel.querySelector('.ytvocab-settings-knob[data-knob="temperature"] .ytvocab-settings-knob-input');
    const tempValue = panel.querySelector('.ytvocab-settings-knob[data-knob="temperature"] .ytvocab-knob-value');
    if (tempInput) {
      const v = knobs.temperature ?? KNOB_DEFAULTS.knobTemperature;
      tempInput.value = String(v);
      if (tempValue) tempValue.textContent = Number(v).toFixed(1);
    }
    const maxTokInput = panel.querySelector('.ytvocab-settings-knob[data-knob="maxTokens"] .ytvocab-settings-knob-input');
    if (maxTokInput) maxTokInput.value = (knobs.maxTokens ?? '') === '' ? '' : String(knobs.maxTokens);
    const seedInput = panel.querySelector('.ytvocab-settings-knob[data-knob="seed"] .ytvocab-settings-knob-input');
    if (seedInput) seedInput.value = (knobs.seed ?? '') === '' ? '' : String(knobs.seed);
    const verbInput = panel.querySelector('.ytvocab-settings-knob[data-knob="verbosity"] .ytvocab-settings-knob-input');
    if (verbInput) verbInput.value = knobs.verbosity ?? KNOB_DEFAULTS.knobVerbosity;
    const tierInput = panel.querySelector('.ytvocab-settings-knob[data-knob="serviceTier"] .ytvocab-settings-knob-input');
    if (tierInput) tierInput.value = knobs.serviceTier ?? KNOB_DEFAULTS.knobServiceTier;
    const speedInput = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceSpeed"] .ytvocab-settings-knob-input');
    const speedValue = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceSpeed"] .ytvocab-knob-value');
    if (speedInput) {
      const v = knobs.voiceSpeed ?? KNOB_DEFAULTS.knobVoiceSpeed;
      speedInput.value = String(v);
      if (speedValue) speedValue.textContent = Number(v).toFixed(2);
    }
    // 1.4.3 voice-advanced hydration. Each block: read stored value or
    // fall back to the documented Realtime default. number/range inputs
    // get their .value coerced to string; selects get the option set.
    const setVal = (knobName, key) => {
      const el = panel.querySelector(`.ytvocab-settings-knob[data-knob="${knobName}"] .ytvocab-settings-knob-input`);
      if (!el) return;
      const stored = knobs[key];
      const dflt = KNOB_DEFAULTS[`knob${knobName[0].toUpperCase()}${knobName.slice(1)}`];
      // Empty string means "do not set this knob" — leave blank, don't fall back to default.
      const v = (stored === '' || stored == null) ? (dflt === '' ? '' : dflt) : stored;
      el.value = (v === '' || v == null) ? '' : String(v);
    };
    setVal('voiceMaxResponseTokens',    'voiceMaxResponseTokens');
    setVal('voiceNoiseReduction',       'voiceNoiseReduction');
    setVal('voiceTranscriptionModel',   'voiceTranscriptionModel');
    setVal('voiceTranscriptionLanguage','voiceTranscriptionLanguage');
    setVal('voiceTranscriptionPrompt',  'voiceTranscriptionPrompt');
    setVal('voiceVadThreshold',         'voiceVadThreshold');
    setVal('voicePrefixPaddingMs',      'voicePrefixPaddingMs');
    setVal('voiceSilenceDurationMs',    'voiceSilenceDurationMs');
    setVal('voiceIdleTimeoutSec',       'voiceIdleTimeoutSec');
    setVal('voiceIdleDisconnectSec',    'voiceIdleDisconnectSec');
    // 1.4.5
    setVal('voiceInterruptResponse',    'voiceInterruptResponse');
    setVal('voiceEndSensitivity',       'voiceEndSensitivity');
    setVal('voiceOutputLanguage',       'voiceOutputLanguage');
    setVal('voiceThinkingLevel',        'voiceThinkingLevel');
    // Long-sessions checkbox: handled separately because checkboxes use .checked
    const longSessEl = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceLongSessions"] .ytvocab-settings-knob-input');
    if (longSessEl) longSessEl.checked = !!knobs.voiceLongSessions;
    // Live labels for sliders (VAD start, end-of-speech).
    const vadInput = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceVadThreshold"] .ytvocab-settings-knob-input');
    const vadValue = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceVadThreshold"] .ytvocab-knob-value');
    if (vadInput && vadValue) vadValue.textContent = Number(vadInput.value).toFixed(2);
    const endInput = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceEndSensitivity"] .ytvocab-settings-knob-input');
    const endValue = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceEndSensitivity"] .ytvocab-knob-value');
    if (endInput && endValue) endValue.textContent = Number(endInput.value).toFixed(2);

    await refreshVoiceOptions(panel);
  }

  // Wire change listeners once per panel mount. Each control writes its
  // value (or null/empty) back to chrome.storage.session, and re-renders
  // the live label next to the slider. Capability state is refreshed by
  // applyKnobsToPanel callers — not here.
  function initKnobsBar(panel) {
    if (!panel || panel.dataset.knobsWired === '1') return;
    panel.dataset.knobsWired = '1';
    const onInput = (knobName, storageKey, transform) => (e) => {
      const raw = e.target.value;
      const value = transform ? transform(raw) : raw;
      setKnob(storageKey, value);
      // Live label update for sliders.
      const valSpan = e.target.closest('.ytvocab-settings-knob, .ytvocab-pron-knob, .ytvocab-pron-block')?.querySelector('.ytvocab-knob-value');
      if (valSpan) {
        if (knobName === 'temperature') valSpan.textContent = Number(raw).toFixed(1);
        else if (knobName === 'voiceSpeed') valSpan.textContent = Number(raw).toFixed(2);
      }
    };
    const wire = (knobName, storageKey, evType, transform) => {
      const inp = panel.querySelector(`.ytvocab-settings-knob[data-knob="${knobName}"] .ytvocab-settings-knob-input`);
      if (inp) inp.addEventListener(evType, onInput(knobName, storageKey, transform));
    };
    wire('temperature', 'knobTemperature', 'input', (v) => parseFloat(v));
    wire('maxTokens', 'knobMaxTokens', 'change', (v) => v === '' ? '' : parseInt(v, 10));
    wire('seed', 'knobSeed', 'change', (v) => v === '' ? '' : parseInt(v, 10));
    wire('verbosity', 'knobVerbosity', 'change', (v) => v);
    wire('serviceTier', 'knobServiceTier', 'change', (v) => v);
    // v1.5.100: voiceName persists per-provider (voiceNamesByProvider),
    // not in a flat knob key. Inline handler instead of generic wire().
    {
      const voiceNameInp = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceName"] .ytvocab-settings-knob-input');
      if (voiceNameInp) {
        voiceNameInp.addEventListener('change', async () => {
          const provider = await getActiveVoiceProvider();
          await setVoiceNameForProvider(provider, voiceNameInp.value);
        });
      }
    }
    wire('voiceSpeed', 'knobVoiceSpeed', 'input', (v) => parseFloat(v));
    // 1.4.3 voice-advanced. number-fields use 'change' (commit on blur or
    // Enter) to avoid spamming session.update on every keystroke; range
    // uses 'input' for live VAD-threshold updates.
    wire('voiceMaxResponseTokens',    'knobVoiceMaxResponseTokens',    'change', (v) => v === '' ? '' : parseInt(v, 10));
    wire('voiceNoiseReduction',       'knobVoiceNoiseReduction',       'change', (v) => v);
    wire('voiceTranscriptionModel',   'knobVoiceTranscriptionModel',   'change', (v) => v);
    wire('voiceTranscriptionLanguage','knobVoiceTranscriptionLanguage','change', (v) => v);
    wire('voiceTranscriptionPrompt',  'knobVoiceTranscriptionPrompt',  'change', (v) => v);
    wire('voiceVadThreshold',         'knobVoiceVadThreshold',         'input',  (v) => parseFloat(v));
    wire('voicePrefixPaddingMs',      'knobVoicePrefixPaddingMs',      'change', (v) => v === '' ? '' : parseInt(v, 10));
    wire('voiceSilenceDurationMs',    'knobVoiceSilenceDurationMs',    'change', (v) => v === '' ? '' : parseInt(v, 10));
    wire('voiceIdleTimeoutSec',       'knobVoiceIdleTimeoutSec',       'change', (v) => v === '' ? '' : parseInt(v, 10));
    // Client-side auto-disconnect (all 3 voice modes). Empty → off; values
    // < 5 sec are silently coerced to '' to avoid an unintentionally short
    // hard-cut. After the value lands in storage, re-arm the live timer
    // (if a session is active) so the change takes effect immediately.
    wire('voiceIdleDisconnectSec',    'knobVoiceIdleDisconnectSec',    'change', (v) => {
      if (v === '') return '';
      const n = parseInt(v, 10);
      if (Number.isNaN(n) || n < 5) return '';
      return n;
    });
    const idleDisconnectInput = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceIdleDisconnectSec"] .ytvocab-settings-knob-input');
    if (idleDisconnectInput) {
      idleDisconnectInput.addEventListener('change', () => {
        // Defer one tick so storage write (in the wire above) lands first.
        setTimeout(() => {
          const raw = idleDisconnectInput.value;
          const n = raw === '' ? null : parseInt(raw, 10);
          const next = (typeof n === 'number' && !Number.isNaN(n) && n >= 5) ? n : null;
          setSessionIdleDisconnectSec(next);
        }, 0);
      });
    }
    // 1.4.5
    wire('voiceInterruptResponse',    'knobVoiceInterruptResponse',    'change', (v) => v);
    wire('voiceEndSensitivity',       'knobVoiceEndSensitivity',       'input',  (v) => parseFloat(v));
    wire('voiceOutputLanguage',       'knobVoiceOutputLanguage',       'change', (v) => v);
    wire('voiceThinkingLevel',        'knobVoiceThinkingLevel',        'change', (v) => v);
    // Checkbox needs a custom listener — onInput reads .value but checkboxes use .checked.
    const longSessEl = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceLongSessions"] .ytvocab-settings-knob-input');
    if (longSessEl) {
      longSessEl.addEventListener('change', (e) => {
        setKnob('knobVoiceLongSessions', !!e.target.checked);
      });
    }
    // Live label for end-of-speech slider.
    const endInput = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceEndSensitivity"] .ytvocab-settings-knob-input');
    const endValue = panel.querySelector('.ytvocab-settings-knob[data-knob="voiceEndSensitivity"] .ytvocab-knob-value');
    if (endInput && endValue) {
      endInput.addEventListener('input', () => {
        endValue.textContent = Number(endInput.value).toFixed(2);
      });
    }

    // Live-update an active voice session. Only applies if user is already
    // talking to a Realtime DC: writes the storage first (above), then
    // pushes session.update with the new audio.input config. OpenAI applies
    // most fields mid-session; some (transcription.model) may snap on next
    // turn — that's the documented behaviour.
    const VOICE_KNOB_NAMES = new Set([
      'voiceMaxResponseTokens','voiceNoiseReduction','voiceTranscriptionModel',
      'voiceTranscriptionLanguage','voiceTranscriptionPrompt','voiceVadThreshold',
      'voicePrefixPaddingMs','voiceSilenceDurationMs','voiceIdleTimeoutSec',
      'voiceName','voiceSpeed',
      // 1.4.5: interrupt/end-sens push live to OpenAI; long-sess/lang/thinking
      // are Gemini-only and frozen at setup, so push is a no-op for them.
      'voiceInterruptResponse','voiceEndSensitivity',
    ]);
    panel.querySelectorAll('.ytvocab-settings-knob[data-knob]').forEach((knobEl) => {
      const name = knobEl.dataset.knob;
      if (!VOICE_KNOB_NAMES.has(name)) return;
      const inp = knobEl.querySelector('.ytvocab-settings-knob-input');
      if (!inp) return;
      // VAD threshold is a slider — also push live label refresh
      if (name === 'voiceVadThreshold') {
        inp.addEventListener('input', () => {
          const valSpan = knobEl.querySelector('.ytvocab-knob-value');
          if (valSpan) valSpan.textContent = Number(inp.value).toFixed(2);
        });
      }
      const evType = (name === 'voiceVadThreshold' || name === 'voiceSpeed') ? 'input' : 'change';
      inp.addEventListener(evType, () => {
        // Defer one tick so setKnob (in onInput above) writes storage first.
        setTimeout(() => pushVoiceKnobsToActiveSession(), 0);
        // Switching the "Распознавалка" knob to/from 'out_of_band'
        // changes whether voiceTranscriptionLanguage and
        // voiceTranscriptionPrompt are inert. Re-run the whole
        // applyKnobsToPanel pass so their disabled state updates
        // immediately (the new value is already in storage by now).
        if (name === 'voiceTranscriptionModel') {
          setTimeout(() => applyKnobsToPanel(panel), 0);
        }
      });
    });

    // Help-icon hover + click handlers (CSS :has()/:hover were unreliable —
    // see notes on the original implementation).
    const helpButtons = panel.querySelectorAll('.ytvocab-settings-knob-help');
    helpButtons.forEach((btn) => {
      const tip = btn.closest('.ytvocab-settings-knob, .ytvocab-pron-knob, .ytvocab-pron-block')?.querySelector('.ytvocab-settings-knob-tip');
      if (!tip) return;
      btn.addEventListener('mouseenter', () => {
        tip.classList.add('ytvocab-knob-tip-visible');
      });
      btn.addEventListener('mouseleave', () => {
        if (btn.dataset.active !== '1') {
          tip.classList.remove('ytvocab-knob-tip-visible');
        }
      });
    });
    panel.addEventListener('click', (e) => {
      const help = e.target.closest('.ytvocab-settings-knob-help');
      if (help && panel.contains(help)) {
        e.preventDefault();
        e.stopPropagation();
        const wasActive = help.dataset.active === '1';
        // Close all other open tips in this panel first.
        panel.querySelectorAll('.ytvocab-settings-knob-help[data-active="1"]').forEach((b) => {
          b.dataset.active = '0';
          const t = b.closest('.ytvocab-settings-knob, .ytvocab-pron-knob, .ytvocab-pron-block')?.querySelector('.ytvocab-settings-knob-tip');
          t?.classList.remove('ytvocab-knob-tip-visible');
        });
        if (!wasActive) {
          help.dataset.active = '1';
          const tip = help.closest('.ytvocab-settings-knob, .ytvocab-pron-knob, .ytvocab-pron-block')?.querySelector('.ytvocab-settings-knob-tip');
          tip?.classList.add('ytvocab-knob-tip-visible');
        }
        return;
      }
      // Click outside any help icon — fold any sticky-open tooltip.
      panel.querySelectorAll('.ytvocab-settings-knob-help[data-active="1"]').forEach((b) => {
        b.dataset.active = '0';
        const t = b.closest('.ytvocab-settings-knob, .ytvocab-pron-knob, .ytvocab-pron-block')?.querySelector('.ytvocab-settings-knob-tip');
        t?.classList.remove('ytvocab-knob-tip-visible');
      });
    });
  }

  // Push the current voice-knob set to the live OpenAI Realtime session
  // via session.update over the data channel. No-op if no session is
  // active or we're inside a Gemini session (different transport).
  async function pushVoiceKnobsToActiveSession() {
    if (!sessionActive || !sessionDc) return;
    const knobs = await getChatKnobs();
    const cfg = buildOpenAIRealtimeAudioConfig(knobs);
    const update = { type: 'session.update', session: { type: 'realtime', audio: cfg.audio } };
    if (cfg.maxResponseOutputTokens != null) update.session.max_response_output_tokens = cfg.maxResponseOutputTokens;
    // 1.5.6: trace mid-session knob push. Audio knobs only — no user text —
    // but it wears the -body tag and updateStr exists purely for the trace,
    // so it follows the same gate as the other two.
    if (lexDebug.enabled) {
      const updateStr = JSON.stringify(update);
      lexLog('[lex-context-trace]', JSON.stringify({
        ts: new Date().toISOString(),
        provider: 'openai-realtime',
        model: null,
        mode: 'voice-mid-session-update',
        sent_chars: updateStr.length,
        sent_messages: null,
        hydration: null,
      }));
      lexLog('[lex-context-trace-body]', updateStr);
    }
    try {
      sessionDc.send(JSON.stringify(update));
      lexLog('[lex-session] voice knobs pushed via session.update', update.session);
    } catch (err) {
      console.warn('[lex-session] session.update failed:', err);
    }
  }

  // buildOpenAIRealtimeAudioConfig → chat-knobs.js

  // Public hook called by content.js on page load + yt-navigate-finish.
  // v1.27.7: the model selection PERSISTS across videos / navigation / reload
  // (settings never reset). This hook used to wipe the persisted pick on every
  // new video (await clearActiveModelId()), which violated the persistence
  // law — that wipe is removed. It now only drops the legacy in-memory
  // highlight cache (re-resolved from storage on the next read) and repaints,
  // so the bar reflects the still-persisted choice rather than clearing it.
  async function resetSelectedModel() {
    currentModelId = null;
    lastModelByPrompt.clear();
    if (activePopup) applyActiveModelToBar(activePopup);
    refreshPanelChromeForSelection();
  }

  // resolveActiveModelId → chat-model-picker.js

  // Promise-wrapped read of the prompt slot text by id. Used to snapshot the
  // Reproduce the canonical first-user message that background.js builds on
  // EXPLAIN_WORD (`Word: "…"\nContext: "…"\nVideo: "…"`). Kept identical so
  // the cached `messages[0]` matches what the model actually saw — chat
  // follow-ups will be sent back as a continuation of that history.
  function buildFirstUserMessage(word, context, videoTitle) {
    return `Word: "${word}"\nContext: "${context}"\nVideo: "${videoTitle}"`;
  }

  // --- Stream listener ---
  function initStreamListener() {
    chrome.runtime.onMessage.addListener((message) => {
      // 1.5.10: TEACHER_STREAM_* paths fully removed. Lex no longer
      // sends a teacher-intro request — the user's first action carries
      // the transcript inline. Subsequent flow is normal STREAM_CHUNK /
      // STREAM_DONE / STREAM_ERROR for word-click and chat-message.

      // Единый приёмник цены (LEX_COST). Handled before the requestId guard:
      // a price report is not a streaming response, it is a one-shot
      // side-channel from the service worker after a paid action finished.
      // Every paid action the SW knows about arrives here — preprocess, ASR
      // acquisition, mic dictation, in-session speech transcription — and
      // receiveCost routes it to its bucket and its UI element by the
      // COST_ACTIONS registry. The three separate message types this replaced
      // (PREPROCESS_COST / ASR_COST / DICTATION_COST+TRANSCRIPTION_COST) are
      // gone; two of them had no sender at all.
      if (message.type === 'LEX_COST') {
        receiveCost(message.report || {});
        return;
      }
      // Серверные числа плашки обработки субтитров, присланные ДО конца работы
      // (см. maybeShowEarlyPreprocessPill). Не цена и не поток — отдельная
      // досылка, поэтому и приёмник у неё свой.
      if (message.type === 'PREPROCESS_TIMING') {
        noteEarlyPreprocessTiming(message);
        return;
      }

      // 1.5.57: word-click popup stream routing. handleWordClick claims
      // its own requestId (wordPopupRequestId); STREAM_* tagged with it
      // go to the standalone popup, not the chat panel. Checked BEFORE
      // the chat's currentRequestId guard (a word-click followed by a
      // chat turn would otherwise drop the popup's late chunks). Stale
      // popup requests (an earlier click superseded by a newer one) no
      // longer match wordPopupRequestId and fall through to be dropped.
      if (
        message.requestId &&
        message.requestId === wordPopupRequestId &&
        (message.type === 'STREAM_CHUNK' || message.type === 'STREAM_DONE' ||
         message.type === 'STREAM_ERROR' || message.type === 'STREAM_RESPONSE_ID')
      ) {
        handleWordPopupStream(message);
        return;
      }

      // Ignore chunks from old requests
      if (message.requestId && message.requestId !== currentRequestId) return;

      if (message.type === 'STREAM_CHUNK') {
        if (message._debug_model) {
          lastSeenActualModel = message._debug_model;
          lexLog(TAG, '>>> ACTUAL MODEL:', message._debug_model);
        }
        appendToPopupBody(message.text);
      } else if (message.type === 'STREAM_RESPONSE_ID') {
        // OpenAI Responses API: server-side conversation handle. Stash
        // it for this (modelId, promptId) pair so the next chat-turn
        // can chain via previous_response_id instead of resending the
        // full history. Persisted on the cache entry alongside messages
        // in STREAM_DONE — at this point the entry may not exist yet
        // (first chunk hasn't landed), so just remember it locally.
        lastSeenResponseId = message.responseId;
      } else if (message.type === 'STREAM_DONE') {
        // Let the typing loop finish drawing whatever is still queued
        // before we upgrade the bubble to markdown and attach pills —
        // otherwise the final ms of the answer would land as a jump.
        flushTypingAndThen(() => {
        if (message.clickId != null) currentClickId = message.clickId;
        isStreaming = false;
        // 1.3.2.d: chat-flow on OpenAI thread-path bypasses responseCache
        // entirely (continuity comes from the thread, no per-card cache).
        // Word-flow keeps writing for visited highlights / model-switch replay.
        const skipCache = isChatFlowStreaming;
        if (!skipCache && currentModelId && currentPromptIdSnapshot) {
          const key = `${currentModelId}::${currentPromptIdSnapshot}`;
          const existing = responseCache.get(key);
          if (existing && Array.isArray(existing.messages) && existing.messages.length > 0) {
            existing.messages.push({ role: 'assistant', content: streamedText });
            existing.actualModel = lastSeenActualModel || existing.actualModel;
            if (lastSeenResponseId) existing.responseId = lastSeenResponseId;
            delete existing.error;
          } else {
            const firstUser = buildFirstUserMessage(
              currentPopupWord, currentPopupContext, currentPopupVideoTitle
            );
            responseCache.set(key, {
              messages: [
                { role: 'user', content: firstUser },
                { role: 'assistant', content: streamedText },
              ],
              systemPromptSnapshot: currentSystemPromptSnapshot,
              actualModel: lastSeenActualModel,
              responseId: lastSeenResponseId,
            });
          }
          lastModelByPrompt.set(currentPromptIdSnapshot, currentModelId);
        }
        // Mirror the just-completed word-click into the active realtime
        // session so the spoken model gets the same context as the chat.
        // Only fires for word-click (skipCache === false here ↔ NOT a
        // chat-flow stream); chat-turns at active voice are routed directly
        // into realtime by sendChatMessage and never reach STREAM_DONE.
        // Sends user + assistant items, NO response.create — the model
        // remembers, doesn't answer until the user asks by voice.
        if (
          !skipCache &&
          sessionActive &&
          (sessionMode === 'voice' || sessionMode === 'ptt') &&
          sessionDc
        ) {
          const userText = `User clicked on word: "${currentPopupWord ?? ''}" in context: "${currentPopupContext ?? ''}"`;
          const assistantText = (streamedText || '').trim();
          // Reserve ack slots BEFORE sending. handleServerEvent will pick
          // them up on the next conversation.item.added events and add
          // the server-issued ids to mirroredItemIds (so they're skipped
          // by sessionTranscriptBuffer / flush harvest).
          const sendsPlanned = assistantText.length > 0 ? 2 : 1;
          mirrorAcksPending += sendsPlanned;
          try {
            sessionDc.send(JSON.stringify(makeRealtimeItem('user', userText)));
            if (assistantText.length > 0) {
              sessionDc.send(JSON.stringify(makeRealtimeItem('assistant', assistantText)));
            }
            lexLog('[lex-session] word-click mirrored into realtime (no response.create)');
          } catch (err) {
            console.error('[lex-session] word-click realtime mirror failed:', err);
            // Roll back ack reservations so unrelated item.added events
            // afterwards don't get marked as mirrored.
            mirrorAcksPending = Math.max(0, mirrorAcksPending - sendsPlanned);
          }
        }
        isChatFlowStreaming = false;
        if (activePopup) applyActiveModelToBar(activePopup);
        finalizePopup();
        // Mark the freshly-completed assistant bubble with the model that
        // actually generated it. lastSeenActualModel is the apiModel string
        // pushed via STREAM_CHUNK._debug_model; falls back to currentModelId
        // (the registry id) when the provider didn't echo a real model name.
        if (currentAssistantBubble) {
          applyModelByline(currentAssistantBubble, lastSeenActualModel, currentModelId);
          // Одно число: от ухода запроса до первого куска ответа. Подробная
          // разбивка из пяти чисел — только в чипе основного чата.
          if (typeof message.ttftMs === 'number') {
            applyTimingPill(currentAssistantBubble, { totalMs: message.ttftMs });
          }
          // 1.5.16: cost pills. Output cost goes under the assistant
          // bubble we just finalized; input cost goes under the matching
          // user bubble (the one immediately preceding it in the DOM,
          // with a fallback walk for any service nodes between them).
          // STREAM_DONE always carries a cost field — null means the price
          // is unknown and the pill renders '$?'. We attach in BOTH cases so
          // the row stays consistent. Both halves go through the ONE intake
          // (action 'chat'), like every other paid action.
          if ('outputCost' in message) {
            receiveCost({ action: 'chat', bubble: currentAssistantBubble, outputCost: message.outputCost });
            const userBubble = findPrevUserBubble(currentAssistantBubble);
            if (userBubble) receiveCost({ action: 'chat', bubble: userBubble, inputCost: message.inputCost });
          }
        }
        // 1.5.21: re-scroll AFTER all pills landed. finalizePopup() already
        // autoscrolls right after the markdown render, but at that point
        // scrollHeight excludes the byline/timing/cost row about to be
        // appended below the assistant bubble plus the cost pill mounted
        // ABOVE the assistant on the user bubble (which pushes the
        // assistant down further). Without this second scroll the bottom
        // of the freshly-finalized turn ends up clipped under the input.
        unlockChatInput({ focus: true });
        }); // flushTypingAndThen — STREAM_DONE finalize
      } else if (message.type === 'STREAM_ERROR') {
        // Same drain-first guarantee as the success branch — don't paint
        // the error state on top of a half-rendered answer.
        flushTypingAndThen(() => {
        if (message.clickId != null) currentClickId = message.clickId;
        isStreaming = false;
        const skipErrCache = isChatFlowStreaming;
        isChatFlowStreaming = false;
        if (!skipErrCache && currentModelId && currentPromptIdSnapshot) {
          const key = `${currentModelId}::${currentPromptIdSnapshot}`;
          const existing = responseCache.get(key);
          if (existing && Array.isArray(existing.messages) && existing.messages.length > 0) {
            // Follow-up failed: pop the optimistically-pushed user (decision F)
            // so the next retry starts from the last successful turn. Visual
            // user bubble stays in the DOM as an artifact of the failed attempt.
            const last = existing.messages[existing.messages.length - 1];
            if (last && last.role === 'user') existing.messages.pop();
            existing.error = message.error;
          } else {
            // First answer failed: seed cache with whatever partial text we got.
            const firstUser = buildFirstUserMessage(
              currentPopupWord, currentPopupContext, currentPopupVideoTitle
            );
            responseCache.set(key, {
              messages: [
                { role: 'user', content: firstUser },
                { role: 'assistant', content: streamedText },
              ],
              systemPromptSnapshot: currentSystemPromptSnapshot,
              actualModel: lastSeenActualModel,
              responseId: lastSeenResponseId,
              error: message.error,
            });
          }
          lastModelByPrompt.set(currentPromptIdSnapshot, currentModelId);
        }
        if (activePopup) applyActiveModelToBar(activePopup);
        showPopupError(message.error);
        // Unlock so user can retry — even on first-answer failure they may
        // want to switch models, which works through the model-bar (no input).
        unlockChatInput({ focus: true });
        }); // flushTypingAndThen — STREAM_ERROR finalize
      }
    });
  }

  // Sync prompt-bar state with storage. Renders real slot names on buttons
  // and highlights the active slot. When the editor is open, highlight
  // follows editingTab (the visible editor tab), not activePromptId.
  function applyActivePromptToBar(container) {
    if (!container) return;
    // 1.5.5: there can be more than one .ytvocab-prompts-bar inside a
    // panel — one in the gear popover, one in the prompt editor. Update
    // both so the editor's tab strip stays in sync with the popover bar.
    const bars = container.querySelectorAll('.ytvocab-prompts-bar');
    if (!bars.length) return;
    if (typeof chrome === 'undefined' || !chrome.storage) return;
    chrome.storage.local.get(
      [
        'chatPrompts', 'activeChatPromptId',
        'voicePrompts', 'activeVoicePromptId',
        'transcriptionPrompts', 'activeTranscriptionPromptId',
        'wordClickPrompts', 'activeWordClickPromptId',
      ],
      (result) => {
        const chatPrompts  = result.chatPrompts  || {};
        const voicePrompts = result.voicePrompts || {};
        const transcriptionPrompts = result.transcriptionPrompts || {};
        const wordClickPrompts = result.wordClickPrompts || {};
        const isEditing = container.dataset.editing === '1';
        const editingGroup =
          isEditing && CHAT_PROMPT_IDS.indexOf(editingTab) !== -1  ? 'chat'  :
          isEditing && VOICE_PROMPT_IDS.indexOf(editingTab) !== -1 ? 'voice' :
          isEditing && TRANSCRIPTION_PROMPT_IDS.indexOf(editingTab) !== -1 ? 'transcription' :
          isEditing && WORD_CLICK_PROMPT_IDS.indexOf(editingTab) !== -1 ? 'wordClick' :
          null;
        const activeChat  = editingGroup === 'chat'  ? editingTab : (result.activeChatPromptId  || 'chatB1');
        const activeVoice = editingGroup === 'voice' ? editingTab : (result.activeVoicePromptId || 'voice1');
        const activeTranscription = editingGroup === 'transcription'
          ? editingTab
          : (result.activeTranscriptionPromptId || 'transcription1');
        const activeWordClick = editingGroup === 'wordClick'
          ? editingTab
          : (result.activeWordClickPromptId || 'wordClick1');
        bars.forEach((bar) => {
          bar.querySelectorAll('.ytvocab-chat-prompt-btn').forEach((b) => {
            const id = b.dataset.chatPromptId;
            b.textContent = chatPrompts[id]?.name || DEFAULT_CHAT_PROMPT_NAMES[id] || id;
            b.classList.toggle('active', id === activeChat);
          });
          bar.querySelectorAll('.ytvocab-voice-prompt-btn').forEach((b) => {
            const id = b.dataset.voicePromptId;
            b.textContent = voicePrompts[id]?.name || DEFAULT_VOICE_PROMPT_NAMES[id] || id;
            b.classList.toggle('active', id === activeVoice);
          });
        });
        // v1.5.146: chat-prompt dropdown (в текстовом блоке внизу).
        container.querySelectorAll('.ytvocab-settings-chat-prompt-select').forEach((sel) => {
          sel.innerHTML = '';
          for (const id of CHAT_PROMPT_IDS) {
            const opt = document.createElement('option');
            opt.value = id;
            opt.textContent = chatPrompts[id]?.name || DEFAULT_CHAT_PROMPT_NAMES[id] || id;
            if (id === activeChat) opt.selected = true;
            sel.appendChild(opt);
          }
        });
        // v1.5.146: voice-prompt dropdown (в голосовом блоке).
        container.querySelectorAll('.ytvocab-settings-voice-prompt-select').forEach((sel) => {
          sel.innerHTML = '';
          for (const id of VOICE_PROMPT_IDS) {
            const opt = document.createElement('option');
            opt.value = id;
            opt.textContent = voicePrompts[id]?.name || DEFAULT_VOICE_PROMPT_NAMES[id] || id;
            if (id === activeVoice) opt.selected = true;
            sel.appendChild(opt);
          }
        });
        // v1.5.151: wordclick-prompt dropdown (в preprocess bar рядом с
        // «Очистка субтитров»). Меняет activeWordClickPromptId.
        container.querySelectorAll('.ytvocab-settings-wordclick-prompt-select').forEach((sel) => {
          sel.innerHTML = '';
          for (const id of WORD_CLICK_PROMPT_IDS) {
            const opt = document.createElement('option');
            opt.value = id;
            opt.textContent = wordClickPrompts[id]?.name || DEFAULT_WORD_CLICK_PROMPT_NAMES[id] || id;
            if (id === activeWordClick) opt.selected = true;
            sel.appendChild(opt);
          }
        });
        // 1.5.55: transcription-prompt buttons (OOB / Custom) moved out of
        // the popover's .ytvocab-prompts-bar into the voice-models row, so
        // the per-bar loop above no longer reaches them. They also still
        // appear in the editor's tab strip — query the whole container so
        // both spots get the name + active-highlight refresh.
        container.querySelectorAll('.ytvocab-transcription-prompt-btn').forEach((b) => {
          const id = b.dataset.transcriptionPromptId;
          b.textContent = transcriptionPrompts[id]?.name || DEFAULT_TRANSCRIPTION_PROMPT_NAMES[id] || id;
          b.classList.toggle('active', id === activeTranscription);
        });
        // 1.5.57: word-click popup prompt buttons. Their row lives at the
        // bottom of the settings popover (its own .ytvocab-wordclick-
        // prompts-bar, not a .ytvocab-prompts-bar) and they also appear
        // in the editor's tab strip — same container-wide pass.
        container.querySelectorAll('.ytvocab-wordclick-prompt-btn').forEach((b) => {
          const id = b.dataset.wordclickPromptId;
          b.textContent = wordClickPrompts[id]?.name || DEFAULT_WORD_CLICK_PROMPT_NAMES[id] || id;
          b.classList.toggle('active', id === activeWordClick);
        });
        // v1.5.121: tutor-prompt button — single slot, only "active" while
        // we're editing its tab. Otherwise just stays highlighted as the
        // canonical button in its own pron-tutor-bar.
        container.querySelectorAll('.ytvocab-tutor-prompt-btn').forEach((b) => {
          const inEditor = !!b.closest('.ytvocab-editor-tabs');
          if (inEditor) {
            b.classList.toggle('active', editingTab === 'pronTutor');
          } else {
            // Popover bar — always highlighted (single slot).
            b.classList.add('active');
          }
        });
      }
    );
  }

  // Delegate clicks from any prompt-bar button (floating popup or Shorts
  // persistent panel) to a single handler. Behaviour depends on edit mode:
  //   - not editing → set activePromptId in storage, refresh highlight.
  //   - editing     → save current fields to draft, switch tab, load draft.
  function initPromptBar() {
    // --- Chat-prompt buttons (Group A) ---
    // Chat-flow + word-click flow (background reads activeChatPromptId for
    // both). Edit-mode → switch tab in editor. Otherwise → persist
    // activeChatPromptId. NO auto-trigger: the new prompt takes effect
    // on the user's next Send / next word-click (background reads it
    // fresh at request time).
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-chat-prompt-id]');
      if (!btn) return;
      if (btn.dataset.voicePromptId) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      const card = btn.closest('.ytvocab-popup');
      if (card?.dataset.editing === '1') {
        const previousTab = editingTab;
        captureEditorFieldsTo(card, previousTab);
        editingTab = btn.dataset.chatPromptId;
        loadEditorFields(card);
        applyActivePromptToBar(card);
        return;
      }
      if (btn.disabled) return;
      const chatId = btn.dataset.chatPromptId;
      if (typeof chrome === 'undefined' || !chrome.storage) return;
      chrome.storage.local.set({ activeChatPromptId: chatId }, () => {
        if (card) applyActivePromptToBar(card);
      });
    });

    // --- Voice-prompt buttons (Group B) ---
    // Edit-mode → tab switch. Otherwise → persist activeVoicePromptId.
    // NO auto-trigger: applies on the next startSession (voice or ptt).
    // Locked while a voice/PTT session is live (mid-conversation prompt
    // changes would require a teardown).
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-voice-prompt-id]');
      if (!btn) return;
      if (btn.dataset.chatPromptId) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      const card = btn.closest('.ytvocab-popup');
      if (card?.dataset.editing === '1') {
        const previousTab = editingTab;
        captureEditorFieldsTo(card, previousTab);
        editingTab = btn.dataset.voicePromptId;
        loadEditorFields(card);
        applyActivePromptToBar(card);
        return;
      }
      if (btn.disabled) return;
      if (sessionActive || sessionConnecting) return;
      const voiceId = btn.dataset.voicePromptId;
      if (typeof chrome === 'undefined' || !chrome.storage) return;
      chrome.storage.local.set({ activeVoicePromptId: voiceId }, () => {
        if (card) applyActivePromptToBar(card);
      });
    });

    // --- Transcription-prompt buttons (Group C) ---
    // Used by the OOB pipeline: background.js getActiveTranscriptionPrompt
    // reads the active slot and shared.js startSession snapshots the text
    // into transcriptionPromptTextSnapshot. NOT locked while a session is
    // live — the user can rotate slots whenever; the
    // change applies on the NEXT session start (current OOB requests
    // continue with the snapshot they already captured).
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-transcription-prompt-id]');
      if (!btn) return;
      if (btn.dataset.chatPromptId || btn.dataset.voicePromptId) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      const card = btn.closest('.ytvocab-popup');
      if (card?.dataset.editing === '1') {
        const previousTab = editingTab;
        captureEditorFieldsTo(card, previousTab);
        editingTab = btn.dataset.transcriptionPromptId;
        loadEditorFields(card);
        applyActivePromptToBar(card);
        return;
      }
      if (btn.disabled) return;
      const transcriptionId = btn.dataset.transcriptionPromptId;
      if (typeof chrome === 'undefined' || !chrome.storage) return;
      chrome.storage.local.set({ activeTranscriptionPromptId: transcriptionId }, () => {
        if (card) applyActivePromptToBar(card);
      });
    });

    // --- Word-click popup prompt buttons (Group D) ---
    // 1.5.57: drive the standalone word-click popup. Edit-mode → switch
    // editor tab. Otherwise → persist activeWordClickPromptId; the next
    // word click reads it fresh and sends it as wordPromptOverride.
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-wordclick-prompt-id]');
      if (!btn) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      const card = btn.closest('.ytvocab-popup');
      if (card?.dataset.editing === '1') {
        const previousTab = editingTab;
        captureEditorFieldsTo(card, previousTab);
        editingTab = btn.dataset.wordclickPromptId;
        loadEditorFields(card);
        applyActivePromptToBar(card);
        return;
      }
      if (btn.disabled) return;
      const wordClickId = btn.dataset.wordclickPromptId;
      if (typeof chrome === 'undefined' || !chrome.storage) return;
      chrome.storage.local.set({ activeWordClickPromptId: wordClickId }, () => {
        if (card) applyActivePromptToBar(card);
      });
    });

    // v1.5.121: tutor-prompt button — single slot, edit-mode only
    // switches the editor tab (no activeId to persist, only one
    // tutor prompt exists).
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-tutor-prompt-id]');
      if (!btn) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      const card = btn.closest('.ytvocab-popup');
      if (card?.dataset.editing === '1') {
        const previousTab = editingTab;
        captureEditorFieldsTo(card, previousTab);
        editingTab = btn.dataset.tutorPromptId;
        loadEditorFields(card);
        applyActivePromptToBar(card);
        return;
      }
      // Not in edit mode: clicking the "Учитель" button in the popover
      // is a no-op (single slot, nothing to switch). The ✏️ button
      // next to it opens the editor.
    });
  }

  // Delegate clicks for the three editor entry points: open (✏️), Save,
  // Cancel. All operate on the nearest .ytvocab-popup ancestor.
  function initPromptEditor() {
    document.addEventListener('click', (e) => {
      const openBtn = e.target.closest && e.target.closest('.ytvocab-settings-prompt-edit');
      const saveBtn = e.target.closest && e.target.closest('.ytvocab-editor-save');
      const cancelBtn = e.target.closest && e.target.closest('.ytvocab-editor-cancel');
      if (!openBtn && !saveBtn && !cancelBtn) return;
      const card = (openBtn || saveBtn || cancelBtn).closest('.ytvocab-popup');
      if (!card) return;
      e.stopPropagation();
      if (openBtn) return openPromptEditor(card);
      if (saveBtn) return savePromptEditor(card);
      if (cancelBtn) return cancelPromptEditor(card);
    });
  }

  function openPromptEditor(card) {
    if (typeof chrome === 'undefined' || !chrome.storage) return;
    // Already editing — clicking the pencil again must not reload the
    // draft from storage (that would silently throw away every unsaved
    // edit + force-jump back to whatever activePromptId is in storage).
    // Treat the second click as a no-op.
    if (card?.dataset.editing === '1') return;
    chrome.storage.local.get(
      [
        'chatPrompts', 'activeChatPromptId',
        'voicePrompts', 'activeVoicePromptId',
        'transcriptionPrompts', 'activeTranscriptionPromptId',
        'wordClickPrompts', 'activeWordClickPromptId',
        // v1.5.121: single-slot pronunciation tutor prompt joins the
        // editor flow. Stored as a plain string in pronunciationTutorPrompt
        // but lifted into the {name,text} draft shape for the shared editor.
        'pronunciationTutorPrompt',
      ],
      (result) => {
        const chatStored  = result.chatPrompts  || {};
        const voiceStored = result.voicePrompts || {};
        const transcriptionStored = result.transcriptionPrompts || {};
        const wordClickStored = result.wordClickPrompts || {};
        editingDraft = {};
        for (const id of CHAT_PROMPT_IDS) {
          editingDraft[id] = {
            name: chatStored[id]?.name ?? DEFAULT_CHAT_PROMPT_NAMES[id],
            text: chatStored[id]?.text ?? '',
          };
        }
        for (const id of VOICE_PROMPT_IDS) {
          editingDraft[id] = {
            name: voiceStored[id]?.name ?? DEFAULT_VOICE_PROMPT_NAMES[id],
            text: voiceStored[id]?.text ?? '',
          };
        }
        for (const id of TRANSCRIPTION_PROMPT_IDS) {
          editingDraft[id] = {
            name: transcriptionStored[id]?.name ?? DEFAULT_TRANSCRIPTION_PROMPT_NAMES[id],
            text: transcriptionStored[id]?.text ?? '',
          };
        }
        for (const id of WORD_CLICK_PROMPT_IDS) {
          editingDraft[id] = {
            name: wordClickStored[id]?.name ?? DEFAULT_WORD_CLICK_PROMPT_NAMES[id],
            text: wordClickStored[id]?.text ?? '',
          };
        }
        editingDraft['pronTutor'] = {
          name: 'Учитель произношения',
          text: typeof result.pronunciationTutorPrompt === 'string'
            ? result.pronunciationTutorPrompt
            : '',
        };
        // Open the editor on the active chat slot — that's the most likely
        // tab the user wants to edit (chat-prompt drives both chat-flow
        // and word-click flow now that word-slots are retired).
        editingTab = result.activeChatPromptId || 'chatB1';
        const main = card.querySelector('.ytvocab-popup-main');
        const editor = card.querySelector('.ytvocab-popup-editor');
        // Wave 3.5 stage 5: defensive guard. Surfaces created with
        // features.promptEditor:false (the word-chat) don't render the
        // editor template — without this check we'd hide .ytvocab-popup-main
        // with nothing to show in its place, and the user sees an empty
        // sliver with only the popover drag-handle + ×. Better to no-op
        // than to break the surface. The CSS in styles.css hides the
        // foreign pencils in word-chat, so in practice this branch rarely
        // fires — keep it as belt-and-suspenders for any future surface.
        if (!editor) {
          console.warn('[Vocab] openPromptEditor: card has no .ytvocab-popup-editor, skipping');
          return;
        }
        card.dataset.editing = '1';
        if (main) main.hidden = true;
        editor.hidden = false;
        loadEditorFields(card);
        applyActivePromptToBar(card);
      }
    );
  }

  function loadEditorFields(card) {
    const nameInput = card.querySelector('.ytvocab-editor-name');
    const textArea = card.querySelector('.ytvocab-editor-text');
    const slot = (editingDraft && editingDraft[editingTab]) || { name: '', text: '' };
    if (nameInput) nameInput.value = slot.name || '';
    if (textArea) textArea.value = slot.text || '';
  }

  // Snapshot whatever is currently typed into the fields back into the draft
  // for the currently-open tab. Called before switching tabs or saving.
  function captureEditorFields(card) {
    captureEditorFieldsTo(card, editingTab);
  }

  // Same as captureEditorFields but writes into the slot whose id is
  // explicitly passed in. Used by the bar click-handlers to snapshot the
  // textarea into the OLD tab before changing editingTab — avoids a race
  // where editingTab could be mutated by another listener mid-handler.
  function captureEditorFieldsTo(card, tabId) {
    if (!editingDraft || !tabId) return;
    const nameInput = card.querySelector('.ytvocab-editor-name');
    const textArea = card.querySelector('.ytvocab-editor-text');
    editingDraft[tabId] = {
      name: nameInput ? nameInput.value : '',
      text: textArea ? textArea.value : '',
    };
  }

  function savePromptEditor(card) {
    if (!editingDraft) { exitEditor(card); return; }
    captureEditorFields(card);
    // Split the draft into the three parallel storage keys (one per
    // group). Each key is written independently — background.js reads
    // chat-prompts via getActiveChatPrompt() (used for chat-flow and
    // word-click flow); voice-prompts are read on the client by
    // getActiveVoiceInstructions(); transcription-prompts are read by
    // background.js getActiveTranscriptionPrompt() right before each
    // OOB session start.
    const chatPromptsOut  = {};
    const voicePromptsOut = {};
    const transcriptionPromptsOut = {};
    const wordClickPromptsOut = {};
    for (const id of CHAT_PROMPT_IDS)  chatPromptsOut[id]  = editingDraft[id];
    for (const id of VOICE_PROMPT_IDS) voicePromptsOut[id] = editingDraft[id];
    for (const id of TRANSCRIPTION_PROMPT_IDS) transcriptionPromptsOut[id] = editingDraft[id];
    // 1.5.57: word-click popup prompts — read on the client by
    // handleWordClick and shipped to background.js as wordPromptOverride.
    for (const id of WORD_CLICK_PROMPT_IDS) wordClickPromptsOut[id] = editingDraft[id];
    // v1.5.121: tutor prompt is a single-slot string, not a {name,text}
    // map like the other groups. Write its draft text out separately.
    const tutorDraftText = editingDraft['pronTutor']?.text ?? '';
    chrome.storage.local.set(
      {
        chatPrompts:  chatPromptsOut,
        voicePrompts: voicePromptsOut,
        transcriptionPrompts: transcriptionPromptsOut,
        wordClickPrompts: wordClickPromptsOut,
        pronunciationTutorPrompt: tutorDraftText,
      },
      () => exitEditor(card)
    );
  }

  function cancelPromptEditor(card) {
    exitEditor(card);
  }

  function exitEditor(card) {
    editingDraft = null;
    editingTab = null;
    resetEditorDOM(card);
    applyActivePromptToBar(card);
  }

  // --- Models bar ---------------------------------------------------------
  // 1.4.2: 5/3/3 buttons (apiModel only) + per-row effort dropdown. Active
  // model is the (apiModel, effort) pair last clicked — synthetic id stored
  // in chrome.storage.session.activeModelId.
  // 1.5.10: bootstrap on panel mount. resolves the modelId via the
  // session→local→hard-default chain, sets currentModelId so subsequent
  // chat/word actions know what to send through, and paints the bar.
  // Also writes back to session.activeModelId so the resolved id is the
  // canonical one going forward (handles the "first-time-on-this-video"
  // case where session was empty but local.lastUsedModelId existed).
  async function initActiveModelOnMount(panel) {
    // 1.5.10 fix: register the panel as activePopup synchronously BEFORE
    // any await — otherwise sendChatMessage / voice events that fire before
    // resolveActiveModelId resolves will see activePopup=null and silently
    // drop. Set unconditionally so the chat input + voice bubbles work
    // from the moment Lex is activated, no word-click required.
    if (panel) activePopup = panel;
    const id = await resolveActiveModelId();
    if (id) {
      currentModelId = id;
      await setActiveModelId(id).catch(() => {});
    }
    applyActiveModelToBar(panel || activePopup);
    // 1.5.10 fix: ensure chat input is open. Earlier paths
    // (resetSelectedModel → refreshPanelChromeForSelection while
    // currentModelId was still null) may have left textarea/send disabled
    // or inserted a "Pick a model" hint — both are stale now that we
    // resolved a model id.
    const target = panel || activePopup;
    if (target) {
      const ta = target.querySelector('.ytvocab-chat-textarea');
      const send = target.querySelector('.ytvocab-chat-send');
      if (ta) ta.disabled = false;
      if (send) send.disabled = !(ta && ta.value.trim());
      const hint = target.querySelector('.ytvocab-chat-msg-hint');
      if (hint && hint.parentNode) hint.parentNode.removeChild(hint);
    }
  }

  // 1.5.10 fix: lightweight setter for content.js to claim the panel as
  // activePopup on toggle-on after a closePopup() reset. createPopup()
  // does this for word-click flow; markPanelActive does it for the
  // voice/chat-only flow where there's no word card.
  function markPanelActive(panel) {
    if (panel) activePopup = panel;
  }

  function applyActiveModelToBar(container) {
    if (!container) return;
    const promptId = currentPromptIdSnapshot;
    const parsed = parseSyntheticModelId(currentModelId);
    const activeProvider = parsed?.provider ?? null;
    const activeApiModel = parsed?.apiModel ?? null;

    container.querySelectorAll('.ytvocab-model-btn').forEach((btn) => {
      // Voice buttons are independent — handled below.
      if (btn.dataset.voiceModelId) return;
      const apiModel = btn.dataset.apiModel;
      if (!apiModel) {
        // Old-shape buttons (legacy data-model-id) — gone after refactor,
        // but keep guard so a stale DOM doesn't throw.
        return;
      }
      // The "active model" is the apiModel of whatever row is currently
      // selected. Other rows' last-clicked api models stay highlighted too
      // — that's the per-row state (each row remembers
      // its own selection independently). Use rowApiModel snapshot below.
      const isActive = apiModel === activeApiModel && btn.dataset.provider === activeProvider;
      btn.classList.toggle('active', isActive);
      btn.classList.toggle('loading', isActive && isStreaming);
      btn.disabled = isStreaming && !isActive;
    });

    // Each row's "remembered" apiModel — used to mark the row's last-clicked
    // button even when another row holds the global active state. We read
    // session storage async; fire-and-forget to keep applyActiveModelToBar sync.
    ['openai','google','anthropic'].forEach(async (provider) => {
      const rowApi = await getRowApiModel(provider);
      if (!rowApi) return;
      container.querySelectorAll(`.ytvocab-model-btn[data-provider="${provider}"]`).forEach((btn) => {
        if (btn.classList.contains('active')) return; // already-globally-active row, leave as is
        const isRowSelected = btn.dataset.apiModel === rowApi;
        btn.classList.toggle('ytvocab-model-row-selected', isRowSelected);
      });
    });

    // Effort dropdowns: refresh contents and selection per row.
    container.querySelectorAll('.ytvocab-settings-effort-select').forEach((sel) => {
      const provider = sel.dataset.effortProvider;
      refreshEffortDropdown(sel, provider).catch(() => {});
    });
    // v1.5.141: Model dropdowns — same logic as effort dropdowns.
    container.querySelectorAll('.ytvocab-model-select').forEach((sel) => {
      const provider = sel.dataset.provider;
      refreshModelDropdown(sel, provider).catch(() => {});
    });
    // v1.5.147: единый text-model select (provider:apiModel) — set selected
    // option to active provider:apiModel + repaint active-effort dropdown.
    container.querySelectorAll('.ytvocab-settings-text-model-select').forEach((sel) => {
      if (parsed?.provider && parsed?.apiModel) {
        const val = parsed.provider + ':' + parsed.apiModel;
        if (sel.querySelector(`option[value="${CSS.escape(val)}"]`)) {
          sel.value = val;
        }
      }
    });
    container.querySelectorAll('.ytvocab-active-effort-select').forEach((sel) => {
      if (parsed?.provider) refreshEffortDropdown(sel, parsed.provider).catch(() => {});
    });

    // Voice / Realtime model selector — independent active state.
    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.local.get(['activeVoiceModelId', 'knobVoiceTranscriptionModel'], (res) => {
        const id = res.activeVoiceModelId;
        const activeVoiceId = (id && VOICE_MODEL_API[id]) ? id : DEFAULT_VOICE_MODEL_ID;
        // Legacy buttons (still in DOM if not yet swapped to selects)
        container.querySelectorAll('[data-voice-model-id]').forEach((btn) => {
          btn.classList.toggle('active', btn.dataset.voiceModelId === activeVoiceId);
        });
        // v1.5.144: new voice-model dropdown — set selected option to active.
        container.querySelectorAll('.ytvocab-settings-voice-model-select').forEach((sel) => {
          sel.value = activeVoiceId;
        });
        // v1.5.144: transcription select — sync to stored knob value and
        // enable/disable depending on provider (Gemini → disable).
        const provider = providerOfVoiceModelId(activeVoiceId);
        const transcStored = res.knobVoiceTranscriptionModel === 'gpt-4o-mini-transcribe-2025-12-15'
          ? 'gpt-4o-mini-transcribe' : (res.knobVoiceTranscriptionModel || 'gpt-4o-mini-transcribe');
        container.querySelectorAll('.ytvocab-settings-voice-transcription-select').forEach((sel) => {
          sel.value = transcStored;
          sel.disabled = provider !== 'openai';
        });
        // v1.5.144: pencil for OOB prompt — active only when transcription
        // is 'out_of_band' AND provider is openai.
        const oobActive = (provider === 'openai') && (transcStored === 'out_of_band');
        container.querySelectorAll('.ytvocab-settings-oob-prompt-edit').forEach((btn) => {
          btn.disabled = !oobActive;
        });
      });
    }
  }

  // Build/repaint the <option>s for one row's effort dropdown based on the
  // row's currently-selected apiModel. If no apiModel is selected yet, falls
  // back to the row's first apiModel for "what would be supported". Selected
  // value comes from row's stored effort, snapped to the supported set.
  async function refreshEffortDropdown(sel, provider) {
    if (!sel || !provider) return;
    const rowApiModel = (await getRowApiModel(provider)) || PROVIDER_API_MODELS[provider]?.[0];
    if (!rowApiModel) return;
    const supported = EFFORT_SUPPORT[rowApiModel] || [];
    const stored = await getApiModelEffort(rowApiModel);
    const desired = supported.includes(stored) ? stored : DEFAULT_EFFORT[rowApiModel];
    sel.innerHTML = '';
    for (const eff of supported) {
      const opt = document.createElement('option');
      opt.value = eff;
      opt.textContent = EFFORT_LABELS[eff] || eff;
      if (eff === desired) opt.selected = true;
      sel.appendChild(opt);
    }
    // Persist snapped value if it differs from stored (handles case: user
    // had a value that's no longer in supported — first Pro visit etc.).
    if (stored !== desired) await setApiModelEffort(rowApiModel, desired);
    // Disable the entire dropdown when there's only one option AND it's a
    // dummy "none" (haiku, nano) — visual hint that the row has no effort axis.
    if (supported.length === 1 && supported[0] === 'none') {
      sel.disabled = true;
    } else {
      sel.disabled = false;
    }
  }

  // v1.5.141: populate per-provider model dropdown. Lists every apiModel
  // in PROVIDER_API_MODELS[provider] with its human label, selects the
  // currently-active one (or row-remembered one) so the dropdown reflects
  // state at popover open time.
  async function refreshModelDropdown(sel, provider) {
    if (!sel || !provider) return;
    const list = PROVIDER_API_MODELS[provider] || [];
    if (!list.length) { sel.innerHTML = ''; return; }
    // Active apiModel for this row: row-remembered, else fall back to first.
    const rowApi = (await getRowApiModel(provider)) || list[0];
    sel.innerHTML = '';
    for (const apiModel of list) {
      const opt = document.createElement('option');
      opt.value = apiModel;
      opt.textContent = API_MODEL_LABEL[apiModel] || apiModel;
      if (apiModel === rowApi) opt.selected = true;
      sel.appendChild(opt);
    }
  }

  // 1.4.2: Delegated clicks from the new models bar (apiModel + effort
  // dropdown per row). Voice-model buttons share the .ytvocab-model-btn
  // surface but route through a separate listener below.
  function initModelsBar() {
    // v1.5.147: единый text-model select change — value 'provider:apiModel'.
    document.addEventListener('change', async (e) => {
      const sel = e.target.closest && e.target.closest('.ytvocab-settings-text-model-select');
      if (!sel) return;
      const val = sel.value;
      if (!val) return;
      const idx = val.indexOf(':');
      if (idx === -1) return;
      const provider = val.substring(0, idx);
      const apiModel = val.substring(idx + 1);
      if (isStreaming) return;
      const supported = EFFORT_SUPPORT[apiModel] || [];
      let effort = await getApiModelEffort(apiModel);
      if (!effort || !supported.includes(effort)) effort = DEFAULT_EFFORT[apiModel];
      await setRowApiModel(provider, apiModel);
      await setApiModelEffort(apiModel, effort);
      const synthId = buildSyntheticModelId(provider, apiModel, effort);
      await setActiveModelId(synthId).catch(() => {});
      currentModelId = synthId;
      lexLog('[lex] text-model-select change:', { provider, apiModel, effort, synthId });
      const card = sel.closest('.ytvocab-popup') || activePopup;
      if (card) applyActiveModelToBar(card);
      if (card) applyKnobsToPanel(card);
      refreshPanelChromeForSelection();
    });

    // v1.5.141: Model dropdown change — same effect as old apiModel button
    // click (pick row's apiModel, snap effort, set global active model).
    document.addEventListener('change', async (e) => {
      const sel = e.target.closest && e.target.closest('.ytvocab-model-select');
      if (!sel) return;
      const provider = sel.dataset.provider;
      const apiModel = sel.value;
      if (!provider || !apiModel) return;
      if (isStreaming) return;
      const supported = EFFORT_SUPPORT[apiModel] || [];
      let effort = await getApiModelEffort(apiModel);
      if (!effort || !supported.includes(effort)) effort = DEFAULT_EFFORT[apiModel];
      await setRowApiModel(provider, apiModel);
      await setApiModelEffort(apiModel, effort);
      const synthId = buildSyntheticModelId(provider, apiModel, effort);
      await setActiveModelId(synthId).catch(() => {});
      currentModelId = synthId;
      lexLog('[lex] model-select change:', { provider, apiModel, effort, synthId });
      const card = sel.closest('.ytvocab-popup') || activePopup;
      if (card) applyActiveModelToBar(card);
      if (card) applyKnobsToPanel(card);
      refreshPanelChromeForSelection();
    });

    // apiModel button click — picks the row's apiModel and snaps effort.
    document.addEventListener('click', async (e) => {
      const btn = e.target.closest && e.target.closest('.ytvocab-model-btn');
      if (!btn) return;
      if (btn.disabled) return;
      if (btn.classList.contains('ytvocab-model-voice')) return;
      if (btn.dataset.voiceModelId) return;
      // Old-shape buttons would have data-model-id; new ones have data-api-model.
      const apiModel = btn.dataset.apiModel;
      if (!apiModel) return;
      e.stopPropagation();
      if (isStreaming) return;
      const provider = btn.dataset.provider;
      if (!provider) return;

      // Restore THIS apiModel's last-used effort from its own persistent
      // slot. If nothing stored (first time the user picks this apiModel)
      // or the stored value is no longer in the supported set — fall back
      // to the apiModel's DEFAULT_EFFORT.
      const supported = EFFORT_SUPPORT[apiModel] || [];
      let effort = await getApiModelEffort(apiModel);
      if (!effort || !supported.includes(effort)) effort = DEFAULT_EFFORT[apiModel];
      await setRowApiModel(provider, apiModel);
      await setApiModelEffort(apiModel, effort);

      const synthId = buildSyntheticModelId(provider, apiModel, effort);
      await setActiveModelId(synthId).catch(() => {});
      currentModelId = synthId;
      lexLog('[lex] model-btn click:', { provider, apiModel, effort, synthId });
      // Use the closest popup container — activePopup is null until a word
      // card is opened, so click-handler can't rely on it for chrome paint.
      const card = btn.closest('.ytvocab-popup') || activePopup;
      if (card) applyActiveModelToBar(card);
      if (card) applyKnobsToPanel(card);
      refreshPanelChromeForSelection();
      // 1.5.10: model switch is fully silent — no network call here.
      // Active model persists; the next chat / word-click / voice will
      // carry the transcript inline if this provider's thread is empty
      // (lazy seeding in streamExplainWord / startSession).
    });

    // Effort dropdown change — updates the row's effort. If THIS row is the
    // currently-active provider, also re-runs the model request with the
    // new effort. Otherwise the new effort waits until the user picks an
    // apiModel from this row.
    document.addEventListener('change', async (e) => {
      const sel = e.target.closest && e.target.closest('.ytvocab-settings-effort-select');
      if (!sel) return;
      // v1.5.147: data-effort-provider="active" → resolve to current model's provider.
      let provider = sel.dataset.effortProvider;
      if (provider === 'active') {
        const parsed = parseSyntheticModelId(currentModelId);
        provider = parsed?.provider || null;
      }
      if (!provider) return;
      const newEffort = sel.value;
      // Pin this effort to the apiModel that currently owns this row.
      // If the row hasn't been touched yet, fall back to the first
      // apiModel of the provider so we still persist *something*
      // sensible.
      const targetApiModel = (await getRowApiModel(provider)) || PROVIDER_API_MODELS[provider]?.[0];
      if (targetApiModel) await setApiModelEffort(targetApiModel, newEffort);
      // If the currently-active model is from this same row — propagate.
      const parsed = parseSyntheticModelId(currentModelId);
      if (parsed?.provider !== provider) return;
      const apiModel = parsed.apiModel;
      const synthId = buildSyntheticModelId(provider, apiModel, newEffort);
      await setActiveModelId(synthId).catch(() => {});
      currentModelId = synthId;
      lexLog('[lex] effort change:', { provider, apiModel, newEffort, synthId });
      const card = sel.closest('.ytvocab-popup') || activePopup;
      if (card) applyActiveModelToBar(card);
      if (card) applyKnobsToPanel(card);
      refreshPanelChromeForSelection();
      // 1.5.10: silent effort switch — same lazy-seed flow as model click.
    });

    // v1.5.144: voice-model dropdown change — same effect as the old
    // voice-model button click.
    document.addEventListener('change', async (e) => {
      const sel = e.target.closest && e.target.closest('.ytvocab-settings-voice-model-select');
      if (!sel) return;
      if (sessionActive || sessionConnecting) return;
      const id = sel.value;
      if (!id || !VOICE_MODEL_API[id]) return;
      if (typeof chrome === 'undefined' || !chrome.storage) return;
      await new Promise(r => chrome.storage.local.set({ activeVoiceModelId: id }, r));
      const card = sel.closest('.ytvocab-popup') || activePopup;
      if (card) {
        applyActiveModelToBar(card);
        applyKnobsToPanel(card);
        refreshVoiceOptions(card).catch(() => {});
      }
      lexLog('[lex] voice-model-select change:', id);
    });

    // v1.5.144: voice-name dropdown change — write to voiceNamesByProvider
    // for the active provider.
    document.addEventListener('change', async (e) => {
      const sel = e.target.closest && e.target.closest('.ytvocab-settings-voice-name-select');
      if (!sel) return;
      const provider = await getActiveVoiceProvider();
      await setVoiceNameForProvider(provider, sel.value);
      const card = sel.closest('.ytvocab-popup') || activePopup;
      if (card) applyKnobsToPanel(card);
      lexLog('[lex] voice-name-select change:', provider, sel.value);
    });

    // v1.5.146: chat-prompt dropdown change — set activeChatPromptId.
    document.addEventListener('change', (e) => {
      const sel = e.target.closest && e.target.closest('.ytvocab-settings-chat-prompt-select');
      if (!sel) return;
      const id = sel.value;
      if (!id || !CHAT_PROMPT_IDS.includes(id)) return;
      if (typeof chrome === 'undefined' || !chrome.storage) return;
      chrome.storage.local.set({ activeChatPromptId: id }, () => {
        const card = sel.closest('.ytvocab-popup') || activePopup;
        if (card) applyActivePromptToBar(card);
        lexLog('[lex] chat-prompt-select change:', id);
      });
    });

    // v1.5.151: wordclick-prompt dropdown change — set activeWordClickPromptId.
    document.addEventListener('change', (e) => {
      const sel = e.target.closest && e.target.closest('.ytvocab-settings-wordclick-prompt-select');
      if (!sel) return;
      const id = sel.value;
      if (!id || !WORD_CLICK_PROMPT_IDS.includes(id)) return;
      if (typeof chrome === 'undefined' || !chrome.storage) return;
      chrome.storage.local.set({ activeWordClickPromptId: id }, () => {
        const card = sel.closest('.ytvocab-popup') || activePopup;
        if (card) applyActivePromptToBar(card);
        lexLog('[lex] wordclick-prompt-select change:', id);
      });
    });

    // v1.5.146: voice-prompt dropdown change — set activeVoicePromptId.
    document.addEventListener('change', (e) => {
      const sel = e.target.closest && e.target.closest('.ytvocab-settings-voice-prompt-select');
      if (!sel) return;
      if (sessionActive || sessionConnecting) return;
      const id = sel.value;
      if (!id || !VOICE_PROMPT_IDS.includes(id)) return;
      if (typeof chrome === 'undefined' || !chrome.storage) return;
      chrome.storage.local.set({ activeVoicePromptId: id }, () => {
        const card = sel.closest('.ytvocab-popup') || activePopup;
        if (card) applyActivePromptToBar(card);
        lexLog('[lex] voice-prompt-select change:', id);
      });
    });

    // v1.5.145/.148/.150: ⚙ — показывает/скрывает knobs-grid как floating
    // popup поверх popover'а (position: absolute, не сдвигает контент).
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.ytvocab-settings-voice-settings-toggle');
      if (!btn) {
        // Click outside any settings toggle — close any open popup.
        const openGrid = document.querySelector('.ytvocab-settings-knobs-grid.is-popup-open');
        if (openGrid && !e.target.closest('.ytvocab-settings-knobs-grid')) {
          openGrid.classList.remove('is-popup-open');
          openGrid.hidden = true;
        }
        return;
      }
      e.stopPropagation();
      const group = btn.closest('.ytvocab-settings-group-voice, .ytvocab-settings-group-text, .ytvocab-settings-group-pron');
      if (!group) return;
      const grid = group.querySelector('.ytvocab-settings-knobs-grid');
      if (!grid) return;
      // Close any other open popup first.
      document.querySelectorAll('.ytvocab-settings-knobs-grid.is-popup-open').forEach((g) => {
        if (g !== grid) { g.classList.remove('is-popup-open'); g.hidden = true; }
      });
      const isOpen = grid.classList.contains('is-popup-open');
      if (isOpen) {
        grid.classList.remove('is-popup-open');
        grid.hidden = true;
      } else {
        grid.hidden = false;
        grid.classList.add('is-popup-open');
        // v1.5.157: position: fixed — координаты viewport, не родителя.
        // Раньше absolute обрезался если popover имел overflow:auto и popup
        // выходил за его нижний край (pron-grid внизу popover'а это ловил).
        const r = btn.getBoundingClientRect();
        grid.style.position = 'fixed';
        grid.style.top = (r.bottom + 4) + 'px';
        grid.style.right = (window.innerWidth - r.right) + 'px';
        grid.style.left = 'auto';
      }
    });

    // v1.5.144: ✏️ next to transcription dropdown — opens editor on the
    // transcription2 (Custom) slot so the user can write their OOB prompt.
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.ytvocab-settings-oob-prompt-edit');
      if (!btn || btn.disabled) return;
      e.stopPropagation();
      e.stopImmediatePropagation();
      const card = btn.closest('.ytvocab-popup');
      if (!card) return;
      // Pre-select the Custom transcription slot then open editor.
      if (typeof chrome !== 'undefined' && chrome.storage) {
        chrome.storage.local.set({ activeTranscriptionPromptId: 'transcription2' }, () => {
          // Reuse existing editor open path via .ytvocab-settings-prompt-edit click.
          const ed = card.querySelector('.ytvocab-settings-prompt-edit');
          if (ed && ed !== btn) ed.click();
        });
      }
    });

    // Voice / Realtime model selector. No auto-trigger — the choice is
    // applied at the next startSession via session.update.session.model.
    // Locked while a session is live.
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('[data-voice-model-id]');
      if (!btn) return;
      if (btn.disabled) return;
      if (sessionActive || sessionConnecting) return;
      e.stopPropagation();
      const id = btn.dataset.voiceModelId;
      if (!id || !VOICE_MODEL_API[id]) return;
      if (typeof chrome === 'undefined' || !chrome.storage) return;
      chrome.storage.local.set({ activeVoiceModelId: id }, () => {
        const card = btn.closest('.ytvocab-popup');
        if (card) applyActiveModelToBar(card);
        // Voice provider changed → re-render the voice-name dropdown
        // (OpenAI 10 voices vs Gemini 30) and toggle speed-knob capability.
        if (card) applyKnobsToPanel(card);
      });
    });
  }

  async function triggerModelRequest(modelId) {
    if (!currentPopupWord || !activePopup) return;
    if (isStreaming) return;
    // Reset card body and footer for both cache-hit and miss paths.
    const body = activePopup.querySelector('.ytvocab-chat-history');
    if (body) {
      body.innerHTML = '';
      body.classList.remove('ytvocab-popup-error');
      body.style.whiteSpace = 'pre-wrap';
    }
    currentModelId = modelId;

    // triggerModelRequest is only used for the word-flow (re-explain on
    // model switch / on prompt switch). Switching models from chat-mode
    // is intentionally treated as "go back to word-explain on the new
    // model" — known limitation, full continuity comes in a later step.
    const promptId = await getActiveChatPromptId();
    currentPromptIdSnapshot = promptId;
    const cacheKey = `${modelId}::${promptId}`;
    if (responseCache.has(cacheKey)) {
      // Cache hit — instantly replay the stored conversation as bubbles, no
      // network call, no telemetry record. Restore the system-prompt snapshot
      // from the entry so chat follow-ups (Etap 4c) continue with the same
      // system the original turn ran under.
      const cached = responseCache.get(cacheKey);
      const lastAssistant = renderChatHistory(body, cached.messages || []);
      // For streamedText / currentAssistantBubble we point at the LAST
      // assistant in the cached history — that's the one a follow-up would
      // semantically continue from. Etap 4c uses these in the input flow.
      const lastAssistantMsg = (cached.messages || []).slice().reverse().find((m) => m.role === 'assistant');
      streamedText = lastAssistantMsg?.content || '';
      currentAssistantBubble = lastAssistant;
      lastSeenActualModel = cached.actualModel || null;
      currentSystemPromptSnapshot = cached.systemPromptSnapshot || '';
      isStreaming = false;
      if (cached.error) {
        // Append a small error bubble at the end so the user sees that the
        // last attempt failed — the streamed bubble (with partial text)
        // already sits above it from renderChatHistory.
        showPopupError(cached.error);
      }
      lastModelByPrompt.set(promptId, modelId);
      applyActiveModelToBar(activePopup);
      // Cached conversation has at least one assistant turn → input is
      // ready for follow-ups.
      const hasAssistant = (cached.messages || []).some((m) => m.role === 'assistant');
      if (hasAssistant) unlockChatInput();
      else lockChatInput();
      return;
    }

    // Cache miss — fresh word-explain request. systemPromptSnapshot stays
    // empty for word-flow (background owns the chat-prompt read +
    // optional placeholder substitution). STREAM_DONE will record an
    // empty snapshot in the cache entry; that's intentional — chat
    // follow-ups overwrite it.
    currentSystemPromptSnapshot = '';
    streamedText = '';
    lastSeenResponseId = null;
    currentRequestId++;
    isStreaming = true;
    applyActiveModelToBar(activePopup);
    if (body) body.innerHTML = '';
    lockChatInput();
    beginAssistantBubble();
    const knobs = await getChatKnobs();
    chrome.runtime.sendMessage({
      type: 'EXPLAIN_WORD',
      word: currentPopupWord,
      context: currentPopupContext,
      videoTitle: currentPopupVideoTitle,
      videoUrl: currentPopupVideoUrl,
      modelId,
      requestId: currentRequestId,
      clickId: currentClickId,
      knobs,
    });
  }

  // --- Close popup on click outside ---
  //
  // Escape here is gone (2026-09-24). It called closePopup() unconditionally —
  // a leftover of the word card, which Escape used to close. Once the card
  // became the persistent chat panel (activePopup = the video chat), «close»
  // meant «clear»: Escape blanked the whole video chat feed and the text typed
  // in its composer, on /watch and Shorts, with nothing open (the handler
  // checked neither focus nor whether the chat was on screen). The server
  // copy was intact, so a reload brought it back. The
  // click branch below got its guards in v1.70.3; the Escape branch never did.
  // Escape in a Lex window now closes only what is open on top — a menu
  // (model-picker-dropdown.js takeEscapeForMenu) or the settings window
  // (settings-popover.js attachController) — and otherwise does nothing.
  function initPopupDismiss() {
    document.addEventListener('click', (e) => {
      if (!activePopup) return;
      if (activePopup.contains(e.target)) return;
      if (e.target.classList && e.target.classList.contains('vocab-word')) return;
      // Persistent panel (Shorts left panel) stays open until user explicitly
      // closes it — never auto-dismiss on outside clicks.
      if (activePopup.dataset.persistent === '1') return;
      // v1.68.1 ROOT FIX: factory-built surfaces (word-chat / tutor / standalone,
      // class 'ytvocab-chat-surface') own their close via the × button and must
      // NOT be auto-dismissed by this LEGACY handler. A voice session enrolls the
      // surface as `activePopup` (markPanelActive in the LexVoice onConnecting
      // callback), and closePopup() then wipes activePopup's `.ytvocab-chat-
      // history` with a bare innerHTML='' (no spacer) — so ANY outside click
      // during a word-popup voice session blanked the popup and lost the whole
      // discussion. Regression from the wave-3 modularization: the word popup was
      // moved onto the shared chat factory (v1.6.0), which stamps the shared
      // 'ytvocab-explain-panel' class and lets legacy activePopup/closePopup grab
      // it. The main chat is unaffected (its persistent='1' bails one line up).
      if (activePopup.classList && activePopup.classList.contains('ytvocab-chat-surface')) return;
      closePopup();
    }, true);
  }

  // ── Касание слова (public.word_taps) ──────────────────────────────────────
  //
  // Одна отправка на все кнопки, которые «трогают» слово: Play при наведении в
  // субтитрах и динамик над выделением (action 'speak'), лексический попап
  // (action 'explain'). Здесь ТОЛЬКО отправка — нормализация слова, счёт слов,
  // адрес страницы, чат и версия расширения собираются в фоне (background.js
  // recordWordTap), чтобы у всех поверхностей это считалось одинаково.
  //
  // Зовётся из трёх файлов, а живёт здесь, потому что shared.js есть в ОБОИХ
  // наборах — content_scripts манифеста (YouTube) и STANDALONE_CHAT_DEPS
  // (панель на произвольной странице). Ошибку не поднимаем и ответа не ждём:
  // потерянная запись касания не стоит сломанной озвучки.
  //
  // Повторное нажатие на то же слово шлётся как отдельное касание намеренно
  // (решение владельца 2026-08-15): «переслушал» — самостоятельный факт, а не
  // дребезг. Гасим только настоящий дребезг — два события на одном и том же
  // тексте в пределах WORD_TAP_DEBOUNCE_MS (двойной клик по кнопке).
  const WORD_TAP_DEBOUNCE_MS = 600;
  let lastWordTapKey = '';
  let lastWordTapAt = 0;

  function reportWordTap({ action, source, zone, text, context, videoPosSec } = {}) {
    try {
      const raw = (text == null ? '' : String(text)).trim();
      if (!raw || !action || !source) return;
      const key = `${action}|${source}|${raw}`;
      const now = Date.now();
      if (key === lastWordTapKey && (now - lastWordTapAt) < WORD_TAP_DEBOUNCE_MS) return;
      lastWordTapKey = key;
      lastWordTapAt = now;
      const pos = Number(videoPosSec);
      chrome.runtime.sendMessage({
        type: 'LEX_WORD_TAP',
        action,
        source,
        zone: zone || null,
        text: raw,
        context: context ? String(context) : null,
        videoPosSec: Number.isFinite(pos) ? pos : null,
      }, () => { void chrome.runtime.lastError; });
    } catch (_) { /* фон спит / контекст осиротел — касание не критично */ }
  }

  return {
    setTag,
    // Касание слова: послушал (динамик, Play) или спросил разбор. Одна точка
    // отправки на три кнопки; строку собирает и пишет фон.
    reportWordTap,
    setSubtitles,
    getSubtitles,
    escapeHtml,
    closePopup,
    createPopup,
    // Shared service-pill builder (Subtitle-processing style). Exposed so the
    // per-surface 'lex:voice-connected' listeners can render the "Голосовая
    // связь · model · N.N" pill in their own stream.
    createServicePillElement,
    // Служебные записи беседы для ленты, перерисованной с сервера
    // (chat-surface.js renderStoredTurns, расходы — list_chat_charges).
    servicePillElementsForReplay,
    // Строка под сообщением ленты — одна на ответ учителя и на блок «Subtitles».
    paintMessageRow,
    // Блок «Subtitles» с вариантами: что сказал сервер, что стоит сейчас,
    // пересборка кнопкой началась / закончилась (content.js).
    noteSubsVariants,
    subsBaseMeta,
    subsRunMeta,
    noteSubsRedoStart,
    noteSubsRedoEnd,
    // «Новый чат» на ролике — блок наверх пустой ленты нового урока; и память
    // о прогонах прошлого человека — стереть (боковая панель).
    placeVideoSubsBlock,
    forgetSubsMemory,

    // Единый чип времени — рисует любую строку «часть, часть = итог» (см.
    // определение выше). Экспортирован, чтобы chat-surface.js мог собирать им
    // чип обычного чата (buildTimingPillNode) тем же самым способом.
    renderTimingChip,
    buildCostTipContent,
    pricePill,
    voiceAnswerTimingNode,
    setVideoIdProvider,
    // Multi-lesson per video: active-lesson key provider + lazy mint hook
    // (content.js bootstrap). Thread-writing paths follow the lesson key;
    // video-scoped lookups stay on setVideoIdProvider's bare id.
    setThreadKeyProvider,
    setEnsureThreadKeyHook,
    // Ключ беседы маленького окна Lex — для живых служебных плашек в нём.
    setFloatThreadKeyProvider,
    setTranscriptCuesProvider,
    setTranscriptSeedAsyncProvider,
    currentTranscriptSeedTextAsync,
    // Wave 3 / 3.2: lazy transcript seeder, exposed so LexChatSurface
    // instances can mirror sendChatMessage's pre-flight seeding (it was
    // already a no-op when the per-video thread had turns). Without this,
    // a brand-new video opened in the lab fires its first model call with
    // no transcript in scope — the model answers "ты не прикрепил видео".
    // Read-time transcript seed text (current video's raw cues → "[Video
    // transcript]\n…", or null). Used by chat-surface getLocalVoiceHistory to
    // synthesize the seed on the fly when the thread carries none — without
    // persisting anything (keeps syncedUpTo / cloud-sync / the cutoff baseline
    // untouched). This is what guarantees voice-first sessions still get context.
    currentTranscriptSeedText,
    // Лента для модели: весь тред, ровно один сид впереди. Отсечки по времени
    // здесь БОЛЬШЕ НЕТ (снята 2026-08-14) — если ищешь, чем ограничить объём,
    // ограничителя нет и он не предполагается: границу назначает окно модели.
    // Зовётся из chat-surface.js в двух точках чтения контекста (текст + голос).
    chatVisibleTurns,
    isTranscriptSeedTurn,
    isContextSeedTurn,
    isPageSeedTurn,
    resetSelectedModel,
    initActiveModelOnMount,
    markPanelActive,
    stopAllVoice,
    // Wave 3 / 3.3: read-only predicate so external surfaces (lab in
    // chat-surface.js, future word-click popup) can disable their voice
    // buttons while the main chat's voice session is live — the physical
    // mic + audio-out can carry only one session per tab.
    isVoiceActive: () => {
      // After the 3.4 flip the main-chat voice session lives on a
      // LexChatSurface instance, not on these shared.js globals. Probe
      // window.__lexShortsSurface (set in createExplainPanelHidden) so
      // the lab's voice-lock still sees the main chat. Pre-flip the
      // global still covers the legacy OpenAI session.
      if (sessionActive) return true;
      try {
        const s = window.__lexShortsSurface;
        if (s && typeof s.isVoiceActive === 'function' && s.isVoiceActive()) return true;
      } catch (_) {}
      return false;
    },
    getActivePopup,
    appendToPopupBody,
    finalizePopup,
    showPopupError,
    stripPunctuation,
    rangeCoversEl,
    // Read-only gate for the word-driven surfaces (word-popup.js checks it
    // before opening). The click handler that used to live here is gone: word
    // clicks are a SELECTION now (lex-word-pick.js + the subtitles adapter in
    // content.js), and nothing had called this legacy entry point for releases.
    isLexEnabled: () => isEnabled,
    // v1.12.0 / Этап 3: pass-through API удалён. Главный chat и word-
    // chat запускают свой LexVoice handle через chat-surface.js (helper
    // _ensureLocalVoiceHandle). Шиг setPendingVoiceInstructions /
    // setActiveVoiceNoPersistentThread больше не expose'ятся.
    // Etap 1 (LexVoice module): API-key readers exposed для voice/ модуля.
    // shared.js остаётся the canonical key source (storage + fallback).
    getOpenAIKey,
    // Этап 2 (main chat → LexVoice): pill + state-class helpers exposed
    // so the factory's main-chat voice handle callbacks can drive the
    // mode pill and the .ytvocab-chat-{voice,ptt}-{connecting,active}
    // classes on activePopup. Все эти функции уже существуют в shared.js
    // (singleton path использовал их inline) — экспорт без правки логики.
    showModePill,
    hideModePill,
    setModePillConnecting,
    setConnectingClass,
    setActiveClass,
    setVoicePromptButtonsDisabled,
    setVoiceModelButtonsDisabled,
    // v1.11.0: pill action button SVG swapper — surface main-voice handle
    // calls this on onPttStateChange to flip between "send" (ready) and
    // "stop" (speaking).
    setPttButtonState,
    // Voice instructions resolver — фабрика подсовывает в LexVoice
    // config.instructionsProvider, чтобы main chat использовал ту же
    // voicePrompts text + VOICE_INSTRUCTION_SUFFIX логику (suffix
    // добавит instruction-builder в voice/ модуле).
    getActiveVoiceInstructions,
    initStreamListener,
    initPopupDismiss,
    initPromptBar,
    initPromptEditor,
    applyActivePromptToBar,
    initModelsBar,
    applyActiveModelToBar,
    initKnobsBar,
    applyKnobsToPanel,
    initChatInputBar,
    notifyVideoChange,
    // v1.5.101: pronunciation tutor primitives
    fetchTutorEtalonBlob,
    fetchTutorEtalonBlobOpenAIRealtime,
    fetchTutorEtalonBlobGoogleTts,
    fetchTutorEtalonBlobOpenAITts,
    streamEtalonGoogleLive,
    streamEtalonElevenLabs,
    speakEtalonViaSystem,
    systemVoiceAvailability,
    // Exported for the settings picker (chat-surface.js initSpeechSettings):
    // one definition of "this voice comes from Chrome, not the OS", shared by
    // the list you can choose from and the speaker that honours the choice.
    isGoogleVoice,
    // Exported so chat-surface.js can refuse in the same shape (its own copy of
    // the Gemini fallback key was nulled too).
    clientKeyRemoved,
    getSpeechEngine,
    setSpeechEngine,
    openTutorRealtimeSession,
    openTutorGeminiLiveSession,
    // v1.5.X+ mini-chat — bubble primitives reused by the pron mini-chat
    // surface. Pure helpers, no activePopup coupling. Safe to call with
    // any DOM-mounted bubble.
    createChatBubble,
    setBubbleContent,
    setBubbleMarkdown,
    applyModelByline,
    applyTimingPill,
    applyCostPill,
    // ONE intake for the price of any paid action (see COST_ACTIONS above).
    // Exported so content.js / the chat factory / any future surface can report
    // a price with a single call instead of inventing a message type and a
    // receiver — the omission that left dictation and in-session transcription
    // debiting the balance while showing nothing.
    receiveCost,
    // Серверные числа плашки обработки субтитров (PREPROCESS_TIMING) — тот же
    // вход, что у приёмника сообщений воркера; нужен чату у видео в боковой
    // панели, куда вкладка пересылает эти сообщения (content.js).
    noteEarlyPreprocessTiming,
    // The small window's audio purchase: its cost line at the worker's answer.
    flushPendingAsrPill,
    // Первое предложение прогона нарисовано на экране. Зовёт content.js —
    // это второе из двух условий, по которым плашка обработки субтитров
    // встаёт в ленту (первое — серверные числа, см. PREPROCESS_TIMING).
    noteRunFirstRender,
    // Числа прогона и «нажал → первое предложение»: вкладка кладёт их и в свою
    // страницу, и в боковую панель (content.js publishRunTiming).
    noteRunTiming,
    noteRealMs,
    // Очищен весь длинный ролик — плашка очистки показывает итог одной суммой.
    notePreprocessGroupDone,
    // Single source of truth for cost formatting ($X.XX rounded) — the
    // LexChatSurface factory uses this so answer / card cost pills match the
    // running total, preprocess pill and word-popup exactly.
    formatCost,
    // Отказ по деньгам (402) — общий блок «Пополните…» + кнопка и общий
    // распознаватель маркера. Их зовут chat-surface.js (пузырь чата, заметка
    // голоса) и content.js (плашки в панели субтитров), чтобы во всех местах
    // был ОДИН текст и один способ попасть на оплату.
    createBillingGateElement,
    isBillingGateError,
    // Подсказка к итогу беседы (строки из LexChatMoney.breakdown).
    renderCostBreakdown,
    markChatMoneyDirty,
    // Block 3: balance pill — repurpose the running-total pill to show remaining
    // account balance (dollars) instead of session spend. content.js feeds it
    // from LEX_ACCOUNT_STATE after each response.
    setBalanceUsd,
    getBalanceUsd,
  };
})();
window.__lexSharedInjected = true;
