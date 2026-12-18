// lex-go-words.js — a move through Lex said in words (Gennady 16.12.2026: «открой такого-то человека или переведи меня к
// такому-то агенту … чтобы он сразу открывал»). The words sent from an empty new chat — «открой Маркетолога», «переведи
// меня к агенту Профи», «позови учителя английского», «открой Машу» — open that chat at once, with no turn of the model:
// a new empty chat of the agent, or the chat of the person. Anything else (more words, no name of the list, two names that
// fit) is an ordinary word to Lex, as before. One rule for the page, the Mac app and the iPhone (ios/Lex/Lex/LexGoWords.swift
// repeats it step for step; dev-tools/test-go-words.mjs holds both to dev-tools/fixtures/go-words.json).
//
//   LexGoWords.ask(text)          → { name: [words], agent: bool } — the words ask to go to somebody: the words of the name
//                                   (small letters, ё as е) and whether they said «агент»; null — not a move, a word to Lex
//   LexGoWords.fit(name, words)   → a score (0 — the name does not answer): every word said answers a word of the name, in
//                                   order, the first said the first of the name («Агент» before it aside), by its stem —
//                                   the cases of Russian («Маркетолога», «Машу», «учителю английского») answer the name
//   LexGoWords.pick(list, words, nameOf) → the one item of the list that answers best; null — none, or two answer alike
//
// Why a rule and not the model: a turn of the model is seconds, this is a millisecond (routing before reasoning: the obvious
// command goes by a pattern, everything unclear to the model).
(function (global) {
  'use strict';

  const fold = (s) => String(s == null ? '' : s).toLowerCase().replace(/ё/g, 'е');
  const words = (s) => fold(s).match(/[\p{L}\p{N}]+/gu) || [];

  // Said before the command and after it: they change nothing.
  const LEAD = new Set(['ну', 'слушай', 'чувак', 'типа', 'лекс', 'lex', 'пожалуйста', 'плиз', 'please', 'эй', 'hey', 'так',
    'вот', 'а', 'давай', 'быстро', 'срочно']);
  const TAIL = new Set(['пожалуйста', 'плиз', 'please', 'сюда', 'тут', 'здесь', 'сейчас', 'быстро', 'типа', 'срочно']);
  // The verbs: what they need after them. `to` — «к», «на», «в» or «меня» must follow («переведи на английский» is a word to
  // Lex, «переведи меня к Маркетологу» a move); `me` — only «меня» or «к» («переведи» is a translation without them).
  const VERBS = {
    открой: '', открыть: '', откройте: '', открывай: '', покажи: '', open: '', show: '',
    позови: '', зови: '', подключи: '', подключить: '', вызови: '', call: '',
    перейди: 'to', перейти: 'to', переключи: 'to', переключись: 'to', переключить: 'to', go: 'to', switch: 'to', хочу: 'to',
    переведи: 'me', перекинь: 'me',
  };
  const ME = new Set(['меня', 'me']);
  const TO = new Set(['к', 'ко', 'на', 'в', 'во', 'to']);
  // Between the verb and the name: the chat itself and its kind.
  const BETWEEN = new Set(['меня', 'мне', 'me', 'к', 'ко', 'на', 'в', 'во', 'с', 'со', 'у', 'to', 'with', 'the', 'a',
    'новый', 'новую', 'новое', 'пустой', 'new', 'чат', 'чата', 'чате', 'chat', 'переписку', 'переписка', 'переписке',
    'диалог', 'разговор']);
  const AGENT = new Set(['агент', 'агента', 'агенту', 'агентом', 'агенте', 'agent']);
  const MAX_NAME = 3;
  const MAX_CHARS = 80;

  function ask(text) {
    const raw = String(text == null ? '' : text);
    if (raw.length > MAX_CHARS || /\n/.test(raw.trim())) return null;
    const w = words(raw);
    while (w.length && LEAD.has(w[0])) w.shift();
    while (w.length && TAIL.has(w[w.length - 1])) w.pop();
    if (!w.length || !Object.hasOwn(VERBS, w[0])) return null;
    const need = VERBS[w[0]];
    let i = 1;
    let me = false;
    let to = false;
    let toK = false;
    let agent = false;
    while (i < w.length && (BETWEEN.has(w[i]) || AGENT.has(w[i]))) {
      if (AGENT.has(w[i])) agent = true;
      if (ME.has(w[i])) me = true;
      if (TO.has(w[i])) to = true;
      if (w[i] === 'к' || w[i] === 'ко' || w[i] === 'to') toK = true;
      i += 1;
    }
    if (need === 'to' && !me && !to) return null;
    if (need === 'me' && !me && !toK) return null;
    const name = w.slice(i);
    if (!name.length || name.length > MAX_NAME) return null;
    return { name, agent };
  }

  // Two words, one said and one of a name: do they answer by the stem. The common start must hold at least 3 letters (or the
  // whole of both), lose at most 2 letters of the name and at most 3 of the word said: «машу» — «маша», «маркетолога» —
  // «маркетолог», «английского» — «английский»; «колю» is not «колесников», «марк» not «маркетолог».
  // What is left of both past the common start is an ending of a case — its letters only («марк» is not «мария»: «к»).
  const ENDING = /^[аеиоуыэюяйьмхвг]*$/;
  const ENDING_EN = /^[esi']*$/;
  function stem(said, of) {
    if (said === of) return 2;
    let c = 0;
    while (c < said.length && c < of.length && said[c] === of[c]) c += 1;
    if (c < 3 || c < of.length - 2 || c < said.length - 3) return 0;
    const end = /[a-z]/.test(said) ? ENDING_EN : ENDING;
    return end.test(said.slice(c)) && end.test(of.slice(c)) ? 1 : 0;
  }

  function fit(name, said) {
    let has = words(String(name == null ? '' : name).split(' | ')[0]);
    if (has.length > 1 && AGENT.has(has[0])) has = has.slice(1);
    const q = Array.isArray(said) ? said.map(fold) : words(said);
    if (!q.length || !has.length || q.length > has.length) return 0;
    let score = 0;
    let at = 0;
    for (let k = 0; k < q.length; k += 1) {
      let got = 0;
      while (at < has.length) {
        got = stem(q[k], has[at]);
        at += 1;
        if (got || k === 0) break;
      }
      if (!got) return 0;
      score += got;
    }
    // The whole name said is closer than a part of it.
    return score * 10 + (q.length === has.length ? 1 : 0);
  }

  function pick(list, said, nameOf) {
    let best = null;
    let top = 0;
    let twice = false;
    for (const it of Array.isArray(list) ? list : []) {
      const s = fit(nameOf ? nameOf(it) : it, said);
      if (!s) continue;
      if (s > top) { best = it; top = s; twice = false; } else if (s === top) twice = true;
    }
    return twice ? null : best;
  }

  // ── Commands said in words from anywhere (Gennady 18.12.2026, «чат Lex на любом экране»: «давай напишем такому-то
  // агенту — он под капотом сразу определяет, какому агенту, и открывает меня в его чате»; «напиши такому человеку —
  // открывает чат этого человека»; «найди мне такой-то чат»). No turn of the model for the obvious; everything unclear — to
  // Lex as before.
  //
  //   LexGoWords.command(text) → { do: 'write', agent, words, skip } — «напиши [агенту] <имя>[:] <текст>»: the words after
  //                              the verb (the name and the text, folded), how many words of the text come before them;
  //                              { do: 'find', query } — «найди чат [про|о|с] <что>»: the words of the search as said;
  //                              null — not a command
  //   LexGoWords.split(list, cmd, nameOf) → { item, body } — the longest start of the words (3, 2, 1) that names one item of
  //                              the list, and the text after it as said; null — no item, or no text after the name
  //   LexGoWords.rest(text, n)  → the text after its n-th word, as said (the separators «: , . — -» after it dropped)
  const WRITE = new Set(['напиши', 'написать', 'напишите', 'пиши', 'отправь', 'отправить', 'передай', 'передать', 'write', 'send', 'tell']);
  const FIND = new Set(['найди', 'найти', 'найдите', 'поищи', 'поиск', 'find', 'search']);
  const CHAT = new Set(['чат', 'чаты', 'чата', 'переписку', 'переписка', 'переписки', 'диалог', 'разговор', 'chat', 'chats']);
  const ABOUT = new Set(['про', 'о', 'об', 'обо', 'где', 'с', 'со', 'по', 'about', 'with', 'на', 'тему', 'мне', 'me']);
  const WRITE_TO = new Set(['агенту', 'агент', 'агента', 'agent', 'to', 'в', 'чат', 'чате']);
  const MAX_COMMAND = 2000;

  function rest(text, n) {
    const raw = String(text == null ? '' : text);
    const re = /[\p{L}\p{N}]+/gu;
    let m;
    let k = 0;
    let end = 0;
    while (k < n && (m = re.exec(raw)) !== null) { k += 1; end = m.index + m[0].length; }
    if (k < n) return '';
    return raw.slice(end).replace(/^[\s:,.;—–-]+/u, '').trim();
  }

  function command(text) {
    const raw = String(text == null ? '' : text);
    if (!raw.trim() || raw.length > MAX_COMMAND) return null;
    const w = words(raw);
    let i = 0;
    while (i < w.length && LEAD.has(w[i])) i += 1;
    if (i >= w.length) return null;
    if (WRITE.has(w[i])) {
      let j = i + 1;
      let agent = false;
      while (j < w.length && WRITE_TO.has(w[j])) { if (AGENT.has(w[j])) agent = true; j += 1; }
      if (w.length - j < 2) return null;
      return { do: 'write', agent, words: w.slice(j), skip: j };
    }
    if (FIND.has(w[i])) {
      let j = i + 1;
      while (j < w.length && ABOUT.has(w[j])) j += 1;
      if (j >= w.length || !CHAT.has(w[j])) return null;
      j += 1;
      while (j < w.length && ABOUT.has(w[j])) j += 1;
      const query = rest(raw, j).replace(/[?!.]+$/u, '').trim();
      return query ? { do: 'find', query } : null;
    }
    return null;
  }

  function split(list, cmd, nameOf, raw) {
    if (!cmd || cmd.do !== 'write') return null;
    for (let k = Math.min(MAX_NAME, cmd.words.length - 1); k >= 1; k -= 1) {
      const item = pick(list, cmd.words.slice(0, k), nameOf);
      if (!item) continue;
      // «напиши Коле, что встреча в пять» — the words to Коля are «встреча в пять».
      const body = rest(raw, cmd.skip + k).replace(/^что\s+/iu, '');
      return body ? { item, body: body.charAt(0).toUpperCase() + body.slice(1) } : null;
    }
    return null;
  }

  global.LexGoWords = { ask, fit, pick, words, fold, stem, command, split, rest };
})(typeof window !== 'undefined' ? window : globalThis);
