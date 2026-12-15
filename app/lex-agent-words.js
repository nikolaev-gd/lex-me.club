// lex-agent-words.js — the words of the last action of an agent: one table for the server and both surfaces
// (docs/spec/29-folders.md, «Раздел «Агенты»»; the contract of the base of 22.11.2026).
//
// What it says. An action of an agent (`last_action` of a row of the list, a line of the journal) carries its kind and,
// most often, a subject of its own. The words of the action are its subject; a subject the base did not write — the word
// of its kind (KIND_WORDS); an unknown kind — nothing (the place that draws it says what stands instead).
//
// One file of truth, read as it is by every place that needs it:
//   - the page and the program for the Mac: a script of webchat/index.html (global LexAgentWords), read by wc-agents.js;
//   - the edge functions `folder-agents` and `today`: `import "./lex-agent-words.js"` in agents-list.ts
//     (globalThis.LexAgentWords);
//   - the iPhone: dev-tools/ios-composer-box.mjs puts KIND_WORDS into composer-box.json (key `agentWords`) at every
//     build, AgentWords.kind (AgentsData.swift) reads it.
// dev-tools/test-agent-words.mjs checks that every place reads this file and that no copy is back. A word is changed
// here and nowhere else.
//
// No dependencies, no DOM, no chrome.*.
(function (root) {
  'use strict';

  const KIND_WORDS = {
    summary: 'Call summary', stitch: 'Calls stitched', deal: 'Deal updated', whois: 'Who is this',
    correction: 'Instruction correction', order: 'Profi.ru order', lex_chat: 'Chat in Lex', chat: 'Task chat',
    attachment: 'Attachment read',
  };

  const oneLine = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  // A Profi.ru order number is never shown to Gennady (his rule: the order goes by its title or the client's name). The
  // base's words (an agent's subject, its journal, a question, the name of a person or a deal of the calendar) can carry
  // one: «Татьяна (заказ №96462107)». One rule for the page, the server and the iPhone (today-parts.ts, calendar-read.ts,
  // OrderNoRule.swift): a number after the word «заказ…»/«order» goes whatever its length when a sign stands before it
  // («Заказ №123»), without one from six digits, from three when the number stands as a label (before «:», «—», a bracket, a comma, a
  // dot or the end: «Заказ 123: настройка бота» → «настройка бота»; «Оплатил заказ 1500 ₽», «в заказе 120 позиций» stay); a bare «№»/«#» —
  // from six digits («урок №3», «счёт № 131», «школа №5» stay), or cut short by «…» («№96…», a number a line clipped).
  // A bracket that holds a number goes whole (an unclosed one at the end too: «Елена (заказ №96…» → «Елена»); a bare
  // one goes with its word and the preposition before it («Готово по заказу 96462107.» → «Готово.», «№96462107 — Анна»
  // → «Анна»); the dangling marks left are tidied.
  const ORDER_NO = String.raw`(?:(?<!\p{L})(?:по|к|для|из|на|от|с|в|for|of)\s+)?(?<!\p{L})(?:заказ(?:ами|ах|ам|ов|ом|а|у|е|ы)?|order)(?!\p{L})\s*(?:(?:№|#|no\.?)\s*\d+|\d{6,}|\d{3,5}(?=\s*(?:[:)\]—–,.]|$)))(?:…|\.{3})?|(?:№|#)\s*(?:\d{6,}(?:…|\.{3})?|\d+(?:…|\.{3}))`;
  const ORDER_IN_BRACKETS = new RegExp(String.raw`\s*[(\[][^()\[\]\uE000]*?(?:${ORDER_NO})[^()\[\]\uE000]*?(?:[)\]]|$)`, 'giu');
  const ORDER_BARE = new RegExp(String.raw`(?:${ORDER_NO})`, 'giu');
  // An address stays as it is (a link to the order may hold its number): it is set aside under a mark the steps do not
  // touch (U+E000 n U+E001; a bracket never reaches over it), the words around it are cleaned, the address comes back.
  const URL_PART = /https?:\/\/\S+/g;
  const withoutOrderNo = (text) => {
    const s = String(text == null ? '' : text);
    if (!/\d/.test(s)) return s;
    const urls = [];
    const marked = s.replace(URL_PART, (u) => `\uE000${urls.push(u) - 1}\uE001`);
    const cut = marked.replace(ORDER_IN_BRACKETS, '').replace(ORDER_BARE, '');
    // Nothing cut — the words as they came: the tidying below is only for the marks a cut left dangling.
    if (cut === marked) return s;
    return cut
      .replace(/\(\s*\)|\[\s*\]/g, '')
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
      .replace(/[\s,;:·—–-]+$/u, '')
      .replace(/^[\s,;:·—–-]+/u, '')
      .replace(/\s{2,}/g, ' ')
      .trim()
      .replace(/\uE000(\d+)\uE001/g, (_, n) => urls[Number(n)]);
  };
  const kindWord = (kind) => (Object.prototype.hasOwnProperty.call(KIND_WORDS, kind) ? KIND_WORDS[kind] : '');
  // The words of an action: its subject in one line, else the word of its kind; no action — nothing.
  const actionWords = (x) => (x ? oneLine(withoutOrderNo(x.subject)) || kindWord(x.kind) : '');

  // What the database read off the files of a message and left in its text (10.12.2026, Gennady: «наш разбор, а не слова
  // клиента»): the text on a photo «[фото, текст на нём: …]» — numbered on Profi, «[фото 1, текст на нём: …] [фото 2,
  // текст на нём: …]» — and the text of a document under «[текст файла]», «[полный текст документа «…»]»,
  // «[документ к сообщению №…]» (to the end). The bubble folds it (readOff in lex-profi.js, ProfiDigest.swift on the
  // iPhone); a line of a list drops it: a photo keeps its mark «[фото]», a cut line its mark too (withoutReadings).
  const READ_PHOTO = /\[фото(?: (\d{1,2}))?, текст на нём: ([\s\S]*?)\](?=\s*(?:\[фото(?: \d{1,2})?, текст на нём: |\[(?:текст файла|полный текст документа)|$))/g;
  const READ_DOC = /^\[(?:текст файла|полный текст документа[^\]\n]*|документ к сообщению №[^\]\n]*)\][ \t]*\n?([\s\S]*)$/m;
  const READ_CUT = /\[фото(?: (\d{1,2}))?, текст на нём: [\s\S]*$/;
  const photoMark = (_, n) => (n ? `[фото ${n}]` : '[фото]');
  const withoutReadings = (text) => {
    let s = String(text == null ? '' : text).replace(READ_PHOTO, photoMark).replace(READ_CUT, photoMark);
    const doc = READ_DOC.exec(s);
    if (doc) s = s.slice(0, doc.index);
    return s;
  };

  // Any words the screens show as text (a chat's title, a preview, a question, a row of Today): one line, no order number,
  // nothing the database read off a file.
  const shown = (s) => oneLine(withoutOrderNo(withoutReadings(s)));

  // ORDER_NO is the pattern itself: the iPhone's build takes it into composer-box.json (dev-tools/ios-composer-box.mjs),
  // so the iPhone cuts the same numbers with the same words.
  root.LexAgentWords = { KIND_WORDS, kindWord, actionWords, withoutOrderNo, shown, ORDER_NO, READ_PHOTO, READ_DOC, withoutReadings };
})(typeof window !== 'undefined' ? window : globalThis);
