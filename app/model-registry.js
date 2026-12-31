// model-registry.js — single source of truth for every model Lex uses.
//
// Loaded into the service worker via importScripts() and into content
// scripts via the manifest content_scripts list (must come before
// shared.js / content.js). Exposes globalThis.LexModelRegistry.
//
// No DOM, no chrome.* — pure data + derivation, valid in SW, content
// world and plain Node (used by syntax/equivalence tests).
//
// ─────────────────────────────────────────────────────────────────────
// ТЕКСТОВЫЕ МОДЕЛИ МЕНЮ — СТРОКИ БАЗЫ (30.12.2026): public.models, колонки label,
// efforts, default_effort, menu_order, in_menu, replaced_by. Страница, программа
// для Мака и айфон кладут их поверх этого списка (lex-text-models.js,
// applyTextRows ниже). Здесь — запасной список: окно, которое ещё ни разу не
// читало базу, и отложенное расширение. Новую текстовую модель сюда не вписывают.
//
// КАК ДОБАВИТЬ ИЛИ ЗАМЕНИТЬ МОДЕЛЬ — docs/DESIGN-RULES.md, раздел «„Добавь
// модель X“ — делаешь всё сам». Правило живёт только там; здесь — лишь поля записи
// (ниже). Кратко: запись сюда И строка цены в `public.models` одной задачей,
// иначе сервер модель не пустит.
//
// ЦЕН ЗДЕСЬ НЕТ (2026-09-11, решение владельца: цены только на сервере,
// расчёт в одном месте — supabase/functions/_shared/model-pricing.ts). Цена,
// которую видит человек, приходит от сервера вместе с ответом.
// ─────────────────────────────────────────────────────────────────────
//
// Descriptor fields:
//   apiModel        exact string sent to the provider API
//   id              voice/asr only — the id used in storage/UI when it
//                   differs from apiModel (text models are keyed by apiModel)
//   provider        'openai' | 'google' | 'anthropic' | 'groq'
//   type            'text' | 'voice' | 'asr'
//   label           human-readable UI label
//   efforts         text only — accepted reasoning-effort / thinkingLevel values
//   defaultEffort   text only — default effort
//   hidden          text and voice — kept for compat, not shown in the lists
//   replacedBy      hidden models — apiModel (voice: id) of the model that
//                   superseded this one (same class). A chain is followed to the visible end
//                   (5.5 → 5.6 Sol → 6 Sol). Text: the same pairs live in
//                   public.models.replaced_by — the server moves people's model
//                   choice by that column (lex_model_defaults); here it moves
//                   the extension's own stored cells (successorModelId below).
//                   Voice (since 2026-11-14): the server has no voice successor
//                   rule — the migration of the replacement moves the saved
//                   choices once, and the extension moves its own voice cells
//                   by voiceSuccessorId below.
//   voiceTransport  voice only — 'live' for OpenAI's Live models (gpt-live-*):
//                   the settings window, the voice module and the iPhone
//                   (model-catalog.json, liveVoiceModels) branch on it, never on
//                   the id; a new Live model is one entry with this field. The
//                   server derives the same from apiModel (voiceTransportOf).
//   voiceDefault    voice only — the voice model a window talks with when
//                   nothing names one (exactly one visible entry). Read by
//                   every surface as LexModelRegistry.defaultVoiceModel; the
//                   iPhone gets it in model-catalog.json at build time.
//   vision          text only, ОБЯЗАТЕЛЬНОЕ — принимает ли модель картинку на
//                   входе. Умолчания нет намеренно: новая модель без этого
//                   поля роняет реестр на загрузке (см. assertVisionDeclared
//                   ниже), потому что молчаливое «наверное, не умеет» человек
//                   увидел бы как недоступный пункт «прикрепить файл» и
//                   списал бы на баг интерфейса. Сегодня true у всех
//                   текстовых моделей: у каждого из трёх провайдеров картинку на
//                   входе принимает всё текстовое семейство. Живьём (одна
//                   картинка 1600 px через сервер, 2026-08-06) проверено по
//                   одной модели на провайдера — см. docs/UNIFIED-CONTEXT.md §7;
//                   остальные унаследовали утверждение по семейству.
//   role            asr only — 'primary' | 'fallback'
//   dictationDefault asr only — marks the default mic-dictation model
//   registryEntries text only — legacy MODEL_REGISTRY ids this model expands
//                   into. { id, fields, preprocess?, googleInteractions?, legacy? }
//   knobQuirks      text only — per-model overrides of the provider knob
//                   baseline (PROVIDER_TEXT_KNOBS). Each value: true | false |
//                   'openaiReasoning' | 'anthropicThinking'.
//   thinkingAlwaysOn text only — модель размышляет ВСЕГДА, независимо от того,
//                   что мы послали (Anthropic: Fable 5 вообще не выключается,
//                   Opus 5 включён по умолчанию при пропущенном `thinking`).
//                   Это не косметическая пометка: у Anthropic токены
//                   размышления считаются внутри `max_tokens`, а адаптер по
//                   умолчанию берёт 1024 и поднимает до 4096 только когда
//                   ЗНАЕТ, что размышление идёт. Без флага первый же ход на
//                   Opus 5 упёрся бы в потолок и оборвался на середине —
//                   выглядит как баг модели, а не как забытое поле. Читает
//                   `thinkingAlwaysOn(modelId)` ниже, зовёт callAnthropicStream.
//   thinkingOffUpTo text only, только у моделей с thinkingAlwaysOn — самая
//                   высокая ступень усилия, при которой Anthropic ещё принимает
//                   выключение размышления (выше — 400). Нет поля — выключить
//                   нельзя совсем (Fable, Opus 5.5, Opus 5.6,
//                   Sonnet 5.6).
//   thinkingOffType text only — каким словом выключается размышление:
//                   'disabled' (по умолчанию) или 'between_tools' (Sonnet 5.5:
//                   на `disabled` отвечает 400 и сам называет это слово). Оба
//                   поля читает `thinkingOffBody(modelId)` ниже, зовёт
//                   buildPreprocessRequest: очистке субтитров размышление не
//                   нужно, а у этих моделей пропущенное поле `thinking` значит
//                   «думай» (2026-09-23 очистка на Sonnet 5 low потратила все
//                   16 000 токенов ответа на размышление, 134 с, и не вернула
//                   текста).

(function (global) {
  'use strict';

  const LEX_MODELS = [
    // ── OpenAI · text ────────────────────────────────────────────────
    {
      // GPT-6 Luna — added 2026-09-23, replaces 5.6 Luna (hidden below).
      // developers.openai.com/api/docs/models/gpt-6-luna and the pricing page,
      // checked 2026-09-23: 0.10 in / 0.01 cached / 0.125 cache write / 0.50
      // out; long context (>272K input, whole request) 0.20 / 0.02 / 0.25 /
      // 0.75. Effort ladder none … max, same as 5.6; Lex keeps 'none' as its
      // default. Image input — yes. The price lives in public.models only.
      apiModel: 'gpt-6-luna', provider: 'openai', type: 'text', label: '6 Luna',
      vision: true,
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'none',
    },
    {
      // Live-verified 2026-07-12 via the Responses API: 'minimal' rejected
      // (HTTP 400, unsupported_value — same quirk as 5.4/5.5 below), full
      // ['none','low','medium','high','xhigh'] range otherwise accepted.
      // Luna is NOT nano-like — it's a real reasoning model despite the
      // cheap tier.
      // 2026-07-30: OpenAI cut Luna by 80% (was 1.00 / 0.10 / 6.00). Mirror
      // row in Supabase public.models updated in the same commit — that table,
      // not this one, is what the server debits by.
      // 2026-08-25: 'max' added to the ladder. OpenAI's model page now documents
      // none / low / medium (their default) / high / xhigh / max for all three
      // 5.6 variants; the 2026-07-12 live check predates 'max' existing. Lex
      // keeps 'none' as ITS default — cheapest turn, not OpenAI's suggestion.
      // Hidden 2026-09-23 — superseded by 6 Luna. Kept in the registry so
      // history, charges and old installs that still name it resolve. Whoever
      // had it chosen is moved to 6 Luna by the server (public.models
      // .replaced_by, read by lex_model_defaults).
      hidden: true, replacedBy: 'gpt-6-luna',
      apiModel: 'gpt-5.6-luna', provider: 'openai', type: 'text', label: '5.6 Luna',
      vision: true,
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'none',
      // Тариф длинного контекста, сверено 2026-08-25 по
      // developers.openai.com/api/docs/models/gpt-5.6-luna: «Prompts with >272K
      // input tokens are priced at 2x input and 1.5x output for the full
      // request». Порог считается по ВХОДУ, граница СТРОГАЯ (ровно 272 000 —
      // ещё обычная цена), повышенная цена применяется ко ВСЕМУ запросу.
      // Чтение кэша тоже удваивается — так напечатано в их таблице цен.
      registryEntries: [
        { id: 'preprocess-gpt-5-6-luna-off', fields: { effort: 'none' }, preprocess: true },
      ],
    },
    {
      // GPT-6.1 Terra — added 2026-11-14, replaces 5.6 Terra (hidden below).
      // developers.openai.com/api/docs/models/gpt-6.1-terra, checked
      // 2026-11-13: 1.00 in / 0.05 cached / 1.25 cache write / 5.00 out; long
      // context (>272K input, whole request) 2.00 / 0.10 / 2.50 / 7.50. The
      // cache-write price is the 30-minute one, the default retention; Lex
      // never asks for the 12-hour one (2.50). Live check 2026-11-13: effort
      // none … max accepted, 'minimal' a 400 — Lex keeps 'none' as its
      // default, as for every Terra. Image input — yes. The price lives in
      // public.models only.
      apiModel: 'gpt-6.1-terra', provider: 'openai', type: 'text', label: '6.1 Terra',
      vision: true,
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'none',
    },
    {
      // Hidden 2026-11-14 — superseded by 6.1 Terra, same convention as 5.6 Luna.
      hidden: true, replacedBy: 'gpt-6.1-terra',
      // Live-verified 2026-07-12, same effort surface as Luna.
      // 2026-07-30: OpenAI cut Terra by 20% (was 2.50 / 0.25 / 15.00). Sol was
      // NOT part of that cut — it stays at 5.00 / 0.50 / 30.00.
      apiModel: 'gpt-5.6-terra', provider: 'openai', type: 'text', label: '5.6 Terra',
      vision: true,
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'none',
      // Тариф длинного контекста — то же правило и та же страница, что у Luna
      // (developers.openai.com/api/docs/models/gpt-5.6-terra, 2026-08-25).
      registryEntries: [
        { id: 'preprocess-gpt-5-6-terra-off', fields: { effort: 'none' }, preprocess: true },
      ],
    },
    {
      // GPT-6.2 Sol — added 2026-11-18, replaces 6.1 Sol (hidden below).
      // Prices from the models module catalog (~/Dev/ai-models, f65c0c6;
      // developers.openai.com/api/docs/pricing, checked 2026-11-18): 2.00 in /
      // 0.10 cached / 2.50 cache write (30 min) / 10.00 out; long context
      // (>272K input, whole request) 4.00 / 0.20 / 5.00 / 15.00 — same as 6.1
      // Sol. Image input — yes. Live check 2026-11-18: 'none' is a 400
      // («Supported values are: 'low', 'medium', 'high', 'xhigh', and 'max'»),
      // so Lex's default is 'low', as on 6.1 Sol. The price lives in
      // public.models only (migration gpt62_sol_astra.sql).
      apiModel: 'gpt-6.2-sol', provider: 'openai', type: 'text', label: '6.2 Sol',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'low',
    },
    {
      // GPT-6.2 Astra — added 2026-11-18, replaces 6 Astra (hidden below).
      // Catalog f65c0c6 (developers.openai.com/api/docs/pricing, checked
      // 2026-11-18): 8.00 in / 0.40 cached / 10.00 cache write (30 min) / 40.00
      // out; long context (>272K input, whole request) 16.00 / 0.80 / 20.00 /
      // 60.00. Image input — yes. Live check 2026-11-18: 'none' is a 400, same
      // ladder as 6.2 Sol, so Lex's default is 'low'.
      apiModel: 'gpt-6.2-astra', provider: 'openai', type: 'text', label: '6.2 Astra',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'low',
    },
    {
      // Hidden 2026-11-18 — superseded by 6.2 Sol, same convention as 5.6 Luna.
      hidden: true, replacedBy: 'gpt-6.2-sol',
      // GPT-6.1 Sol — added 2026-11-14, replaces 6 Sol (hidden below).
      // developers.openai.com/api/docs/models/gpt-6.1-sol, checked 2026-11-13:
      // 2.00 in / 0.10 cached / 2.50 cache write / 10.00 out; long context
      // (>272K input, whole request) 4.00 / 0.20 / 5.00 / 15.00. Image input —
      // yes.
      //   ⚠ No 'none' on this model. Effort is low / medium (OpenAI's default)
      // / high / xhigh / max; live check 2026-11-13: 'none' and 'minimal' are
      // a 400 («Supported values are: 'low', 'medium', 'high', 'xhigh', and
      // 'max'»). So Lex's default here is 'low', the cheapest step it takes.
      // A stored 6 Sol choice at 'none' lands on 6.1 Sol at 'low':
      // successorModelId takes the successor's default when the old step is
      // not on its ladder, and the migration fable52_gpt61_gemini4.sql fixed
      // the saved maps the same way.
      apiModel: 'gpt-6.1-sol', provider: 'openai', type: 'text', label: '6.1 Sol',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'low',
    },
    {
      // Hidden 2026-11-18 — superseded by 6.2 Astra, same convention as 5.6 Luna.
      hidden: true, replacedBy: 'gpt-6.2-astra',
      // GPT-6 Astra — added 2026-11-14: OpenAI's top model («our most capable
      // model for the most demanding work»), out since 2026-08-27. Lex had no
      // Astra before, so it replaces nothing.
      // developers.openai.com/api/docs/models/gpt-6-astra, checked 2026-11-13:
      // 10.00 in / 1.00 cached / 12.50 cache write / 50.00 out; long context
      // (>272K input, whole request) 20.00 / 2.00 / 25.00 / 75.00. Effort
      // low … max — no 'none' (live check 2026-11-13: 'none' and 'minimal'
      // are a 400), so Lex's default is 'low'. Image input — yes.
      apiModel: 'gpt-6-astra', provider: 'openai', type: 'text', label: '6 Astra',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'low',
    },
    {
      // Hidden 2026-11-14 — superseded by 6.1 Sol, same convention as 5.6 Luna.
      // Its 'none' step does not exist on 6.1 Sol (see there).
      hidden: true, replacedBy: 'gpt-6.1-sol',
      // GPT-6 Sol — added 2026-09-23, replaced 5.6 Sol (hidden below).
      // developers.openai.com/api/docs/models/gpt-6-sol and the pricing page,
      // checked 2026-09-23: 2.00 in / 0.20 cached / 2.50 cache write / 10.00
      // out; long context (>272K input, whole request) 4.00 / 0.40 / 5.00 /
      // 15.00. Same effort ladder and image input as 6 Luna.
      apiModel: 'gpt-6-sol', provider: 'openai', type: 'text', label: '6 Sol',
      vision: true,
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'none',
    },
    {
      // Hidden 2026-09-23 — superseded by 6 Sol, same convention as 5.6 Luna.
      hidden: true, replacedBy: 'gpt-6-sol',
      // Live-verified 2026-07-12, same effort surface as Luna/Terra.
      // 2026-08-25: OpenAI cut Sol to 4.00 / 0.40 / 20.00 (was 5.00 / 0.50 /
      // 30.00 — the figure this row and the Supabase mirror both still carried,
      // so Sol was billed at 2.5x/3x markup instead of the intended 2x). Their
      // pricing page calls it promotional "at least through November 21, 2026";
      // re-check on that date. Mirror row in public.models updated in the same
      // commit — that table, not this one, is what the server debits by.
      apiModel: 'gpt-5.6-sol', provider: 'openai', type: 'text', label: '5.6 Sol',
      vision: true,
      efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'none',
      // Тариф длинного контекста — то же правило и та же страница, что у Luna
      // (developers.openai.com/api/docs/models/gpt-5.6-sol, 2026-08-25).
      registryEntries: [
        { id: 'preprocess-gpt-5-6-sol-off', fields: { effort: 'none' }, preprocess: true },
      ],
    },
    {
      // Hidden 2026-07-12 — superseded by 5.6 Sol. Kept in the registry
      // (not deleted) so historical telemetry rows referencing it stay valid.
      hidden: true, replacedBy: 'gpt-5.6-sol',
      apiModel: 'gpt-5.5', provider: 'openai', type: 'text', label: '5.5',
      vision: true,
      // 'minimal' rejected by the Responses API (HTTP 400, unsupported_value) —
      // verified live 2026-07-01, same for gpt-5.4 / gpt-5.4-mini below.
      efforts: ['none', 'low', 'medium', 'high', 'xhigh'],
      defaultEffort: 'none',
      // Тариф длинного контекста есть и здесь, хотя модель скрыта: скрытая —
      // не значит недостижимая, сохранённая настройка может по-прежнему её
      // называть (для того и dev-tools/audit-model-cells.mjs). Сверено
      // 2026-08-25 по developers.openai.com/api/docs/models/gpt-5.5: «For
      // GPT-5.5, prompts with >272K input tokens are priced at 2x input and
      // 1.5x output for the full session». Второй таблицы цен на этой странице
      // нет — цифры получены тем же множителем, каким сходятся напечатанные
      // цифры всех трёх 5.6 (вход и чтение кэша ×2, выход ×1.5).
      registryEntries: [
        { id: 'gpt-5-5-off', fields: { effort: 'none' } },
        { id: 'gpt-5-5-hi', fields: { effort: 'high' } },
        { id: 'preprocess-gpt-5-5-hi', fields: { effort: 'high' }, preprocess: true },
        { id: 'preprocess-gpt-5-5-off', fields: { effort: 'none' }, preprocess: true },
      ],
    },
    {
      // Hidden 2026-07-12 — superseded by 5.6 Sol. Kept in the registry
      // (not deleted) so historical telemetry rows referencing it stay valid.
      // Pro is reasoning-only — Responses API exclusive, min effort 'medium'.
      hidden: true, replacedBy: 'gpt-5.6-sol',
      apiModel: 'gpt-5.5-pro', provider: 'openai', type: 'text', label: '5.5 Pro',
      vision: true,
      efforts: ['medium', 'high', 'xhigh'],
      defaultEffort: 'medium',
      // Порога длинного контекста у Pro НЕТ — на его странице правила «>272K»
      // нет вовсе (сверено 2026-08-25), окно при этом 1.05M.
      // TODO(цена, не порог): та же страница говорит «GPT-5.5 Pro does not
      // offer a cached input discount», а здесь и в public.models стоит
      // cachedInput 3.00. Если это так, чтение кэша на Pro недосчитывается в
      // десять раз. Не трогаю в задаче про пороги: это правка ЦЕНЫ на скрытой
      // модели, её решать отдельно.
      registryEntries: [
        { id: 'gpt-5-5-pro-off', fields: { effort: 'medium' } },
      ],
    },
    {
      // Hidden 2026-07-12 — superseded by 5.6 Terra. Kept in the registry
      // (not deleted) so historical telemetry rows referencing it stay valid.
      hidden: true, replacedBy: 'gpt-5.6-terra',
      apiModel: 'gpt-5.4', provider: 'openai', type: 'text', label: '5.4',
      vision: true,
      efforts: ['none', 'low', 'medium', 'high', 'xhigh'],
      defaultEffort: 'none',
      // Тариф длинного контекста, сверено 2026-08-25 по
      // developers.openai.com/api/docs/models/gpt-5.4: «For models with a 1.05M
      // context window (GPT-5.4 and GPT-5.4 Pro), prompts with >272K input
      // tokens are priced at 2x input and 1.5x output for the full session for
      // standard, batch, and flex». Цифры — тем же множителем, что у 5.5 выше.
      registryEntries: [
        { id: 'gpt-5.4', fields: { thinkingSupported: false }, legacy: true },
      ],
    },
    {
      // Hidden 2026-07-12 — superseded by 5.6 Luna. Kept in the registry
      // (not deleted) so historical telemetry rows referencing it stay valid.
      // registryEntries (incl. the preprocess-gpt-5-4-m-off preset) stay —
      // content.js PREPROCESS_MODELS still references that id.
      hidden: true, replacedBy: 'gpt-5.6-luna',
      apiModel: 'gpt-5.4-mini', provider: 'openai', type: 'text', label: '5.4 mini',
      vision: true,
      efforts: ['none', 'low', 'medium', 'high', 'xhigh'],
      defaultEffort: 'none',
      registryEntries: [
        { id: 'gpt-5.4-mini', fields: { thinkingSupported: false }, legacy: true },
        { id: 'gpt-5-4-m-off', fields: { effort: 'none' } },
        { id: 'gpt-5-4-m-hi', fields: { effort: 'high' } },
        { id: 'preprocess-gpt-5-4-m-off', fields: { effort: 'none' }, preprocess: true },
      ],
    },
    {
      // Hidden 2026-07-12 — superseded by 5.6 Luna. Kept in the registry
      // (not deleted) so historical telemetry rows referencing it stay valid.
      // registryEntries (incl. the preprocess-gpt-5-4-n-off preset) stay —
      // content.js PREPROCESS_MODELS still references that id.
      // nano ignores reasoning_effort — only the 'none' button is shipped.
      hidden: true, replacedBy: 'gpt-5.6-luna',
      apiModel: 'gpt-5.4-nano', provider: 'openai', type: 'text', label: '5.4 nano',
      vision: true,
      efforts: ['none'],
      defaultEffort: 'none',
      registryEntries: [
        { id: 'gpt-5.4-nano', fields: { thinkingSupported: false }, legacy: true },
        { id: 'gpt-5-4-n-off', fields: { effort: 'none' } },
        { id: 'preprocess-gpt-5-4-n-off', fields: { effort: 'none' }, preprocess: true },
      ],
    },

    // ── Google · text ────────────────────────────────────────────────
    {
      // Gemini 3.8 Flash — added 2026-09-07, the visible Google default.
      // Supersedes 3.7 Flash (hidden below), which Google's model list marks
      // as superseded by this one.
      // Prices from ai.google.dev/gemini-api/docs/pricing, checked 2026-09-07:
      // 0.75 / 0.075 / 3.75 is INTRODUCTORY "through December 31, 2026";
      // 1.50 / 0.15 / 7.50 from 2027-01-01. Re-check on that date — the
      // Supabase public.models row has to move with it, that table is what
      // the server debits by.
      //
      // ⚠ thinkingLevel: low / medium (default) / high — 'minimal' does NOT
      // exist on this model (docs/thinking, checked 2026-09-07: setting it
      // returns a validation error), same shape as 3.7 Flash before it.
      // Thinking cannot be turned off at all on Gemini 3.x, so there is no
      // 'none' tier either.
      apiModel: 'gemini-3.8-flash', provider: 'google', type: 'text', label: '3.8 Flash',
      vision: true,
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'medium',
      // temperature / seed гасит база PROVIDER_TEXT_KNOBS.google — своего
      // knobQuirks этой модели не нужно (см. комментарий у матрицы).
    },
    {
      // Hidden 2026-09-07 — superseded by 3.8 Flash. Kept in the registry
      // (not deleted) so historical telemetry rows referencing it stay valid
      // and so anyone whose stored settings still name it keeps routing.
      hidden: true,
      // Prices as of 2026-08-25 (introductory through 2026-12-31).
      apiModel: 'gemini-3.7-flash', provider: 'google', type: 'text', label: '3.7 Flash',
      vision: true,
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'medium',
    },
    {
      // Gemini 3.5 Flash-Lite — added 2026-08-25, the cheap Google tier
      // (0.30 / 0.03 / 2.50, checked 2026-08-25). Successor to 3.1 Flash-Lite
      // below, which is hidden as of the same date.
      // thinkingLevel: minimal (default) / low / medium / high.
      apiModel: 'gemini-3.5-flash-lite', provider: 'google', type: 'text', label: '3.5 Flash-Lite',
      vision: true,
      efforts: ['minimal', 'low', 'medium', 'high'],
      defaultEffort: 'minimal',
    },
    {
      // Hidden 2026-08-25 — superseded by 3.7 Flash. Kept in the registry
      // (not deleted) so historical telemetry rows referencing it stay valid
      // and so the subtitle-cleanup preset below keeps resolving.
      hidden: true,
      // Gemini 3.5 Flash — released 2026-05-19, the default Google model.
      // Best-effort fields, verify against Google docs once GA:
      //  · apiModel — 'gemini-3.5-flash'; Gemini text models
      //    often carry a '-preview' suffix until GA, so this may need a bump.
      //  · cachedInput — no separate cache tariff published; set to input/10,
      //    the ratio every other Google text model uses here.
      //  · efforts — assumed the Flash-family set (minimal..high); only Gemini
      //    Pro rejects 'minimal', not Flash.
      // Context window: 1M in / 65K out (informational — not a registry field).
      // Routing: non-hidden google text → GOOGLE_TEXT_API_MODELS → the same
      // Google Interactions path every Gemini text model already uses; no
      // adapter change needed.
      apiModel: 'gemini-3.5-flash', provider: 'google', type: 'text', label: '3.5 Flash',
      vision: true,
      efforts: ['minimal', 'low', 'medium', 'high'],
      defaultEffort: 'low',
      // Preprocess (subtitle-cleanup) preset — thinkingLevel minimal for a
      // fast, cheap one-shot JSON pass.
      registryEntries: [
        { id: 'preprocess-gemini-35f-min', fields: { thinkingLevel: 'minimal' }, preprocess: true },
      ],
    },
    {
      // Gemini 4 Hydrogen — added 2026-11-14. Google: «speed and efficiency
      // for everyday coding and agentic workflows». Prices from
      // aistudio.google.com/docs/pricing (ai.google.dev now redirects there),
      // checked 2026-11-13: 1.50 in / 0.075 cached (implicit caching only) /
      // 7.50 out, one price for the whole 1M context — no long-context tier.
      // It does NOT replace 3.8 Flash: it costs twice as much (3.8 Flash is
      // 0.75 / 3.75 through 2026-12-31).
      //   thinkingLevel low / medium / high / xhigh, Google's default `high`
      // (docs/thinking, checked 2026-11-13; live: 'minimal' is a 400, 'xhigh'
      // is accepted). Lex keeps Google's default, as for every Gemini.
      apiModel: 'gemini-4-hydrogen', provider: 'google', type: 'text', label: '4 Hydrogen',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh'],
      defaultEffort: 'high',
    },
    {
      // Gemini 4 Argon — added 2026-11-14. Google: «our efficient Gemini 4
      // frontier reasoning model… lower token spend per turn compared to
      // Gemini 4 Carbon». Prices (same page, checked 2026-11-13): 2.00 in /
      // 0.10 cached (implicit only) / 10.00 out THROUGH 2026-11-30, then 4.00
      // / 0.20 / 20.00 from 2026-12-01 — the public.models row has to move on
      // that date (Lex has no dated prices; docs/BACKLOG.md). No long-context
      // tier. thinkingLevel low / medium / high, default `medium` (live:
      // 'minimal' and 'xhigh' are a 400).
      apiModel: 'gemini-4-argon', provider: 'google', type: 'text', label: '4 Argon',
      vision: true,
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'medium',
    },
    {
      // Gemini 4 Carbon — added 2026-11-14, replaces 3.1 Pro (hidden below):
      // Google's «strongest reasoning model», the place 3.1 Pro held. Prices
      // as Argon's (checked 2026-11-13): 2.00 / 0.10 / 10.00 through
      // 2026-11-30, 4.00 / 0.20 / 20.00 from 2026-12-01. No long-context tier
      // (3.1 Pro had one above 200K). thinkingLevel low / medium / high,
      // default `medium` (live: 'minimal' and 'xhigh' are a 400).
      apiModel: 'gemini-4-carbon', provider: 'google', type: 'text', label: '4 Carbon',
      vision: true,
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'medium',
    },
    {
      // Hidden 2026-11-14 — superseded by 4 Carbon (Google's top model now).
      hidden: true, replacedBy: 'gemini-4-carbon',
      // Hidden 2026-05-22 — superseded by 3.5 Flash. UN-hidden 2026-08-25 at
      // the owner's request: he wants the Pro tier back in the bar.
      // Pro rejects thinkingLevel 'minimal' (HTTP 400) — lowest tier is 'low',
      // and Google documents 'high' as the model's own default (docs/thinking,
      // checked 2026-08-25), so that is what this row now defaults to.
      // Pricing checked 2026-08-25 — unchanged at 2.00 / 0.20 / 12.00 for
      // prompts ≤200k tokens.
      apiModel: 'gemini-3.1-pro-preview', provider: 'google', type: 'text', label: '3.1 Pro',
      vision: true,
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'high',
      // Тариф длинного контекста, сверено 2026-08-25 по
      // ai.google.dev/gemini-api/docs/pricing: у 3.1 Pro каждая строка цены
      // разбита надвое — «prompts <= 200k tokens» и «prompts > 200k tokens»,
      // отдельно на вход, на выход и на кэш. Граница СТРОГАЯ: ровно 200 000
      // токенов входа — ещё обычная цена. Порог считается по ВХОДУ, повышенная
      // цена применяется ко всему запросу, включая выход.
      registryEntries: [
        { id: 'gemini-3-1-pro-low', fields: { thinkingLevel: 'low' }, googleInteractions: true },
        { id: 'gemini-3-1-pro-high', fields: { thinkingLevel: 'high' }, googleInteractions: true },
        { id: 'preprocess-gemini-pro-low', fields: { thinkingLevel: 'low' }, preprocess: true },
      ],
    },
    {
      // Hidden 2026-05-22 — superseded by 3.5 Flash. Kept in the registry
      // (not deleted) so historical telemetry rows referencing it stay valid.
      hidden: true,
      apiModel: 'gemini-3-flash-preview', provider: 'google', type: 'text', label: '3 Flash',
      vision: true,
      efforts: ['minimal', 'low', 'medium', 'high'],
      defaultEffort: 'minimal',
      registryEntries: [
        { id: 'gemini-3-flash-min', fields: { thinkingLevel: 'minimal' }, googleInteractions: true },
        { id: 'gemini-3-flash-high', fields: { thinkingLevel: 'high' }, googleInteractions: true },
      ],
    },
    {
      // Hidden 2026-08-25 — superseded by 3.5 Flash-Lite. Kept in the registry
      // (not deleted) so historical telemetry rows referencing it stay valid
      // AND because preprocess-gemini-fl-min below is still the subtitle-
      // cleanup default (DEFAULT_PREPROCESS_MODEL_ID in background.js) — the
      // named preprocess ids are not filtered by `hidden`, so the cleanup bar
      // keeps working off this entry.
      hidden: true,
      apiModel: 'gemini-3.1-flash-lite', provider: 'google', type: 'text', label: '3.1 Flash-Lite',
      vision: true,
      efforts: ['minimal', 'low', 'medium', 'high'],
      defaultEffort: 'minimal',
      registryEntries: [
        { id: 'gemini-3.1-flash-lite', fields: { thinkingSupported: false }, legacy: true },
        { id: 'gemini-3-1-fl-min', fields: { thinkingLevel: 'minimal' }, googleInteractions: true },
        { id: 'gemini-3-1-fl-high', fields: { thinkingLevel: 'high' }, googleInteractions: true },
        { id: 'preprocess-gemini-fl-min', fields: { thinkingLevel: 'minimal' }, preprocess: true },
      ],
    },

    // ── Anthropic · text ─────────────────────────────────────────────
    {
      // Claude Fable 5.2 — added 2026-11-14, released 2026-11-09, replaces
      // Fable 5.1 (hidden below). Pricing checked 2026-11-13 on
      // platform.claude.com/docs/en/about-claude/pricing: 8 in / 0.20 cache
      // read / 10 cache write (5m) / 40 out — a fifth cheaper than 5.1 on
      // every line. The 1M context is billed at the standard price: no
      // long-context tariff.
      //   Live check 2026-11-13: thinking is always on. thinking:{type:
      // 'disabled'} is a 400 at every effort, 'between_tools' too («Use
      // thinking.type.adaptive and output_config.effort»), so no
      // thinkingOffUpTo. Effort low … max all accepted, API default `high`
      // (docs/effort) — Lex keeps `high`, as for 5.1. temperature is a 400.
      apiModel: 'claude-fable-5-2', provider: 'anthropic', type: 'text', label: 'Fable 5.2',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'high',
      thinkingAlwaysOn: true,
      knobQuirks: { temperature: false },
    },
    {
      // Hidden 2026-11-14 — superseded by Fable 5.2 (cheaper, newer). The
      // server moves any stored choice to it (public.models.replaced_by).
      hidden: true, replacedBy: 'claude-fable-5-2',
      // Claude Fable 5.1 — added 2026-09-07, released 2026-09-01. Supersedes
      // Fable 5 (hidden below), which Anthropic's model list moved to
      // "legacy models (still available)".
      // Pricing checked 2026-09-07 on the model page: 10 / 0.25 (cache read) /
      // 12.50 (5m cache write) / 50. Same input+output price as Fable 5; the
      // CACHE READ is what changed — a quarter of Fable 5's rate (2.5% of the
      // input price instead of 10%). The Supabase public.models row carries
      // the same numbers; the server debits by that table, not this one.
      //
      // ⚠ Thinking cannot be turned off on this model — «Adaptive (always
      // on)», and an explicit thinking:{type:'disabled'} returns 400. Lex never
      // sends `disabled` (it only ever ADDS thinking:{type:'adaptive'}), so no
      // adapter change is needed for that. What DOES matter is max_tokens:
      // reasoning tokens count against it, and callAnthropicStream's default
      // is 1024 unless it knows thinking is running. Hence thinkingAlwaysOn
      // below — it is the flag that adapter reads.
      //   Effort: all five levels, API default `high` (docs/effort, checked
      // 2026-09-07). Lex keeps `high` here to match the provider's own default.
      apiModel: 'claude-fable-5-1', provider: 'anthropic', type: 'text', label: 'Fable 5.1',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'high',
      thinkingAlwaysOn: true,
      // Sampling params (temperature/top_p/top_k) are not accepted on models
      // this recent — same as Opus 5 and Sonnet 5.
      knobQuirks: { temperature: false },
    },
    {
      // Hidden 2026-09-07 — superseded by Fable 5.1 (same input/output price,
      // dearer cache reads). Kept in the registry (not deleted) so historical
      // telemetry rows referencing it stay valid and so anyone whose stored
      // settings still name it keeps routing.
      hidden: true,
      apiModel: 'claude-fable-5', provider: 'anthropic', type: 'text', label: 'Fable 5',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'high',
      thinkingAlwaysOn: true,
      knobQuirks: { temperature: false },
    },
    {
      // Claude Opus 5.6 — added 2026-12-29, replaces Opus 5.5 (hidden below).
      // Out 2026-12-21, id in Anthropic's /v1/models. Prices in the catalog of
      // the models module (2026-12-22): the same as Opus 5.5.
      //   «What's new in Claude Opus 5.6» (platform.claude.com, 2026-12-29): the
      // same thinking, effort and tool choice settings as Opus 5.5 — thinking
      // cannot be turned off, effort low…max, default `medium`.
      apiModel: 'claude-opus-5-6', provider: 'anthropic', type: 'text', label: 'Opus 5.6',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'medium',
      thinkingAlwaysOn: true,
      knobQuirks: { temperature: false },
    },
    {
      // Hidden 2026-12-29 — superseded by Opus 5.6 (same price, newer). Kept for
      // history, charges and old installs; the server moves a stored choice to
      // Opus 5.6 (public.models.replaced_by).
      hidden: true, replacedBy: 'claude-opus-5-6',
      // Claude Opus 5.5 — added 2026-10-09, replaces Opus 5 (hidden below).
      // Pricing checked 2026-10-09 on platform.claude.com/docs/en/about-claude/
      // pricing: 4 in / 0.20 cache read / 5 cache write (5m) / 20 out — cheaper
      // than Opus 5 (5 / 0.50 / 6.25 / 25). No long-context tariff.
      //   Live check 2026-10-09: thinking is on when `thinking` is omitted and
      // CANNOT be turned off — {type:'disabled'} is a 400 at every effort
      // ("Use adaptive and output_config.effort"). So no thinkingOffUpTo:
      // subtitle cleanup on this model reasons; pick effort low there. Effort
      // low…max, provider default `medium` — Lex keeps `medium`. Sampling
      // params rejected. Lex never replays thinking blocks (history is sent
      // as text), so "preserved thinking" does not touch it.
      apiModel: 'claude-opus-5-5', provider: 'anthropic', type: 'text', label: 'Opus 5.5',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'medium',
      thinkingAlwaysOn: true,
      knobQuirks: { temperature: false },
    },
    {
      // Hidden 2026-10-09 — superseded by Opus 5.5 (cheaper, newer). Kept in
      // the registry so history, charges and old installs resolve; the server
      // moves any stored choice to Opus 5.5 (public.models.replaced_by).
      hidden: true, replacedBy: 'claude-opus-5-5',
      // Claude Opus 5 — added 2026-08-25. Pricing checked 2026-08-25 on the
      // official pricing page: 5 / 0.50 / 6.25 / 25 — identical to Opus 4.8.
      //
      // ⚠ Thinking is ON BY DEFAULT here, unlike Opus 4.8/4.7 where omitting
      // the `thinking` field meant no thinking at all. Lex omits it for
      // synthetic provider:apiModel:effort ids, so every turn on this model
      // reasons whether or not the UI says so — hence thinkingAlwaysOn, which
      // is what lifts callAnthropicStream's default max_tokens off 1024.
      //   thinking:{type:'disabled'} is accepted only at effort 'high' or
      // below — 400 at xhigh/max. Lex never sends `disabled`, so this is a
      // note for whoever adds a thinking-off knob, not a live constraint.
      apiModel: 'claude-opus-5', provider: 'anthropic', type: 'text', label: 'Opus 5',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'high',
      thinkingAlwaysOn: true,
      // disabled принимается только до 'high' включительно (живой запрос
      // 2026-10-09: xhigh + disabled → 400).
      thinkingOffUpTo: 'high',
      knobQuirks: { temperature: false },
    },
    {
      // Hidden 2026-08-25 — superseded by Opus 5 (same price, same surface).
      // Kept in the registry (not deleted) so historical telemetry rows
      // referencing it stay valid and routing keeps working for anyone whose
      // stored settings still name it.
      hidden: true,
      apiModel: 'claude-opus-4-8', provider: 'anthropic', type: 'text', label: 'Opus 4.8',
      vision: true,
      efforts: ['low', 'medium', 'high', 'max', 'xhigh'],
      defaultEffort: 'low',
      // Opus 4.8 keeps Opus 4.7's request surface: adaptive thinking only,
      // effort low..max (incl. xhigh), and `temperature` deprecated — rejected
      // on every effort level. Verified live 2026-06-22 via the Models API
      // (effort/thinking capabilities identical to 4.7) + a real Messages call
      // (`temperature` → 400 "deprecated for this model"). The two background.js
      // gates that hide/strip temperature key off startsWith('claude-opus'),
      // so they cover 4.8 unchanged.
      knobQuirks: { temperature: false },
    },
    {
      // Hidden 2026-06-22 — superseded by Opus 4.8 (same price, same surface).
      // Kept in the registry (not deleted) so historical telemetry rows
      // referencing it keep valid pricing and the legacy opus-4-7-* named ids
      // still resolve — same convention as the hidden Gemini entries above.
      hidden: true,
      apiModel: 'claude-opus-4-7', provider: 'anthropic', type: 'text', label: 'Opus 4.7',
      vision: true,
      efforts: ['low', 'medium', 'high', 'max', 'xhigh'],
      defaultEffort: 'low',
      knobQuirks: { temperature: false },
      registryEntries: [
        { id: 'opus-4-7-low', fields: { effort: 'low', thinkingSupported: true } },
        { id: 'opus-4-7-low-thinking', fields: { effort: 'low', thinkingSupported: true, thinkingDefault: true } },
        { id: 'opus-4-7-max', fields: { effort: 'max', thinkingSupported: true } },
      ],
    },
    {
      // Hidden 2026-08-25 — superseded by Sonnet 5 (cheaper AND newer). Kept
      // in the registry (not deleted) so historical telemetry rows referencing
      // it stay valid and so the named sonnet-4-6-* ids — including the
      // subtitle-cleanup preset preprocess-sonnet-4-6 — keep resolving.
      hidden: true,
      // 'xhigh' removed 2026-08-25: it arrived with Opus 4.7 and this model
      // never had it (Anthropic's effort docs list low/medium/high/max here).
      // It had been in this row since the model was added — a stored
      // effortByApiModel entry pinning 'xhigh' for Sonnet 4.6 still ships it
      // and still 400s, so re-pick the effort if that ever shows up.
      apiModel: 'claude-sonnet-4-6', provider: 'anthropic', type: 'text', label: 'Sonnet 4.6',
      vision: true,
      efforts: ['low', 'medium', 'high', 'max'],
      defaultEffort: 'low',
      // Sonnet accepts `temperature` only while adaptive thinking is off.
      knobQuirks: { temperature: 'anthropicThinking' },
      registryEntries: [
        { id: 'sonnet-4-6-low', fields: { effort: 'low', thinkingSupported: true } },
        { id: 'sonnet-4-6-low-thinking', fields: { effort: 'low', thinkingSupported: true, thinkingDefault: true } },
        { id: 'sonnet-4-6-max', fields: { effort: 'max', thinkingSupported: true } },
        // Subtitle-cleanup preset. fields:{} — no effort, no thinking;
        // preprocess is a mechanical JSON task (see buildPreprocessRequest).
        { id: 'preprocess-sonnet-4-6', fields: {}, preprocess: true },
      ],
    },
    {
      // Claude Sonnet 5.6 — added 2026-12-29, replaces Sonnet 5.5 (hidden below).
      // Out 2026-12-21, id in Anthropic's /v1/models. Prices in the catalog of
      // the models module (2026-12-22): the same as Sonnet 5.5.
      //   «What's new in Claude Sonnet 5.6» (platform.claude.com, 2026-12-29):
      // thinking CANNOT be turned off — {type:'between_tools'} of Sonnet 5.5 is a
      // 400 here, and Anthropic's advice is adaptive thinking at effort `low`. So
      // no thinkingOffUpTo: subtitle cleanup on this model reasons, as on Opus
      // 5.6. Effort low…max, provider default `medium` — Lex keeps `low`.
      apiModel: 'claude-sonnet-5-6', provider: 'anthropic', type: 'text', label: 'Sonnet 5.6',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'low',
      thinkingAlwaysOn: true,
      knobQuirks: { temperature: false },
    },
    {
      // Hidden 2026-12-29 — superseded by Sonnet 5.6 (same price, newer). Kept
      // for history, charges and old installs; stored choices move to Sonnet 5.6
      // via public.models.replaced_by.
      hidden: true, replacedBy: 'claude-sonnet-5-6',
      // Claude Sonnet 5.5 — added 2026-10-09, replaces Sonnet 5 (hidden below).
      // Pricing checked 2026-10-09 on the pricing page: 2 in / 0.10 cache read /
      // 2.50 cache write (5m) / 10 out — Sonnet 5's price with half the cache
      // read. No long-context tariff.
      //   Live check 2026-10-09: with `thinking` omitted the model may think
      // (effort max → thinking tokens; low → none on an easy turn).
      // {type:'disabled'} is a 400 that names the replacement: thinking off is
      // {type:'between_tools'}, accepted up to effort 'high' (xhigh → 400).
      // Effort low…max, provider default `high`, levels recalibrated from
      // Sonnet 5 — Lex keeps Sonnet 5's `low`. Sampling params: only defaults.
      apiModel: 'claude-sonnet-5-5', provider: 'anthropic', type: 'text', label: 'Sonnet 5.5',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'low',
      thinkingAlwaysOn: true,
      thinkingOffUpTo: 'high',
      thinkingOffType: 'between_tools',
      knobQuirks: { temperature: false },
    },
    {
      // Hidden 2026-10-09 — superseded by Sonnet 5.5 (same price, cheaper cache
      // reads). Kept for history and old installs; stored choices move to
      // Sonnet 5.5 via public.models.replaced_by.
      hidden: true, replacedBy: 'claude-sonnet-5-5',
      // Sonnet 5 — released 2026-06. Full effort range incl. xhigh/max (first
      // Sonnet-tier model with them). Sampling params (temperature/top_p/top_k)
      // are rejected entirely regardless of thinking state — unlike Sonnet 4.6,
      // where temperature works while adaptive thinking is off. Matches Opus
      // 4.7/4.8's request surface, not Sonnet 4.6's.
      // Pricing: $2/$10 per 1M tokens, PERMANENT. This row used to warn that
      // the intro tariff expired 2026-08-31 and to bump the numbers after that
      // date — that is now wrong and the warning is removed. Anthropic's
      // pricing page, checked 2026-08-25: "The $2/$10 … announced at launch as
      // introductory pricing through August 31, 2026, is now the standard
      // price. The previously scheduled increase to $3/$15 … will not occur."
      //
      // ⚠ Thinking is ON when the `thinking` field is omitted — same as Opus 5.
      // Live check 2026-10-09: effort low, no `thinking` field → the response
      // carries a thinking block and usage.output_tokens_details.thinking_tokens
      // > 0; with thinking:{type:'disabled'} → text only, 0 thinking tokens.
      // This row used to lack thinkingAlwaysOn, so chat capped max_tokens at
      // 1024 and subtitle cleanup sent no `thinking` at all believing that
      // meant "off" — one cleanup chunk (2026-09-23) spent all 16 000 output
      // tokens on reasoning and returned nothing. disabled is accepted at every
      // effort, max included (same live check).
      apiModel: 'claude-sonnet-5', provider: 'anthropic', type: 'text', label: 'Sonnet 5',
      vision: true,
      efforts: ['low', 'medium', 'high', 'max', 'xhigh'],
      defaultEffort: 'low',
      thinkingAlwaysOn: true,
      thinkingOffUpTo: 'max',
      knobQuirks: { temperature: false },
    },
    {
      // Claude Haiku 5.5 — added 2026-10-09, successor of Haiku 4.5 (removed
      // from the product 2026-09-07, see below). Pricing checked 2026-10-09 on
      // platform.claude.com/docs/en/about-claude/pricing: two rate cards by
      // prompt length — up to 100 000 tokens 0.10 in / 0.01 cache read / 0.125
      // 5m cache write / 0.50 out; over 100 000 (whole prompt, cache reads and
      // writes included; strict) 0.50 / 0.05 / 0.625 / 2.50. That is the
      // long_* tariff in public.models, threshold 100000.
      //   Live check 2026-10-09: adaptive thinking is on when `thinking` is
      // omitted (the model may still choose not to think on an easy turn);
      // effort low…max, provider default `medium`; disabled accepted up to
      // 'high', 400 at xhigh. Sampling params: only the defaults are accepted
      // (temperature 1) — Lex never sends temperature here. No assistant
      // prefill, no server-side refusal fallback. Image input — yes.
      // Lex default `low`: the cheap, fast slot.
      apiModel: 'claude-haiku-5-5', provider: 'anthropic', type: 'text', label: 'Haiku 5.5',
      vision: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultEffort: 'low',
      thinkingAlwaysOn: true,
      thinkingOffUpTo: 'high',
      knobQuirks: { temperature: false },
    },
    // Claude Haiku 4.5 — УДАЛЕНА ИЗ ПРОДУКТА 2026-09-07 (решение владельца:
    // Anthropic её давно не обновляет). Снята и отсюда, и из серверной
    // public.models тем же коммитом. Единственной ссылкой на неё оставалась
    // модель УДАЛЁННОЙ заготовки действий на сервере — та ссылка снята вместе
    // с моделью. Это единственная модель, которую мы не «скрыли», а удалили:
    // скрытые остаются ради исторической телеметрии и роутинга сохранённых
    // настроек, а здесь владелец потребовал убрать совсем.
    // 2026-10-09: строка цены Haiku 4.5 в public.models получила replaced_by =
    // Haiku 5.5 — выбор, который всё ещё её называет (старые установки,
    // дев-сценарии), сервер отдаёт преемником.

    // ── Hidden text models — compat only, not shown in the bar ──
    {
      apiModel: 'gemini-2.5-flash-lite', provider: 'google', type: 'text', label: '2.5 Flash-Lite',
      vision: true,
      hidden: true,
      registryEntries: [
        { id: 'gemini-2.5-flash-lite', fields: { thinkingSupported: false }, legacy: true },
      ],
    },

    // ── Voice — Realtime / Live ──────────────────────────────────────
    {
      // 2026-07-12: apiModel bumped to realtime-2.1 (id/pricing unchanged —
      // same pattern as the v1.3.1 / v1.5.213 realtime migrations). Live-
      // verified: client_secrets mint accepts the model, session echoes it.
      id: 'gpt-realtime', apiModel: 'gpt-realtime-2.1', provider: 'openai', type: 'voice',
      label: 'gpt-realtime-2.1',
    },
    {
      // 2026-07-12: apiModel bumped to realtime-2.1-mini (id/pricing unchanged).
      id: 'gpt-realtime-mini', apiModel: 'gpt-realtime-2.1-mini', provider: 'openai', type: 'voice',
      label: 'gpt-realtime-2.1-mini',
    },
    {
      // 2026-09-13: gpt-live-1 — OpenAI's second voice transport. The voice is
      // billed by time, and it hands hard thinking to a text model of OpenAI
      // (the "thinking model", picked next to it with its own prompt). None of
      // the realtime knobs apply; voiceTransport:'live' is what the settings
      // window and the voice module branch on. The server derives the same
      // from apiModel (supabase/functions/_shared/voice-limits.ts).
      id: 'gpt-live', apiModel: 'gpt-live-1', provider: 'openai', type: 'voice',
      label: 'gpt-live-1', voiceTransport: 'live',
    },
    {
      // 2026-11-22: gpt-live-1.1 — the second Live model of OpenAI (released
      // 2026-11-19): better pronunciation, a steadier accent and transcription
      // in multilingual conversations. The same Live endpoint and body as
      // gpt-live-1 (a live session created with the server's very body:
      // HTTP 201, a session id and an answer SDP, hung up at once), the same
      // price — $0.05 a minute active, audio_hour 3.00
      // (developers.openai.com/api/docs/models/gpt-live-1.1, checked
      // 2026-11-22). Its own concurrent-session limit at OpenAI, apart from
      // gpt-live-1's. Not a replacement: gpt-live-1 stays as it is.
      id: 'gpt-live-1.1', apiModel: 'gpt-live-1.1', provider: 'openai', type: 'voice',
      label: 'gpt-live-1.1', voiceTransport: 'live',
    },
    {
      // Gemini 3.8 Live — the default voice of Lex since 2026-11-14 (Gennady:
      // "поставь этот Gemini 3.8"), replaces 3.1 Flash Live (hidden below).
      // aistudio.google.com/docs/pricing, checked 2026-11-14: one table for
      // 3.8 Live, 3.8 Live Extended Thinking and 3.1 Flash Live — input text
      // 0.75 / audio 3.00 / image 1.00, output text 4.50 (thinking included) /
      // audio 12.00 per 1M tokens; the price lives in public.models only.
      // Input 131 072 tokens, output 65 536.
      //   Live check 2026-11-14 (dev-tools/probe-gemini-live-voice.ts — the
      // very setup the server seals into the key, the device's own socket):
      // takes everything Lex sends 3.1 except the thinking depth. thinkingLevel
      // at any level and thinkingBudget close the socket with 1007 ("Thinking
      // level is not supported for this model"): its reasoning is built in and
      // always on (Google's migration notes say the same; configurable depth
      // is the separate gemini-3.8-live-extended-thinking). Usage comes in the
      // same fields plus thoughtsTokenCount (30–300 a turn), billed as text
      // output. The prior conversation goes in as for 3.1: role turns after the
      // setup, with historyConfig — without it the model answers it aloud.
      id: 'gemini-3.8-live', apiModel: 'gemini-3.8-live',
      provider: 'google', type: 'voice', label: 'G3.8 ♪ (Gemini 3.8)',
    },
    {
      // Gemini 4 Live — the default voice of Lex since 2026-12-08 (task «Голос
      // Lex: мгновенный старт на Gemini 4 Live»); 3.8 Live stays in the list,
      // only the iPhone's sheet leaves it out. aistudio.google.com/docs/pricing,
      // checked 2026-12-08: the same table as 3.8 Live (text 0.75 / 4.50, audio
      // 3.00 / 12.00, image 1.00 per 1M tokens). Input 131 072, output 65 536.
      //   Thinking: always MINIMAL (_shared/gemini-live-setup.ts) — fast answers
      // and ordinary (blocking) function calls; LOW and up think in the
      // background and allow only NON_BLOCKING functions, so the depth knob does
      // not reach it. Live check 2026-12-08 (probe-gemini-live-voice.ts, three
      // runs each): setup 0.9–1.8 s, first answer sound 1.87–1.98 s after the
      // end of the phrase (3.8 Live: 1.78–1.88 s) — 1.5 s of it is the silence
      // the hearing waits for. Same history rule as 3.8 (historyConfig).
      id: 'gemini-4-live', apiModel: 'gemini-4-live',
      provider: 'google', type: 'voice', label: 'G4 ♪ (Gemini 4 Live)',
      voiceDefault: true,
    },
    {
      // Gemini Live Duplex 1 — the full-duplex voice of Google (2026-12-19, Gennady: «Давай попытаемся её внедрить»):
      // it listens and speaks at once, says «угу» while he speaks and does not take every pause as the end of his phrase.
      // Another protocol — the Live Interactions API — so it goes through the server always, where one bridge
      // (supabase/functions/_shared/duplex-live.ts) turns it into the frames the devices know; the devices do not change.
      // aistudio.google.com/docs/pricing, checked 2026-12-19: $0.09 a minute of connected time (silence too) plus its
      // thinking at text 1.50 / 7.50 per 1M tokens; public.models carries the time as audio input at $60 per 1M
      // (25 tokens a second, migration duplex_live_voice.sql). Optimized for English; Russian was understood and answered
      // well on the probe (dev-tools/duplex-probe.mjs). Not here: push-to-talk proper (zeros between presses), typed text
      // mid-call, a barge-in event.
      id: 'gemini-live-duplex-1', apiModel: 'gemini-live-duplex-1',
      provider: 'google', type: 'voice', label: 'Duplex ♪ (Gemini Live Duplex 1)',
    },
    {
      // Gemini 3.8 Live Extended Thinking — the second Google voice since
      // 2026-11-14 (Gennady: "подключить 3.8 Live Extended Thinking"); the
      // default stays 3.8 Live. Same price table as 3.8 Live (aistudio.google.com
      // /docs/pricing, 2026-11-14); input 131 072, output 65 536 tokens.
      //   It thinks in the background: while it thinks it says short fillers
      // aloud ("let me check that"), so one answer comes in several pieces of
      // speech. Live check 2026-11-14 (dev-tools/probe-gemini-live-voice.ts):
      // every piece ends with turnComplete and its own usage frame (a separate
      // generation that re-reads the whole conversation); a filler carries
      // serverContent.interactionStatus IN_PROGRESS, the end of the whole
      // answer — IDLE. Lex closes the pair of lines and bills it at IDLE, the
      // usage of all the pieces summed (voice/gemini-live.js, GeminiTurns.swift,
      // voice-talk). The thinking depth is required (low/medium/high; no depth
      // or minimal closes the socket with 1007) — the server always sends one,
      // minimal and anything unknown as low (_shared/gemini-live-setup.ts).
      id: 'gemini-3.8-live-extended-thinking', apiModel: 'gemini-3.8-live-extended-thinking',
      provider: 'google', type: 'voice', label: 'G3.8 ET ♪ (Gemini 3.8 Extended Thinking)',
    },
    {
      // Hidden 2026-11-14 — superseded by 3.8 Live. Kept so old calls, charges
      // and saved choices that still name it resolve; whoever had it is moved
      // to 3.8 Live (migration gemini38_live_voice.sql; the extension's own
      // cells — migrateReplacedModelCells in background.js).
      hidden: true, replacedBy: 'gemini-3.8-live',
      id: 'gemini-3.1-flash-live-preview', apiModel: 'gemini-3.1-flash-live-preview',
      provider: 'google', type: 'voice', label: 'G3.1 ♪ (Gemini 3.1)',
    },
    {
      id: 'gemini-live-2.5-flash-native-audio',
      apiModel: 'gemini-2.5-flash-native-audio-preview-09-2025',
      provider: 'google', type: 'voice', label: 'G2.5 ♪ (Gemini 2.5)',
    },

    // ── ASR — caption-transcription fallback (billed per audio-hour) ──
    // Prices are the PROVIDER's list price (raw). The balance is debited
    // raw × server_config.price_multiplier, and the pill shows the marked-up
    // figure the proxy returns; these entries are the local fallback for when
    // that header is absent, plus the price source for old telemetry rows.
    {
      // Primary since v1.100.0. Nova-3 Monolingual, PRE-RECORDED, Pay As You Go
      // = $0.0043/min → $0.258/audio-hour, PLUS speaker diarization $0.0020/min
      // → $0.12/audio-hour, which Lex requests (deepgram.com/pricing,
      // 2026-08-06). $0.378 total.
      //   The $0.0077/min that used to sit here is Deepgram's STREAMING rate —
      // Lex calls the batch endpoint, so it never applied and this fallback was
      // ~80% too high.
      //   Authoritative prices are the public.models rows (`deepgram:nova-3` +
      // `deepgram:addon-diarize`), summed server-side per the switches actually
      // enabled in server_config.deepgram_asr. This number is only the fallback
      // for when the X-Lex-Billed-Cost-Usd header is missing; flipping a switch
      // server-side moves the real price and leaves this one behind.
      //   Multilingual is a different tier ($0.0092/min) — the proxy derives the
      // price row from the configured model+language, so the two can't drift.
      id: 'nova-3', apiModel: 'nova-3', provider: 'deepgram', type: 'asr',
      label: 'Deepgram nova-3',
    },

    // ── ASR — voice dictation (mic → text into the chat box). Not a
    // video-audio recognizer — separate from Deepgram above. Billed
    // per audio-hour via computeAsrCost, from OpenAI's published
    // per-minute estimates ($0.0045/min gpt-transcribe, $0.003/min mini,
    // $0.006/min full).
    //
    // gpt-transcribe is the dictation default since 2026-09-07. It goes out
    // over v1/audio/transcriptions with the SERVER key, and that key's project
    // does have the model — checked through the real dictation path, not
    // assumed. (A personal key from another project answers model_not_found
    // for it, which is what made the first reading of this look like "no
    // access": access is per project, and the client never uses that key.)
    {
      id: 'gpt-transcribe', apiModel: 'gpt-transcribe',
      provider: 'openai', type: 'asr', label: 'GPT Transcribe',
    },
    {
      // Умолчание диктовки — обычная распознавалка Microsoft, та же, что у Scribe на Маке:
      // слова встают после «стоп», с заглавными и запятыми (решение Геннадия 29.12.2026:
      // слов до «стоп» не видно с 14.12, а живая ниже теряла знаки препинания). Здесь
      // только имя для запасного выбора: путь, частоту и ручки знает каталог
      // распознавалок (строка microsoft:MAI-Transcribe-2).
      id: 'MAI-Transcribe-2', apiModel: 'MAI-Transcribe-2',
      provider: 'microsoft', type: 'asr', label: 'MAI Transcribe 2',
      // Умолчание диктовки: имя, когда настройка его не называет или называет
      // распознавалку, которой в каталоге (строки базы) больше нет.
      dictationDefault: true,
    },
    {
      // Живая распознавалка Microsoft: слова идут по ходу речи. Была умолчанием
      // диктовки с 2026-11-23 до 2026-12-29.
      id: 'MAI-Transcribe-2-Streaming', apiModel: 'MAI-Transcribe-2-Streaming',
      provider: 'microsoft', type: 'asr', label: 'MAI Transcribe 2 Streaming',
    },
    {
      // Живая диктовка. Единственная распознавалка здесь, которая НЕ живёт на
      // v1/audio/transcriptions: она отвечает туда «Invalid URL» (замерено
      // 2026-09-09) и работает только сессией `type:'transcription'` в
      // Realtime. Поэтому её звук едет не файлом после кнопки, а потоком во
      // время речи, через свою серверную функцию `dictation-live`.
      //
      // ЦЕНА СЧИТАЕТСЯ ОТ ДРУГОГО. У остальных строк здесь audio_hour умножается
      // на длину ЗАПИСИ; у этой — на длину ЖИВОЙ СЕССИИ, то есть на время, что
      // соединение с провайдером было открыто, включая паузы и молчание. Само
      // число выведено из прайса ($0.017/мин × 60 = $1.02/час, «Realtime audio
      // duration», сверено 2026-09-09) — единица у OpenAI минута, у нас час,
      // как у всей колонки. Авторитет всё равно у строки public.models, эта —
      // запасная.
      id: 'gpt-live-transcribe', apiModel: 'gpt-live-transcribe',
      provider: 'openai', type: 'asr', label: 'GPT Live Transcribe',
      // Что она живая и слушает на 24000 Гц (ниже провайдер отвечает «Expected
      // a value >= 24000», замерено 2026-09-09), знает строка базы
      // (public.models.dictation, sample_rate_hz) — её читают приложения.
    },
    {
      id: 'gpt-4o-mini-transcribe', apiModel: 'gpt-4o-mini-transcribe',
      provider: 'openai', type: 'asr', label: 'GPT-4o mini Transcribe',
      // В списке диктовки этой модели нет (решение владельца 2026-09-07; у её
      // строки в базе пуста колонка dictation). Запись остаётся ради цены —
      // ею считаются уже сделанные вызовы и расшифровка видео без субтитров,
      // которая по-прежнему ходит на неё.
    },
    {
      id: 'gpt-4o-transcribe', apiModel: 'gpt-4o-transcribe',
      provider: 'openai', type: 'asr', label: 'GPT-4o Transcribe',
      // Тоже не в списке диктовки — см. соседнюю запись.
    },
    {
      // Распознавалка Google. Единственная здесь, у которой ЕДИНИЦА УЧЁТА не
      // час звука, а ТОКЕН, — поэтому у неё нет `audioHour` и есть две
      // токеновые ставки. Час звука вывести можно ($2 × 25 ток/с × 3600 / 1e6
      // = $0.18/ч на вход плюс выходной текст), но записывать сюда выведенное
      // число значило бы завести третью цену, которая разойдётся с первыми
      // двумя, как только Google поменяет любую из них. Считает всё равно
      // сервер по строке public.models — здесь запасные числа на случай, когда
      // строку прочитать не удалось.
      //
      // Живёт НЕ на v1/audio/transcriptions: своих настроек расшифровки тот
      // путь у неё не принимает вовсе («Unknown name "transcriptionConfig"»,
      // замерено 2026-09-09). Её дом — Interactions API, и туда её ведёт
      // сервер; звук по-прежнему уезжает одним файлом после кнопки.
      id: 'gemini-3.5-transcribe', apiModel: 'gemini-3.5-transcribe',
      provider: 'google', type: 'asr', label: 'Gemini 3.5 Transcribe',
    },
    {
      // Живая распознавалка Google. Живёт сессией BidiGenerateContent на
      // generativelanguage.googleapis.com — тот же дом, что у голосового
      // разговора Google, но своя модель и своя форма настройки. Ключ едет в
      // адресе, а не заголовком.
      //
      // РАСХОД ЭТА МОДЕЛЬ НЕ ПРИСЫЛАЕТ ВОВСЕ — ни секунд, ни токенов, ни в
      // одном кадре сессии (проверено тремя сессиями по 68 секунд, включая
      // ожидание закрытия сервером, 2026-09-10). Поэтому единственная во всём
      // реестре, у кого цена СЧИТАЕТСЯ НАМИ, а не берётся у поставщика: сервер
      // переводит секунды речи и знаки расшифровки в токены по коэффициентам
      // из таблицы моделей и умножает на ставки. Что число приблизительное, окну
      // настроек говорит сама строка цены: вычисляемая колонка `price_estimated`
      // (нет часовой ставки, есть коэффициенты), её отдаёт каталог распознавалок.
      //
      // Цены на 2026-09-10: $3.50 за миллион входных токенов, $21.00 за
      // миллион выходных. Здесь они запасные, авторитет у строки public.models.
      id: 'gemini-3.5-transcribe-live', apiModel: 'gemini-3.5-transcribe-live',
      provider: 'google', type: 'asr', label: 'Gemini 3.5 Transcribe Live',
    },
  ];

  // ── Derivation ─────────────────────────────────────────────────────
  // Each builder reproduces a table the old code declared by hand. The
  // shapes are byte-identical to the originals (verified by the
  // equivalence test) so every existing consumer keeps working.

  function modelId(m) { return m.id || m.apiModel; }

  // background.js MODEL_REGISTRY: legacy named ids → entry. Text models
  // contribute their registryEntries; voice models contribute one entry
  // keyed by id; asr models are not part of MODEL_REGISTRY.
  function buildModelRegistry() {
    const reg = {};
    for (const m of LEX_MODELS) {
      if (m.type === 'voice') {
        reg[modelId(m)] = { provider: m.provider, apiModel: m.apiModel, kind: 'voice' };
      } else if (m.type === 'text') {
        for (const e of (m.registryEntries || [])) {
          reg[e.id] = Object.assign({ provider: m.provider, apiModel: m.apiModel }, e.fields || {});
        }
      }
    }
    return reg;
  }

  // shared.js PROVIDER_API_MODELS: provider → ordered list of bar apiModels.
  function buildProviderApiModels() {
    const out = { openai: [], google: [], anthropic: [] };
    for (const m of LEX_MODELS) {
      if (m.type === 'text' && !m.hidden && out[m.provider]) out[m.provider].push(m.apiModel);
    }
    return out;
  }

  // shared.js API_MODEL_LABEL: apiModel → UI label (bar text models only).
  function buildApiModelLabel() {
    const out = {};
    for (const m of LEX_MODELS) {
      if (m.type === 'text' && !m.hidden && m.label) out[m.apiModel] = m.label;
    }
    return out;
  }

  // shared.js EFFORT_SUPPORT: apiModel → accepted effort values.
  function buildEffortSupport() {
    const out = {};
    for (const m of LEX_MODELS) {
      if (m.type === 'text' && m.efforts) out[m.apiModel] = m.efforts;
    }
    return out;
  }

  // shared.js DEFAULT_EFFORT: apiModel → default effort.
  function buildDefaultEffort() {
    const out = {};
    for (const m of LEX_MODELS) {
      if (m.type === 'text' && m.defaultEffort != null) out[m.apiModel] = m.defaultEffort;
    }
    return out;
  }

  // shared.js VOICE_MODEL_API: voice id → apiModel.
  function buildVoiceModelApi() {
    const out = {};
    for (const m of LEX_MODELS) {
      if (m.type === 'voice') out[modelId(m)] = m.apiModel;
    }
    return out;
  }

  // shared.js VOICE_MODEL_PROVIDER: voice id → provider.
  function buildVoiceModelProvider() {
    const out = {};
    for (const m of LEX_MODELS) {
      if (m.type === 'voice') out[modelId(m)] = m.provider;
    }
    return out;
  }

  // Список распознавалок диктовки, путь каждой (живая или файловая) и частота
  // звука живых — в базе, строками таблицы моделей (колонки dictation,
  // sample_rate_hz, dictation_fields). Их читает каталог распознавалок
  // (lex-dictation-catalog.js) на всех браузерных поверхностях, айфон — свой
  // двойник (DictationCatalog.swift). Раньше этот список жил здесь и в зеркале
  // айфона, и шестая распознавалка требовала правки всех клиентов; теперь —
  // правки сервера и строки в базе. Здесь остаётся только умолчание.

  // dictation.js default transcription model — the asr entry flagged
  // dictationDefault. Centralizes the model identity so dictation.js
  // carries no hardcoded model string.
  // The default voice model — the one visible voice entry with voiceDefault.
  // None or two is a registry error, and it fails loudly at load: a silent
  // pick would talk to people with a model nobody chose.
  function buildDefaultVoiceModel() {
    const list = LEX_MODELS.filter((m) => m.type === 'voice' && m.voiceDefault);
    if (list.length !== 1 || list[0].hidden) {
      throw new Error('model-registry: exactly one visible voice model must have voiceDefault, found ' + list.length);
    }
    return modelId(list[0]);
  }

  // A replaced voice model id → the id of its visible successor (replacedBy
  // along the chain), or null when the id is not replaced. Voice entries are
  // keyed by their id (modelId), not by apiModel as text ones are.
  function voiceSuccessorId(id) {
    const byId = (x) => LEX_MODELS.find((m) => m.type === 'voice' && modelId(m) === x);
    let m = byId(id);
    if (!m || !m.replacedBy) return null;
    for (let i = 0; i < 8 && m && m.replacedBy; i++) m = byId(m.replacedBy);
    return m && !m.hidden ? modelId(m) : null;
  }

  function buildDefaultDictationModel() {
    for (const m of LEX_MODELS) {
      if (m.type === 'asr' && m.dictationDefault) return m.apiModel;
    }
    return null;
  }

  // ── Микрофон диктовки: ОДИН набор чисел на все поверхности ───────────────
  //
  // Эти четыре значения раньше стояли отдельными копиями в каждом куске кода,
  // который умеет записывать звук, — и копии разошлись: расширение обрывало
  // запись на минуте, страница не обрывала никогда; порог «слишком коротко»
  // был 300 мс в расширении, 350 на странице и 300 на айфоне; язык при пустой
  // настройке был 'en' в двух местах и «не отправлять вовсе» на айфоне.
  // Человек при этом видит ОДИН микрофон, и вести себя он обязан одинаково.
  //
  // Здесь их дом. Этот файл грузится и content-скриптами расширения
  // (manifest.json), и страницей (webchat/index.html) — то есть расширение,
  // веб и оболочка macOS читают буквально одни и те же числа. У айфона
  // физически другой язык, и там стоит зеркало (ios/Lex/Lex/Config.swift),
  // за расхождением которого следит dev-tools/check-dictation-parity-ios.mjs.
  //
  // Формат записи (webm у браузеров, m4a у айфона) сюда НЕ входит: он
  // определяется тем, что умеет записывать сама платформа, и общим быть не
  // может.
  const DICTATION_CAPTURE = {
    // Ниже этого — считаем промахом по кнопке и молча не расшифровываем.
    minDurationMs: 300,
    // Тот же промах, но по размеру: пустой контейнер без звука.
    minBlobBytes: 1000,
    // Потолок файловой записи — ЗАПАСНОЙ: настоящий приходит с сервера, из
    // строки распознавалки (public.models.dictation_max_sec, каталог
    // распознавалок). Это число — только когда строка его не называет.
    // Дошла до потолка — микрофон выключается сам и говорит почему. 30 минут
    // (решение Геннадия 13.11.2026; раньше была минута).
    maxDurationMs: 1800000,
    // Потолка ЖИВОЙ диктовки здесь нет, и это не пропуск: его ставит сервер
    // (server_config.dictation_live_max_sec), он же закрывает сессию, упёршись в
    // него, и сообщает число приложению в кадре «готов». Число на клиенте было
    // бы вторым, и поднять потолок стало бы нельзя без выкладки всех четырёх
    // поверхностей. У обычной диктовки число тоже серверное — колонка строки
    // распознавалки, а выше только запасное.
    // Пульс «на связи» живой диктовки: отдельный короткий кадр раз в 3 с. Сервер
    // закрывает сессию, если пульса не было 10 с; звук пульсом не считается.
    // Схема и числа те же, что у голосового разговора.
    livePresenceBeatMs: 3000,
  };

  // Какие поля распознавалка ПРИНИМАЕТ — тоже строка базы
  // (public.models.dictation_fields), а не карта здесь: окно настроек прячет
  // ручки, которых у выбранной модели нет, по каталогу распознавалок
  // (lex-dictation-catalog.js, fields). Что замерено у каждой из пяти и
  // почему — рядом с серверным перечнем (supabase/functions/_shared/
  // dictation-fields.ts); совпадение строк базы с ним стережёт
  // dev-tools/check-dictation-fields-parity.mjs.

  // Список кодов языка, из которого выбирают язык диктовки и язык расшифровки
  // звука видео. Один список, чтобы «en» в одном месте не соседствовал с «en-US»
  // в другом: провайдер коды с регионом отвергает (400).
  const DICTATION_LANGUAGES = ['en', 'ru', 'es', 'de', 'fr', 'it', 'pt', 'zh', 'ja', 'ko'];

  // Насколько живая распознавалка копит звук, прежде чем показать кусок. Чем
  // выше — тем позже появляется текст и тем он точнее. Пять ступеней и их
  // имена задаёт провайдер, поэтому список именно такой и переводу не
  // подлежит; пустое значение означает «не отправлять поле» и оставляет
  // выбор провайдеру.
  const DICTATION_DELAYS = ['minimal', 'low', 'medium', 'high', 'xhigh'];

  // Дословно или причёсанно. Дословный режим оставляет речь как она есть —
  // слова-паразиты, повторы, оборванные слова, ошибки говорящего; причёсанный
  // всё это убирает и правит грамматику. Имена значений задаёт провайдер,
  // поэтому переводу они не подлежат; подписи к ним — в i18n.
  const DICTATION_MODES = ['verbatim', 'smart'];
  const DICTATION_MODE_DEFAULT = 'verbatim';

  // Как живой текст появляется в поле ввода. `streaming` — сразу по ходу речи,
  // слова могут переписываться, пока фраза не договорена; `settled` — только
  // законченными кусками, ничего не дёргается. Значения наши, а не
  // провайдерские: распознавалка присылает и промежуточные догадки, и
  // законченные куски всегда, а решает, что из этого доходит до человека,
  // сервер — приложение ничего не прячет само.
  const DICTATION_LIVE_TEXT = ['streaming', 'settled'];
  const DICTATION_LIVE_TEXT_DEFAULT = 'streaming';

  // Метки времени в тексте у Microsoft: нет, у каждого отрезка, у каждого
  // слова. Значения — те, что понимает сервер (dictation-fields.ts,
  // DICTATION_TIME_MARKS), подписи — словарь.
  const DICTATION_TIME_MARKS = ['none', 'segment', 'word'];
  const DICTATION_TIME_MARKS_DEFAULT = 'none';

  // ── Что с чем нельзя включать вместе ─────────────────────────────────────
  //
  // У Google часть настроек взаимно исключается, и это не наше предпочтение, а
  // отказ сервера: он отвечает 400 и расшифровки не будет вовсе. Замерено
  // живыми запросами 2026-09-09, все четыре случая:
  //   • «Точные слова» × «Отметки времени» → «custom_vocabulary is
  //     incompatible with timestamps»;
  //   • «Точные слова» × «Разделение говорящих» → «... incompatible with
  //     diarization»;
  //   • причёсанный режим × «Отметки времени» → поля в этом режиме не
  //     существует;
  //   • причёсанный режим × «Разделение говорящих» → то же.
  //
  // Победитель всегда один и тот же, и выбран он не жребием: «Точные слова» —
  // единственная из трёх настроек, которая на диктовку в поле ввода реально
  // влияет (имена и термины), а отметки времени и разделение говорящих
  // приезжают отдельными пометками рядом с текстом, и в поле ввода из них не
  // попадает ничего. Поэтому гаснут они, а не словарь.
  //
  // Здесь правило нужно только ОКНУ настроек — погасить ручку. Что уедет в
  // запрос, решает сервер тем же правилом (dictation-fields.ts, marksAllowed):
  // погашенная ручка хранимого значения не стирает, и сохранённая галочка
  // приезжает на сервер, а до провайдера не доходит.
  // Правило не привязано к модели, как и на сервере (marksAllowed): у какой
  // распознавалки есть отметки времени и разделение говорящих, решает каталог
  // (строка базы), и у остальных эти ручки и так спрятаны.
  const DICTATION_CONFLICTS = [
    { off: ['timestamps', 'diarization'], when: (v) => !!v.keywords,       reason: 'knob.inert.dictationVocab' },
    { off: ['timestamps', 'diarization'], when: (v) => v.mode === 'smart', reason: 'knob.inert.dictationSmart' },
  ];

  // Кто из ручек сейчас погашен и почему. Вход — сырые значения ручек
  // (`keywords` строкой или списком, `mode`, `timestamps`, `diarization`);
  // выход — { имяРучки: ключ-причина } только для погашенных.
  function dictationInertKnobs(values) {
    const v = values || {};
    const out = {};
    for (const rule of DICTATION_CONFLICTS) {
      if (!rule.when(v)) continue;
      for (const name of rule.off) if (!out[name]) out[name] = rule.reason;
    }
    return out;
  }

  // Живая ли распознавалка и на какой частоте она слушает — тоже строка базы
  // (public.models.dictation, sample_rate_hz), её отвечает каталог
  // распознавалок (isLive, sampleRate). Раньше число 24000 и признак «живая»
  // стояли здесь и зеркалом на айфоне.

  // ── Что уедет в запрос — решает СЕРВЕР ──────────────────────────────────
  //
  // Набор полей для распознавалки больше не собирается здесь: приложения шлют
  // значения ручек как есть (LexSettingsCells.dictationKnobs), а какие поля
  // модель принимает, умолчания и отсев несовместимого делает одно место на
  // сервере — supabase/functions/_shared/dictation-fields.ts. Правило
  // DICTATION_CONFLICTS выше осталось ради окна настроек: оно гасит
  // несовместимые ручки тем же правилом, каким их отсеивает сервер.

  // background.js text-API-routing Sets. Deliberately NOT filtered by
  // `hidden` — hidden only controls bar visibility (see textModelOptionsHtml /
  // providerApiModels / apiModelLabel below, which DO filter it). Routing
  // must keep working for anyone already on a hidden model (incl. via the
  // synthetic provider:apiModel:effort id the bar persists to storage), or
  // their next turn silently falls through to the legacy Chat Completions
  // path. Found+fixed 2026-07-12 during the 5.6 migration.
  function buildTextApiModelSet(provider) {
    const ids = [];
    for (const m of LEX_MODELS) {
      if (m.type === 'text' && m.provider === provider) ids.push(m.apiModel);
    }
    return new Set(ids);
  }

  // background.js USES_GOOGLE_INTERACTIONS: legacy Gemini word-click ids.
  function buildGoogleInteractions() {
    const ids = [];
    for (const m of LEX_MODELS) {
      for (const e of (m.registryEntries || [])) {
        if (e.googleInteractions) ids.push(e.id);
      }
    }
    return new Set(ids);
  }

  // ── UI <select> rendering ──────────────────────────────────────────
  // Markup builders for the model dropdowns. String-only (no DOM) so the
  // file stays valid in the service worker; content.js interpolates the
  // result into its panel templates.

  const PROVIDER_GROUP_LABEL = { openai: 'ChatGPT', google: 'Gemini', anthropic: 'Claude' };

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // <optgroup>/<option> markup for the text-model <select>. Option value
  // is the synthetic `provider:apiModel` id the model bars expect. Hidden
  // models are skipped; order follows LEX_MODELS within each provider.
  function textModelOptionsHtml() {
    let html = '';
    for (const provider of ['openai', 'google', 'anthropic']) {
      const opts = LEX_MODELS.filter(
        (m) => m.type === 'text' && !m.hidden && m.provider === provider,
      );
      if (!opts.length) continue;
      html += '<optgroup label="' + esc(PROVIDER_GROUP_LABEL[provider] || provider) + '">';
      for (const m of opts) {
        html += '<option value="' + esc(provider + ':' + m.apiModel) + '">'
          + esc(m.label) + '</option>';
      }
      html += '</optgroup>';
    }
    return html;
  }

  // Надпись выбранной модели на кнопке выбора модели: «5.6 Terra · medium».
  // Ступень пишется ВСЕГДА, включая «none» (решение владельца 2026-09-20):
  // «не размышлять» — такой же выбор, как остальные, и по надписи без ступени
  // нельзя было отличить «выбрано none» от «ступени у модели нет вовсе».
  // Пишется тем же словом, что стоит пунктом в меню ступеней, чтобы надпись и
  // меню читались одинаково. Одна на все такие кнопки (Text models, Subtitle
  // cleanup, Action modes), чтобы надписи не разъехались.
  // The level a model takes when it replaces another in a choice (Gennady 31.12.2026: «не сбрасывается, а остаётся тот,
  // который был»): the level that stood; a model without it — its nearest one below, else its lowest. No level stood —
  // the model's own first level.
  const LEVEL_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  function levelFor(apiModel, stood) {
    const has = global.LexModelRegistry.effortSupport[apiModel] || [];
    if (!has.length) return 'none';
    if (has.includes(stood)) return stood;
    const at = LEVEL_ORDER.indexOf(stood);
    if (at < 0) return global.LexModelRegistry.defaultEffort[apiModel] || has[0];
    return has.filter((l) => LEVEL_ORDER.indexOf(l) <= at).pop() || has[0];
  }

  function modelEffortLabel(apiModel, effort) {
    const label = labelForModel(apiModel);
    return effort ? label + ' · ' + effort : label;
  }

  // <option> markup for the voice-model <select> (flat, no optgroup).
  function voiceModelOptionsHtml() {
    let html = '';
    for (const m of LEX_MODELS) {
      if (m.type !== 'voice' || m.hidden) continue;
      html += '<option value="' + esc(modelId(m)) + '">' + esc(m.label) + '</option>';
    }
    return html;
  }

  // ── Knob capability ────────────────────────────────────────────────
  // Which settings-knobs a model accepts. Empirically verified (1.4.1
  // audit). Replaces the hand-coded switch in shared.js knobSupports and
  // the inline VOICE_KNOB_AVAILABILITY matrix.

  // Per-provider baseline for the five text knobs. Per-model deviations
  // live in a model's knobQuirks field. Rule values:
  //   true / false        — always / never supported
  //   'openaiReasoning'   — temperature ok only when reasoning is off
  //                         (effort none / minimal / empty)
  //   'anthropicThinking' — temperature ok only when adaptive thinking is off
  // google.temperature / google.seed ВЫКЛЮЧЕНЫ базой (решение владельца
  // 2026-09-07). Причина — прямое предписание Google для всего семейства
  // Gemini 3.x: «Remove these parameters from all requests» про temperature /
  // top_p / top_k («no longer recommended for all Gemini 3.x models»,
  // ai.google.dev, сверено 2026-09-07) — модели настроены на свои значения по
  // умолчанию, и подкрутка их только портит. Про `seed` Google не пишет ни
  // да, ни нет, поэтому он гасится вместе с ними: ручка сугубо отладочная, а
  // 400 на непонятый параметр в основном чате стоит дороже неё.
  //   Гасится ЗДЕСЬ, одной строкой на поставщика, а не knobQuirks'ами на
  // каждой модели: в реестре все Google-модели — 3.x (плюс скрытая 2.5), и три
  // одинаковых копии одного правила разъехались бы на первой же новой модели
  // (ровно это и случилось: у 3.7 Flash ручки были погашены, у 3.5 Flash-Lite
  // и 3.1 Pro — нет). Появится Gemini, который sampling принимает, — ему
  // knobQuirks с `true`, база остаётся строгой.
  const PROVIDER_TEXT_KNOBS = {
    openai:    { temperature: 'openaiReasoning', maxTokens: true, seed: false, verbosity: true,  serviceTier: true  },
    google:    { temperature: false,             maxTokens: true, seed: false, verbosity: false, serviceTier: false },
    anthropic: { temperature: true,              maxTokens: true, seed: false, verbosity: false, serviceTier: false },
  };

  const MODELS_BY_API = {};
  for (const m of LEX_MODELS) MODELS_BY_API[m.apiModel] = m;

  const builtModelRegistry = buildModelRegistry();

  // Resolve a modelId — synthetic `provider:apiModel:effort` or a legacy
  // named id — into { provider, apiModel, effort, thinkingActive }.
  // Returns null when it matches neither form.
  function resolveModelFacts(modelId) {
    if (!modelId || typeof modelId !== 'string') return null;
    const parts = modelId.split(':');
    if (parts.length === 3 && ['openai', 'google', 'anthropic'].includes(parts[0]) && parts[1]) {
      return { provider: parts[0], apiModel: parts[1], effort: parts[2] || null, thinkingActive: false };
    }
    const entry = builtModelRegistry[modelId];
    if (entry) {
      return {
        provider: entry.provider,
        apiModel: entry.apiModel,
        effort: entry.effort != null ? entry.effort : null,
        thinkingActive: !!entry.thinkingDefault,
      };
    }
    return null;
  }

  // Каждая текстовая модель обязана объявить `vision` явно. Не забыл — значит
  // решил. Проверка стоит на загрузке модуля и БРОСАЕТ: реестр — статические
  // данные, так что упасть она может только у того, кто прямо сейчас добавляет
  // модель, и упадёт сразу, на первом же перезапуске расширения. Мягкий
  // console.warn тут не годится — он потонул бы в логе, а человек получил бы
  // навсегда недоступный пункт «прикрепить файл» без единого следа почему.
  function assertVisionDeclared(models) {
    const missing = models
      .filter((m) => m.type === 'text' && typeof m.vision !== 'boolean')
      .map((m) => m.apiModel);
    if (missing.length) {
      throw new Error('[LexModelRegistry] у текстовых моделей не объявлено поле vision: '
        + missing.join(', ') + '. Проставь true/false явно — умолчания нет по замыслу.');
    }
  }
  assertVisionDeclared(LEX_MODELS);

  // Умеет ли выбранная модель читать картинку. modelId — синтетический
  // `provider:apiModel:effort` или легаси-имя; неизвестный id → false
  // (прикладывать картинку в неизвестность нельзя).
  function visionSupported(modelId) {
    const facts = resolveModelFacts(modelId);
    if (!facts) return false;
    const model = MODELS_BY_API[facts.apiModel];
    return !!(model && model.vision);
  }

  // ── Очистка субтитров: перечень ВЫВОДИТСЯ, а не перечисляется ──────
  // Решение владельца 2026-08-25: отдельного списка моделей очистки не
  // существует. Кнопки — это те же ВИДИМЫЕ текстовые модели реестра, каждая на
  // своей самой дешёвой ступени размышления. Обновили состав реестра — бар
  // очистки обновился сам, второго места с перечнем моделей в проекте нет.
  //
  // До этого перечень жил в `content.js` массивом `PREPROCESS_MODELS`, а
  // умолчание — константой в ДВУХ файлах. Шапка этого файла при этом обещала
  // «no other file needs editing», и для бара очистки это была неправда: новая
  // модель появлялась в чате и не появлялась в очистке, а скрытая оставалась в
  // очистке навсегда.

  // Ступени от самой дешёвой к самой дорогой. Порядок именно ЦЕНЫ, а не тот, в
  // котором ступени перечислены у модели: в `efforts` они кое-где идут
  // 'max','xhigh' (исторический порядок добавления), и «взять первую из
  // массива» выбрало бы самую дорогую.
  const EFFORT_COST_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

  function cheapestEffort(m) {
    const have = m.efforts || [];
    for (const e of EFFORT_COST_ORDER) if (have.includes(e)) return e;
    return null;
  }

  // Кнопки бара очистки: [{ id, label, provider, apiModel, effort }].
  // id — обычный синтетический `provider:apiModel:effort`, тот же вид, что у
  // выбора модели в чате, поэтому его понимает resolveModelEntry и ничего
  // особенного для очистки резолвить не нужно.
  function preprocessModelOptions() {
    const out = [];
    for (const m of LEX_MODELS) {
      if (m.type !== 'text' || m.hidden) continue;
      const effort = cheapestEffort(m);
      out.push({
        id: m.provider + ':' + m.apiModel + ':' + (effort || ''),
        label: m.label,
        provider: m.provider,
        apiModel: m.apiModel,
        effort,
      });
    }
    return out;
  }

  // Сохранённое значение → id одной из кнопок, либо null.
  //
  // Нужно из-за прошлых имён: в `chrome.storage.local` и в опубликованных
  // настройках лежат легаси-имена вида `preprocess-gpt-5-6-luna-off`, и без
  // приведения бар не нашёл бы совпадения и показал «модель не выбрана» тому,
  // у кого всё настроено. Приводим ПО apiModel: имя ступени в легаси-пресете
  // могло быть каким угодно, кнопка у модели теперь одна.
  //
  // null означает ровно одно: «такой кнопки нет». Либо значения нет вовсе, либо
  // оно называет скрытую модель — и тогда честнее сказать «не выбрана», чем
  // молча чистить не тем, что подсвечено.
  //
  // opts.keepEffort — оставить ступень из сохранённого значения, если модель её
  // умеет. Нужно выбору модели на плашке «Обработка субтитров»: там, как и под
  // ответом учителя, ступень выбирается в подменю, и сводить её к самой дешёвой
  // значило бы молча чистить не тем, что выбрано. Список в настройках ступеней
  // не показывает и зовёт без флага — ему нужен id своего пункта.
  function normalizePreprocessModelId(stored, opts) {
    if (!stored || typeof stored !== 'string') return null;
    const facts = resolveModelFacts(stored);
    if (!facts) return null;
    const hit = preprocessModelOptions().find((o) => o.apiModel === facts.apiModel);
    if (!hit) return null;
    const model = MODELS_BY_API[hit.apiModel];
    if (opts && opts.keepEffort && facts.effort && model
        && (model.efforts || []).includes(facts.effort)) {
      return hit.provider + ':' + hit.apiModel + ':' + facts.effort;
    }
    return hit.id;
  }

  // Сменённая модель → её преемник: синтетический `provider:apiModel:effort`
  // или null, если модель никем не сменена (или id не распознан). Понимает обе
  // формы сохранённого значения — синтетическую и легаси-имя вида
  // `preprocess-gpt-5-6-luna-off`. Цепочка проходится до конца (5.5 → 5.6 Sol →
  // 6 Sol). Ступень сохраняется, если преемник её умеет, иначе — его ступень
  // по умолчанию. Выбор человека переводит сервер (lex_model_defaults по
  // public.models.replaced_by); здесь это нужно ячейкам, которые хранит только
  // само расширение (модель очистки субтитров, думающая модель голоса).
  function successorModelId(stored) {
    const facts = resolveModelFacts(stored);
    if (!facts) return null;
    let m = MODELS_BY_API[facts.apiModel];
    if (!m || !m.replacedBy) return null;
    for (let i = 0; i < 8 && m.replacedBy && MODELS_BY_API[m.replacedBy]; i++) m = MODELS_BY_API[m.replacedBy];
    if (m.apiModel === facts.apiModel) return null;
    const effort = facts.effort && (m.efforts || []).includes(facts.effort)
      ? facts.effort : (m.defaultEffort || 'none');
    return m.provider + ':' + m.apiModel + ':' + effort;
  }

  // Размышляет ли модель всегда, что бы мы ни послали. modelId — синтетический
  // `provider:apiModel:effort` или легаси-имя; неизвестный id → false.
  // Единственный потребитель — callAnthropicStream: он берёт из этого потолок
  // `max_tokens` (1024 → 4096), потому что у Anthropic токены размышления
  // тратятся из того же лимита, что и видимый ответ.
  function thinkingAlwaysOn(modelId) {
    const facts = resolveModelFacts(modelId);
    if (!facts) return false;
    const model = MODELS_BY_API[facts.apiModel];
    return !!(model && model.thinkingAlwaysOn);
  }

  // Можно ли выключить размышление и каким полем. Только
  // для моделей, которые без поля думают сами (thinkingAlwaysOn) и умеют
  // выключаться (thinkingOffUpTo); ступень выше порога → нельзя (400 у
  // Anthropic). Ступень не названа — у провайдера по умолчанию она не выше
  // 'high', это не выше любого порога. Потребитель — buildPreprocessRequest.
  const EFFORT_RANK = { low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
  // Ответ — само поле `thinking`, которым это делается у этой модели
  // ({type:'disabled'} или {type:'between_tools'}), либо null — нельзя.
  function thinkingOffBody(modelId) {
    const facts = resolveModelFacts(modelId);
    if (!facts) return null;
    const model = MODELS_BY_API[facts.apiModel];
    if (!model || !model.thinkingAlwaysOn || !model.thinkingOffUpTo) return null;
    const body = { type: model.thinkingOffType || 'disabled' };
    if (!facts.effort || facts.effort === 'none') return body;
    const rank = EFFORT_RANK[facts.effort];
    return (rank != null && rank <= EFFORT_RANK[model.thinkingOffUpTo]) ? body : null;
  }

  // ── The rows of the base over this list (30.12.2026, lex-text-models.js) ──
  // The text models of the menus are rows of public.models; the list above is the spare one, for a window that has never
  // read them. A row names a model of the list — its label, levels, default level, place and «hidden» are the row's; a model
  // the list does not know is added. What a row has no column for is known by its maker: every Claude since the fifth
  // generation reasons whatever is sent and refuses temperature (thinkingAlwaysOn, knobQuirks), the knobs of the others go by
  // PROVIDER_TEXT_KNOBS. The derived tables are the same objects before and after: whoever holds one sees the new models
  // (a set of names not made anew left new models refused elsewhere: docs.litellm.ai/blog/anthropic-wildcard-model-access-incident).
  const TEXT_PROVIDERS = ['openai', 'google', 'anthropic'];
  const apiOfId = (id) => (typeof id === 'string' && id.indexOf(':') > 0 ? id.slice(id.indexOf(':') + 1) : null);
  function textRowOf(r) {
    if (!r || typeof r !== 'object' || !TEXT_PROVIDERS.includes(r.provider)) return null;
    const api = typeof r.api_model === 'string' ? r.api_model : '';
    const label = typeof r.label === 'string' ? r.label.trim() : '';
    const efforts = Array.isArray(r.efforts) ? r.efforts.filter((e) => typeof e === 'string' && /^[a-z]{2,16}$/.test(e)) : [];
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/.test(api) || !label || !efforts.length || !efforts.includes(r.default_effort)) return null;
    const replacedBy = apiOfId(r.replaced_by);
    return { api, provider: r.provider, order: Number.isFinite(r.menu_order) ? r.menu_order : null, fields: {
      label, efforts, defaultEffort: r.default_effort, hidden: r.in_menu !== true || !!replacedBy,
      ...(replacedBy ? { replacedBy } : {}), ...(typeof r.vision === 'boolean' ? { vision: r.vision } : {}),
      ...(r.thinking_off_type ? { thinkingOffType: r.thinking_off_type } : {}), ...(r.thinking_off_up_to ? { thinkingOffUpTo: r.thinking_off_up_to } : {}),
    } };
  }
  const refill = (obj, next) => { for (const k of Object.keys(obj)) delete obj[k]; Object.assign(obj, next); };
  const reset = (set, next) => { set.clear(); for (const x of next) set.add(x); };
  function applyTextRows(rows) {
    const good = (Array.isArray(rows) ? rows : []).map(textRowOf).filter(Boolean);
    // A maker that has models now must keep at least one: an answer cut short must not empty a menu.
    for (const p of TEXT_PROVIDERS) {
      const had = LEX_MODELS.some((m) => m.type === 'text' && !m.hidden && m.provider === p);
      if (had && !good.some((g) => g.provider === p && !g.fields.hidden)) return { ok: false, error: 'no model of ' + p + ' in ' + (Array.isArray(rows) ? rows.length : 0) + ' rows' };
    }
    const state = () => JSON.stringify(LEX_MODELS.filter((m) => m.type === 'text').map((m) => [m.apiModel, m.label, m.efforts, m.defaultEffort, !!m.hidden, m.replacedBy || null, m.vision, m.thinkingOffType || null, m.thinkingOffUpTo || null]));
    const before = state();
    const order = new Map();
    for (const g of good) {
      let m = MODELS_BY_API[g.api];
      if (m && m.type !== 'text') continue;   // a name of a voice or a recognizer is not a text model's
      if (!m) {
        m = { apiModel: g.api, provider: g.provider, type: 'text', vision: false,
          ...(g.provider === 'anthropic' ? { thinkingAlwaysOn: true, knobQuirks: { temperature: false } } : {}) };
        LEX_MODELS.push(m);
        MODELS_BY_API[g.api] = m;
      }
      if (!g.fields.replacedBy) delete m.replacedBy;
      Object.assign(m, g.fields);
      if (g.order != null) order.set(m, g.order);
    }
    // The places of the menus: the text models take the row's order among themselves, everything else stays where it stood.
    const at = LEX_MODELS.map((m, i) => (m.type === 'text' ? i : -1)).filter((i) => i >= 0);
    const texts = at.map((i, n) => ({ m: LEX_MODELS[i], o: order.has(LEX_MODELS[i]) ? order.get(LEX_MODELS[i]) : Infinity, n }));
    texts.sort((a, b) => (a.o === b.o ? a.n - b.n : a.o - b.o));
    at.forEach((i, n) => { LEX_MODELS[i] = texts[n].m; });
    const reg = global.LexModelRegistry;
    const byProvider = buildProviderApiModels();
    for (const p of Object.keys(byProvider)) reg.providerApiModels[p].splice(0, reg.providerApiModels[p].length, ...byProvider[p]);
    refill(reg.apiModelLabel, buildApiModelLabel());
    refill(reg.effortSupport, buildEffortSupport());
    refill(reg.defaultEffort, buildDefaultEffort());
    reset(reg.openaiTextApiModels, buildTextApiModelSet('openai'));
    reset(reg.googleTextApiModels, buildTextApiModelSet('google'));
    return { ok: true, changed: state() !== before };
  }

  // Is a text-mode knob (temperature / maxTokens / seed / verbosity /
  // serviceTier) supported for the given modelId?
  function textKnobSupported(knobName, modelId) {
    if (!modelId) return false;
    const facts = resolveModelFacts(modelId);
    if (!facts) return knobName === 'maxTokens';
    const base = PROVIDER_TEXT_KNOBS[facts.provider] || {};
    const model = MODELS_BY_API[facts.apiModel];
    const quirks = (model && model.knobQuirks) || {};
    const rule = (knobName in quirks) ? quirks[knobName] : base[knobName];
    if (rule === undefined) return true;
    if (rule === true || rule === false) return rule;
    if (rule === 'openaiReasoning') {
      return !facts.effort || facts.effort === 'none' || facts.effort === 'minimal';
    }
    if (rule === 'anthropicThinking') return !facts.thinkingActive;
    return true;
  }

  // Voice-knob capability — per knob, which providers (and optionally
  // which voice models) expose it. Read by applyKnobsToPanel in shared.js.
  // voiceThinkingLevel: Gemini 3.8 Live Extended Thinking (low/medium/high,
  // required — the server sends low when the value is minimal or missing) and
  // the hidden 3.1 Flash Live. On 2.5 native-audio it has no effect, and 3.8
  // Live refuses it (the socket closes with 1007, live check 2026-11-14) — its
  // reasoning is built in, so the server never sends the field to it
  // (_shared/gemini-live-setup.ts).
  const VOICE_PROVIDERS_ALL = ['openai', 'google'];
  // The voice models on the Live transport (voiceTransport: 'live') — gpt-live-1
  // and gpt-live-1.1 today. The Live-only knobs below are narrowed to this list,
  // so a new Live model needs only its LEX_MODELS entry.
  const LIVE_VOICE_MODEL_IDS = LEX_MODELS
    .filter((m) => m.type === 'voice' && m.voiceTransport === 'live')
    .map(modelId);
  const VOICE_KNOB_AVAILABILITY = {
    voiceName:                  { providers: VOICE_PROVIDERS_ALL },
    voiceSpeed:                 { providers: ['openai'] },
    voiceMaxResponseTokens:     { providers: VOICE_PROVIDERS_ALL },
    voiceNoiseReduction:        { providers: ['openai'] },
    voiceTranscriptionModel:    { providers: ['openai'] },
    voiceTranscriptionLanguage: { providers: ['openai'] },
    voiceTranscriptionPrompt:   { providers: ['openai'] },
    voiceVadThreshold:          { providers: VOICE_PROVIDERS_ALL },
    voicePrefixPaddingMs:       { providers: VOICE_PROVIDERS_ALL },
    voiceSilenceDurationMs:     { providers: VOICE_PROVIDERS_ALL },
    voiceIdleTimeoutSec:        { providers: ['openai'] },
    voiceInterruptResponse:     { providers: VOICE_PROVIDERS_ALL },
    voiceEndSensitivity:        { providers: VOICE_PROVIDERS_ALL },
    voiceLongSessions:          { providers: ['google'] },
    voiceOutputLanguage:        { providers: ['google'] },
    voiceThinkingLevel:         { providers: ['google'], models: ['gemini-3.8-live-extended-thinking', 'gemini-3.1-flash-live-preview'] },
    // Голос Google напрямую или через наш сервер (2026-10-02, voice-talk).
    voiceRoute:                 { providers: ['google'] },
    // Live-verified 2026-07-12 against gpt-realtime-2.1/-mini AND the old
    // gpt-realtime-2 (not new to 2.1 — Lex just never exposed it): session
    // accepts `reasoning: {effort}` with the full none/minimal/low/medium/
    // high/xhigh range (unlike Responses API text models, 'minimal' is NOT
    // rejected here).
    voiceReasoningEffort:       { providers: ['openai'] },
    // gpt-live (2026-09-13): the text model the voice delegates thinking to,
    // and that model's prompt. They exist on no other voice model.
    voiceThinkingModel:         { providers: ['openai'], models: LIVE_VOICE_MODEL_IDS },
    voiceThinkingPrompt:        { providers: ['openai'], models: LIVE_VOICE_MODEL_IDS },
    // gpt-live (2026-09-14): the pause after which the next words are a new
    // bubble. Our listener cuts gpt-live's turns by it; no other model has one.
    voiceLiveTurnGapMs:         { providers: ['openai'], models: LIVE_VOICE_MODEL_IDS },
  };
  // Voice knobs a live-transport model (gpt-live) actually takes. Every other
  // voice knob is a realtime-session field with no gpt-live equivalent (speed,
  // VAD, response length, reasoning, the recognizer), so the settings window
  // hides them while such a model is the working one.
  const VOICE_LIVE_KNOBS = ['voiceName', 'voiceThinkingModel', 'voiceThinkingPrompt', 'voiceLiveTurnGapMs'];
  // Which transport a voice model id runs on — 'live' for the gpt-live models, else
  // 'realtime'. Mirrors the server's voiceTransportOf (by apiModel there).
  function voiceTransportOfId(id) {
    const m = LEX_MODELS.find((x) => x.type === 'voice' && modelId(x) === id);
    return (m && m.voiceTransport === 'live') ? 'live' : 'realtime';
  }

  // Response-length ceiling for voiceMaxResponseTokens, per voice model —
  // the ONE knob where OpenAI and Gemini limits genuinely diverge (a value
  // valid for one is rejected by the other, and the storage cell is shared
  // across provider switches). Keyed by BOTH the UI voice-model id
  // (LEX_MODELS[].id — what chat-surface.js's applyKnobsToPanelLocal has)
  // AND the resolved apiModel string (what chat-knobs.js's Gemini config
  // builder receives from voice/gemini-live.js) — id and apiModel differ
  // for gpt-realtime and for gemini-live-2.5-flash-native-audio, so both
  // forms are listed rather than making every caller resolve one to the
  // other first.
  // Sources (2026-07): OpenAI Realtime max_output_tokens — hard schema cap
  // 1–4096 (openai-openapi.yaml RealtimeSessionCreateRequestGA). Gemini
  // 3.1 Flash Live — 65536 (ai.google.dev model page, confirmed). Gemini
  // 2.5 native-audio — ~8192, INFERRED from the -12-2025 sibling model page;
  // no dedicated docs page exists for Lex's exact -09-2025 apiModel.
  const VOICE_MAX_RESPONSE_TOKENS_CEILING = {
    'gpt-realtime': 4096,
    'gpt-realtime-2': 4096,                                 // pre-2026-07-12 apiModel of 'gpt-realtime', kept for compat
    'gpt-realtime-2.1': 4096,                               // apiModel of 'gpt-realtime' since 2026-07-12
    'gpt-realtime-mini': 4096,
    'gpt-realtime-2.1-mini': 4096,                          // apiModel of 'gpt-realtime-mini' since 2026-07-12
    'gemini-3.8-live': 65536,                               // id === apiModel; Google's model page, 2026-11-14
    'gemini-3.8-live-extended-thinking': 65536,             // id === apiModel; Google's model page, 2026-11-14
    'gemini-live-duplex-1': 65536,                          // id === apiModel; GET models/gemini-live-duplex-1, 2026-12-19
    'gemini-3.1-flash-live-preview': 65536,                 // id === apiModel for this one
    'gemini-live-2.5-flash-native-audio': 8192,             // UI id
    'gemini-2.5-flash-native-audio-preview-09-2025': 8192,  // its apiModel
  };
  const VOICE_MAX_RESPONSE_TOKENS_CEILING_DEFAULT = 4096; // tightest of the three — safe fallback for an unknown/unresolved voice model.

  // Resolve a model string — a synthetic id ("provider:apiModel:effort"), a bare
  // apiModel, or a server-echoed dated actualModel ("gpt-5.5-2026-04-23") — to
  // its short UI label ("5.5", "3.5 Flash", "Opus 4.8"), the same label shown in
  // the model bar / re-ask menu. Falls back to the input string when unknown.
  function labelForModel(modelStr) {
    if (!modelStr) return '';
    let api = String(modelStr);
    if (api.indexOf(':') !== -1) {
      const parts = api.split(':');
      if (parts[1]) api = parts[1];
    }
    let m = LEX_MODELS.find((x) => x.apiModel === api);
    if (!m) {
      // Dated / suffixed actualModel → the longest apiModel that prefixes it
      // (so "gpt-5.5-pro-…" picks "gpt-5.5-pro", not "gpt-5.5").
      const cands = LEX_MODELS
        .filter((x) => x.apiModel && (api === x.apiModel || api.indexOf(x.apiModel + '-') === 0))
        .sort((a, b) => b.apiModel.length - a.apiModel.length);
      m = cands[0];
    }
    return (m && m.label) ? m.label : String(modelStr);
  }

  global.LexModelRegistry = {
    models: LEX_MODELS,
    labelForModel,
    modelEffortLabel,
    levelFor,
    modelId,
    // pre-built derived tables (computed once at load)
    modelRegistry: builtModelRegistry,
    providerApiModels: buildProviderApiModels(),
    apiModelLabel: buildApiModelLabel(),
    effortSupport: buildEffortSupport(),
    defaultEffort: buildDefaultEffort(),
    voiceModelApi: buildVoiceModelApi(),
    voiceModelProvider: buildVoiceModelProvider(),
    defaultDictationModel: buildDefaultDictationModel(),
    // голос: модель по умолчанию и преемник сменённой
    defaultVoiceModel: buildDefaultVoiceModel(),
    voiceSuccessorId,
    // Микрофон: одни числа на все поверхности. Какие распознавалки есть, их
    // путь, частота и поля — строки базы (lex-dictation-catalog.js); что уедет в
    // запрос, решает сервер (dictation-fields.ts), строки базы с ним сверяет
    // dev-tools/check-dictation-fields-parity.mjs.
    dictationCapture: DICTATION_CAPTURE,
    dictationLanguages: DICTATION_LANGUAGES,
    dictationModes: DICTATION_MODES,
    dictationModeDefault: DICTATION_MODE_DEFAULT,
    dictationInertKnobs,
    dictationDelays: DICTATION_DELAYS,
    dictationLiveTexts: DICTATION_LIVE_TEXT,
    dictationLiveTextDefault: DICTATION_LIVE_TEXT_DEFAULT,
    dictationTimeMarks: DICTATION_TIME_MARKS,
    dictationTimeMarksDefault: DICTATION_TIME_MARKS_DEFAULT,
    openaiTextApiModels: buildTextApiModelSet('openai'),
    googleTextApiModels: buildTextApiModelSet('google'),
    googleInteractions: buildGoogleInteractions(),
    // UI <select> markup builders
    textModelOptionsHtml,
    voiceModelOptionsHtml,
    providerGroupLabel: PROVIDER_GROUP_LABEL,
    // knob capability
    textKnobSupported,
    // размышление, которое провайдер включает сам
    thinkingAlwaysOn,
    thinkingOffBody,
    // очистка субтитров: перечень выводится из реестра, а не хранится отдельно
    preprocessModelOptions,
    normalizePreprocessModelId,
    // сменённая модель → преемник того же класса
    successorModelId,
    // строки таблицы моделей поверх этого списка (lex-text-models.js)
    applyTextRows,
    // вложения: умеет ли модель читать картинку
    visionSupported,
    voiceKnobAvailability: VOICE_KNOB_AVAILABILITY,
    voiceLiveKnobs: VOICE_LIVE_KNOBS,
    liveVoiceModelIds: LIVE_VOICE_MODEL_IDS,
    voiceTransportOfId,
    voiceMaxResponseTokensCeiling: VOICE_MAX_RESPONSE_TOKENS_CEILING,
    voiceMaxResponseTokensCeilingDefault: VOICE_MAX_RESPONSE_TOKENS_CEILING_DEFAULT,
  };
})(typeof self !== 'undefined' ? self : globalThis);
