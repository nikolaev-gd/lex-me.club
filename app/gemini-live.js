// voice/gemini-live.js — LexVoice Gemini Live client.
//
// С сервером (2026-09-25) — так же, как голос OpenAI, через общий
// voice/call-server.js:
//   - разговор начинает сервер (llm-proxy voice-token-gemini): проверяет
//     деньги и занятость линии, удерживает запас, заводит строку разговора и
//     выпускает одноразовый ключ Google С ЗАШИТОЙ настройкой — инструкции
//     учителя и модель ставит сервер, свой кадр настройки устройство шлёт, но
//     Google его игнорирует. Текста промпта устройство не видит;
//   - звук идёт к Google напрямую, как и шёл: линии к звонку у сервера нет;
//   - каждый законченный ход — пара реплик с расходом, который прислал
//     Google, — сразу уходит на сервер (voice-cmd turn): сервер пишет её в
//     беседу и списывает деньги; под теми же уидами пара ложится в копию
//     беседы на устройстве;
//   - пульс, связь окна с воркером и отбой — те же, что у OpenAI.
//
// Founded on the old direct shared.js openTutorGeminiLiveSession (removed
// 2026-09-29 with the other direct-to-Google paths). Extended with:
//
//   - knobs: the raw values go to the server, which turns them into the
//     setup (_shared/gemini-live-setup.ts geminiClientSetupFromKnobs — one
//     rule for every surface, the iPhone included)
//   - history injection via voice/history-injector.js (clientContent after
//     setupComplete; the historyConfig flag is set by the server)
//   - sessionResumption handle kept in memory only (nothing resumes a closed session)
//   - idle / max-duration timers
//   - mic + playback RMS analyser → onMicLevel / onPlaybackLevel
//   - normalised surface callbacks (matching openai-realtime.js shape)
//   - thread-writer + telemetry gated by noPersistentThread / recordCall
//
// Module-level state forbidden — each handle has its own closure. Doesn't
// touch shared.js's geminiVoice* singletons.

(function (global) {
  'use strict';

  // The registry's default voice (voiceDefault): its id is its apiModel. Read
  // when a session is made, not at load: the sandboxes of dev-tools tests load
  // this file without the registry, and the server names the model anyway.
  const defaultApiModel = () => {
    const reg = global.LexModelRegistry;
    return (reg && reg.voiceModelApi && reg.voiceModelApi[reg.defaultVoiceModel]) || null;
  };
  const DEFAULT_VOICE = 'Kore';

  // Minimal voice-name validation — kept in sync with shared.js
  // GEMINI_LIVE_VOICES (29 prebuilt voices on 2026-05-26). Module-local
  // copy so voice/ doesn't depend on shared.js export.
  const GEMINI_LIVE_VOICES = new Set([
    'Achernar', 'Achird', 'Algenib', 'Algieba', 'Alnilam', 'Aoede',
    'Autonoe', 'Callirrhoe', 'Charon', 'Despina', 'Enceladus', 'Erinome',
    'Fenrir', 'Gacrux', 'Iapetus', 'Kore', 'Laomedeia', 'Leda',
    'Orus', 'Puck', 'Pulcherrima', 'Rasalgethi', 'Sadachbia', 'Sadaltager',
    'Schedar', 'Sulafat', 'Umbriel', 'Vindemiatrix', 'Zephyr', 'Zubenelgenubi',
  ]);

  // What breaks in a talk leaves a trace — its place and its kind, never the words (lex-busy.js, LexBusy.fault): «I spoke and
  // nothing happened» must have a cause to look up. The talk itself goes on as it did.
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('voice: ' + place, err, code); };

  async function create(config) {
    const cfg = config || {};
    const cb = makeCallbacks(cfg);
    // «Розетка»: всё, что уходит наружу (сервер, копия беседы, учёт), — через
    // неё. В расширении — воркер (voice/host-chrome.js), на странице —
    // прямые запросы к серверу (pageHost в webchat/wc-voice.js).
    const host = cfg.host || global.LexVoiceHost;
    const log = (msg, ...rest) => lexLog(`[lex-voice-gemini-live][${cfg.surfaceId || '?'}]`, msg, ...rest);
    const warn = (msg, ...rest) => console.warn(`[lex-voice-gemini-live][${cfg.surfaceId || '?'}]`, msg, ...rest);
    // The screen hears of the talk by these. One that breaks there must not end the talk: it is told by its name.
    const tell = (name, ...a) => { try { if (cb[name]) cb[name](...a); } catch (err) { fault('the screen did not take ' + name, err); } };

    // ── State (closure-private) ───────────────────────────────────────
    let ws = null;
    let localStream = null, micTrack = null;
    let micCtx = null, micSource = null, micProc = null, micSink = null;
    // v1.14.x звук: сегментный рекордер реплики пользователя (calls.audio_url).
    let segmentRecorder = null, lastUserSegmentWav = null, segStartTs = 0, modelSpokeThisTurn = false;
    let sessionRecorder = null; // v1.14.x: whole-session continuous WAV (voice_session row)
    const MAX_SEGMENT_MS = 90000; // предохранитель: потолок длины одного сегмента
    let playbackCtx = null, nextStartTime = 0;
    let micAnalyser = null, playbackAnalyser = null, analyserCtx = null;
    let rafId = null;
    let setupComplete = false, closed = false, connecting = false, opened = false;
    let pendingSends = [];
    let idleTimer = null, maxDurationTimer = null;
    // Имя модели у поставщика — сервер называет его в ответе на старт.
    let voiceApiModel = cfg.voiceApiModel || defaultApiModel();
    // v1.11.0 БАГ 1: voiceName resolve переехало из const init в start() —
    // нужно подхватывать актуальное значение из knobs.voiceName (живёт в
    // voiceNamesByProvider['google']) на каждый start, не один раз при
    // create(). Стартовый default — DEFAULT_VOICE; перезапишется ниже в
    // start() после resolveKnobs.
    let voiceName = GEMINI_LIVE_VOICES.has(cfg.voiceName) ? cfg.voiceName : DEFAULT_VOICE;
    let lastInstructions = '';
    // Указатели серверного промпта этой сессии (scope/cell/slot). Живут ради
    // журнала: в text_call_io пишется МЕТКА указателей, а не сам текст, —
    // так же, как на пути OpenAI. Текст промпта секретный, а журнал читает
    // не только его хозяин.
    let lastPromptRefs = null;
    let lastKnobs = null;
    let turnIndex = 0;
    let turnStartedAt = null;
    let turnFirstAudioAt = null;
    let turnUserText = '';
    let turnAssistantText = '';
    // v1.13.0: once-per-turn flag для синтетического speech_started
    // emit. Gemini Live не имеет server-side `speech_started` events
    // как OpenAI Realtime. Surface через onUserSpeechStarted pre-create
    // user bubble — гарантирует порядок user → assistant даже если
    // server packs outputTranscription/modelTurn в первом chunk без
    // inputTranscription. Сбрасывается в finalizeTurn для следующего
    // turn'а.
    let speechStartedEmittedThisTurn = false;
    // Расход хода по видам (parseGeminiUsageBreakdown), СУММА всех кадров
    // расхода этого хода: у модели с фоновым размышлением (3.8 Live Extended
    // Thinking) каждый кусок речи — отдельная генерация со своим кадром
    // расхода (живой замер 2026-11-14); у остальных кадр на ход один.
    let turnUsage = null;
    // Модель думает в фоне (3.8 Live Extended Thinking, 2026-11-14): кусок речи
    // («заполнитель» вроде «сейчас проверю») закончился turnComplete с
    // serverContent.interactionStatus IN_PROGRESS, а нового звука и текста с
    // тех пор не было. turnComplete у этой модели закрывает только кусок речи;
    // ответ целиком кончен на IDLE. Пара реплик остаётся открытой: куски
    // ложатся в один ответ учителя, их расход складывается. В этом состоянии
    // человек, заговоривший или набравший текст, начинает НОВУЮ пару (модель
    // ответит на новое, а ответ на прежнее пришлёт позже отдельным ходом), а
    // отбою ждать нечего: команда обрыва ничего не оборвёт, но начнёт у Google
    // новый ход (замер).
    let turnThinking = false;
    // Следующий кусок речи — с новой фразы: между кусками пробел.
    let pieceBreak = false;
    // Путь через сервер: текст, набранный, пока модель думала. Пару, в которую
    // он ляжет, откроет сервер новым номером ({lex:{pair}}) — до этого текст
    // ждёт здесь, а не ложится в закрываемую.
    let typedAfterSplit = '';
    let sessionResumptionHandle = null;

    // ── Разговор на сервере ──────────────────────────────────────────────
    // callId — номер разговора, который назначил сервер (voice_sessions);
    // pairSeq — номер хода в этом разговоре. Номер пары реплик —
    // «<callId>-<pairSeq>»: из него и сервер, и эта копия беседы чеканят уиды
    // 'voice:<пара>-u' и 'voice:<пара>-a' — поэтому запись сервера и запись
    // устройства одна строка, и цена хода встаёт под ответом.
    let callId = null;
    let pairSeq = 0;
    const pairId = () => `${callId || 'gm'}-${pairSeq}`;
    // Миг (performance.now), когда человек договорил реплику этого хода: из
    // него сервер считает время реплики («сколько назад»).
    let turnUserEndedAt = null;
    // Учителя перебили: Google присылает «перебит», а следом отдельным кадром
    // «ход закончен» с расходом (замерено 2026-09-25, ~50 мс). Ход закрывается
    // по второму — иначе его расход достался бы пустому следующему ходу.
    // Запасной таймер — если второй кадр так и не пришёл.
    let turnInterrupted = false;
    // Звук учителя в этом ходе уже шёл. Отдельно от modelSpokeThisTurn: тот
    // принадлежит записи реплики человека и в «нажми и говори» не
    // сбрасывается вовсе.
    let teacherSpokeThisTurn = false;
    let interruptTimer = null;
    // The functions of the direct voice (voice/voice-tools.js): the main chat's voice declares ask_lex, its calls are
    // answered with what the door voice-ask of Lex says. A call is out, or answered and the model has not spoken
    // since: the end of a piece of speech does not close the pair — the filler and the answer are one turn
    // (toolHold of GeminiTurns.swift, rule for rule).
    let toolRunner = null;
    let toolHold = false;
    let toolAnswered = false;
    // Deeds (a recipe with tools.deeds): the quick calls out and not answered yet — only they hold the turn; a long one
    // (deeds.slow) lets the talk go on and its late answer is a turn of its own («Готово…», a pair without his words).
    const fastOut = new Set();
    // Late answers of long deeds sent to Google (WHEN_IDLE) whose «Готово…» turn has not come yet. That turn has no words
    // of his: its first frame opens no place for his line — otherwise the turn ends without his words and the page
    // shows «Didn't catch that» above «Готово…» (live run 08.12.2026). lateTurn — the turn now going is such a one.
    // Only within LATE_TURN_MS of the late frame (its first sound comes 0.66–0.74 s after it, probe 08.12.2026): should
    // Google fold «Готово…» into a turn of his, a turn much later is not taken for it — his place would then open under
    // the answer.
    let lateDue = 0;
    let lateAt = 0;
    let lateTurn = false;
    const LATE_TURN_MS = 20000;
    // Сколько звука ответа этого хода пришло и сколько из него прозвучало до
    // обрыва. Google шлёт текст ответа быстрее, чем звук успевает проиграться:
    // замер 2026-09-26 — перебили на 5,5 с из 16,9 с пришедшего звука, а
    // текст пришёл весь. В беседу идёт только прозвучавшая доля текста
    // (heardText), иначе учитель в тексте «помнит» то, чего человек не слышал.
    let turnAudioSec = 0;
    let turnHeardSec = null;
    const INTERRUPT_CLOSE_MS = 2500;
    // Человек заговорил, пока учитель ещё говорил (перебил): пузырь следующей
    // реплики человека ставится сразу, как закроется перебитый ход.
    let pendingSpeechStart = false;
    // Набранный во время разговора текст — реплика человека ближайшего хода.
    let pendingTyped = '';
    // Отбой посреди хода (2026-09-29). Звук и микрофон отпускаются сразу —
    // учитель замолкает в миг нажатия, — а связь с Google ещё держится: ответ
    // обрывается у Google командой, и Google присылает «ход закончен» с
    // расходом (замер: через 0,15–0,25 с после обрыва). Тогда ход пишется и
    // оплачивается, и только потом связь закрывается. Без обрыва Google
    // присылает расход, лишь «доиграв» ответ у себя, — у длинного ответа это
    // десятки секунд, и ход уходил бесплатным.
    //   • Ответ уже звучит — обрыв сразу, ждём не дольше CUT_WAIT_MS.
    //   • Человек договорил, а ответа ещё нет — ждём первого кадра ответа не
    //     дольше SETTLE_MS и обрываем на нём. Раньше обрывать нельзя: в
    //     живом режиме команда обрыва закончила бы реплику человека, и Google
    //     ответил бы целиком (замерено).
    // Команда обрыва: в «нажми и говори» — activityStart (так же отменяется
    // ответ по кнопке); в живом режиме — пустой clientContent с turnComplete
    // (activityStart при слухе сервера Google не слушает). В живом режиме
    // Google сразу начинает ответ заново — поэтому связь закрывается на
    // первом же «ход закончен» после обрыва, без пауз.
    const SETTLE_MS = 3500;
    const CUT_WAIT_MS = 1500;
    let settleResolve = null;
    let settleTimer = null;
    let cutPending = false;
    let cutSent = false;
    // Итог расхода и длительности всех ходов разговора — для отчёта о конце
    // (VOICE_SESSION_END). Считается здесь, а не только в воркере: у страницы
    // воркера нет.
    const sessionUsage = { textInput: 0, audioInput: 0, textCachedInput: 0, audioCachedInput: 0, textOutput: 0, audioOutput: 0, thoughtsOutput: 0 };
    let sessionMs = 0;

    // ── Путь через сервер (2026-10-02) ───────────────────────────────────
    // Какой путь у разговора, решает сервер на старте (llm-proxy
    // voice-token-gemini): прямой — ключ Google и сокет к Google; через
    // сервер — сокет к нашей функции voice-talk и пароль разговора. На пути
    // через сервер кадры Google приходят те же и разбираются тем же кодом
    // ниже, но:
    //   • переписку и инструкции Google шлёт сервер — посева отсюда нет;
    //   • пару реплик и деньги за ход ведёт сервер — sendTurn отсюда нет, а
    //     копия беседы на устройстве пишется по его ответу {lex:{turn}};
    //   • номер пары назначает сервер ({lex:{pair}}): ход закрывает он, и
    //     таймер перебивания здесь не нужен;
    //   • ответ обрывает у Google сервер; отсюда — только «что прозвучало»
    //     ({type:'heard'}) и отбой ({type:'end'});
    //   • сервер живёт сменами (предел платформы 150 с): по {lex:{shift}}
    //     модуль поднимает сокет следующей смены и переезжает на него в тишине
    //     между ходами; звук, сказанный за доли секунды переезда, копится и
    //     уходит новой смене;
    //   • связь с сервером оборвалась не по нашей воле — разговор кончается
    //     сразу, той же строкой, что «сервер перестал подтверждать».
    let viaServer = false;
    // Прямой режим: {callId, at} — разговор идёт по рецепту настоящим ключом,
    // сервера между устройством и Google нет (docs/spec/30-voice.md).
    let directCall = null;
    // The device seeds its own history (prior turns after setupComplete, the native-audio glue of a typed turn).
    // false — the direct recipe of a section's chat brings the chat sealed in its instructions (seedHistory: false).
    let ownSeed = true;
    let callToken = null;          // одноразовый ключ Google на прямом пути через сервер
    let relayAuth = null;          // { url, secret }
    let nextShift = null;          // сокет следующей смены до переезда
    let audioHold = null;          // кадры, накопленные за переезд
    let relayPing = null;
    const RELAY_PING_MS = 3000;
    const RELAY_END_WAIT_MS = 6000;
    // Сколько ждать, пока следующая смена возьмёт разговор после «переезжай»:
    // она может продолжать сеанс Google (до 3 с) и открывать свежий (до 4 с).
    // Старая смена держит связь 10 с (MOVED_WAIT_MS в voice-talk).
    const RELAY_GO_WAIT_MS = 9000;
    const utf8 = typeof TextDecoder === 'function' ? new TextDecoder() : null;

    const server = global.LexVoiceCallServer.create({
      log, warn, host,
      isClosed: () => closed,
      // 404 на пульс (сервер закрыл разговор: деньги, предел времени, пропажа
      // пульса) или «клади трубку» в ответе на пару — причина от сервера.
      onServerEnded: (reason) => { stop({ reason, source: 'server' }); },
      // Сервер перестал подтверждать разговор (пульс не отвечает, пара не
      // принята): разговор кончается на устройстве, с надписью по причине. Не
      // работает сервер — не работает разговор (правило Геннадия): ходы и
      // деньги этого разговора сервер знает только от устройства.
      onServerFailure: (info) => { stop({ reason: (info && info.reason) || 'server_silent', source: 'device' }); },
      onTurnNotSaved: (info) => { tell('onTurnNotSaved', info); },
    });

    // ── PTT state (v1.11.0 / legacy shared.js v1.5.252) ───────────────
    // mode='ptt' disables server-side AAD and switches to manual
    // activityStart/activityEnd around each user turn. Voice mode keeps
    // AAD on with knob tuning. See docs/LESSONS.md PTT entry + Live API
    // RealtimeInputConfig.automaticActivityDetection.disabled.
    const mode = cfg.mode === 'ptt' ? 'ptt' : 'voice';
    const isPtt = mode === 'ptt';
    // «Нажми и держи» (страница): микрофон открыт ТОЛЬКО пока палец на кнопке
    // (talkPress / talkRelease). В «нажми и говори» расширения микрофон после
    // ответа учителя открывается сам — следующая реплика идёт без нажатия; здесь
    // так нельзя: он слал бы Google звук комнаты, пока никто не держит кнопку.
    const holdToTalk = isPtt && cfg.holdToTalk === true;
    // Сколько кусков звука ушло с последнего activityStart: «отпустил, не
    // сказав ничего» не закрывает реплику (голого activityEnd Google не ждёт).
    let pttChunksSinceStart = 0;
    let pttState = 'ready';        // 'ready' | 'speaking'
    let pttActivityOpen = false;   // true between activityStart and activityEnd
    // v1.5.255 legacy: server takes ~100–300 ms to actually stop after
    // activityStart-on-cancel; chunks already in flight would refill the
    // playback queue and the user perceives a tail burst. Drop incoming
    // PCM chunks until interrupted/turnComplete confirms the cut, OR
    // until the user starts a new turn (handleGeminiPttButtonClick →
    // ready branch flips it false).
    let playbackSuppressed = false;
    // v1.5.254 legacy: track every BufferSourceNode so we can stop them
    // all on barge-in (PTT cancel). Web Audio scheduler drains queued
    // sources after the server stops generating — user perceives "model
    // still talking". .stop() on each cuts playback instantly.
    const activeSources = [];

    function clearTimers() {
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      if (maxDurationTimer) { clearTimeout(maxDurationTimer); maxDurationTimer = null; }
    }
    function bumpIdle() {
      if (!cfg.idleTimeoutMs) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        // Lex is answering a call: the wait is not silence.
        if (toolRunner && toolRunner.inFlight() > 0) { bumpIdle(); return; }
        log('idle auto-close after', cfg.idleTimeoutMs, 'ms');
        // Тишину у этого разговора считает устройство (линии у сервера нет):
        // причина та же, что у сервера OpenAI, и надпись та же.
        stop({ reason: 'silence' });
      }, cfg.idleTimeoutMs);
    }
    function armHardLimit() {
      if (!cfg.maxDurationMs) return;
      maxDurationTimer = setTimeout(() => {
        log('max-duration auto-close after', cfg.maxDurationMs, 'ms');
        stop({ reason: 'time_cap' });
      }, cfg.maxDurationMs);
    }
    function ensureAnalyserCtx() {
      if (analyserCtx) return analyserCtx;
      analyserCtx = new AudioContext();
      if (analyserCtx.state === 'suspended') analyserCtx.resume().catch(() => { /* no gesture yet: the levels on the screen stand still */ });
      return analyserCtx;
    }
    function startRmsLoop() {
      if (rafId !== null) return;
      const tick = () => {
        if (closed) return;
        if (cb.onMicLevel && micAnalyser) {
          try { cb.onMicLevel(micAnalyser.sample()); } catch (err) { fault('the level of the microphone', err); }
        }
        if (cb.onPlaybackLevel && playbackAnalyser) {
          try { cb.onPlaybackLevel(playbackAnalyser.sample()); } catch (err) { fault('the level of the answer', err); }
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }
    function stopRmsLoop() {
      if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
    }

    // ── PCM playback (24kHz, sequenced) ───────────────────────────────
    function playPcmChunk(b64) {
      if (closed || !playbackCtx) return;
      // v1.5.255 legacy: drop in-flight chunks after a PTT barge-in
      // until server confirms the cut via interrupted/turnComplete.
      if (playbackSuppressed) return;
      try {
        const buf = global.LexVoiceMicrophone.base64ToArrayBuffer(b64);
        const int16 = new Int16Array(buf);
        const float = global.LexVoiceMicrophone.int16ToFloat32(int16);
        const audioBuf = playbackCtx.createBuffer(1, float.length, 24000);
        audioBuf.copyToChannel(float, 0);
        const src = playbackCtx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(playbackCtx.destination);
        const now = playbackCtx.currentTime;
        const startAt = Math.max(now, nextStartTime);
        src.start(startAt);
        nextStartTime = startAt + audioBuf.duration;
        turnAudioSec += audioBuf.duration;
        noteTeacherSpeaking(nextStartTime - now);
        // v1.5.254 legacy: track for barge-in cut.
        activeSources.push(src);
        src.onended = () => {
          const idx = activeSources.indexOf(src);
          if (idx >= 0) activeSources.splice(idx, 1);
        };
        if (turnFirstAudioAt === null && turnStartedAt !== null) {
          turnFirstAudioAt = performance.now();
        }
      } catch (err) {
        warn('playPcmChunk failed:', err); fault('a piece of the answer did not sound', err);
      }
    }

    // v1.5.254 legacy: stop every queued BufferSourceNode immediately so
    // barge-in (PTT cancel) feels instant. Also resets nextStartTime so
    // the next turn's audio plays without a stale schedule gap.
    // «Учитель говорит» — пока в очереди есть звук ответа. Поверхности, которой
    // это нужно (страница рисует им состояние кнопки), — событие на смену.
    let teacherSpeaking = false;
    let speakingTimer = null;
    function setTeacherSpeaking(on) {
      if (teacherSpeaking === on) return;
      teacherSpeaking = on;
      tell('onTeacherSpeaking', on);
    }
    function noteTeacherSpeaking(leftSec) {
      setTeacherSpeaking(true);
      if (speakingTimer) clearTimeout(speakingTimer);
      speakingTimer = setTimeout(() => { speakingTimer = null; setTeacherSpeaking(false); }, Math.max(0, leftSec) * 1000 + 150);
    }

    function stopPlaybackImmediately() {
      // Первый обрыв хода: то, что стояло в очереди, человек не услышит.
      // Звука этого хода ещё не было — не прозвучало ничего (0), и ответ,
      // который придёт следом, в беседу не ляжет.
      if (turnHeardSec === null && playbackCtx) {
        const queued = Math.max(0, nextStartTime - playbackCtx.currentTime);
        turnHeardSec = Math.max(0, turnAudioSec - queued);
        // Путь через сервер: ход пишет сервер, а сколько из ответа прозвучало,
        // знает только устройство. Текст оборванного ответа дальше не растёт
        // (outputTranscription ниже), поэтому прозвучавшее известно уже сейчас.
        const streamed = turnAssistantText.trim();
        if (viaServer && streamed) {
          relaySend({ type: 'heard', pair: pairId(), text: heardText(streamed, turnAudioSec, turnHeardSec) });
        }
      }
      if (speakingTimer) { clearTimeout(speakingTimer); speakingTimer = null; }
      setTeacherSpeaking(false);
      for (const src of activeSources.splice(0)) {
        src.onended = null;
        try { src.stop(); } catch (_) { /* it has ended by itself */ }
        try { src.disconnect(); } catch (_) { /* it has ended by itself */ }
      }
      if (playbackCtx) nextStartTime = playbackCtx.currentTime;
    }

    // ── Start ─────────────────────────────────────────────────────────
    // Разговор, упавший на полпути (микрофон не дали, сервер отказал, сокет
    // не встал), — мёртвый: поверхность бросает его ручку. Здесь он сносит
    // себя сам: связь с воркером, взятый микрофон и разговор на сервере, если
    // сервер его уже завёл.
    async function start() {
      try { return await startCall(); }
      catch (err) {
        if (!closed) {
          if (callId) {
            try { teardown(); } catch (e) { fault('the end after a start that failed', e); }
          } else {
            closed = true;
            server.closeLink(false);
            releaseMedia();
          }
          connecting = false;
        }
        throw err;
      }
    }

    async function startCall() {
      if (opened || connecting || closed) return;
      connecting = true;
      // Связь с воркером — с первого мига подключения (как у OpenAI): стоп
      // посреди подготовки рвёт её без done, и разговор, который сервер всё же
      // заведёт, воркер закроет сам, как только узнает его номер.
      server.openLink();
      tell('onConnecting');

      // Указатели на промпт в серверном каталоге. Есть они — инструкцию
      // собирает сервер и зашивает в ключ; нет (окно произношения со своей
      // инструкцией) — текст окна едет серверу вместе с просьбой о ключе, как
      // у OpenAI без указателей.
      lastPromptRefs = null;
      if (typeof cfg.instructionRefsProvider === 'function') {
        try { lastPromptRefs = await cfg.instructionRefsProvider(); } catch (_) { lastPromptRefs = null; }
        if (lastPromptRefs && !lastPromptRefs.base) lastPromptRefs = null;
      }
      lastInstructions = lastPromptRefs ? '' : String((await resolveInstructions(cfg)) || '');
      lastKnobs = await resolveKnobs(cfg);
      // v1.11.0 БАГ 1: подхватить voiceName из knobs (voiceNamesByProvider
      // ['google']) на каждый start.
      if (lastKnobs && typeof lastKnobs.voiceName === 'string' && GEMINI_LIVE_VOICES.has(lastKnobs.voiceName)) {
        voiceName = lastKnobs.voiceName;
      }

      // Pre-fetch history BEFORE socket open so seedAfterSetupComplete
      // has it ready. На пути через сервер переписку Google шлёт сервер, но
      // какой путь, станет известно только из ответа на старт, — поэтому
      // переписка читается всё равно (она нужна и журналу).
      let priorTurns = null;
      if (typeof cfg.historyProvider === 'function') {
        try { priorTurns = await cfg.historyProvider(); } catch (_) { priorTurns = null; }
      }

      // Mic capture chain (16 kHz) — до просьбы о ключе: окно разрешения
      // микрофона может висеть сколько угодно, а ключ живёт 60 с до начала.
      const mic = await global.LexVoiceMicrophone.captureForGeminiLive();
      localStream = mic.stream;
      micTrack = mic.track;
      micCtx = mic.micCtx;
      micSource = mic.micSource;
      micProc = mic.micProc;
      micSink = mic.micSink;
      // v1.14.x звук: Gemini в живом режиме НЕ шлёт начало речи пользователя —
      // первую реплику пишем от старта сессии (mic уже открыт).
      segmentRecorder = mic.segmentRecorder || null;
      sessionRecorder = mic.sessionRecorder || null; // v1.14.x: whole-session capture
      lastUserSegmentWav = null; modelSpokeThisTurn = false;
      // v1.15.x A: voice_session только живой — в PTT гасим session-рекордер.
      if (mode === 'ptt' && sessionRecorder) { sessionRecorder.dispose(); sessionRecorder = null; }
      if (closed) { releaseMedia(); return; }
      // Поток микрофона — поверхности, которой он нужен для полоски уровня
      // или для «нажми и держи» (страница глушит дорожку).
      tell('onLocalStream', localStream);

      // Прямой режим (docs/spec/30-voice.md, «Прямой режим на устройстве»):
      // рецепт разговора — из памяти воркера, сокет к Google — настоящим
      // ключом (в расширении его держит воркер, host.directSocket), сервер о
      // разговоре узнаёт после — началом, парами и отбоем в очереди. Одна
      // попытка: не встал до setupComplete — тот же разговор прежним путём.
      ownSeed = true;
      if (lastPromptRefs && typeof host.directSocket === 'function' && cfg.direct !== false) {
        const prep = await host.send(Object.assign({ type: 'LEX_DIRECT_VOICE_PREP' },
          prepBodyOf(cfg, lastPromptRefs, lastKnobs, voiceName, isPtt)));
        if (closed) { releaseMedia(); return; }
        if (prep && prep.direct === true && prep.provider === 'google' && prep.callId) {
          directCall = { callId: prep.callId, at: performance.now(), tools: prep.tools || null };
          ownSeed = prep.seedHistory !== false;
          if (!ownSeed) log('direct: the chat is in the recipe — no history seeded');
          callId = prep.callId;
          if (prep.apiModel) voiceApiModel = prep.apiModel;
          viaServer = false;
          relayAuth = null;
          server.setCallId(callId, { direct: true });
          log('direct: recipe held, call', callId, 'prep', prep.prepMs, 'ms');
          // The functions of the recipe (the main chat: ask_lex), answered through the door of Lex, with his words of
          // the turn (handleTools). The main chat lives for months: its voice reads the newest turns, as on the
          // server's way.
          if (prep.tools && global.LexVoiceTools) {
            const askCall = prep.callId;
            toolRunner = global.LexVoiceTools.createRunner({
              tools: prep.tools,
              ask: (question, id, heard) => host.send({ type: 'LEX_DIRECT_VOICE_ASK', callId: askCall, question, id, ...(heard ? { heard } : {}) }),
              deed: (name, args, id, heard) => host.send({ type: 'LEX_DIRECT_VOICE_DO', callId: askCall, name, args, id, ...(heard ? { heard } : {}) }),
            });
            if (Array.isArray(priorTurns)) priorTurns = global.LexVoiceTools.voiceTail(priorTurns);
            log('direct: functions', Array.from(toolRunner.names).join(', ') + (toolRunner.nonBlocking ? ' (in the background)' : '')
              + (toolRunner.deeds ? ' — deeds, long: ' + (Array.from(toolRunner.deeds.slow).join(', ') || 'none') : ''));
          }
        } else if (prep && prep.why) {
          log('direct: not this time —', prep.why);
        }
      }
      if (!directCall) {
        toolRunner = null;
        await askServerForCall();
        if (closed) return;
      }

      // v1.15.x B: первый сегмент открываем сразу ТОЛЬКО в живом режиме.
      if (!isPtt && segmentRecorder) { segmentRecorder.beginSegment(); segStartTs = Date.now(); }

      // Playback (24 kHz).
      playbackCtx = global.LexVoiceMicrophone.createPlaybackContext24k();
      nextStartTime = 0;

      // RMS analysers.
      try {
        const ctx = ensureAnalyserCtx();
        micAnalyser = global.LexVoiceMicrophone.createAnalyserFromStream(ctx, localStream);
        startRmsLoop();
      } catch (err) { warn('mic analyser failed:', err && err.message); }
      playbackAnalyser = null;

      openCallSocket();

      // Пожелания устройства — значения ручек, голос и «нажми и говори». В
      // настройку разговора их переводит сервер — одно правило на все
      // поверхности, включая айфон (_shared/gemini-live-setup.ts), — и
      // зашивает её в ключ вместе со своими инструкциями и моделью.
      async function askServerForCall() {
        const resp = await requestGoogleCall(cfg, lastPromptRefs, {
          linkId: server.linkId, knobs: geminiKnobsOf(lastKnobs), voiceName, ptt: isPtt,
        }, host);
        // Остановили, пока сервер заводил разговор: окно уже снесло себя, а
        // разговор, если сервер его завёл, закроет воркер — разрыв связи без done.
        // Ответ сервера (в том числе отказ «окна нет» от воркера) здесь уже ничего
        // не значит и надписи не даёт.
        if (closed) {
          releaseMedia();
          // Сервер разговор всё-таки завёл — закрыть его строку сразу. В
          // расширении это сделает и воркер (разрыв связи без done); у страницы
          // воркера нет, и строка висела бы до замены или уборщика.
          if (resp && resp.ok && resp.callId) {
            try { host.post({ type: 'VOICE_CMD', callId: resp.callId, end: true }); } catch (err) { fault('the call stopped while it started was not closed', err); }
          }
          return;
        }
        const auth = googleCallOf(resp, cb);
        callId = auth.callId;
        if (auth.apiModel) voiceApiModel = auth.apiModel;
        viaServer = auth.route === 'server';
        relayAuth = viaServer ? { url: auth.relayUrl, secret: auth.secret } : null;
        callToken = viaServer ? null : auth.token;
        // Номер разговора — в связь с воркером и в пульс (он заводится сразу).
        server.setCallId(callId);
      }

      // Прямая попытка не встала до setupComplete: след сбоя серверу и тот же
      // разговор прежним путём. Микрофон, звук и счётчики остаются — меняется
      // только сокет.
      async function fallBackFromDirect(why) {
        const failed = directCall;
        directCall = null;
        toolRunner = null;
        ownSeed = true;
        warn('direct: Google did not take the call (' + why + ') — through the server');
        try {
          host.post({ type: 'LEX_DIRECT_VOICE_FAILED', callId: failed && failed.callId, provider: 'google', model: cfg.voiceModelId,
            error: String(why || 'no answer'), totalMs: failed ? Math.round(performance.now() - failed.at) : null });
        } catch (err) { fault('direct: the refusal was not told to the server', err); }
        try { server.setCallId(null); } catch (err) { fault('direct: the pulse of the refused call', err); }
        callId = null;
        try {
          await askServerForCall();
          if (closed) return;
          openCallSocket();
        } catch (err) {
          if (closed) return;
          try { teardown(); } catch (e) { fault('the end after a start that failed', e); }
          if (!/^__LEX_VOICE_/.test(String(err && err.message))) {
            tell('onError', err);
          }
          tell('onDisconnected', { reason: 'ws-closed' });
        }
      }

      function openCallSocket() {
      if (viaServer) {
        ws = openRelay(false, priorTurns);
        // Сигнал «на линии» по самому сокету: в «нажми и говори» между
        // репликами звука нет, и без него функция на сервере простаивала бы.
        relayPing = setInterval(() => relaySend({ type: 'ping' }), RELAY_PING_MS);
        return;
      }
      // Прямой режим: сокет по рецепту (первый кадр — настройка из рецепта —
      // уходит сам). Иначе WS handshake: the v1alpha *Constrained* method with
      // ?access_token= (NOT plain BidiGenerateContent + ?key= — that 404s the
      // token). The token carries the whole setup; the frame below is ignored
      // by Google (verified live 2026-09-25) and is sent only because the
      // protocol requires a first setup message.
      const sock = directCall
        ? host.directSocket(directCall.callId)
        : new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=${encodeURIComponent(callToken)}`);
      ws = sock;
      // Первый кадр сокета обязан быть настройкой, но всё, кроме модели, Google
      // берёт из ключа, а присланное здесь игнорирует (проверено 2026-09-25).
      const clientSetup = { model: `models/${voiceApiModel}` };

      sock.onopen = () => {
        if (directCall) { log('direct: socket open', Math.round(performance.now() - directCall.at), 'ms after the press'); return; }
        try {
          sock.send(JSON.stringify({ setup: clientSetup }));
          log('setup sent, model =', voiceApiModel, ', voice =', voiceName, ', call =', callId);
        } catch (err) { warn('setup send failed:', err); fault('the setup did not go', err); }
      };

      sock.onmessage = async (event) => {
        if (ws !== sock) return;
        let raw = event.data;
        if (raw instanceof Blob) {
          try { raw = await raw.text(); }
          catch (err) { warn('blob.text failed:', err); fault('a frame of the model was not read', err); return; }
        }
        let data;
        try { data = JSON.parse(raw); } catch (err) { warn('JSON parse failed:', err); fault('a frame of the model was not read', err); return; }
        if (!data) return;
        handleServerMessage(data, priorTurns);
      };

      sock.onerror = (err) => {
        warn('ws error:', err);
        if (closed || ws !== sock) return;
        if (directCall && !setupComplete) return;   // onclose decides: fall back
        tell('onError', new Error('Gemini Live WS error'));
      };

      sock.onclose = (event) => {
        log('ws closed, code =', event.code, ', reason =', event.reason);
        if (ws !== sock) return;
        if (directCall && !setupComplete && !closed) {
          ws = null;
          fallBackFromDirect(`code ${event.code}${event.reason ? ': ' + event.reason : ''}`);
          return;
        }
        if (settleResolve) endSettle();
        if (!closed) {
          // A close before setupComplete means the server never accepted our
          // setup message (rejected config) — surface that as an error, not
          // a benign disconnect. Same for a close mid-session with a non-
          // normal code (1000 = normal closure, 1001 = going away are the
          // only "expected" codes).
          const wasHealthy = setupComplete;
          const abnormalCode = event.code !== 1000 && event.code !== 1001;
          teardown();
          if (!wasHealthy || abnormalCode) {
            const detail = `code ${event.code}${event.reason ? ': ' + event.reason : ''}`;
            fault(wasHealthy ? 'the line broke in the middle of the talk' : 'the line closed before the talk began', null, `ws_${event.code}`);
            tell('onError', new Error((wasHealthy ? 'Gemini Live closed unexpectedly (' : 'Gemini Live closed before setup completed (') + detail + ')'));
          }
          tell('onDisconnected', { reason: 'ws-closed', code: event.code });
        }
      };
      }

      // Mic loop.
      micProc.onaudioprocess = (e) => {
        if (closed || !setupComplete) return;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        // Заглушённый микрофон в живом режиме шлёт ТИШИНУ, а не ничего: слух
        // Google закрывает реплику только по тишине после речи. Кадров нет —
        // реплика человека не кончается, и учитель не отвечает, пока звук не
        // пойдёт снова (страница: «нажми и держи» отпускает кнопку глушением).
        // В «нажми и говори» слух выключен, реплику закрывает activityEnd, и
        // тишина там открыла бы новую реплику, — там по-прежнему ничего.
        if (!micTrack.enabled && isPtt) return;
        // v1.5.252 legacy: PTT — skip audio while the model is responding.
        if (isPtt && pttState === 'speaking') return;
        // v1.5.252 legacy: PTT — lazy-open the user activity before the very
        // first chunk of a new turn (AAD is disabled).
        if (isPtt && !pttActivityOpen) {
          try {
            sendFrame(JSON.stringify({ realtimeInput: { activityStart: {} } }));
            pttActivityOpen = true;
            pttChunksSinceStart = 0;
            if (segmentRecorder) { lastUserSegmentWav = null; segmentRecorder.beginSegment(); segStartTs = Date.now(); }
          } catch (err) {
            warn('ws.send (activityStart) failed:', err); fault('push to talk: his words did not open', err);
          }
        }
        const raw = e.inputBuffer.getChannelData(0);
        const float = micTrack.enabled ? raw : new Float32Array(raw.length);
        // v1.14.x звук: копим те же кадры в сегмент реплики.
        if (segmentRecorder && segmentRecorder.isRecording()) {
          segmentRecorder.feed(float);
          if (segStartTs && (Date.now() - segStartTs) > MAX_SEGMENT_MS) {
            try { lastUserSegmentWav = segmentRecorder.endSegment(); } catch (err) { fault('the sound of his words was not kept', err); }
            segStartTs = 0;
          }
        }
        const int16 = global.LexVoiceMicrophone.floatToInt16(float);
        const b64 = global.LexVoiceMicrophone.arrayBufferToBase64(int16.buffer);
        try {
          sendFrame(JSON.stringify({
            realtimeInput: {
              audio: { data: b64, mimeType: 'audio/pcm;rate=16000' },
            },
          }));
          if (isPtt) pttChunksSinceStart++;
        } catch (err) {
          warn('ws.send (audio) failed:', err); fault('his voice did not go', err);
        }
      };
    }

    // ── Путь через сервер: сокет, кадры сервера, смены ───────────────────
    // Кадр в текущий сокет. На переезде между сменами — в копилку: её отдадут
    // новой смене, как только та возьмёт разговор.
    function sendFrame(str) {
      if (audioHold) {
        // Потолок — ~30 с звука: переезд длится доли секунды, и копилка
        // больше этого значит, что новая смена не ответила (её сторожит таймер).
        if (audioHold.length < 300) audioHold.push(str);
        return;
      }
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(str);
    }
    function relaySend(obj, sock) {
      const s = sock || ws;
      try { if (viaServer && s && s.readyState === WebSocket.OPEN) s.send(JSON.stringify(obj)); } catch (err) { fault('through the server: a word to it did not go', err); }
    }
    // Связь с сервером пропала не по нашей воле — разговор кончается сразу,
    // той же строкой, что «сервер перестал подтверждать» (правило Геннадия: не
    // работает сервер — не работает Lex).
    function relayLost(why) {
      if (closed) return;
      warn('the Lex server dropped the conversation:', why);
      fault('through the server: the line broke', null, 'server_silent');
      stop({ reason: 'server_silent', source: 'device' });
    }
    let relayEndResolve = null;
    let goTimer = null;
    // Последний текст, который модуль показал в пузырях хода, — чтобы ответ
    // сервера правил пузырь, только если записанное отличается от показанного.
    const shownByItem = new Map();
    function noteShown(itemId, text) {
      shownByItem.set(itemId, text);
      if (shownByItem.size > 40) shownByItem.delete(shownByItem.keys().next().value);
    }
    function openRelay(isNext, priorTurns) {
      const sock = new WebSocket(relayAuth.url);
      // Кадры Google сервер шлёт двоичными, свои — текстом. Двоичные читаются
      // синхронно: асинхронное чтение могло бы пропустить вперёд текстовый
      // кадр сервера, пришедший следом (номер новой пары — после «ход закончен»).
      sock.binaryType = 'arraybuffer';
      sock.onopen = () => {
        try { sock.send(JSON.stringify({ type: 'start', callId, secret: relayAuth.secret, shift: isNext })); } catch (err) { fault('through the server: the start did not go', err); }
        log(isNext ? 'next server shift: start sent' : 'through the Lex server: start sent, call =', callId);
      };
      sock.onmessage = (event) => {
        let data;
        try { data = JSON.parse(typeof event.data === 'string' ? event.data : utf8.decode(event.data)); } catch (_) { return; }
        if (!data) return;
        if (data.lex) { handleLex(data.lex, sock); return; }
        if (sock !== ws) return;
        handleServerMessage(data, priorTurns);
      };
      sock.onerror = () => {};
      sock.onclose = (event) => {
        if (sock === nextShift) { nextShiftLost(`the next shift closed before taking over (code ${event.code})`); return; }
        if (sock !== ws) return;
        if (relayEndResolve) { const r = relayEndResolve; relayEndResolve = null; r(); return; }
        if (!closed) relayLost(`socket closed, code ${event.code}`);
      };
      return sock;
    }
    function handleLex(lex, sock) {
      if (lex.turn) { relayTurnSaved(lex.turn); return; }
      if (closed) return;
      // Отказ или конец от следующей смены — это не конец разговора: он идёт
      // на текущей, а следующую она попросит поднять снова.
      if ((lex.error || lex.end) && sock === nextShift) { nextShiftLost(`next shift: ${lex.error || lex.end}`); return; }
      if (lex.error) { warn('the Lex server refused the start:', lex.error); fault('through the server: the start was refused', null, String(lex.error)); stop({ reason: 'connection-failed', source: 'device' }); return; }
      if (lex.end) { stop({ reason: String(lex.end), source: 'server' }); return; }
      // Кадры смены тоже несут номер пары — разбираются раньше простого номера.
      if (lex.shift) { shiftEvent(lex.shift, lex, sock); return; }
      if (typeof lex.pair === 'number' && sock === ws) {
        // Ход закрыл сервер сам — своим таймером после «перебит» или обрывом
        // на вынужденной пересменке, без «ход закончен» от Google: пузыри
        // этого хода закрываются под его номером, до нового. После обычного
        // «ход закончен» открытого хода здесь уже нет.
        if (turnInterrupted || turnUserText.trim() || turnAssistantText.trim() || turnUsage || pendingTyped) finalizeTurn();
        pairSeq = lex.pair;
        // Текст, набранный, пока модель думала (sendUserText), — реплика
        // человека новой пары.
        if (typedAfterSplit) {
          pendingTyped = pendingTyped ? pendingTyped + '\n' + typedAfterSplit : typedAfterSplit;
          typedAfterSplit = '';
          if (turnUserEndedAt == null) turnUserEndedAt = performance.now();
        }
        // Человек заговорил поверх учителя: пузырь его реплики — уже под
        // новым номером (на прямом пути это делает finalizeTurn).
        armNextSpeech();
      }
    }
    // Следующая смена не поднялась или отказала до переезда — разговор идёт
    // на текущей; та попросит поднять следующую снова. После «переезжай»
    // (копилка уже идёт) — разговору дальше некуда.
    function nextShiftLost(why) {
      const sock = nextShift;
      nextShift = null;
      try { if (sock) { sock.onclose = null; sock.close(); } } catch (_) { /* closed already */ }
      if (audioHold) { relayLost(why); return; }
      warn(why, '— staying on the current shift');
      relaySend({ type: 'shift-failed' });
    }
    function shiftEvent(kind, lex, sock) {
      if (kind === 'prepare' && sock === ws) {
        if (!nextShift) nextShift = openRelay(true, null);
        return;
      }
      if (kind === 'ready' && sock === nextShift) { relaySend({ type: 'shift-ready' }); return; }
      // Текущая смена перестала пересылать звук Google: копить с этого мига.
      if (kind === 'hold' && sock === ws) { if (!audioHold) audioHold = []; return; }
      if (kind === 'go' && sock === ws) {
        if (!nextShift || nextShift.readyState !== WebSocket.OPEN) { relayLost('no next shift when the move began'); return; }
        // Кадры, которые текущая смена получила, уже перестав пересылать, — в
        // начало копилки: они сказаны раньше.
        const unsent = Array.isArray(lex.unsent) ? lex.unsent.filter((f) => typeof f === 'string') : [];
        audioHold = unsent.concat(audioHold || []);
        relaySend({ type: 'go', pair: typeof lex.pair === 'number' ? lex.pair : null, activityOpen: lex.activityOpen === true }, nextShift);
        goTimer = setTimeout(() => { goTimer = null; if (audioHold) relayLost('the next shift did not take over'); }, RELAY_GO_WAIT_MS);
        return;
      }
      if (kind === 'live' && sock === nextShift) {
        if (goTimer) { clearTimeout(goTimer); goTimer = null; }
        const old = ws;
        ws = nextShift;
        nextShift = null;
        if (typeof lex.pair === 'number') pairSeq = lex.pair;
        const held = audioHold || [];
        audioHold = null;
        for (const f of held) { try { ws.send(f); } catch (err) { fault('through the server: the sound held over the move did not go', err); } }
        relaySend({ type: 'moved' }, old);
        try { old.onmessage = old.onclose = old.onerror = null; old.close(); } catch (_) { /* closed already */ }
        log('moved to the next server shift; frames held over the move:', held.length);
        return;
      }
      if (kind === 'failed' && sock === nextShift) { nextShiftLost('the next shift failed'); }
    }
    // Сервер записал и оплатил ход. Копия беседы на устройстве — его текстом и
    // под его номером; пузыри правятся, только если записанное отличается от
    // показанного (обычно — то же самое).
    function relayTurnSaved(t) {
      const id = typeof t.id === 'string' ? t.id : '';
      if (!id) return;
      const user = typeof t.user === 'string' ? t.user : '';
      const teacher = typeof t.teacher === 'string' ? t.teacher : '';
      if (user && shownByItem.get(`${id}-u`) !== user) {
        tell('onUserTranscriptComplete', { itemId: `${id}-u`, finalText: user });
      }
      if (teacher && shownByItem.get(`${id}-a`) !== teacher) {
        tell('onAssistantTranscriptComplete', { itemId: `${id}-a`, finalText: teacher });
      }
      const videoId = resolveVideoId(cfg);
      if (videoId && (user || teacher)) {
        const items = [];
        if (user) items.push({ role: 'user', text: user, uid: `voice:${id}-u` });
        if (teacher) items.push({ role: 'assistant', text: teacher, uid: `voice:${id}-a` });
        global.LexVoiceThreadWriter.flushItemsViaSW({
          videoId, items,
          noPersistentThread: cfg.noPersistentThread === true,
          marker: cfg.threadTurnMarker || null,
        });
      }
    }

    function handleServerMessage(data, priorTurns) {
      // A call of a function, or its cancel (the direct voice of the main chat: ask_lex).
      if (data.toolCall || data.toolCallCancellation) handleTools(data);
      // Кадр закрытого разговора, который уже досчитал свой последний ход (или
      // не ждал его): ничего не читаем — ни звука, ни расхода. Иначе расход
      // хода, который Google начал после обрыва, лёг бы на место уже
      // оплаченного.
      if (closed && !settleResolve) return;
      // Расход хода Google кладёт В ТОТ ЖЕ кадр, что и «ход закончен»
      // (замерено 2026-09-25): читать его надо до разбора serverContent, иначе
      // он теряется, и ход уходит на сервер без расхода. Кадров расхода у хода
      // бывает несколько (по куску речи у модели с фоновым размышлением) —
      // складываются.
      if (data.usageMetadata) turnUsage = addUsageBreakdown(turnUsage, parseGeminiUsageBreakdown(data.usageMetadata));
      if (data.setupComplete) {
        log('setupComplete received');
        setupComplete = true;
        // Прямой разговор встал: начало — серверу, очередью (воркер или
        // очередь страницы); дальше пары и отбой — за ним.
        if (directCall) {
          log('direct: setupComplete', Math.round(performance.now() - directCall.at), 'ms after the press');
          try { host.post({ type: 'LEX_DIRECT_VOICE_STARTED', callId: directCall.callId }); } catch (err) { fault('direct: the start was not told to the server', err); }
        }
        opened = true;
        connecting = false;
        // Drain queued sends.
        while (pendingSends.length > 0) {
          const fn = pendingSends.shift();
          try { fn(); } catch (err) { fault('what waited for the start did not go', err); }
        }
        // Seed history if any. На пути через сервер переписку и материал урока
        // Google уже прислал сервер — до этого кадра.
        if (!viaServer && ownSeed && priorTurns && priorTurns.length > 0) {
          global.LexVoiceHistoryInjector.seedAfterSetupComplete(ws, voiceApiModel, priorTurns);
        }
        // text_call_io: log the session-start outgoing context — a LABEL of the
        // server prompt (its text is the server's and never reaches this page)
        // + the seeded history ([Video transcript] + prior turns).
        if (cfg.recordCall === true) {
          try {
            host.post({
              type: 'LEX_LOG_VOICE_START',
              payload: {
                voiceModelId: cfg.voiceModelId || null,
                surface: cfg.surface || null,
                videoId: resolveVideoId(cfg),
                instructions: lastPromptRefs
                  ? `[server prompt: ${lastPromptRefs.base.scope}/${lastPromptRefs.base.cell}/${lastPromptRefs.base.slot}`
                    + (lastPromptRefs.content ? ` + ${lastPromptRefs.content.scope}/${lastPromptRefs.content.cell}/${lastPromptRefs.content.slot}` : '')
                    + (lastPromptRefs.voice ? ` + ${lastPromptRefs.voice.scope}/${lastPromptRefs.voice.cell}/${lastPromptRefs.voice.slot}` : '')
                    + `] call ${callId}`
                  : (lastInstructions || ''),
                seeded_context: (ownSeed && Array.isArray(priorTurns))
                  ? priorTurns.map((t) => ({ role: t.role, content: t.content }))
                  : [],
                transcription_mode: null,
              },
            });
          } catch (_) { /* the journal of the extension: the talk goes on without it */ }
        }
        tell('onConnected');
        armHardLimit();
        bumpIdle();
        return;
      }
      if (data.sessionResumptionUpdate) {
        const newHandle = data.sessionResumptionUpdate.newHandle;
        const resumable = data.sessionResumptionUpdate.resumable;
        if (newHandle && resumable !== false) sessionResumptionHandle = newHandle;
        return;
      }
      // Начало и конец речи человека (voiceActivity). Начало, пока учитель уже
      // говорил, — перебивание: пузырь новой реплики встанет, как только
      // закроется перебитый ход. Конец — миг, когда человек договорил.
      const va = data.voiceActivity && data.voiceActivity.type;
      if (va === 'ACTIVITY_END' && turnUserEndedAt == null) turnUserEndedAt = performance.now();
      if (va === 'ACTIVITY_START' && speechStartedEmittedThisTurn && (turnAssistantText || teacherSpokeThisTurn)) {
        pendingSpeechStart = true;
      }
      // Человек заговорил, пока модель думает в фоне: прежняя пара (вопрос и
      // заполнители) закрывается сейчас, его новая реплика — следующая пара.
      // На пути через сервер пару закрывает сервер ({lex:{pair}}).
      if (va === 'ACTIVITY_START' && turnThinking && !closed) {
        // Запись реплики человека: следующий звук учителя отрежет его новую реплику.
        modelSpokeThisTurn = false;
        if (!viaServer) finalizeTurn();
      }
      // Состояние разговора у модели с фоновым размышлением: IN_PROGRESS —
      // думает или говорит заполнитель, IDLE — ответ целиком закончен. Google
      // кладёт его в serverContent рядом с turnComplete (замер 2026-11-14);
      // документы показывают его и на верхнем уровне кадра — читаются оба.
      const status = (data.serverContent && data.serverContent.interactionStatus) || data.interactionStatus || null;
      // IDLE без turnComplete, пока модель думала: фоновая работа кончилась без
      // речи — ход закрыт.
      if (status === 'IDLE' && turnThinking && !(data.serverContent && data.serverContent.turnComplete)) {
        turnEnded();
        return;
      }
      if (data.serverContent) {
        const sc = data.serverContent;
        // Кадр закрытого разговора, который досчитывает последний ход: звука
        // больше не играем, пузырей новых не открываем. Отбой пришёлся до
        // начала ответа — обрываем ответ на первом его кадре.
        if (closed && cutPending && (sc.modelTurn || sc.outputTranscription)) cutAnswer();
        bumpIdle();
        const onlyTurnEnd = (sc.turnComplete || sc.interrupted) && !sc.modelTurn && !sc.inputTranscription && !sc.outputTranscription;
        // «Ход закончен» после «перебит» открывать новый ход не должен.
        if (turnStartedAt === null && !onlyTurnEnd) turnStartedAt = performance.now();
        // v1.13.0: emit синтетический onUserSpeechStarted на ПЕРВОМ serverContent
        // хода — ДО transcript deltas и ДО modelTurn audio. Surface pre-create
        // user bubble — гарантирует порядок user → assistant.
        // A turn that opens with the model's own frame while a late answer is due and nothing of his is heard — the
        // «Готово…» of a long deed: no place for his line. Should his words come in it after all, the place opens then.
        const hisNow = !!(sc.inputTranscription && visibleText(String(sc.inputTranscription.text || '')));
        if (lateDue > 0 && performance.now() - lateAt > LATE_TURN_MS) lateDue = 0;
        if (!speechStartedEmittedThisTurn && !onlyTurnEnd && !closed && lateDue > 0 && !lateTurn && !hisNow && !turnUserText.trim()) {
          lateTurn = true;
        }
        if (!speechStartedEmittedThisTurn && !onlyTurnEnd && !closed && (!lateTurn || hisNow)) {
          speechStartedEmittedThisTurn = true;
          tell('onUserSpeechStarted', { itemId: `${pairId()}-u` });
        }
        if (sc.modelTurn && sc.modelTurn.parts) {
          for (const p of sc.modelTurn.parts) {
            if (p.inlineData && p.inlineData.data) {
              // Новый кусок речи: модель больше не молчит в фоне.
              turnThinking = false;
              // v1.14.x звук: первый аудио-кусок ответа модели = конец реплики
              // пользователя. Режем сегмент один раз за turn; WAV ждёт finalizeTurn.
              if (!isPtt && !modelSpokeThisTurn && segmentRecorder && segmentRecorder.isRecording()) {
                try { lastUserSegmentWav = segmentRecorder.endSegment(); } catch (err) { fault('the sound of his words was not kept', err); }
                modelSpokeThisTurn = true; segStartTs = 0;
              }
              if (!teacherSpokeThisTurn && turnUserEndedAt == null) turnUserEndedAt = performance.now();
              // The answer to a call is speaking: the next end of speech closes the pair.
              if (toolAnswered) { toolHold = false; toolAnswered = false; }
              teacherSpokeThisTurn = true;
              if (!closed) playPcmChunk(p.inlineData.data);
            }
          }
        }
        if (sc.inputTranscription && typeof sc.inputTranscription.text === 'string') {
          const t = visibleText(sc.inputTranscription.text);
          if (t) {
            turnUserText += t;
            tell('onUserTranscriptDelta', { itemId: `${pairId()}-u`, text: t });
          }
        }
        if (sc.outputTranscription && typeof sc.outputTranscription.text === 'string') {
          let t = visibleText(sc.outputTranscription.text);
          if (t) turnThinking = false;
          // Следующий кусок речи того же ответа — с пробелом после прежнего.
          if (t && pieceBreak) {
            pieceBreak = false;
            if (turnAssistantText && !/\s$/.test(turnAssistantText) && !/^\s/.test(t)) t = ' ' + t;
          }
          // Оборванный ответ дальше не растёт — ни после «перебит», ни после
          // отбоя, ни после отмены в «нажми и говори»: с мига обрыва звук этого
          // хода больше не считается, и текст обязан стоять вместе с ним, иначе
          // доля прозвучавшего (heardText) легла бы на текст длиннее
          // пришедшего до обрыва звука.
          if (t && !turnInterrupted && turnHeardSec === null) {
            turnAssistantText += t;
            tell('onAssistantTranscriptDelta', { itemId: `${pairId()}-a`, text: t, isFinal: false });
          }
        }
        if (sc.interrupted) {
          log('interrupted');
          // v1.5.255 legacy: server confirmed the cut.
          playbackSuppressed = false;
          stopPlaybackImmediately();
          if (isPtt && !closed) {
            if (!holdToTalk && micTrack) micTrack.enabled = true;
            pttState = 'ready';
            tell('onPttStateChange', 'ready');
          }
          // Ход закроется по «ход закончен», который Google шлёт следом вместе
          // с расходом; не пришёл — закрываем сами.
          turnInterrupted = true;
          // На пути через сервер ход закрывает сервер: по «ход закончен» или по
          // своему таймеру — тогда приходит новый номер пары ({lex:{pair}}).
          if (!viaServer) {
            if (interruptTimer) clearTimeout(interruptTimer);
            interruptTimer = setTimeout(() => { interruptTimer = null; if (turnInterrupted) finalizeTurn(); }, INTERRUPT_CLOSE_MS);
          }
        }
        // Кусок речи кончился, а модель ещё думает (IN_PROGRESS): ход не
        // закрывается, «нажми и говори» не возвращает микрофон — открытая в
        // это время реплика (activityStart) останавливает модель, и ответа не
        // будет вовсе (замер 2026-11-14). Перебитый ход закрывается, как всегда.
        // A call of a function out or answered and not spoken yet (toolHold): the same — the answer is one turn
        // with its filler.
        const piece = !!sc.turnComplete && (status === 'IN_PROGRESS' || toolHold) && !turnInterrupted && !closed;
        if (piece) {
          playbackSuppressed = false;
          turnThinking = true;
          pieceBreak = true;
        } else if (sc.turnComplete) {
          turnEnded();
        }
        // v1.14.x звук: модель договорила → снова очередь пользователя.
        if (!isPtt && sc.generationComplete && segmentRecorder && !closed) {
          modelSpokeThisTurn = false;
          segmentRecorder.beginSegment(); segStartTs = Date.now();
        }
        // Заполнитель: запись реплики человека (уже отрезанная первым звуком
        // ответа) звуком следующего куска не перезаписывается.
        if (piece) modelSpokeThisTurn = true;
        return;
      }
      if (data.goAway) {
        log('goAway received, timeLeft =', data.goAway.timeLeft);
      }
    }

    // The calls of functions (voice/voice-tools.js; handleTools of GeminiVoice+Tools.swift, rule for rule): a call is
    // answered once (by its id), a cancelled one is not answered, a failure answers with an error — the model never
    // hangs. No runner (the voice declares no function) — a call is answered with an error.
    function handleTools(data) {
      const T = global.LexVoiceTools;
      if (!T) return;
      bumpIdle();
      if (!toolRunner) toolRunner = T.createRunner({ tools: null, ask: null });
      const runner = toolRunner;
      if (data.toolCallCancellation) {
        const ids = Array.isArray(data.toolCallCancellation.ids) ? data.toolCallCancellation.ids : [];
        runner.cancel(ids);
        for (const id of ids) fastOut.delete(id);
        // Deeds: a quick call still out keeps holding the turn.
        if (!runner.deeds || fastOut.size === 0) toolHold = false;
        log('tools: calls cancelled by Google:', ids.join(', '));
        return;
      }
      const fresh = runner.take(T.geminiCalls(data));
      if (!fresh.length) return;
      if (runner.deeds) { handleDeeds(runner, fresh); return; }
      toolHold = true;
      toolAnswered = false;
      const at = performance.now();
      for (const f of fresh) log('tools: toolCall', f.name, 'id', f.id, ', question', String((f.args && f.args.question) || '').length, 'chars');
      const sock = ws;
      // His words of this turn up to the call, as Google's inputTranscription gave them (never the model's text),
      // taken at the call's frame; none yet — the transcription may come after the call: wait for it a little.
      const heardAt = turnUserText;
      const heard = () => heardAt.trim() ? heardAt
        : T.waitUntil(() => closed || !!turnUserText.trim(), T.HEARD_WAIT_MS).then(() => turnUserText);
      runner.run(fresh, heard).then((answers) => {
        const ms = Math.round(performance.now() - at);
        const live = answers.filter((a) => !a.cancelled);
        if (closed || !sock || ws !== sock || sock.readyState !== WebSocket.OPEN) {
          log('tools: the answer did not go — the conversation is closed (+' + ms + ' ms)');
          return;
        }
        if (live.length) {
          try { sock.send(JSON.stringify(T.geminiResponseFrame(live, runner.nonBlocking))); } catch (err) { warn('tools: toolResponse send failed:', err); fault('tools: the answer did not go to the model', err); }
          toolAnswered = true;
        } else {
          toolHold = false;
        }
        bumpIdle();
        log('tools: toolResponse sent +' + ms + ' ms:', answers.map((a) => a.name + (a.isError ? ' (error)' : '') + ' ' + a.text.length + ' chars').join(', ')
          + (live.length < answers.length ? ' — ' + (answers.length - live.length) + ' cancelled, not sent' : ''));
      });
    }

    // The deeds' way (a recipe with tools.deeds): every call to the door voice-do on its own, answered by its own frame
    // as soon as its answer is ready. A quick call holds the turn (its filler and its answer are one pair); a long one
    // (deeds.slow, NON_BLOCKING at Google) does not — its filler closes the pair, the talk goes on, and its late answer
    // goes with scheduling WHEN_IDLE (Google lets the model finish and say «Готово…» as a turn of its own, a pair
    // without his words; a quiet one SILENT — nothing said), then the word `told` with its job. The conversation closed
    // by then — nothing is sent: the server lays the answer in the chat itself.
    function handleDeeds(runner, fresh) {
      const T = global.LexVoiceTools;
      const sock = ws;
      const at = performance.now();
      const quick = fresh.filter((f) => runner.holds(f.name));
      if (quick.length) {
        for (const f of quick) if (f.id) fastOut.add(f.id);
        toolHold = true;
        toolAnswered = false;
      }
      for (const f of fresh) log('tools: toolCall', f.name, 'id', f.id, runner.isSlow(f.name) ? '(long)' : '(quick)');
      // His words of this turn up to the call (Google's inputTranscription); only a function of deeds.heard waits for a
      // late transcription, the rest go with what was heard by the call (maybe nothing).
      const heardAt = turnUserText;
      const heard = (now) => (now || heardAt.trim()) ? heardAt
        : T.waitUntil(() => closed || !!turnUserText.trim(), T.HEARD_WAIT_MS).then(() => turnUserText);
      runner.each(fresh, heard, (a) => {
        const ms = Math.round(performance.now() - at);
        if (a.id) fastOut.delete(a.id);
        if (closed || !sock || ws !== sock || sock.readyState !== WebSocket.OPEN) {
          log('tools: the answer did not go — the conversation is closed (+' + ms + ' ms):', a.name);
          return;
        }
        if (a.cancelled) {
          if (!a.slow && fastOut.size === 0 && !toolAnswered) toolHold = false;
          log('tools: ' + a.name + ' cancelled by Google, not sent (+' + ms + ' ms)');
          return;
        }
        try { sock.send(JSON.stringify(T.geminiDeedFrame(a))); } catch (err) { warn('tools: toolResponse send failed:', err); fault('tools: the answer did not go to the model', err); return; }
        // A quick answer: the model speaks it next — that turn's end closes the pair. A long one's late answer touches
        // no hold: «Готово…» is its own turn.
        if (!a.slow) toolAnswered = true;
        else if (!a.quiet) { lateDue += 1; lateAt = performance.now(); }
        bumpIdle();
        log('tools: toolResponse sent +' + ms + ' ms:', a.name + (a.slow ? (a.quiet ? ' (long, silent)' : ' (long, when idle)') : '') + (a.isError ? ' (error)' : '') + ' ' + a.text.length + ' chars');
        if (a.job) { try { host.post({ type: 'LEX_DIRECT_VOICE_TOLD', callId: directCall && directCall.callId, job: a.job }); } catch (err) { fault('tools: the server was not told that the answer is given', err); } }
        const href = a.client && typeof a.client.open === 'string' ? a.client.open : '';
        if (href) openAfterAnswer(href, turnIndex);
      });
    }
    // client.open of a deed's answer: opened once the voice has said that answer — its turn ended (the pair closed after
    // the answer went) and its sound played out — but no later than OPEN_WAIT_MS. Leaving the chat ends the call as any
    // leaving does.
    const OPEN_WAIT_MS = 6000;
    function openAfterAnswer(href, turnAt) {
      const T = global.LexVoiceTools;
      T.waitUntil(() => closed || (turnIndex > turnAt && !teacherSpeaking), OPEN_WAIT_MS).then(() => {
        log('tools: opening the link of the answer');
        tell('onOpenLink', href);
      });
    }

    // Ход закончен у Google — turnComplete не на заполнителе (у модели с
    // фоновым размышлением это IDLE, у остальных каждый turnComplete) или IDLE
    // без turnComplete после фонового размышления: в «нажми и говори» снова
    // очередь человека, пара закрывается.
    function turnEnded() {
      playbackSuppressed = false;
      if (isPtt && !closed) {
        if (!holdToTalk && micTrack) micTrack.enabled = true;
        pttState = 'ready';
        pttActivityOpen = false;
        tell('onPttStateChange', 'ready');
      }
      finalizeTurn();
    }

    // Закрыть ход: пузыри — итоговым текстом, пара реплик с расходом — на
    // сервер (там её пишут в беседу и списывают деньги), та же пара под теми
    // же уидами — в копию беседы на устройстве.
    async function finalizeTurn() {
      if (interruptTimer) { clearTimeout(interruptTimer); interruptTimer = null; }
      const typed = pendingTyped;
      const userText = turnUserText.trim() || typed.trim();
      const streamedText = turnAssistantText.trim();
      const asstText = heardText(streamedText, turnAudioSec, turnHeardSec);
      const usage = turnUsage;
      const id = pairId();
      const totalMs = turnStartedAt !== null ? Math.round(performance.now() - turnStartedAt) : null;
      const ttftMs = (turnStartedAt !== null && turnFirstAudioAt !== null)
        ? Math.round(turnFirstAudioAt - turnStartedAt) : null;
      const userEndedAt = turnUserEndedAt;
      const wasInterrupted = turnInterrupted;
      // Место реплики человека в ленте уже занято (onUserSpeechStarted): ход
      // без его слов это место освобождает, иначе пустой пузырь остался бы
      // висеть (у ответа модели, пришедшего после её фонового размышления
      // отдельным ходом, реплики человека нет вовсе).
      const hadSpeechStart = speechStartedEmittedThisTurn;
      // Ответ у Google начался (пришёл его звук или текст), даже если человек
      // не услышал из него ничего. Без расхода сервер по этому признаку
      // списывает минимум за ход (voice-floor.ts). Только у хода, закрытого
      // отбоем (обрыв, срок ожидания): посреди разговора ход без расхода
      // закрывает таймер перебивания, и опоздавший расход Google ляжет в
      // следующую пару — минимум сверху был бы вторым списанием того же хода.
      const answered = closed && (!!streamedText || teacherSpokeThisTurn);

      // The «Готово…» turn said (the model spoke, no words of his): that late answer is no longer due.
      if (lateTurn && !userText && streamedText) lateDue = Math.max(0, lateDue - 1);
      lateTurn = false;
      // Сбросить ход ДО любых await: следующий кадр уже про новый ход.
      turnIndex += 1;
      turnUserText = '';
      turnAssistantText = '';
      turnStartedAt = null;
      turnFirstAudioAt = null;
      turnUsage = null;
      turnUserEndedAt = null;
      turnInterrupted = false;
      turnAudioSec = 0;
      turnHeardSec = null;
      teacherSpokeThisTurn = false;
      speechStartedEmittedThisTurn = false;
      turnThinking = false;
      pieceBreak = false;
      toolHold = false;
      toolAnswered = false;
      if (typed) pendingTyped = '';
      // Последний ход закрытого разговора досчитан — связь закрывается сейчас
      // же (settleAndReport): в живом режиме Google после обрыва уже начинает
      // ответ заново.
      if (settleResolve && (asstText || usage || cutSent)) endSettle();

      // Пустой ход (кадр «ход закончен» без слов и без расхода) — ничего не
      // пишем и номер пары не тратим.
      // Набежавший на экран ответ, от которого не прозвучало ничего: в беседу
      // он не ляжет, и пузырь с ним снимается.
      const dropStreamed = () => {
        if (streamedText && !asstText) {
          tell('onAssistantTranscriptDropped', { itemId: `${id}-a` });
        }
      };
      const dropUserPlace = () => {
        if (!userText && hadSpeechStart) {
          tell('onUserTranscriptFailed', { itemId: `${id}-u` });
        }
      };
      if (!userText && !asstText && !usage) {
        dropStreamed();
        dropUserPlace();
        turnIndex -= 1;
        armNextSpeech();
        return;
      }
      // На пути через сервер номер следующей пары назначает сервер.
      if (!viaServer) pairSeq += 1;

      // Расход уже разложен по видам и сложен по кадрам хода.
      const breakdown = usage;
      if (breakdown) for (const k of Object.keys(sessionUsage)) sessionUsage[k] += Number(breakdown[k] || 0);
      if (totalMs) sessionMs += totalMs;
      const turnInfo = {
        userText, assistantText: asstText,
        actualModel: voiceApiModel,
        tokensIn: 0, tokensOut: 0,
        breakdown,
        totalMs, ttftMs,
        turnIndex: turnIndex - 1,
        inputCost: null,
        outputCost: null,
        interrupted: wasInterrupted,
      };
      if (userText) {
        noteShown(`${id}-u`, userText);
        tell('onUserTranscriptComplete', { itemId: `${id}-u`, finalText: userText });
      } else {
        dropUserPlace();
      }
      if (asstText) {
        noteShown(`${id}-a`, asstText);
        tell('onAssistantTranscriptComplete', { itemId: `${id}-a`, finalText: asstText });
      } else {
        dropStreamed();
      }

      // Пара — на сервер сразу. Тексты — ровно те, что легли в пузыри; расход
      // — как его прислал Google, разложенный по видам (звук/текст). На пути
      // через сервер пару пишет и оплачивает сам сервер, а копия беседы
      // пишется по его ответу (relayTurnSaved).
      if (!viaServer) server.sendTurn({
        id,
        user: userText ? { text: userText, endedAt: userEndedAt != null ? userEndedAt : performance.now() } : null,
        teacher: asstText ? { text: asstText, endedAt: performance.now() } : null,
        usage: breakdown,
        answered,
      });

      // Копия беседы на устройстве — под теми же уидами, что у сервера.
      const videoId = resolveVideoId(cfg);
      if (!viaServer && videoId && (userText || asstText)) {
        const items = [];
        if (userText) items.push({ role: 'user', text: userText, uid: `voice:${id}-u` });
        if (asstText) items.push({ role: 'assistant', text: asstText, uid: `voice:${id}-a` });
        global.LexVoiceThreadWriter.flushItemsViaSW({
          videoId, items,
          noPersistentThread: cfg.noPersistentThread === true,
          marker: cfg.threadTurnMarker || null,   // '[word]' у попапа по слову
        });
      }
      // Путь через сервер: номер следующей пары приходит от сервера следом
      // ({lex:{pair}}) — пузырь перебившей реплики встаёт там, под ним.
      if (!viaServer) armNextSpeech();

      // v1.14.x звук: WAV реплики пользователя этого хода.
      if (!lastUserSegmentWav && segmentRecorder && segmentRecorder.isRecording() && !closed) {
        try { lastUserSegmentWav = segmentRecorder.endSegment(); } catch (err) { fault('the sound of his words was not kept', err); }
      }
      const userSegmentWav = lastUserSegmentWav;
      lastUserSegmentWav = null;

      // Учёт устройства — для сверки: деньги этого хода списал сервер по паре
      // выше, отчёт о конце разговора у Gemini больше не списывает.
      const teleResp = await global.LexVoiceTelemetry.recordVoiceCall({
        recordCall: cfg.recordCall === true,
        payload: {
          billTo: 'server-aggregate',
          callId,
          responseId: id,
          videoId,
          voiceModelId: cfg.voiceModelId || null,
          promptText: lastPromptRefs ? '' : (lastInstructions || ''),
          turn_index: turnIndex - 1,
          input_text: userText || null,
          output_text: asstText || null,
          ttft_ms: ttftMs,
          total_ms: totalMs,
          breakdown,
          effort: null,
          max_tokens: null,
          error_message: null,
          http_status: null,
          transcription_mode: null,
          surface: cfg.surface || null,
          audioB64: userSegmentWav,
        },
      });
      if (teleResp) {
        turnInfo.inputCost = teleResp.inputCost;
        turnInfo.outputCost = teleResp.outputCost;
      }

      if (cfg.recordCall === true) {
        try {
          host.post({
            type: 'LEX_LOG_VOICE_TURN',
            payload: {
              voiceModelId: cfg.voiceModelId || null,
              surface: cfg.surface || null,
              videoId,
              turn_index: turnIndex - 1,
              user_speech: userText || null,
              audio_input: !!userSegmentWav,
              audioB64: userSegmentWav,
              assistant_text: asstText || null,
              usage_main: breakdown,
              usage_oob: null,
              transcription_mode: null,
            },
          });
        } catch (_) { /* the journal of the extension: the talk goes on without it */ }
      }

      tell('onAssistantTurnComplete', turnInfo);
    }

    // Человек заговорил поверх учителя — пузырь его реплики встаёт сразу за
    // закрытым ходом, не дожидаясь расшифровки.
    function armNextSpeech() {
      if (!pendingSpeechStart) return;
      pendingSpeechStart = false;
      if (closed) return;
      speechStartedEmittedThisTurn = true;
      turnStartedAt = performance.now();
      tell('onUserSpeechStarted', { itemId: `${pairId()}-u` });
    }

    function parseGeminiUsageBreakdown(usage) {
      if (!usage) return null;
      // promptTokensDetails / responseTokensDetails — массивы
      // {modality:'TEXT'|'AUDIO'|'VIDEO'|'IMAGE', tokenCount}. У Live выход
      // называется responseTokensDetails (замерено 2026-09-25); старое имя
      // candidatesTokensDetails — у обычного generateContent, оставлено
      // запасным.
      function aggregate(details) {
        const out = { TEXT: 0, AUDIO: 0 };
        if (Array.isArray(details)) {
          for (const d of details) {
            const mod = d && d.modality;
            if (mod === 'TEXT' || mod === 'AUDIO') out[mod] += (d.tokenCount || 0);
          }
        }
        return out;
      }
      const inAgg = aggregate(usage.promptTokensDetails);
      const outAgg = aggregate(usage.responseTokensDetails || usage.candidatesTokensDetails);
      const cachedAgg = aggregate(usage.cacheTokensDetails);
      const cachedTotal = usage.cachedContentTokenCount || 0;
      // Кэш по видам, если Google его разложил; иначе весь — в текст.
      const byMod = (cachedAgg.TEXT + cachedAgg.AUDIO) > 0;
      return {
        textInput: inAgg.TEXT,
        audioInput: inAgg.AUDIO,
        textCachedInput: byMod ? cachedAgg.TEXT : cachedTotal,
        audioCachedInput: byMod ? cachedAgg.AUDIO : 0,
        textOutput: outAgg.TEXT,
        audioOutput: outAgg.AUDIO,
        thoughtsOutput: usage.thoughtsTokenCount || 0,
      };
    }

    async function stop(opts) {
      if (closed) return;
      const reason = (opts && opts.reason) || 'manual';
      teardown(reason);
      tell('onDisconnected', Object.assign({ reason }, opts && opts.source ? { source: opts.source } : {}));
    }

    // Микрофон, звук ответа, анализаторы — то, что человек видит и слышит.
    function releaseMedia() {
      stopRmsLoop();
      try { stopPlaybackImmediately(); } catch (err) { fault('the answer was not stopped', err); }
      try { if (segmentRecorder) { if (segmentRecorder.isRecording()) lastUserSegmentWav = segmentRecorder.endSegment(); segmentRecorder.dispose(); } } catch (err) { fault('the sound of his words was not kept', err); }
      if (micProc) micProc.onaudioprocess = null;
      // Each part apart: one that is gone already must not keep the next one — the microphone last of all.
      for (const part of [micProc, micSource, micSink, micAnalyser]) { try { if (part) part.disconnect(); } catch (_) { /* gone already */ } }
      for (const ctx of [micCtx, playbackCtx, analyserCtx]) { try { if (ctx) ctx.close(); } catch (_) { /* closed already */ } }
      try { if (localStream) localStream.getTracks().forEach((t) => t.stop()); } catch (err) { fault('the microphone was not let go', err); }
      localStream = null; micTrack = null;
      micCtx = null; micSource = null; micProc = null; micSink = null;
      playbackCtx = null;
      analyserCtx = null; micAnalyser = null; playbackAnalyser = null;
    }

    // reason — почему кончился разговор; серверу из них уходят только те, что
    // заметило само устройство (тишина, предел времени).
    let endReason = null;
    function teardown(reason) {
      closed = true;
      endReason = reason || null;
      server.stopPresence();
      clearTimers();
      if (relayPing) { clearInterval(relayPing); relayPing = null; }
      if (goTimer) { clearTimeout(goTimer); goTimer = null; }
      audioHold = null;
      // Отбой — серверу СРАЗУ: строка разговора закрывается в миг нажатия, и
      // следующее нажатие не упирается в «разговор уже идёт». Связь с воркером
      // — сразу за отбоем (done только если отбой ушёл отсюда).
      const endSent = server.hangup(reason);
      server.closeLink(endSent);
      // v1.14.x voice_session: цельная дорожка сеанса — до освобождения ctx.
      try {
        if (sessionRecorder) {
          const wav = sessionRecorder.endSession();
          if (wav) global.LexVoiceTelemetry.recordVoiceSession({
            recordCall: cfg.recordCall === true,
            payload: { voiceModelId: cfg.voiceModelId || null, surface: cfg.surface || null, videoId: resolveVideoId(cfg), audioB64: wav, callId },
          });
          sessionRecorder.dispose();
        }
      } catch (err) { fault('the recording of the talk was not kept', err); }
      releaseMedia();
      settleAndReport();
    }

    // Обрыв ответа у Google без закрытия связи (см. SETTLE_MS выше). Одна
    // команда на разговор; дальше ждём «ход закончен» не дольше CUT_WAIT_MS.
    function cutAnswer() {
      cutPending = false;
      if (cutSent || !ws || ws.readyState !== WebSocket.OPEN) return;
      cutSent = true;
      try {
        ws.send(JSON.stringify(isPtt
          ? { realtimeInput: { activityStart: {} } }
          : { clientContent: { turns: [], turnComplete: true } }));
        log('hang-up mid-turn: answer cut at the provider, waiting for its usage');
      } catch (err) { warn('cut send failed:', err); fault('the cut of the answer did not go', err); }
      armSettle(CUT_WAIT_MS);
    }
    function armSettle(ms) {
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => { settleTimer = null; endSettle(); }, ms);
    }
    function endSettle() {
      if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
      cutPending = false;
      if (settleResolve) { const r = settleResolve; settleResolve = null; r(); }
    }

    // Разговор кончился посреди хода: ответ обрывается у Google, его «ход
    // закончен» с расходом дожидается, и ход записывается и оплачивается, как
    // у OpenAI. Потом — незакрытый ход (человек договорил, ответа нет) и отчёт
    // о конце разговора.
    async function settleAndReport() {
      if (viaServer) { await relaySettleAndReport(); return; }
      // Ход у Google уже идёт: учитель заговорил, его перебили, или человек
      // договорил (Google слышал реплику целиком и отвечает — за это он
      // возьмёт деньги, даже если звук ответа ещё не пришёл). Человек
      // оборвал себя на полуслове — ждать нечего.
      const personDone = turnUserEndedAt != null || !!pendingTyped || (isPtt && pttState === 'speaking');
      const answerStarted = !!(turnAssistantText || teacherSpokeThisTurn);
      const open = !!(ws && ws.readyState === WebSocket.OPEN);
      // Модель думает в фоне (после заполнителя): обрывать нечего — команда
      // обрыва начала бы у Google новый ход, — а ответ придёт через секунды и
      // десятки секунд. Ход закрывается сразу тем, что уже пришло: вопрос,
      // заполнители и их расход (размышление после последнего куска Google
      // присылает только с куском речи, и его Lex не узнаёт).
      if (open && !turnThinking && (answerStarted || turnInterrupted || personDone)) {
        await new Promise((resolve) => {
          settleResolve = resolve;
          // Перебит — «ход закончен» уже в пути (~50 мс), обрывать нечего.
          if (turnInterrupted) armSettle(CUT_WAIT_MS);
          else if (answerStarted) cutAnswer();
          else { cutPending = true; armSettle(SETTLE_MS); }
        });
      }
      try { if (ws) { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; ws.close(); } } catch (_) { /* closed already */ }
      ws = null;
      try {
        if ((turnUserText && turnUserText.trim()) || (turnAssistantText && turnAssistantText.trim()) || turnUsage || pendingTyped) {
          await Promise.race([finalizeTurn(), new Promise((r) => setTimeout(r, 1500))]);
        }
      } catch (err) { fault('the last turn was not written', err); }
      // Пары, стоящие в очереди, — раньше отчёта (не дольше 4 с): отчёт ничего
      // не списывает, но сверку пишет по тому, что устройство насчитало.
      try { await Promise.race([server.drained(), new Promise((r) => setTimeout(r, 4000))]); } catch (err) { fault('the turns waiting for the server', err); }
      try {
        // usage/durationMs — итог пар этого разговора, как их посчитал сам
        // модуль. Воркер расширения шлёт отчёт из своего учёта, страница — из
        // этого итога: отчёт добирает пару, не дошедшую до сервера.
        host.post({ type: 'VOICE_SESSION_END', callId, model: cfg.voiceModelId, surface: cfg.surface || null, turns: pairSeq, usage: sessionUsage, durationMs: sessionMs });
      } catch (err) { fault('the end was not reported', err); }
    }

    // Путь через сервер: ход, который шёл, обрывает у Google и досчитывает
    // сервер (voice-talk) — отсюда только отбой; «что прозвучало» ушло раньше,
    // при обрыве звука (stopPlaybackImmediately). Записанный сервером ход
    // (relayTurnSaved) приходит, пока сервер не закрыл связь. Свой незакрытый
    // ход модуль закрывает только ПОСЛЕ этого, как на прямом пути после
    // «ход закончен»: поверхность, которая берёт итог хода сразу после отбоя
    // (heardNow, страница), должна застать его ещё открытым.
    async function relaySettleAndReport() {
      if (nextShift) { try { nextShift.onclose = null; nextShift.close(); } catch (_) { /* closed already */ } nextShift = null; }
      const reason = endReason === 'silence' || endReason === 'time_cap' ? endReason : 'user';
      relaySend({ type: 'end', reason });
      if (ws && ws.readyState === WebSocket.OPEN) {
        await new Promise((resolve) => {
          relayEndResolve = resolve;
          setTimeout(() => { if (relayEndResolve === resolve) { relayEndResolve = null; resolve(); } }, RELAY_END_WAIT_MS);
        });
      }
      try { if (ws) { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; ws.close(); } } catch (_) { /* closed already */ }
      ws = null;
      try {
        if ((turnUserText && turnUserText.trim()) || (turnAssistantText && turnAssistantText.trim()) || turnUsage || pendingTyped) {
          await Promise.race([finalizeTurn(), new Promise((r) => setTimeout(r, 1500))]);
        }
      } catch (err) { fault('the last turn was not written', err); }
      // Отчёт о конце уходит и здесь, но ничего не списывает: деньги этого
      // разговора считал сервер (voice-usage-report, authority 'listener').
      try {
        host.post({ type: 'VOICE_SESSION_END', callId, model: cfg.voiceModelId, surface: cfg.surface || null, turns: pairSeq, usage: sessionUsage, durationMs: sessionMs });
      } catch (err) { fault('the end was not reported', err); }
    }

    function sendUserText(text) {
      if (closed) return;
      const send = async () => {
        if (closed || !ws || ws.readyState !== WebSocket.OPEN) return;
        let payloadText = text;
        // v1.11.0 Область 6 + LESSONS 2026-05-04: для native-audio моделей
        // audio-input игнорирует clientContent.turns history — prior turns
        // вклеиваются в текст этого хода.
        const videoId = resolveVideoId(cfg);
        if (!viaServer && ownSeed && videoId && global.LexVoiceHistoryInjector
            && global.LexVoiceHistoryInjector.isNativeAudio(voiceApiModel)
            && typeof cfg.historyProvider === 'function') {
          try {
            const turns = await cfg.historyProvider();
            if (Array.isArray(turns) && turns.length > 0) {
              const lines = turns.map((t) =>
                `${t.role === 'assistant' ? 'Assistant' : 'User'}: ${t.content || ''}`);
              payloadText =
                'This is the prior conversation in this video — read it carefully and remember the facts:\n\n' +
                lines.join('\n') +
                '\n\n[end of prior conversation]\n\nNow reply to the user\'s next message.\n\nUser: ' + text;
            }
          } catch (err) {
            warn('native-audio history glue failed:', err && err.message || err);
          }
        }
        try {
          sendFrame(JSON.stringify({
            clientContent: {
              turns: [{ role: 'user', parts: [{ text: payloadText }] }],
              turnComplete: true,
            },
          }));
        } catch (err) { warn('sendUserText failed:', err); fault('the typed words did not go', err); }
        // Модель думает в фоне: набранный текст — новая пара, прежняя (вопрос
        // и заполнители) закрывается сейчас. На пути через сервер её закрывает
        // сервер, и текст ждёт номера новой пары ({lex:{pair}}).
        if (turnThinking) {
          if (viaServer) { typedAfterSplit = typedAfterSplit ? typedAfterSplit + '\n' + text : text; return; }
          finalizeTurn();
        }
        // Набранный текст — реплика человека ближайшего хода: расшифровки у
        // него нет, и в беседу (на сервере и в копии) он ляжет парой с ответом
        // учителя, когда ход закроется.
        pendingTyped = pendingTyped ? pendingTyped + '\n' + text : text;
        if (turnUserEndedAt == null) turnUserEndedAt = performance.now();
      };
      if (setupComplete) send(); else pendingSends.push(send);
    }

    // v1.11.0 / legacy shared.js v1.5.252 handleGeminiPttButtonClick.
    //
    // OpenAI Realtime mapping        Gemini Live mapping
    //   input_audio_buffer.commit  →  realtimeInput.activityEnd
    //   response.create            →  (no-op — model replies
    //                                  automatically once activityEnd
    //                                  lands on AAD-disabled session)
    //   response.cancel +          →  realtimeInput.activityStart
    //     output_audio_buffer.clear   (also implicitly re-opens the
    //                                  next user turn — server emits
    //                                  serverContent.interrupted)
    //   response.done              →  serverContent.turnComplete
    //
    // Voice-mode (AAD on): no-op — server VAD detects end of speech.
    function commitTurn() {
      if (closed) return;
      if (!isPtt) return;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      bumpIdle();
      if (pttState === 'ready') {
        // ready → speaking: commit accumulated audio. Mute mic first
        // so the model's response can't leak into a future user turn
        // via the open mic.
        playbackSuppressed = false;
        // v1.15.x B: PTT конец реплики = ручной commit. Режем сегмент здесь (по
        // кнопке), ДО глушения mic; WAV ждёт finalizeTurn (как OpenAI PTT).
        try { if (segmentRecorder && segmentRecorder.isRecording()) lastUserSegmentWav = segmentRecorder.endSegment(); } catch (err) { fault('the sound of his words was not kept', err); }
        if (micTrack) micTrack.enabled = false;
        try {
          sendFrame(JSON.stringify({ realtimeInput: { activityEnd: {} } }));
        } catch (err) {
          warn('ws.send (activityEnd) failed:', err); fault('push to talk: the end of his words did not go', err);
        }
        pttActivityOpen = false;
        pttState = 'speaking';
        tell('onPttStateChange', 'speaking');
      } else {
        // speaking → ready (cancel / barge-in). Order matters:
        //   1. Stop local playback FIRST — Web Audio drains queued
        //      chunks otherwise (v1.5.254).
        //   2. Suppress incoming chunks until interrupted/turnComplete
        //      lands (v1.5.255 — server has ~100–300 ms RTT before it
        //      actually stops).
        //   3. Tell server to stop via activityStart on AAD-disabled
        //      session — server emits serverContent.interrupted.
        //   4. Re-enable the mic + flip the state immediately — user
        //      has already moved on; don't wait for interrupted.
        stopPlaybackImmediately();
        playbackSuppressed = true;
        // Модель думает в фоне: нажатие — новая реплика человека, прежняя пара
        // (вопрос и заполнители) закрывается сейчас. «Перебит» в ответ на него
        // не придёт — звука нет. На пути через сервер пару закрывает сервер.
        if (turnThinking && !viaServer) finalizeTurn();
        try {
          sendFrame(JSON.stringify({ realtimeInput: { activityStart: {} } }));
          pttActivityOpen = true;
          pttChunksSinceStart = 0;
        } catch (err) {
          warn('ws.send (activityStart on cancel) failed:', err); fault('push to talk: the stop of the answer did not go', err);
        }
        if (micTrack) micTrack.enabled = true;
        pttState = 'ready';
        tell('onPttStateChange', 'ready');
      }
    }

    // «Нажми и держи» (страница и программа для Мака, 2026-09-29): палец на
    // кнопке — реплика идёт, отпустил — реплика закончена. До этого страница
    // держала живой разговор и на «отпустил» только глушила микрофон, и
    // учитель ждал, пока слух Google насчитает паузу после речи (1,5 с по
    // опубликованной ручке, у живого голоса дольше). Теперь это тот же режим
    // «нажми и говори», что в расширении: слух Google выключен, конец реплики
    // отмечает activityEnd, и ответ идёт сразу.
    //   talkPress — учитель ещё отвечает: ответ обрывается (как отмена в
    //     commitTurn), микрофон открыт; реплику откроет первый же кусок звука
    //     (activityStart в цикле микрофона).
    //   talkRelease — реплика закончена, если звук после activityStart уже
    //     ушёл; иначе (касание короче первого куска звука, или только оборвал
    //     учителя) микрофон просто закрывается, а открытая реплика ждёт
    //     следующего нажатия — пустую реплику Google отвечать не станет.
    function talkPress() {
      if (closed || !isPtt) return;
      if (pttState === 'speaking') commitTurn();
      if (micTrack) micTrack.enabled = true;
    }
    function talkRelease() {
      if (closed || !isPtt) return;
      if (pttState === 'ready' && pttActivityOpen && pttChunksSinceStart > 0) { commitTurn(); return; }
      if (micTrack) micTrack.enabled = false;
    }

    function mute(on) {
      if (closed) return;
      if (micTrack) micTrack.enabled = !on; else fault('mute: there is no microphone', null, 'no_microphone');
    }

    function updateInstructions(text) {
      // Промпт держит сервер — местной подмене тут делать нечего (то же
      // правило, что у OpenAI: updateInstructions skipped на server-held).
      // Без этого следующая сессия стартовала бы с локальным текстом, то есть
      // с пустой ролью.
      if (lastPromptRefs) { log('updateInstructions skipped (server-held prompt)'); return; }
      // Gemini Live setup is frozen after setupComplete (per spec). Note
      // and queue for next session start.
      lastInstructions = text || '';
      log('updateInstructions queued for next session (Live setup is frozen)');
    }

    function updateKnobs(knobsPatch) {
      // Same — Gemini Live config frozen. Cache for next start.
      lastKnobs = Object.assign({}, lastKnobs || {}, knobsPatch || {});
      log('updateKnobs queued for next session (Live setup is frozen)');
    }

    return {
      start,
      stop,
      sendUserText,
      mute,
      isOpen: () => opened && !closed,
      isConnecting: () => connecting,
      // Номер разговора, который назначил сервер (null — ещё не назначен).
      callId: () => callId,
      // Ответ незакрытого хода, каким он ляжет в беседу, — прямо сейчас. После
      // отбоя текст не растёт, поэтому это и есть итог хода: поверхности, у
      // которой лента закрывается вместе с отбоем, не нужно ждать «ход
      // закончен» (страница). null — ответа в этом ходе нет.
      heardNow: () => {
        const streamed = turnAssistantText.trim();
        if (!streamed) return null;
        return { itemId: `${pairId()}-a`, text: heardText(streamed, turnAudioSec, turnHeardSec) };
      },
      commitTurn,
      talkPress,
      talkRelease,
      updateInstructions,
      updateKnobs,
    };
  }

  // ── Helpers ──────────────────────────────────────────────────────────
  function makeCallbacks(cfg) {
    return {
      onConnecting: cfg.onConnecting,
      onConnected: cfg.onConnected,
      onDisconnected: cfg.onDisconnected,
      onError: cfg.onError,
      onUserSpeechStarted: cfg.onUserSpeechStarted,
      onUserTranscriptDelta: cfg.onUserTranscriptDelta,
      onUserTranscriptComplete: cfg.onUserTranscriptComplete,
      onUserTranscriptFailed: cfg.onUserTranscriptFailed,
      onAssistantTranscriptDelta: cfg.onAssistantTranscriptDelta,
      onAssistantTranscriptComplete: cfg.onAssistantTranscriptComplete,
      // Ответ набежал на экран, а не прозвучало из него ничего — снять пузырь.
      onAssistantTranscriptDropped: cfg.onAssistantTranscriptDropped,
      onAssistantTurnComplete: cfg.onAssistantTurnComplete,
      onMicLevel: cfg.onMicLevel,
      onPlaybackLevel: cfg.onPlaybackLevel,
      onPttStateChange: cfg.onPttStateChange,
      // Пара реплик не дошла до сервера и после повторов (voice/call-server.js).
      onTurnNotSaved: cfg.onTurnNotSaved,
      // Страница: поток микрофона и «учитель говорит».
      onLocalStream: cfg.onLocalStream,
      onTeacherSpeaking: cfg.onTeacherSpeaking,
      // A deed's answer names a link of Lex to open (client.open, deeds 2026-12-08): the surface opens it its own way.
      onOpenLink: cfg.onOpenLink,
    };
  }

  // Сумма расхода по видам: у модели с фоновым размышлением на ход приходит
  // несколько кадров расхода, по одному на кусок речи, и каждый — отдельная
  // генерация (живой замер 2026-11-14). null + b = b.
  function addUsageBreakdown(a, b) {
    if (!b) return a || null;
    if (!a) return Object.assign({}, b);
    const out = Object.assign({}, a);
    for (const k of Object.keys(b)) out[k] = Number(out[k] || 0) + Number(b[k] || 0);
    return out;
  }

  // Расшифровка без знаков нулевой ширины: у модели с фоновым размышлением
  // целый кусок речи пришёл расшифровкой «\u200b» (замер 2026-11-14), а trim()
  // такие знаки не снимает — в беседу лёг бы невидимый ответ.
  function visibleText(t) {
    return typeof t === 'string' ? t.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '') : '';
  }

  // Доля текста ответа, которая прозвучала: звук обрезан на heardSec из
  // audioSec пришедших секунд. Речь идёт ровным темпом, поэтому доля звука —
  // доля текста; обрезка — по концу слова, на котором звук оборвался. Звук
  // прозвучал весь (или обрыва не было) — текст целиком.
  function heardText(text, audioSec, heardSec) {
    if (!text || heardSec == null) return text;
    if (!(audioSec > 0)) return '';
    const share = heardSec / audioSec;
    if (share >= 0.98) return text;
    if (share <= 0) return '';
    let n = Math.round(text.length * share);
    while (n < text.length && !/\s/.test(text[n])) n++;
    return text.slice(0, n).trimEnd();
  }

  // Разговор начинает сервер (llm-proxy voice-token-gemini, через воркер):
  // деньги, занятость линии, запас, строка разговора, ключ Google с зашитой
  // настройкой. Ответ — номер разговора, ключ и модель; текста промпта в нём
  // нет. Отказ по сути (не вошёл, нет денег, линия занята, очередь, промпт не
  // опубликован) — ожидаемое «нет», не поломка: onDisconnected с причиной
  // gate-… и помеченная ошибка, по которой поверхность пишет надпись.
  async function requestGoogleCall(cfg, promptRefs, extra, host) {
    return host.send({
      type: 'VOICE_TOKEN_GEMINI',
      linkId: extra && extra.linkId || null,
      model: cfg.voiceModelId,
      meta: {
        videoId: resolveVideoId(cfg), surface: cfg.surface || null,
        ...(cfg.newsChatProvider && cfg.newsChatProvider() ? { newsChat: true } : {}),
        // Тип страницы разговора: голос поднимается и в суперчате на
        // произвольном сайте, где 'youtube' был бы неправдой.
        pageType: (global.LexPageType && global.LexPageType.current()) || null,
      },
      // Указатели, по которым сервер соберёт инструкцию и зашьёт её в ключ.
      // Текста инструкций устройство не шлёт вовсе: сервер его не принимает
      // (без указателей — отказ 400 'prompt').
      promptRefs: promptRefs || null,
      knobs: (extra && extra.knobs) || null,
      voiceName: (extra && extra.voiceName) || null,
      ptt: !!(extra && extra.ptt),
      // Этот модуль умеет путь через сервер (voice-talk). Без флага сервер
      // даёт только прямой путь — так он бережёт сборки, которые его не умеют.
      relay: true,
    });
  }

  // Ответ сервера на старт → номер разговора и ключ, либо помеченная ошибка.
  function googleCallOf(resp, cb) {
    if (resp && resp.ok && resp.callId && resp.route === 'server' && resp.relayUrl && resp.secret) {
      return { route: 'server', relayUrl: resp.relayUrl, secret: resp.secret, callId: resp.callId, apiModel: resp.apiModel || null };
    }
    if (resp && resp.ok && resp.token && resp.callId) return { route: 'direct', token: resp.token, callId: resp.callId, apiModel: resp.apiModel || null };
    const gate =
      (resp && resp.__gate === 'login') ? ['login', '__LEX_VOICE_LOGIN__'] :
      // 402 = денег нет (llm-proxy): просьба пополнить, а не «голос недоступен».
      (resp && resp.status === 402) ? ['balance', '__LEX_VOICE_BALANCE__'] :
      // 424 'profi' — an order chat whose bot has not sent its instruction yet: the voice
      // there talks with that instruction (supabase/functions/_shared/chat-voice.ts).
      (resp && resp.status === 424 && resp.stage === 'profi') ? ['profi', '__LEX_VOICE_PROFI__'] :
      // 424 = сервер не нашёл промпта по присланным указателям; 400 'prompt' —
      // указателей нет вовсе. Платный разговор не с тем собеседником —
      // молчать об этом нельзя.
      (resp && (resp.status === 424 || (resp.status === 400 && resp.stage === 'prompt'))) ? ['prompt', '__LEX_VOICE_PROMPT_MISSING__'] :
      // Места в очереди платных вызовов не дождались — «сервис занят».
      (resp && resp.queueBusy) ? ['queuebusy', '__LEX_VOICE_QUEUE_BUSY__'] :
      (resp && resp.over) ? ['cap', '__LEX_VOICE_CAP__'] :
      // 409: 'voice_busy' — у аккаунта идёт другой живой разговор; любой другой
      // 409 — временный («нажмите ещё раз»), как у голоса OpenAI.
      (resp && resp.status === 409 && resp.stage === 'voice_busy') ? ['busy', '__LEX_VOICE_BUSY__'] :
      (resp && resp.status === 409) ? ['retry', '__LEX_VOICE_RETRY__'] : null;
    if (gate) {
      try { cb && cb.onDisconnected && cb.onDisconnected({ reason: 'gate-' + gate[0] }); } catch (err) { fault('the screen did not take onDisconnected', err); }
      throw new Error(gate[1]);
    }
    throw new Error('__LEX_VOICE_MINT_FAILED__');
  }

  async function resolveInstructions(cfg) {
    if (typeof cfg.instructionsProvider === 'function') {
      try { return await cfg.instructionsProvider(); } catch (_) { return ''; }
    }
    return cfg.instructions || '';
  }

  async function resolveKnobs(cfg) {
    if (typeof cfg.knobsProvider === 'function') {
      try { return await cfg.knobsProvider(); } catch (_) { return null; }
    }
    return null;
  }

  function resolveVideoId(cfg) {
    if (typeof cfg.videoIdProvider === 'function') {
      try { return cfg.videoIdProvider() || null; } catch (_) { /* the id of the config, below */ }
    }
    return cfg.videoId || null;
  }

  // Ручки, которые сервер переводит в настройку разговора Google (имена — как
  // в настройках, knob<Имя> без приставки). Только простые значения: сервер
  // всё равно пропускает их через белый список.
  const GEMINI_KNOBS = ['voiceMaxResponseTokens', 'voiceSilenceDurationMs', 'voicePrefixPaddingMs',
    'voiceVadThreshold', 'voiceEndSensitivity', 'voiceInterruptResponse', 'voiceLongSessions',
    'voiceOutputLanguage', 'voiceThinkingLevel'];
  function geminiKnobsOf(knobs) {
    const out = {};
    if (!knobs || typeof knobs !== 'object') return out;
    for (const k of GEMINI_KNOBS) {
      const v = knobs[k];
      if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') out[k] = v;
    }
    return out;
  }

  // The body of LEX_DIRECT_VOICE_PREP — one builder for the press (start
  // above) and for the recipe fetched ahead (directPrepBody): the recipe is
  // held per exact body, so the two must not drift apart.
  function prepBodyOf(cfg, refs, knobs, voiceName, ptt) {
    return {
      model: cfg.voiceModelId,
      meta: {
        videoId: resolveVideoId(cfg), surface: cfg.surface || null,
        ...(cfg.newsChatProvider && cfg.newsChatProvider() ? { newsChat: true } : {}),
      },
      promptRefs: refs,
      knobs: geminiKnobsOf(knobs), voiceName, ptt: ptt === true,
    };
  }
  // What a press with this cfg will send — the same steps start() takes
  // before the socket (refs, knobs, voice), without the microphone. null —
  // no direct press with this cfg (no prompt refs: the window's own prompt).
  async function directPrepBody(config) {
    const cfg = config || {};
    if (cfg.direct === false || !cfg.voiceModelId) return null;
    let refs = null;
    if (typeof cfg.instructionRefsProvider === 'function') {
      try { refs = await cfg.instructionRefsProvider(); } catch (_) { refs = null; }
    }
    if (!refs || !refs.base) return null;
    const knobs = await resolveKnobs(cfg);
    let voiceName = GEMINI_LIVE_VOICES.has(cfg.voiceName) ? cfg.voiceName : DEFAULT_VOICE;
    if (knobs && typeof knobs.voiceName === 'string' && GEMINI_LIVE_VOICES.has(knobs.voiceName)) voiceName = knobs.voiceName;
    return prepBodyOf(cfg, refs, knobs, voiceName, cfg.mode === 'ptt');
  }

  global.LexVoiceGeminiLive = { create, heardText, directPrepBody };
})(typeof self !== 'undefined' ? self : globalThis);
