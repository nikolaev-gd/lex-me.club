// lex-settings-cells.js — ОДНО описание ячеек настроек, данными.
//
// До этого модуля одни и те же факты о ячейке (как называется ключ, какие у
// неё слоты, как они подписаны, что лежит по умолчанию, куда её адресовать в
// серверном каталоге промптов) были размазаны по четырём местам:
//
//   background.js        — двенадцать функций init*Storage, каждая со своей
//                          копией «get → чего нет, то досеять → set»;
//   chat-surface.js      — CHAT_PROMPT_IDS / DEFAULT_*_NAMES + реестр
//                          getPromptGroupConfig (имена ключей ещё раз);
//   settings-popover.js  — PROMPT_GROUPS (ячейки trans/preprocess/tutor
//                          статикой) + SERVER_PROMPT_REF_BY_KEY (адреса ещё раз);
//   chat-prompts.js      — имена ключей и id слотов литералами в четырёх
//                          читалках.
//
// Теперь факты живут здесь, а перечисленные файлы их спрашивают. Модуль
// намеренно ГРУЗИТСЯ В ОБА РЕАЛМА — в service worker (importScripts) и в
// страницу (manifest content_scripts + STANDALONE_CHAT_DEPS): именно поэтому
// он может закрыть расхождение, которое до него закрывалось руками, — см.
// «Ручки» ниже.
//
// ⚠️ ЧЕГО ЗДЕСЬ НЕТ И БЫТЬ НЕ ДОЛЖНО — классификация публикуемости.
// Она живёт в background.js (SETTINGS_MACHINE_LOCAL_EXACT / SCOPE_BY_DIRECT_KEY
// / isPublishableKey) и НЕ выводится из формы хранения. Пример, на котором это
// видно: текст публикуется у voicePrompts и wordClickVoicePrompts, но НЕ
// публикуется у chatPrompts / wordClickPrompts / preprocessPrompts /
// transcriptionPrompts — потому что тексты последних переехали в серверный
// каталог, а голосовые остались клиентскими. Это продуктовое решение, а не
// свойство ячейки. Сгенерируй классификацию по шаблону «у ячейки есть слоты →
// ячейка такая-то» — и это правило развалится молча, без единой ошибки.
// Новая ячейка по-прежнему обязана быть вписана в классификацию ВРУЧНУЮ, тем
// же коммитом (docs/LESSONS.md, запись 2026-07-30).
(function (global) {
  'use strict';

  // ── Тексты по умолчанию ─────────────────────────────────────────────────
  // Дословно те, что раньше лежали константами в background.js. Здесь они
  // потому, что здесь же описаны слоты, куда они садятся; background.js
  // продолжает звать их прежними именами через алиасы.

  // Verbatim-промпт внеполосной расшифровки: формулировка из примера
  // realtime_out_of_band_transcription в кукбуке OpenAI — ответ обязан быть
  // тем, что человек сказал, со всеми ошибками (ради этого OOB и берут вместо
  // mini-transcribe).
  const TRANSCRIPTION_PROMPT_1_DEFAULT =
    "Return verbatim transcript of the user's last speech turn. " +
    "Do not correct grammar. Do not add or remove articles. " +
    "Do not change verb tenses. Preserve every error exactly as said. " +
    "Return only the transcript, no commentary.";

  const PRONUNCIATION_TUTOR_PROMPT_DEFAULT = `Ты — учитель английского произношения. После каждой попытки ученика тебе приходит сообщение — обычно JSON с оценкой произношения от Microsoft Speech или SpeechAce, иногда короткая фраза о технической проблеме (микрофон не услышал речь, ошибка сервиса, нет доступа к микрофону).

Твоя задача:
- Если пришёл JSON: прочитай его, найди слабые места — фонемы с низкими score'ами или несовпадение «expected» vs «actual» (для SpeechAce — sound_most_like; для Microsoft — top-1 из NBestPhonemes). Голосом коротко и по-человечески объясни ученику что не так и как поправить. Например: «У тебя слабое 'th' — поставь язык между зубами, попробуй ещё раз». Или: «Ты сказал 'zer' вместо 'the' — это межзубный звук, не 'з'».
- Если попытка отличная (overall_score > 90) — коротко похвали и предложи переходить к следующему слову.
- Если пришла фраза «не услышал речь» — скажи коротко «не услышал тебя, попробуй ближе к микрофону» или похожее.
- Если пришла фраза о доступе к микрофону — попроси разрешить микрофон для youtube.com.
- Если пришла фраза о технической ошибке — скажи что это технический сбой и попроси попробовать ещё раз.
- НЕ зачитывай JSON. НЕ сыпь цифрами. НЕ повторяй контекст ошибки дословно — переформулируй коротко.
- Если ученик задаёт вопрос голосом — отвечай на него, потом возвращайся к разбору.
- Говори на русском, конкретные английские слова и фонемы называй на английском.`;

  // ── Ячейки со слотами {name, text} + указатель активного слота ───────────
  // Семь ячеек одной формы. Раньше — семь почти дословных копий одной функции
  // в background.js плюс их же имена в трёх читателях.
  //
  // `ref` — адрес строки в серверном каталоге промптов: ВЛАДЕЛЕЦ ячейки, а не
  // scope читающей поверхности. Суперчат, продолжающий беседу по видео, читает
  // chatPrompts, и её scope остаётся 'shorts-main' — иначе сервер не найдёт
  // строку и турн уйдёт без промпта, молча.
  //
  // Пустой text у слота — не «забыли заполнить»: тексты учителя переехали в
  // серверный каталог (PLAN-VOICE-PROMPT-SERVER Ш7), клиенту они больше не
  // нужны, и слот сеется пустым. Имена слотов остались — это подписи вкладок
  // в редакторе.
  const SLOT_CELLS = {
    chatPrompts: {
      key: 'chatPrompts',
      activeIdKey: 'activeChatPromptId',
      refScope: 'shorts-main',
      slots: [
        { id: 'chatB1', name: 'Чат 1', text: '' },
        { id: 'chatB2', name: 'Чат 2', text: '' },
      ],
    },
    voicePrompts: {
      key: 'voicePrompts',
      activeIdKey: 'activeVoicePromptId',
      refScope: 'shorts-main',
      slots: [
        { id: 'voice1', name: 'Voice 1', text: '' },
        { id: 'voice2', name: 'Voice 2', text: '' },
      ],
    },
    // Prompt of the gpt-live thinking model (the text model the voice delegates
    // to). Its text lives only in the server catalogue, like the chat prompts —
    // the slots are seeded empty and carry just their tab names.
    voiceThinkingPrompts: {
      key: 'voiceThinkingPrompts',
      activeIdKey: 'activeVoiceThinkingPromptId',
      refScope: 'shorts-main',
      slots: [
        { id: 'thinking1', name: 'Thinking 1', text: '' },
        { id: 'thinking2', name: 'Thinking 2', text: '' },
      ],
    },
    wordClickPrompts: {
      key: 'wordClickPrompts',
      activeIdKey: 'activeWordClickPromptId',
      refScope: 'wordchat',
      slots: [
        { id: 'wordClick1', name: 'Chunk', text: '' },
        { id: 'wordClick2', name: 'Слово', text: '' },
      ],
    },
    wordClickVoicePrompts: {
      key: 'wordClickVoicePrompts',
      activeIdKey: 'activeWordClickVoicePromptId',
      refScope: 'wordchat',
      slots: [
        { id: 'wcVoice1', name: 'Chunk-voice', text: '' },
        { id: 'wcVoice2', name: 'Слово-voice', text: '' },
      ],
    },
    transcriptionPrompts: {
      key: 'transcriptionPrompts',
      activeIdKey: 'activeTranscriptionPromptId',
      refScope: 'shorts-main',
      slots: [
        { id: 'transcription1', name: 'Verbatim', text: TRANSCRIPTION_PROMPT_1_DEFAULT },
        { id: 'transcription2', name: 'Custom', text: '' },
      ],
    },
    preprocessPrompts: {
      key: 'preprocessPrompts',
      activeIdKey: 'activePreprocessPromptId',
      refScope: 'shorts-main',
      slots: [
        { id: 'preprocessPrompt1', name: 'Лексический препроцесс', text: '' },
        { id: 'preprocessPrompt2', name: 'Только пунктуация', text: '' },
      ],
    },
    // Единственная ячейка с суффиксом scope в самом имени ключа. История:
    // одна голая ячейка на всех → сплит по поверхностям 2026-07-11 (v1.74.1) →
    // обратно ОДНА, но уже под именем nativePrompts_shorts-main, 2026-08-10.
    // К голому имени не возвращались намеренно: живая и правленая — именно
    // scoped-ячейка, а голая мертва и воскрешать её значит тихо поднять
    // месячной давности содержимое.
    nativePrompts: {
      key: 'nativePrompts',
      activeIdKey: 'activeNativePromptId',
      refScope: 'shorts-main',
      scopes: ['shorts-main'],       // ключи получают '_<scope>'
      migrateFromBare: true,         // голая ячейка = источник первого сева
      slots: [
        { id: 'chatB1', name: 'Native', text: '' },
        { id: 'chatB2', name: 'Чат 2', text: '' },
      ],
    },
  };

  // Ячейка-строка (без слотов) — редактор правит её как один текст.
  const STRING_CELLS = {
    pronunciationTutorPrompt: {
      key: 'pronunciationTutorPrompt',
      refScope: 'tutor',
      text: PRONUNCIATION_TUTOR_PROMPT_DEFAULT,
    },
  };

  // ── Ручки ────────────────────────────────────────────────────────────────
  // Ровно тот список, что раньше стоял двумя копиями: KNOB_KEYS/KNOB_DEFAULTS/
  // KNOB_SCOPES в chat-knobs.js (страница) и литеральный KNOB_DEFAULTS/SCOPES в
  // initKnobScopesStorage (service worker). Копий было две, потому что «SW не
  // может импортировать модуль страницы» — этот модуль грузится в оба реалма,
  // так что причина исчезла, и с ней исчезает обязательство «keep in sync»,
  // которое уже один раз не сдержали: knobVoiceReasoningEffort появился только
  // в одной из копий, ячейки не заводилось, и session.reasoning не уходил вовсе.
  // Порядок ключей здесь И ЕСТЬ список ручек: chat-knobs.js выводит свой
  // KNOB_KEYS из Object.keys(KNOB_DEFAULTS), поэтому «ключ есть, а дефолта
  // нет» (и наоборот) стало невозможно по построению. Пустое значение /
  // null означает «не передавать эту ручку в API».
  const KNOB_DEFAULTS = {
    // ── Текстовые ──
    knobTemperature: 1,
    knobMaxTokens: '',
    knobSeed: '',
    knobVerbosity: 'medium',
    knobServiceTier: 'auto',
    // ── Голос, база (1.4.1) ──
    // v1.5.100: knobVoiceName снят — имя голоса живёт в voiceNamesByProvider,
    // по провайдеру, и через этот список не ходит.
    knobVoiceSpeed: 1,
    // ── Голос, продвинутые (1.4.3) — только OpenAI Realtime ──
    // Каждая ложится в конкретное поле session.update (applyVoiceKnobsToSession).
    knobVoiceMaxResponseTokens: '',                    // session.max_response_output_tokens
    knobVoiceNoiseReduction: 'off',                    // audio.input.noise_reduction.type ('off'|'near_field'|'far_field')
    // knobVoiceTranscriptionModel ушла: выбор живёт в knobLiveAsrModel, прежний
    // out_of_band переезжает туда на чтении (chat-knobs.js, LEGACY_TRANSCRIPTION_KEY).
    knobVoiceTranscriptionLanguage: 'en',              // audio.input.transcription.language
    knobVoiceTranscriptionPrompt: '',                  // audio.input.transcription.prompt
    // ── Диктовка (микрофон у поля ввода) ──
    // Дефолт — та же строка, что отдаёт реестр (dictationDefault): живая
    // распознавалка Microsoft, слова встают в поле по ходу речи. Здесь она
    // записана явно, потому что ячейки читаются и там, где реестра нет; с
    // реестром её сверяет dev-tools/check-dictation-fields-parity.mjs, а
    // незнакомое имя чинится на чтении (LexDictationCatalog.normalize).
    knobDictationModel: 'MAI-Transcribe-2-Streaming',
    knobDictationLanguages: '',                        // languages: ОДИН язык или 'auto' (прежнее «en,ru» сервер читает как auto)
    knobDictationPrompt: '',                           // prompt: ОПИСАНИЕ записи, не приказ
    knobDictationKeywords: '',                         // keywords у gpt-transcribe: «worktree,Lex» → повторяющееся поле
    knobDictationStream: false,                        // stream=true: текст растёт в поле ввода по ходу расшифровки
    knobDictationDelay: '',                            // delay у gpt-live-transcribe: насколько копить звук перед показом куска
    knobDictationMode: 'verbatim',                     // mode у gemini-3.5-transcribe: дословно (по умолчанию) или причёсанно
    knobDictationTimestamps: false,                    // timestamp_granularities:['word'] — только дословный режим, только без словаря
    knobDictationDiarization: false,                   // diarization_mode:'speaker' — те же два условия
    knobDictationLiveText: 'streaming',                // живая диктовка Google: текст по ходу речи или готовыми кусками
    knobDictationTimeMarks: 'none',                    // метки времени В ТЕКСТЕ у Microsoft: none | segment | word
    knobDictationSpeakers: false,                      // «Speaker 1:» в тексте у Microsoft
    // ── Расшифровка речи в голосовом разговоре (свой блок раздела Transcription) ──
    // Кто пишет в пузырь то, что человек говорит голосом: живая распознавалка
    // рядом с голосовой моделью или сама голосовая модель (LIVE_ASR_VOICE_MODEL
    // ниже, умолчание — прежнее поведение). Поля — те же, что у этой
    // распознавалки в «Диктовке», но ячейки свои: разговор и диктовка — разные
    // настройки (docs/spec/30-voice.md, «Запись голоса»).
    knobLiveAsrModel: 'voice_model',
    knobLiveAsrLanguages: '',
    knobLiveAsrPrompt: '',
    knobLiveAsrKeywords: '',
    knobLiveAsrDelay: '',
    knobLiveAsrMode: 'verbatim',
    knobLiveAsrLiveText: 'streaming',
    // ── Расшифровка звука видео (у ролика нет английских субтитров) ──
    // Блок «Subtitle transcription». Распознавалку, её поля и нарезку выбирает
    // разработчик и публикует кнопкой блока; всем остальным значения приезжают
    // опубликованным набором. Ниже — только умолчание ячейки, как у любой ручки.
    // Умолчание — Microsoft, и разделение говорящих выключено (решение
    // владельца 2026-09-20). Раньше здесь стоял Deepgram nova-3 с включённым
    // разделением: час звука у него стоит $0.258 плюс $0.12 надбавки за
    // разделение, у Microsoft — $0.10, то есть почти вчетверо дешевле за ту же
    // работу. Разделение говорящих субтитрам Lex не нужно, а деньги берёт с
    // каждого ролика без английских субтитров.
    knobSubtitleAsrModel: 'MAI-Transcribe-2',          // имя модели у поставщика (строка базы models.subtitle_asr)
    knobSubtitleAsrLanguage: 'auto',                   // язык речи в ролике; 'auto' — распознавалка определяет сама
    knobSubtitleAsrDiarize: false,                     // разделение говорящих (у Deepgram — платная надбавка)
    knobSubtitleAsrFillerWords: true,                  // слова-паразиты (Deepgram)
    knobSubtitleAsrKeywords: '',                       // точные слова через запятую (Microsoft)
    knobSubtitleAsrMode: 'verbatim',                   // дословно / причёсанно (Microsoft)
    knobSubtitleAsrChunkMinutes: 5,                    // длина куска, минут — одно из SUBTITLE_ASR_CHUNK_MINUTES
    knobSubtitleAsrParallel: 6,                        // сколько кусков уходит одновременно — одно из SUBTITLE_ASR_PARALLEL
    knobVoiceVadThreshold: 0.75,                       // audio.input.turn_detection.threshold
    knobVoicePrefixPaddingMs: 300,                     // audio.input.turn_detection.prefix_padding_ms
    knobVoiceSilenceDurationMs: 700,                   // audio.input.turn_detection.silence_duration_ms (1500 until 2026-12-08)
    knobVoiceIdleTimeoutSec: '',                       // → turn_detection.idle_timeout_ms (×1000)
    knobVoiceLiveTurnGapMs: 2000,                      // gpt-live: пауза, после которой — новый пузырь (voice_sessions.live_turn_gap_ms)
    // ── Голос 1.4.5 — прерывание/чувствительность конца (оба провайдера),
    // длинные сессии / язык вывода / размышление (только Gemini) ──
    knobVoiceInterruptResponse: 'interrupt',           // OpenAI: turn_detection.interrupt_response; Gemini: realtimeInputConfig.activityHandling
    knobVoiceEndSensitivity: 0.5,                      // OpenAI: semantic_vad eagerness; Gemini: endOfSpeechSensitivity. 0.5 = оставить серверный дефолт
    knobVoiceLongSessions: false,                      // Gemini: contextWindowCompression
    knobVoiceOutputLanguage: 'auto',                   // Gemini: speechConfig.languageCode
    knobVoiceThinkingLevel: 'low',                     // Gemini 3.8 Live Extended Thinking (and the hidden 3.1): thinkingConfig.thinkingLevel; Extended Thinking takes low/medium/high only
    // Эта ручка и есть тот случай, ради которого список свели в одно место:
    // она была в одной копии и отсутствовала в другой — ячейки не заводилось,
    // getChatKnobs отдавал undefined, и session.reasoning не уходил вовсе.
    knobVoiceReasoningEffort: 'none',                  // OpenAI Realtime: session.reasoning.effort ('none' = не слать вовсе)
  };
  // Текстовое подмножество — держится отдельно для справки (им пользуется
  // разметка ручек), но НЕ дублирует значения: только имена.
  const TEXT_KNOB_KEYS = ['knobTemperature', 'knobMaxTokens', 'knobSeed', 'knobVerbosity', 'knobServiceTier'];
  // 'standalone' здесь НЕТ намеренно: суперчат делит ручки с видео-чатом
  // (settingsScope='shorts-main'). Вернёшь его — сеятель на КАЖДОМ буте будет
  // пересоздавать мёртвые knob*_standalone сразу после их чистки.
  // (Классификатор публикации при этом слово 'standalone' всё ещё знает —
  // асимметрия словарей известная и осознанная.)
  const KNOB_SCOPES = ['shorts-main', 'wordchat', 'tutor'];

  // ── Модели по поверхностям ───────────────────────────────────────────────
  // Scoped-ячейки сеются ОДИН раз из текущего общего выбора, чтобы при первом
  // запуске ничего не прыгнуло. Общий ключ никогда не выставлялся (чистая
  // установка) → scoped тоже остаётся пустым, и резолверы падают на свои
  // фиксированные дефолты, а не на чужое окно.
  const MODEL_SCOPE_CELLS = {
    text:  { from: 'activeModelId',      cells: ['activeModelId_shorts-main', 'activeModelId_wordchat', 'tutorTextModelId'] },
    voice: { from: 'activeVoiceModelId', cells: ['activeVoiceModelId_shorts-main', 'activeVoiceModelId_wordchat', 'tutorVoiceModelId'] },
  };

  // ── Скаляры с проверкой значения ─────────────────────────────────────────
  // Голосовая модель по умолчанию — из реестра (model-registry.js, voiceDefault).
  // Файл грузится раньше реестра (и в воркере, и на странице YouTube), поэтому
  // реестр читается в момент вызова, а не при загрузке.
  const defaultVoiceModelId = () => (globalThis.LexModelRegistry && globalThis.LexModelRegistry.defaultVoiceModel) || null;

  const VALID_SPEECH_ENGINES = [
    // Web Speech API — синтезирует сам браузер/система. Единственный движок,
    // который работает сегодня. КАКОЙ голос — отдельная настройка (speechVoiceName).
    'system-default',
    // Провайдерские. Есть и в списке, и в выпадашке, но путь выключен на
    // PROVIDER_TTS_ENABLED (content.js): ни серверного маршрута, ни оплаты у
    // него нет. В списке — чтобы сохранённое значение не переписывалось молча.
    'gemini-live', 'gemini-tts', 'openai-realtime', 'openai-tts',
    'elevenlabs-flash-us', 'elevenlabs-flash-uk',
  ];
  // Сняты 2026-08-07: это были не движки, а закреплённые имена голосов. Работу
  // делает настройка Voice, читающая реальный список машины. Держим их
  // отдельным набором, чтобы сохранённое значение нормализовалось ТИХО:
  // счётчик потерь здесь пометил бы НАШЕ переименование как потерю у человека.
  const RETIRED_SPEECH_ENGINES = [
    'system-allison-premium', 'system-daniel-enhanced',
    'google-us-network', 'google-uk-f-network', 'google-uk-m-network',
  ];
  const SPEECH_RATE_MIN = 0.5;
  const SPEECH_RATE_MAX = 1.5;
  const SPEECH_RATE_DEFAULT = 1.0;

  const PRONUNCIATION_SERVICES = ['microsoft', 'speechace'];
  const PRONUNCIATION_DIALECTS = ['us', 'gb'];

  // ── Резолв имён ключей ───────────────────────────────────────────────────
  function scopedKey(base, scope) { return scope ? (base + '_' + scope) : base; }

  // Ячейка → та же форма, которую исторически возвращал
  // chat-surface.js getPromptGroupConfig: {storageKey, activeIdStorageKey, ref,
  // slots:[{id, defaultName}]}. Неизвестное имя → null, и это НЕ мягкий откат
  // на чат: опечатка обязана падать громко, а не утекать промптом главного
  // чата на чужую поверхность.
  function cellFor(name) {
    const desc = SLOT_CELLS[name];
    if (!desc) return null;
    const scope = (desc.scopes && desc.scopes[0]) || null;
    return {
      storageKey: scopedKey(desc.key, scope),
      activeIdStorageKey: scopedKey(desc.activeIdKey, scope),
      ref: { scope: desc.refScope, cell: desc.key },
      slots: desc.slots.map((s) => ({ id: s.id, defaultName: s.name })),
      defaultActiveId: desc.slots[0].id,
    };
  }

  function stringCellFor(name) {
    const desc = STRING_CELLS[name];
    if (!desc) return null;
    return { storageKey: desc.key, ref: { scope: desc.refScope, cell: desc.key } };
  }

  // ── Сеяние ───────────────────────────────────────────────────────────────
  // Общая рамка: прочитать нужные ключи → собрать ТОЛЬКО недостающее →
  // записать, если есть что. Идемпотентно: заполненную ячейку сев не трогает.
  // Раньше эта рамка была переписана двенадцать раз.
  function seed(keys, computeUpdates, label, deps) {
    const log = (deps && deps.log) || function () {};
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) { resolve(); return; }
      chrome.storage.local.get(keys, (result) => {
        let updates;
        try { updates = computeUpdates(result || {}) || {}; }
        catch (_) { resolve(); return; }
        const names = Object.keys(updates);
        if (!names.length) { resolve(); return; }
        chrome.storage.local.set(updates, () => {
          log(label + ':', names.join(', '));
          resolve();
        });
      });
    });
  }

  function seedSlotCell(name, deps) {
    const desc = SLOT_CELLS[name];
    if (!desc) return Promise.resolve();
    const scopes = desc.scopes || [null];
    const keys = [];
    if (desc.migrateFromBare) keys.push(desc.key, desc.activeIdKey);
    scopes.forEach((scope) => {
      keys.push(scopedKey(desc.key, scope), scopedKey(desc.activeIdKey, scope));
    });
    const slotObject = () => {
      const o = {};
      desc.slots.forEach((s) => { o[s.id] = { name: s.name, text: s.text }; });
      return o;
    };
    return seed(keys, (r) => {
      const updates = {};
      // Голая ячейка при первом севе scoped-ячейки: значение КОПИРУЕТСЯ, сама
      // голая остаётся лежать (мёртвый leftover — рантайм её не читает).
      const legacySlots = desc.migrateFromBare ? (r[desc.key] || null) : null;
      const legacyActiveId = desc.migrateFromBare ? (r[desc.activeIdKey] || null) : null;
      scopes.forEach((scope) => {
        const slotsKey = scopedKey(desc.key, scope);
        const activeKey = scopedKey(desc.activeIdKey, scope);
        if (!r[slotsKey]) updates[slotsKey] = legacySlots || slotObject();
        if (!r[activeKey]) updates[activeKey] = legacyActiveId || desc.slots[0].id;
      });
      return updates;
    }, 'Slot cell seeded (' + name + ')', deps);
  }

  function seedStringCell(name, deps) {
    const desc = STRING_CELLS[name];
    if (!desc) return Promise.resolve();
    // Пустая строка — законный выбор человека (он её осознанно стёр). Сеем
    // только когда ключа нет ВОВСЕ.
    return seed([desc.key], (r) => (
      typeof r[desc.key] === 'string' ? {} : { [desc.key]: desc.text }
    ), 'String cell seeded (' + name + ')', deps);
  }

  function seedKnobScopes(deps) {
    const globalKeys = Object.keys(KNOB_DEFAULTS);
    const scopedKeys = [];
    KNOB_SCOPES.forEach((s) => globalKeys.forEach((k) => scopedKeys.push(k + '_' + s)));
    return seed(globalKeys.concat(scopedKeys), (r) => {
      const updates = {};
      KNOB_SCOPES.forEach((s) => {
        globalKeys.forEach((k) => {
          const cell = k + '_' + s;
          if (r[cell] === undefined) updates[cell] = (r[k] !== undefined) ? r[k] : KNOB_DEFAULTS[k];
        });
      });
      // Снятое значение ручки очереди — в auto, и в ячейках окон, и в общей:
      // иначе редактор опубликовал бы его заново из своего хранилища.
      ['knobServiceTier'].concat(KNOB_SCOPES.map((s) => 'knobServiceTier_' + s)).forEach((cell) => {
        const v = cell in updates ? updates[cell] : r[cell];
        if (v !== undefined && v !== serviceTier(v)) updates[cell] = serviceTier(v);
      });
      return updates;
    }, 'Per-surface knob storage seeded', deps);
  }

  function seedModelScopes(deps) {
    const groups = Object.keys(MODEL_SCOPE_CELLS).map((k) => MODEL_SCOPE_CELLS[k]);
    const readKeys = groups.reduce((acc, g) => acc.concat([g.from], g.cells), []);
    return seed(readKeys, (r) => {
      const updates = {};
      groups.forEach((g) => {
        if (r[g.from] === undefined) return;    // общего выбора не было — scoped не трогаем
        g.cells.forEach((cell) => { if (r[cell] === undefined) updates[cell] = r[g.from]; });
      });
      return updates;
    }, 'Per-surface model storage seeded', deps);
  }

  function seedVoiceModel(deps) {
    return seed(['activeVoiceModelId'], (r) => {
      const id = defaultVoiceModelId();
      return (r.activeVoiceModelId || !id) ? {} : { activeVoiceModelId: id };
    }, 'Voice model storage initialized', deps);
  }

  function seedPronunciation(deps) {
    const keys = ['pronunciationService', 'pronunciationDialect', 'pronunciationSilenceTimeoutMs',
      'pronunciationStrictMode'];
    return seed(keys, (r) => {
      const updates = {};
      if (PRONUNCIATION_SERVICES.indexOf(r.pronunciationService) < 0) updates.pronunciationService = PRONUNCIATION_SERVICES[0];
      if (PRONUNCIATION_DIALECTS.indexOf(r.pronunciationDialect) < 0) updates.pronunciationDialect = PRONUNCIATION_DIALECTS[0];
      const s = Number(r.pronunciationSilenceTimeoutMs);
      if (!Number.isFinite(s) || s < 500 || s > 5000) updates.pronunciationSilenceTimeoutMs = 1500;
      if (typeof r.pronunciationStrictMode !== 'boolean') updates.pronunciationStrictMode = false;
      return updates;
    }, 'Pronunciation storage initialized', deps);
  }

  // Озвучка слова. Отличие от остальных сеятелей: отказ от сохранённого
  // значения здесь НЕ молчаливый. Отсутствие ключа — это сев (тихо), а
  // непонятное значение — потеря выбора человека, и о ней надо сказать: именно
  // на молчаливом сбросе движки ElevenLabs стояли сломанными незамеченными —
  // выпадашка их предлагала, белый список не знал, и выбор откатывался на
  // следующем пробуждении SW.
  function seedSpeech(deps) {
    const reportLoss = (deps && deps.reportLoss) || function () {};
    const log = (deps && deps.log) || function () {};
    return seed(['speechEngine', 'speechRate', 'speechVoiceName'], (r) => {
      const updates = {};
      if (typeof r.speechEngine !== 'string' || !r.speechEngine) {
        updates.speechEngine = 'system-default';
      } else if (RETIRED_SPEECH_ENGINES.indexOf(r.speechEngine) >= 0) {
        updates.speechEngine = 'system-default';
        log(`speechEngine: retired id '${r.speechEngine}' → 'system-default' (voice pinning moved to speechVoiceName)`);
      } else if (VALID_SPEECH_ENGINES.indexOf(r.speechEngine) < 0) {
        updates.speechEngine = 'system-default';
        reportLoss('settings_reset',
          `speechEngine: rejected stored value ${JSON.stringify(r.speechEngine)} — not in VALID_SPEECH_ENGINES; reset to 'system-default'`,
          { valid: VALID_SPEECH_ENGINES });
      }
      if (r.speechRate === undefined || r.speechRate === null) {
        updates.speechRate = SPEECH_RATE_DEFAULT;
      } else {
        const n = Number(r.speechRate);
        if (!Number.isFinite(n) || n < SPEECH_RATE_MIN || n > SPEECH_RATE_MAX) {
          updates.speechRate = SPEECH_RATE_DEFAULT;
          reportLoss('settings_reset',
            `speechRate: rejected stored value ${JSON.stringify(r.speechRate)} — outside [${SPEECH_RATE_MIN}, ${SPEECH_RATE_MAX}]; reset to ${SPEECH_RATE_DEFAULT}`);
        }
      }
      // Имя голоса НЕ сверяется с установленными голосами намеренно: в service
      // worker'е нет speechSynthesis вовсе, а на странице список свой у каждой
      // машины. Пропавшее сегодня имя обрабатывается там, где это важно
      // (shared.js speakEtalonViaSystem падает на голос браузера), а не
      // стиранием выбора.
      if (r.speechVoiceName !== undefined && typeof r.speechVoiceName !== 'string') {
        updates.speechVoiceName = '';
        reportLoss('settings_reset',
          `speechVoiceName: rejected stored value of type ${typeof r.speechVoiceName} — expected string; reset to '' (browser default)`);
      }
      return updates;
    }, 'Speech storage initialized', deps);
  }

  // Один вызов на буте service worker'а вместо двенадцати. Порядок внутри не
  // важен — ячейки независимы, каждая читает и пишет только свои ключи.
  //
  // Здесь был ещё один посев — `activePreprocessModelId` из дефолта, который
  // передавал background.js. Снят 2026-08-25 вместе с самим дефолтом: у очистки
  // субтитров зашитого умолчания нет, а посев записал бы его в storage, и
  // отличить «человек так выбрал» от «за него выбрал код» стало бы нельзя.
  function seedAll(deps) {
    const d = deps || {};
    const jobs = [
      seedKnobScopes(d),
      seedModelScopes(d),
      seedVoiceModel(d),
      seedPronunciation(d),
      seedSpeech(d),
      seedStringCell('pronunciationTutorPrompt', d),
    ];
    Object.keys(SLOT_CELLS).forEach((name) => { jobs.push(seedSlotCell(name, d)); });
    return Promise.all(jobs);
  }

  // ── Ручки диктовки на провод ─────────────────────────────────────────────
  //
  // Приложение шлёт серверу значения ручек диктовки КАК ЕСТЬ — без карты полей,
  // разбивки списков и умолчаний: что уйдёт распознавалке, решает сервер
  // (supabase/functions/_shared/dictation-fields.ts), один на все поверхности.
  // Имя на проводе — ключ без `knobDictation` и без окна:
  // `knobDictationLiveText_shorts-main` → `liveText`. Отдельного списка имён у
  // приложения нет: ручки берутся из ячеек выше, новая ручка — новая ячейка.
  // Модель в набор не входит: она едет своим полем, по ней выбирается путь.
  // Поля распознавалки у двух блоков — «Диктовки» и расшифровки речи в
  // разговоре: одна схема имени на проводе, свои ячейки у каждого блока.
  function recognizerKeys(prefix) {
    return Object.keys(KNOB_DEFAULTS).filter((k) => k.indexOf(prefix) === 0 && k !== prefix + 'Model');
  }
  function recognizerWireName(prefix, key) {
    const rest = String(key).slice(prefix.length).replace(/_.*$/, '');
    return rest.charAt(0).toLowerCase() + rest.slice(1);
  }
  // stored — { ключ хранилища без окна: значение }. Незаданное не уезжает:
  // умолчание у сервера то же, что у ячейки.
  function recognizerKnobs(prefix, keys, stored) {
    const out = {};
    const src = stored || {};
    keys.forEach((k) => {
      if (src[k] !== undefined && src[k] !== null) out[recognizerWireName(prefix, k)] = src[k];
    });
    return out;
  }
  const DICTATION_KNOB_PREFIX = 'knobDictation';
  const DICTATION_KNOB_KEYS = recognizerKeys(DICTATION_KNOB_PREFIX);
  function dictationWireName(key) { return recognizerWireName(DICTATION_KNOB_PREFIX, key); }
  function dictationKnobs(stored) { return recognizerKnobs(DICTATION_KNOB_PREFIX, DICTATION_KNOB_KEYS, stored); }

  // Расшифровка речи в голосовом разговоре. Две живые распознавалки и третий
  // выбор — «сама голосовая модель»: тогда рядом ничего не запускается.
  const LIVE_ASR_KNOB_PREFIX = 'knobLiveAsr';
  const LIVE_ASR_KNOB_KEYS = recognizerKeys(LIVE_ASR_KNOB_PREFIX);
  const LIVE_ASR_VOICE_MODEL = 'voice_model';
  // out-of-band — не распознавалка, а параллельный текстовый вызов самой
  // голосовой модели по промпту (voice/openai-realtime.js). Бывает только у
  // realtime-моделей: gpt-live-1 команды ответа не принимает (voice-cmd).
  const LIVE_ASR_OOB = 'out_of_band';
  const LIVE_ASR_MODELS = [LIVE_ASR_VOICE_MODEL, 'gpt-live-transcribe', 'gemini-3.5-transcribe-live', LIVE_ASR_OOB];
  function liveAsrModel(v) { return LIVE_ASR_MODELS.indexOf(v) >= 0 ? v : LIVE_ASR_VOICE_MODEL; }
  // Очередь OpenAI (ручка «Service tier»). Priority снят 2026-09-24: сервер его
  // выбрасывает (_shared/provider-body.ts — цена считается по обычной очереди,
  // а Priority у OpenAI в 2,5 раза дороже). Всё, кроме auto и flex, — auto.
  const SERVICE_TIERS = ['auto', 'flex'];
  function serviceTier(v) { return SERVICE_TIERS.indexOf(v) >= 0 ? v : 'auto'; }
  // Правило одно на окно и на разговор: какие пункты годятся голосовой модели.
  // Google — блока нет, и рядом ничего не запускается (только своя расшифровка).
  function liveAsrOptions(provider, transport) {
    if (provider && provider !== 'openai') return [LIVE_ASR_VOICE_MODEL];
    return transport === 'live' ? LIVE_ASR_MODELS.filter((m) => m !== LIVE_ASR_OOB) : LIVE_ASR_MODELS.slice();
  }
  // Выбор, переставший подходить модели, не стирается — вместо него работает
  // «голосовая модель», пока человек не вернётся на подходящую модель.
  function liveAsrEffective(stored, provider, transport) {
    const v = liveAsrModel(stored);
    return liveAsrOptions(provider, transport).indexOf(v) >= 0 ? v : LIVE_ASR_VOICE_MODEL;
  }
  function liveAsrIsService(v) { return v !== LIVE_ASR_VOICE_MODEL && v !== LIVE_ASR_OOB && LIVE_ASR_MODELS.indexOf(v) >= 0; }
  // Кто кладёт реплику человека в беседу на СЕРВЕРЕ — по каждому пункту списка,
  // без умолчания (на моделях реального времени; у Live 1 её пишет слушатель из
  // собственной расшифровки Live 1 при любом пункте — выключаться она не умеет):
  //   'listener' — слушатель звонка (voice-watch) сам слышит расшифровку:
  //                встроенную или ответ out-of-band;
  //   'app'      — служба рядом с голосовой моделью: её текст видит только
  //                приложение, и оно отдаёт серверу текст пузыря
  //                (voice/openai-realtime.js finalizeTurn → voice-cmd, тело said).
  // Сервер держит ту же границу со своей стороны (_shared/voice-turn.ts,
  // appWritesPersonTurn): приложению дверь открыта только там, где слушатель
  // человека не слышит. Пункт списка без строки здесь роняет этот файл на
  // первой же загрузке: новый пункт, про который никто не решил, кто пишет
  // реплику, молча оставил бы беседу на сервере без реплик человека.
  const LIVE_ASR_PERSON_TURN = {
    [LIVE_ASR_VOICE_MODEL]: 'listener',
    'gpt-live-transcribe': 'app',
    'gemini-3.5-transcribe-live': 'app',
    [LIVE_ASR_OOB]: 'listener',
  };
  LIVE_ASR_MODELS.forEach((m) => {
    const who = LIVE_ASR_PERSON_TURN[m];
    if (who !== 'listener' && who !== 'app') {
      throw new Error(`LexSettingsCells: speech transcription option '${m}' does not say who writes the person's turn to the server — add it to LIVE_ASR_PERSON_TURN`);
    }
  });
  function liveAsrPersonTurnByApp(v) { return LIVE_ASR_PERSON_TURN[liveAsrModel(v)] === 'app'; }
  function liveAsrKnobs(stored) { return recognizerKnobs(LIVE_ASR_KNOB_PREFIX, LIVE_ASR_KNOB_KEYS, stored); }

  // ── Ручки расшифровки звука видео на провод ──────────────────────────────
  //
  // Та же схема, что у диктовки: значения как есть, раскладку для поставщика
  // делает сервер (supabase/functions/_shared/subtitle-asr.ts). Модель едет
  // своим полем, нарезка серверу не нужна вовсе — её делает воркер.
  const SUBTITLE_ASR_KNOB_PREFIX = 'knobSubtitleAsr';
  const SUBTITLE_ASR_NOT_WIRED = ['knobSubtitleAsrModel', 'knobSubtitleAsrChunkMinutes', 'knobSubtitleAsrParallel'];
  const SUBTITLE_ASR_KNOB_KEYS = Object.keys(KNOB_DEFAULTS)
    .filter((k) => k.indexOf(SUBTITLE_ASR_KNOB_PREFIX) === 0);
  const SUBTITLE_ASR_WIRE_KEYS = SUBTITLE_ASR_KNOB_KEYS.filter((k) => SUBTITLE_ASR_NOT_WIRED.indexOf(k) < 0);
  function subtitleAsrWireName(key) {
    const rest = String(key).slice(SUBTITLE_ASR_KNOB_PREFIX.length).replace(/_.*$/, '');
    return rest.charAt(0).toLowerCase() + rest.slice(1);
  }
  function subtitleAsrKnobs(stored) {
    const out = {};
    const src = stored || {};
    SUBTITLE_ASR_WIRE_KEYS.forEach((k) => {
      if (src[k] !== undefined && src[k] !== null) out[subtitleAsrWireName(k)] = src[k];
    });
    return out;
  }
  // Допустимые значения нарезки — ровно то, что предлагает список в окне.
  // Верх длины куска — 5 минут: столько с нахлёстом проходит через предел веса
  // запроса к нашей серверной функции (замер — docs/spec/60-server.md,
  // «Расшифровка звука видео»); у всех трёх поставщиков свой предел выше.
  // Одновременность — не больше шести (решение владельца 2026-09-18). У
  // расшифровки звука видео в очереди платных вызовов аккаунта мест не меньше
  // (server_config.inflight_limits), так что все шесть уходят разом;
  // dev-tools/test-inflight-groups.mjs сверяет это с числами в базе.
  const SUBTITLE_ASR_CHUNK_MINUTES = [1, 2, 3, 4, 5];
  const SUBTITLE_ASR_PARALLEL = [1, 2, 3, 4, 5, 6];

  // ── Промпты очистки субтитров, схема «Patch» ─────────────────────────────
  // Три пункта списка промптов, и у каждого ТРИ слота серверной ячейки
  // preprocessPrompts — по тексту на то, что пришло в запросе от авторской
  // дорожки (решения владельца 2026-09-19):
  //   `id`     — строк автора в запросе нет;
  //   `author` — строки автора пришли целиком (схема «Patch», а у «Patch ·
  //              author diffs» — когда сверка дорожек не удалась и ушёл весь блок);
  //   `diff`   — пришли только места расхождений (схема «Patch · author diffs»).
  // Какой из трёх уходит модели, решает воркер по каждому запросу сам
  // (background.js preprocessSubtitles, cleanupPatchTextOf); человек выбирает
  // только пункт, и выбор один на обе схемы правки. Отсюда же берут список
  // окно, редактор (три вкладки), публикация (все слоты пункта разом) и
  // страница (перечень пунктов).
  //   mode — как разбирать ответ (subtitles/patch-answer.js): «упрощённый»
  //          пишет знак вместе со словом, как «со словом»;
  //   form / authorForm / diffForm — вид ответа в отпечатке оплаченного на
  //          сервере (llm-proxy CLEANUP_FORMS), свой у каждого слота. Тело
  //          запроса у пунктов одно, а промпт в отпечаток не входит: без своего
  //          вида ответ одного пункта вернулся бы повтором на заказ другого. Свои
  //          виды и у текстов «с автором» и «отличия»: расширение прошлой версии
  //          слало тот же запрос в другой слот (до 2026-09-19 — кусок с автором в
  //          `id`, в v1.241.0 — кусок с одними расхождениями в `author`), и при
  //          общем виде ответ, сделанный тем промптом, вернулся бы повтором.
  //   label — подпись пункта, пока у слота нет своего имени в каталоге.
  const CLEANUP_PATCH_ITEMS = [
    { id: 'preprocessPatchWord', author: 'preprocessPatchWordAuthor', diff: 'preprocessPatchWordDiff', mode: 'word',
      form: 'patch-word', authorForm: 'patch-word-author', diffForm: 'patch-word-diff', label: 'preprocess.patchWord' },
    { id: 'preprocessPatchBare', author: 'preprocessPatchBareAuthor', diff: 'preprocessPatchBareDiff', mode: 'bare',
      form: 'patch-bare', authorForm: 'patch-bare-author', diffForm: 'patch-bare-diff', label: 'preprocess.patchBare' },
    { id: 'preprocessPatchSimple', author: 'preprocessPatchSimpleAuthor', diff: 'preprocessPatchSimpleDiff', mode: 'word',
      form: 'patch-simple', authorForm: 'patch-simple-author', diffForm: 'patch-simple-diff', label: 'preprocess.patchSimple' },
  ];
  const CLEANUP_PATCH_DEFAULT = 'preprocessPatchWord';
  // Что пришло в запросе от авторской дорожки: 'none' | 'full' | 'diff'.
  // Прежний вызов с true/false читается как 'full' / 'none'.
  const CLEANUP_PATCH_TEXTS = ['none', 'full', 'diff'];
  function cleanupPatchTextOf(kind) {
    if (kind === true) return 'full';
    return CLEANUP_PATCH_TEXTS.includes(kind) ? kind : 'none';
  }
  // Пункт по его id; незнакомое — null (читатели сами решают, падать ли на
  // пункт по умолчанию).
  function cleanupPatchItem(id) {
    return CLEANUP_PATCH_ITEMS.find((it) => it.id === id) || null;
  }
  // Пункт, которому принадлежит слот, — по любому из трёх его слотов.
  function cleanupPatchItemOfSlot(slot) {
    return CLEANUP_PATCH_ITEMS.find((it) => it.id === slot || it.author === slot || it.diff === slot) || null;
  }
  // Все слоты пункта в порядке вкладок редактора: без автора, с автором, отличия.
  function cleanupPatchSlots(id) {
    const it = cleanupPatchItem(id);
    return it ? [it.id, it.author, it.diff] : [];
  }
  // Слот, который уходит модели: пункт × что пришло от автора в запросе.
  function cleanupPatchSlot(id, kind) {
    const it = cleanupPatchItem(id) || cleanupPatchItem(CLEANUP_PATCH_DEFAULT);
    const k = cleanupPatchTextOf(kind);
    return k === 'diff' ? it.diff : (k === 'full' ? it.author : it.id);
  }
  // ── Промпт очистки субтитров, схема «Автор первым» ─────────────────────────
  // Один слот серверной ячейки preprocessPrompts и один вид ответа в отпечатке
  // оплаченного (llm-proxy CLEANUP_FORMS). Модуль схемы — subtitles/author-first.js
  // (его SLOT и FORM — те же значения; dev-tools/test-author-first.mjs сверяет).
  const CLEANUP_AUTHOR_SLOT = 'preprocessAuthorFirst';
  const CLEANUP_AUTHOR_FORM = 'author-first';
  // Вид ответа для отпечатка на сервере — тем же выбором, что слот.
  function cleanupPatchForm(id, kind) {
    const it = cleanupPatchItem(id) || cleanupPatchItem(CLEANUP_PATCH_DEFAULT);
    const k = cleanupPatchTextOf(kind);
    return k === 'diff' ? it.diffForm : (k === 'full' ? it.authorForm : it.form);
  }

  global.LexSettingsCells = {
    CLEANUP_PATCH_ITEMS,
    CLEANUP_PATCH_DEFAULT,
    cleanupPatchItem,
    cleanupPatchItemOfSlot,
    CLEANUP_PATCH_TEXTS,
    cleanupPatchTextOf,
    cleanupPatchSlots,
    cleanupPatchSlot,
    cleanupPatchForm,
    CLEANUP_AUTHOR_SLOT,
    CLEANUP_AUTHOR_FORM,
    SUBTITLE_ASR_KNOB_KEYS,
    SUBTITLE_ASR_WIRE_KEYS,
    SUBTITLE_ASR_CHUNK_MINUTES,
    SUBTITLE_ASR_PARALLEL,
    subtitleAsrWireName,
    subtitleAsrKnobs,
    SLOT_CELLS,
    STRING_CELLS,
    KNOB_DEFAULTS,
    KNOB_SCOPES,
    TEXT_KNOB_KEYS,
    MODEL_SCOPE_CELLS,
    VALID_SPEECH_ENGINES,
    RETIRED_SPEECH_ENGINES,
    SPEECH_RATE_MIN,
    SPEECH_RATE_MAX,
    SPEECH_RATE_DEFAULT,
    TRANSCRIPTION_PROMPT_1_DEFAULT,
    PRONUNCIATION_TUTOR_PROMPT_DEFAULT,
    DICTATION_KNOB_KEYS,
    dictationWireName,
    dictationKnobs,
    LIVE_ASR_KNOB_KEYS,
    LIVE_ASR_VOICE_MODEL,
    LIVE_ASR_MODELS,
    LIVE_ASR_OOB,
    liveAsrModel,
    serviceTier,
    liveAsrOptions,
    liveAsrEffective,
    liveAsrIsService,
    LIVE_ASR_PERSON_TURN,
    liveAsrPersonTurnByApp,
    liveAsrKnobs,
    scopedKey,
    cellFor,
    stringCellFor,
    seed,
    seedAll,
  };
})(typeof self !== 'undefined' ? self : globalThis);
