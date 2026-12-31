// lex-chat-profile.js — the profile of a chat: one table for the server and both surfaces (docs/spec/21-chat-canvas.md,
// «Профиль чата»; plan PLAN-CHAT-UNIFY, stage 3).
//
// What it says. A chat of Lex is one canvas; its KIND switches its parts on and off. Every kind is one row of KINDS:
// the field and its buttons, where a send goes, whose Stop, the price, the items of a message's menu, the ticks, the talk
// with the model inside, the card from the head, the fold of the talk. The channels a person is reached by (CHANNELS)
// say what a message there may do: Edit (its window and the most characters), a reaction (and the emoji the channel takes).
// KEYS is the fallback only: the kind of a chat comes from the server with the chat (`profile` of folder_item and
// profi_item, supabase/migrations/chat_profile.sql); a key is read only when an older server sent none.
//
// One file of truth, read as it is by every place that needs it:
//   - the page and the program for the Mac: a script of webchat/index.html (global LexChatProfile);
//   - the edge functions: `import "./lex-chat-profile.js"` through chat-profile.ts (globalThis.LexChatProfile);
//   - the database of the app: dev-tools/chat-profile-sql.mjs writes TABLE into supabase/migrations/chat_profile_table.sql
//     (lex_chat_profile_table), with the column «side» of MESSAGE_KINDS (lex-chat-money.js) as `conversation`;
//   - the iPhone: dev-tools/ios-composer-box.mjs puts TABLE into composer-box.json at every build (ChatProfile.swift).
// dev-tools/test-chat-profile.mjs checks the copies the build makes and runs the same examples (EXAMPLES) the iPhone's
// reader runs in a debug build. A row is changed here and nowhere else; then `node dev-tools/chat-profile-sql.mjs` and
// chat_profile_table.sql is applied again.
//
// No dependencies, no DOM, no chrome.*: the extension may load it too.
(function (root) {
  'use strict';

  // ── The kinds of chats ──────────────────────────────────────────────────────────────────────────────────────────────
  //
  // field   — the field under the chat; null — none (a service chat is read, not written in):
  //           presets  — the row of presets under the field. Off in every kind (09.12.2026, Gennady: the pills «Native» and
//                      «translate» are what is left of the old product — the presets live in the Chrome extension alone);
//                      the part stays in the table so an older app reads «none» rather than its own default,
  //           plus     — the items of «+»: material (the page or video of the conversation), image, file, model («Text
  //                      model»). No image and no file — the chat takes no attachment at all: a paste, a drop and a choice
  //                      are refused with one line (LexComposer.refuseFiles),
  //           mic      — the dictation, voice — the button of a talk by voice, newChat — the button «new chat» on top.
  // send    — where the arrow sends: model | person | none; hold — what a held arrow offers: person (send now,
  //           schedule) | null. What of it may wait for a time is the door's (laterOf below).
  // stop    — whose Stop the round button is while it works: turn (the answer of the model) | null.
  // price   — step: the price of a step under its answer and the number over the chat; none.
  // menu    — the items of the menu of a message beyond Copy and Select (always there): reply, edit (a message that went
  //           to a person, by its channel), react (by its channel), delete (one's own message that went, deleted at
  //           the person too, by its channel and the chat's `deletes`), sendNow (one's own word to Lex goes to the person).
  // ticks   — what went to the person carries one or two ticks.
  // talk    — the talk with the model lives inside the chat of a person: the clean view and the line «Discussion with
  //           Lex · N» (the side of a message says which is which, MESSAGE_KINDS of lex-chat-money.js).
  // card    — what a press on the head opens: person (the card of the person or of the group) | agent (the passport) | null.
  // fold    — the server folds the talk up to the last message that went to the person (lex_*_hidden_discussion).
  const KINDS = {
    main: {
      field: { presets: false, plus: ['material', 'image', 'file', 'model'], mic: true, voice: true, newChat: true },
      send: 'model', hold: null, stop: 'turn', price: 'step', menu: [], ticks: false, talk: false, card: null, fold: false,
    },
    video: {
      field: { presets: false, plus: ['material', 'image', 'file', 'model'], mic: true, voice: true, newChat: true },
      send: 'model', hold: null, stop: 'turn', price: 'step', menu: [], ticks: false, talk: false, card: null, fold: false,
    },
    news: {
      field: { presets: false, plus: ['material', 'image', 'file', 'model'], mic: true, voice: true, newChat: false },
      send: 'model', hold: null, stop: 'turn', price: 'step', menu: [], ticks: false, talk: false, card: null, fold: false,
    },
    // A person from every messenger (a chat of the folders). The talk by voice with Lex too (09.12.2026, Gennady: the voice
    // does what the written chat does, in every chat — an answer to the person goes by a window and his spoken «да»).
    person: {
      field: { presets: false, plus: ['image', 'file', 'model'], mic: true, voice: true, newChat: false },
      send: 'model', hold: 'person', stop: 'turn', price: 'step', menu: ['reply', 'edit', 'react', 'delete', 'sendNow'],
      ticks: true, talk: true, card: 'person', fold: true,
    },
    // A group of Telegram, WhatsApp, Max: the chat of a person in everything (Gennady, 30.11.2026: «это должен быть обычный,
    // стопроцентно обычный чат»); its messages carry their authors. The kind stays for the words that name it («Group»).
    group: {
      field: { presets: false, plus: ['image', 'file', 'model'], mic: true, voice: true, newChat: false },
      send: 'model', hold: 'person', stop: 'turn', price: 'step', menu: ['reply', 'edit', 'react', 'delete', 'sendNow'],
      ticks: true, talk: true, card: 'person', fold: true,
    },
    // An order of Profi.ru: the client, the boxes of the bot, the talk by voice with the order's instruction. Edit and a
    // reaction work by the channel of the message (CHANNELS).
    order: {
      field: { presets: false, plus: ['image', 'file', 'model'], mic: true, voice: true, newChat: false },
      send: 'model', hold: 'person', stop: 'turn', price: 'step', menu: ['reply', 'edit', 'react', 'delete', 'sendNow'],
      ticks: true, talk: true, card: 'person', fold: true,
    },
    // A task chat of an agent: an ordinary chat of Lex with that agent inside (Gennady, 30.11.2026: «есть только один
    // чат») — the arrow goes to the model, the Stop is the turn's, pictures and files as in the chat of a person; no
    // presets, no live voice.
    agent: {
      field: { presets: false, plus: ['image', 'file', 'model'], mic: true, voice: false, newChat: false },
      send: 'model', hold: null, stop: 'turn', price: 'step', menu: [], ticks: false, talk: false, card: 'agent', fold: false,
    },
    // A chat that is read only: the service chat of the Profi agent, New orders. Copy and Select, nothing else.
    service: {
      field: null,
      send: 'none', hold: null, stop: null, price: 'none', menu: [], ticks: false, talk: false, card: null, fold: false,
    },
    // A feed of the base (Разбор, Обращения): entries of the base, the field goes to the model with the base.
    feed: {
      field: { presets: false, plus: ['image', 'file', 'model'], mic: true, voice: true, newChat: false },
      send: 'model', hold: null, stop: 'turn', price: 'step', menu: [], ticks: false, talk: false, card: null, fold: false,
    },
    // The questions of the base: as a feed, and a Reply on a question.
    questions: {
      field: { presets: false, plus: ['image', 'file', 'model'], mic: true, voice: true, newChat: false },
      send: 'model', hold: null, stop: 'turn', price: 'step', menu: ['reply'], ticks: false, talk: false, card: null, fold: false,
    },
    // A talk by voice: the voice is the field.
    voice: {
      field: { presets: false, plus: [], mic: false, voice: true, newChat: false },
      send: 'model', hold: null, stop: 'turn', price: 'step', menu: [], ticks: false, talk: false, card: null, fold: false,
    },
  };

  // ── The channels a person is reached by ─────────────────────────────────────────────────────────────────────────────
  //
  // prefix — the uid of a message of the channel begins so (`profi:<key of its line in the journal of the database>`); null
  //          — the channel has no messages of its own here.
  // edit   — «Edit» of a message that went to people: windowS — how long after the send the messenger lets it be edited
  //          (null — no term), max — the most characters, uid — the pattern of a message that may be edited (not a version
  //          of an edit), a chat of one person and of a group alike; null — no Edit here.
  // react  — a reaction on a message: uid — the pattern of a message that takes one, emoji — the emoji the channel takes
  //          (the bar, «+» and the double tap give these only); null — the common set. react null — none here.
  // delete — «Delete» of one's own message that went (15.12.2026): it is deleted for everyone in the messenger, by the
  //          executor that sends (the door /messages/delete of the database, modules/actions/message_deletes.sql there).
  //          windowS — how long after the send the messenger lets it be deleted for everyone (null — no term), uid — the
  //          pattern of such a message; null — no Delete here. A chat offers it only where the database says so with the
  //          chat (`deletes` of folder_item and profi_item: its channel is live, or this is a test chat while its executor is in
  //          its test mode), and the database has the last word at its door (only one's own message, the term, the kind of chat).
  // quotePart — the messenger quotes a piece of a message (01.12.2026): the words selected before Reply; elsewhere the
  //          answer quotes the whole message. The base says it too, with the chat (`quotePart` of folder_open), and has the
  //          last word (quotesPart below).
  // voiceSend — a voice message recorded in Lex goes there as a voice message of the messenger (sendsVoice below): the one
  //          word of the page, the iPhone, folder-send and lex_profi_send_files. The base has its own table and the last word
  //          (brain.channels.voice_send).
  // A channel gets Edit or a reaction only when its executor is proven on the live messenger (the lesson of 2026-11-19);
  // the database of Gennady says the rest again at its door and has the last word (brain.edit_channels, its table): a
  // broadcast channel and a bot are refused there. A group of Telegram with topics (a forum) is an ordinary group (Gennady,
  // 09.12.2026): Lex has no rule of its own for it — its messages carry the same uid, so Edit, a reaction and Reply are those
  // of a group; whether its field is open is the base's `send` of the chat (brain.folder_chat).

  // Profi.ru: the two switches of what the bot does on its site (docs/spec/26-profi.md, «Правка, реакция и цитата на
  // Профи»): a reaction and Edit, each on only after it was proven there. After a change — `node
  // dev-tools/chat-profile-sql.mjs` and chat_profile_table.sql.
  const PROFI_REACT = true;
  const PROFI_EDIT = false;
  const PROFI_UID = '^profi:profi:[0-9]+:(msg:[0-9]+|otpr:[0-9a-z]+:[0-9]+)$';

  const CHANNELS = {
    whatsapp: {
      prefix: 'profi:wa:',
      edit: { windowS: 15 * 60, max: 4096, uid: '^profi:wa:([0-9]+@(s\\.whatsapp\\.net|lid)|[0-9-]+@g\\.us):[A-Za-z0-9]+$' },
      react: { uid: '^profi:wa:([0-9]+@(s\\.whatsapp\\.net|lid)|[0-9-]+@g\\.us):[A-Za-z0-9]+$', emoji: null },
      // «about two days» of WhatsApp's own apps: 48 h, as brain.channels.delete_window_minutes (2880)
      delete: { windowS: 48 * 60 * 60, uid: '^profi:wa:([0-9]+@(s\\.whatsapp\\.net|lid)|[0-9-]+@g\\.us):[A-Za-z0-9]+$' },
      quotePart: false,
      voiceSend: true,
    },
    telegram: {
      prefix: 'profi:telegram:',
      edit: { windowS: 48 * 60 * 60, max: 4096, uid: '^profi:telegram:-?[0-9]+:[0-9]+$' },
      react: { uid: '^profi:telegram:-?[0-9]+:[0-9]+$', emoji: null },
      // one's own message in a chat of a person and in a group: for everyone at any time (messages.deleteMessages revoke)
      delete: { windowS: null, uid: '^profi:telegram:-?[0-9]+:[0-9]+$' },
      quotePart: true,
      voiceSend: true,
    },
    // Max takes these 23 (tried live in «Избранное», 30.11.2026): the common set without 🤗; ❤️ only with U+FE0F.
    max: {
      prefix: 'profi:max:',
      edit: { windowS: 7 * 24 * 60 * 60, max: 4000, uid: '^profi:max:-?[0-9]+:[0-9]+$' },
      react: {
        uid: '^profi:max:-?[0-9]+:[0-9]+$',
        emoji: ['👍', '❤️', '🔥', '🤣', '😱', '😢', '🙏', '👎', '🥰', '👏', '😁', '🤔',
          '🤯', '🎉', '🤩', '👌', '😍', '💯', '👀', '🤝', '😎', '😭', '😡'],
      },
      // «Delete for everyone» while the message may be edited: 7 days (the page of Max, canDelete «all»; edit-timeout)
      delete: { windowS: 7 * 24 * 60 * 60, uid: '^profi:max:-?[0-9]+:[0-9]+$' },
      quotePart: false,
      voiceSend: false,
    },
    profi: {
      prefix: 'profi:profi:',
      edit: PROFI_EDIT ? { windowS: 15 * 60, max: 1000, uid: PROFI_UID } : null,
      react: PROFI_REACT ? { uid: PROFI_UID, emoji: ['👏', '🔥', '🤝', '❌', '👌', '🙂', '🙏', '👍', '✅'] } : null,
      delete: null,
      quotePart: false,
      voiceSend: false,
    },
    // Gmail (31.12.2026): a letter that went is neither edited nor taken back, and mail has no reactions. Reply picks the
    // letter — the answer goes into its thread; the whole letter, not a piece. The uid holds the address and the number of the letter.
    gmail: { prefix: 'profi:gmail:', edit: null, react: null, delete: null, quotePart: false, voiceSend: false },
  };

  // ── The fallback: the kind by the key of the chat ──────────────────────────────────────────────────────────────────
  // Read only when the chat came without `profile` (an older server, a copy kept before it). A chat of the folders is a
  // person until its item says group or agent (`kind` of folder_open). Any other key is the main chat.
  const KEYS = [
    { kind: 'order', key: '^__lex_profi__[0-9]{1,18}$' },
    { kind: 'person', key: '^__lex_folder__[0-9]{1,18}$' },
    { kind: 'feed', key: '^__lex_em_(intake|request)__$' },
    { kind: 'questions', key: '^__lex_em_question(_-?[0-9]+)?__$' },
  ];

  // The examples every reader runs: this file (dev-tools/test-chat-profile.mjs) and the iPhone (ChatProfile.selfCheck in a
  // debug build). [what, argument, expected].
  const EXAMPLES = [
    ['kindOfKey', '__lex_profi__12', 'order'],
    ['kindOfKey', '__lex_profi__12x', 'main'],
    ['kindOfKey', '__lex_folder__7', 'person'],
    ['kindOfKey', '__lex_em_intake__', 'feed'],
    ['kindOfKey', '__lex_em_request__', 'feed'],
    ['kindOfKey', '__lex_em_question__', 'questions'],
    ['kindOfKey', '__lex_em_question_-5__', 'questions'],
    ['kindOfKey', 'dQw4w9WgXcQ', 'main'],
    ['channelOfUid', 'profi:telegram:77:11', 'telegram'],
    ['channelOfUid', 'profi:wa:5:4', 'whatsapp'],
    ['channelOfUid', 'profi:max:1:2', 'max'],
    ['channelOfUid', 'profi:profi:96519671:msg:2025206007', 'profi'],
    ['channelOfUid', 'profi:gmail:anna@example.org:1853', 'gmail'],
    ['channelOfUid', 'profi:12345:9', ''],
    ['editableUid', 'profi:telegram:77:11', true],
    ['editableUid', 'profi:telegram:77:11:r', false],
    ['editableUid', 'profi:telegram:-5431037269:55220', true],
    ['editableUid', 'profi:telegram:-1003795116471:5', true],
    ['editableUid', 'profi:wa:120363433483810242@g.us:3EB076DB', true],
    ['editableUid', 'profi:max:-9:1', true],
    ['editableUid', 'profi:profi:96519671:msg:2025206007', PROFI_EDIT],
    ['editableUid', 'profi:gmail:anna@example.org:1853', false],
    ['editableUid', 'profi:12345:9', false],
    ['reactableUid', 'profi:telegram:77:11', true],
    ['reactableUid', 'profi:telegram:-5431037269:55220', true],
    ['reactableUid', 'profi:max:1:2', true],
    ['reactableUid', 'profi:max:-9:1', true],
    ['reactableUid', 'profi:max:1:2:z', false],
    ['reactableUid', 'profi:wa:79001234567@s.whatsapp.net:3EB0', true],
    ['reactableUid', 'profi:wa:120363433483810242@g.us:3EB076DB', true],
    ['reactableUid', 'profi:gmail:anna@example.org:1853', false],
    ['reactableUid', 'profi:wa:5:4', false],
    ['reactableUid', 'profi:profi:96519671:otpr:7c9d1c35853c:1', PROFI_REACT],
    ['reactableUid', 'profi:profi:96519671:msg:2025206007', PROFI_REACT],
    ['reactableUid', 'profi:profi:96519671:otklik', false],
    ['reactableUid', 'profi:profi:96519671:vkladka:1:2', false],
    ['deletableUid', 'profi:telegram:77:11', true],
    ['deletableUid', 'profi:telegram:-5431037269:55220', true],
    ['deletableUid', 'profi:telegram:77:11:r', false],
    ['deletableUid', 'profi:wa:79001234567@s.whatsapp.net:3EB0', true],
    ['deletableUid', 'profi:wa:120363433483810242@g.us:3EB076DB', true],
    ['deletableUid', 'profi:max:1:2', true],
    ['deletableUid', 'profi:max:-70000000001:2', true],
    ['deletableUid', 'profi:max:1:2:x', false],
    ['deletableUid', 'profi:gmail:anna@example.org:1853', false],
    ['deletableUid', 'profi:profi:96519671:msg:2025206007', false],
    ['quotesPart', 'telegram', true],
    ['quotesPart', 'whatsapp', false],
    ['quotesPart', 'max', false],
    ['quotesPart', 'profi', false],
    ['quotesPart', 'gmail', false],
    ['quotesPart', 'sms', false],
    ['sendsVoice', 'telegram', true],
    ['sendsVoice', 'whatsapp', true],
    ['sendsVoice', 'max', false],
    ['sendsVoice', 'gmail', false],
    ['sendsVoice', 'profi', false],
    ['sendsVoice', '', false],
    ['doorOfKind', 'order', 'profi'],
    ['doorOfKind', 'person', 'folder'],
    ['doorOfKind', 'group', 'folder'],
    ['doorOfKind', 'main', 'brain'],
    ['doorOfKind', 'agent', 'brain'],
    ['doorOfKind', 'service', 'brain'],
    ['laterOfKind', 'order', 'all'],
    ['laterOfKind', 'person', 'all'],
    ['laterOfKind', 'group', 'all'],
    ['laterOfKind', 'main', ''],
    ['laterOfKind', 'agent', ''],
    ['filesOfKind', 'order', false],
    ['filesOfKind', 'person', true],
    ['filesOfKind', 'group', true],
    ['filesOfKind', 'main', false],
  ];

  const TABLE = { kinds: KINDS, channels: CHANNELS, keys: KEYS, examples: EXAMPLES };

  const kindRe = KEYS.map((k) => ({ kind: k.kind, re: new RegExp(k.key) }));

  // The kind a key says when nothing else does: 'main' for every key no row names.
  function kindOfKey(key) {
    if (typeof key !== 'string' || !key) return 'main';
    const hit = kindRe.find((k) => k.re.test(key));
    return hit ? hit.kind : 'main';
  }

  // The kind of a chat: what the server said with it (item.profile.kind, then the folder's kind), else the key's.
  function kindOf(key, item) {
    const p = item && item.profile;
    if (p && typeof p.kind === 'string' && KINDS[p.kind]) return p.kind;
    const k = item && typeof item.kind === 'string' ? item.kind : null;
    if (k && KINDS[k] && kindOfKey(key) === 'person') return k;   // folder_open: person, group, agent
    return kindOfKey(key);
  }

  // The row of a kind with its name and the channels: a chat no server item stands behind (the main chat, a feed, the
  // field over a screen of an agent). An unknown kind is the main chat.
  function profileOfKind(kind) {
    const k = KINDS[kind] ? kind : 'main';
    return Object.assign({}, KINDS[k], { kind: k, channels: CHANNELS });
  }

  // The profile of a chat with an agent that has no chat yet (the field over a screen of the agent, its «New chat»): the
  // one the server put on the agent in the list of the agents (`profile`), else the row of the table.
  function profileOfAgent(agent) {
    const row = profileOfKind('agent');
    const server = agent && agent.profile && typeof agent.profile === 'object' && agent.profile.send ? agent.profile : null;
    return server ? Object.assign(row, server, { kind: 'agent', channels: server.channels || row.channels }) : row;
  }

  // The profile of a chat: the server's when it sent one (its channels too), else the row of its kind here. A part the
  // server's row does not name (a server older than that part, e.g. `card`) is the table's for that kind.
  function profileOf(key, item) {
    const kind = kindOf(key, item);
    const server = item && item.profile && typeof item.profile === 'object' ? item.profile : null;
    const row = server && server.kind === kind && server.send ? server : KINDS[kind];
    const channels = server && server.channels && typeof server.channels === 'object' ? server.channels : CHANNELS;
    return Object.assign({}, KINDS[kind], row, { kind, channels });
  }

  // The channel of a message by its uid: its name, '' — no channel of a person (Profi.ru, a word to Lex).
  function channelOfUid(uid, channels) {
    const list = channels || CHANNELS;
    const u = String(uid || '');
    for (const name of Object.keys(list)) {
      const c = list[name];
      if (c && typeof c.prefix === 'string' && c.prefix && u.startsWith(c.prefix)) return name;
    }
    return '';
  }
  const channelRow = (uid, channels) => {
    const name = channelOfUid(uid, channels);
    return name ? (channels || CHANNELS)[name] : null;
  };
  const fits = (rule, uid) => {
    try { return !!rule && new RegExp(rule.uid).test(String(uid || '')); } catch (_) { return false; }
  };
  // What the channel of this message lets Edit: { windowS, max, uid } or null — no Edit (no channel, none there, not the
  // shape of a message of its).
  function editOf(uid, channels) {
    const c = channelRow(uid, channels);
    return c && fits(c.edit, uid) ? c.edit : null;
  }
  const editableUid = (uid, channels) => !!editOf(uid, channels);
  // What the channel of this message lets a reaction be: { uid, emoji } or null — none.
  function reactOf(uid, channels) {
    const c = channelRow(uid, channels);
    return c && fits(c.react, uid) ? c.react : null;
  }
  const reactableUid = (uid, channels) => !!reactOf(uid, channels);
  // What the channel of this message lets Delete: { windowS, uid } or null — none.
  function deleteOf(uid, channels) {
    const c = channelRow(uid, channels);
    return c && fits(c.delete, uid) ? c.delete : null;
  }
  const deletableUid = (uid, channels) => !!deleteOf(uid, channels);
  // The server's word (message-edit, message-react), by its own table: the shape of the uid, and the emoji the channel
  // takes ('' takes a reaction off).
  const serverEditable = (uid) => !!editOf(uid);
  const serverDeletable = (uid) => !!deleteOf(uid);
  const sameEmoji = (a, b) => String(a).replace(/\uFE0F/g, '') === String(b).replace(/\uFE0F/g, '');
  function serverReactable(uid, emoji) {
    const r = reactOf(uid);
    if (!r) return false;
    return !emoji || !Array.isArray(r.emoji) || r.emoji.some((e) => sameEmoji(e, emoji));
  }

  // Does a messenger quote a piece of a message: what the base said of it with the chat (said — {channel: bool}), else the
  // channels of the chat's profile, else the table. The database: lex_channel_quotes_piece (quote_piece_channels.sql).
  function quotesPart(channel, said, channels) {
    const name = String(channel || 'profi');
    if (said && typeof said === 'object' && typeof said[name] === 'boolean') return said[name];
    const c = (channels && channels[name]) || CHANNELS[name];
    return !!c && (typeof c.quotePart === 'boolean' ? c.quotePart : !!(CHANNELS[name] && CHANNELS[name].quotePart));
  }

  // Does a voice message recorded in Lex go to this messenger as a voice message? A channel nobody names — no.
  const sendsVoice = (channel) => !!(CHANNELS[channel] && CHANNELS[channel].voiceSend);

  // Does a chat of this profile offer this item of the menu of a message (reply, edit, react, delete, sendNow)?
  const offers = (profile, item) => !!(profile && Array.isArray(profile.menu) && profile.menu.indexOf(item) >= 0);
  // Does its field have this part (presets, mic, voice, newChat) or this item of «+» (material, image, file, model)?
  function fieldHas(profile, part) {
    const f = profile && profile.field;
    if (!f) return false;
    if (Array.isArray(f.plus) && ['material', 'image', 'file', 'model'].indexOf(part) >= 0) return f.plus.indexOf(part) >= 0;
    return f[part] === true;
  }

  // Where a message to a person from a chat of this profile goes — the door of its windows and of its held arrow
  // (lex-draft-box.js `door`, the iPhone's `ChatProfile.door` and `WindowDoor`): 'profi' — an order chat of Profi.ru (the database
  // functions of its boxes), 'folder' — a person or a group of the folders (the edge function folder-send), 'brain' — any
  // other chat (a window of the base under an answer, brain-action). A chat whose arrow sends to nobody without the model
  // (hold null) has only the windows of the base.
  function doorOf(profile) {
    if (!profile || profile.hold !== 'person') return 'brain';
    return profile.kind === 'order' ? 'profi' : 'folder';
  }
  // The door of the row of a kind (the examples run it, here and on the iPhone: ChatProfile.door).
  const doorOfKind = (kind) => doorOf(profileOfKind(kind));

  // What of a message to a person may wait for a time (docs/spec/21-chat-canvas.md, «Отправка позже из чата человека»):
  // 'all' — Gennady's own text of the held arrow and a box of the model alike (an order chat: profi_send_text with p_at,
  // profi_send_at; a person or a group of the folders: folder-send with sendAt, a box by the row of its send — `sendId`
  // of folder_send_files.sql, which its Cancel takes back); 'text' — the text of the held arrow only (no door has it
  // now); '' — nothing (no held arrow to a person). The iPhone: ChatProfile.later.
  function laterOf(profile) {
    return doorOf(profile) === 'brain' ? '' : 'all';
  }
  const laterOfKind = (kind) => laterOf(profileOfKind(kind));

  // Do the pictures and files of the field go to the person with the words of the held arrow (2026-11-26)? A chat of the
  // folders — yes: folder-send carries them to the door of the database, whose table of the channels has the last word
  // (brain.channels.files_send: Telegram, WhatsApp, Max take them). An order chat — no: profi_send_text goes to the site
  // of Profi.ru, which takes words only (its row: files_send false); there a file of the field goes to the model. The
  // iPhone: ChatProfile.files.
  const filesOf = (profile) => doorOf(profile) === 'folder';
  const filesOfKind = (kind) => filesOf(profileOfKind(kind));

  root.LexChatProfile = {
    KINDS, CHANNELS, KEYS, EXAMPLES, TABLE,
    kindOfKey, kindOf, profileOf, profileOfKind, profileOfAgent, channelOfUid, editOf, editableUid, reactOf, reactableUid, quotesPart, sendsVoice,
    deleteOf, deletableUid, serverEditable, serverReactable, serverDeletable, offers, fieldHas, doorOf, doorOfKind, laterOf, laterOfKind, filesOf, filesOfKind,
  };
})(typeof window !== 'undefined' ? window : globalThis);
