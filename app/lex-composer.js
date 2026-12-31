// lex-composer.js — the field under a chat: which of its parts stand and what its buttons offer, ONE rule for every
// chat of Lex (docs/spec/21-chat-canvas.md, «Поле ввода и отправка»; plan PLAN-CHAT-UNIFY, stage 3, part «б»).
//
// What stands in the field is the profile of the chat (LexChatProfile, supabase/functions/_shared/lex-chat-profile.js:
// `field`, `send`, `hold`, `stop`), never a class of the page, a computed style or a check of the kind of the chat in
// place: the row of presets, the microphone, the button of a talk by voice, «new chat» over the chat, the items of «+»
// (the material of the conversation, a picture, a file, the model), the held arrow (to a person now, or at a time where
// the door of the chat has one), the round button that is Send or Stop. The page's field (webchat/wc-composer.js) asks
// this; the iPhone reads the same table (ChatProfile.swift, ChatScreen's field). The markup and the sizes of the box are
// lex-composer-box.*; Enter and the caret — lex-composer-input.js; the dictation engine — lex-dictation-*.js.
//
// No chrome.*, no ids of a page: the elements come from the caller, so that the extension's windows (chat-surface.js)
// may take it too. LexComposer gives:
//   parts(profile) → { kind, field, presets, mic, voice, newChat, material, image, file, model, files, hold, send, stop,
//       door, filesGo }
//       what the field of a chat of this profile has; no profile (the table did not load) — the main chat's.
//   paint(els, parts) → parts — every part the profile does not give is off (data-profile-off), the rest on:
//       els = { root (data-chat-kind), presets, mic, voice, newChat, modelRow (an element or a list) }
//   plusItems(parts, o) → the items of «+» in their order: o = { attached: { url, label, iconUrl } | null, image(),
//       file(), model: { label, open(anchor), levels?, effort?, pick?(effort), row? } | null, anchor, open(url) } — the
//       model is two rows: «Models» (open) and the model now with its levels as a submenu; `row` — the model and its levels
//       stand in the row under the field (webchat/wc-model-row.js, a computer): «Models» alone
//   levelRow(levels, now, stay) → the levels that stand as buttons in that row, in their order: «medium» and higher that the
//       model has, and a lower one only while it is the level now (or `stay` — it was, and the mouse is still on the row)
//   levelWord(level) → its word there: «X High»
//   refuseFiles(parts) → null, or the one refusal of an attachment (a choice, a paste, a drop, a send)
//   dropWords(parts, max) → { takes, title, note } — what the zone of dragged files promises in this chat
//   holdWays(parts, ways, o) → the ways the held arrow offers, or null: only where the profile has a hold; o.files —
//       how many files lie in the field. A chat whose door carries them (parts.filesGo: a chat of the folders,
//       folder-send — LexChatProfile.filesOf) sends them with the words: the head says how many go (`files: 'go'`); an
//       order chat sends the words only (profi_send_text: the site of Profi.ru takes words), and the head says so
//       (FILES_STAY, `files: 'stay'`); o.words false — the field has files alone, and o.what (filesAloneWords) names what
//       goes in the head instead of «with N files»
//   filesAlone(parts, words, files) → does the held arrow open on files with no words: only where the door carries them
//   filesAloneWords(list) → «Photo», the name of the one file, «N files»: what goes when the field has no words
//   sendFace(el, { streaming, can }) → the round button: an arrow (Send) or a square (Stop), its title and its words
//   folded(parts, sending) → the slot of the voice is empty: nothing to send and no voice button in this chat (its place
//       stays — the slot never changes its size, so the field does not move)
//   micWays(canVoice, resumes, realTime) → what a LONG press (or a right click) of the microphone, not recording, offers in
//       every chat: the two modes of the dictation (Gennady 30.12.2026, lex-live-words.js) — { way: 'text' } «Transcribe» and
//       { way: 'live' } «Real-time transcribe», the picked one checked — and, in a chat whose answer goes to Telegram,
//       { way: 'voice' } «Record voice message» after a line (`apart`): a voice message alone, no words. Every item records at
//       once; a plain press dictates in the mode picked last. resumes — a paused voice message stands in the chat (its
//       draft): the plain press records its next piece («Record more», Telegram's way, 15.12.2026), so no mode is checked
//       and the voice is the press itself. The iPhone: MicChoice (ChatScreen+VoiceDraft.swift)
//   newChatWay(parts, o) → the item «Send to new chat» of the held arrow (Gennady 15.12.2026), or null. Every chat whose
//       field takes words has it (parts.field, not o.locked) — the main chat, a person, a group, an order, an agent, a feed,
//       a news — after the chat's own ways, while the field holds words (o.words) or files (o.files), no line stands over it
//       (o.line: Reply, Edit, Ask Lex, «Reply to Lex» — they belong to this chat) and the field is not a new chat's already
//       (o.fresh: a tap does the same there). The words and files go as the first message of a new chat of Lex, a turn of
//       the model — never to a person (wc-app.js sendToNewChat; the iPhone — ChatScreen.newChatOffered)
(function (root) {
  'use strict';

  const PLUS = ['material', 'image', 'file', 'model'];
  const table = () => root.LexChatProfile || null;

  function parts(profile) {
    const P = table();
    const p = profile || (P ? P.profileOfKind('main') : null);
    const has = (part) => !!(P && p && P.fieldHas(p, part));
    const out = { kind: (p && p.kind) || 'main', field: !!(p && p.field) };
    for (const part of ['presets', 'mic', 'voice', 'newChat']) out[part] = has(part);
    for (const part of PLUS) out[part] = has(part);
    // A picture and a file are one door of the field (the attachment strip): a chat that takes neither takes no file
    // (refuseFiles).
    out.files = out.image || out.file;
    out.hold = !!(p && p.hold);
    out.send = (p && p.send) || 'model';
    out.stop = (p && p.stop) || null;
    out.door = P && typeof P.doorOf === 'function' ? P.doorOf(p) : 'brain';
    // The files of the field go with the words of the held arrow (2026-11-26): only where the door carries them.
    out.filesGo = !!(P && typeof P.filesOf === 'function' && P.filesOf(p));
    return out;
  }

  function each(x, fn) {
    if (!x) return;
    if (typeof x.length === 'number' && !x.nodeType) { for (const el of Array.from(x)) if (el) fn(el); return; }
    fn(x);
  }
  // A part the profile does not give carries `data-profile-off` (lex-composer-box.css: not drawn). Not `hidden`: other
  // code shows and hides some of these for reasons of its own (the head hides «new chat» on the main page), and the
  // profile must not undo them. Only a change is written: a node laid out again for nothing makes the field jump.
  const show = (el, on) => {
    if (on && el.hasAttribute('data-profile-off')) el.removeAttribute('data-profile-off');
    else if (!on && !el.hasAttribute('data-profile-off')) el.setAttribute('data-profile-off', '');
  };

  function paint(els, ps) {
    const e = els || {};
    if (e.root && e.root.dataset && e.root.dataset.chatKind !== ps.kind) e.root.dataset.chatKind = ps.kind;
    each(e.presets, (el) => show(el, ps.presets));
    each(e.mic, (el) => show(el, ps.mic));
    each(e.voice, (el) => show(el, ps.voice));
    each(e.newChat, (el) => show(el, ps.newChat));
    each(e.modelRow, (el) => show(el, ps.model));
    return ps;
  }

  // Does the field take a file at all? The one refusal of an attachment, for every way in (a choice, a paste, a drop, a
  // send) and every chat: null — it does; else the words. A chat takes none when its profile gives «+» neither a picture
  // nor a file. The iPhone: ComposerPlus.swift.
  const NO_FILES = 'This chat takes only words.';
  const refuseFiles = (ps) => (ps && !ps.files ? NO_FILES : null);
  // What the zone over the chat promises while files are dragged: the truth of this chat.
  function dropWords(ps, max) {
    if (refuseFiles(ps)) return { takes: false, title: NO_FILES, note: '' };
    const note = ps && ps.filesGo ? `Up to ${max || 10} files in one message.` : 'Lex reads them with your question.';
    return { takes: true, title: 'Add to the message', note };
  }

  function plusItems(ps, o) {
    const x = o || {};
    const items = [];
    // What the conversation is bound to — first, and only when there is a binding (a page or a video of the talk).
    const att = ps.material ? x.attached : null;
    if (att && att.url) {
      items.push({
        label: att.label,
        icon: 'link',
        iconUrl: att.iconUrl || null,
        onSelect: () => { if (typeof x.open === 'function') x.open(att.url); },
      });
    }
    // A chat that takes no picture or no file: the items that would only refuse are not drawn (docs/spec/21-chat-canvas.md,
    // «Виды чатов и их части»).
    if (ps.image && typeof x.image === 'function') items.push({ label: 'Attach image', icon: 'image', onSelect: () => x.image() });
    // Any file (2026-11-17): a PDF, a document, a video, an archive — to the message, so that it can go on to people.
    if (ps.file && typeof x.file === 'function') items.push({ label: 'File', icon: 'file', onSelect: () => x.file() });
    // The default model for the next questions (Gennady, 05.12.2026: «я навёл на Опус — и сразу появляется уровень
    // раздумывания. А всё остальное оставим внутри»): «Models» — every model, opened by a press as before; under it the
    // row of the model chosen now, just the model and its level, «Opus 5.5 · high» (23.11.2026). Its levels are a
    // submenu of the card (В7.8 `items`: the mouse 60 ms, →, a press), the tick at the level now; a model with one level
    // or none has no submenu, and a press on it opens every model. On a computer both stand in the row under the field
    // (Gennady, 31.12.2026: «из этой панельки можно будет убрать нижнюю часть… оставить только Models»).
    const tm = ps.model ? x.model : null;
    if (tm) {
      items.push({ label: 'Models', icon: 'grid', onSelect: () => tm.open(x.anchor) });
      if (tm.row) return items;
      const levels = Array.isArray(tm.levels) && tm.levels.length > 1 && typeof tm.pick === 'function' ? tm.levels : null;
      items.push(levels
        ? { label: tm.label || 'Text model', icon: 'spark',
          items: () => levels.map((e) => ({ label: e, checked: e === tm.effort, onSelect: () => tm.pick(e) })) }
        : { label: tm.label || 'Text model', icon: 'spark', onSelect: () => tm.open(x.anchor) });
    }
    return items;
  }

  // The row under the field (Gennady, 31.12.2026: «Medium, High, X High и Max… понятно, какая из них выбрана»): four levels
  // he goes between; a lower one, picked in «Models» or on the iPhone, stands there only while it is the level.
  const LEVEL_WORDS = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'X High', max: 'Max' };
  const ROW_LEVELS = ['medium', 'high', 'xhigh', 'max'];
  const levelRow = (levels, now, stay) => (Array.isArray(levels) && levels.length > 1 ? levels : [])
    .filter((l) => ROW_LEVELS.includes(l) || l === now || l === stay);
  const levelWord = (level) => LEVEL_WORDS[level] || String(level || '');

  // The words of the head when files lie in the field: in an order chat what goes without the model is the text alone;
  // in a chat of the folders the files go with it.
  const FILES_STAY = 'only the words go: a file goes with Lex';
  const filesGoWords = (n) => (n === 1 ? 'with 1 file' : `with ${n} files`);
  // The files of the field alone, with no words (Gennady 02.12.2026): what goes is named instead of the empty text — the
  // one file by its name, the one picture «Photo», more — «N files». list — [{kind: 'image' | 'file', name}].
  function filesAloneWords(list) {
    const l = Array.isArray(list) ? list.filter(Boolean) : [];
    if (!l.length) return '';
    if (l.length > 1) return l.every((f) => f.kind === 'image') ? `${l.length} photos` : `${l.length} files`;
    return l[0].kind === 'image' ? 'Photo' : String(l[0].name || 'File');
  }
  // Does the held arrow open on the files alone (no words in the field)? Only where the door carries them (a chat of the
  // folders); an order chat sends words only, and there a hold with no words stays a plain press.
  const filesAlone = (ps, words, files) => !String(words || '').trim() && !!(ps && ps.hold && ps.filesGo) && (Number(files) || 0) > 0;
  function holdWays(ps, ways, o) {
    if (!ps.hold || !ways || !Array.isArray(ways.items) || !ways.items.length) return null;
    const files = Number(o && o.files) || 0;
    if (!files) return ways;
    // No words: the head names what goes (o.what — filesAloneWords), not «with N files».
    const alone = ps.filesGo && o && o.words === false && o.what;
    const words = alone ? String(o.what) : ps.filesGo ? filesGoWords(files) : FILES_STAY;
    return Object.assign({}, ways, { head: `${ways.head || ''}`.trim() ? `${ways.head} · ${words}` : words,
      files: ps.filesGo ? 'go' : 'stay' });
  }

  function sendFace(el, s) {
    if (!el) return;
    const streaming = !!(s && s.streaming);
    el.classList.toggle('is-stop', streaming);
    el.title = streaming ? 'Stop' : 'Send';
    el.setAttribute('aria-label', el.title);
    const path = el.querySelector('path');
    if (path) {
      path.setAttribute('d', streaming
        ? 'M7 7h10v10H7z'                 // a square: stop
        : 'M12 19V5M5 12l7-7 7 7');       // an arrow: send
    }
  }

  const folded = (ps, sending) => !sending && !ps.voice;

  // The menu of the microphone (Gennady 30.12.2026: two kinds of dictation, picked by a long press; the voice message —
  // 14.12.2026). A press dictates at once, in every chat.
  function micWays(canVoice, resumes, realTime) {
    const tap = !(canVoice && resumes);
    const ways = [
      { way: 'text', label: 'Transcribe', note: 'Words come after Stop', checked: tap && !realTime },
      { way: 'live', label: 'Real-time transcribe', note: 'Words while you speak', checked: tap && !!realTime },
    ];
    if (canVoice && !resumes) ways.push({ way: 'voice', label: 'Record voice message', icon: 'wave', apart: true });
    return ways;
  }

  // «Send to new chat» (Gennady 15.12.2026: «при долгом нажатии — чтобы я мог отправить в новую сессию, то есть открыть
  // просто новый чат у себя в Lex»). The icon is the pencil over a sheet of «New chat».
  const NEW_CHAT_LABEL = 'Send to new chat';
  function newChatWay(ps, o) {
    const x = o || {};
    if (!ps || !ps.field || x.locked || x.line || x.fresh) return null;
    if (!x.words && !((Number(x.files) || 0) > 0)) return null;
    return { label: NEW_CHAT_LABEL, icon: 'newChat', newChat: true };
  }

  root.LexComposer = { PLUS, FILES_STAY, NO_FILES, NEW_CHAT_LABEL, filesGoWords, filesAloneWords, filesAlone, parts, paint, plusItems, levelRow, levelWord, refuseFiles, dropWords, holdWays, sendFace, folded, micWays, newChatWay };
})(typeof window !== 'undefined' ? window : globalThis);
