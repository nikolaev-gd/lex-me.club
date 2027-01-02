// lex-turn-id.js — номер операции и уиды реплик, которые из него считаются.
//
// ЗАЧЕМ ЭТОТ ФАЙЛ СУЩЕСТВУЕТ. Строку реплики в public.video_chat_turns пишут
// двое: приложение своим пушем и сервер по ходу ответа. Сходятся они в ОДНУ
// строку только через уникальный индекс по (account_id, video_id, turn_uid),
// то есть только если обе стороны выдали один и тот же уид. Разойдись правило —
// на каждый пузырь придётся по две строки, и каждый ход будет виден в беседе
// дважды.
//
// Прецедент прямой и уже оплаченный: правило legacyUid живёт одновременно в
// video-threads.js и в бэкфилле chat_turns_uid_sync.sql, и шапка той миграции
// называет их совпадение условием безопасности — разойдись они, первая же
// синхронизация задвоила бы всю историю. Здесь то же самое делается ещё раз, и
// поэтому правило лежит в одном файле на обе браузерные поверхности, а не в
// двух похожих строчках в разных концах репозитория.
//
// Копий этого правила в проекте всё равно больше одной, и это не недосмотр:
// у айфона нет ни строчки общего кода с браузерными поверхностями (Swift), а
// у сервера — SQL. Три языка, три записи одного правила:
//
//   здесь                                    — расширение и веб-страница
//   ios/Lex/Lex/ChatStore.swift, opTurnIds   — айфон
//   supabase/migrations/chat_turns_server_rules.sql, lex_turn_begin — сервер
//
// Меняешь правило — меняешь все три, одной задачей.

(function (global) {
  'use strict';

  // Номер операции — метка ОДНОГО нажатия человека. Чеканится в момент
  // нажатия и НЕ перечеканивается при повторе отправки: перегенерация убила бы
  // всю схему — сервер опознаёт повтор именно по нему и на повторе не идёт к
  // модели второй раз. Та же формулировка стоит у голосового reportId в
  // background.js, и она там не для красоты.
  // The one generator of the number of a press on the page (12.12.2026): LexSection.newOpId, LexDraftBox.newOp and
  // WcHistory call it. Any number keeps the one rule of every door (op_id_one_rule.sql, _shared/op-id.ts).
  function newOpId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  // Уиды пары реплик. Никакого хеширования: turn_uid — колонка text, и
  // составные строковые уиды в ней уже живут (legacy:<ключ>:<номер>).
  function userTurnUid(opId) { return `${opId}:u`; }
  function assistantTurnUid(opId) { return `${opId}:a`; }
  // The quick reply to a message sent while Lex works (chat_quick_reply.sql, 02.01.2027): a turn of its own between the message and
  // the answer of the work. quickOpOf — the number of its message, '' for any other turn.
  function quickTurnUid(opId) { return `${opId}:q`; }
  function quickOpOf(uid) { const m = /^(.+):q$/.exec(typeof uid === 'string' ? uid : ''); return m ? m[1] : ''; }

  // Время авторства пары. Метки ОБЯЗАНЫ различаться: порядок ленты везде —
  // authored_at по возрастанию, а при равной метке тайбрейк идёт по уиду. ':a'
  // меньше ':u', то есть на совпавшей миллисекунде ответ учителя встал бы ПЕРЕД
  // вопросом человека. Пока уиды были случайными, тайбрейк был просто лотереей
  // и в глаза не бросался; с предсказуемыми уидами он стал бы стабильно
  // неправильным. Разводим явно.
  function turnAuthoredAt(pressedAt) {
    const base = Number.isFinite(Number(pressedAt)) ? Number(pressedAt) : Date.now();
    return { userAt: base, assistantAt: base + 1 };
  }

  // Строка, которую ЗАВОДИТ СЕРВЕР, узнаётся по форме уида: <opId>:u / <opId>:a
  // у текстового хода (lex_turn_begin), voice:<item_id> у реплики разговора
  // (lex_voice_turn). Приложение реплик больше не пишет (шаг 9 схемы), и это
  // единственное, что ему нужно знать о строке: есть ли она на сервере вообще.
  // Есть — можно доложить путь вложения (attach_to_turn) и снять обмен
  // (hide_turns); нет (случайный uuid — ход, который сервер не вёл: правка
  // вопроса без номера операции, листалка вариантов, голос на Gemini) — на
  // сервере такой реплики нет и стучаться некуда.
  function isServerTurnUid(uid) {
    const s = typeof uid === 'string' ? uid : '';
    return /:[uaq]$/.test(s) || s.indexOf('voice:') === 0;
  }

  // «СТОП» — ПО КАКОМУ НОМЕРУ СКАЗАТЬ СЕРВЕРУ, СКОЛЬКО ЗНАКОВ ЧЕЛОВЕК УВИДЕЛ (lex_turn_stopped).
  //
  // Номер хода известен с нажатия: его чеканит поверхность (newOpId). Ждать заголовка ответа
  // («ход ведёт сервер», x-lex-server-turn) нельзя: до 23.11.2026 стоп стучался только после
  // него, и стоп, нажатый раньше, не доходил до сервера ни с одной поверхности — сервер дописывал
  // ответ целиком (чат группы WhatsApp: стоп через 0,6 с после отправки, ответ пришёл весь).
  // Теперь стоп уходит по номеру нажатия всегда, кроме хода, о котором заголовок прямо сказал
  // «не сервер» (строки хода нет, стучаться некуда). Сервер помнит стоп, пришедший раньше, чем он
  // занял номер, и тогда не зовёт модель вовсе (supabase/migrations/chat_stop_before_start.sql).
  //
  //   led    — что сказал заголовок: true, false или null (ещё не пришёл);
  //   opId   — номер хода: названный сервером, а до него — номер нажатия.
  // Возвращает номер, по которому стучаться, или null.
  //
  // То же правило на айфоне — ChatStore.stop (Swift): три языка, одно правило, как и у уидов выше.
  function stopOp(led, opId) {
    if (led === false) return null;
    const op = typeof opId === 'string' ? opId.trim() : '';
    return op || null;
  }

  global.LexTurnId = { newOpId, userTurnUid, assistantTurnUid, quickTurnUid, quickOpOf, turnAuthoredAt, isServerTurnUid, stopOp };
})(typeof self !== 'undefined' ? self : this);
