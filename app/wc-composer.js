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
// ── A voice message to a person (29.11.2026; the choice 14.12.2026) ──────────
// In a chat of a person whose answer goes to Telegram (hooks.voice().can —
// WcHistory.canSendVoice) a press of the microphone dictates as in every chat —
// words into the field, nothing kept; a long press (a right click) opens one
// item at the microphone (LexComposer.micWays), «Record voice message»: a
// voice alone (startVoice), the bar shows the time
// recorded and the wave, no recognizer runs and no words come, and after Stop a
// voice draft stands over the field (LexDictationBar.draft). It goes only by the
// held arrow — «Send voice to … now» in the menu of the held Send (or of the
// bar's arrow; a plain press of either with the draft alone opens that menu),
// which is Gennady's «yes» — through hooks.sendVoice. The draft is not the
// recording of the field's words: words sent (to Lex or to the person) leave it
// in place, a voice sent leaves the words; the trash and sending it take it
// away. Elsewhere the microphone dictates at once, as always.
//
// ── Pause and «record more» (15.12.2026, as Telegram) ───────────────────────
// Stop of a voice message is its pause (the two bars, «Pause recording»): the
// piece becomes the draft. With a draft in the chat a plain press of the
// microphone («Record more») records the next piece — the draft gives way while
// it records, the clock and the limit count the whole message — and the long
// press offers «Dictate text». The next pause joins the pieces into one file
// (lex-voice-join.js: always from the pieces themselves, 8 ms fades at each seam,
// encoded once); until it is joined the old draft stays and the item «Send voice…»
// is not in the menu. The cross during the next piece drops that piece only.
// Every chat has its own draft: another chat hides it, the chat back shows it.
// The iPhone: VoiceDrafts / VoiceJoin (ios/Lex/Lex/VoiceDraft.swift).
(function (global) {
  'use strict';

  const { menu, toast } = WcUI;
  // A failure kept quiet here so that the field goes on tells its place (lex-busy.js, «A failure leaves a trace»).
  const fault = (place, err) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault(place, err); };

  let elForm, elInput, elSend, elVoice, elMic, elPlus, elNote;
  let hooks = {};
  // The field takes no text (a chat that takes no messages now): setHint(…, true).
  let locked = false;
  // What the field of the open chat has (LexComposer.parts of its profile, setProfile): the microphone,
  // the voice button, «new chat», the items of «+», the held arrow. Until a chat gives its profile — the main chat's.
  let parts = null;
  const partsNow = () => parts || (parts = global.LexComposer.parts(null));

  // The words of the field changed — by a key, a dictation, a send, the window: the draft of the chat
  // the field belongs to is the window's (wc-app.js, lex-drafts.js). setText(…, { quiet: true }) — the
  // window filled the field itself (a chat opened with its draft) and is not told. began — words of a dictation: the
  // moment its microphone was pressed (they come after Stop; the draft keeps when it was begun, LexDrafts.began).
  function changed(began) {
    if (typeof hooks.onFieldChange === 'function') {
      try { hooks.onFieldChange(elInput.value, { began }); } catch (e) { console.warn('[wc-composer] field:', e && e.message); fault('draft: the words of the field', e); }
    }
  }
  let streaming = false;
  let currentRequestId = null;
  let voiceActive = false;

  // «Edit» своего вопроса: с какого вопроса начали правку. Отправка несёт его
  // номер, и сервер берёт из того вопроса скрытый блок выбранного слова
  // (Word/Context/Source) — иначе правленый вопрос ушёл бы к Lex без него.
  // The row of action presets under the field is gone (09.12.2026, Gennady: the pills «Native» and «translate» were
  // what was left of the old product; the presets live in the Chrome extension alone). Picked words go as a plain
  // question to Lex (the server reads them from `picks`); a question asked by a preset earlier, edited, goes as a plain one.
  let editSourceUid = null;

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
  // (WcHistory.canSendVoice: by the messenger the answer goes to, the reply line's too), the head and the item of the held menu.
  // hooks.sendVoice({ blob, duration }) — Gennady chose «Send voice to … now»: the window sends it (folder-send) and
  // shows it at the end of the chat, with Retry when it did not go.
  const voiceNow = () => { try { return hooks.voice ? hooks.voice() : null; } catch (_) { return null; } };
  // At the press: is this recording kept as a voice message too → { key } or null.
  function voiceTarget() {
    if (typeof hooks.sendVoice !== 'function' || typeof global.MediaRecorder !== 'function') return null;
    const v = voiceNow();
    return v && v.can && v.key ? { key: String(v.key) } : null;
  }
  // The keeper of one voice recording: a MediaRecorder of its own on the microphone (webm/Opus in Chrome, mp4/AAC in
  // WebKit — what Telegram's side takes). adopt()/give() — another recorder's blob is the recording (kept for a host
  // that records itself; the voice of startVoice is the keeper's own).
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
  // Stop (the pause): the recording becomes a piece of its chat's voice message once its blob is ready — if it is long
  // enough — wherever Stop was pressed (a chat switched meanwhile keeps it for its own chat). The promise settles when
  // the draft is ready to go: the first piece at once, a next one when the pieces are joined (the bar's held arrow waits
  // for it to open its menu with the voice item).
  function keepVoice() {
    const k = keeper;
    keeper = null;
    if (!k) return null;
    const levels = dictBar().levels();
    const p = k.stop().then((res) => {
      const cap = capture();
      if (!res || !res.blob || res.blob.size < cap.minBlobBytes || res.durationMs < cap.minDurationMs) return false;
      return addPiece(k.key, { blob: res.blob, ms: res.durationMs, levels });
    }).catch((err) => { console.warn('[wc-composer] voice draft:', err && err.message); return false; });
    voicePending = p;
    p.finally(() => { if (voicePending === p) voicePending = null; });
    return p;
  }

  // ── The voice drafts, one per chat (15.12.2026) ────────────────────────────
  // key → { key, pieces: [{ blob, ms, levels }], blob, duration, levels, seams, gen, joining, ui }. pieces — every piece
  // recorded between pauses, each its own blob (a join always starts from them); blob/duration/levels — what plays and
  // goes (the one piece, or the pieces joined); gen — grows with every piece and with the trash or a send: a join that
  // ends stale is dropped; ui — the draft over the field while this chat is on the screen and no voice records; began —
  // when its first piece began to record. They live as long as the page.
  const drafts = new Map();
  const hereKey = () => { const v = voiceNow(); return v && v.key ? String(v.key) : null; };
  // The draft of the chat on the screen, or null.
  function draftHere() { const k = hereKey(); const e = k ? drafts.get(k) : null; return e && e.blob ? e : null; }
  // ms of a chat's voice message recorded so far: the clock and the limit of its next piece start there.
  function recordedMs(key) { const e = drafts.get(key); return e ? e.pieces.reduce((n, p) => n + p.ms, 0) : 0; }
  // A voice message records, or its press waits for the microphone.
  const voiceGoing = () => !!(voiceRec || (arming && arming.voice));
  // A paused voice message of this chat can go on: its draft is here and a voice message goes from the chat now.
  function resumable() { return !!draftHere() && !!voiceTarget(); }

  // A piece of a voice recording that paused: the first is the draft of its chat; a next one is joined to the pieces
  // before it (LexVoiceJoin) — the draft before stays (and plays) until the joined file is ready. → Promise<bool>.
  function addPiece(key, piece) {
    let e = drafts.get(key);
    if (!e) {
      e = { key, pieces: [], blob: null, duration: 0, levels: [], seams: [], gen: 0, joining: false, ui: null, began: Date.now() - piece.ms };
      drafts.set(key, e);
    }
    e.pieces.push(piece);
    e.gen += 1;
    if (e.pieces.length === 1) {
      Object.assign(e, { blob: piece.blob, duration: piece.ms / 1000, levels: piece.levels || [], seams: [], joining: false });
      repaint(e);
      return Promise.resolve(true);
    }
    const gen = e.gen;
    const pieces = e.pieces.slice();
    e.joining = true;
    syncButton();   // the item «Send voice…» goes until the join is ready
    const t0 = performance.now();
    const joined = global.LexVoiceJoin ? global.LexVoiceJoin.join(pieces.map((x) => x.blob)) : Promise.resolve(null);
    return joined.then((res) => {
      if (drafts.get(key) !== e || e.gen !== gen) return false;   // trashed, sent, or a newer piece joins
      e.joining = false;
      if (!res) {
        e.pieces.pop();
        toast('What you recorded after the pause could not be added.', { error: true });
        syncButton();
        return false;
      }
      console.debug(`[Lex] voice: ${pieces.length} pieces joined (${res.codec}, ${res.duration.toFixed(2)} s, ${res.blob.size} bytes, ${Math.round(performance.now() - t0)} ms)`);
      Object.assign(e, { blob: res.blob, duration: res.duration, seams: res.seams, rate: res.rate,
        levels: [].concat(...pieces.map((x) => x.levels || [])) });
      repaint(e);
      return true;
    });
  }
  // The draft's sound changed (a piece, a join): its row is drawn again.
  function repaint(e) {
    if (e.ui) { try { e.ui.destroy(); } catch (_) { /* noop */ } e.ui = null; }
    showDraft();
    syncButton();
  }
  // The row over the field shows the draft of the chat on the screen, and none while a voice records (the next piece
  // takes its place, as Telegram's preview does); the drafts of other chats wait without a row (their sound stops).
  function showDraft() {
    const here = draftHere();
    const shown = here && !voiceGoing() ? here : null;
    for (const e of drafts.values()) {
      if (e !== shown && e.ui) { try { e.ui.destroy(); } catch (_) { /* noop */ } e.ui = null; }
    }
    if (shown && !shown.ui) {
      const e = shown;
      e.ui = global.LexDictationBar.draft({
        blob: e.blob, duration: e.duration, levels: e.levels,
        onTrash: () => { dropDraft(e.key); WcHaptics.tap(); },
      });
      if (elForm && elForm.parentNode) elForm.parentNode.insertBefore(e.ui.el, elForm);
    }
    if (elMic && !busy()) micIdle();
  }
  // A chat's voice message goes (the trash, sent): its pieces, its row, a join on its way.
  function dropDraft(key, quiet) {
    const e = drafts.get(key);
    if (!e) return null;
    drafts.delete(key);
    e.gen += 1;
    if (e.ui) { try { e.ui.destroy(); } catch (_) { /* noop */ } e.ui = null; }
    if (!quiet) { showDraft(); syncButton(); }
    return e;
  }
  // The item of the held menu for the draft, or null: the draft of this chat, joined, and a voice message goes from it now.
  function voiceWay() {
    const e = draftHere();
    if (!e || e.joining || typeof hooks.sendVoice !== 'function') return null;
    const v = voiceNow();
    if (!v || !v.can) return null;
    return { label: v.label || 'Send voice now', icon: v.icon || 'send', now: true, voice: true };
  }
  // The menu of the held arrow opened from anywhere (the bar's held arrow, a plain Send with only the draft).
  let openHold = () => {};

  // The box's layout and the field's height — one rule for every surface
  // (../lex-composer-box.js, LexComposerBox.fit): one line while what is typed
  // fits, the text above a row of buttons once it does not or once there is
  // something to send; up to 15 lines, then the text
  // scrolls inside. A field that is not laid out yet (init() runs while the app
  // is still hidden behind the boot skeleton) is left at the stylesheet's
  // height — fit() handles that: writing a 0 back used to slice the hint's
  // descenders off until the first keystroke.
  function autoGrow() {
    global.LexComposerBox.fit(elInput, { canSend: canSend(), room: fieldRoom });
    placePlate();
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
  function canSend() { return canSendText() || (!locked && !!draftHere()); }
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
    syncPlate();
    // A field that takes no text: nothing in the box works — no dictation, no files, no voice.
    elForm.classList.toggle('is-locked', locked);
    if (elMic) elMic.disabled = locked;
    if (elPlus) elPlus.disabled = locked;
    global.WcModelRow.lock(locked);

    // While Lex answers the button is Stop only over an empty field: with words in it, it sends — the message waits on
    // the server for the turn's next step (chat_queue.sql, «as in Claude Code», 05.12.2026).
    global.LexComposer.sendFace(elSend, { streaming: streaming && !canSend() });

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
    // What can be sent decides the layout too, so the box is laid out again
    // after every such change.
    autoGrow();
  }

  async function submit(opts) {
    if (streaming && !canSend()) {
      if (currentRequestId) hooks.onStop(currentRequestId);
      return;
    }
    if (!canSend()) return;
    // The voice draft goes only by the held arrow. A plain Send with nothing but the draft opens that menu (there is
    // nothing for Lex to take); with words it is the plain Send it always was, and the draft stays (it is a voice of its
    // own, not the recording of these words — 14.12.2026).
    if (draftHere() && !canSendText()) { openHold(); return; }
    // A file still on its way to the server does not hold the press (27.11.2026, «sending a file is instant, like a
    // text»): the message stands in the chat at once with the file's card and the clock «In the queue», and goes once
    // the file is in the bucket — the window waits for it (wc-app.js waitFiles), not the field.
    // Picked words in the chat go with the plain send: the window adds them to the turn (`picks`), the server builds
    // the question from them — no preset (09.12.2026).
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
  async function startLive(stream, dict, cap, pressedAt) {
    const grower = makeGrower(homeNow(undefined, pressedAt));
    let finished = false;
    // Сессию закончил сервер, а не человек: потолок (он на сервере), сторож «на
    // связи», остановка воркера функции, уход поставщика, обрыв связи. Кнопка
    // гаснет, плашка говорит почему, выросший текст остаётся, итог сервера
    // встаёт на его место. То же, что в dictation.js, — одно поведение.
    let closedByServer = false;
    const micOff = () => { micIdle(); };
    function endedByServer(info) {
      if (finished) return false;
      finished = true;
      closedByServer = true;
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
      transport: busTransport,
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
      onDelta: (textSoFar, settledLen) => { if (textSoFar) { clockMark('first word'); grower.push(textSoFar, settledLen); if (liveWords) liveWords.text(textSoFar); } },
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
    me.__stream = stream;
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
      micIdle();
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
      // Silence: the bar goes back with nothing said and nothing shown (Gennady 12.12.2026); a failure above is the toast.
      if (!text) { grower.forget(); return false; }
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
        if (live === me) live = null;
        stream.getTracks().forEach((t) => t.stop());
        dictBar().stop();
        micIdle();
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
  // A voice message's Stop is its pause (15.12.2026); idle, the microphone of a chat with a paused voice message records
  // its next piece («Record more»).
  function micRecording(voice) {
    elMic.classList.add('is-recording');
    elMic.title = voice ? 'Pause recording' : 'Stop dictating';
    elMic.setAttribute('aria-label', elMic.title);
  }
  function micIdle() {
    elMic.classList.remove('is-recording');
    elMic.title = resumable() ? 'Record more' : 'Dictate';
    elMic.setAttribute('aria-label', elMic.title);
  }
  // voice — { key, carried } of the chat: the press records a voice message (startVoice), the bar shows its time from
  // `carried` ms (what the paused message holds) and Stop is its pause; null — dictation.
  function armIntent(voice) {
    const a = { cancelled: false, voice: voice || null, at: Date.now() };
    arming = a;
    clockPress();
    micRecording(!!a.voice);
    WcHaptics.tap();
    // A voice message shows its time (LexDictationBar, `clock`) and pauses; a dictation does neither.
    dictBar().start(null, a.voice ? { clock: true, pause: true, carried: a.voice.carried || 0 } : undefined);
    if (a.voice) showDraft();   // the paused draft gives way to its next piece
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
    showDraft();
    syncButton();
  }
  function cancelArming() {
    const a = arming;
    if (!a) return false;
    a.cancelled = true;
    arming = null;
    micIdle();
    dictBar().stop();
    showDraft();
    syncButton();
    return true;
  }

  // The first letter of a message or the dictation button: a new chat's session is made while the
  // person writes (wc-backend.js WC_PREPARE). Never awaited; the backend does nothing when nothing
  // is due.
  let wasBegun = false;
  function prepareSend() {
    try { WcBus.call('WC_PREPARE', {}).catch(() => { /* made ahead: the send makes its own (wc-backend.js tells why) */ }); } catch (_) { /* no backend on this page */ }
  }

  // The dictation: words into the field, no voice kept (a voice message is startVoice).
  async function startRecording() {
    recChat = typeof hooks.recordingChat === 'function' ? hooks.recordingChat() : null;
    const intent = armIntent(null);
    prepareSend();
    // Real-time transcribe: the arrow stands from the press, the words for the eye are heard from the press too.
    const Words = global.LexLiveWords;
    if (liveWords) liveWords.end();
    const words = Words && Words.realTime() ? Words.begin(elForm) : null;
    liveWords = words;
    // The sound from the press (Gennady 23.11.2026: «the start of the phrase is lost»): the audio graph rises
    // now, while the browser opens the microphone, and the microphone goes into it the moment it is open —
    // before the recognizer is chosen. A live session then takes the whole queue
    // (lex-dictation-live.js, «The sound from the press»). A recognizer of files does not need it.
    let cap = null;
    try { cap = global.LexDictationLive && global.LexDictationLive.capture ? global.LexDictationLive.capture() : null; }
    catch (err) { console.warn('[wc-composer] no capture at the press:', err && err.message); cap = null; }
    if (words) words.hear(cap);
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
        WcMicCard.show({ onAgain: () => { if (!busy() && !locked) startRecording(); } });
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
    if (intent.cancelled) { dropCap(); stream.getTracks().forEach((t) => t.stop()); return; }
    const route = choice.route;
    // The microphone went away under the recording (the headphones off, the device gone): a WAV would go on with silence to its
    // Stop, the bar still up, and all he said after it would be nowhere. It ends as by Stop, what was said gets its words, and he
    // is told — a voice message does the same (startVoice).
    stream.getAudioTracks().forEach((t) => t.addEventListener('ended', () => {
      if ((recorder && recorder.__stream === stream) || (live && live.__stream === stream)) {
        stopRecording();
        syncPlate();
        toast('The microphone was disconnected: the recording stopped here.', { error: true });
      }
    }));
    // A file recognizer that reads WAV records the press's capture too (lex-dictation-wav.js): the start of the phrase is in it.
    if (!route.ok || !(route.live || route.wavRate)) dropCap();
    if (!route.ok) {
      // Без каталога путь угадывать нельзя: живую распознавалку файлом не
      // расшифровать, а файловую — сокетом.
      stream.getTracks().forEach((t) => t.stop());
      dropIntent(intent);
      toast(route.gate === 'login' ? 'Sign in to dictate.' : 'Could not load the list of recognizers. Please try again.', { error: true });
      return;
    }
    const dict = { model: route.model, knobs: (choice.dict && choice.dict.knobs) || {} };
    if (words && !route.live) words.listen({ stream, model: Words.twin(route.model), knobs: dict.knobs, transport: busTransport });
    if (route.live) {
      // Файловый путь живой распознавалке не подходит вовсе: обычная ручка
      // расшифровки отвечает ей «Invalid URL». Поэтому не откатываемся к
      // записи файла молча, а говорим человеку. Случай не выдуманный: вкладка,
      // открытая ещё до выкладки, живого модуля не содержит — и молчаливый
      // откат отправлял бы заведомо мёртвый запрос на каждое нажатие.
      if (!global.LexDictationLive) {
        stream.getTracks().forEach((t) => t.stop());
        dropIntent(intent);
        toast('Live dictation is not loaded here — reload the page', { error: true });
        return;
      }
      // С этого мига запись — живой сессии (live), её и останавливают.
      arming = null;
      const taken = cap;
      cap = null;
      await startLive(stream, dict, taken, intent.at);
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
      rec = route.wavRate ? global.LexDictationWav.create(stream, route.wavRate, cap)
        : new MediaRecorder(stream, { audioBitsPerSecond: 64000 });
      cap = null;   // the recording's own from here
    } catch (err) {
      dropCap();
      stream.getTracks().forEach((t) => t.stop());
      dropIntent(intent);
      toast('This browser cannot record audio', { error: true });
      return;
    }
    arming = null;
    recorder = rec;
    // Куски и начало — свои у каждой записи: пока одна отправляется на
    // расшифровку, следующая уже может писаться, и общий массив они бы делили.
    const myChunks = [];
    const myStartedAt = Date.now();
    const myHome = homeNow(undefined, intent.at);   // the words of this recording are this chat's, whatever the field holds at its Stop
    recStartedAt = myStartedAt;
    // Чем кончилась эта запись: встал ли итог в поле. Его ждёт отправка во
    // время записи (sendRecording); крестик отвечает «нет» сразу.
    let doneWith;
    rec.__done = new Promise((resolve) => { doneWith = resolve; });
    if (words) { words.waits = true; rec.__done.then(() => words.end()); }   // the clean words stand in the field (or there are none): the draft goes
    rec.__stream = stream;
    rec.__doneWith = (v) => doneWith(v);
    // Its sound goes onto the disk while he speaks: a window gone before its Stop leaves it, and its words come at the next start.
    // A WAV and a webm alone: asked for in pieces, WebKit's mp4 is a fragmented one, and there are recognizers that read only its first
    // piece — it is recorded whole. The recorder names its container only once it runs, so it is asked then, not by a number of start().
    const Kept = global.WcDictationKept;
    const webm = () => !route.wavRate && /webm/i.test(rec.mimeType || '');
    const tape = Kept && Kept.tape ? Kept.tape({ get key() { return myHome.key; }, type: rec.mimeType || 'audio/webm', rate: route.wavRate }) : null;
    rec.__tape = tape;
    if (tape) rec.onsound = (pcm) => tape.add(pcm);
    rec.ondataavailable = (e) => { if (e.data && e.data.size) { myChunks.push(e.data); if (tape && webm()) tape.add(e.data); } };
    rec.onstop = async () => {
      // Dictation cancelled (cancelRecording: the field over a dimmed screen closed, В7.64): the microphone is let go,
      // nothing goes to the recognizer and nothing lands in the field.
      if (rec.__cancelled) { stream.getTracks().forEach((t) => t.stop()); syncButton(); return; }
      const line = words ? words.finish() : null;   // the live recognizer says its last words from this moment, not after the file is made
      // The tracks are released before the network call, not after: a
      // microphone that stays open shows a recording dot for as long as the
      // transcription takes, which reads as "still listening".
      stream.getTracks().forEach((t) => t.stop());
      const durationMs = Date.now() - myStartedAt;
      const blob = new Blob(myChunks, { type: rec.mimeType || 'audio/webm' });
      const cap = capture();
      if (blob.size < cap.minBlobBytes || durationMs < cap.minDurationMs) { if (tape) tape.end(); syncButton(); doneWith(false); return; }
      doneWith(await transcribe(blob, durationMs, myHome, tape, line, words && words.writes() ? 'hole' : 'ordinary'));
    };
    rec.start();
    const asking = tape && !route.wavRate ? setInterval(() => {
      if (rec.state === 'inactive') clearInterval(asking); else if (webm()) rec.requestData();
    }, 2000) : null;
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

  // ── A voice message alone (14.12.2026) ───────────────────────────────────
  // «Record voice message» of the microphone's menu: the keeper's MediaRecorder is the whole recording — no capture of
  // the press for a recognizer, no catalog, no WC_PREPARE, no WC_DICTATE: nothing goes to a server until Gennady sends
  // the draft. The bar shows the time and the wave of this stream; the ordinary limit of a recording stops it
  // (Limit.arm without a number of a recognizer — the registry's), with the last-minute countdown. Stop, the
  // microphone again, the limit → the voice draft (keepVoice); the cross → nothing kept. With a paused voice message in
  // the chat it records the next piece (15.12.2026): the clock starts at what the draft holds, the limit is what is left of
  // the ordinary one, the cross drops this piece only.
  let voiceRec = null;   // { stream } of the voice recording going on
  // Is anything recording or about to: the dictation (file or live), a press not yet heard, a voice message.
  const busy = () => !!(recorder || live || arming || voiceRec);
  async function startVoice() {
    const target = voiceTarget();
    if (!target) { toast('A voice message cannot go from this chat now.', { error: true }); return; }
    const carried = recordedMs(target.key);
    const cap = Number(capture().maxDurationMs) || 0;
    if (carried > 0 && cap > 0 && carried + (Number(capture().minDurationMs) || 0) >= cap) {
      toast('This voice message is at the limit of ' + Limit.label(cap) + '.', { error: true });
      return;
    }
    const intent = armIntent({ key: target.key, carried });
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      clockMark('microphone open');
    } catch (err) {
      const quiet = intent.cancelled;
      dropIntent(intent);
      if (!quiet && global.WcMicCard && WcMicCard.isDenied(err)) {
        WcMicCard.show({ onAgain: () => { if (!busy() && !locked) startVoice(); } });
        return;
      }
      if (!quiet) toast('No microphone: ' + ((err && err.message) || err), { error: true });
      return;
    }
    // Changed his mind while the microphone opened: it is let go, nothing else.
    if (intent.cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
    const k = makeKeeper(stream, target.key);
    if (!k) {
      stream.getTracks().forEach((t) => t.stop());
      dropIntent(intent);
      toast('This browser cannot record audio', { error: true });
      return;
    }
    arming = null;
    keeper = k;
    const me = { stream };
    voiceRec = me;
    // The microphone taken away under it (another app, the device gone): the voice pauses into its draft, as a call
    // pauses it on the iPhone — what was said stays.
    stream.getAudioTracks().forEach((t) => t.addEventListener('ended', () => {
      if (voiceRec !== me) return;
      console.debug('[Lex] voice: the microphone ended, paused into the draft');
      stopRecording();
    }));
    recStartedAt = Date.now();
    clockMark('voice');
    dictBar().listen(stream);
    clearRecLimit();
    recLimit = Limit.arm({
      // The limit is for the whole message: a next piece gets what is left of it.
      maxMs: carried > 0 && cap > carried ? cap - carried : undefined,
      isStillMine: () => voiceRec === me,
      onFire: (maxMs) => {
        stopRecording();
        toast('Recording stopped: the limit is ' + Limit.label(carried > 0 && cap ? cap : maxMs) + '.');
      },
    });
    if (recLimit && recLimit.maxMs > 0) dictBar().deadline(Date.now() + recLimit.maxMs);
  }
  // The voice recording ends: the microphone, the bar and the button let go. keep — Stop (the keeper's blob becomes the
  // draft); false — the cross (nothing kept).
  function endVoice(keep) {
    const me = voiceRec;
    if (!me) return false;
    voiceRec = null;
    clearRecLimit();
    // The keeper stops its recorder first: the last piece of the sound is in the blob before the tracks end.
    if (keep) keepVoice(); else dropKeeper();
    me.stream.getTracks().forEach((t) => t.stop());
    micIdle();
    dictBar().stop();
    showDraft();   // the draft before the pause is back (a new piece joins it when its blob is ready)
    syncButton();
    return true;
  }

  // A press of the microphone — the field's button: recording — it stops (a voice message pauses); a paused voice message
  // in the chat — its next piece («Record more», 15.12.2026); otherwise the dictation at once, in every chat (Gennady
  // 14.12.2026).
  let micMenu = null;
  let micMenuClosedAt = 0;
  function pressMic() {
    if (busy()) { stopPressed(); return; }
    if (locked) return;
    // The press that closed the menu (a press outside it) does not dictate.
    if (performance.now() - micMenuClosedAt < 400) return;
    if (resumable()) { startVoice(); return; }
    startRecording();
  }
  // A long press or a right click of the microphone, not recording: the menu of the two modes of the dictation and, where a
  // voice message goes to the person, «Record voice message» (LexComposer.micWays). The item records at once; the mode picked
  // is kept (lex-live-words.js). → whether the menu opened.
  let micMenuAt = 0;
  function micVoiceMenu() {
    if (busy() || locked) return false;
    const Words = global.LexLiveWords;
    const ways = global.LexComposer.micWays(!!voiceTarget(), resumable(), !!(Words && Words.realTime()));
    // A long press of a finger brings the system's contextmenu too: one menu for the one gesture.
    if (performance.now() - micMenuAt < 800) return true;
    micMenuAt = performance.now();
    micMenu = menu(elMic, ways.flatMap((w) => [w.apart ? { separator: true } : null, {
      label: w.label,
      icon: w.icon,
      note: w.note,
      checked: w.checked,
      // Inside the press of the item: the microphone is asked within the person's gesture (WebKit).
      onSelect: () => {
        if (busy() || locked) return;
        if (w.way === 'voice') { startVoice(); return; }
        if (Words) Words.realTime(w.way === 'live');
        if (w.way === 'live' && global.WcDirect) global.WcDirect.ready().then((d) => d.warm()).catch(() => {});   // the way straight to its recognizer, for the presses to come
        startRecording();
      },
    }]).filter(Boolean), { label: 'Microphone', onClose: () => { micMenuClosedAt = performance.now(); micMenu = null; } });
    return true;
  }

  // Возвращает обещание: встал ли итог этой записи в поле (голосовое — всегда нет: слов у него нет).
  function stopRecording() {
    if (cancelArming()) { dropKeeper(); return Promise.resolve(false); }
    if (endVoice(true)) return Promise.resolve(false);
    clearRecLimit();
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
    micIdle();
    return (r && r.__done) || Promise.resolve(false);
  }

  // ── A recording pinned to its chat: the plate «→ Name» (В7.157; Gennady 14.12.2026, the canvas «Низ чата айфона», board 9)
  //
  // The field is one per window: a chat opened while a dictation runs takes the field, and the words of the dictation grow
  // in the draft of their own chat (makeGrower). Then the plate over the buttons, 8 over the box, names that chat: a click
  // leads back (the recording goes on there); the arrow sends the words to Lex in that chat and the chat on the screen stays
  // (hooks.sendAway — the page's send of a message behind an answer, sendQueued); Stop leads there, the words in its field.
  // The page keeps its Stop of an answer on the round button: it has no strip to free. Lengths and flags in the log only.
  let recChat = null;   // the chat of the recording as the page named it at the press (hooks.recordingChat): key, title, go
  let plate = null;
  // The words of a real-time recording for the eye (lex-live-words.js): the arrow and the panel, in the chat of the recording.
  let liveWords = null;
  const busTransport = {
    call: (type, payload) => WcBus.call(type, payload).catch(() => null),
    subscribe: (fn) => WcBus.subscribe(fn),
  };
  const awayNow = () => !!(recChat && busy() && !voiceRec && fieldKeyNow() !== recChat.key);
  function stopPressed() {
    const away = awayNow() ? recChat : null;
    // The words of an ordinary dictation come seconds after Stop: its chat opens now, they come into its field. A live
    // one's have grown in that chat's draft already: it opens with the final in it.
    const soon = !live;
    const go = () => {
      syncPlate();
      if (away && typeof away.go === 'function') { console.debug('[Lex] dict: Stop away, to its chat'); away.go(); }
    };
    const done = stopRecording();
    if (soon) go(); else Promise.resolve(done).then(go);
  }
  function syncPlate() {
    if (liveWords) liveWords.show(!recChat || fieldKeyNow() === recChat.key);
    if (!awayNow()) { if (plate) plate.hidden = true; return; }
    if (!plate) {
      plate = document.createElement('button');
      plate.type = 'button';
      plate.className = 'wc-return-plate';
      plate.id = 'wc-return-plate';
      plate.appendChild(document.createElement('span')).className = 'wc-return-plate-pill';
      plate.addEventListener('click', (e) => {
        e.preventDefault();
        if (recChat && typeof recChat.go === 'function') { console.debug('[Lex] dict: the plate pressed'); recChat.go(); }
      });
      (elForm.parentElement || elForm).appendChild(plate);
    }
    const name = String(recChat.title || 'Lex');
    plate.firstChild.textContent = `→ ${name}`;
    plate.setAttribute('aria-label', `Back to ${name}`);
    plate.hidden = false;
    placePlate();
  }
  // Centred over the buttons of the box while it fits them; wider — it ends where they end and grows left, no wider than
  // the box (a long name is cut with «…», the arrow stays).
  function placePlate() {
    if (!plate || plate.hidden) return;
    const host = plate.offsetParent || plate.parentElement;
    if (!host) return;
    // The buttons on the right as they stand: while it records, Stop and the arrow of the bar; else the box's own.
    const shown = (sel) => [...(elForm.parentElement || elForm).querySelectorAll(sel)].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
    const btns = shown('.lex-dictation-stop, .lex-dictation-send');
    const rs = btns.length ? btns : shown('.wc-composer-right');
    if (!rs.length) return;
    const r = { left: Math.min(...rs.map((b) => b.left)), right: Math.max(...rs.map((b) => b.right)) };
    r.width = r.right - r.left;
    const h = host.getBoundingClientRect();
    const f = elForm.getBoundingClientRect();
    plate.style.maxWidth = `${Math.round(f.width)}px`;
    plate.style.bottom = `${Math.round(h.bottom - f.top)}px`;   // the button's 8 under the pill: the pill 8 over the box
    const w = plate.offsetWidth;
    const end = w <= r.width ? r.left + r.width / 2 + w / 2 : r.right;
    plate.style.right = `${Math.round(h.right - end)}px`;
  }

  // ── Полоса диктовки (lex-dictation-bar.js) ───────────────────────────────
  //
  // Крестик, волна, стоп и отправка на местах «+», поля, микрофона и круглой
  // кнопки, пока идёт запись. Здесь — только что значат её три кнопки.
  function dictBar() {
    const bar = global.LexDictationBar.attach(elInput, {
      onCancel: cancelRecording,
      onStop: stopPressed,
      onSend: sendRecording,
      onLayout: () => { autoGrow(); },
      // The recording is over: its words stand until its text is in the field (rec.__done: transcribe asks them for it first); no recorder
      // got that far — they go now.
      onOff: () => { const w = liveWords; if (!w) return; w.freeze(); if (!w.waits) w.end(); },
      // No words until Stop (Gennady 14.12.2026): he dictates to Lex up to half an hour and needs the text only to edit
      // it or to send it to a person. The windows of the extension (dictation.js) keep the words growing over the bar.
      hideText: true,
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
        when: () => !!keeper && !!global.LexSendLater,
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
    if (endVoice(false)) return;
    clearRecLimit();
    if (live && live.__finish) { live.__finish('discard'); return; }
    const r = recorder;
    recorder = null;
    micIdle();
    dictBar().stop();
    if (!r) return;
    const own = r.__stream;
    if (r.__tape) r.__tape.end();
    r.ondataavailable = null;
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
  // The arrow is a ring until the words come (STANDARD.md В7.175, LexBusy.sendRing): over the round button of the field, in the
  // chat where it was pressed. ringKey — that chat; its field taken by another one drops the ring (fieldMoved).
  const ANSWER_WAIT_MS = 3000;   // Stop of the answer stands on the same button: the ring gives it back after this
  let ring = null;
  let ringKey = null;
  let ringBack = 0;
  function ringGo(seconds, quick) {
    if (!ring) ring = global.LexBusy.sendRing(elSend.parentElement, { filled: () => elSend.dataset.off === '0' });
    ringKey = fieldKeyNow();
    ring.go(seconds, quick);
    clearTimeout(ringBack);
    if (streaming) ringBack = setTimeout(() => ring.end(false), ANSWER_WAIT_MS);
  }
  function ringEnd(sent) { clearTimeout(ringBack); if (ring) ring.end(sent); }
  function ringOff() { clearTimeout(ringBack); if (ring) ring.off(); }
  async function sendRecording() {
    if (sendWaiting) return;
    // The bar's arrow was held (holdRecording): its click is not a send.
    if (barHold && barHold.didFire()) return;
    // A voice message has no words for Lex: the arrow stops it and opens the menu of the draft, as a plain Send over a
    // field with the draft alone does — nothing is lost, nothing goes without the item.
    if (voiceRec || (arming && arming.voice)) { holdRecording(); return; }
    sendWaiting = true;
    const wasLive = !!live;
    const chat = recChat;
    const home = homeNow();
    const away = awayNow() ? recChat : null;   // pressed in another chat: the words go to theirs, this chat stays
    let placed = false;
    // The words stay hidden through the final and the send: no frame of the field between them (14.12.2026). Pressed in another
    // chat, the words are not this field's: it shows what it holds at once.
    const bar = dictBar();
    if (!away) bar.holdQuiet();
    ringGo(bar.seconds(), !!(liveWords && liveWords.ready()));   // his words are written already: a short ring, however long he spoke
    try {
      const done = stopRecording();
      placed = await (wasLive
        ? Promise.race([done, new Promise((resolve) => setTimeout(() => resolve(false), SEND_WAIT_MS))])
        : done);
    } catch (_) { placed = false; }
    sendWaiting = false;
    // While Lex answers the dictated words go too: they wait behind the answer (chat_queue.sql). submit() empties the
    // field before its first await; nothing sent — the field shows what it holds.
    // Another chat took the field while the words were on their way: they go to Lex in theirs, not this field's words.
    const left = !away && fieldKeyNow() !== home.key;
    homes.delete(home);
    if (placed && (away || left)) { if (typeof hooks.sendAway === 'function') hooks.sendAway(away || chat); }
    else if (placed) submit();
    ringEnd(placed);   // in the frame of the send
    bar.releaseQuiet();
    syncPlate();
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
    openHold();
  }

  // Dictation cancelled, not finished: the live session is dropped (its grown words are the caller's to take back), the
  // file recording stops without a transcription. The quick field over a dimmed screen (wc-app.js, В7.64) calls it when
  // it closes without sending: «nothing is kept». Not the cross of the dictation bar (cancelRecording above): the cross
  // takes this recording's words out of the field itself.
  function dropRecording() {
    dropKeeper();
    if (cancelArming()) return;
    if (endVoice(false)) return;
    clearRecLimit();
    if (live && live.__finish) { live.__finish(false); return; }
    const r = recorder;
    recorder = null;
    micIdle();
    dictBar().stop();
    if (r && r.__tape) r.__tape.end();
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
  // Whose the field is (wc-app.js `fieldKey`): a recording belongs to the chat whose field it began in. Another chat took
  // the field meanwhile (a chat switch while it records or while its words are on their way) — its words never land in
  // that chat's field: they grow in the draft of their own chat (hooks.draftOf / hooks.wordsElsewhere), as the iPhone's
  // pinned recording does (DictationPin.swift, 15.12.2026). Before this the final was appended to the new chat's field.
  const fieldKeyNow = () => (typeof hooks.fieldKey === 'function' ? hooks.fieldKey() : null);
  // The chat a recording belongs to: { key, began — its press }. A new chat gets its key while its recording runs or while its words are on their
  // way (the conversation is made for the dictation, wc-app.js adoptFieldKey): the same chat under a new key (fieldRenamed).
  // Before (15–29.12.2026) the words of a new chat's dictation went to the draft of the next «New chat», the field stayed empty.
  const homes = new Set();
  function homeNow(key, pressedAt) {
    const h = { key: key !== undefined ? key : fieldKeyNow(), began: pressedAt || Date.now() };
    homes.add(h);
    return h;
  }
  function makeGrower(homeAt) {
    const id = growField.begin();
    const home = homeAt || homeNow();
    let away = null;   // the field of the recording's chat once another chat holds the field
    const isHere = () => away === null && (home.key === null || fieldKeyNow() === home.key);
    const current = () => {
      if (isHere()) return elInput.value || '';
      if (away === null) {
        const d = typeof hooks.draftOf === 'function' ? hooks.draftOf(home.key) : null;
        away = (d && d.text) || '';
        console.debug('[Lex] dict: the field went to another chat, the words stay with theirs');
      }
      return away;
    };
    const put = (v, focus) => {
      if (!isHere()) {
        away = v;
        if (typeof hooks.wordsElsewhere === 'function') hooks.wordsElsewhere(home.key, v, home.began);
        return;
      }
      elInput.value = v;
      autoGrow();
      syncButton();
      changed(home.began);
      if (focus) elInput.focus();
      // Каретка в конец, иначе следующая буква встанет посреди фразы.
      try { elInput.setSelectionRange(elInput.value.length, elInput.value.length); } catch (_) { /* a field off the screen takes no caret */ }
      // A field taller than its cap scrolls: the newest words are in sight, not
      // the first lines (the caret moved by script does not scroll it).
      elInput.scrollTop = elInput.scrollHeight;
    };
    return {
      // settledLen — сколько первых знаков куска встало набело (живая
      // распознавалка); остальное красится приглушённым, пока поле — ровно
      // наша запись (lex-dictation-bar.js). Нет числа — набело всё.
      push(sofar, settledLen) {
        const v = growField.push(id, sofar, current());
        if (v === null) return;
        put(v, false);
        if (!isHere()) return;
        const settled = Number.isInteger(settledLen) ? Math.min(Math.max(settledLen, 0), sofar.length) : sofar.length;
        dictBar().tail(v, v.endsWith(sofar) ? sofar.length - settled : 0);
      },
      // Итог «стоп»: на место выросшего куска, куска нет — в конец. quiet — курсор остаётся, где был.
      finish(text, quiet) { put(growField.finish(id, text, current()), !quiet); },
      // Крестик: кусок этой записи уходит из поля (null — поле не трогать).
      discard() {
        const v = growField.discard(id, current());
        if (v !== null) put(v, true);
      },
      // Итог конца, объявленного сервером: только на место выросшего; старый
      // сервер без потолка в «готов» — не ставим (см. модуль).
      serverFinal(text, hasCap) {
        const v = growField.serverFinal(id, text, current(), { hasCap: !!hasCap });
        if (v !== null) put(v, true);
      },
      forget() { growField.forget(id); homes.delete(home); },
    };
  }

  // The words of a recording by the recognizer. `later` — asked for again (wc-dictation-kept.js): the money goes to its own
  // chat, and no conversation is opened for it.
  async function wordsOf(rec, requestId, later) {
    const base64 = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onloadend = () => { const s = String(r.result || ''); resolve(s.slice(s.indexOf(',') + 1)); };
      r.onerror = () => reject(new Error('read failed'));
      r.readAsDataURL(rec.blob);
    });
    const whose = !later ? {} : /^__lex_[a-z]+__\d+$/.test(String(rec.key || '')) ? { chatKey: rec.key } : { noChat: true };
    const r = await WcBus.call('WC_DICTATE', { base64, mimeType: rec.blob.type, durationMs: rec.durationMs, requestId, ...whose });
    return (r && r.text || '').trim();
  }
  const newRequestId = () => ((global.crypto && global.crypto.randomUUID) ? global.crypto.randomUUID() : String(Date.now()) + Math.random());

  // The words of a recording that waited (no network at its Stop, the window closed before they came): into the field of the
  // chat it was said for, or that chat's draft; the cursor stays where it is.
  function landKept(key, text) {
    const grower = makeGrower(homeNow(key));
    grower.finish(text, true);
    grower.forget();
    toast('The words of a recording kept offline are in its chat’s field.');
  }

  // Real-time transcribe (Gennady 31.12.2026): his words were written while he spoke; `line` — LexLiveWords.finish: a promise of the whole
  // text, null in it — there is a hole. The last words come in 0.2 s, 0.5 at the worst; later than LINE_WAIT_MS the ordinary recognizer is
  // asked as well, and the first whole text is the text. The iPhone: LiveDictation+AfterStop.swift.
  const LINE_WAIT_MS = 600;
  const LATE = Symbol('late');
  const firstText = (line, asked) => new Promise((resolve, reject) => {
    line.then((said) => { if (typeof said === 'string') resolve(said); });
    asked.then(resolve, (err) => { line.then((said) => (typeof said === 'string' ? resolve(said) : reject(err))); });
  });
  // From Stop or the arrow to the words, the time Gennady counts by (31.12.2026), in the watch of speed: «live» — the live recognizer had
  // written them, «hole» — it had not the whole, or was late, and the ordinary one was asked, «ordinary» — the mode «Transcribe»; with the seconds of the
  // recording. The iPhone: LexSpeed.said.
  function timed(at, how, durationMs, ok) {
    const speed = global.LexBusy && global.LexBusy.speed;
    if (!speed || !speed.act) return;
    const a = speed.act('dictation', { at }), why = `${how} ${Math.floor(durationMs / 1000)}`;
    if (ok) a.fresh(true, why, performance.now()); else a.fail(why);
  }
  async function transcribe(blob, durationMs, home, tape, line, mode) {
    const pressedAt = performance.now();
    // Кнопку не трогает: запись кончилась на «стоп», и доезжающий текст —
    // забота сервера и поля, а не кнопки.
    const requestId = newRequestId();
    const grower = makeGrower(home);
    const Kept = global.WcDictationKept;
    const soon = line ? await Promise.race([line, new Promise((r) => setTimeout(() => r(LATE), LINE_WAIT_MS))]) : null;
    if (typeof soon === 'string') {
      if (tape) tape.end();   // the text is here: nothing of the sound is kept
      if (soon) { grower.finish(soon); timed(pressedAt, 'live', durationMs, true); } else grower.forget();
      return !!soon;
    }
    // Подписка заводится ДО отправки и снимается в любом исходе: иначе она
    // пережила бы свой запрос и дописывала бы в поле чужие куски.
    const unsub = WcBus.subscribe((msg) => {
      if (!msg || msg.type !== 'WC_DICTATE_DELTA' || msg.requestId !== requestId) return;
      if (typeof msg.textSoFar === 'string' && msg.textSoFar) grower.push(msg.textSoFar);
    });
    try {
      // The recording stays in this browser until its words are here (wc-dictation-kept.js).
      const rec = { get key() { return home.key; }, durationMs, blob, tape };
      const ask = (r) => (soon === LATE ? firstText(line, wordsOf(r, requestId)) : wordsOf(r, requestId));
      const text = await (Kept ? Kept.hold(rec, ask) : ask(rec));
      if (!text) return false;   // silence: nothing shown (12.12.2026)
      // Не затирает набранное: рос текст — итог встаёт на его место; не рос —
      // дописывается к набранному через пробел.
      grower.finish(text);
      timed(pressedAt, mode, durationMs, true);
      return true;
    } catch (err) {
      timed(pressedAt, mode, durationMs, false);
      // «Сервис занят» уже сказан словами целиком — без приставки.
      const why = err && err.lexBusy ? err.message : 'Could not transcribe: ' + ((err && err.message) || err);
      toast(!Kept || (err && err.lexNotKept) ? why : Kept.offline(err) && !(err && err.lexSignIn)
        ? 'No connection. The recording is kept; its words come into this chat’s field when the network is back.'
        : why.replace(/\.?$/, '.') + ' The recording is kept; its words come into this chat’s field later.', { error: true });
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
      elNote = document.getElementById('wc-composer-note');

      try {
        const stored = await WcStore.one(VOICE_MODE_KEY, 'live');
        voiceMode = stored === 'ptt' ? 'ptt' : 'live';
      } catch (_) { voiceMode = 'live'; }
      // The recordings whose words have not come yet (wc-dictation-kept.js): asked for again, into their own chats.
      if (global.WcDictationKept) WcDictationKept.start({ ask: (rec) => wordsOf(rec, newRequestId(), true), land: landKept,
        gone: (rec) => toast(`The recognizer did not take a recording of ${Limit.label(Math.max(1, Math.round(rec.durationMs / 60000)) * 60000)} for a week: it is let go.`, { error: true }) });

      elForm.addEventListener('submit', (e) => { e.preventDefault(); submit(); });

      // Holding the arrow opens the chat's own ways of sending (hooks.sendMenu(text) → { head,
      // items: [{label, icon, run(text) → Promise<boolean>}] }): in an order chat of Profi.ru —
      // the text to the client at once, without the model, or at a time (lex-profi.js
      // sendMenu). The menu is the one of the whole of Lex (lex-send-later.js): the chat dims
      // around the field, the arrow gets a ring. An item that took the text clears the field;
      // one that did not (the person closed the sheet, the server refused) leaves it. Every chat
      // whose field takes words adds «Send to new chat» last (15.12.2026, newChatOf below); a
      // field with nothing for any way has no hold at all: a long press sends as before.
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
      // «Send to new chat» (Gennady 15.12.2026): every chat whose field takes words adds it after its own ways — the words and
      // files of the field go as the first message of a new chat of Lex (LexComposer.newChatWay; wc-app.js sendToNewChat).
      // hooks.newChatFrom() says what of this chat takes it away: a line over the field, the field of a new chat already.
      const newChatOf = (text) => {
        if (typeof hooks.toNewChat !== 'function') return null;
        const from = (typeof hooks.newChatFrom === 'function' && hooks.newChatFrom()) || {};
        return global.LexComposer.newChatWay(partsNow(), { words: !!text, files: global.WcAttach ? WcAttach.count() : 0,
          locked, line: !!from.line, fresh: !!from.fresh });
      };
      // The voice draft adds its own item first («Send voice to … now»), with or without words in the field; «Send to new
      // chat» comes last, under a line. All of them stand while Lex answers here too (Gennady 29.12.2026: «чтобы я мог
      // отвечать полноценно во время того, как он думает» — till then only «Send to new chat» stood, under a Reply nothing
      // at all, and a hold went to Lex as a tap): a tap waits behind the answer, a hold goes to the person at once and the
      // answer goes on.
      const waysOf = (text) => {
        const ways = textWays(text);
        const vw = voiceWay();
        const nc = newChatOf(text);
        if (!nc) {
          if (!vw) return ways;
          const base = ways && Array.isArray(ways.items) ? ways : { head: (voiceNow() || {}).head || '', items: [] };
          return Object.assign({}, base, { items: [vw].concat(base.items) });
        }
        const base = ways && Array.isArray(ways.items) ? ways : { head: vw ? ((voiceNow() || {}).head || '') : '', items: [] };
        const own = vw ? [vw].concat(base.items) : base.items.slice();
        return Object.assign({}, base, { items: own.concat(own.length ? [{ separator: true }] : [], [nc]) });
      };
      // The words a held send took leave the field (and, where the door keeps no files, its files too). The voice draft
      // stays: it is not the recording of these words (14.12.2026).
      const clearHeld = (dropFiles) => {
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
          items: ways.items.map((it) => (it.separator ? { separator: true } : {
            label: it.label,
            icon: it.icon,
            run: async () => {
              // When he began what stands in the field, read before it leaves: the text to a person goes with it (an answer
              // of Lex that ended since is not read yet and stays in sight, 30.12.2026).
              const began = (typeof hooks.fieldBegan === 'function' && hooks.fieldBegan()) || 0;
              // «Send to new chat» (Gennady 15.12.2026): the words, pictures and files of the field leave it at the press —
              // this chat's draft is empty then — and go as the first message of a new chat of Lex (hooks.toNewChat,
              // wc-app.js sendToNewChat): a turn of the model, never a send to the person. A picture still being read is
              // waited for, as a plain send waits for it.
              if (it.newChat) {
                if (global.WcAttach && typeof WcAttach.pictures === 'function') await WcAttach.pictures();
                const images = global.WcAttach ? WcAttach.take() : [];
                const files = global.WcAttach ? WcAttach.takeFiles() : [];
                if (elInput.value.trim() === text) clearHeld(false);
                try { await hooks.toNewChat(text, { images, files }); }
                catch (err) { toast((err && err.message) || 'Not sent.', { error: true }); }
                return;
              }
              // «Send voice to … now» (Gennady's «yes» for this recording): the draft leaves the field at the press and
              // stands at the end of the chat (hooks.sendVoice: the clock, then Retry where it did not go). The words and
              // files of the field stay: they are not this voice (14.12.2026).
              if (it.voice) {
                const d = draftHere();
                if (!d || d.joining) return;
                dropDraft(d.key);
                try { await hooks.sendVoice({ blob: d.blob, duration: d.duration, began: d.began, fieldBegan: began }); }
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
                try { await it.run(text, { pending, began }); } catch (err) { toast((err && err.message) || 'Not sent.', { error: true }); }
                return;
              }
              let field = null;   // the field as it stood at the press (WcAttach.snapshot with paths)
              try {
                const key = go && typeof WcAttach.chatKey === 'function' ? WcAttach.chatKey() : null;   // set by wc-app.js
                const files = go ? await WcAttach.forPerson(key) : null;
                field = global.WcAttach && typeof WcAttach.snapshot === 'function' ? WcAttach.snapshot({ paths: true }) : null;
                ok = await it.run(text, Object.assign({ began }, files && files.length ? { files } : {}, field ? { field } : {}));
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
      // The hold (a finger, the mouse held 480 ms) and a right click of the arrow open the same menu, as the Send of Telegram
      // Desktop opens its send menu on a right click (tdesktop menu_send.cpp, QEvent::ContextMenu) and a long press on the
      // phone. Only while the arrow stands (not the square of Stop) and the chat has a way for what the field holds.
      const holdable = () => !!global.LexSendLater && !(streaming && !canSend())
        && !!(waysOf(elInput.value.trim()) || {}).items;
      // Ctrl and the button of a Mac's mouse is its right button: the menu opens by `contextmenu` at once, so the hold under
      // it does not start, and the click that may follow it does not send (as the held button of a draft, lex-message.js).
      // Registered before the hold's own listeners: its `when` reads it at the same pointerdown.
      let ctrlDown = false;
      let menuByClickAt = -1e9;
      elSend.addEventListener('pointerdown', (e) => { ctrlDown = !!e.ctrlKey; });
      elSend.addEventListener('click', (e) => {
        if (performance.now() - menuByClickAt < 1000) { e.preventDefault(); e.stopPropagation(); menuByClickAt = -1e9; }
      }, true);
      const sendHold = onLongPress(elSend, () => openHold(), { when: () => !ctrlDown && holdable() });
      elSend.addEventListener('contextmenu', (e) => {
        // The arrow has no menu of the browser's. A long touch brings `contextmenu` too: the hold opens the menu there. The
        // mark of a hold is not asked for the mouse: a hold let go over the menu it opened never clears it on the arrow
        // (glaz 15.12.2026: a right click after a held press opened nothing).
        e.preventDefault();
        if (e.pointerType === 'touch' || e.pointerType === 'pen' || (e.pointerType !== 'mouse' && sendHold && sendHold.didFire())) return;
        if (!holdable()) return;
        menuByClickAt = performance.now();
        openHold();
      });

      elInput.addEventListener('input', () => {
        autoGrow(); syncButton(); changed();
        // A message is begun (the field was empty): what its send needs is made ready now (WC_PREPARE).
        const begun = !!elInput.value.trim();
        if (begun && !wasBegun) prepareSend();
        wasBegun = begun;
        // Поле стёрли — правка вопроса больше ни к чему.
        if (!elInput.value.trim()) editSourceUid = null;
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
          // A dictation with its words hidden: Enter is the bar's arrow (what is not seen is not sent half-said).
          if (elInput.parentElement && elInput.parentElement.classList.contains('is-dictation-quiet')) { sendRecording(); return; }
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
          open: (url) => { try { window.open(url, '_blank', 'noopener'); } catch (_) { /* the browser gives no window */ } },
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
      // A press dictates; a long press (a right click) — the menu of a voice message where one goes (micVoiceMenu).
      const micPress = onLongPress(elMic, () => { micVoiceMenu(); });
      elMic.addEventListener('click', () => { if (micPress.didFire()) return; pressMic(); });
      elMic.addEventListener('contextmenu', (e) => { if (micVoiceMenu()) e.preventDefault(); });

      // Long press on the round button chooses how talking works; a plain tap
      // does it.
      const voicePress = onLongPress(elVoice, (e) => voiceModeMenu(e.currentTarget || elVoice));
      // a right click (Ctrl and the button of a Mac's mouse) is the mouse's long press, as at the microphone and Send
      // (19.12.2026, «every item does what it says»: the right click on the voice opened nothing)
      elVoice.addEventListener('contextmenu', (e) => { e.preventDefault(); voiceModeMenu(elVoice); });
      elVoice.addEventListener('click', () => {
        if (voicePress.didFire()) return;
        hooks.onVoice({ mode: voiceMode });
      });
      // Прямой режим: рука на кнопке голоса — рецепт разговора берётся
      // сейчас, если его ещё нет (wc-voice.js warmDirect; без прямого режима
      // ничего не спрашивается).
      elVoice.addEventListener('pointerenter', () => {
        try { if (global.WcVoice && typeof global.WcVoice.warmDirect === 'function') global.WcVoice.warmDirect(null, 0); } catch (err) { fault('voice: its recipe ahead', err); }
      });

      autoGrow();
      syncButton();

      // The window's size is the field's room and the box's width.
      global.addEventListener('resize', autoGrow);
      if (global.visualViewport) global.visualViewport.addEventListener('resize', autoGrow);
    },

    setStreaming(on, requestId) {
      streaming = !!on;
      currentRequestId = on ? requestId : null;
      syncButton();
    },

    // The attachment strip changes what "empty" means, so it has to be able to
    // ask for a re-check.
    refresh() { if (elSend) { showDraft(); syncButton(); } },

    // Another chat took the field (wc-app.js takeField): a recording of the chat left names it in the plate (В7.157).
    fieldMoved() {
      if (!elSend) return;
      // Another chat took the field while the words of the arrow are on their way: they go in their own chat, and this field shows
      // what it holds — no ring in it.
      if (sendWaiting && fieldKeyNow() !== ringKey) { ringOff(); dictBar().releaseQuiet(); }
      syncPlate(); showDraft();
    },

    // The profile of the open chat (LexChatProfile; the page gives it at every way into and out of a chat): what the
    // field has is drawn from it (LexComposer.paint), «+» and the held arrow read it.
    setProfile(profile) {
      parts = global.LexComposer.parts(profile);
      if (elSend) showDraft();
      global.LexComposer.paint({
        root: elForm ? elForm.closest('.wc-main') : null,
        mic: elMic, voice: elVoice,
        newChat: document.getElementById('wc-new-chat'),
        modelRow: document.getElementById('wc-model-row'),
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
      if (elSend) showDraft();
      elInput.value = text || '';
      autoGrow();
      syncButton();
      if (!(opts && opts.quiet)) changed();
      // Поле очистили снаружи (новая беседа, другая беседа) — правка вопроса
      // к нему больше не относится.
      if (!elInput.value.trim()) editSourceUid = null;
    },

    // The chat of the field got its key (a new chat's conversation was made): its recordings are that chat's still.
    fieldRenamed(from, to) { for (const h of homes) if (h.key === from) h.key = to; if (ringKey === from) ringKey = to; },

    // «Edit» вопроса: номер вопроса, с которого начали правку (null — снять).
    armEditSource(uid) { editSourceUid = uid ? String(uid) : null; },

    text() { return elInput.value; },

    // The microphone of the field, pressed from outside it: the capsule of a new chat (wc-app.js, В7.64) opens the field
    // and starts the dictation the field's own button starts. A dictation going on is left as it is.
    // The dictation at once — never the next piece of a paused voice message (that is the field's own microphone).
    dictate() { if (!busy() && !locked) startRecording(); },
    // A dictation or a voice recording going on is dropped: no transcription, no words, no draft (see dropRecording).
    cancelDictation() { if (busy()) dropRecording(); },
    isDictating() { return busy(); },
    // The voice draft over the field, or null (the checks of the page: dev-tools/check-voice-draft.mjs).
    // pieces — recorded between pauses; joining — the pieces are being joined (no «Send voice…» meanwhile); seams — the
    // sample index (at `rate`) where each piece after the first begins in the joined sound.
    voiceDraft() {
      const e = draftHere();
      return e ? { key: e.key, duration: e.duration, bytes: e.blob.size, type: e.blob.type, pieces: e.pieces.length,
        pieceSec: e.pieces.map((p) => p.ms / 1000), joining: e.joining, seams: (e.seams || []).slice(), rate: e.rate || null,
        shown: !!e.ui } : null;
    },
    // The sound of that draft itself, or of its piece `i` (the checks decode them in the page), or null.
    voiceDraftBlob(i) { const e = draftHere(); return !e ? null : (Number.isInteger(i) ? (e.pieces[i] || {}).blob || null : e.blob); },
    // Every chat's voice draft is let go (the checks start clean).
    dropVoiceDrafts() { for (const k of [...drafts.keys()]) dropDraft(k, true); if (elSend) { showDraft(); syncButton(); } },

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
        if (locked) { editSourceUid = null; LexComposerInput.blur(elInput); }
        syncButton();
      }
    },
  };

  global.WcComposer = WcComposer;
})(typeof self !== 'undefined' ? self : globalThis);
