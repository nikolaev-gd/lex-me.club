// webchat/wc-backend.js — what background.js is to the extension.
//
// It answers the interface's questions and pushes the token stream back. On
// this surface both happen in the same document, so there is no worker to fall
// asleep, no port to close and no Blob turning into {} on the way across. The
// one thing the extension gets for free and this does not: close the tab and
// the answer stops. The account is still charged for what the provider already
// produced, which is why a partial answer is kept rather than discarded.
//
// ── The message contract ─────────────────────────────────────────────────────
// Asked (WcBus.call):
//   WC_ACCOUNT_STATE      → {signedIn, email, balanceUsd, status}
//   WC_LIST_CONVERSATIONS {cursor?} → {ok, items:[{id, kind, title, titlePending,
//                            attachmentUrl, updatedAt, turnCount}], cursor, done}
//   WC_FILL_TITLES        {items} → {ok}   (просит сервер назвать безымянные)
//   WC_LOAD_CONVERSATION  {id} → {ok, turns:[{role, text, uid, images}]}
//   WC_RENAME_CONVERSATION{id, title} → {ok}
//   WC_DELETE_CONVERSATION{id} → {ok}
//   WC_LIST_ARCHIVED      → {ok, items}   the archived conversations (chat_archive.sql), the items of WC_LIST_CONVERSATIONS
//   WC_CHAT_ACT           {id, act} → {ok}   pin, unpin, read, unread, archive, unarchive, mute, unmute (the menu of a chat, В7.33)
//   WC_SEND               {requestId, conversationId, text, images} → {ok, conversationId}
//   WC_STOP               {requestId, seenChars, answerUid} → {ok}
//   WC_MODELS             → {items, activeId}
//   WC_TOPUP / WC_SIGN_OUT → {ok}
//
// Pushed (WcBus.broadcast). The STREAM_* names are NOT ours to choose: they are
// what lex-teacher-core.js emits, and the core is shared with the extension
// byte for byte.
//   STREAM_CHUNK {requestId, text, _debug_model?}
//   STREAM_DONE  {requestId, inputTokens, outputTokens, inputCost, outputCost, …}
//   STREAM_ERROR {requestId, error}
//   WC_BALANCE_CHANGED / WC_CONVERSATIONS_CHANGED / WC_TITLES_FILLED
(function (global) {
  'use strict';

  const TAG = '[wc]';
  const A = global.LexWebAuth;
  // A failure kept quiet here so that the page goes on tells its place (lex-busy.js, «A failure leaves a trace»).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault(place, err, code); };
  // The red line under a question to Lex is a row of the base too: the status of the refusal or the kind of the end, never its
  // words. An end with no word on its status came before the request: no model, no pass. The person's own Stop is not here.
  const notAnswered = (msg, code) => fault('send: the question to Lex not answered',
    { name: msg.timeout ? 'TimeoutError' : 'Error', status: msg.httpStatus, message: msg.error },
    code || ('httpStatus' in msg ? '' : 'before_the_request'));

  // The core's session helpers require a NUMBER as the stream target
  // (resolveCallSessionId returns null for anything else, and llm-proxy then
  // refuses the call as 'no_session'). There is one conversation open per page,
  // so one id is enough — and keeping it a number keeps the core untouched.
  const CONNECTION_ID = 1;

  // The settings bucket. The same one the extension's main chat uses: one
  // account must not answer with a different model depending on which surface
  // it was asked from.
  const SCOPE = 'shorts-main';

  // ── Wiring the teacher ────────────────────────────────────────────────────
  const inflightStreams = new Map();
  const lastClickByTab = new Map();
  let wordClickSeq = 0;

  // The conversation the page is currently talking in. Held here rather than in
  // the interface because the core asks for it through a callback, at a moment
  // the interface is not on the stack.
  let sessionId = null;
  let sessionInFlight = null;
  // The session of each chat opened here (WC_LOAD_CONVERSATION): a turn to a chat that is not the open one takes its own.
  const sessionOfChat = new Map();

  function ensureSession() {
    if (sessionId != null) return Promise.resolve(sessionId);
    if (!sessionInFlight) {
      sessionInFlight = WcHistory.createSession()
        .then((id) => { sessionId = id; return id; })
        .finally(() => { sessionInFlight = null; });
    }
    return sessionInFlight;
  }

  // Requests the reader stopped on purpose.
  //
  // WHY THIS EXISTS. Stopping aborts the fetch, and the core cannot tell an
  // abort the reader asked for from a connection that died: it turns both into
  // STREAM_ERROR carrying whatever the platform said. So pressing "stop" put a
  // red bubble reading "BodyStreamBuffer was aborted" under a perfectly good
  // half-answer — the product reporting a crash for something the reader chose.
  //
  // The intent is known HERE, one line before the abort, and nowhere else. So
  // it is recorded here and the outgoing failure is translated back into a
  // normal ending on the way out.
  const stoppedByUser = new Set();
  // Ходы, которые ведёт сервер: requestId → номер операции. Нужен «стопу»: он
  // сообщает серверу, сколько знаков ответа человек успел увидеть, а адресуется
  // это номером операции. Запись живёт ровно от заголовка ответа до конца хода.
  const serverOps = new Map();
  // Stop by the number of the press (LexTurnId.stopOp): the number this page minted for the request, and what the
  // answer's header said of it (true — the server leads it, false — it does not; no entry — not come yet).
  const pressOps = new Map();
  const ledOf = new Map();
  // Requests sent to wait behind an answer (m.queue): a refusal «turn_running» is never theirs to resend.
  const queuedSends = new Set();
  // Turns with a number of operation, by request: the number, the chat and what of the answer
  // came. After a break the page asks the server what became of the message (followAfterBreak).
  const turnFates = new Map();

  const core = LexTeacherCore.create({
    TAG,
    // No translation layer on this surface yet: the core only calls LXT for a
    // handful of error strings, and they are shown as-is.
    LXT: (key) => key,
    // The stream goes straight into the page — with one translation on the way.
    emit: (_target, msg) => {
      // A request that ended before the core registered it leaves no mark of an early Stop behind.
      if (msg && (msg.type === 'STREAM_DONE' || msg.type === 'STREAM_ERROR')) {
        const e = inflightStreams.get(msg.requestId);
        if (e && e.stopBeforeStart) inflightStreams.delete(msg.requestId);
      }
      if (msg && msg.type === 'STREAM_ERROR' && stoppedByUser.has(msg.requestId)) {
        stoppedByUser.delete(msg.requestId);
        // Everything that had arrived stays on screen: the provider produced
        // those tokens and the account was billed for them either way (the
        // server does not propagate the abort — it reads the answer to the end
        // and charges the real total).
        WcBus.broadcast({ type: 'STREAM_DONE', requestId: msg.requestId, stopped: true });
        return;
      }
      // Stopped a moment ago, the record of it just leaving the page: what still comes is not seen.
      if (msg && msg.type === 'STREAM_CHUNK' && stoppedByUser.has(msg.requestId)) return;
      const fate = msg && turnFates.get(msg.requestId);
      if (fate && msg.type === 'STREAM_CHUNK' && msg.text) fate.text += msg.text;
      // Lex already answers in this chat (409 turn_running, chat_queue.sql): nothing was taken — the page sends it again
      // to wait behind that answer (wc-app.js onBusy). A message sent to wait is never refused so.
      if (msg && msg.type === 'STREAM_ERROR' && /turn_running/.test(String(msg.error || '')) && !queuedSends.has(msg.requestId)) {
        turnFates.delete(msg.requestId);
        WcBus.broadcast({ type: 'STREAM_BUSY', requestId: msg.requestId, opId: pressOps.get(msg.requestId) || null });
        pressOps.delete(msg.requestId);
        return;
      }
      // A break is no refusal: the server writes the answer to its end on its own. Its word on the
      // message decides the end of this turn, not the broken connection.
      if (fate && msg.type === 'STREAM_ERROR' && isBreak(msg)) {
        followAfterBreak(msg.requestId, msg).catch((err) => {
          console.warn(TAG, 'after a break:', err && err.message);
          fault('answer: followed after a break', err);
          turnFates.delete(msg.requestId);
          WcBus.broadcast(msg);
        });
        return;
      }
      if (msg && (msg.type === 'STREAM_DONE' || msg.type === 'STREAM_ERROR')) {
        if (msg.type === 'STREAM_ERROR') notAnswered(msg);
        // The answer ended here: a reading of the chat made a moment before its end does not draw it as going on.
        if (msg.type === 'STREAM_DONE' && global.LexStop) global.LexStop.turns.end(serverOps.get(msg.requestId) || pressOps.get(msg.requestId));
        stoppedByUser.delete(msg.requestId);
        turnFates.delete(msg.requestId);
        queuedSends.delete(msg.requestId);
      }
      // A message that waits on the server behind the answer: its request is over, there is no answer to follow.
      if (msg && msg.type === 'STREAM_QUEUED') { turnFates.delete(msg.requestId); pressOps.delete(msg.requestId); queuedSends.delete(msg.requestId); }
      // The turn read the messages sent meanwhile: the chat on the server has them, the memory of the context does not.
      if (msg && msg.type === 'STREAM_TOOK') {
        openId = null;
        // The words from now on are a new answer (its own row): a fate after a break compares with these only.
        const took = turnFates.get(msg.requestId);
        if (took) took.text = '';
      }
      WcBus.broadcast(msg);
    },
    // Nothing to keep alive: a page is not evicted mid-answer the way an MV3
    // worker is.
    keepAlive: () => {},
    hasSecrets: () => true,
    inflightStreams,
    lastClickByTab,
    // Provider keys are NOT in this bundle and must never be. Every text call
    // goes through llm-proxy, so these are never read; if a future change
    // routed around the proxy the provider would answer 401 — loud, and far
    // better than shipping live keys to a public page.
    ANTHROPIC_API_KEY: '',
    GOOGLE_API_KEY: '',
    DEFAULT_API_KEY: '',
    getApiKey: () => Promise.resolve(''),
    lexSbUrl: () => A.supabaseUrl(),
    lexAnonKey: () => A.anonKey(),
    OPENAI_URL: 'https://api.openai.com/v1/chat/completions',
    OPENAI_RESPONSES_URL: 'https://api.openai.com/v1/responses',
    OPENAI_CONVERSATIONS_URL: 'https://api.openai.com/v1/conversations',
    ANTHROPIC_URL: 'https://api.anthropic.com/v1/messages',
    GOOGLE_URL_TMPL: 'https://generativelanguage.googleapis.com/v1beta/models/',
    GOOGLE_INTERACTIONS_URL: 'https://generativelanguage.googleapis.com/v1beta/interactions',
    MODEL_REGISTRY: global.LexModelRegistry.modelRegistry,
    authValidToken: () => A.validToken(),
    getActiveChatPrompt: async () => {
      // The text lives in the server prompt catalogue and is injected by
      // llm-proxy; the local cell only holds the slot pointer. Same read the
      // worker does, so both surfaces name the same slot.
      const r = await WcStore.get(['chatPrompts', 'activeChatPromptId']);
      const id = r.activeChatPromptId || 'chatB1';
      const cell = r.chatPrompts || {};
      return { id, promptId: id, text: (cell[id] && cell[id].text) || '' };
    },
    upsertPrompt: async () => null,
    // Word-click telemetry is an IndexedDB store in the worker that nothing on
    // this surface reads. The id still has to be unique and non-null: it ties a
    // bubble to its answer.
    addWordClick: async () => (++wordClickSeq),
    updateWordClick: async () => {},
    // public.calls is the extension's own analytics. MONEY IS UNAFFECTED — the
    // debit happens inside llm-proxy, not here — only the analytics row is
    // missing. Listed as an open tail rather than faked.
    recordAnyCall: async () => null,
    logTextCallRequest: () => null,
    logTextCallResponse: () => {},
    // Переписать тело запроса в местном журнале вызовов — журнал только у
    // расширения (logTextCallRequest выше здесь пустой, писать некуда). Ядро
    // учителя требует эту функцию с 2026-09-20 (48cf5280): без неё
    // LexTeacherCore.create бросал ошибку, и страница не запускалась вовсе
    // («Could not start: WcBackend is not defined») — lex-me.club/app и
    // программа для Мака стояли с выкладки 2026-09-20 20:24.
    replaceTextCallRequestBody: () => {},
    buildIoResponse: () => null,
    extractEffectiveCallParams: () => ({}),
    lexNotifyBalanceMaybeChanged: () => {
      // The debit commits in the edge function's waitUntil, a fraction of a
      // second AFTER the response stream closes — so asking once, immediately,
      // reads the old number. The database's signal «balance» comes at that
      // commit (wc-app.js follows it, account_signals.sql), so with the
      // channel there is nothing to wait for here. Without it (a stubbed
      // build) — the two delays the worker uses.
      if (global.WcSignals) return;
      setTimeout(() => WcBus.broadcast({ type: 'WC_BALANCE_CHANGED' }), 1200);
      setTimeout(() => WcBus.broadcast({ type: 'WC_BALANCE_CHANGED' }), 3500);
    },
    // There is no YouTube on this surface, so there is only one kind of content
    // a conversation can be about.
    resolvePageType: (declared) => {
      const T = global.LexPageType;
      const TEXT = T ? T.TEXT : 'text';
      return declared === TEXT ? declared : TEXT;
    },
    logContextTrace: (meta, body) => {
      if (global.lexDebug && global.lexDebug.enabled) console.log(TAG, 'context', meta, body);
    },
    resolveCallSessionId: (tabId, surface) => (
      typeof tabId !== 'number' ? null : (surface === 'standalone' ? sessionId : null)
    ),
    ensureSessionForTab: async () => null,
    ensureStandaloneSessionForTab: async () => ensureSession(),
    forgetSessionId: () => {},
    forgetStandaloneSessionId: () => { sessionId = null; },
    extractRealVideoId: (vid) => {
      const s = String(vid || '');
      const i = s.indexOf('__');
      return i > 0 ? s.slice(0, i) : s;
    },
  });

  // ── Knobs ─────────────────────────────────────────────────────────────────
  // Every knob is its OWN key, named knob<Name>_<scope> — there is no `knobs`
  // object anywhere. Reading one would return {} forever, which is what this
  // code did until the published set was actually inspected: temperature,
  // token ceiling and verbosity were silently never applied.
  //
  // The names and the shape below are the extension's (chat-knobs.js
  // getChatKnobs), because the receiving end is the same shared core.
  const KNOB_KEYS = [
    'knobTemperature', 'knobMaxTokens', 'knobSeed', 'knobVerbosity', 'knobServiceTier',
    'knobVoiceSpeed', 'knobVoiceMaxResponseTokens', 'knobVoiceNoiseReduction',
    'knobVoiceVadThreshold', 'knobVoicePrefixPaddingMs', 'knobVoiceSilenceDurationMs',
    'knobVoiceEndSensitivity', 'knobVoiceInterruptResponse', 'knobVoiceIdleTimeoutSec',
    'knobVoiceIdleDisconnectSec', 'knobVoiceLongSessions', 'knobVoiceOutputLanguage',
    'knobVoiceTranscriptionModel', 'knobVoiceTranscriptionLanguage', 'knobVoiceTranscriptionPrompt',
    'knobVoiceReasoningEffort', 'knobVoiceThinkingLevel', 'knobVoiceLiveTurnGapMs',
  ];

  const scoped = (k) => k + '_' + SCOPE;
  // This device's copy of the order of reactions (modelDefaults({ react })): the bar stands in it before the server answers.
  const REACT_ORDER_KEY = 'lexReactOrder';

  // Ручки диктовки — отдельно от остальных и КАК ЕСТЬ: что из них примет
  // распознавалка, решает сервер (_shared/dictation-fields.ts), один на все
  // поверхности. Список ручек — ячейки настроек (LexSettingsCells), общие с
  // расширением; своего перечня имён у страницы нет. Раньше страница отдавала
  // их «средними» именами (dictationLanguages…), а реестр ждал короткие — и на
  // живом пути на сервер уезжали одни умолчания.
  async function readDictationKnobs() {
    const C = global.LexSettingsCells;
    const keys = ['knobDictationModel'].concat((C && C.DICTATION_KNOB_KEYS) || []);
    const res = await WcStore.get(keys.map(scoped));
    const stored = {};
    keys.forEach((k) => { stored[k] = res[scoped(k)]; });
    return { model: stored.knobDictationModel, knobs: (C && C.dictationKnobs) ? C.dictationKnobs(stored) : {} };
  }

  const KNOBS_WANTED = KNOB_KEYS.map(scoped).concat(['voiceNamesByProvider_' + SCOPE, 'activeVoiceModelId_' + SCOPE, 'voiceThinkingModelId_' + SCOPE]);
  // What a send reads of the settings (runSend: the model, the prompt, the knobs) stands in memory: the message goes with the press,
  // not after the drawing of its bubble (WcStore.hot).
  if (typeof WcStore.hot === 'function') WcStore.hot(['activeModelId_' + SCOPE, 'activeChatPromptId', ...KNOBS_WANTED]).catch(() => { /* read at the send, as before */ });
  async function readKnobs() {
    const res = await WcStore.get(KNOBS_WANTED);
    const tk = (k) => res[scoped(k)];
    // The voice name is not a knob but a map keyed by provider: one account
    // can prefer a different voice on each, and a flat value would overwrite
    // the other provider's choice on every switch.
    const voiceMap = res['voiceNamesByProvider_' + SCOPE] || {};
    return {
      temperature: tk('knobTemperature'),
      maxTokens: tk('knobMaxTokens'),
      seed: tk('knobSeed'),
      verbosity: tk('knobVerbosity'),
      serviceTier: global.LexSettingsCells.serviceTier(tk('knobServiceTier')),
      voiceName: voiceMap.openai || 'marin',
      voiceSpeed: tk('knobVoiceSpeed'),
      voiceMaxResponseTokens: tk('knobVoiceMaxResponseTokens'),
      voiceNoiseReduction: tk('knobVoiceNoiseReduction'),
      voiceVadThreshold: tk('knobVoiceVadThreshold'),
      voicePrefixPaddingMs: tk('knobVoicePrefixPaddingMs'),
      voiceSilenceDurationMs: tk('knobVoiceSilenceDurationMs'),
      voiceEndSensitivity: tk('knobVoiceEndSensitivity'),
      voiceInterruptResponse: tk('knobVoiceInterruptResponse'),
      voiceIdleTimeoutSec: tk('knobVoiceIdleTimeoutSec'),
      voiceIdleDisconnectSec: tk('knobVoiceIdleDisconnectSec'),
      voiceLongSessions: tk('knobVoiceLongSessions'),
      voiceOutputLanguage: tk('knobVoiceOutputLanguage'),
      voiceTranscriptionModel: tk('knobVoiceTranscriptionModel'),
      voiceTranscriptionLanguage: tk('knobVoiceTranscriptionLanguage'),
      voiceTranscriptionPrompt: tk('knobVoiceTranscriptionPrompt'),
      voiceReasoningEffort: tk('knobVoiceReasoningEffort'),
      voiceThinkingLevel: tk('knobVoiceThinkingLevel'),
      // gpt-live thinking model (synthetic text-model id); null — the server's default.
      voiceThinkingModel: res['voiceThinkingModelId_' + SCOPE] || null,
      // gpt-live: the pause before a new bubble (published by the owner); the
      // listener cuts turns by it. Missing — the server's default.
      voiceLiveTurnGapMs: tk('knobVoiceLiveTurnGapMs'),
    };
  }

  // ── Curated defaults ──────────────────────────────────────────────────────
  // The owner edits models and prompts in the extension, publishes them, and
  // every surface picks the same set up from here. This page has no editor for
  // any of it, by decision.
  async function adoptPublished() {
    const account = (A.session() || {}).user;
    if (!account) return { ok: false };
    const token = await A.validToken();
    if (!token) return { ok: false };
    const resp = await fetch(A.supabaseUrl()
      + '/rest/v1/published_settings?select=id,data&scope=eq.' + encodeURIComponent(SCOPE)
      + '&order=id.desc&limit=1', {
      headers: { apikey: A.anonKey(), Authorization: 'Bearer ' + token },
    });
    if (!resp.ok) return { ok: false };
    const rows = await resp.json();
    if (!Array.isArray(rows) || !rows.length) return { ok: false };
    const row = rows[0];
    const wmKey = 'wcPublishedApplied_' + SCOPE;
    const cur = await WcStore.one(wmKey, 0);
    // Monotonic watermark, same as the extension's: an adopt that already ran
    // must not run again, or a local edit would be reverted on every load.
    if (Number(cur) >= Number(row.id)) return { ok: true, skipped: true };
    const data = row.data || {};
    // ── What a published set is allowed to set here ──────────────────────
    // The extension filters on the way OUT (pickPublishable, background.js),
    // and the web router had no filter on the way IN at all — it wrote every
    // key it was handed straight into local storage. A published row today is
    // clean, so this is defence in depth rather than a live leak; the cost of
    // being wrong is that a machine-local or personal key arrives as a
    // "curated default" and overwrites what this browser chose.
    //
    // An ALLOWLIST, not a copy of the extension's denylist: a copy of a
    // denylist drifts silently and fails open, while a list of what this
    // surface actually consumes fails closed. And an unrecognised key is
    // REPORTED, not dropped in silence — silence is how "the owner published
    // it and nothing happened" becomes a mystery.
    //
    // 2026-09-17: ключи выбора модели (activeModelId_, effortByApiModel_) из
    // этого списка УБРАНЫ. Опубликованное владельцем значение стало
    // РЕКОМЕНДУЕМОЙ моделью, а что взять на самом деле — решает одна функция
    // базы (lex_model_defaults): есть личный выбор человека — он, нет —
    // рекомендуемая. Её ответ приезжает отдельно (modelDefaults ниже), поэтому
    // публикация сюда больше не пишет и выбор человека не стирает.
    const ADOPTABLE = /^(activeChatPromptId$|activeVoiceModelId_|activeVoicePromptId$|voiceThinkingModelId_|activeVoiceThinkingPromptId$|activeTranscriptionPromptId$|activePreprocessModelId$|activePreprocessPromptId$|knob[A-Z]|voiceNamesByProvider_|speechEngine$|speechRate$|speechVoiceName$|voiceModeChoice_|chatPrompts$|voicePrompts$|contentTypePrompts$|nativePrompts$)/;
    const patch = {};
    const skipped = [];
    Object.keys(data).forEach((k) => {
      if (data[k] === undefined) return;
      if (ADOPTABLE.test(k)) { patch[k] = data[k]; return; }
      skipped.push(k);
    });
    if (skipped.length) {
      console.warn(TAG, 'published set carries keys the new chat does not apply:', skipped.join(', '));
    }
    patch[wmKey] = row.id;
    await WcStore.set(patch);
    return { ok: true, adopted: Object.keys(patch).length - 1, skipped };
  }

  // ── Модель по умолчанию: правило чтения живёт на сервере ──────────────────
  //
  // Одна функция базы отвечает на вопрос «какая у меня модель» для каждого
  // окна: есть личный выбор — он, нет — рекомендуемая (последняя
  // опубликованная владельцем). Страница это правило у себя не повторяет:
  // спрашивает и раскладывает ответ по тем же ячейкам, которые уже читает
  // отправка хода. Поэтому ни один читатель ячейки не менялся.
  //
  // One default model for every chat Gennady writes in (2026-11-25, PLAN-CHAT-UNIFY stage 1.1): the main chat,
  // the chats of people and groups, the order chats of Profi.ru, the feeds and the news — one cell,
  // activeModelId_shorts-main. The order chats had a cell of their own (activeModelId_profi) and, empty, the
  // monitor's model; the database moved that choice here once (one_default_model.sql). The task chats of the agents
  // take it too (2026-11-27); an agent's own model is for its work without Gennady.
  //
  // A choice made here is stronger than the server's answer until it has reached the server: the answer of a
  // request that left before the choice, or while its write is still on its way, would put the old model back
  // (the extension closes the same window with dirtyKeys, background.js syncModelDefaults).
  //
  // opts.react — the start of the page asks for the order of reactions by Gennady's use too (`react` of the answer,
  // supabase/migrations/react_order.sql): it goes to LexMessage.reactOrder and to this device's copy. Only the start asks
  // for it; the reading on the opening of a chat (refreshPublished) goes without it.
  //
  // opts.chat — the key of the chat that opens: its own model comes with the answer (`chat`, chat_model.sql). The row under the
  // field, the start of the window and the opening of the chat ask it in one moment: one question for them all.
  // opts.chats — the models of all the chats at once (`chats`): the start of the page alone, never a frame of its board.
  const ASKED_FRESH_MS = 3000;
  function modelDefaults(opts) {
    const chat = chatOf(opts && opts.chat);
    const was = chat && !(opts && opts.react) ? askedOf.get(chat) : null;
    if (was && Date.now() - was.at < ASKED_FRESH_MS) return was.run;
    const run = readModelDefaults(opts, chat);
    if (chat) askedOf.set(chat, { at: Date.now(), run });
    return run;
  }
  async function readModelDefaults(opts, chat) {
    const token = await A.validToken();
    if (!token) return { ok: false };
    const asked = Date.now();
    const withReact = !!(opts && opts.react);
    const withChats = !!(opts && opts.chats);
    let resp;
    try {
      resp = await fetch(A.supabaseUrl() + '/rest/v1/rpc/lex_model_defaults', {
        method: 'POST',
        headers: { apikey: A.anonKey(), Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(withReact ? { p_react: true } : {}), ...(chat ? { p_chat_key: chat } : {}), ...(withChats ? { p_chats: true } : {}) }),
      });
    } catch (e) { console.warn(TAG, 'model defaults network error:', e && e.message); return { ok: false }; }
    // Сервер ещё без этой функции (выложен раньше кода) — молча остаёмся на
    // том, что уже лежит в ячейке.
    // A base that does not know the question yet (the page out before its migration): the last choice alone, as before.
    if (!resp.ok && (withReact || withChats || chat)) return readModelDefaults(null, '');
    if (!resp.ok) { console.warn(TAG, 'model defaults', resp.status); return { ok: false }; }
    const out = await resp.json().catch(() => null);
    if (!out || out.ok !== true || !out.scopes) return { ok: false };
    if (withReact && Array.isArray(out.react)) {
      if (global.LexMessage && global.LexMessage.reactOrder) global.LexMessage.reactOrder(out.react, { server: true });
      WcStore.set({ [REACT_ORDER_KEY]: out.react }).catch((err) => fault('reactions: their order kept on the device', err));
    }
    // The old cell of the order chats on this device: nobody reads it now.
    WcStore.removeQuiet(['activeModelId_profi']).catch(() => { /* it may stay: nobody reads it */ });
    if (chat) await takeOwn(chat, (out.chat && out.chat.key === chat && out.chat.model) || '', asked);
    if (withChats && out.chats && typeof out.chats === 'object') await takeAll(out.chats, asked);
    const mine = out.scopes[SCOPE];
    if (!mine || typeof mine !== 'object') return { ok: true, applied: 0 };
    if (choiceAt >= asked || await WcStore.one(PENDING_CHOICE_KEY, null)) {
      pushPendingChoice();
      return { ok: true, applied: 0, kept: true };
    }
    const patch = {};
    if (typeof mine.model === 'string' && mine.model) patch['activeModelId_' + SCOPE] = mine.model;
    if (mine.effort && typeof mine.effort === 'object' && Object.keys(mine.effort).length) {
      patch['effortByApiModel_' + SCOPE] = mine.effort;
    }
    if (!Object.keys(patch).length) return { ok: true, applied: 0 };
    await WcStore.set(patch);
    return { ok: true, applied: Object.keys(patch).length, source: mine.source };
  }

  // Личный выбор модели уезжает человеку в аккаунт: своя модель чатов, где он нажал (pending.chats), и тем же заходом
  // последний выбор (pending.patch) — с него начинается новый чат, его берут айфон и расширение.
  async function pushModelChoice(pending) {
    const token = await A.validToken();
    if (!token) return false;
    try {
      const r = await fetch(A.supabaseUrl() + '/rest/v1/rpc/lex_chat_model_put', {
        method: 'POST',
        headers: { apikey: A.anonKey(), Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_chats: pending.chats || {}, p_patch: pending.patch }),
      });
      if (!r.ok) { console.warn(TAG, 'model choice push', r.status); return false; }
      return true;
    } catch (e) { console.warn(TAG, 'model choice push failed:', e && e.message); return false; }
  }

  // The choice not yet in the account: { patch, chats: { key: model }, seq } in this browser's store, so a reload or a closed tab does
  // not lose it. It goes up again and again — 2 s, 5 s, 15 s, 30 s, then every minute, and at once when the
  // network comes back — and is taken off only when the account has it and no newer choice was made meanwhile.
  const PENDING_CHOICE_KEY = 'modelChoicePending_' + SCOPE;
  const PUSH_DELAYS = [2000, 5000, 15000, 30000, 60000];
  let choiceAt = 0;
  let pushTries = 0;
  let pushTimer = null;
  let pushing = null;
  function pushPendingChoiceLater(ms) {
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => { pushTimer = null; pushPendingChoice(); }, ms);
    return false;
  }
  function pushPendingChoice() {
    if (pushing) return pushing;
    if (pushTimer) { clearTimeout(pushTimer); pushTimer = null; }
    pushing = (async () => {
      const pending = await WcStore.one(PENDING_CHOICE_KEY, null);
      if (!pending || !pending.patch) { pushTries = 0; return true; }
      if (await pushModelChoice(pending)) {
        pushTries = 0;
        const now = await WcStore.one(PENDING_CHOICE_KEY, null);
        if (now && now.seq === pending.seq) { await WcStore.remove(PENDING_CHOICE_KEY); return true; }
        // A newer choice came while this one travelled: it goes next.
        return now ? pushPendingChoiceLater(0) : true;
      }
      return pushPendingChoiceLater(PUSH_DELAYS[Math.min(pushTries++, PUSH_DELAYS.length - 1)]);
    })().catch((e) => { console.warn(TAG, 'model choice push:', e && e.message); return false; })
      .finally(() => { pushing = null; });
    return pushing;
  }
  try { global.addEventListener('online', () => pushPendingChoice()); } catch (_) { /* no window */ }
  // A choice left from the last visit goes up as the page starts.
  setTimeout(() => pushPendingChoice(), 0);

  // ── The model of a chat (31.12.2026, chat_model.sql; docs/spec/21-chat-canvas.md, «Модель чата») ───────────────
  //
  // Gennady: «в каком-то чате выбрал один вариант, в другом перешёл, выбрал другой вариант, чтобы они сохранялись… А новые
  // по умолчанию дают тот, который последний раз выбирал я». A chat goes by its own model: pressed in it, else the one he last
  // asked it with — the base says which, with the answer of the default model (`chat`). A chat without one, and a new chat, go
  // by the last choice (activeModelId_<scope>).
  //
  // This device keeps what is known of a chat in a cell of its own: a model, or '' — it has none. The page asks the base for all
  // the chats at its start (ALL — they are told): from then on a chat with no cell has none of its own, and every chat stands on
  // its model in its first frame. Before that word a chat with no cell is asked about by itself.
  const OWN = 'chatModelId_' + SCOPE + ':';
  const ALL = 'chatModelsTold_' + SCOPE;
  // The key of a real chat, or '': the empty «New chat» (of Lex or of an agent) has nothing of its own but what is pressed in it, a
  // frame of the board kept ready for the next chat (wc-app.js EMBED_SPARE) holds none.
  const chatOf = (key) => (key && !/^__lex_(new_chat|agent_new|spare)__/.test(String(key)) ? String(key) : '');
  const own = new Map();        // the cells, all of them read as the window starts (cells) and kept by the word of the store
  let told = false;             // the base has told all the chats
  const ownAt = new Map();      // chat → when it was pressed or asked here: an answer to an earlier question does not undo it
  const stood = new Map();      // a chat with none of its own → the last choice as it was when the chat opened here: a press in another chat does not move it
  const askedOf = new Map();    // chat → the last question to the base about it: { at, run }
  let pressedNew = '';          // picked in the empty new chat of this window: the first message takes it into the chat it opens
  let lastChoice = '';          // the last choice as this window last saw it, for a first frame (textModelKept)
  if (typeof WcStore.subscribe === 'function') {
    WcStore.subscribe((changes) => Object.keys(changes || {}).forEach((k) => {
      const v = changes[k].newValue;
      if (k === 'activeModelId_' + SCOPE) lastChoice = v || '';
      else if (k === ALL) told = !!v;
      else if (k.startsWith(OWN)) {
        const chat = k.slice(OWN.length);
        ownAt.set(chat, Date.now());   // pressed in another window: an answer asked for before it does not undo it here either
        if (v === undefined) own.delete(chat); else own.set(chat, v);
      }
    }));
  }
  const cells = (async () => {
    if (typeof WcStore.run !== 'function' || typeof IDBKeyRange === 'undefined') return;
    const all = await WcStore.run('readonly', (st) => {
      const range = IDBKeyRange.bound(OWN, OWN + '\uffff');
      return { keys: st.getAllKeys(range), models: st.getAll(range), told: st.get(ALL), last: st.get('activeModelId_' + SCOPE) };
    });
    all.keys.result.forEach((k, i) => { const chat = String(k).slice(OWN.length); if (!own.has(chat)) own.set(chat, all.models.result[i]); });
    told = told || !!all.told.result;
    lastChoice = lastChoice || all.last.result || '';
  })().catch((err) => fault('models of the chats: their copy on this device', err));
  async function ownOf(chat) {
    await cells;
    if (own.has(chat)) return own.get(chat);
    const v = await WcStore.one(OWN + chat);
    if (v !== undefined && !own.has(chat)) own.set(chat, v);
    if (!told) told = !!(await WcStore.one(ALL, null));
    return own.has(chat) ? own.get(chat) : (told ? '' : undefined);
  }
  function setOwn(chat, modelId) {
    own.set(chat, modelId);
    return WcStore.set({ [OWN + chat]: modelId });
  }
  // What the base says of a chat ('' — nothing of its own). A press or a question of this device that the answer could not know
  // yet stays; none in the base after a question asked here — the journal gets it when the answer ends.
  async function takeOwn(chat, said, asked) {
    if ((ownAt.get(chat) || 0) >= asked) return;
    const pending = await WcStore.one(PENDING_CHOICE_KEY, null);
    if (pending && pending.chats && pending.chats[chat]) return;
    const was = await ownOf(chat);
    if (was === said || (!said && was)) return;
    await setOwn(chat, said);
  }
  // All the chats at once, {model: [chat, …]}: only what differs is written.
  async function takeAll(chats, asked) {
    const pending = await WcStore.one(PENDING_CHOICE_KEY, null);
    const waits = (pending && pending.chats) || {};
    await cells;
    const news = {};
    Object.keys(chats).forEach((modelId) => (chats[modelId] || []).forEach((chat) => {
      if (waits[chat] || (ownAt.get(chat) || 0) >= asked || own.get(chat) === modelId) return;
      own.set(chat, modelId);
      news[OWN + chat] = modelId;
    }));
    if (!told) news[ALL] = true;
    if (Object.keys(news).length) await WcStore.set(news);
  }
  // known: false — the base has not said yet whether the chat has a model of its own.
  async function modelOfChat(key) {
    const chat = chatOf(key);
    const last = await WcStore.one('activeModelId_' + SCOPE, null);
    lastChoice = last || '';
    if (!chat) return { id: pressedNew || last, known: true };
    const mine = await ownOf(chat);
    if (mine) return { id: mine, known: true };
    if (last && !stood.has(chat)) stood.set(chat, last);
    return { id: stood.get(chat) || last, known: mine === '' };
  }
  // The same, once the base has said it: a chat this device knows is not asked about, the answer is not waited for longer than this.
  const OWN_WAIT_MS = 1500;
  async function modelOfChatSaid(key) {
    const at = await modelOfChat(key);
    if (at.known) return at;
    await Promise.race([
      modelDefaults({ chat: key }).catch(() => { /* no word of the server: the last choice stands (below) */ }),
      new Promise((r) => { setTimeout(r, OWN_WAIT_MS); }),
    ]);
    return modelOfChat(key);
  }
  // For the first frame of a chat: its model as this window knows it now, '' — not known (the place of the row stands empty).
  function textModelKept(key) {
    const chat = chatOf(key);
    if (!chat) return pressedNew || lastChoice;
    return own.get(chat) || (own.has(chat) || told ? stood.get(chat) || lastChoice : '');
  }
  // …and as this device has it, for the picture of a chat whose own window still loads (wc-board-chat.js): no question to the base.
  async function textModelStored(key) {
    const chat = chatOf(key);
    const mine = chat ? await ownOf(chat) : '';
    return mine || (mine === '' ? await WcStore.one('activeModelId_' + SCOPE, '') : '');
  }
  // The empty new chat has got its key — by its first message, by a recording or a talk begun in it: the base has nothing of it
  // yet and is not asked; what was picked in the empty chat is its.
  function chatBorn(key) {
    const chat = chatOf(key);
    if (!chat) return;
    if (!own.has(chat)) own.set(chat, '');
    if (pressedNew) stood.set(chat, pressedNew);
  }
  // A question went with this model: the chat keeps it from now on, as the base will read it from the journal.
  async function keepAsked(key, modelId) {
    const chat = chatOf(key);
    if (!chat || await ownOf(chat)) return;
    ownAt.set(chat, Date.now());
    await setOwn(chat, modelId);
  }

  // The model a question in this chat goes with.
  async function activeModelId(chat) {
    const key = 'activeModelId_' + SCOPE;
    const { id } = await modelOfChatSaid(chat);
    if (id) return id;
    // No published model is a real, reportable state — not something to paper
    // over with a hardcoded default that would then bill a model nobody chose.
    throw new Error('Lex is not configured: the published settings name no model ('
      + key + '). Publish a set from the extension.');
  }

  // ── Handlers ──────────────────────────────────────────────────────────────

  // ── Модель чата: строка под полем и «+» → Models ───────────────────────────
  // То же, что берёт отправка (activeModelId): своя модель чата, иначе последний выбор — ячейки с теми же именами, что у
  // расширения (activeModelId_<scope>, effortByApiModel_<scope>).
  //
  // Выбор есть в каждом чате (2026-11-13), и у каждого чата он свой (2026-12-31; с 2026-11-25 был один на все): главный, чаты
  // людей и групп, чаты заказов, ленты и чаты задач агентов (2026-11-27: ход агента по слову Геннадия идёт этим выбором,
  // его передаёт базе folder-agents). Своя модель агента — для работы без Геннадия, на экране агента (wc-agents.js).
  // m.chat — ключ чата на экране, '' — новый.
  WcBus.on('WC_TEXT_MODEL', async (m) => {
    const { id } = await modelOfChatSaid(m && 'chat' in m ? m.chat : openId);
    const efforts = await WcStore.one('effortByApiModel_' + SCOPE, null);
    return { modelId: id || null, efforts: (efforts && typeof efforts === 'object') ? efforts : {} };
  });
  // Subscription or API tokens for the owner's chats with Claude (claude_route.sql): no route —
  // read the choice, 'api' or 'subscription' — set it. available false — no row in «+».
  WcBus.on('WC_CLAUDE_ROUTE', async (m) => {
    const token = await A.validToken();
    if (!token) return { ok: false };
    const route = m && (m.route === 'api' || m.route === 'subscription') ? m.route : null;
    const resp = await fetch(A.supabaseUrl() + '/rest/v1/rpc/lex_claude_route', {
      method: 'POST',
      headers: { apikey: A.anonKey(), Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(route ? { p_route: route } : {}),
    });
    if (!resp.ok) throw new Error('Claude: HTTP ' + resp.status);
    return (await resp.json().catch(() => null)) || { ok: false };
  });
  WcBus.on('WC_SET_TEXT_MODEL', async (m) => {
    const parts = String((m && m.modelId) || '').split(':');
    if (parts.length < 3 || !parts[0] || !parts[1]) throw new Error('Unknown model.');
    const effKey = 'effortByApiModel_' + SCOPE;
    const cur = await WcStore.one(effKey, null);
    const efforts = (cur && typeof cur === 'object') ? { ...cur } : {};
    efforts[parts[1]] = parts[2];
    // И наверх, человеку в аккаунт: выбор принадлежит ему, а не этому браузеру.
    // Локальная ячейка при этом остаётся — она нужна, чтобы кнопка модели
    // перерисовалась сразу, не дожидаясь сети. Отметка «не доехало» ложится той же
    // записью, что и выбор: ответ сервера, пришедший между ними, выбора не перепишет.
    // Нажатое в чате — его: остальные чаты стоят, как стояли (2026-12-31). Последним выбором оно тоже становится.
    const chat = chatOf('chat' in m ? m.chat : openId);
    const patch = { ['activeModelId_' + SCOPE]: m.modelId, [effKey]: efforts };
    choiceAt = Date.now();
    lastChoice = m.modelId;
    if (chat) { ownAt.set(chat, choiceAt); own.set(chat, m.modelId); } else pressedNew = m.modelId;
    const before = await WcStore.one(PENDING_CHOICE_KEY, null);
    const chats = { ...((before && before.chats) || {}), ...(chat ? { [chat]: m.modelId } : {}) };
    await WcStore.set({
      ...patch, ...(chat ? { [OWN + chat]: m.modelId } : {}), [PENDING_CHOICE_KEY]: { patch, chats, seq: choiceAt + ':' + Math.random() },
    });
    pushTries = 0;
    ccPrepareAnew(chat);
    const pushed = await pushPendingChoice();
    return { ok: true, pushed };
  });

  WcBus.on('WC_ACCOUNT_STATE', async (m) => {
    const accountOf = (s, rows) => {
      const r = Array.isArray(rows) ? rows[0] : null;
      return {
        signedIn: true,
        hasRow: !!r,
        status: r ? r.status : null,
        balanceUsd: (r && r.balance_usd != null) ? Number(r.balance_usd) : null,
        email: s.user.email || null,
      };
    };
    // The balance as this device kept it (lex-reads.js), for the first frame: the session on
    // the device is taken as it is, the server's answer right after says whether it still holds.
    if (m && m.kept) {
      const s = A.session();
      if (!s || !s.user || !s.user.id) return null;
      const rows = await WcHistory.copies.kept('account_billing', {});
      return rows ? Object.assign(accountOf(s, rows), { kept: true }) : null;
    }
    const token = await A.validToken();
    const s = A.session();
    // Signed out is no pass on this device at all: the server refused its renewal for good. A
    // pass kept and not renewed now (no network, a user not filled in yet) is not that — it is
    // an error, and the screen keeps what it shows.
    if (!s) return { signedIn: false };
    if (!token || !s.user || !s.user.id) throw new Error('the pass could not be renewed now');
    const resp = await fetch(A.supabaseUrl() + '/rest/v1/account_billing?account_id=eq.'
      + encodeURIComponent(s.user.id) + '&select=status,balance_usd', {
      headers: { apikey: A.anonKey(), Authorization: 'Bearer ' + token },
    });
    // Auth is fine and the billing read failed: that is a DIFFERENT state from
    // signed-out, and the interface must not blank a good screen over it.
    if (!resp.ok) return { signedIn: true, error: 'account_billing ' + resp.status, email: s.user.email || null };
    const rows = await resp.json();
    WcHistory.copies.keep('account_billing', {}, rows);
    return accountOf(s, rows);
  });

  // Порция списка. Курсор приходит от интерфейса и уходит обратно как есть —
  // здесь его не разбирают (см. listChats в wc-history.js).
  WcBus.on('WC_LIST_CONVERSATIONS', async (m) => {
    // kept — the first portion as this device kept it (lex-reads.js); null without a copy.
    const kept = !!(m && m.kept);
    const r = await WcHistory.listChats(m && m.cursor, { kept });
    if (!r) return null;
    return { ok: true, items: r.items, cursor: r.cursor, done: r.done, kept };
  });

  WcBus.on('WC_LIST_ARCHIVED', async () => ({ ok: true, items: await WcHistory.listArchivedChats() }));

  // The copies of the screens' answers (lex-reads.js) for the interface: one read, one write.
  // The write is for a newer state of an answer the window holds (a feed brought up to date by
  // its changes, the place in the News feed); answers of the server are kept where they come.
  WcBus.on('WC_KEPT', (m) => WcHistory.copies.kept(m.name, m.args));
  WcBus.on('WC_KEEP', (m) => WcHistory.copies.keep(m.name, m.args, m.value).then(() => true));

  // ── Имена для безымянных ──────────────────────────────────────────────────
  //
  // Второй проход, и он НАМЕРЕННО отдельный от первого: список рисуется, как
  // только пришла порция, а имена доезжают потом и перерисовывают строки. Так
  // же было устроено дозаполнение превью, и по той же причине — на аккаунте с
  // сотней бесед ожидание имён оставило бы шторку пустой на все эти секунды.
  //
  // ⚠ КАЖДЫЙ КЛЮЧ СПРАШИВАЕТСЯ НЕ ЧАЩЕ РАЗА В ДЕСЯТЬ МИНУТ (до 29.12.2026 — одного раза за загрузку страницы: окно,
  // открытое во время сбоя поставщика, держало чаты без имени, пока его не перезагрузят).
  // Предохранитель из трёх попыток на сервере стережёт ДЕНЬГИ, а не число
  // запросов: ответы 'busy' / 'exhausted' / 'no_source' / 'gate' денег не
  // стоят и попытку не жгут, поэтому без этой памяти каждая перерисовка
  // шторки посылала бы их заново — и так до бесконечности.
  const TITLE_AGAIN_MS = 10 * 60000;
  const titleAsked = new Map();   // key → when it was asked for

  WcBus.on('WC_FILL_TITLES', async (m) => {
    const now = Date.now();
    const need = (m.items || []).filter((it) => it && it.id && it.titlePending && now - (titleAsked.get(it.id) || 0) >= TITLE_AGAIN_MS);
    if (!need.length) return { ok: true };
    need.forEach((it) => titleAsked.set(it.id, now));

    // По шесть за раз: тридцать одновременных вызовов модели — это всплеск без
    // выигрыша, а по одному слишком долго смотреть.
    for (let i = 0; i < need.length; i += 6) {
      const slice = need.slice(i, i + 6);
      const done = [];
      await Promise.all(slice.map(async (it) => {
        const r = await WcHistory.requestTitle(it.id);
        // `null` — беда сети или поставщика; 'done'/'titled' — имя есть. Всё
        // остальное ('busy', 'exhausted', 'gate', …) значит «пока нет», и
        // строка остаётся с заглушкой.
        const title = (r && r.title) ? String(r.title) : '';
        if (title) done.push({ id: it.id, title });
      }));
      if (done.length) WcBus.broadcast({ type: 'WC_TITLES_FILLED', titles: done });
    }
    return { ok: true };
  });

  // A conversation as the server gave it, onto the page: pictures, the model of every answer
  // from the money, the session, the open conversation for the teacher. Read here
  // (WC_LOAD_CONVERSATION) or brought by the item of a section (WC_ADOPT_CONVERSATION: the
  // frame of a section holds it, or has just read it with lex_chat_open).
  // ── Claude Code ready before the message (2026-11-23) ────────────────────────────────────
  // The owner opened a main chat or a new one, or typed its first letter (WC_PREPARE, 16.12.2026): for an account of the owner's chats with Claude Code the server starts
  // Claude Code for the chat's next turn now (llm-proxy cc-prepare → platforma/claude-code, «Warm processes»), while he
  // reads and writes — the first answer does not wait for Claude Code's start (1.6–4 s). For every other account the
  // server answers that there is nothing to do. Never awaited, never an error on the page; once a minute per chat.
  const ccPrepared = new Map();
  let ccLooked = true;   // a frame of a tile: only while its chat is looked at (pressed, on the screen — WC_LOOKED, wc-app.js)
  let ccDwell = null;
  let agentNewKey = '';   // the empty «New chat» of an agent stands on the page (WC_AGENT_NEW): __lex_agent_new__<agent>
  function ccPrepare(chatKey, now0) {
    if (!ccLooked) return;
    // A chat of any kind since 28.12.2026 (a person, a group, an order, an agent and its empty «New chat»): the server says which
    // chat Claude Code does not answer in. Another than a main one is asked for once it has stood open half a second: a chat
    // passed by on the way to the next one starts nothing.
    const k = chatKey || '';
    if (k && !k.startsWith('__lex_standalone__') && !now0) {
      clearTimeout(ccDwell);
      ccDwell = setTimeout(() => { if ((openId || agentNewKey) === k) ccPrepare(k, true); }, 500);
      return;
    }
    // A message begun (now0 'letter') asks whatever was asked in the last minute: other chats of the board may have taken the
    // place of this one's process since (two wait at most). A process that waits is only kept longer, never started twice.
    const now = Date.now();
    if (now0 !== 'letter' && now - (ccPrepared.get(k) || 0) < 60000) return;
    ccPrepared.set(k, now);
    (async () => {
      const { id: modelId } = await modelOfChatSaid(k);
      if (!modelId || !/claude/.test(String(modelId))) return;
      // The depth of the model as the send takes it: the third part of the choice (resolveModelEntry, lex-teacher-core.js), never the
      // map effortByApiModel — it kept another depth for the same model, and no turn took the process (28.12.2026: high → xhigh).
      const effort = String(modelId).split(':')[2] || null;
      await directDoor(`${A.supabaseUrl()}/functions/v1/llm-proxy/cc-prepare`, { chat_key: k || null, model_id: modelId, effort }, 6000);
    })().catch(() => { ccPrepared.delete(k); /* a prepare is only a head start: the next sign asks again */ });
  }
  // Another model or level pressed in the chat on the screen: the process readied with the old one fits no question any more
  // (platforma/claude-code/main.ts, keyOf), and the first answer waited for a new start, 1.6–4 s. One that fits starts now — once
  // the hand has settled: a row pressed along starts one, not four.
  let ccPressed = null;
  function ccPrepareAnew(chat) {
    clearTimeout(ccPressed);
    ccPressed = setTimeout(() => { if ((openId || '') === chat) ccPrepare(openId || agentNewKey || null, 'letter'); }, 400);
  }
  // The owner comes back to the page or the app (it was hidden, or another window had it), and the page has just
  // loaded: the open chat — or a new one, when none is open — is made ready the same way. A tab left open on a chat
  // for an hour is the case the chat's opening does not see.
  if (typeof document !== 'undefined' && typeof global.addEventListener === 'function') {
    // A frame of the board made for a chat (LexBoardLive.embedded, LexChatWindow.solo) that has not opened it yet prepares nothing: the
    // opening prepares that chat a moment later, and «a new chat» beside it was a second warm process for nobody
    // (two cc-prepare one millisecond apart when the board gave the new frame the focus, 05.12.2026).
    const madeFor = () => {   // asked at the moment: wc-board-live.js loads after this file
      try {
        if (!global.LexBoardLive || !global.LexBoardLive.embedded() || !global.LexChatWindow) return '';
        const w = global.LexChatWindow.solo();
        const k = w && w.view === 'chat' ? String(w.chatKey || '') : '';
        return /^__lex_(new_chat|agent_new)__/.test(k) ? '' : k;
      } catch (_) { return ''; }
    };
    const back = () => { if (document.visibilityState !== 'hidden' && (openId || agentNewKey || !madeFor())) ccPrepare(openId || agentNewKey || null); };
    document.addEventListener('visibilitychange', back);
    global.addEventListener('focus', back);
    setTimeout(back, 3000);
    WcBus.on('WC_LOOKED', (m) => { const was = ccLooked; ccLooked = !!(m && m.on); if (ccLooked && m.ready) { back(); if (!was) directKick(); } });
  }

  WcBus.on('WC_LOAD_CONVERSATION', async (m) => {
    if (m && !m.kept) ccPrepare(m.id);
    // The chat as this device kept it (lex-reads.js): the same way onto the page as the
    // server's answer, drawn while that answer is on its way. No copy — null.
    if (m.kept) {
      const since = freshAdopts;
      const [conv, money] = await Promise.all([
        WcHistory.conversation(m.id, { kept: true }),
        WcHistory.money(m.id, { kept: true }).catch(() => null),
      ]);
      return conv ? adoptConversation(m.id, conv, money, { kept: true, since }) : null;
    }
    // Что показывать, решает сервер (list_turns). Ходы заготовок — обычные
    // реплики беседы. Деньги — тем же заходом, рядом: ждать их по очереди
    // значило бы второй путь до сервера на каждое открытие.
    const [conv, money] = await Promise.all([
      WcHistory.conversation(m.id),
      WcHistory.money(m.id).catch((err) => {
        console.warn(TAG, 'chat money not read:', err && err.message);
        return null;
      }),
    ]);
    return adoptConversation(m.id, conv, money);
  });
  // A chat read ahead (a hover over its line longer than 200 ms, wc-app.js readAhead): the same reads as its opening,
  // so their copies are written (lex-reads.js) and the opening after it stands from them; nothing is adopted — the open
  // chat stays the context of the next turn.
  WcBus.on('WC_READ_AHEAD', async (m) => {
    if (!m || !m.id) return false;
    await Promise.all([WcHistory.conversation(m.id), WcHistory.money(m.id).catch(() => null)]);
    return true;
  });
  WcBus.on('WC_ADOPT_CONVERSATION', async (m) => {
    if (m.born) chatBorn(m.id);   // the first message of an agent's «New chat» opened it (wc-app.js openAgentTask)
    const done = adoptConversation(m.id, WcHistory.conversationOf(m.id, m.conversation), WcHistory.moneyOf(m.money, m.marks));
    ccPrepare(m.id);
    return done;
  });
  // An agent's empty «New chat» (wc-app.js newAgentChat): no chat is open, the agent is known.
  WcBus.on('WC_AGENT_NEW', async (m) => { pressedNew = ''; setOpen(null, [], []); agentNewKey = String((m && m.key) || ''); ccPrepare(agentNewKey || null); return { ok: true }; });

  // kept — a copy from this device: drawn, and nothing goes to the server from it. It becomes
  // the open conversation (the context of the next turn) only if no answer of the server was
  // adopted since its reading began (since): a copy never stands over the server's answer.
  let freshAdopts = 0;
  async function adoptConversation(id, conv, money, opts) {
    const fromCopy = !!(opts && opts.kept);
    if (!fromCopy) freshAdopts += 1;
    const opens = () => !fromCopy || freshAdopts === opts.since;
    const m = { id };
    const turns = conv.lesson;
    // Отдельные разговоры заготовок — свои беседы; их реплики получают
    // картинки и подписи моделей вместе с уроком, а в ленту встают под своими
    // сообщениями урока (LexApart.merge).
    const apartTurns = [].concat(...(conv.apart || []).map((th) => th.turns));
    // Пути в бакете приезжают вместе с репликой, ключи блобов лежат здесь.
    // Берём и то и другое: ключ — быстрая местная дорожка, путь — то, что
    // работает на другом устройстве и после повторного входа.
    const imgs = await turnImages();
    // Files of a turn come with it from the server (attachments, kind 'file').
    for (const t of turns.concat(apartTurns)) {
      const fl = global.LexFileAttach ? global.LexFileAttach.filesOf(t.attachments) : [];
      if (fl.length) t.files = fl;
    }
    for (const t of turns.concat(apartTurns)) {
      // Every picture of the message, in its order (30.11.2026: several go as pictures): the server's records, and what
      // of them this browser keeps — matched by the path, else by the place.
      const refs = refsOf(t.uid && imgs[t.uid]);
      const srv = (t.attachments || []).filter((a) => a && a.kind === 'image' && a.path);
      const n = srv.length || refs.length;
      const shown = [];
      for (let i = 0; i < n; i++) {
        const rec = srv[i] || null;
        const ref = (rec && refs.find((r) => r.path === rec.path)) || (refs[i] && (!rec || !refs[i].path) ? refs[i] : null);
        const url = await WcAttach.url(ref && ref.key, (rec && rec.path) || (ref && ref.path));
        // Ни ключа, ни пути не хватило — картинки нет нигде. Реплика остаётся с
        // текстом и молчит про картинку, которую показать нечем: это лучше
        // сломанной рамки.
        // With the size the server's record keeps (attach_to_turn): the picture's place is its own from the first frame.
        const w = Number((rec && rec.width) || (ref && ref.width)) || 0;
        const h = Number((rec && rec.height) || (ref && ref.height)) || 0;
        if (url) shown.push(w > 0 && h > 0 ? { src: url, width: w, height: h } : url);
      }
      if (shown.length) t.images = shown;
    }
    // Старые картинки этой переписки довозим на сервер по нескольку за
    // открытие — тем же ленивым правилом, что и расширение, и по той же
    // причине: на устройстве их до сотни мегабайт, а на весь проект сейчас
    // выделен гигабайт. Разговор, в который человек не вернётся, места не
    // занимает. Fire-and-forget: показ ленты этого не ждёт.
    if (!fromCopy) backfillTurnImages(m.id, turns, imgs).catch((err) => fault('pictures: the old ones taken to the server', err));
    // Reopening PINS the conversation's own session: minting a fresh one for an
    // existing thread would split it in two, and the second half would not be
    // findable from the extension. A feed of Extended Mind has its session from
    // lex_em_feed_open (WC_EM_FEED).
    const sid = (emFeed && emFeed.key === m.id) ? emFeed.sessionId : WcHistory.sessionIdOfKey(m.id);
    if (sid != null && opens()) sessionId = sid;
    if (sid != null) sessionOfChat.set(m.id, sid);

    // Деньги беседы (list_chat_money): модель каждого ответа — для подписи
    // кнопки модели под ответом (реплика её не несёт), и, разработчику, цены
    // и итог. Где стоит цена, решил сервер — по готовому уиду реплики; своего
    // правила «номер операции → реплика» у страницы нет. Не прочиталось —
    // подписи будут общим словом, денег на экране не будет.
    try {
      const byUid = new Map();
      for (const a of ((money && Array.isArray(money.answers)) ? money.answers : [])) {
        if (a && a.uid && a.anchor !== 'question') {
          byUid.set(String(a.uid), global.LexAnswerRow.modelIdOfCharge(a.model, a.effort));
        }
      }
      for (const t of turns.concat(apartTurns)) {
        if (t.role === 'assistant' && t.uid && byUid.has(t.uid)) t.model = byUid.get(t.uid);
      }
    } catch (err) {
      console.warn(TAG, 'chat money not read:', err && err.message);
    }
    if (opens()) setOpen(m.id, turns, conv.apart);
    // Лента — урок и под его сообщениями ходы заготовок. В памяти для учителя
    // (openTurns) — только урок.
    const shown = global.LexApart ? global.LexApart.merge(turns, conv.apart || []) : turns;
    // Whether the server has earlier pages: a feed of Extended Mind (emMore), a chat of a folder (folderMore). Both ride
    // to the thread, which reads the earlier pages when the reader reaches the top and for the search in the chat.
    return { ok: true, turns: shown, money, emMore: !!conv.emMore, folderMore: !!conv.folderMore };
  }

  // Деньги открытой беседы — одни, без переписки: интерфейс перечитывает их
  // после каждого платного события (ход, разговор, диктовка, название).
  WcBus.on('WC_CHAT_MONEY', async () => {
    if (!openId) return { ok: true, body: null };
    const body = await WcHistory.money(openId);
    return { ok: !!body, body };
  });

  // Starting over. The session is dropped so the NEXT message mints a new one —
  // and with it a new conversation key. Doing it here rather than in the
  // interface keeps "which conversation am I in" in one place.
  WcBus.on('WC_NEW_CONVERSATION', async () => {
    sessionId = null;
    pressedNew = '';
    ccPrepare(null);
    // Новый чат — и отдельные разговоры заготовок с нуля: они живут в чате.
    setOpen(null, [], []);
    return { ok: true };
  });

  WcBus.on('WC_RENAME_CONVERSATION', async (m) => {
    // Своей обрезки у этого обработчика нет: предел ставит сервер (rename_chat,
    // 200 знаков). Поле ввода в шторке при этом не пускает больше 120 — то есть
    // серверный предел на нашем пути недостижим и работает как страховка от
    // чужого клиента, а не как то, что видит человек здесь.
    // Пустая строка — это «сбросить имя», и она обязана доехать пустой.
    await WcHistory.renameChat(m.id, String(m.title || ''));
    WcBus.broadcast({ type: 'WC_CONVERSATIONS_CHANGED' });
    return { ok: true };
  });

  // Hiding, not deleting — the same rule as everywhere else in Lex. The rows in
  // public.video_chat_turns are never touched; that table keeps everything.
  // Отметка теперь на СЕРВЕРЕ, то есть скрытие видно на всех устройствах сразу.
  // Delete chat of the menu of a chat goes by the common door of every list (chat_act,
  // chat_states.sql): it hides the chat as set_chat_hidden did and keeps the mark with the others.
  WcBus.on('WC_DELETE_CONVERSATION', async (m) => {
    await WcHistory.chatAct(m.id, 'delete');
    WcBus.broadcast({ type: 'WC_CONVERSATIONS_CHANGED' });
    return { ok: true };
  });

  // Pin, Unpin, Mark as read, Mark as unread: the server keeps the state of the chat, every device
  // draws it from the next list.
  WcBus.on('WC_CHAT_ACT', async (m) => {
    if (!['pin', 'unpin', 'read', 'unread', 'archive', 'unarchive', 'mute', 'unmute'].includes(m && m.act)) return { ok: false, error: 'no such act' };
    await WcHistory.chatAct(m.id, m.act);
    WcBus.broadcast({ type: 'WC_CONVERSATIONS_CHANGED' });
    return { ok: true };
  });

  // ── Pictures attached to turns ────────────────────────────────────────────
  // Две записи об одной картинке, и обе нужны. Ключ блоба живёт ЗДЕСЬ, по uid
  // хода: пока картинка в этом браузере, показ мгновенный и без сети. Путь в
  // бакете живёт НА СЕРВЕРЕ, в колонке `attachments` той же реплики: он и
  // делает так, что переписка, открытая на другом устройстве или после
  // повторного входа, показывает ту же картинку. Кладёт его туда страница —
  // командой attach_to_turn (WcHistory.attach), и это ЕДИНСТВЕННОЕ, что она о
  // реплике докладывает: саму реплику пишет сервер.
  const TURN_IMAGES_KEY = 'wcTurnImages';

  // The pictures of one turn, in their order; a record of before (one picture) is a list of one. The first one's fields
  // stand on the record itself too: a page of before reads them.
  const refsOf = (rec) => (!rec ? [] : Array.isArray(rec.list) && rec.list.length ? rec.list : rec.key || rec.path ? [rec] : []);

  async function rememberTurnImages(uid, atts) {
    const list = (atts || []).map((a) => ({
      key: a.key, mime: a.mime, width: a.width, height: a.height, ...(a.path ? { path: a.path } : {}),
    }));
    if (!list.length) return;
    const map = await WcStore.one(TURN_IMAGES_KEY, {});
    map[uid] = list.length > 1 ? { ...list[0], list } : list[0];
    await WcStore.set({ [TURN_IMAGES_KEY]: map });
  }

  async function turnImages() {
    return WcStore.one(TURN_IMAGES_KEY, {});
  }

  // The words of a message beside its pictures, as the first block. A message of pictures alone has none: Claude refuses an
  // empty text block. `wanted` — the server writes into it (the prompt of a preset, the line about the files).
  const wordsBlock = (text, wanted) => (String(text || '').trim() || wanted ? [{ type: 'text', text: String(text || '') }] : []);

  // The pictures of the conversation ride on their own turns when the new message has none (2026-11-23; the server's chain
  // does the same for the iPhone and the extension, llm-proxy fetchChatChain). Without it the model on the next turn saw no
  // picture at all and took back what it had read on it. To a model not through Claude Code — every picture, the newest
  // CARRY_MAX of them within the size of a request (30.11.2026: «видны все картинки истории»); Claude Code keeps its
  // conversation with the pictures it was shown, so a Claude model is carried only the last message with pictures, for a
  // turn by the key.
  const CARRY_MAX = 8;
  async function carryPictures(turns, messages, modelId, preset) {
    const imgs = await turnImages();
    const reg = (global.LexModelRegistry && global.LexModelRegistry.modelRegistry) || {};
    const claude = ((reg[modelId] && reg[modelId].provider) || String(modelId || '').split(':')[0]) === 'anthropic';
    let left = CARRY_MAX;
    let room = WcAttach.MAX_TOTAL;
    for (let i = Math.min(turns.length, messages.length) - 1; i >= 0 && left > 0; i--) {
      const t = turns[i];
      if (!t || t.role !== 'user' || messages[i].role !== 'user' || typeof messages[i].content !== 'string') continue;
      const refs = refsOf(t.uid && imgs[t.uid]);
      const paths = (t.attachments || []).filter((a) => a.kind === 'image').map((a) => a.path);
      const n = Math.max(refs.length, paths.length);
      const pics = [];
      for (let j = n - 1; j >= 0 && left > 0; j--) {
        const ref = refs[j] || null;
        const pic = await WcAttach.pictureData(ref && ref.key, (ref && ref.path) || paths[j] || null);
        if (!pic || pic.data.length > room) continue;
        room -= pic.data.length;
        left -= 1;
        pics.unshift({ type: 'image', mime: pic.mime, data: pic.data });
      }
      if (pics.length) messages[i] = { role: 'user', content: wordsBlock(messages[i].content, i === messages.length - 1 && preset).concat(pics) };
      if (n && claude) return;
    }
  }

  const BACKFILL_PER_OPEN = 5;
  const backfillBusy = new Set();
  // The messages of this page whose pictures and files are still being put on their rows: the list of a row is taken whole,
  // and a chat read meanwhile knows a part of it, so the backfill leaves them alone.
  const attaching = new Set();

  async function backfillTurnImages(convId, turns, imgs) {
    if (!convId || backfillBusy.has(convId)) return;
    backfillBusy.add(convId);
    try {
      let done = 0;
      for (const t of turns) {
        if (done >= BACKFILL_PER_OPEN) break;
        const refs = attaching.has(t.uid) ? [] : refsOf(t.uid && imgs[t.uid]);
        if (!refs.length || refs.every((r) => r.path) || refs.some((r) => !r.key && !r.path)) continue;
        const hasSrv = (t.attachments || []).some((a) => a && a.kind === 'image' && a.path);
        if (hasSrv) continue;
        // Every picture of the message: attach_to_turn takes the whole list of the turn.
        let up = null;
        const sent = [];
        for (const ref of refs) {
          up = ref.path ? { ok: true, path: ref.path } : await WcAttach.upload(ref.key, convId);
          if (!up || !up.ok || !up.path) break;
          sent.push({ ...ref, path: up.path });
        }
        if (sent.length < refs.length) {
          // Место кончилось, вход протух, сети нет — дальше по этой переписке
          // упрёмся в то же самое. Следующее открытие попробует снова.
          if (up && (up.reason === 'quota' || up.reason === 'auth' || up.reason === 'offline')) break;
          continue;
        }
        // Путь докладывается на строку, которую сервер уже завёл: реплика
        // пришла из list_turns, значит, она там есть. Местная отметка о пути
        // ставится ТОЛЬКО после того, как сервер его принял: поставленная до
        // отказа, она вывела бы реплику из добора навсегда — с картинкой,
        // которой на сервере так и нет.
        const landed = await WcHistory.attach(convId, t.uid,
          sent.map((r) => ({ kind: 'image', path: r.path, mime: r.mime, width: r.width, height: r.height })).concat(t.files || []));
        if (!landed) continue;
        await rememberTurnImages(t.uid, sent);
        done += 1;
      }
    } catch (_) { /* добор — не обязанность, показ уже состоялся */ }
    finally { backfillBusy.delete(convId); }
  }

  // ── Sending ───────────────────────────────────────────────────────────────
  // The turns of the open conversation, held in memory so a follow-up question
  // carries the history without a round trip. Replaced wholesale when a
  // conversation is opened.
  let openId = null;
  let openTurns = [];
  // Отдельные разговоры заготовок открытой беседы: ключ беседы заготовки →
  // её реплики в памяти (переспрос ответа заготовки берёт пару отсюда). В
  // список для учителя они не идут НИКОГДА — ни текстом, ни голосом
  // (WC_OPEN_TURNS читает только openTurns).
  let openApart = new Map();

  // В список для учителя вопрос, заданный заготовкой, ложится ЗАМЕНОЙ —
  // короткой строкой заготовки и фразой (её присылает сервер, поле later), а
  // не голой фразой: так его на следующих ходах видит и учитель расширения и
  // айфона, где переписку собирает сервер. Промпта заготовки здесь нет никогда.
  const normalizeTurns = (turns) => (turns || [])
    // An answer still without a word (the server writes it, chat_turn_live.sql) is no turn of the
    // teacher yet: the list goes on as it did before the read gave such answers.
    .filter((t) => !(t.role === 'assistant' && !String(t.text || '').trim()))
    .map((t) => {
      const atts = t.role === 'user' ? (t.attachments || []).filter((a) => a && a.path) : [];
      return { role: t.role, text: (t.role === 'user' && t.later) || t.text, uid: t.uid || WcHistory.newUid(), model: t.model || null,
        ...(atts.length ? { attachments: atts } : {}) };
    });

  function setOpen(id, turns, apart) {
    openId = id;
    agentNewKey = '';
    if (id) pressedNew = '';   // the empty chat is gone; its pick went with chatBorn when this chat came of it
    openTurns = normalizeTurns(turns);
    openApart = new Map((apart || []).map((th) => [th.key, normalizeTurns(th.turns)]));
  }

  // ── Заготовки действий: ОДНА кнопка, много заготовок ─────────────────────
  //
  // Не второй учитель и не вторая беседа: ТОТ ЖЕ ход урока, с инструкцией на
  // этот ход и, возможно, на другой модели. Заготовка — это СЛОТ ячейки
  // nativePrompts: своё имя, свой текст промпта, короткая строка и модель
  // (lex-action-presets.js). Промпт едет указателем-приставкой: сервер вклеит
  // его внутрь вопроса только на этом ходу, а на следующих поставит на его
  // место короткую строку.
  //
  // Scope — 'shorts-main' и для чата, и для заготовки, а не имя этого окна. Это
  // правило расширения (chat-surface.js getPromptGroupConfig, отмена
  // посурфейсного расщепления v1.74.1): одна конфигурация заготовки везде,
  // где живёт её кнопка. Адресуй каталог любым другим scope — сервер не найдёт
  // строки, и ход уйдёт вообще без инструкции, молча.
  //
  // ⚠️ ЧЕГО ЗДЕСЬ БОЛЬШЕ НЕТ (2026-09-02), и оба «нет» — про одно и то же:
  // страница перестала выводить у себя ИМЕНА КЛЮЧЕЙ.
  //   · NATIVE_SLOT_KEY ('activeNativePromptId_<scope>') — указатель активной
  //     заготовки. Слот приезжает С ХОДОМ с тех пор, как выбор заменили рядом
  //     пилюль; сам ключ снят с обращения везде.
  //   · nativeModelKeyFor — правило имени ключа модели. Ключа больше нет вовсе:
  //     модель заготовки живёт в каталоге, в одной строке с её текстом, и
  //     приезжает готовым значением в строке списка. Копия правила жила здесь и
  //     УЖЕ разошлась однажды (хвост остался 'native', когда расширение перешло
  //     на слот) — страница читала ключ, в который никто не пишет, и молча
  //     отвечала моделью основного чата, каким бы ни был выбор владельца.
  //
  // Промпт учителя и нижний уровень инструкции у хода заготовки — те же, что у
  // обычного хода: начало запроса, общее с прошлыми ходами, от нажатия пилюли
  // не меняется (кэш поставщика).
  const NATIVE_CELL = 'nativePrompts';

  // Слот и модель приезжают С ХОДОМ — оба из строки публичного списка, которую
  // отдал сервер. Ни одного чтения хранилища здесь больше нет: читать было бы
  // нечего и незачем.
  function nativeTurnConfig(slotId, modelId) {
    if (!slotId) return null;             // без слота заготовки не бывает
    return {
      slot: slotId,
      // Пустая строка = «наследовать модель чата» — то же значение, что даёт ей
      // строка настроек в расширении. null здесь означает ровно это.
      model: modelId || null,
      promptPrefixRef: { scope: SCOPE, cell: NATIVE_CELL, slot: slotId },
    };
  }

  // ── Каталог заготовок — его здесь больше нет ──────────────────────────────
  //
  // Ряд пилюль заготовок снят со страницы (09.12.2026): список заготовок
  // (prompts-admin, действие presets) страница не спрашивает и
  // lex-action-presets.js не грузит. Заготовки живут только в расширении.
  // nativeTurnConfig выше остался для хода, который уходит снова из очереди
  // неотправленного прежней сборки.

  // ── Dictation ─────────────────────────────────────────────────────────────
  //
  // The SAME server route the extension uses (background.js
  // LEX_DICTATION_TRANSCRIBE → llm-proxy `openai-asr`), reached directly
  // because there is no service worker here to relay through. The server holds
  // the OpenAI key, prices the call from public.models.audio_hour, writes the
  // `dictation` row and debits the balance — so there is nothing to bill on
  // this side and nothing to write.
  // ── Живая диктовка ────────────────────────────────────────────────────────
  //
  // Тот же сервер и тот же разговор, что у расширения (`dictation-live`),
  // ТОЛЬКО без воркера посередине: держать сокет здесь некому, кроме самой
  // страницы. Реле — общий кусок с воркером расширения
  // (lex-dictation-relay.js): открыть, переложить, закрыть, прибрать за
  // неудачным стартом. Здесь только своё: пропуск, адрес и доставка кадров по
  // шине страницы.
  // ── Прямой режим (docs/spec/30-voice.md, «Прямой режим на устройстве») ──
  //
  // Тот же модуль, что в воркере расширения (lex-direct-mode.js): дверь
  // ключей, рецепты, очередь отчётов. Воркера здесь нет, поэтому ключи
  // поставщиков живут в памяти и хранилище страницы, а вызовы поставщиков
  // идут из неё же (CORS: что поставщик странице не отдаёт, идёт путём через
  // сервер — список в спецификации). Очередь — в хранилище страницы, вкладки
  // делят её под замком (navigator.locks).
  // Один запрос к серверу — не дольше 15 с (повисший сервер не держит
  // очередь); нет пропуска — сбой связи, повтор позже, а не отказ сервера.
  // Пропуск — не дольше 10 с (аренда записи очереди длиннее суммы).
  const DIRECT_DOOR_TIMEOUT_MS = 15000;
  const DIRECT_PASS_TIMEOUT_MS = 10000;
  async function directDoor(url, body, timeoutMs) {
    let passTimer = null;
    const token = await Promise.race([
      A.validToken().catch(() => null),
      new Promise((res) => { passTimer = setTimeout(() => res(null), DIRECT_PASS_TIMEOUT_MS); }),
    ]).finally(() => clearTimeout(passTimer));
    if (!token) throw new Error('no pass yet');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), Number(timeoutMs) > 0 ? Number(timeoutMs) : DIRECT_DOOR_TIMEOUT_MS);
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: { apikey: A.anonKey(), Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
        signal: ctl.signal,
      });
      return { status: resp.status, json: await resp.json().catch(() => ({})) };
    } finally { clearTimeout(timer); }
  }
  // The account of the stored session — its owner, not «a valid pass now»:
  // while the pass is being renewed after a network failure it is the same
  // person, and the queue must not take that for a sign-out. The held
  // key-door answer is this account's only.
  async function directAccount() {
    const s = A.session();
    if (!s || !s.access_token) return null;
    if (s.user && s.user.id) return s.user.id;
    try { return JSON.parse(atob(s.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub || null; } catch (_) { return null; }
  }
  const directStore = {
    get: (k) => WcStore.one(k, undefined),
    set: (k, v) => WcStore.set({ [k]: v }),
    remove: (k) => WcStore.remove([k]),
  };
  const directMode = global.LexDirectMode.create({
    store: directStore,
    call: (door, body, opts) => directDoor(`${A.supabaseUrl()}/functions/v1/llm-proxy/${door}`, body, opts && opts.timeoutMs),
    voiceCmd: (body) => directDoor(`${A.supabaseUrl()}/functions/v1/voice-cmd`, body),
    signedIn: async () => !!(await directAccount()),
    account: directAccount,
    lock: (global.navigator && navigator.locks && typeof navigator.locks.request === 'function')
      ? (fn) => navigator.locks.request('lex-direct-queue', fn) : null,
    // The recipes of this page's presses, fetched ahead (lex-direct-mode.js
    // warm): the dictation — the same model and knobs the mic sends
    // (wc-composer.js startRecording: readDictationKnobs, the model through
    // the recognizer catalog, live or file by its row). Video audio is not
    // transcribed on the page.
    warm: async () => {
      const dict = await readDictationKnobs().catch(() => ({ model: null, knobs: {} }));
      const route = await global.LexDictationCatalog.route(dict.model, global.LexModelRegistry.defaultDictationModel);
      const out = route.ok ? [{ kind: route.live ? 'dictation-live' : 'dictation', body: { model: route.model, knobs: dict.knobs || {} } }] : [];
      // Real-time transcribe: the live recognizer beside the file one, by the body its line sends (wc-composer.js, words.listen).
      const words = global.LexLiveWords, twin = route.ok && !route.live && words && words.realTime() ? words.twin(route.model) : null;
      if (twin) out.push({ kind: 'dictation-live', body: { model: twin, knobs: dict.knobs || {} } });
      // The agent Scribe on the Mac (wc-mac-dictation.js): its own recognizer and knobs, from the agent's settings —
      // the press of right Cmd+Space sends that body, not the chat microphone's.
      try {
        const mac = global.LexMacDictation && typeof global.LexMacDictation.recipe === 'function' ? await global.LexMacDictation.recipe() : null;
        if (mac && !out.some((x) => x.kind === mac.kind && JSON.stringify(x.body) === JSON.stringify(mac.body))) out.push(mac);
      } catch (err) { fault('direct mode: the recipe of the Mac dictation', err); }
      // The voice: the bodies the page announced and pressed lately
      // (wc-voice.js warmDirect, LexDirectMode.createVoiceCalls).
      try { if (global.WcVoice && typeof global.WcVoice.directWarmList === 'function') out.push(...(await global.WcVoice.directWarmList())); } catch (err) { fault('direct mode: the recipes of the voice', err); }
      return out;
    },
    log: (l) => console.log(TAG, l),
  });
  // Другой человек вошёл или вышел (хранилище прошлого стёрто, wc-wipe.js) —
  // память модуля читается заново. Узнаём его по владельцу сохранённой
  // сессии; тот же человек с пропуском на обновлении — не смена.
  async function directReady() {
    directMode.seeAccount(await directAccount());
    return directMode;
  }
  const directKick = () => { directReady().then((d) => d.ensure()).then(() => directMode.warm()).then(() => directMode.flush()).catch((err) => fault('direct mode: the start', err)); };
  // the second wave of the start (LexBusy.afterStart): the first screen does not need the key door
  if (global.LexBusy && global.LexBusy.afterStart) global.LexBusy.afterStart(directKick); else directKick();
  // A frame of a tile whose chat is off the screen fetches nothing ahead at a return to the app: its turn comes when its
  // tile is on the screen (WC_LOOKED above). Ten kept chats made ten sets of recipes under the first press (04.12.2026).
  try { document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ccLooked) directKick(); }); } catch (_) { /* no document here */ }
  // A dictation setting changed (the owner's published set arrived, another
  // tab wrote it) — the next press sends another body: its recipe now.
  let directWarmTimer = null;
  WcStore.subscribe((changes) => {
    if (!changes || !Object.keys(changes).some((k) => /^knobDictation/.test(k))) return;
    clearTimeout(directWarmTimer);
    directWarmTimer = setTimeout(() => { directReady().then((d) => d.warm()).catch((err) => fault('direct mode: the recipes after a setting', err)); }, 300);
  });
  global.WcDirect = { ready: directReady, mode: directMode, store: directStore };

  const liveRelay = global.LexDictationRelay.create({
    token: () => A.validToken(),
    baseUrl: () => A.supabaseUrl(),
    // Прямой режим: сокет к поставщику по рецепту; null — путь через сервер.
    direct: async (config) => global.LexDirectProviders.liveDictation(await directReady(), config, { log: (l) => console.log(TAG, l) }),
    emit: (_ctx, msg) => WcBus.broadcast(msg),
    // Диктовка стоит денег — баланс на экране устарел.
    onFinal: () => WcBus.broadcast({ type: 'WC_BALANCE_CHANGED' }),
    log: (line) => console.log(TAG, line),
  });
  global.LexDictationRelay.TYPES.forEach((type) => {
    WcBus.on(type, async (m) => {
      // Живая диктовка тоже знает свою беседу: ключ открытой беседы уезжает в
      // настройках сессии, и сервер пишет его в строку расхода. Новой беседы
      // ещё нет — заводим её здесь (openForPaidWork), иначе деньги диктовки
      // не попали бы ни в одну беседу.
      // The agent «Диктовка» (config.noChat) has no conversation: its money is not a chat's.
      if (type === 'LEX_DICTATION_LIVE_START' && m && m.config && m.config.noChat) {
        const { noChat: _n, ...config } = m.config;
        m = Object.assign({}, m, { config });
      } else if (type === 'LEX_DICTATION_LIVE_START' && m) {
        const key = await openForPaidWork();
        if (key) m = Object.assign({}, m, { config: Object.assign({}, m.config || {}, { chatKey: key }) });
      }
      return liveRelay.handle(type, m, {});
    });
  });

  // Платная работа до первого сообщения (диктовка) тоже принадлежит беседе:
  // её строка расхода несёт ключ беседы, и по нему деньги входят в итог. Ключа
  // до первого сообщения нет — заводим беседу сейчас, тем же путём, что голос
  // (WC_ENSURE_SESSION), и говорим интерфейсу, какая беседа открыта: первое
  // сообщение уйдёт в неё же, а не заведёт вторую.
  async function openForPaidWork() {
    if (openId) return openId;
    try {
      const sid = await ensureSession();
      if (sid == null) return null;
      const key = WcHistory.keyForSession(sid);
      chatBorn(key);
      setOpen(key, []);
      WcBus.broadcast({ type: 'WC_CONVERSATION_OPENED', id: key });
      return key;
    } catch (err) {
      console.warn(TAG, 'conversation for paid work not opened:', err && err.message);
      fault('new chat: its session', err);
      return null;
    }
  }

  // Каталог распознавалок диктовки — строки public.models
  // (lex-dictation-catalog.js). Пропуск здесь, поэтому и источник каталога для
  // микрофона страницы — здесь.
  global.LexDictationCatalog.setSource(async () => global.LexDictationCatalog.fetchRows({
    baseUrl: A.supabaseUrl(), apikey: A.anonKey(), token: await A.validToken(),
  }));
  // The last catalog read stays in this browser: the first press after opening the page has it at
  // once instead of waiting for the base (lex-dictation-catalog.js, setKeep).
  global.LexDictationCatalog.setKeep({
    read: () => { try { return JSON.parse(global.localStorage.getItem('lexDictationCatalog') || 'null'); } catch (_) { return null; } },
    write: (v) => { try { global.localStorage.setItem('lexDictationCatalog', JSON.stringify(v)); } catch (_) { /* storage off */ } },
  });
  // The text models of the menus — rows of the same table (lex-text-models.js). The last rows read stay in this browser
  // and are laid at once; a frame of a tile reads nothing itself: the page writes the rows, the frame hears the storage.
  const TEXT_MODELS_KEY = 'lexTextModels';
  const inFrame = global.parent && global.parent !== global;
  if (!inFrame) {
    global.LexTextModels.setSource(async () => global.LexDictationCatalog.fetchRows({
      baseUrl: A.supabaseUrl(), apikey: A.anonKey(), token: await A.validToken(), path: global.LexTextModels.PATH,
    }));
  }
  global.LexTextModels.setKeep({
    read: () => { try { return JSON.parse(global.localStorage.getItem(TEXT_MODELS_KEY) || 'null'); } catch (_) { return null; } },
    write: (v) => { try { global.localStorage.setItem(TEXT_MODELS_KEY, JSON.stringify(v)); } catch (_) { /* storage off */ } },
  });
  if (inFrame) global.addEventListener('storage', (e) => { if (e.key === TEXT_MODELS_KEY) global.LexTextModels.recall(); });
  // Заранее, при загрузке страницы: на нажатии микрофона каталог тогда уже в
  // памяти. Не вошёл ещё — не страшно, нажатие прочитает его само. Второй волной старта (LexBusy.afterStart): первому
  // экрану каталог не нужен.
  const secondWave = (fn) => { if (global.LexBusy && global.LexBusy.afterStart) global.LexBusy.afterStart(fn); else fn(); };
  secondWave(() => global.LexDictationCatalog.load());
  secondWave(() => global.LexTextModels.load());

  WcBus.on('WC_DICTATE', async (m) => {
    const token = await A.validToken();
    if (!token) throw Object.assign(new Error('Sign in to dictate.'), { lexSignIn: true });

    const bin = atob(m.base64 || '');
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const mime = m.mimeType || 'audio/webm';
    // Модель диктовки — ручка настроек ('Диктовка' в разделе Transcription),
    // одна на все поверхности. Своего окна настроек у страницы нет: значение
    // приезжает опубликованным набором владельца, как и остальные ручки.
    //
    // Ни списка допустимых имён, ни запасного имени здесь НЕТ намеренно:
    // список — каталог распознавалок в базе (lex-dictation-catalog.js),
    // запасное имя — реестр моделей. Своя копия разошлась бы с ними на первой
    // же смене модели, что уже случилось однажды с прошитым
    // 'gpt-4o-mini-transcribe'.
    // m.dict — a dictation that is not the chat's (the agent «Диктовка» on the Mac, wc-mac-dictation.js): its own
    // recognizer and knobs, and no chat of its own (m.noChat) — its money is not a conversation's.
    const dict = (m.dict && typeof m.dict === 'object') ? { model: m.dict.model || null, knobs: m.dict.knobs || {} }
      : await readDictationKnobs().catch(() => ({ model: null, knobs: {} }));
    const apiModel = global.LexDictationCatalog.normalize(dict.model, global.LexModelRegistry.defaultDictationModel);
    // Остальные ручки полосы «Диктовка» уезжают КАК ЕСТЬ, в meta: что из них
    // примет распознавалка, умолчания и несовместимые сочетания решает сервер.

    // The extension can hardcode `recording.webm` because it only ever records
    // in Chrome. Here the recorder is whatever the platform gives us, and on
    // iOS that is audio/mp4 — MediaRecorder in WebKit does not produce WebM at
    // all. OpenAI picks the container from the FILENAME, so a .webm name on an
    // mp4 body is a rejected transcription on the one platform this page exists
    // for. The extension is derived from the mime type instead.
    const EXT = {
      'audio/webm': 'webm', 'audio/mp4': 'mp4', 'audio/m4a': 'm4a', 'audio/x-m4a': 'm4a',
      'audio/mpeg': 'mp3', 'audio/mpga': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
      'audio/ogg': 'ogg', 'audio/flac': 'flac',
    };
    const base = String(mime).split(';')[0].trim().toLowerCase();
    const ext = EXT[base] || 'webm';

    const form = new FormData();
    form.append('file', new File([bytes], 'recording.' + ext, { type: base }));
    form.append('model', apiModel);
    // Беседа — открытая; новой ещё нет — заводится здесь (openForPaidWork):
    // деньги диктовки принадлежат беседе, в которую уйдёт надиктованное.
    // m.chatKey — a recording asked for again later (wc-dictation-kept.js): its own chat's, whatever is open now.
    const convKey = m.noChat ? null : (m.chatKey || await openForPaidWork());
    const ref = m.noChat ? (m.ref || null) : (convKey || null);
    form.append('meta', JSON.stringify({
      sessionId,
      callType: 'dictation',
      surface: 'standalone',
      // В meta, а не полями формы: meta сервер снимает до пересылки
      // поставщику (и сервер прошлой версии тоже — незнакомое поле формы
      // OpenAI встретил бы отказом).
      knobs: dict.knobs,
      // Строку в базе, по которой считается цена, называет сервер: он же
      // выбирает поставщика по имени модели, а распознавалок теперь две разных
      // фирмы. Прошитый здесь префикс назвал бы Google строкой OpenAI.
      pageType: 'text',
      // Строка в balance_ledger получает ref вида `<call_type>:<videoId>`, и с
      // null здесь она читалась как «dictation:» — списание, привязанное ни к
      // чему. Расширение эту же грабку уже проходило. Видео тут нет вовсе, но
      // беседа есть, и назвать её — единственное осмысленное содержимое хвоста.
      videoId: ref,
      // Та же беседа полным ключом: сервер пишет её в строку расхода
      // (calls.chat_key), как у расширения.
      chatKey: convKey || null,
      durationMs: m.durationMs,
    }));

    // Прямой режим: распознавалка — напрямую по рецепту, отчёт — очередью.
    // Одна попытка; не вышло — тот же вызов путём через сервер ниже.
    {
      const d = await global.LexDirectProviders.dictateFile(await directReady(), {
        model: apiModel, knobs: dict.knobs, blob: new Blob([bytes], { type: base }), base64: m.base64 || '', mime: base,
        fileName: 'recording.' + ext, durationMs: m.durationMs,
        tag: { sessionId, surface: 'standalone', pageType: 'text', videoId: ref, chatKey: convKey || null },
      });
      // The provider's answer broke off after it began: no second job.
      if (d && d.failed) throw new Error('Dictation failed: ' + (d.error || 'the answer broke off') + '. Try again.');
      if (d) return { ok: true, text: d.text, direct: true, model: apiModel };
    }
    // Под-путь назван по действию человека: за ним и OpenAI, и Google, а
    // выбирает между ними сервер по имени модели.
    const resp = await core.proxyFetchMultipart('dictation', form, token);
    // Рост текста: сервер отдаёт поток провайдера и в конце свой кадр с ценой.
    // Куски уезжают в интерфейс через шину — тем же способом, каким туда
    // попадает ответ учителя, — а вернувшееся значение остаётся авторитетом:
    // провайдер по ходу потока правит уже сказанное.
    // Поток включает сервер (ручка «Рост текста» у модели, которая его умеет) —
    // смотрим на ответ, а не на то, что просили.
    if (/text\/event-stream/i.test(resp.headers.get('content-type') || '')) {
      let text = '';
      const reader = resp.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split(/\r?\n\r?\n/);
        buf = parts.pop() || '';
        for (const part of parts) {
          let evName = null;
          const dataLines = [];
          for (const line of part.split(/\r?\n/)) {
            if (line.startsWith('event:')) evName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          const data = dataLines.join('\n');
          if (!data || data === '[DONE]' || evName === 'lex_proxy_done') continue;
          let j; try { j = JSON.parse(data); } catch (_) { continue; }
          if (j.type === 'transcript.text.delta' && typeof j.delta === 'string') text += j.delta;
          else if (j.type === 'transcript.text.done' && typeof j.text === 'string') text = j.text;
          else continue;
          WcBus.broadcast({ type: 'WC_DICTATE_DELTA', requestId: m.requestId || null, textSoFar: text });
        }
      }
      WcBus.broadcast({ type: 'WC_BALANCE_CHANGED' });
      return { ok: true, text: text.trim(), model: apiModel };
    }
    const bodyText = await resp.text();
    if (!resp.ok) {
      // 402 is "no money", not "could not hear you" — say the one the reader
      // can act on.
      if (resp.status === 402) throw new Error('Not enough balance for dictation.');
      // 429 — места в очереди платных вызовов аккаунта сервер ждал до 30 с и
      // не дождался (или занят поставщик): человеку — общее «сервис занят»,
      // а не сырое тело ответа.
      if (resp.status === 429) {
        const busy = new Error((typeof LexErrorText !== 'undefined' && LexErrorText.busy)
          ? LexErrorText.busy() : 'The service is overloaded right now. Please try again in a minute.');
        busy.lexBusy = true;
        throw busy;
      }
      throw new Error(bodyText.slice(0, 160) || ('HTTP ' + resp.status));
    }
    // An answer that is no transcription is a refusal, not silence: silence takes the recording away without a word.
    let text = null;
    try { const j = JSON.parse(bodyText); if (j && typeof j.text === 'string') text = j.text; } catch (err) { fault('dictation: the answer is no JSON', err); }
    if (text === null) throw new Error('the answer could not be read');
    // Dictation costs money, so the balance on screen is now stale.
    WcBus.broadcast({ type: 'WC_BALANCE_CHANGED' });
    return { ok: true, text, model: apiModel };
  });

  let profiChat = null;
  // The feed of Extended Mind that is open: its key and its session (lex_em_feed_open).
  let emFeed = null;

  // An edit or a Retry selects its new version at the press (chat_edit_head_at_press.sql), but the copies of the chat
  // this device keeps (lex-reads.js) still hold the version it replaces with the answer under it: the chat opened
  // during the wait drew them before the server's answer (06.12.2026, the stopped answer on the screen again). They go
  // at the press; the next reading of the chat keeps the chat as the server has it now.
  function forgetChatCopies(key) {
    const c = WcHistory.copies;
    if (!key || !c) return;
    for (const name of ['list_turns', 'folder_item', 'lex_folder_turns']) c.forget(name, { p_chat_key: key });
    const order = /^__lex_profi__(\d+)$/.exec(key);
    if (order) c.forget('profi_item', { p_order: order[1] });
  }

  async function runSend(m) {
    // The number of the press, from the first moment: a Stop pressed while this turn still prepares goes by it.
    if (m.opId) pressOps.set(m.requestId, String(m.opId));
    // Слот приезжает С ХОДОМ: имя на кнопке и то, что уходит модели, обязаны
    // относиться к одной и той же заготовке.
    //
    // ⚠️ ОТКАЗ, А НЕ ТИХАЯ ПОДМЕНА. Ход, объявленный заготовкой, но приехавший
    // без слота, дальше по этой функции превратился бы в ОБЫЧНЫЙ вопрос: ниже
    // всюду стоит `native ? … : …`, и promptRef молча стал бы ячейкой чата.
    // Человек нажал бы «Лимерик», заплатил и получил ответ учителя — то есть
    // совсем не то, что просил. Ровно это запрещает правило «отказ вместо
    // ответа без инструкции», и на стороне расширения оно уже стоит.
    if (m.mode === 'native' && !m.slotId) {
      throw new Error('This action preset is no longer available. Reopen the chat and try again.');
    }
    const native = (m.mode === 'native') ? nativeTurnConfig(m.slotId, m.modelId) : null;
    // Порядок важен: модель, выбранная кнопкой под ответом (повтор с другой моделью), сильнее и режима, и
    // текущей настройки. Без неё — выбор «+» в момент нажатия: отправка, правка и повтор (06.12.2026).
    // Выбор — того чата, куда идёт вопрос (2026-12-31), а не того, что на экране: сообщение с файлами уходит, когда человек уже
    // в другом чате.
    const modelId = m.modelOverride || (native && native.model) || await activeModelId(m.conversationId);
    // An order chat of Profi.ru sends its tree and only the new message (below): 40a803474 took the model of order
    // chats away together with this name, and every send threw «inProfi is not defined».
    // By its key too: a message whose files went up while the person left its chat is still that chat's turn.
    const inProfi = !!(profiChat && m.conversationId === profiChat.key)
      || !!(m.conversationId && (WcHistory.isFolderKey(m.conversationId) || (global.LexProfi && global.LexProfi.isChatKey(m.conversationId))));
    // Модель хода — ленте: ею подписана кнопка модели под ответом.
    WcBus.broadcast({ type: 'WC_TURN_MODEL', requestId: m.requestId, modelId });

    // The key is minted on the FIRST message, from the session row id. Before
    // that the conversation is not a row anywhere — which is why a brand-new
    // chat has no id for the sidebar to show.
    let convId = m.conversationId;
    let awayTurns = null;
    let awaySession = null;
    if (!convId) {
      // The session row made while the message was written (WC_PREPARE), when there is one.
      const ahead = preparedSession;
      preparedSession = null;
      const pre = ahead ? await ahead : null;
      sessionId = pre != null ? pre : null;
      const sid = await ensureSession();
      convId = WcHistory.keyForSession(sid);
      chatBorn(convId);
      setOpen(convId, []);
    } else if (openId !== convId && m.away) {
      // A turn to a chat not on the screen (the arrow of a recording pressed in another chat, wc-app.js sendAway): its own
      // list, the open chat's state untouched — what the page has open (openId, its session, its turns) stays the open
      // chat's for its dictation and its next turn. The turn is paid and written under its chat's session (turnSessionId).
      awayTurns = normalizeTurns((await WcHistory.conversation(convId)).lesson);
      awaySession = sessionOfChat.get(convId) ?? ((emFeed && emFeed.key === convId) ? emFeed.sessionId : WcHistory.sessionIdOfKey(convId));
    } else if (openId !== convId) {
      // Opened from history in another tab, or the page reloaded mid-thread.
      const conv = await WcHistory.conversation(convId);
      setOpen(convId, conv.lesson, conv.apart);
    }
    // A Retry with another model and a preset are for their answer alone; any other question leaves the chat its model.
    if (!m.modelOverride && !native) keepAsked(convId, modelId).catch((err) => fault('model: the chat keeps the one it is asked with', err));

    // Ход заготовки «учитель видит» — ход той же беседы: тот же ключ, тот же
    // список для учителя. Под этим ключом сервер ведёт строки хода, на него же
    // докладывается путь картинки.
    //
    // Отдельный разговор заготовки — своя беседа. Переспрос в ней приходит с её
    // ключом (m.threadKey) и её списком; нажатие пилюли уходит как обычно, а
    // куда ход лёг, сервер скажет первым кадром (apartKey) — тогда вопрос и
    // ответ переезжают из списка урока в беседу заготовки.
    const apartOwn = (m.threadKey && global.LexApart && global.LexApart.belongsTo(m.threadKey, convId)) ? m.threadKey : null;
    let writeKey = apartOwn || convId;
    let buf = apartOwn ? (openApart.get(apartOwn) || []) : (awayTurns || openTurns);
    if (apartOwn && !openApart.has(apartOwn)) openApart.set(apartOwn, buf);

    const prompt = await WcStore.get(['activeChatPromptId']);
    const slot = prompt.activeChatPromptId || 'chatB1';
    const knobs = await readKnobs();

    // Уиды пары. И отправка, и «заново» считают их из номера операции — из того
    // же числа и по тому же правилу их считает сервер, который эти строки и
    // пишет. Странице уиды нужны для ПАМЯТИ: под ними ход лежит в буфере
    // контекста, и оттуда их берёт следующее «заново» (replacesUid), — поэтому
    // в памяти обязан лежать тот же уид, что и в базе.
    const isRegen = m.act === 'regen';
    // Edit in place (chat_edit_in_place.sql): a new version of the message m.replacesUid. The server reads the chat up
    // to that message itself (meta.tree); the memory of the context loses the message and what came after it, and gets
    // them back if not a word of the new answer came — the old version is then still the selected one on the server.
    const isEdit = m.act === 'edit' && typeof m.replacesUid === 'string' && !!m.replacesUid && !!m.opId;
    const opId = m.opId ? String(m.opId) : null;
    // An edit or a Retry: the message it replaces and what came after it leave the copies of the chat at the press; the
    // turn goes into them at its end, and what was there comes back when not a word came (WcHistory.cutCopies). A copy
    // the page cannot name (an order chat whose number it was not told) goes whole, as before.
    const copyOrder = profiChat && profiChat.key === writeKey ? profiChat.order : null;
    const cutFrom = isEdit ? m.replacesUid : (isRegen ? (m.assistantUid || null) : null);
    let copiesCut = null;
    if ((isRegen || isEdit) && opId) {
      if (cutFrom && (copyOrder || !(global.LexProfi && global.LexProfi.isChatKey(writeKey)))) {
        copiesCut = WcHistory.cutCopies(writeKey, copyOrder, cutFrom).catch((e) => { console.warn(TAG, 'copies at the press:', e && e.message); forgetChatCopies(writeKey); return []; });
      } else forgetChatCopies(writeKey);
    }
    // Вопрос при переспросе НЕ трогается: он тот же, и уид у него тот же.
    const userUid = isRegen ? m.userUid : (opId ? global.LexTurnId.userTurnUid(opId) : WcHistory.newUid());
    // Ответ при переспросе — НОВЫЙ, со своим уидом: сервер заводит новую
    // строку, а прежнюю помечает заменённой. Оставь мы в памяти уид прежнего
    // ответа, следующее «заново» попросило бы заменить строку, которая уже
    // заменена. Без номера операции сервер ход не ведёт, строки не будет
    // нигде, и уид живёт только в памяти — тогда при переспросе он прежний.
    const assistantUid = opId
      ? global.LexTurnId.assistantTurnUid(opId)
      : ((isRegen && m.assistantUid) || WcHistory.newUid());
    // Время авторства вопроса — от НАЖАТИЯ, и оно уезжает серверу в meta;
    // время ответа считает сам сервер (lex_turn_begin), разводя пару по тому
    // же правилу, что turnAuthoredAt: при равной метке тайбрейк по уиду
    // поставил бы ':a' перед ':u' — ответ над вопросом.
    // Уиды пары — ленте: по ним встаёт цена хода, которую сервер отдаёт по
    // готовому уиду реплики (list_chat_money).
    WcBus.broadcast({ type: 'WC_TURN_UIDS', requestId: m.requestId, userUid: isRegen ? null : userUid, assistantUid });
    const opAt = opId ? global.LexTurnId.turnAuthoredAt(m.pressedAt) : null;
    const authoredAt = opAt ? new Date(opAt.userAt).toISOString() : new Date().toISOString();
    // The pictures of the message, all of them as pictures (WcAttach.MAX_PICTURES; the rest of the files went as files).
    const pictures = (Array.isArray(m.images) ? m.images : []).filter((a) => a && a.base64).slice(0, WcAttach.MAX_PICTURES);

    if (pictures.length && !global.LexModelRegistry.visionSupported(modelId)) {
      // Loud, before any money moves. Sending a picture to a model that cannot
      // see it costs the same as sending it to one that can, and the answer
      // would just be about the text.
      throw new Error('This model does not read images. Remove the attachment or switch models.');
    }

    // Нажатие заготовки, которая по списку пилюль ведёт отдельный разговор:
    // вопрос в список урока НЕ кладётся вовсе — ни на время, ни на случай
    // обрыва. Иначе оборванный до первого кадра ход (нет денег, отказ
    // поставщика, сеть) оставил бы фразу в списке, и следующий обычный вопрос
    // унёс бы её учителю. Серверу вопрос уходит последней репликой, как всегда;
    // куда его положить, решает первый кадр (apartKey — в беседу заготовки,
    // без него — в урок: режим поменяли после того, как пришёл список).
    // Sent while Lex answers in this chat (m.queue, chat_queue.sql): the server reads the chat itself and keeps the
    // message behind the answer, or runs it at once when the answer is over. Its place in the chat is the server's: the
    // memory of the context is read anew at the next send (openId below), not added to here.
    const queued = m.queue === true && !!opId && !isRegen && !isEdit;
    if (queued) { openId = null; queuedSends.add(m.requestId); }
    const apartPress = !isRegen && !apartOwn && m.mode === 'native' && m.presetMode === 'separate';
    const question = { role: 'user', text: m.text, uid: userUid, ...(isRegen && m.attachments ? { attachments: m.attachments } : {}) };
    let placed = !apartPress && !queued;
    let editTail = null;
    if (isEdit) {
      const at = buf.findIndex((t) => t.uid === m.replacesUid);
      editTail = at >= 0 ? buf.splice(at) : [];
    }
    if (placed) buf.push(question);

    // Everything the model sees, inline. There is no server-side thread to
    // chain onto — every text surface ships the whole conversation now.
    //
    // The pictures ride as neutral blocks beside the text: the text block must come first (the server writes its prompt
    // prefix into it), the data is bare base64 with no `data:` prefix. Older turns keep their text only, except the
    // pictures of the conversation when this message has none (carryPictures).
    //
    // A message of pictures or files alone has no words: in the history, and as the question of another answer, it stands
    // by the mark in their place (LexFileAttach.turnText, as the server's). The new message is not marked: what the
    // server reads of it is the words of the person.
    const messages = (placed ? buf : buf.concat([question])).map((t) => ({
      role: t.role, content: t.role === 'user' && (t !== question || isRegen) ? global.LexFileAttach.turnText(t.text, t.attachments) : t.text,
    }));
    // Обещания загрузки картинок в бакет, по картинке; пусто, когда картинок нет.
    let uploading = [];
    if (pictures.length) {
      messages[messages.length - 1] = {
        role: 'user',
        content: wordsBlock(m.text, !!m.mode || !!(Array.isArray(m.files) && m.files.length)).concat(pictures.map((a) => ({ type: 'image', mime: a.mime, data: a.base64 }))),
      };
      await rememberTurnImages(userUid, pictures);
      // Загрузка в бакет идёт ПАРАЛЛЕЛЬНО с запросом к учителю: ответ модели
      // всё равно дольше. Забираем её ниже, ровно в момент записи реплики.
      uploading = pictures.map((a) => WcAttach.upload(a.key, writeKey));
      attaching.add(userUid);
    } else if (!isEdit && !inProfi && !WcHistory.isEmFeedKey(writeKey) && global.LexModelRegistry.visionSupported(modelId)) {
      // A turn of the tree (an order chat, a chat of the folders, a feed) carries its own message only: the server reads the rest.
      await carryPictures(placed ? buf : buf.concat([question]), messages, modelId, !!m.mode).catch((err) => fault('send: the pictures of the chat for the model', err));
    }

    // Files of this message (lex-file-attach.js): uploaded when picked, their paths known. The
    // server is told HOW MANY attachments the message carries (meta.attachments) and waits for the
    // paths on the question's row before it tells the model; so the whole list — the pictures, once
    // their uploads are in, and the files — is reported right after the press, again and again until
    // the server has written the row (attachEarly), not after the answer.
    const files = (!isRegen && Array.isArray(m.files)) ? m.files.filter((f) => f && f.path).slice(0, 10) : [];
    if (files.length) question.attachments = files;
    const attachCount = files.length ? Math.min(10, files.length + pictures.length) : 0;
    let attachStop = false;
    let attachingFiles = null;
    // The records of the pictures that got into the bucket, in their order; `refs` — the same with the keys of this browser.
    let uploadWhy = null;
    const pictureRecords = async () => {
      const ups = await Promise.all(uploading.map((p) => p.catch(() => null)));
      const list = [];
      const refs = [];
      ups.forEach((up, i) => {
        const a = pictures[i];
        const ok = !!(up && up.ok && up.path);
        if (!ok) uploadWhy = uploadWhy || (up && up.reason) || 'failed';
        refs.push(ok ? { ...a, path: up.path } : a);
        if (ok) list.push({ kind: 'image', path: up.path, mime: a.mime, width: a.width, height: a.height });
      });
      if (list.length) question.attachments = list.concat(files);
      return { list, refs };
    };
    // A message sent while Lex answers (queued) reports its pictures the same way, right after their uploads: it has
    // no row while it waits, and the server keeps the list on its entry in the queue (attach_to_turn, chat_queue_whole.sql).
    if (files.length || (queued && pictures.length)) {
      attachingFiles = (async () => {
        const list = (await pictureRecords()).list.concat(files);
        if (!list.length) return false;   // no picture got into the bucket: nothing to report
        return global.LexFileAttach.attachEarly(() => WcHistory.attach(writeKey, userUid, list), { stop: () => attachStop });
      })();
    }

    // Ответ копится по ходу потока ради ПАМЯТИ: на DONE он ляжет в буфер
    // контекста, и следующий вопрос понесёт его без похода за ним. Строку в
    // аккаунте наполняет сервер из того же потока. Подписка снимается
    // завершающим событием и никогда не остаётся висеть.
    let answer = '';
    const unsubscribe = WcBus.subscribe(async (msg) => {
      if (msg.requestId !== m.requestId) return;
      // Ведёт ли сервер этот ход — заголовок ответа, то есть РАНЬШЕ первого
      // куска (proxyFetch в lex-teacher-core.js). Нужен ровно одному месту:
      // «стопу», который докладывает число увиденных знаков по номеру
      // операции. На то, что ляжет в память и на экран, он не влияет.
      if (msg.type === 'STREAM_SERVER_TURN') {
        ledOf.set(m.requestId, !!msg.serverTurn);
        if (msg.serverTurn && msg.opId) serverOps.set(m.requestId, String(msg.opId));
        return;
      }
      // Вопрос из выбранных слов в том виде, в каком его собрал сервер и
      // прочитал учитель. В память беседы ложится он, а не видимый текст:
      // следующий ход обязан прислать ровно то же начало беседы (кэш у
      // поставщика) и тот же вопрос. На экране по-прежнему видимый текст.
      //
      // У хода заготовки тем же кадром приходит замена (laterText) — как этот
      // вопрос прочтёт учитель на следующих ходах: короткая строка и фраза. В
      // список ложится она: промпта заготовки в нём не бывает.
      if (msg.type === 'STREAM_USER_TEXT' && (msg.laterText || msg.userText)) {
        question.text = msg.laterText || msg.userText;
        const q = buf.find((t) => t.uid === userUid);
        if (q) q.text = question.text;
        // Ход ушёл в отдельный разговор заготовки: вопрос — из списка урока в
        // беседу заготовки; ответ ляжет туда же. Учитель его не увидит.
        const apartKey = (typeof msg.apartKey === 'string' && global.LexApart
          && global.LexApart.belongsTo(msg.apartKey, convId)) ? msg.apartKey : '';
        if (apartKey && buf === openTurns) {
          const i = openTurns.findIndex((t) => t.uid === userUid);
          const moved = i >= 0 ? openTurns.splice(i, 1) : [];
          if (!openApart.has(apartKey)) openApart.set(apartKey, []);
          buf = openApart.get(apartKey);
          buf.push(...moved);
          writeKey = apartKey;
        }
        if (!placed) { buf.push(question); placed = true; }
        return;
      }
      if (msg.type === 'STREAM_CHUNK' && msg.text) { answer += msg.text; return; }
      if (msg.type !== 'STREAM_DONE' && msg.type !== 'STREAM_ERROR' && msg.type !== 'STREAM_QUEUED') return;
      serverOps.delete(m.requestId);
      pressOps.delete(m.requestId);
      ledOf.delete(m.requestId);
      unsubscribe();
      await ended(msg).finally(() => attaching.delete(userUid));
    });
    const ended = async (msg) => {
      // A turn refused before its first word has no row on the server: nothing to attach to.
      if (msg.type === 'STREAM_ERROR' && !answer) attachStop = true;
      // A message behind the answer: its list goes to its entry in the queue or to its row, whatever came of the request.
      if (queued) {
        if (!attachingFiles) return;
        const landed = await attachingFiles.catch(() => false);
        if (!landed) { console.warn(TAG, 'queued message: its pictures and files were not attached'); fault('send: the files of a waiting message not attached'); }
        const { refs } = await pictureRecords();
        if (refs.length && landed) await rememberTurnImages(userUid, refs).catch((err) => fault('send: the pictures marked as kept', err));
        return;
      }
      // Нажатие отдельного разговора без первого кадра: куда лёг ход, сервер
      // не сказал. В список урока не кладётся ни вопрос, ни ответ — учитель
      // их не должен увидеть; беседу заготовки перечитает следующее открытие.
      if (!placed) return;
      // Переспрос не дал ни слова (отказ, «стоп» до первого слова): прежний
      // ответ остался в беседе на сервере — возвращаем пару в контекст.
      const restore = isEdit ? editTail : m.restoreOnFail;
      if (!answer && Array.isArray(restore)) {
        const i = buf.findIndex((t) => t.uid === userUid);
        if (i >= 0) buf.splice(i, 1);
        buf.push(...restore);
        if (copiesCut) WcHistory.putBackCopies(await copiesCut).catch((e) => console.warn(TAG, 'copies back:', e && e.message));
        return;
      }
      // The turn into the copies of its chat, as the feed holds it now: a reload a moment after the end (a new version of
      // the page) draws it from the copy, not the chat as it was before the turn (07.12.2026). A turn of the server only
      // (its rows are the server's), in the chat itself (not a separate conversation of a preset), ended, not refused.
      // An answer followed after a break (msg.followed) holds here only what came before it: the chat read again has it.
      if (opId && msg.type === 'STREAM_DONE' && !msg.followed && writeKey === convId && !WcHistory.isEmFeedKey(writeKey)) {
        Promise.resolve(copiesCut).then(() => WcHistory.turnIntoCopies({
          chatKey: writeKey, order: copyOrder, userUid: isRegen ? null : userUid, assistantUid, opId,
          question: m.text || '', answer, at: opAt ? opAt.userAt : Date.now(), stopped: !!msg.stopped, cutFrom,
        })).catch((e) => console.warn(TAG, 'the turn into the copies:', e && e.message));
      }
      // A partial answer is kept: the provider produced those tokens and the
      // account was billed for them, so throwing them away would be throwing
      // away something already paid for.
      //
      // В базу отсюда не пишется НИЧЕГО — ни вопрос, ни ответ. Обе строки
      // завёл и наполнил сервер по ходу того же потока; при «заново» он же
      // написал новый ответ своим уидом и пометил прежний заменённым; на
      // «стопе» урезал по числу увиденных знаков (WC_STOP ниже). Здесь
      // остаётся только ПАМЯТЬ — буфер контекста для следующего вопроса.
      //
      // modelId рядом с ходом — ТОЛЬКО в памяти: строку пишет сервер, и модели
      // в ней нет (list_turns её не отдаёт). Следствие честное и записано в
      // журнале: повтор хода, ПЕРЕЖИВШЕГО перезагрузку, идёт текущей моделью,
      // потому что чем он был отвечен — не сохранено нигде.
      if (answer) buf.push({ role: 'assistant', text: answer, uid: assistantUid, model: modelId });
      // Шторка бесед обновляется ВСЕГДА, как только поток закрыт: список ведёт
      // сервер, и у него беседа уже изменилась (новая строка списка, свежее
      // время последней реплики) — ждать картинку ниже ей незачем.
      WcBus.broadcast({ type: 'WC_CONVERSATIONS_CHANGED' });
      // Картинка — единственное, что страница о реплике докладывает. Пути в
      // бакете сервер не знает (файл ушёл в attach-upload мимо него), и путь
      // едет командой на строку вопроса — ту же, что завёл сервер.
      //
      // Отказ на любом шаге не отменяет ничего: сообщение уже ушло, ответ уже
      // на экране. Максимум, что теряется, — картинка останется только в этом
      // браузере. Местная отметка о пути ставится только после того, как
      // сервер его принял, — по той же причине, что в backfillTurnImages:
      // поставленная раньше, она вывела бы реплику из добора.
      // The files' list went right after the press (attachingFiles above), the picture in it.
      if (attachingFiles) {
        const landed = await attachingFiles.catch(() => false);
        if (!landed) { console.warn(TAG, 'files not attached: the server has no row for this turn'); fault('send: the files not attached, no row of the turn'); }
        const { refs } = await pictureRecords();
        if (refs.length && landed) await rememberTurnImages(userUid, refs).catch((err) => fault('send: the pictures marked as kept', err));
        return;
      }
      if (!uploading.length) return;
      try {
        const { list, refs } = await pictureRecords();
        if (list.length < uploading.length) {
          WcUI.toast(uploadWhy === 'quota'
            ? 'Картинка осталась только на этом устройстве: место для файлов закончилось.'
            : 'Картинка осталась только на этом устройстве: не удалось сохранить её на сервере.');
          if (!list.length) return;
        }
        const landed = await WcHistory.attach(writeKey, userUid, list);
        if (!landed) {
          // Строки нет — сервер этот ход не завёл (ход без номера операции или
          // оборван до того, как поставщик принял запрос). Тогда и вопроса в
          // беседе нет, и прикладывать путь не к чему.
          console.warn(TAG, 'picture path not attached: the server has no row for this turn');
          fault('send: the picture not attached, no row of the turn');
          return;
        }
        await rememberTurnImages(userUid, refs);
      } catch (err) {
        console.warn(TAG, 'picture path not reported:', err && err.message);
        fault('send: the picture not told to the server', err);
      }
    };

    if (opId) turnFates.set(m.requestId, { opId, chatKey: writeKey, text: '' });
    core.streamExplainWord(
      '',                       // word — a chat turn has none
      null, null, null,
      CONNECTION_ID,
      m.requestId,
      null,                     // providerId — the registry is the authority
      modelId,
      null,                     // clickId
      {
        isChatTurn: true,
        // A pointer, not text: the prompt itself lives in the server catalogue
        // and llm-proxy injects it. Sending an empty systemPrompt instead would
        // be worse than sending nothing — the adapters gate on truthiness and
        // providers reject an empty system role. The same teacher prompt on a
        // preset turn: the preset rides as a one-turn prefix below.
        promptRef: { scope: SCOPE, cell: 'chatPrompts', slot },
        // The lower half of the instruction, chosen by content type. Same pair
        // the extension's main chat sends.
        promptContentRef: { scope: SCOPE, cell: 'contentTypePrompts', slot: 'text' },
        // Промпт заготовки — указателем-приставкой: сервер вклеит его внутрь
        // вопроса только на этом ходу.
        ...(native ? { promptPrefixRef: native.promptPrefixRef } : {}),
        promptId: slot,
        pageType: 'text',
        // МАТЕРИАЛ УРОКА. Ключ, по форме которого сервер решает, что за материал
        // у беседы. Поле уезжает всегда — в том числе на путях, где номера
        // операции нет.
        materialKey: writeKey,
        messages,
        text: m.text,
        // Места выбранных слов: вопрос из них собирает сервер.
        ...(m.picks ? { picks: m.picks } : {}),
        ...(!m.picks && m.pickFrom ? { pickBlockFrom: String(m.pickFrom) } : {}),
        surface: 'standalone',
        source: 'webchat',
        ...(awaySession != null ? { turnSessionId: awaySession } : {}),
        asks: 1,   // this build draws the window of a button (ask:<n>, lex-draft-box.js): the base may put one
        turnIndex: buf.length - 1,
        // An order chat is built by the server: the monitor writes turns into it too. So is
        // a feed of Extended Mind: the database writes its entries into it.
        // An edit too: the server reads the chat up to the edited message, its own chain, not this page's list.
        ...((inProfi || isEdit || queued || WcHistory.isEmFeedKey(writeKey)) ? { tree: true, messages: messages.slice(-1) } : {}),
        // quick — this page shows the quick reply under a waiting message (chat_quick_reply.sql, WcThread.quickReply): the server
        // asks the second copy of the model only for an app that says so — the model that works is told he has read that reply.
        ...(queued ? { queue: true, quick: true } : {}),
        // Reply in the feed of questions: the turns of the questions this message is about.
        ...(Array.isArray(m.emReply) && m.emReply.length ? { emReply: m.emReply.slice(0, 30) } : {}),
        // Reply in an order chat: the message this word to Lex answers, by its turn (В7.26); quoteText — the piece of it.
        ...(typeof m.quoteUid === 'string' && m.quoteUid ? { quoteUid: m.quoteUid,
          ...(typeof m.quoteText === 'string' && m.quoteText ? { quoteText: m.quoteText } : {}) } : {}),
        // The screen the word was said on (the field over any screen, its pill — STANDARD.md В7.166; 18.12.2026): what screen,
        // the thing and its number, the text seen. The server gives the model a note about this message (screen-note.ts).
        ...(m.screen && typeof m.screen === 'object' && typeof m.screen.kind === 'string' && m.screen.title ? { screen: {
          kind: m.screen.kind, title: String(m.screen.title).slice(0, 200), place: String(m.screen.place || ''),
          text: String(m.screen.text || '').slice(0, 2000),
          ...(m.screen.id ? { id: String(m.screen.id) } : {}), ...(m.screen.agent ? { agent: String(m.screen.agent) } : {}) } } : {}),
        // How many attachments the message carries, when a file is among them, and the records of the
        // files (lex-file-attach.js): the server names them to the model before it speaks.
        ...(attachCount ? { attachments: attachCount, files } : {}),
        // Номер операции и всё, что серверу нужно, чтобы вести эту переписку
        // самому. chatKey — ключ, под которым строки реально ложатся (в
        // meta.videoId рядом уезжает обрезанный ключ, беседу он не адресует).
        // Пустой opId значит «этот ход сервер не ведёт».
        ...(opId ? {
          opId,
          chatKey: writeKey,
          act: isRegen ? 'regen' : isEdit ? 'edit' : 'send',
          authoredAt,
          // Какой ответ заменяет «заново». Без него сервер переспрос не ведёт:
          // «последняя реплика учителя» — не тот же ответ, когда открыто второе
          // устройство. An edit — which message of the owner it changes.
          ...((isRegen || isEdit) && m.replacesUid ? { replacesUid: String(m.replacesUid) } : {}),
        } : {}),
      },
      convId,
      knobs
    );

    return { ok: true, conversationId: convId };
  }

  // A send that broke before its request left the page (a release once threw «inProfi is not defined» at every one).
  const sendTold = (m) => runSend(m).catch((err) => { fault('send: the question to Lex did not leave the page', err); throw err; });
  WcBus.on('WC_SEND', sendTold);

  // ── Ready before the press (WC_PREPARE) ──────────────────────────────────────────────────────
  // The person began a message in a NEW chat (the first letter, the dictation button): its session
  // row is made now, while they write — the first message of a new chat paid it between the press
  // and the request (100–160 ms, measured 23.11.2026). The next send of a new chat on this page takes
  // it (runSend); made once, kept until a send takes it. An open chat has its session: nothing to do.
  // The same first letter readies Claude Code for the chat's next turn (16.12.2026, ccPrepare: a main chat or a new one,
  // a model of Claude, once a minute per chat) — its start of 3–5 s goes while the person writes, as on the iPhone.
  let preparedSession = null;
  WcBus.on('WC_PREPARE', async () => {
    ccPrepare(openId || agentNewKey || null, 'letter');
    if (!agentNewKey && !openId && sessionId == null && !preparedSession) {
      // the send makes its own then, and says so when it cannot
      preparedSession = WcHistory.createSession().catch((err) => { fault('new chat: its session ahead', err); return null; });
    }
    return { ok: true, session: !!preparedSession };
  });

  // ── The fate of a message after a break (chat_turn_fate.sql) ─────────────────────────────
  // The connection broke (the laptop slept, the network changed, not a word in 15 seconds), or the
  // server has this number already (a Retry of a message that did reach it, 409 duplicate_op).
  // That is no refusal: the server writes the answer to its end on its own (llm-proxy). So the page
  // asks the server what became of the message by its number (lex_op_state): written — the answer
  // goes on in the same bubble to its end; still being taken — it waits; not there — the message
  // stays as not sent, and Retry goes with the same number, so the server never answers one message
  // twice. Nothing is asked on a timer: the fate is read at once, at every signal «chat» of the
  // answer, when the channel is open again without its journal, and when the server has been silent
  // as long as it gives the answer itself (LexTurnFollow.follow). The same rule as the iPhone
  // (ChatStore.followAfterBreak).
  const NOT_THERE = 'Lex did not get this message.';

  function isBreak(msg) {
    if (/duplicate_op/.test(String(msg.error || ''))) return true;
    // Only the core's own end of a stream says what kind it was (lex-teacher-core.js): no status
    // of the server and no watchdog — the connection broke.
    if (!Object.prototype.hasOwnProperty.call(msg, 'httpStatus')) return false;
    // The computer is offline: the request never left, the server cannot have it — «No connection»
    // at once instead of asking a server that cannot be reached.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    return msg.timeout === true || msg.httpStatus == null;
  }

  // The same follower takes an answer the page did not send or no longer holds (fate.follow: the
  // chat opened again mid-answer, a reload, another device — chat_turn_live.sql, WC_FOLLOW below):
  // it starts from what the server's read showed, draws the steps of the work as the stream draws
  // them, and ends quietly (lost) when the server no longer writes the answer.
  async function followAfterBreak(requestId, broken) {
    const fate = turnFates.get(requestId);
    if (!fate || fate.following) return;
    fate.following = true;
    if (fate.follow) console.log(TAG, 'following the answer the server writes', fate.opId);
    else console.warn(TAG, 'the answer broke off — asking the server what became of the message', fate.opId);
    // The reading, the signal, the deadline and the ladder are the one rule of lex-turn-follow.js.
    const run = global.LexTurnFollow.follow({
      op: fate.opId,
      chat: fate.chatKey,
      seen: { text: fate.text, stepSeq: fate.stepSeq, stepDone: !!fate.stepDone, uid: fate.uid || null },
      known: !!fate.follow,
      read: () => WcHistory.opState(fate.opId),
      signals: global.WcSignals || null,
      // The server leads this turn: Stop tells it how much was seen (WC_STOP).
      onBegun: () => serverOps.set(requestId, fate.opId),
      // The words that came and the step of the work it is at (the grey line, as the stream draws
      // it — WcThread.tool).
      onText: (text) => { if (fate.stopping) return; fate.text += text; WcBus.broadcast({ type: 'STREAM_CHUNK', requestId, text }); },
      onStep: (step) => {
        fate.stepSeq = step.seq;
        fate.stepDone = step.done === true;
        // its place in the words (pos) and its number: a step whose number jumps over steps not seen makes the thread read
        // the steps of the answer (WcThread.tool, followed)
        WcBus.broadcast({ type: 'STREAM_TOOL', requestId, phase: 'start', id: step.id || '', name: step.name, label: step.label, line: step.line, cc: step.cc,
          seq: step.seq, followed: true, ...(step.pos != null ? { pos: step.pos } : {}) });
        // The step has ended (lex_turn_live `done`): its words leave the sign under the answer (LexTurnWork).
        if (step.done) WcBus.broadcast({ type: 'STREAM_TOOL', requestId, phase: 'done', id: step.id || '', name: step.name, ok: true });
      },
      // The helpers at work (chat_turn_live_helpers.sql) as the stream says them (STREAM_HELPER): how many steps, the one it
      // is at, how long; a helper gone from the list since the last reading is over.
      onHelpers: (hs) => {
        const was = fate.helpers || new Set();
        const now = new Set();
        for (const h of hs) {
          now.add(String(h.id));
          const since = Date.parse(h.since || '');
          WcBus.broadcast({ type: 'STREAM_HELPER', requestId, kind: 'helper', id: String(h.id), steps: Number(h.steps) || 0,
            ms: Number.isFinite(since) ? Math.max(0, Date.now() - since) : 0, now: h.now || null, status: 'running', label: h.label || '' });
        }
        for (const id of was) if (!now.has(id)) WcBus.broadcast({ type: 'STREAM_HELPER', requestId, kind: 'helper', id, status: 'done' });
        fate.helpers = now;
      },
    });
    // The handler of WC_FOLLOW reaches the follow through these: a frame of the same answer drawn
    // anew hands it the words it shows (run.seen), so none is drawn twice.
    fate.run = run;
    fate.stop = () => { fate.stopped = true; run.stop('stopped here'); };
    // Leaving the chat of a followed answer is not Stop: the follower only stops listening. Marked at
    // once: a WC_FOLLOW of the same answer that comes before this follow has wound up starts a new
    // one, never takes this ended one for alive.
    fate.quit = () => { fate.quitted = true; run.stop('quit'); };
    const lost = { type: 'STREAM_DONE', requestId, followed: true, lost: true };
    let end = null;
    let gaveUp = false;
    try {
      const r = await run.done;
      if (r.end === 'stopped here') end = { type: 'STREAM_DONE', requestId, stopped: true };
      else if (r.end === 'done' || r.end === 'stopped') end = { type: 'STREAM_DONE', requestId, stopped: r.end === 'stopped', followed: true };
      else if (r.end === 'lost') end = lost;
      // The turn read a message waiting behind it: the answer followed is closed, its words go on in a new one (the page
      // reads the chat anew and follows that one).
      else if (r.end === 'moved') end = { type: 'STREAM_DONE', requestId, followed: true, moved: true };
      else if (r.end === 'none') end = fate.follow ? lost : Object.assign({}, broken, { error: NOT_THERE });
      else if (r.end === 'silent') {
        // No word from the server: no connection. Retry with the same number is safe; the turn is
        // asked again when the connection is back (followLate).
        gaveUp = true;
        end = fate.follow ? lost : broken;
      }
    } finally {
      // A follower that left takes nothing of the one that came in its place under the same request.
      const mine = turnFates.get(requestId) === fate;
      if (mine) turnFates.delete(requestId);
      stoppedByUser.delete(requestId);
      if (fate.follow && mine) serverOps.delete(requestId);
    }
    if (end && end.type === 'STREAM_ERROR') notAnswered(end, gaveUp ? 'no_word' : 'not_there');
    if (end) WcBus.broadcast(end);
    if (gaveUp && !fate.follow) followLate(fate.opId, fate.chatKey);
  }

  // An answer the server writes now, drawn from its read (WcThread.renderTurns): followed by its
  // number to its end — the words, the steps, the end — through the database's signal «chat» and its
  // fate (lex_op_state) read at the signal. One follower per answer: a second call takes over the
  // first one's place with what the new frame shows, so no word is drawn twice.
  WcBus.on('WC_FOLLOW', (m) => {
    if (!m || !m.requestId || !m.opId) return { ok: false };
    const opId = String(m.opId);
    // Stopped on this page: nothing of it is followed.
    if (global.LexStop && global.LexStop.turns.stopped(opId) === true) return { ok: false };
    const text = String(m.text || '');
    for (const [rid, f] of turnFates) {
      if (!f.follow || f.opId !== opId) continue;
      if (rid === m.requestId && !f.quitted) {
        f.text = text;
        if (m.stepSeq != null) { f.stepSeq = m.stepSeq; f.stepDone = m.stepDone === true; }
        if (f.run) { f.run.seen.text = text; if (m.stepSeq != null) { f.run.seen.stepSeq = m.stepSeq; f.run.seen.stepDone = m.stepDone === true; } }
        return { ok: true };
      }
      if (f.quit) f.quit();
    }
    turnFates.set(m.requestId, { opId, chatKey: m.chatKey || null, text, stepSeq: m.stepSeq == null ? null : m.stepSeq, stepDone: m.stepDone === true, follow: true, uid: m.uid || null });
    serverOps.set(m.requestId, opId);
    followAfterBreak(m.requestId, null).catch((err) => {
      console.warn(TAG, 'following an answer:', err && err.message);
      fault('answer: followed from the server', err);
      turnFates.delete(m.requestId);
      WcBus.broadcast({ type: 'STREAM_DONE', requestId: m.requestId, followed: true, lost: true });
    });
    return { ok: true };
  });
  // The cross and Send now of a message waiting behind the answer (llm-proxy queue-drop / queue-now, chat_queue_steer.sql):
  // { status, read? } as the server answers; { status: 'error' } — no answer.
  WcBus.on('WC_QUEUE_STEER', async (m) => {
    const what = m && m.what === 'now' ? 'now' : 'drop';
    if (!m || !m.op) return { status: 'error' };
    try {
      const r = await directDoor(`${A.supabaseUrl()}/functions/v1/llm-proxy/queue-${what}`, { op: String(m.op) }, 10000);
      return r && r.status === 200 && r.json && r.json.status ? r.json : { status: 'error' };
    } catch (_) { return { status: 'error' }; }
  });
  // The person left the chat of a followed answer: no end comes on the screen; the chat open again
  // follows the answer anew from the server's read.
  WcBus.on('WC_UNFOLLOW', (m) => {
    const f = m && turnFates.get(m.requestId);
    if (f && f.follow) { if (f.quit) f.quit(); else turnFates.delete(m.requestId); }
    return { ok: true };
  });

  // A turn broken off while the server could not be asked: the cut answer and the red line stay until
  // the server is heard. Asked again when the connection is back — a signal of the chat (or the channel
  // back after a break), the computer online, the page shown again. Written there — the open chat is
  // read anew (WC_TURN_LATE, wc-app.js) and shows the server's answer; not there — forgotten. The same
  // rule as the iPhone (ChatStore.reconcileLate).
  function followLate(opId, chatKey) {
    let done = false;
    let asking = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (follower) follower.stop();
      try { global.removeEventListener('online', ask); } catch (_) { /* no window */ }
      try { global.document && global.document.removeEventListener('visibilitychange', ask); } catch (_) { /* no document */ }
      clearTimeout(expiry);
    };
    async function ask() {
      if (done || asking) return;
      if (global.document && global.document.visibilityState === 'hidden') return;
      asking = true;
      try {
        const s = await WcHistory.opState(opId).catch(() => null);
        if (!s || done) return;
        if (s.status === 'none') { finish(); return; }
        if (s.status === 'begun' && s.state !== 'streaming') {
          finish();
          console.warn(TAG, 'the broken-off answer is on the server — the chat is read anew', opId);
          WcBus.broadcast({ type: 'WC_TURN_LATE', chatKey, opId });
        }
      } finally { asking = false; }
    }
    const signals = global.WcSignals;
    const follower = signals && typeof signals.follow === 'function'
      ? signals.follow(['chat', 'chats'], (sig) => {
        const p = sig && sig.payload;
        if (!sig || (p && (p.op === opId || p.chat === chatKey))) ask();
      })
      : null;
    try { global.addEventListener('online', ask); } catch (_) { /* no window */ }
    try { global.document && global.document.addEventListener('visibilitychange', ask); } catch (_) { /* no document */ }
    // A page left open for hours does not keep asking about an old turn.
    const expiry = setTimeout(finish, 30 * 60 * 1000);
  }

  // The order chat (or the chat of a person, a group, an agent) that is open: its key. The model that comes with it is the
  // monitor's or the agent's, for the work without Gennady: his question goes by the chat's own (WC_TEXT_MODEL).
  WcBus.on('WC_PROFI_CHAT', (m) => {
    // The number of the order of an order chat: its copy (profi_item) is kept by it (WcHistory.turnIntoCopies).
    profiChat = m && m.key ? { key: m.key, order: m.order || null } : null;
    return true;
  });

  // The feed of Extended Mind that opens: its key and its session.
  WcBus.on('WC_EM_FEED', (m) => {
    emFeed = m && m.key ? { key: m.key, sessionId: m.sessionId != null ? Number(m.sessionId) : null } : null;
    return true;
  });
  // The earlier history (the reader reached the top of the feed): the next reading of the feed takes one page more.
  WcBus.on('WC_EM_EARLIER', (m) => { if (m && m.key) WcHistory.emEarlier(m.key); return true; });

  // К чему привязана беседа — страница или видео. null, если ни к чему.
  WcBus.on('WC_ATTACHMENT', async (m) => {
    if (!m || !m.id) return null;
    // Вид и адрес приходят СТРОКОЙ СПИСКА (list_chats), а не выводятся из формы
    // ключа: догадка здесь однажды уже сочиняла youtube-адрес для страницы.
    return WcHistory.attachmentOf(m.id, m.hint || null);
  });

  // ── Переспрос последнего ответа выбранной моделью ──────────────────────────
  //
  // Кнопка модели под последним ответом (lex-answer-row.js). Тот же вопрос, тот
  // же контекст без последней пары, модель — выбранная в меню, и только на этот
  // ответ: activeModelId не трогается, следующий вопрос уйдёт моделью по
  // умолчанию. Ход ведёт сервер (act 'regen' + уид заменяемого ответа): он
  // проверяет, что ответ есть в беседе, заводит новый и помечает прежний
  // заменённым. Расширение и айфон делают то же самое.
  //
  // Переспрашивается ТОЛЬКО последний ответ. Повтор середины беседы осиротил бы
  // всё, что после него. Ответ заготовки — такой же: что вопрос задан
  // заготовкой, сервер знает сам (по заменяемому ответу) и отправит его снова с
  // её промптом, своим текстом вместо замены.
  WcBus.on('WC_REGENERATE', async (m) => {
    // Ответ отдельного разговора заготовки переспрашивается в её беседе: пара —
    // из её списка, ключ хода — её ключ (runSend по m.threadKey).
    const apartKey = (m.threadKey && openApart.has(m.threadKey)) ? m.threadKey : null;
    const buf = apartKey ? openApart.get(apartKey) : openTurns;
    if (!buf.length) throw new Error('Nothing to retry.');
    const last = buf[buf.length - 1];
    if (!last || last.role !== 'assistant') throw new Error('The last turn is not an answer.');
    const prev = buf[buf.length - 2];
    if (!prev || prev.role !== 'user') throw new Error('No question to repeat.');

    // Пара выкидывается из контекста: runSend положит вопрос обратно сам, а
    // ответ — когда придёт новый. Модель должна увидеть ровно то, что видела в
    // прошлый раз. `dropLastPair` в расширении делает то же самое.
    buf.pop();
    buf.pop();
    const userUid = prev.uid;
    const assistantUid = last.uid;
    // The model: the one picked in the menu under the answer; without a pick — the model and level of «+» at this press
    // (06.12.2026: a turn goes with exactly the level «+» shows — a Retry after Stop too, not the level of the answer it
    // replaces). The answer's own model only when this window has no choice at all.
    let modelOverride = m.modelId || null;
    if (!modelOverride) {
      try { await activeModelId(openId); } catch (_) { modelOverride = last.model || null; }
    }
    const opId = (global.LexTurnId && assistantUid) ? global.LexTurnId.newOpId() : null;

    try {
      return await sendTold({
        requestId: m.requestId,
        conversationId: openId,
        ...(apartKey ? { threadKey: apartKey } : {}),
        text: prev.text,
        images: [],
        attachments: prev.attachments || null,
        modelOverride,
        userUid,
        assistantUid,
        act: 'regen',
        opId,
        pressedAt: Date.now(),
        replacesUid: assistantUid,
        // Не удалось — прежняя пара возвращается в контекст: на сервере она
        // осталась на месте, и следующий вопрос обязан её видеть.
        restoreOnFail: [prev, last],
      });
    } catch (err) {
      if (buf[buf.length - 1] && buf[buf.length - 1].uid === userUid) buf.pop();
      buf.push(prev, last);
      throw err;
    }
  });

  // Voice needs a bound session BEFORE the call is minted: llm-proxy refuses a
  // voice SDP whose meta carries no session id, because voice_sessions.session_id
  // must never be null — that is exactly what keeps the billing listener able to
  // charge. Same session as the text conversation, so a spoken turn and a typed
  // one land in one thread.
  WcBus.on('WC_ENSURE_SESSION', async () => {
    const id = await ensureSession();
    const key = id != null ? WcHistory.keyForSession(id) : null;
    chatBorn(key);
    return { ok: id != null, sessionId: id, conversationId: key };
  });

  // Голосовая реплика — тоже реплика, но в базу её кладёт не страница, а
  // слушатель voice-watch на сервере (docs/PLAN-SERVER-HISTORY.md §6): он сам
  // получает расшифровку от поставщика и пишет её под уидом 'voice:<item_id>'.
  // Здесь пачка ложится ТОЛЬКО В ПАМЯТЬ — в контекст следующего текстового
  // вопроса, чтобы учитель помнил, о чём только что говорили, не дожидаясь,
  // пока слушатель допишет, а страница перечитает беседу.
  WcBus.on('WC_APPEND_TURNS', async (m) => {
    if (!m.conversationId || !Array.isArray(m.turns) || !m.turns.length) return { ok: false };
    if (openId !== m.conversationId) setOpen(m.conversationId, openTurns);
    // Уид — тот же 'voice:<item_id>', что у ленты (wc-app.js) и у слушателя:
    // по нему реплика в памяти и строка на сервере — одна и та же, а не две.
    for (const t of m.turns) {
      openTurns.push({ role: t.role, text: t.text, uid: t.uid ? String(t.uid) : WcHistory.newUid() });
    }
    // Список бесед ведёт сервер. Слушатель мог ещё не дописать, но сообщить
    // сейчас дешевле, чем оставить беседу в шторке без свежего времени до
    // следующего события.
    WcBus.broadcast({ type: 'WC_CONVERSATIONS_CHANGED' });
    return { ok: true, appended: m.turns.length };
  });

  // Переписка открытой беседы — для голоса Google (webchat/wc-voice.js): он,
  // как в расширении, досылает её учителю после подключения. Только роль и
  // текст; беседа не та, что открыта, — пусто.
  WcBus.on('WC_OPEN_TURNS', async (m) => {
    if (!m || !m.conversationId || openId !== m.conversationId) return { ok: true, turns: [] };
    const turns = openTurns
      // The text of a news item reaches voice from the server, on every path.
      .filter((t) => t && t.origin !== 'news')
      .filter((t) => t && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string' && t.text.trim())
      .map((t) => ({ role: t.role, content: t.text }));
    return { ok: true, turns };
  });

  // News (lex-news.js): database functions and the one server call.
  WcBus.on('WC_NEWS_RPC', (m) => WcHistory.rpc(m.name, m.args, m.signal));
  WcBus.on('WC_NEWS_POST', (m) => WcHistory.newsPost(m.kind, m.body));
  // The card of a person (lex-person.js, В7.41): one door of the server for the card, Edit and the marks.
  WcBus.on('WC_PERSON', (m) => WcHistory.personCard(m.body));
  WcBus.on('WC_MESSAGE_AT', (m) => WcHistory.messageAt(m.event, m.chatKey));
  // A chat of a folder: Send to the person (folder-send), and one page more of its past.
  WcBus.on('WC_FOLDER_SEND', (m) => WcHistory.folderSend(m.body));
  // A voice message to the person (29.11.2026): the recording uploaded, then folder-send with it — Telegram only.
  WcBus.on('WC_FOLDER_SEND_VOICE', (m) => WcHistory.folderSendVoice(m.chatKey, m.blob, m.duration, m.opts));
  // The branch «who is this» of a new person: a word to the model of that question, or Confirm (folder-whois).
  WcBus.on('WC_FOLDER_WHOIS', (m) => WcHistory.folderWhois(m.body));
  // The section «Agents»: the list (no body), a new task chat, a word, «read», the agent's model (folder-agents).
  WcBus.on('WC_FOLDER_AGENTS', (m) => WcHistory.folderAgents((m && m.body) || null));
  // The blocks «Today» of the main page (lex-today.js): one read of the edge function today, the copy kept by it.
  WcBus.on('WC_TODAY', () => WcHistory.today());
  // The layout of the board (lex-board.js): its read and its write, in the account (home_layout.sql).
  WcBus.on('WC_HOME_LAYOUT', (m) => WcHistory.homeLayout((m && m.space) || 'today'));
  WcBus.on('WC_HOME_LAYOUT_PUT', (m) => WcHistory.homeLayoutPut(m && m.body));
  // The section «Calendar»: a read of the calendar (sub, query) or a write (body) through the edge function calendar. The
  // section reads again on the signal «calendar» of the base (its frame follows the channel of signals), never on a timer.
  WcBus.on('WC_CALENDAR', (m) => WcHistory.calendar((m && m.sub) || '', (m && m.query) || null, (m && m.body) || null));
  // The section «Shopping list»: the list (no body) and a change (shopping).
  WcBus.on('WC_SHOPPING', (m) => WcHistory.shopping((m && m.body) || null));
  // «Docs» (wc-docs.js): a read or a change of the function docs; the beacon of a closing tab runs before the first await.
  WcBus.on('WC_DOCS', (m) => WcHistory.docs(m.sub || '', m.query || null, m.body || null));
  WcBus.on('WC_DOCS_BEACON', (m) => WcHistory.docsBeacon(m.body));
  WcBus.on('WC_DOCS_UPLOAD', (m) => WcHistory.docsUpload(m.file, m.opts));
  WcBus.on('WC_FOLDER_EARLIER', (m) => { if (m && m.key) WcHistory.folderEarlier(m.key); return true; });
  // Edit of a message that went to a person (message-edit).
  WcBus.on('WC_MESSAGE_EDIT', (m) => WcHistory.messageEdit(m.body));
  // A reaction on a message at a person (message-react).
  WcBus.on('WC_MESSAGE_REACT', (m) => WcHistory.messageReact(m.body));
  // Delete of one's own message that went, for everyone (message-delete).
  WcBus.on('WC_MESSAGE_DELETE', (m) => WcHistory.messageDelete(m.body));

  // Stop of an answer. The record of it goes to the server first and is asked again till the server took it (LexStop.deliver);
  // the stream is cut right after the record has left the page; from the press on the answer is stopped for every reading of
  // the chat (LexStop.turns). → { ok, accepted } — accepted ends when the server took the Stop, or rejects with why not.
  WcBus.on('WC_STOP', async (m) => {
    const id = m.requestId;
    const S = global.LexStop;
    const seen = Math.max(0, Math.round(Number(m.seenChars)) || 0);
    const fate = turnFates.get(id);
    const following = !!(fate && fate.following);
    const going = following || inflightStreams.has(id) || pressOps.has(id);
    // СКОЛЬКО ЗНАКОВ ЧЕЛОВЕК УСПЕЛ УВИДЕТЬ — отдельным стуком, до обрыва.
    // Текста не шлём: ответ у сервера уже есть, мы сообщаем только длину. У
    // страницы печатающего буфера нет, поэтому увиденное — это весь пришедший
    // текст, и его длину считает лента (WcThread.seenChars).
    //
    // По номеру хода ВСЕГДА, кроме хода, о котором заголовок ответа прямо сказал
    // «не сервер»: стоп, нажатый раньше заголовка или после обрыва до заголовка,
    // уходит по номеру нажатия, и сервер, ещё не занявший номер, модель не зовёт
    // (LexTurnId.stopOp, chat_stop_before_start.sql).
    const op = global.LexTurnId.stopOp(
      ledOf.has(m.requestId) ? ledOf.get(m.requestId) : null,
      serverOps.get(m.requestId) || pressOps.get(m.requestId) || (fate && fate.opId) || m.opId || null);
    if (!going && !op) return { ok: false, error: 'There is nothing to stop.' };
    // Marked BEFORE the abort: the abort is what produces the error, and a
    // mark set afterwards would lose the race with it.
    if (going && !following) stoppedByUser.add(id);
    if (following) fate.stopping = true;
    let accepted = Promise.resolve(null);
    if (op) {
      S.turns.stop(op, seen, m.answerUid || null);
      let left;
      const issued = new Promise((done) => { left = done; });
      accepted = S.deliver((ms) => WcHistory.reportStopped(op, seen, () => left(), ms)).then((r) => { S.turns.taken(op); return r; });
      accepted.catch((err) => { console.warn(TAG, 'stop not taken:', err && err.message); fault('stop: not taken by the server', err); });
      // A few microtasks: the pass is in memory. One that is being renewed does not hold the screen.
      await Promise.race([issued, accepted.catch(() => { /* told above */ }), new Promise((done) => setTimeout(done, 300))]);
    }
    // What it was may have ended meanwhile.
    const now = turnFates.get(id);
    const entry = inflightStreams.get(id);
    if (now && now.following) now.stop();
    else if (entry && entry.abort) entry.abort(new DOMException('Stopped by user', 'AbortError'));
    // The core has not registered the request yet (the page still prepares it): the mark makes it abort the
    // request before the fetch (lex-teacher-core.js, stopBeforeStart), and the turn ends as stopped.
    else if (pressOps.has(id)) inflightStreams.set(id, { stopBeforeStart: true, requestId: id });
    // Nothing of it is read by this page any more: the screen ends as stopped.
    else WcBus.broadcast({ type: 'STREAM_DONE', requestId: id, stopped: true });
    return { ok: true, accepted };
  });

  WcBus.on('WC_MODELS', async () => {
    const reg = (global.LexModelRegistry && global.LexModelRegistry.modelRegistry) || {};
    const items = Object.keys(reg).map((id) => ({ id, label: reg[id].label || id, provider: reg[id].provider }));
    let active = null;
    try { active = await activeModelId(openId); } catch (_) { active = null; }
    return { ok: true, items, activeId: active };
  });

  // Top-up is the checkout page of the same site. The extension opens it with
  // chrome.tabs.create; on a page this is a plain window.open, which is also
  // the only form a native shell can intercept.
  // ── Пополнение ────────────────────────────────────────────────────────────
  //
  // ⚠️ НА САЙТ ЗА ДЕНЬГАМИ БОЛЬШЕ НЕ ХОДИМ. Раньше здесь был
  // `window.open('https://lex-me.club/checkout/')`, и внутри приложения это
  // приводило к тому, на что жаловался владелец: страница открывалась в Safari,
  // а Safari — отдельная программа со своим хранилищем, и вход туда не
  // доезжает. Человек, вошедший в чат, читал «Please sign in first».
  //
  // Расширение эту развилку прошло 2026-08-12 (коммит 6762a1b) и ушло от неё
  // совсем: сумма выбирается на месте, сервер зовётся напрямую, и открывается
  // касса ПРОВАЙДЕРА, а не наша страница. Здесь то же самое, и это заодно
  // закрывает вопрос безопасности: передавать сессию некуда, потому что
  // передавать её больше некому.
  //
  // Границы (10…200) — вежливость: настоящую проверку делает сервер и отвечает
  // 400 и на 9.99, и на 250, что бы ни прислал клиент.
  WcBus.on('WC_CREATE_PAYMENT', async (m) => {
    const token = await A.validToken();
    if (!token) return { ok: false, error: 'not_signed_in' };
    const resp = await fetch(A.supabaseUrl() + '/functions/v1/payments-webhook/create', {
      method: 'POST',
      headers: {
        apikey: A.anonKey(),
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ amount: Number(m.amount), lang: 'ru' }),
    });
    const j = await resp.json().catch(() => ({}));
    if (!resp.ok || !j.checkout_url) {
      return { ok: false, error: (j && j.error) || ('HTTP ' + resp.status) };
    }
    return { ok: true, checkoutUrl: j.checkout_url, orderId: j.order_id || null };
  });

  // Единственный источник правды о зачислении — вебхук провайдера: /status
  // отвечает paid только после того, как вебхук записал credited_at. Возврат
  // человека на страницу «оплата прошла» подтверждением НЕ считается.
  WcBus.on('WC_PAYMENT_STATUS', async (m) => {
    const token = await A.validToken();
    if (!token) return { ok: false, paid: false };
    const resp = await fetch(A.supabaseUrl() + '/functions/v1/payments-webhook/status', {
      method: 'POST',
      headers: {
        apikey: A.anonKey(),
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ order: m.orderId }),
    });
    const j = await resp.json().catch(() => ({}));
    return { ok: resp.ok, paid: !!(resp.ok && j && j.paid) };
  });

  // Выход уносит с этого устройства ВСЁ, что связано с аккаунтом: беседы и их
  // кэши, картинки сообщений, настройки, адоптированное с сервера. Иначе
  // следующий вошедший видит чужое — ровно то, что и происходило.
  // Пропуск снимается ПЕРВЫМ: чистка не зависит от сети, а вот запрос на выход
  // из GoTrue — да, и упасть он не должен оставить страницу и с данными, и без
  // выхода.
  WcBus.on('WC_SIGN_OUT', async () => {
    await A.signOut();
    // Прямой режим: ключи поставщиков, рецепты и очередь отчётов — прочь.
    try { await directMode.wipe(); } catch (err) { fault('sign out: the keys of the direct mode', err); }
    try { await WcWipe.run('sign out'); } catch (err) { console.warn(TAG, 'wipe:', err && err.message); fault('sign out: the data of the account', err); }
    sessionId = null;
    preparedSession = null; // the prepared row is this account's: another sign-in makes its own
    setOpen(null, []);
    return { ok: true };
  });

  global.WcBackend = {
    stubbed: false,
    turnImages,
    readKnobs,
    readDictationKnobs,
    adoptPublished,
    modelDefaults,
    textModelKept,
    textModelStored,
    ownModelCell: (chat) => OWN + chat,
    reactOrderKey: REACT_ORDER_KEY,
    activeModelId,
    setOpen,
    TAG,
  };
})(typeof self !== 'undefined' ? self : globalThis);
