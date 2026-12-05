// webchat/wc-composer.js — the input box: text, the plus, the mode chip, the
// microphone, and the one round button that is either "talk" or "send".
//
// ── Why the round button is ONE control ─────────────────────────────────────
// Live conversation and send occupy the same slot and cross-fade into each
// other. The extension hides one and shows the other outright, which is right
// for a cursor and wrong for a thumb: the control under the finger would change
// identity between two frames, with no motion to say it happened. Here both
// live in the slot the whole time and only their opacity and transform move,
// so the change is something you can watch.
//
// ── Why the microphone is not the voice button ──────────────────────────────
// It used to open a live conversation, which left the product with two ways
// into the same thing and no way at all to the obvious one: saying a message
// instead of typing it. The microphone now DICTATES — it records, sends the
// audio to the same server route the extension uses (`openai-asr` through
// llm-proxy) and drops the text into the field, where it can still be edited
// before it goes anywhere. Nothing is sent by speaking.
//
// ── A voice message to a person (29.11.2026) ─────────────────────────────────
// In a chat of a person whose answer goes to Telegram (hooks.voice().can —
// WcHistory.canSendVoice) the same dictation also keeps the recording: the bar
// shows the time recorded, and after Stop the words land in the field as always
// AND a voice draft stands over the field (LexDictationBar.draft). It goes only
// by the held arrow — «Send voice to … now» in the menu of the held Send (or of
// the bar's arrow), which is Gennady's «yes» — through hooks.sendVoice. A plain
// Send is what it always was (the words to Lex), and the draft goes away; the
// trash and another chat take it away too. Elsewhere nothing changes.
(function (global) {
  'use strict';

  const { menu, toast } = WcUI;

  let elForm, elInput, elSend, elVoice, elMic, elPlus, elModeSplit, elNote;
  let hooks = {};
  // The field takes no text (a chat that takes no messages now): setHint(…, true).
  let locked = false;
  // What the field of the open chat has (LexComposer.parts of its profile, setProfile): the presets, the microphone,
  // the voice button, «new chat», the items of «+», the held arrow. Until a chat gives its profile — the main chat's.
  let parts = null;
  const partsNow = () => parts || (parts = global.LexComposer.parts(null));

  // The words of the field changed — by a key, a dictation, a send, the window: the draft of the chat
  // the field belongs to is the window's (wc-app.js, lex-drafts.js). setText(…, { quiet: true }) — the
  // window filled the field itself (a chat opened with its draft) and is not told.
  function changed() {
    if (typeof hooks.onFieldChange === 'function') {
      try { hooks.onFieldChange(elInput.value); } catch (e) { console.warn('[wc-composer] field:', e && e.message); }
    }
  }
  let streaming = false;
  let currentRequestId = null;
  let voiceActive = false;

  // ── ЗАГОТОВКИ ДЕЙСТВИЙ ────────────────────────────────────────────────────
  //
  // Кнопка в композере ОДНА, а заготовок у неё много: каждая — слот ячейки
  // промптов, со своим именем, своим текстом и своей моделью. Список общий с
  // расширением по коду (lex-action-presets.js), хранилище и каталог модулю
  // даёт wc-backend.js. Заготовки стоят пилюлями в ряд, тап по любой сразу
  // отправляет ЕЁ — без выбора «активной» и без меню (2026-09-01, решение
  // владельца; раньше здесь была одна пилюля с ▾-меню и стрелкой отправки,
  // тот же дизайн, что в chat-surface.js до этой же правки).
  //
  // ⚠️ СРЕЗА В ТРИ ЗАГОТОВКИ БОЛЬШЕ НЕТ (2026-09-02): ряд показывает всё, что
  // отдал сервер, лишнее доскролливается вбок (.wc-mode-split, overflow-x).
  //
  // ⚠️ Список приходит АСИНХРОННО, а ряд есть с первого кадра. Поэтому он
  // пересобирается на КАЖДОЕ изменение списка — иначе переименование или
  // новая заготовка в открытых настройках не долетит до уже открытой
  // страницы.
  const PRESETS = () => global.LexActionPresets || null;
  let presetScope = null;        // 'shorts-main' — из описания ячейки, не литералом
  let presetPillEls = [];        // текущие кнопки ряда — syncButton() гасит/включает все разом
  // Заготовка, через которую уйдёт ОБЫЧНАЯ отправка (круглая кнопка, Enter).
  // Взводит её «Edit» у вопроса, заданного заготовкой: текст ложится в поле, и
  // правка уходит той же заготовкой (решение владельца 2026-09-21). Её пилюля
  // подсвечена, пока взведено, — отправка через заготовку не бывает невидимой.
  // Снимается отправкой, нажатием любой пилюли и опустевшим полем.
  let armedPresetSlot = null;
  // «Edit» своего вопроса: с какого вопроса начали правку. Отправка несёт его
  // номер, и сервер берёт из того вопроса скрытый блок выбранного слова
  // (Word/Context/Source) — иначе правленый вопрос ушёл бы учителю без него.
  let editSourceUid = null;

  // Подпись «Native» — запасная: её отдаёт labelOf(), пока имя первой заготовки
  // в каталоге не тронуто человеком. У расширения на её месте строка перевода,
  // здесь переводчика нет — и по решению эта страница показывает английский.
  const NATIVE_FALLBACK_LABEL = 'Native';

  // Пусто — значит ряда нет ВОВСЕ. Запасной одиночки Native тут больше нет
  // намеренно (шапка lex-action-presets.js): пилюля без подтверждённого
  // сервером промпта уводит ход к модели без инструкции.
  function presetList() {
    const P = PRESETS();
    return (P && presetScope) ? P.current(presetScope) : [];
  }

  const presetLabel = (p) => {
    const P = PRESETS();
    return P ? P.labelOf(p, NATIVE_FALLBACK_LABEL) : ((p && p.name) || NATIVE_FALLBACK_LABEL);
  };

  // Отправка КОНКРЕТНОЙ заготовкой p — той, чью пилюлю нажали. Кнопка
  // выключена (disabled), пока отправлять нечего или уже идёт стрим —
  // syncButton() держит это в актуальном состоянии, отдельной проверки
  // здесь по той же причине, что и раньше, нет.
  function sendWithPreset(p) {
    const slotId = p && p.id;
    // ОТКАЗ ВМЕСТО ОТВЕТА БЕЗ ИНСТРУКЦИИ. Весь смысл заготовки в её промпте, а
    // на следующих ходах — в её короткой строке: ход без одного из них — не
    // «чуть хуже», а совсем не то, что просили. Проверка локальная и до
    // отправки (LexActionPresets.problemOf): слот обязан быть в списке, с
    // непустым промптом и с короткой строкой. Сервер откажет на то же самое
    // сам, до денег; здесь — чтобы вопрос не лёг в ленту без ответа.
    const P = PRESETS();
    const problem = (P && presetScope) ? P.problemOf(presetScope, slotId) : null;
    if (problem) {
      toast(problem === 'noLine'
        ? '«' + presetLabel(p) + '» has no short line yet — nothing was sent. The owner has to add it in the preset settings.'
        : '«' + presetLabel(p) + '» has no prompt yet', { error: true });
      // Взвод НЕ снимается: иначе следующий Enter отправил бы правленый
      // вопрос заготовки обычным вопросом.
      return;
    }
    armPreset(null);
    // ⚠️ ЗДЕСЬ ПИСАЛСЯ activeNativePromptId_<scope>. Ключа больше нет
    // (2026-09-02): «активной» заготовки не бывает, слот едет с ходом.
    // Модель — тоже готовым значением из строки списка, а не по имени ключа,
    // которое страница собирала у себя: та копия правила уже расходилась
    // однажды (врезка в wc-backend.js).
    // laterOf — пузырь хода сразу строкой и фразой (LexActionPresets.laterOf);
    // только показ, кадр сервера со строкой перерисует его своей версией.
    submit({
      mode: 'native', slotId, modelId: (p && p.modelId) || '',
      // Режим заготовки из списка — только чтобы сразу подписать пузырь
      // «учитель этого не видит». Куда ход уйдёт, решает сервер.
      presetMode: (p && p.mode) || null,
      // Набор заготовок — чтобы страница узнала заготовку выбранного
      // материала (pickDefaultOf) и нарисовала её пузырь без строки.
      presetScope,
      laterOf: (phrase) => ((P && presetScope && typeof P.laterOf === 'function')
        ? P.laterOf(presetScope, slotId, phrase) : ''),
    });
  }

  // Рисует ряд заново с нуля — проще и надёжнее патча трёх кнопок по месту,
  // а вызывается редко (сборка + смена списка, не на каждый кадр).
  function renderPresetPills() {
    if (!elModeSplit) return;
    const items = presetList();
    elModeSplit.innerHTML = '';
    presetPillEls = items.map((p) => {
      const lbl = presetLabel(p);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wc-mode-pill';
      if (p.id) btn.dataset.presetId = p.id;
      btn.title = 'Send as ' + lbl;
      btn.setAttribute('aria-label', btn.title);
      btn.textContent = lbl;
      btn.addEventListener('click', () => sendWithPreset(p));
      if (armedPresetSlot && p.id === armedPresetSlot) btn.classList.add('is-armed');
      elModeSplit.appendChild(btn);
      return btn;
    });
    syncButton();   // выставить disabled по текущему полю сразу, не только на input
  }

  // Взвести (slotId) или снять (null) заготовку обычной отправки. Взводится
  // и заготовка, которой в ряду уже нет (её удалили после хода): правленый
  // вопрос заготовки обязан уйти ею или не уйти вовсе, а не обычным вопросом
  // (решение владельца 2026-09-21, вариант «б»). Отказ даёт submit.
  function armPreset(slotId) {
    const next = slotId || null;
    if (next === armedPresetSlot) return;
    armedPresetSlot = next;
    presetPillEls.forEach((btn) => btn.classList.toggle('is-armed', !!next && btn.dataset.presetId === next));
  }

  // Сборка органа. БЕЗ СЕТИ и без ожидания: ряд обязан быть живым с первого
  // кадра, а список доедет и перерисуется сам.
  function initPresets() {
    const P = PRESETS();
    const cells = global.LexSettingsCells;
    if (!P || !cells) return;                       // старая сборка — одна кнопка, как раньше
    const cell = cells.cellFor('nativePrompts');
    if (!cell) return;
    presetScope = (cell.ref && cell.ref.scope) || null;
    if (!presetScope) return;
    renderPresetPills();
    P.onChange((scope) => { if (scope === presetScope) renderPresetPills(); });
  }

  // ── Список заготовок тянется ПОСЛЕ ВХОДА, а не при сборке композера ──────
  //
  // Каталог промптов отвечает только по токену: до входа он даёт 401. А заход
  // в каталог у модуля ОДИН ЗА ЖИЗНЬ ОКНА (`fetched`) — сходи мы туда на
  // сборке, ответ был бы 401, список навсегда остался бы одиночкой, и после
  // входа заготовки не появились бы до перезагрузки страницы. Ровно это и
  // наблюдалось. Поэтому зовёт эту функцию enterApp() — единственная точка,
  // через которую страница попадает в приложение, и оба пути (вход руками и
  // возврат с уже живой сессией) проходят через неё.
  async function loadPresets() {
    const P = PRESETS();
    if (!P || !presetScope) return;
    // Один заход, публичным действием: список приходит любому вошедшему, и в
    // нём уже сделаны отбор и порядок. Внутри refresh два шага — сперва
    // поднимается СОХРАНЁННЫЙ список (ряд обязан быть на месте сразу, даже если
    // сервер молчит), потом приходит свежий и заменяет его. Ряд перерисовывает
    // подписка onChange, поэтому ждать здесь нечего.
    try { await P.refresh(presetScope); } catch (_) { /* остаёмся на сохранённом */ }
    renderPresetPills();
  }

  // Live conversation or push-to-talk. Remembered across sessions: it is a
  // preference about how a person talks, not a state of this page.
  const VOICE_MODE_KEY = 'wcVoiceMode';
  let voiceMode = 'live';

  // ── Recording (dictation) ────────────────────────────────────────────────
  let recorder = null;
  // Живая диктовка. Рядом с recorder, а не вместо: распознавалок две породы, и
  // выбор между ними — ручка настроек, которую человек меняет на ходу.
  let live = null;
  let recStartedAt = 0;
  // Потолок обычной записи — ручка общего таймера (lex-dictation-limit.js).
  let recLimit = null;
  // Пороги, потолок записи и его подпись — одно правило на все браузерные
  // поверхности (lex-dictation-limit.js): числа из реестра моделей и
  // единственный запасной набор живут там. Раньше здесь стояли свои: 350 мс
  // «слишком коротко» против 300 в расширении и отсутствие потолка против
  // минуты у него, и один микрофон вёл себя по-разному в зависимости от того,
  // где его нажали.
  const Limit = global.LexDictationLimit;
  const capture = () => Limit.capture();
  const clearRecLimit = () => { if (recLimit) { recLimit.cancel(); recLimit = null; } };

  // ── The voice message to a person (29.11.2026) ───────────────────────────
  // hooks.voice() → { key, can, head, label, icon } — the open chat: its key, whether a voice message goes from it now
  // (WcHistory.canSendVoice: Telegram only, with the reply line's messenger), the head and the item of the held menu.
  // hooks.sendVoice({ blob, duration }) — Gennady chose «Send voice to … now»: the window sends it (folder-send) and
  // shows it at the end of the chat, with Retry when it did not go.
  const voiceNow = () => { try { return hooks.voice ? hooks.voice() : null; } catch (_) { return null; } };
  // At the press: is this recording kept as a voice message too → { key } or null.
  function voiceTarget() {
    if (typeof hooks.sendVoice !== 'function' || typeof global.MediaRecorder !== 'function') return null;
    const v = voiceNow();
    return v && v.can && v.key ? { key: String(v.key) } : null;
  }
  // The keeper of one recording: a MediaRecorder of its own on the dictation's microphone (the live recognizer and the
  // WAV one keep no compressed file — webm/Opus in Chrome, mp4/AAC in WebKit, what Telegram's side takes), or, on the
  // route of files, the dictation's own recorder (adopt: its blob is the recording, no second one runs).
  let keeper = null;
  let voicePending = null;   // the keeper's draft on its way (Stop → the blob → the draft)
  function makeKeeper(stream, key) {
    if (typeof global.MediaRecorder !== 'function') return null;
    const t0 = Date.now();
    let t1 = 0;
    let own = false;
    let settle;
    const result = new Promise((resolve) => { settle = resolve; });
    let rec = null;
    const chunks = [];
    try {
      rec = new MediaRecorder(stream, { audioBitsPerSecond: 64000 });
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        if (own) return;
        settle(chunks.length ? { blob: new Blob(chunks, { type: rec.mimeType || 'audio/webm' }), durationMs: (t1 || Date.now()) - t0 } : null);
      };
      rec.onerror = () => settle(null);
      rec.start();
    } catch (err) {
      console.warn('[wc-composer] the voice message is not kept:', err && err.message);
      return null;
    }
    const quiet = () => {
      if (!rec) return;
      rec.ondataavailable = null; rec.onstop = null; rec.onerror = null;
      try { if (rec.state !== 'inactive') rec.stop(); } catch (_) { /* noop */ }
      rec = null;
    };
    return {
      key,
      adopt() { own = true; quiet(); },
      give(blob, durationMs) { settle(blob ? { blob, durationMs } : null); },
      stop() {
        if (!t1) t1 = Date.now();
        if (!own && rec && rec.state !== 'inactive') { try { rec.stop(); } catch (_) { settle(null); } }
        return result;
      },
      drop() { quiet(); settle(null); },
    };
  }
  // This recording's keeper is let go (a cancel, a failed start): only its own — a newer press may have one already.
  function dropKeeper(k) {
    const mine = k === undefined ? keeper : k;
    if (!mine) return;
    if (keeper === mine) keeper = null;
    mine.drop();
  }
  // Stop: the recording becomes the voice draft once its blob is ready — if it is long enough and the chat is the same.
  function keepVoice() {
    const k = keeper;
    keeper = null;
    if (!k) return null;
    const levels = dictBar().levels();
    const p = k.stop().then((res) => {
      const cap = capture();
      if (!res || !res.blob || res.blob.size < cap.minBlobBytes || res.durationMs < cap.minDurationMs) return false;
      const v = voiceNow();
      if (!v || String(v.key) !== k.key) return false;
      setDraft({ key: k.key, blob: res.blob, duration: res.durationMs / 1000, levels });
      return true;
    }).catch((err) => { console.warn('[wc-composer] voice draft:', err && err.message); return false; });
    voicePending = p;
    p.finally(() => { if (voicePending === p) voicePending = null; });
    return p;
  }
  // The voice draft over the field (LexDictationBar.draft): until it is sent, trashed, a plain Send, or another chat.
  let voiceDraft = null;
  function setDraft(d) {
    dropDraft(true);
    const ui = global.LexDictationBar.draft({
      blob: d.blob, duration: d.duration, levels: d.levels,
      onTrash: () => { dropDraft(); WcHaptics.tap(); },
    });
    voiceDraft = Object.assign({}, d, { ui });
    if (elForm && elForm.parentNode) elForm.parentNode.insertBefore(ui.el, elForm);
    syncButton();
  }
  function dropDraft(quiet) {
    const d = voiceDraft;
    if (!d) return;
    voiceDraft = null;
    try { d.ui.destroy(); } catch (_) { /* noop */ }
    if (!quiet) syncButton();
  }
  // The chat changed under the draft: it goes.
  function draftStale() {
    if (!voiceDraft) return;
    const v = voiceNow();
    if (!v || String(v.key) !== voiceDraft.key) dropDraft();
  }
  // The item of the held menu for the draft, or null: the draft of this chat, and a voice message goes from it now.
  function voiceWay() {
    if (!voiceDraft || typeof hooks.sendVoice !== 'function') return null;
    const v = voiceNow();
    if (!v || !v.can || String(v.key) !== voiceDraft.key) return null;
    return { label: v.label || 'Send voice now', icon: v.icon || 'send', now: true, voice: true };
  }
  // The menu of the held arrow opened from anywhere (the bar's held arrow, a plain Send with only the draft).
  let openHold = () => {};

  // The box's layout and the field's height — one rule for every surface
  // (../lex-composer-box.js, LexComposerBox.fit): one line while what is typed
  // fits, the text above a row of buttons once it does not or once there is
  // something to send with the presets on show; up to 15 lines, then the text
  // scrolls inside. A field that is not laid out yet (init() runs while the app
  // is still hidden behind the boot skeleton) is left at the stylesheet's
  // height — fit() handles that: writing a 0 back used to slice the hint's
  // descenders off until the first keystroke.
  function autoGrow() {
    global.LexComposerBox.fit(elInput, { canSend: canSend(), room: fieldRoom });
  }

  // How tall the field may get: the room between the top bar and the bottom
  // of the box (the keyboard's top on a phone) less the box's own chrome — the
  // row of buttons, the paddings and anything above the box in its strip.
  function fieldRoom() {
    const wrap = elForm.closest('.wc-composer-wrap');
    const bar = document.querySelector('.wc-topbar');
    if (!wrap || !bar) return Infinity;
    let bottom = wrap.getBoundingClientRect().bottom;
    const vv = global.visualViewport;
    if (vv) bottom = Math.min(bottom, vv.offsetTop + vv.height);
    const top = bar.getBoundingClientRect().bottom;
    const chrome = wrap.offsetHeight - elInput.offsetHeight;
    return bottom - top - chrome;
  }

  // Something for the arrow: words, files, picked words — or the voice draft (it goes by the held arrow).
  function canSend() { return canSendText() || (!locked && !!voiceDraft); }
  function canSendText() {
    if (locked) return false;
    // A line over the field that is a question by itself (Ask Lex, 29.11.2026): the arrow sends with an empty field too —
    // the window puts its default question (hooks.emptySend, wc-app.js).
    if (typeof hooks.emptySend === 'function' && hooks.emptySend()) return true;
    return elInput.value.trim().length > 0
      || (global.WcAttach && WcAttach.count() > 0)
      // Слова, выбранные нажатием в ленте, — это уже вопрос: они называют
      // предмет, а дописывать к ним что-то человек не обязан.
      || (global.WcWordPick && WcWordPick.count() > 0);
  }

  // Which of the two round buttons is showing. Driven by data-off rather than
  // by `hidden`, because a display swap cancels the transition — and the
  // transition is the point.
  function syncButton() {
    const sending = streaming || canSend();
    elSend.dataset.off = sending ? '0' : '1';
    elVoice.dataset.off = sending ? '1' : '0';
    // Спрятанный перетеканием орган остаётся в раскладке (иначе нечего
    // анимировать), а значит остаётся достижимым с клавиатуры и для
    // скринридера. `disabled` — то, что убирает его оттуда, не трогая
    // анимацию: pointer-events закрывает только палец и мышь.
    elSend.disabled = !sending;
    elVoice.disabled = sending || locked;
    // A field that takes no text: nothing in the box works — no dictation, no files, no voice.
    elForm.classList.toggle('is-locked', locked);
    if (elMic) elMic.disabled = locked;
    if (elPlus) elPlus.disabled = locked;

    // While Lex answers the button is Stop only over an empty field: with words in it, it sends — the message waits on
    // the server for the turn's next step (chat_queue.sql, «as in Claude Code», 05.12.2026).
    global.LexComposer.sendFace(elSend, { streaming: streaming && !canSend() });

    // The pills send, so they are dead while there is nothing to send; while Lex answers they send too (the message
    // waits behind the answer).
    const pillsOff = !canSendText();
    presetPillEls.forEach((btn) => { btn.disabled = pillsOff; });

    elVoice.classList.toggle('is-active', voiceActive);
    elVoice.title = voiceActive
      ? 'Back to the conversation'
      : (voiceMode === 'ptt' ? 'Hold to talk' : 'Live conversation');
    elVoice.setAttribute('aria-label', elVoice.title);

    // A chat whose profile has no voice button has nothing in the slot while there
    // is nothing to send — the slot stays empty, its place kept (wc-app.css,
    // .wc-send-slot): the field never moves when send comes and goes. What the
    // chat has is its profile (LexComposer.folded), not a style of the page.
    const slot = elSend.parentElement;
    if (slot) slot.classList.toggle('is-folded', global.LexComposer.folded(partsNow(), sending));
    // What can be sent decides the layout too (presets live in the row under
    // the text), so the box is laid out again after every such change.
    autoGrow();
  }

  async function submit(opts) {
    if (streaming && !canSend()) {
      if (currentRequestId) hooks.onStop(currentRequestId);
      return;
    }
    if (!canSend()) return;
    // The voice draft goes only by the held arrow. A plain Send with nothing but the draft opens that menu (there is
    // nothing for Lex to take); with words it is the plain Send it always was, and the draft goes away.
    if (voiceDraft) {
      if (!canSendText()) { openHold(); return; }
      dropDraft();
    }
    // A file still on its way to the server does not hold the press (27.11.2026, «sending a file is instant, like a
    // text»): the message stands in the chat at once with the file's card and the clock «In the queue», and goes once
    // the file is in the bucket — the window waits for it (wc-app.js waitFiles), not the field.
    // Обычная отправка при взведённой заготовке уходит через неё — как нажатие
    // её пилюли (там же проверка промпта и строки).
    if (!(opts && opts.mode) && armedPresetSlot) {
      const p = presetList().find((x) => x.id === armedPresetSlot);
      if (!p) {
        // Заготовки больше нет: текст остаётся в поле, взвод тоже — человек
        // сам решает, стереть ли текст (взвод снимется) или скопировать его.
        toast('The preset of this question is no longer available — nothing was sent.', { error: true });
        return;
      }
      sendWithPreset(p);
      return;
    }
    // Выбраны слова в ленте — обычная отправка уходит заготовкой по умолчанию
    // (LexActionPresets.pickDefaultOf, решение владельца 2026-09-23), как
    // нажатие её пилюли. Взведённая заготовка выше важнее. Не перехватываем
    // во время живого разговора и когда заготовка неотправима — тогда ход
    // уходит обычным вопросом, а не отказом.
    if (!(opts && opts.mode) && !voiceActive
      && global.WcWordPick && WcWordPick.count() > 0) {
      const P = PRESETS();
      const p = (P && presetScope && typeof P.pickDefaultOf === 'function') ? P.pickDefaultOf(presetScope) : null;
      if (p) { sendWithPreset(p); return; }
    }
    const text = elInput.value.trim();
    elInput.value = '';
    wasBegun = false; // cleared by code, no input event: the next chat's first letter asks again
    autoGrow();
    syncButton();
    changed();
    WcHaptics.tap();
    const pickFrom = editSourceUid;
    editSourceUid = null;
    await hooks.onSend(text, { ...(opts || {}), ...(pickFrom ? { pickFrom } : {}) });
  }

  // ── Long press ───────────────────────────────────────────────────────────
  // Сам жест — в общем с расширением модуле (lex-long-press.js): длительность
  // удержания и допуск на съезд пальца человек чувствует как одно свойство
  // продукта, и держать их в двух копиях нельзя. Здесь остаётся только отклик
  // под пальцем — его в расширении нет, там нет родной оболочки.
  function onLongPress(el, fire, opts) {
    return LexLongPress.attach(el, (e) => { WcHaptics.press(); fire(e); }, opts);
  }

  // ── Dictation ────────────────────────────────────────────────────────────
  // ── Живая диктовка ───────────────────────────────────────────────────────
  //
  // Та же кнопка, та же строка состояния, то же поле ввода; потолок у живой
  // ставит сервер и сам заканчивает сессию (endedByServer ниже). Отличие ровно одно: звук уходит во время речи, и текст растёт по
  // ходу. Всё, что решает (модель, поля запроса, цена, строка расхода), живёт
  // на сервере — здесь только микрофон и поле.
  // cap — the press's capture (LexDictationLive.capture): the sound is in its queue from the moment the
  // microphone opened; the session takes it over (and closes it).
  async function startLive(stream, dict, cap) {
    const grower = makeGrower();
    let finished = false;
    // Сессию закончил сервер, а не человек: потолок (он на сервере), сторож «на
    // связи», остановка воркера функции, уход поставщика, обрыв связи. Кнопка
    // гаснет, плашка говорит почему, выросший текст остаётся, итог сервера
    // встаёт на его место. То же, что в dictation.js, — одно поведение.
    let closedByServer = false;
    const micOff = () => {
      elMic.classList.remove('is-recording');
      elMic.title = 'Dictate';
      elMic.setAttribute('aria-label', elMic.title);
    };
    function endedByServer(info) {
      if (finished) return false;
      finished = true;
      closedByServer = true;
      // The server ended the recording (its limit, a lost link): what was recorded is still the voice message.
      if (live === me) keepVoice();
      stream.getTracks().forEach((t) => t.stop());
      // Кнопку и плашку трогает только текущая сессия — сирота молчит.
      if (live !== me) return true;
      live = null;
      micOff();
      dictBar().stop();
      syncButton();
      if (info && info.reason === 'cap') {
        const ms = Number(info.maxDurationMs);
        toast(ms > 0 ? 'Recording stopped: the limit is ' + Limit.label(ms) + '.' : 'Recording stopped: the limit was reached.');
      } else {
        toast('Dictation stopped: the connection to the recognizer was lost.', { error: true });
      }
      return true;
    }
    // Итог конца, объявленного сервером, — строже, чем на «стоп»: человек мог
    // уже отправить или переписать выросшее — дописывать нельзя, только на
    // место выросшего; итог старого сервера (без потолка в «готов») не ставим
    // вовсе — он без последнего отрезка. То же правило, что в dictation.js.
    function placeServerFinal(text, info) {
      grower.serverFinal(text, !!(info && Number(info.maxDurationMs) > 0));
    }
    // Итог встаёт на место выросшего куска; в конец — только если куска нет.
    function placeFinal(text) { grower.finish(text); return true; }
    // Своего номера сессии здесь не чеканим: его чеканит сам модуль живой
    // диктовки и им же метит все свои сообщения. Здешний был мёртвым — уезжал
    // внутри набора настроек, где его никто не читал, и при разборе журнала
    // подсовывал не тот номер.
    live = global.LexDictationLive.create({
      transport: {
        call: (type, payload) => WcBus.call(type, payload).catch(() => null),
        subscribe: (fn) => WcBus.subscribe(fn),
      },
      // Кнопка краснеет в тот же миг, с которого пишется звук, а не когда
      // встала связь: между ними секунда-две, и всё это время человек говорит
      // в погашенную кнопку.
      onCaptureStart: () => {
        clockMark('capture');
        recStartedAt = Date.now();
        micRecording();
        // Полоса стоит с нажатия (armIntent); с первого кадра звука в ней волна.
        dictBar().listen(stream);
        // Потолка живой записи здесь нет: его ставит сервер и сам говорит
        // «закрываю» (onClosing ниже).
      },
      // settledLen — сколько первых знаков догадки уже не перепишется: хвост
      // после них поле красит приглушённым (lex-dictation-bar.js).
      onDelta: (textSoFar, settledLen) => { if (textSoFar) { clockMark('first word'); grower.push(textSoFar, settledLen); } },
      onReady: () => clockMark('ready'),
      onClosing: (info) => { endedByServer(info); },
      onEnded: (info) => {
        if (!endedByServer(info) && !closedByServer) return;
        const text = ((info && info.text) || '').trim();
        // Пустой итог поле не трогает: выросший текст остаётся как есть.
        if (text) placeServerFinal(text, info);
        grower.forget();
      },
      onError: (msg, info) => {
        if (finished) return;
        if (info && info.status === 402) { toast('Not enough balance for dictation.', { error: true }); return; }
        // Места в очереди платных вызовов сервер не дождался — «сервис занят»,
        // тот же текст, что у чата, а не сырое too_many_inflight.
        if (info && info.status === 429) {
          toast((typeof LexErrorText !== 'undefined' && LexErrorText.busy)
            ? LexErrorText.busy() : 'The service is overloaded right now. Please try again in a minute.', { error: true });
          return;
        }
        toast('Could not transcribe: ' + msg, { error: true });
      },
    });
    // Эта сессия — своя переменная, а не общая `live`: после «стоп» общая
    // освобождается сразу, и новое нажатие начинает новую сессию, пока эта
    // ещё договаривает с сервером.
    const me = live;
    // Завершение описано ДО старта: кнопка горит с первого кадра звука, значит
    // второе нажатие может прийти, пока связь ещё встаёт.
    // wantText: true — «стоп» (итог в поле), false — бросить молча (выросшее
    // остаётся), 'discard' — крестик полосы: сказанное в этой записи уходит из
    // поля. Возвращает, встал ли в поле итог (по нему отправка во время записи
    // решает, отправлять ли).
    live.__finish = async (wantText) => {
      if (finished) return false;
      finished = true;
      clearRecLimit();
      dictBar().stop();
      // Кнопка гаснет в миг нажатия и больше не меняется: всё, что осталось
      // серверу, он доделывает молча. Никакого «занята».
      if (live === me) live = null;
      elMic.classList.remove('is-recording');
      elMic.title = 'Dictate';
      elMic.setAttribute('aria-label', elMic.title);
      // «Договорил» — расшифровать сказанное, даже если связь ещё встаёт: звук
      // с нажатия ждёт в очереди и уйдёт, как только она встанет (Геннадий
      // 23.11.2026: короткая фраза не должна пропадать). Звука не было вовсе —
      // бросаем молча.
      const want = wantText === true && !!(me && (me.heard ? me.heard() : me.isReady()));
      // stop() глушит звук сразу, до всякой сети; микрофон отдаём тут же, а не
      // после ответа, — иначе точка записи горела бы над погасшей кнопкой.
      const pending = want ? me.stop() : (me.abort(), null);
      stream.getTracks().forEach((t) => t.stop());
      if (wantText === 'discard') grower.discard();
      const res = pending ? await pending : null;
      syncButton();
      if (!want) { grower.forget(); return false; }
      if (!res || !res.ok) { grower.forget(); toast('Could not transcribe', { error: true }); return false; }
      const text = (res.text || '').trim();
      if (!text) { grower.forget(); toast('Nothing was recognised'); return false; }
      return placeFinal(text);
    };
    // Ручки уезжают КАК ЕСТЬ: что из них примет распознавалка, решает сервер
    // (_shared/dictation-fields.ts), один на все поверхности. Раньше здесь
    // звался реестр с именами ручек, которых он не понимал, и на сервер
    // уходили одни умолчания — языки, точные слова, описание, режим терялись.
    // Имя модели уже проверено каталогом на нажатии (startRecording).
    const apiModel = dict && dict.model;
    const started = await live.start(cap || stream, {
      model: apiModel,
      knobs: (dict && dict.knobs) || {},
      surface: 'standalone',
      pageType: 'text',
    });
    // Последняя минута (доска 9): предел живой записи называет сервер в «готов»;
    // отсчёт — от начала звука. Останавливает запись по-прежнему сервер
    // (onClosing → endedByServer), полоса только показывает время.
    if (started && !finished && live === me && me.maxDurationMs && me.maxDurationMs() > 0) {
      dictBar().deadline(recStartedAt + me.maxDurationMs());
    }
    if (!started) {
      if (!finished) {
        if (live === me) { live = null; dropKeeper(); }
        stream.getTracks().forEach((t) => t.stop());
        dictBar().stop();
        elMic.classList.remove('is-recording');
        elMic.title = 'Dictate';
        elMic.setAttribute('aria-label', elMic.title);
        syncButton();
      }
    }
  }

  // ── Нажатие раньше микрофона ─────────────────────────────────────────────
  //
  // Геннадий 23.11.2026: «запись должна начинаться моментально везде, всегда».
  // Кнопка и полоса встают В МИГ НАЖАТИЯ — это намерение человека; микрофон
  // (getUserMedia: десятые доли секунды, первый раз дольше) и выбор
  // распознавалки приходят следом, и волна встаёт в полосу, когда пошёл звук.
  // Второе нажатие, крестик или стрелка в это время заканчивают запись молча:
  // записано ещё ничего не было.
  let arming = null;
  function micRecording() {
    elMic.classList.add('is-recording');
    elMic.title = 'Stop dictating';
    elMic.setAttribute('aria-label', elMic.title);
  }
  function micIdle() {
    elMic.classList.remove('is-recording');
    elMic.title = 'Dictate';
    elMic.setAttribute('aria-label', elMic.title);
  }
  function armIntent() {
    const a = { cancelled: false, voice: voiceTarget() };
    arming = a;
    clockPress();
    micRecording();
    WcHaptics.tap();
    // A recording kept as a voice message shows its time (LexDictationBar, `clock`).
    dictBar().start(null, a.voice ? { clock: true } : undefined);
    requestAnimationFrame(() => clockMark('bar'));
    return a;
  }
  // How soon the microphone answers a press, in the console: one line per step, counted from the
  // press (`[Lex] dict start: <step> +<ms> ms`) — the steps of the iPhone's DictationPressClock.
  let clockT0 = 0;
  let clockSeen = null;
  function clockPress() { clockT0 = performance.now(); clockSeen = new Set(); console.debug('[Lex] dict start: press'); }
  function clockMark(step) {
    if (!clockSeen || clockSeen.has(step)) return;
    clockSeen.add(step);
    console.debug(`[Lex] dict start: ${step} +${Math.round(performance.now() - clockT0)} ms`);
  }
  // Запись так и не началась (отказ микрофона, нет каталога): намерение снимается.
  function dropIntent(a) {
    if (arming === a) arming = null;
    if (a.cancelled) return;
    micIdle();
    dictBar().stop();
    syncButton();
  }
  function cancelArming() {
    const a = arming;
    if (!a) return false;
    a.cancelled = true;
    arming = null;
    micIdle();
    dictBar().stop();
    syncButton();
    return true;
  }

  // The first letter of a message or the dictation button: a new chat's session is made while the
  // person writes (wc-backend.js WC_PREPARE). Never awaited; the backend does nothing when nothing
  // is due.
  let wasBegun = false;
  function prepareSend() {
    try { WcBus.call('WC_PREPARE', {}).catch(() => {}); } catch (_) { /* no backend on this page */ }
  }

  async function startRecording() {
    const intent = armIntent();
    prepareSend();
    // The sound from the press (Gennady 23.11.2026: «the start of the phrase is lost»): the audio graph rises
    // now, while the browser opens the microphone, and the microphone goes into it the moment it is open —
    // before the recognizer is chosen. A live session then takes the whole queue
    // (lex-dictation-live.js, «The sound from the press»). A recognizer of files does not need it.
    let cap = null;
    let myKeeper = null;
    try { cap = global.LexDictationLive && global.LexDictationLive.capture ? global.LexDictationLive.capture() : null; }
    catch (err) { console.warn('[wc-composer] no capture at the press:', err && err.message); cap = null; }
    const dropCap = () => { if (cap) { try { cap.close(); } catch (_) { /* noop */ } cap = null; } };
    // Какая распознавалка выбрана и каким путём снимать звук, спрашивается
    // ПАРАЛЛЕЛЬНО с микрофоном, а не после него: каталог распознавалок (строки
    // базы, lex-dictation-catalog.js) обычно уже в памяти, а если нет — его
    // чтение идёт, пока браузер открывает микрофон, и нажатие не ждёт лишнего.
    const choiceP = (async () => {
      let dict = { model: null, knobs: {} };
      try { dict = await global.WcBackend.readDictationKnobs(); } catch (_) { /* умолчания сервера рабочие */ }
      clockMark('settings');
      const route = await global.LexDictationCatalog.route(dict.model, global.LexModelRegistry.defaultDictationModel);
      return { dict, route };
    })();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      clockMark('microphone open');
      // The voice message from the moment the microphone opened, before the recognizer is chosen.
      if (intent.voice && !intent.cancelled) {
        myKeeper = makeKeeper(stream, intent.voice.key);
        if (myKeeper) keeper = myKeeper;
        else dictBar().clock(false);
      }
      if (cap && !intent.cancelled) {
        try { cap.attach(stream); clockMark('capture'); }
        catch (err) { console.warn('[wc-composer] capture refused the microphone:', err && err.message); dropCap(); }
      }
    } catch (err) {
      dropCap();
      const quiet = intent.cancelled;
      dropIntent(intent);
      // The microphone refused (not a missing one): the common card «Lex can't hear you» (wc-mic-card.js) instead of a
      // toast; «Check again» starts this dictation again.
      if (!quiet && global.WcMicCard && WcMicCard.isDenied(err)) {
        WcMicCard.show({ onAgain: () => { if (!recorder && !live && !arming && !locked) startRecording(); } });
        return;
      }
      if (!quiet) toast('No microphone: ' + ((err && err.message) || err), { error: true });
      return;
    }
    // Какая распознавалка выбрана — решает та же ручка, что и в расширении.
    // Живая не пишет файл вовсе, поэтому MediaRecorder ниже ей не нужен.
    const choice = await choiceP;
    clockMark('route');
    // Передумал, пока открывался микрофон: микрофон отдаём, больше ничего.
    if (intent.cancelled) { dropKeeper(myKeeper); dropCap(); stream.getTracks().forEach((t) => t.stop()); return; }
    const route = choice.route;
    if (!route.ok || !route.live) dropCap();
    if (!route.ok) {
      // Без каталога путь угадывать нельзя: живую распознавалку файлом не
      // расшифровать, а файловую — сокетом.
      dropKeeper(myKeeper);
      stream.getTracks().forEach((t) => t.stop());
      dropIntent(intent);
      toast(route.gate === 'login' ? 'Sign in to dictate.' : 'Could not load the list of recognizers. Please try again.', { error: true });
      return;
    }
    const dict = { model: route.model, knobs: (choice.dict && choice.dict.knobs) || {} };
    if (route.live) {
      // Файловый путь живой распознавалке не подходит вовсе: обычная ручка
      // расшифровки отвечает ей «Invalid URL». Поэтому не откатываемся к
      // записи файла молча, а говорим человеку. Случай не выдуманный: вкладка,
      // открытая ещё до выкладки, живого модуля не содержит — и молчаливый
      // откат отправлял бы заведомо мёртвый запрос на каждое нажатие.
      if (!global.LexDictationLive) {
        dropKeeper(myKeeper);
        stream.getTracks().forEach((t) => t.stop());
        dropIntent(intent);
        toast('Live dictation is not loaded here — reload the page', { error: true });
        return;
      }
      // С этого мига запись — живой сессии (live), её и останавливают.
      arming = null;
      const taken = cap;
      cap = null;
      await startLive(stream, dict, taken);
      return;
    }
    let rec;
    try {
      // Распознавалка, которая сжатых файлов не читает (у файловой строки
      // каталога есть частота), получает WAV — общим куском с расширением
      // (lex-dictation-wav.js). Остальные — то, что пишет платформа: webm в
      // Chrome, mp4 в WebKit.
      // Сжатый файл — 64 кбит/с: получас выходит ~15 МБ, меньше предела файла
      // у OpenAI (25 МБ). То же у расширения (dictation.js, REC_BITS_PER_SEC).
      rec = route.wavRate ? global.LexDictationWav.create(stream, route.wavRate)
        : new MediaRecorder(stream, { audioBitsPerSecond: 64000 });
    } catch (err) {
      dropKeeper(myKeeper);
      stream.getTracks().forEach((t) => t.stop());
      dropIntent(intent);
      toast('This browser cannot record audio', { error: true });
      return;
    }
    // The route of files records with MediaRecorder itself: its file is the voice message too, no second recorder.
    if (myKeeper && !route.wavRate) { myKeeper.adopt(); rec.__keeper = myKeeper; }
    arming = null;
    recorder = rec;
    // Куски и начало — свои у каждой записи: пока одна отправляется на
    // расшифровку, следующая уже может писаться, и общий массив они бы делили.
    const myChunks = [];
    const myStartedAt = Date.now();
    recStartedAt = myStartedAt;
    // Чем кончилась эта запись: встал ли итог в поле. Его ждёт отправка во
    // время записи (sendRecording); крестик отвечает «нет» сразу.
    let doneWith;
    rec.__done = new Promise((resolve) => { doneWith = resolve; });
    rec.__stream = stream;
    rec.__doneWith = (v) => doneWith(v);
    rec.ondataavailable = (e) => { if (e.data && e.data.size) myChunks.push(e.data); };
    rec.onstop = async () => {
      // Dictation cancelled (cancelRecording: the field over a dimmed screen closed, В7.64): the microphone is let go,
      // nothing goes to the recognizer and nothing lands in the field.
      if (rec.__cancelled) { if (rec.__keeper) rec.__keeper.drop(); stream.getTracks().forEach((t) => t.stop()); syncButton(); return; }
      // The tracks are released before the network call, not after: a
      // microphone that stays open shows a recording dot for as long as the
      // transcription takes, which reads as "still listening".
      stream.getTracks().forEach((t) => t.stop());
      const durationMs = Date.now() - myStartedAt;
      const blob = new Blob(myChunks, { type: rec.mimeType || 'audio/webm' });
      if (rec.__keeper) rec.__keeper.give(blob, durationMs);
      const cap = capture();
      if (blob.size < cap.minBlobBytes || durationMs < cap.minDurationMs) { syncButton(); doneWith(false); return; }
      doneWith(await transcribe(blob, durationMs));
    };
    rec.start();
    micRecording();
    // Обычная распознавалка: во время записи — только волна, текст после «стоп».
    // Полоса стоит с нажатия (armIntent); с этого мига в ней волна.
    dictBar().listen(stream);
    // Потолок записи — общее правило (lex-dictation-limit.js): микрофон, забытый
    // включённым, платит за каждую минуту тишины, поэтому запись кончается
    // сама так же, как по кнопке, и человеку говорится почему.
    clearRecLimit();
    recLimit = Limit.arm({
      maxMs: route.maxRecordMs,
      isStillMine: () => recorder === rec && rec.state !== 'inactive',
      onFire: (maxMs) => {
        stopRecording();
        toast('Recording stopped: the limit is ' + Limit.label(maxMs) + '.');
      },
    });
    // Последняя минута (доска 9): тот же предел, что у таймера выше.
    if (recLimit && recLimit.maxMs > 0) dictBar().deadline(Date.now() + recLimit.maxMs);
  }

  // Возвращает обещание: встал ли итог этой записи в поле.
  function stopRecording() {
    if (cancelArming()) { dropKeeper(); return Promise.resolve(false); }
    clearRecLimit();
    // The recording kept as a voice message becomes the draft (before the microphone is let go below).
    keepVoice();
    // Живая сессия заканчивается по-своему: файла нет, и «остановить запись»
    // значит «дать серверу договорить с провайдером и вернуть итог».
    if (live && live.__finish) return live.__finish(true);
    // Кнопка гаснет в миг нажатия, а запись отпускается сразу: следующее
    // нажатие начинает новую, пока эта ещё уходит на расшифровку.
    const r = recorder;
    recorder = null;
    elMic.classList.remove('is-recording');
    dictBar().stop();
    if (r && r.state !== 'inactive') r.stop();
    elMic.title = 'Dictate';
    elMic.setAttribute('aria-label', elMic.title);
    return (r && r.__done) || Promise.resolve(false);
  }

  // ── Полоса диктовки (lex-dictation-bar.js) ───────────────────────────────
  //
  // Крестик, волна, стоп и отправка на местах «+», поля, микрофона и круглой
  // кнопки, пока идёт запись. Здесь — только что значат её три кнопки.
  function dictBar() {
    const bar = global.LexDictationBar.attach(elInput, {
      onCancel: cancelRecording,
      onStop: () => { stopRecording(); },
      onSend: sendRecording,
      onLayout: () => { autoGrow(); },
      // Крестик на записи от минуты (доска 8): общий диалог страницы (В7.16), запись
      // идёт, пока он открыт; кончилась сама — полоса закрывает его (dismissAsk).
      ask: (q) => {
        if (askAbort) askAbort.abort();
        const ctl = new AbortController();
        askAbort = ctl;
        return WcUI.confirm(q.title, q.body, { okText: q.discard, cancelText: q.keep, danger: true, signal: ctl.signal })
          .then((v) => { if (askAbort === ctl) askAbort = null; return v === true; });
      },
      dismissAsk: () => { if (askAbort) { askAbort.abort(); askAbort = null; } },
    });
    // The bar's arrow has a hold only while the recording is kept as a voice message (holdRecording).
    if (!barHold && typeof bar.sendButton === 'function') {
      barHold = onLongPress(bar.sendButton(), () => { holdRecording(); }, {
        when: () => !streaming && !!keeper && !!global.LexSendLater,
      });
    }
    return bar;
  }
  let askAbort = null;

  // Крестик: сказанное в ЭТОЙ записи выбрасывается. Обычная распознавалка —
  // звук никуда не уходит вовсе; живая — сессия брошена, её текст уходит из
  // поля. Набранное до записи остаётся.
  function cancelRecording() {
    dropKeeper();
    if (cancelArming()) return;
    clearRecLimit();
    if (live && live.__finish) { live.__finish('discard'); return; }
    const r = recorder;
    recorder = null;
    elMic.classList.remove('is-recording');
    elMic.title = 'Dictate';
    elMic.setAttribute('aria-label', elMic.title);
    dictBar().stop();
    if (!r) return;
    const own = r.__stream;
    r.ondataavailable = null;
    if (r.__keeper) r.__keeper.drop();
    r.onstop = () => { if (own) own.getTracks().forEach((t) => t.stop()); };
    try { if (r.state !== 'inactive') r.stop(); else r.onstop(); } catch (_) { r.onstop(); }
    if (r.__doneWith) r.__doneWith(false);
    syncButton();
  }

  // Стрелка во время записи: остановить, дождаться итога и отправить тем же
  // путём, что обычная стрелка (submit). Итог живой распознавалки ждём не
  // дольше SEND_WAIT_MS (сервер сам ждёт последнее слово 6 с); обычной —
  // сколько идёт расшифровка: без неё текста нет вовсе. Пустой итог — ничего
  // не уходит. Пока идёт ответ, обычная стрелка — «стоп» ответа, поэтому
  // текст тогда остаётся в поле.
  const SEND_WAIT_MS = 10000;
  let sendWaiting = false;
  async function sendRecording() {
    if (sendWaiting) return;
    // The bar's arrow was held (holdRecording): its click is not a send.
    if (barHold && barHold.didFire()) return;
    // A plain send of the bar goes to Lex: the recording is not kept as a voice message.
    dropKeeper();
    sendWaiting = true;
    const wasLive = !!live;
    let placed = false;
    try {
      const done = stopRecording();
      placed = await (wasLive
        ? Promise.race([done, new Promise((resolve) => setTimeout(() => resolve(false), SEND_WAIT_MS))])
        : done);
    } catch (_) { placed = false; }
    sendWaiting = false;
    // While Lex answers the dictated words go too: they wait behind the answer (chat_queue.sql).
    if (!placed) return;
    submit();
  }

  // The bar's arrow held while the recording is kept as a voice message: stop, wait for the words and the draft, then the
  // menu of the held arrow — the voice message and the words go to the person only by its item.
  let barHold = null;
  async function holdRecording() {
    if (sendWaiting) return;
    sendWaiting = true;
    const wasLive = !!live;
    try {
      const done = stopRecording();
      const voice = voicePending;
      await Promise.all([
        wasLive ? Promise.race([done, new Promise((resolve) => setTimeout(() => resolve(false), SEND_WAIT_MS))]) : done,
        voice,
      ]);
    } catch (_) { /* the menu says what there is */ }
    sendWaiting = false;
    if (!streaming) openHold();
  }

  // Dictation cancelled, not finished: the live session is dropped (its grown words are the caller's to take back), the
  // file recording stops without a transcription. The quick field over a dimmed screen (wc-app.js, В7.64) calls it when
  // it closes without sending: «nothing is kept». Not the cross of the dictation bar (cancelRecording above): the cross
  // takes this recording's words out of the field itself.
  function dropRecording() {
    dropKeeper();
    if (cancelArming()) return;
    clearRecLimit();
    if (live && live.__finish) { live.__finish(false); return; }
    const r = recorder;
    recorder = null;
    elMic.classList.remove('is-recording');
    elMic.title = 'Dictate';
    elMic.setAttribute('aria-label', elMic.title);
    dictBar().stop();
    if (r && r.state !== 'inactive') { r.__cancelled = true; r.stop(); }
    if (r && r.__doneWith) r.__doneWith(false);
    syncButton();
  }

  // Растущий кусок держится ЗА СВОИМ ОТРЕЗКОМ, а не «дописывается в конец»:
  // человек может печатать, пока идёт расшифровка. Правило — общее с
  // расширением и айфоном, lex-dictation-grow.js: учёт на ПОЛЕ (одно поле ввода
  // на страницу), каждая запись — его участник; итог прошлой записи, пришедший,
  // пока растёт новая, рост новой не останавливает. Здесь — только мост к полю.
  const growField = global.LexDictationGrow.field();
  function makeGrower() {
    const id = growField.begin();
    const put = (v, focus) => {
      elInput.value = v;
      autoGrow();
      syncButton();
      changed();
      if (focus) elInput.focus();
      // Каретка в конец, иначе следующая буква встанет посреди фразы.
      try { elInput.setSelectionRange(elInput.value.length, elInput.value.length); } catch (_) {}
      // A field taller than its cap scrolls: the newest words are in sight, not
      // the first lines (the caret moved by script does not scroll it).
      elInput.scrollTop = elInput.scrollHeight;
    };
    return {
      // settledLen — сколько первых знаков куска встало набело (живая
      // распознавалка); остальное красится приглушённым, пока поле — ровно
      // наша запись (lex-dictation-bar.js). Нет числа — набело всё.
      push(sofar, settledLen) {
        const v = growField.push(id, sofar, elInput.value || '');
        if (v === null) return;
        put(v, false);
        const settled = Number.isInteger(settledLen) ? Math.min(Math.max(settledLen, 0), sofar.length) : sofar.length;
        dictBar().tail(v, v.endsWith(sofar) ? sofar.length - settled : 0);
      },
      // Итог «стоп»: на место выросшего куска, куска нет — в конец.
      finish(text) { put(growField.finish(id, text, elInput.value || ''), true); },
      // Крестик: кусок этой записи уходит из поля (null — поле не трогать).
      discard() {
        const v = growField.discard(id, elInput.value || '');
        if (v !== null) put(v, true);
      },
      // Итог конца, объявленного сервером: только на место выросшего; старый
      // сервер без потолка в «готов» — не ставим (см. модуль).
      serverFinal(text, hasCap) {
        const v = growField.serverFinal(id, text, elInput.value || '', { hasCap: !!hasCap });
        if (v !== null) put(v, true);
      },
      forget() { growField.forget(id); },
    };
  }

  async function transcribe(blob, durationMs) {
    // Кнопку не трогает: запись кончилась на «стоп», и доезжающий текст —
    // забота сервера и поля, а не кнопки.
    const requestId = (global.crypto && global.crypto.randomUUID)
      ? global.crypto.randomUUID() : String(Date.now()) + Math.random();
    const grower = makeGrower();
    // Подписка заводится ДО отправки и снимается в любом исходе: иначе она
    // пережила бы свой запрос и дописывала бы в поле чужие куски.
    const unsub = WcBus.subscribe((msg) => {
      if (!msg || msg.type !== 'WC_DICTATE_DELTA' || msg.requestId !== requestId) return;
      if (typeof msg.textSoFar === 'string' && msg.textSoFar) grower.push(msg.textSoFar);
    });
    try {
      const base64 = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onloadend = () => { const s = String(r.result || ''); resolve(s.slice(s.indexOf(',') + 1)); };
        r.onerror = () => reject(new Error('read failed'));
        r.readAsDataURL(blob);
      });
      const r = await WcBus.call('WC_DICTATE', { base64, mimeType: blob.type, durationMs, requestId });
      const text = (r && r.text || '').trim();
      if (!text) { toast('Nothing was recognised'); return false; }
      // Не затирает набранное: рос текст — итог встаёт на его место; не рос —
      // дописывается к набранному через пробел.
      grower.finish(text);
      return true;
    } catch (err) {
      // «Сервис занят» уже сказан словами целиком — без приставки.
      toast(err && err.lexBusy ? err.message : 'Could not transcribe: ' + ((err && err.message) || err), { error: true });
      return false;
    } finally {
      unsub();
      // Итога не было (отказ, пустота) — выросшее остаётся как есть.
      grower.forget();
    }
  }

  // ── Voice mode ───────────────────────────────────────────────────────────
  function voiceModeMenu(anchor) {
    // The chosen one wears a tick instead of its own glyph — the menu has two
    // items and no room for a separate state column.
    menu(anchor, [
      {
        label: 'Live conversation',
        icon: voiceMode === 'live' ? 'check' : 'wave',
        onSelect: () => setVoiceMode('live'),
      },
      {
        label: 'Push to talk',
        icon: voiceMode === 'ptt' ? 'check' : 'mic',
        onSelect: () => setVoiceMode('ptt'),
      },
    ]);
  }

  function setVoiceMode(next) {
    voiceMode = next === 'ptt' ? 'ptt' : 'live';
    WcStore.set({ [VOICE_MODE_KEY]: voiceMode });
    syncButton();
    toast(voiceMode === 'ptt' ? 'Push to talk' : 'Live conversation');
  }

  const WcComposer = {
    async init(h) {
      hooks = h;
      elForm = document.getElementById('wc-composer');
      elInput = document.getElementById('wc-input');
      elSend = document.getElementById('wc-send');
      // 'wc-talk', а НЕ 'wc-voice': под вторым именем живёт оверлей голосового
      // экрана, и пока оба назывались одинаково, getElementById отдавал обоим
      // читателям первый в документе — то есть эту кнопку. Экран разговора
      // рисовался ВНУТРЬ неё.
      elVoice = document.getElementById('wc-talk');
      elMic = document.getElementById('wc-mic');
      elPlus = document.getElementById('wc-plus');
      elModeSplit = document.getElementById('wc-mode-split');
      elNote = document.getElementById('wc-composer-note');

      try {
        const stored = await WcStore.one(VOICE_MODE_KEY, 'live');
        voiceMode = stored === 'ptt' ? 'ptt' : 'live';
      } catch (_) { voiceMode = 'live'; }

      elForm.addEventListener('submit', (e) => { e.preventDefault(); submit(); });

      // Holding the arrow opens the chat's own ways of sending (hooks.sendMenu(text) → { head,
      // items: [{label, icon, run(text) → Promise<boolean>}] }): in an order chat of Profi.ru —
      // the text to the client at once, without the model, or at a time (lex-profi.js
      // sendMenu). The menu is the one of the whole of Lex (lex-send-later.js): the chat dims
      // around the field, the arrow gets a ring. An item that took the text clears the field;
      // one that did not (the person closed the sheet, the server refused) leaves it. A chat
      // without such ways has no hold at all: a long press sends as before.
      // Only a chat whose profile has a hold has one (LexComposer.holdWays). The files in the field go with the words
      // where the door carries them (a chat of the folders: `files: 'go'` — the item gets them, uploaded, as
      // run(text, { files }), and they leave the field kept in the bucket); in an order chat they do not go without the
      // model — the head of the menu says so, and they leave the field with the words.
      // An item that stands its text in the chat at the press («Schedule…», the order chat's «Send now») gets the field as
      // it stood, run(text, { field }) (WcAttach.snapshot with paths), and answers 'held': the field's pictures and files
      // leave it kept — the item gives them back on a refusal (Edit) as they were, or drops the ones that went nowhere once
      // its text went (WcAttach.dropHeld; 04.12.2026).
      // Files with no words (Gennady 02.12.2026): in a chat of the folders the hold sends them alone, as a message without
      // a caption; the menu names what goes («Photo», the file's name) instead of the empty text. An order chat: no words —
      // no hold, as before (lex-profi.js sendMenu).
      const textWays = (text) => {
        if (!hooks.sendMenu) return null;
        const ps = partsNow();
        const n = global.WcAttach ? WcAttach.count() : 0;
        const alone = global.LexComposer.filesAlone(ps, text, n);
        if (!text && !alone) return null;
        const what = alone && typeof WcAttach.what === 'function' ? global.LexComposer.filesAloneWords(WcAttach.what()) : '';
        return global.LexComposer.holdWays(ps, hooks.sendMenu(text, alone ? { filesAlone: true, what } : undefined),
          { files: n, words: !!text, what });
      };
      // The voice draft adds its own item first («Send voice to … now»), with or without words in the field.
      const waysOf = (text) => {
        const ways = textWays(text);
        const vw = voiceWay();
        if (!vw) return ways;
        const base = ways && Array.isArray(ways.items) ? ways : { head: (voiceNow() || {}).head || '', items: [] };
        return Object.assign({}, base, { items: [vw].concat(base.items) });
      };
      // The words a held send took leave the field (and, where the door keeps no files, its files too). The voice draft
      // of these words goes with them: it was their recording.
      const clearHeld = (dropFiles) => {
        dropDraft(true);
        elInput.value = '';
        wasBegun = false;
        if (dropFiles && global.WcAttach && typeof WcAttach.clear === 'function') WcAttach.clear();
        autoGrow();
        syncButton();
        changed();
      };
      openHold = () => {
        const text = elInput.value.trim();
        const ways = waysOf(text);
        if (!ways || !ways.items || !ways.items.length || !global.LexSendLater) return;
        global.LexSendLater.menu({
          anchor: elSend,
          align: 'right',
          lit: elForm,
          ring: elSend,
          head: ways.head,
          items: ways.items.map((it) => ({
            label: it.label,
            icon: it.icon,
            run: async () => {
              // «Send voice to … now» (Gennady's «yes» for this recording): the draft leaves the field at the press with
              // the words that were its dictation, and stands at the end of the chat (hooks.sendVoice: the clock, then
              // Retry where it did not go). The files of the field stay: they go with words, not with a voice message.
              if (it.voice) {
                const d = voiceDraft;
                if (!d) return;
                if (elInput.value.trim() === text) clearHeld(false);
                else dropDraft();
                try { await hooks.sendVoice({ blob: d.blob, duration: d.duration }); }
                catch (err) { toast((err && err.message) || 'Not sent.', { error: true }); }
                return;
              }
              let ok = false;
              const go = ways.files === 'go' && !!global.WcAttach && typeof WcAttach.forPerson === 'function';
              // «Send … now» with files (27.11.2026): the text and its files leave the field at the press and stand at
              // the end of the chat with the clock — the window waits for the files (wc-app.js sendToFolder, pending), not
              // the field; a text that did not go has Edit there, which brings the words and files back.
              if (go && it.now && typeof WcAttach.takeForPerson === 'function') {
                const key = typeof WcAttach.chatKey === 'function' ? WcAttach.chatKey() : null;
                const pending = WcAttach.takeForPerson(key);
                if (elInput.value.trim() === text) clearHeld(false);
                try { await it.run(text, { pending }); } catch (err) { toast((err && err.message) || 'Not sent.', { error: true }); }
                return;
              }
              let field = null;   // the field as it stood at the press (WcAttach.snapshot with paths)
              try {
                const key = go && typeof WcAttach.chatKey === 'function' ? WcAttach.chatKey() : null;   // set by wc-app.js
                const files = go ? await WcAttach.forPerson(key) : null;
                field = global.WcAttach && typeof WcAttach.snapshot === 'function' ? WcAttach.snapshot({ paths: true }) : null;
                ok = await it.run(text, Object.assign(files && files.length ? { files } : {}, field ? { field } : {}));
              } catch (err) {
                toast((err && err.message) || 'Not sent.', { error: true });
              }
              // they went with the words, or the press holds them: kept in the bucket for the sender or for a refusal (a
              // file still uploading goes on, held by the press's snapshot)
              if (ok === 'held' && field && typeof WcAttach.holdBusy === 'function') WcAttach.holdBusy(field);
              if (ok === 'held' || (ok && go)) WcAttach.sent();
              if (ok && elInput.value.trim() === text) {
                // The field is cleared whole: in an order chat its files went nowhere and are not left behind (the head
                // said so) — unless the press holds them until the server answers.
                clearHeld(ways.files === 'stay' && ok !== 'held');
              }
            },
          })),
        });
      };
      onLongPress(elSend, () => openHold(), {
        when: () => !streaming && !armedPresetSlot && !!global.LexSendLater
          && !!(waysOf(elInput.value.trim()) || {}).items,
      });

      elInput.addEventListener('input', () => {
        autoGrow(); syncButton(); changed();
        // A message is begun (the field was empty): what its send needs is made ready now (WC_PREPARE).
        const begun = !!elInput.value.trim();
        if (begun && !wasBegun) prepareSend();
        wasBegun = begun;
        // Поле стёрли — взведённая правкой заготовка больше ни к чему.
        if (!elInput.value.trim()) { armPreset(null); editSourceUid = null; }
      });

      // Что делает Enter — решает общий модуль, один на четыре места
      // (`lex-composer-input.js`): на столе отправляет, на телефоне переносит
      // строку, а отправка там остаётся за стрелкой в поле. Подпись на синей
      // клавише ставится оттуда же, чтобы она не обещала отправку, которой не
      // будет.
      //
      // Enter never stops: over an empty field while Lex answers it does nothing (an extra Enter while the first word
      // was awaited threw away a paid answer, 2026-09-13); with words it sends them, and they wait behind the answer
      // (chat_queue.sql, 05.12.2026). Only the square stops.
      elInput.setAttribute('enterkeyhint', LexComposerInput.enterKeyHint());
      elInput.addEventListener('keydown', (e) => {
        if (LexComposerInput.enterSends(e)) {
          e.preventDefault();
          if (streaming && !canSend()) return;
          submit();
        }
      });

      // The plus carries the surface's own menu, exactly as in the extension
      // (config.composerPlusItems). Two items now: what the conversation is
      // BOUND TO — first, and only when there is a binding — and «attach a
      // file». Собирается на КАЖДОЕ открытие: беседа переключается под панелью,
      // и привязка вместе с ней.
      //
      // Раньше привязку показывала отдельная полоска над композером. Она ушла
      // 2026-08-28 вслед за расширением: там полоска осталась только у СВЕЖЕЙ
      // беседы, где привязку ещё можно открепить, а здесь таких не бывает —
      // привязку запечатывает сервер, и полоска показывалась ровно в том
      // случае, который в расширении теперь живёт в этом меню.
      elPlus.addEventListener('click', (e) => {
        // What «+» offers is the profile of the chat (LexComposer.plusItems): the material of the conversation, a
        // picture and a file where the chat takes them, the model. Built at EVERY opening: the conversation changes
        // under the panel, and its binding with it.
        let att = null;
        try { att = hooks.attachedPage && hooks.attachedPage(); } catch (_) { att = null; }
        let tm = null;
        try { tm = hooks.textModel && hooks.textModel(); } catch (_) { tm = null; }
        const items = global.LexComposer.plusItems(partsNow(), {
          attached: att,
          open: (url) => { try { window.open(url, '_blank', 'noopener'); } catch (_) {} },
          image: () => hooks.onAttach(),
          file: hooks.onAttachFile ? () => hooks.onAttachFile() : null,
          model: tm,
          anchor: e.currentTarget,
        });
        // Меню открывается по обычному нажатию, значит и отклик обычный —
        // `tap`. `press` носит долгое удержание (onLongPress выше), и разница
        // между ними здесь смысловая: она говорит пальцу, каким жестом это
        // было вызвано.
        WcHaptics.tap();
        menu(e.currentTarget, items);
      });

      // Кнопка показывает намерение человека, а не состояние соединения:
      // нажал — горит, нажал ещё раз — погасла. Промежуточного «занята» у неё
      // нет, и расшифровка, которая ещё доезжает с прошлого нажатия, новое
      // нажатие не блокирует — она доделывается сама и дописывает свой текст.
      elMic.addEventListener('click', () => {
        if (recorder || live || arming) stopRecording();
        else startRecording();
      });

      // Long press on the round button chooses how talking works; a plain tap
      // does it.
      const voicePress = onLongPress(elVoice, (e) => voiceModeMenu(e.currentTarget || elVoice));
      elVoice.addEventListener('click', () => {
        if (voicePress.didFire()) return;
        hooks.onVoice({ mode: voiceMode });
      });
      // Прямой режим: рука на кнопке голоса — рецепт разговора берётся
      // сейчас, если его ещё нет (wc-voice.js warmDirect; без прямого режима
      // ничего не спрашивается).
      elVoice.addEventListener('pointerenter', () => {
        try { if (global.WcVoice && typeof global.WcVoice.warmDirect === 'function') global.WcVoice.warmDirect(null, 0); } catch (_) {}
      });

      autoGrow();
      syncButton();
      initPresets();

      // The window's size is the field's room and the box's width.
      global.addEventListener('resize', autoGrow);
      if (global.visualViewport) global.visualViewport.addEventListener('resize', autoGrow);
    },

    // Список заготовок из каталога. Зовёт enterApp() — там уже есть токен.
    loadPresets() {
      return loadPresets().catch((err) => console.warn('[wc-composer] presets:', err && err.message));
    },

    setStreaming(on, requestId) {
      streaming = !!on;
      currentRequestId = on ? requestId : null;
      syncButton();
    },

    // The attachment strip changes what "empty" means, so it has to be able to
    // ask for a re-check.
    refresh() { draftStale(); if (elSend) syncButton(); },

    // The profile of the open chat (LexChatProfile; the page gives it at every way into and out of a chat): what the
    // field has is drawn from it (LexComposer.paint), «+» and the held arrow read it.
    setProfile(profile) {
      parts = global.LexComposer.parts(profile);
      draftStale();
      global.LexComposer.paint({
        root: elForm ? elForm.closest('.wc-main') : null,
        presets: elModeSplit, mic: elMic, voice: elVoice,
        newChat: document.getElementById('wc-new-chat'),
      }, parts);
      if (elSend) syncButton();
    },
    parts() { return partsNow(); },

    // Фокус. Правило — в общем модуле, здесь только повод.
    //
    // Без повода (сменили беседу, вернулись из правки хода) на телефоне фокус
    // НЕ ставится: клавиатура закрыла бы ровно ту беседу, которую человек
    // только что открыл — он нажал «прочитать», а получил «печатать».
    //
    // `raiseKeyboard: true` — это ОКНО, которое человек открыл сам: запуск
    // приложения, показ окна на Маке. Там он и пришёл печатать, поэтому
    // клавиатура поднимается сразу и палочка мигает в поле.
    focus(opts) {
      LexComposerInput.focus(elInput, opts);
    },

    // Симметрично focus() — расфокус поля, одна и та же точка для всех, кто
    // должен убрать курсор/клавиатуру (боковая панель бесед).
    blur() {
      LexComposerInput.blur(elInput);
    },

    // Ставить курсор до тех пор, пока каретка не встанет НА САМОМ ДЕЛЕ, и
    // сказать, встала ли. По этому ответу оболочка снимает заставку: показывать
    // человеку экран раньше клавиатуры значит показывать, как он подпрыгивает.
    // Правило и срок — в общем модуле, здесь только поле.
    focusUntilCaret(opts) {
      return LexComposerInput.focusUntilCaret(elInput, opts);
    },

    note(text) { elNote.textContent = text || ''; },

    setVoiceActive(on) {
      voiceActive = !!on;
      syncButton();
    },

    voiceMode() { return voiceMode; },

    // The gear shown in the top bar during a call opens this SAME menu — the
    // brief is explicit that it must be the existing switcher, not a second
    // one. anchor is whatever element the caller wants the menu positioned
    // against (its own button, typically).
    openVoiceModeMenu(anchor) { voiceModeMenu(anchor); },

    // Exposed for the voice module: a spoken turn lands in the same box. opts.quiet — the window
    // fills the field of a chat it opens with the chat's draft: the draft is not told (changed()).
    setText(text, opts) {
      draftStale();
      elInput.value = text || '';
      autoGrow();
      syncButton();
      if (!(opts && opts.quiet)) changed();
      // Поле очистили снаружи (новая беседа, другая беседа) — взведённая
      // правкой заготовка к нему больше не относится.
      if (!elInput.value.trim()) { armPreset(null); editSourceUid = null; }
    },

    // «Edit» вопроса, заданного заготовкой: следующая обычная отправка уйдёт
    // через неё. null — снять.
    armPreset(slotId) { armPreset(slotId || null); },
    // «Edit» вопроса: номер вопроса, с которого начали правку (null — снять).
    armEditSource(uid) { editSourceUid = uid ? String(uid) : null; },

    text() { return elInput.value; },

    // The microphone of the field, pressed from outside it: the capsule of a new chat (wc-app.js, В7.64) opens the field
    // and starts the dictation the field's own button starts. A dictation going on is left as it is.
    dictate() { if (!recorder && !live && !arming && !locked) startRecording(); },
    // A dictation going on is dropped: no transcription, no words (see dropRecording).
    cancelDictation() { if (recorder || live || arming) dropRecording(); },
    isDictating() { return !!(recorder || live || arming); },
    // The voice draft over the field, or null (the checks of the page: dev-tools/check-voice-draft.mjs).
    voiceDraft() { return voiceDraft ? { key: voiceDraft.key, duration: voiceDraft.duration, bytes: voiceDraft.blob.size, type: voiceDraft.blob.type } : null; },

    // The words of the empty field (LexComposerBox.hint): none, except in a field that takes no text at
    // all. lock — the field takes no text (a chat for reading only): it says so at once, takes
    // no typing, and no button of the box works. The field's name for a screen reader stays «Message».
    setHint(words, lock) {
      if (!elInput) return;
      const next = words || '';
      if (elInput.placeholder !== next) elInput.placeholder = next;
      if (elInput.getAttribute('aria-label') !== (next || 'Message')) elInput.setAttribute('aria-label', next || 'Message');
      const was = locked;
      locked = !!lock;
      elInput.disabled = locked;
      if (locked !== was) {
        if (locked) { armPreset(null); editSourceUid = null; LexComposerInput.blur(elInput); }
        syncButton();
      }
    },
  };

  global.WcComposer = WcComposer;
})(typeof self !== 'undefined' ? self : globalThis);
