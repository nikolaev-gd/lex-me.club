// lex-profi.js — the Profi.ru section of the page lex-me.club/app (the Mac app shows that
// page). The frame around it is lex-section.js; here is what is Profi.ru's own: chats and
// orders, the screens of the bot's menu, the head of an order. The iPhone has the same
// screens in Swift, on the same server calls. The extension does not load this file: the
// server does not name the section to it.
//
// The section has no list of its own (20.11.2026): the chats of Profi.ru stand on «Flow» (lex-flow.js)
// as lines this file draws (`line`), and a press opens a chat over that page. What is left of the section are the screens
// the main page opens over itself — the chat of new orders, the settings and what they open (a report) — and the first
// screen of the frame under them, which is never on the screen: `enter` puts one of them over it
// before the section is shown, and the arrow of the first two screens leads out, to the main page (`root`).
//
// Everything that decides lives on the server: which chat stands where, which buttons an
// order has, what a box holds and whether it went. This file draws what it is told.
//
// A window gives:
//   back                   the arrow of the window, see lex-back.js
//   root()                 where the arrow of the first two screens leads, { title, go }: the main page of the
//                          people, over which the feed of new orders and the settings are shown (lex-section.js, root)
//   showFeed(order)        show New orders at that order (or at its top) over the main page: the window shows the
//                          section on that screen. A reply that waits there is not opened as a chat
//   signals                the channel of the database's signals (lex-account-events.js): the
//                          section and an open order chat read again at the signal «profi», a
//                          press of the bot's menu gets its answer at «profi_cmd»
//   rpc(name, args)        a call of a database function under the person's pass
//   openOrder(order, wanted, held, keep, opts)
//                          open the chat of this order where chats open; held — the order chat
//                          as the window holds it (profi_item), or null; keep(item) — hold a
//                          fresher answer; opts.replySelf — opened by Reply yourself: with the
//                          discussion shown (the draft of the bot), not in the clean view
//   copy(text)             put text on the clipboard, returns true when it worked
//   notify(text)           a failed press the person has to see
//   onChange()             the server changed something: read the open order chat, a promise
//   openKey()              the key of the chat open in the window (an order chat, a person's), or null: a signal
//                          «profi» about another chat reads nothing (poll)
//   stands(chatKey)        is this chat open on the page now, in the window or in a tile: its line is not read ahead
//   head(nodes)            what the bar of the window shows in place of the section's own bar: the
//                          head of New orders (the mark of Профи.ру and its words), null — the bar
//                          as it was
//   read(name, args, show, empty)
//                          the window's way to read what a screen shows (lex-reads.js, twice):
//                          the copy this device kept in the first frame, the server's answer after
//   feedRead()             New orders came on the screen (its line pressed, a notification, a tile, an order whose
//                          reply waits there): the line is read as a chat is at its opening — its number goes here at
//                          once, the server sees its orders' notifications (new_orders_read_on_open.sql). The orders
//                          themselves stay as they are
(function (global) {
  'use strict';

  const COMMAND_WAIT_S = 20;
  // Cancel: this long without the monitor's answer — the order counts down again with Cancel and
  // the screen says the monitor did not answer; the order's copy takes over after CANCEL_HOLD_S.
  const CANCEL_WAIT_S = 5;
  const CANCEL_HOLD_S = 30;
  // What a chat may do — Edit and a reaction by the channel of a message (its window, its emoji), the items of the
  // menu of a message — is the one table of the profiles of chats (supabase/functions/_shared/lex-chat-profile.js,
  // docs/spec/21-chat-canvas.md, «Профиль чата»); the chat brings its profile from the server (`profile` of profi_item
  // and folder_item), the table is read for a chat that came without it. The server checks the same table (message-edit,
  // message-react) and the database of Gennady has the last word: this only keeps an item out of the menu of a message it
  // would refuse.
  const Profiles = () => global.LexChatProfile || null;
  const emojiKey = (e) => String(e == null ? '' : e).replace(/\uFE0F/g, '').trim();
  const { make, button, newOpId } = global.LexSection;

  // An order chat of Profi.ru, by the key (the fallback of the table: the chat's own kind comes with it).
  const isChatKey = (key) => !!Profiles() && typeof key === 'string' && Profiles().kindOfKey(key) === 'order';

  // The name of a chat as its row in the list says it, for the head of the chat. A chat of the folders — its title («Евгений |
  // настройка Claude», folder_chat_title.sql). An order chat — «client | order», as the server makes the row of it (profi_home,
  // `title`): profi_open gives the same two by themselves. The person's own name stays `client`.
  function chatName(data, folder) {
    const d = data || {};
    if (folder) return d.title || d.client || 'Chat';
    return [d.client, d.title].filter(Boolean).join(' · ') || 'Client';
  }

  // ── a box with text for the client inside an answer ─────────────────────────
  // What the model marked: <client_text>…</client_text>. An answer still being written has
  // an opening tag and no end: its text is already the box, its row stands off until the window comes (paintAnswer). A box that
  // answers one message of the client names it in its tag, <client_text reply_to="3fa9c1"> (the short
  // number of the message, profi_message_looks.sql): `replyTo` of the part — the number, '' — no quote,
  // undefined — the tag says nothing.
  function replyAttr(tag) {
    const m = /\breply_to\s*=\s*"([^"]*)"/.exec(tag || '');
    return m ? m[1].trim().toLowerCase() : undefined;
  }
  // The tag as the base reads it (lex_client_tag, box_quote.sql; the iPhone's ProfiAnswerParts.head; the cases of all three —
  // dev-tools/fixtures/client-tag.json): rest — what stands after
  // «<client_text». → { end: the place after its «>» (0 — it has not come yet), attrs: the attributes but `quote`, quote: the words of
  // the piece of the message it answers, or null }. `quote` is the last attribute: all that comes after it to the end of the
  // tag is its words, so a word of the person's there is never a price or a number.
  function clientTag(rest) {
    const r = String(rest || '');
    let gt = r.indexOf('>');
    if (gt < 0) return { end: 0, attrs: '', quote: null };
    let attrs = r.slice(0, gt);
    const m = /^([\s\S]*?)(?:^|\s)quote\s*=\s*(["“«„'])/i.exec(attrs);
    if (!m) return { end: gt + 1, attrs, quote: null };
    if (!/["”»“']\s*$/.test(attrs)) {   // a «>» inside the words: the tag ends after a closing sign, before any other tag
      const far = /^([^<]*?["”»“']\s*)>/.exec(r.slice(0, 4000));
      if (far) { gt = far[1].length; attrs = r.slice(0, gt); }
    }
    let words = attrs.slice(m[0].length);
    let head = m[1];
    const tail = /^([\s\S]*["”»“'])\s+(reply_to\s*=\s*["“«][^"”»“«]*["”»])\s*$/i.exec(words);
    if (tail) { words = tail[1]; head += ` ${tail[2]}`; }
    words = words.trim().replace(m[2] === '«' ? /»$/ : m[2] === '„' ? /["“”]$/ : m[2] === "'" ? /'$/ : /["”]$/, '')
      .replace(/&quot;/g, '"').replace(/&laquo;/g, '«').replace(/&raquo;/g, '»').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
    return { end: gt + 1, attrs: head, quote: words || null };
  }
  // The price the tag names (<client_text price="от 2 000">, profi_box_at.sql reads it the same way): { summa, ot } or null.
  function priceAttr(tag) {
    const m = /\bprice="\s*(от\s*)?([0-9][0-9 ]*)[^"]*"/i.exec(tag || '');
    return m ? { summa: Number(m[2].replace(/ /g, '')), ot: !!m[1] } : null;
  }
  function splitAnswer(text) {
    const parts = [];
    let rest = String(text || '');
    for (;;) {
      const at = rest.indexOf('<client_text');
      if (at < 0) break;
      if (at > 0) parts.push({ kind: 'text', text: rest.slice(0, at) });
      const inner = rest.slice(at + '<client_text'.length);
      const tag = clientTag(inner);
      if (!tag.end) { rest = ''; break; }   // the tag is still coming: its card stands once whom and what it answers is known, whole at once
      const replyTo = replyAttr(tag.attrs);
      const price = priceAttr(tag.attrs);
      const piece = tag.quote;
      const after = inner.slice(tag.end);
      const end = after.indexOf('</client_text>');
      if (end < 0) { parts.push({ kind: 'box', text: after, open: true, replyTo, price, piece }); rest = ''; break; }
      parts.push({ kind: 'box', text: after.slice(0, end).trim(), open: false, replyTo, price, piece });
      rest = after.slice(end + '</client_text>'.length);
    }
    if (rest) {
      // A tag that has only begun to arrive stays off the screen.
      const cut = rest.search(/<(c(l(i(e(n(t(_(t(e(x(t)?)?)?)?)?)?)?)?)?)?)?$/);
      parts.push({ kind: 'text', text: cut >= 0 ? rest.slice(0, cut) : rest });
    }
    return parts.filter((p) => p.kind === 'box' || p.text.trim());
  }

  // The words of a person that came without their formatting: the one body of a message (LexMessage.body) with every
  // mark a sign (format 'plain'): a link of Profi the bot writes as «[caption](https://…)» (2026-11-11) — the caption
  // opens the same page of Profi — a bare address a person pasted («https://zoom.us/j/…»), a date, every line break.
  function linkedText(node, text) {
    return global.LexMessage.body(node, text, { format: 'plain', people: true });
  }

  // A link of Profi in a text («[фото](https://…)», «[caption](https://…)») as its caption: the line under
  // the title of a chat in the list shows words, not addresses (the iPhone does the same, ProfiStore).
  function plainLinks(text) {
    return String(text || '').replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1');
  }

  // The photos of a client's turn: attachments with an address of Profi's picture server (the server
  // lets through no other, profi_client_photos.sql; the same check here keeps an old row honest).
  const PHOTO_HOST = /^https:\/\/cdn\.profi\.ru\//;
  // A file of an order is linked only on the site of Profi (its picture server or the site itself).
  const PROFI_FILE = /^https:\/\/([a-z0-9-]+\.)*profi\.ru\//;
  function photosOf(attachments) {
    return (Array.isArray(attachments) ? attachments : [])
      .filter((a) => a && a.kind === 'image' && typeof a.url === 'string' && PHOTO_HOST.test(a.url))
      .map((a) => ({ url: a.url, width: a.width, height: a.height }));
  }
  // «[[фото](address)]», «[[фото 1](a), [фото 2](b)]» or a caption with «[фото](address)» under it: the
  // links to the photos drawn over the text go, the rest of the words stay.
  function withoutPhotoLinks(text, shots) {
    let s = String(text || '');
    for (const p of shots) {
      const at = s.indexOf(`](${p.url})`);
      if (at < 0) continue;
      const open = s.lastIndexOf('[', at);
      if (open < 0) continue;
      s = s.slice(0, open) + s.slice(at + p.url.length + 3);
    }
    return s.replace(/\[(\s*,\s*)*\]/g, '').replace(/\n{2,}/g, '\n').trim();
  }

  // The stored files of a turn (chat_files.sql): a photo, a voice message, a video, a document the
  // client sent in a messenger or on Profi, or what went to him there — and, in a task chat of an agent, what Gennady put
  // into the field of Lex (user-attachments). Only objects of these two stores (the server lets no other through) and the
  // files that did not come, with their reason.
  const STORES = ['chat-files/', 'user-attachments/'];
  function storedFilesOf(attachments) {
    return (Array.isArray(attachments) ? attachments : [])
      .filter((a) => a && typeof a === 'object'
        && ((typeof a.path === 'string' && STORES.some((b) => a.path.indexOf(b) === 0)) || typeof a.missing === 'string'));
  }

  // The words the database put into the text for a file the bubble now shows itself: «Голосовое, 0:26»
  // over the words of a voice message, «[фото]», «[файл: …]», «[видео …]» and the like. The words the
  // database read off the file (what the voice said, the text on a photo or in a document) stay.
  function withoutFileMarks(text, files) {
    const has = (kinds) => files.some((f) => kinds.includes(f.kind));
    let s = String(text || '');
    if (has(['voice', 'audio'])) {
      s = s.replace(/^Голосовое, \d+:\d{2}[ \t]*(\n|$)/, '')
        .replace(/\[(голосовое|кружок)(, [^\]\n]*| без расшифровки)?\][ \t]*/g, '');
    }
    if (has(['image'])) {
      // a link of Profi to the photo whose stored copy now stands over the text («[[фото](https://cdn…)]»)
      s = s.replace(/\[фото(?: \d+)?\]\(https?:\/\/[^\s)]+\)/g, '').replace(/\[(\s*,\s*)*\]/g, '');
      // «[фото]», «[фото 1, фото 2]» (Profi numbers the photos of a message), «[фото, текста на нём нет]»
      s = s.replace(/\[фото(?: \d{1,2})?(?:, фото(?: \d{1,2})?)*(, текста на нём нет|, текст с картинки не прочитан)?\][ \t]*/g, '');
    }
    if (has(['video'])) s = s.replace(/\[(видео|кружок)(, [^\]\n]*)?\][ \t]*/g, '');
    if (has(['file', 'video', 'audio'])) s = s.replace(/^\[файл: [^\]\n]*\][ \t]*/gm, '');
    return s.replace(/\n{3,}/g, '\n\n').trim();
  }

  // The documents a message names by the marks the database writes («[файл: plan.pdf, 178 КБ, application/pdf]») before
  // their stored copies come: { kind: 'file', name, bytes, mime, coming } — the card at its size (LexMessage.files). A
  // photo («[фото]», fresh — o.photos) stands as the frame of a photo without its size, the file fills it when it comes
  // (03.12.2026); a video and a sound are not guessed: their size is their own.
  const SIZE_UNIT = { 'Б': 1, 'КБ': 1024, 'МБ': 1024 * 1024, 'ГБ': 1024 * 1024 * 1024, B: 1, KB: 1024, MB: 1024 * 1024, GB: 1024 * 1024 * 1024 };
  function comingFilesOf(text, o) {
    const out = [];
    if (o && o.photos) for (const _ of String(text || '').matchAll(/\[фото(?:, [^\]\n]*)?\](?!\()/g)) out.push({ kind: 'image', coming: true });
    for (const m of String(text || '').matchAll(/^\[файл: ([^\]\n]*)\]/gm)) {
      const parts = m[1].split(',').map((x) => x.trim()).filter(Boolean);
      const name = parts[0] || '';
      if (!name || /\.(jpe?g|png|heic|webp|gif|mp4|mov|webm|m4v|ogg|oga|opus|mp3|m4a|wav)$/i.test(name) || /^(видео|аудио|гифка)$/.test(name)) continue;
      const size = parts.map((x) => /^([\d.,]+)\s*(Б|КБ|МБ|ГБ|B|KB|MB|GB)$/.exec(x)).find(Boolean);
      const mime = parts.find((x) => /^[a-z]+\/[\w.+-]+$/i.test(x)) || '';
      out.push({ kind: 'file', name, mime, bytes: size ? Math.round(parseFloat(size[1].replace(',', '.')) * SIZE_UNIT[size[2]]) : 0, coming: true });
    }
    return out;
  }

  // The digest of the file of a message (21.11.2026, the agent «Разбор вложений» of the database): `look.attachment`
  // {state, text, kind, media, reason, main, at}. `ready` — its Markdown stands under the file instead of what the
  // database read off the file; `merged` — the message was read together with `main` (an album): it shows only its
  // own words; `working`, `failed`, `silent` and no field — the message as before. → { text, media } or null.
  function digestOf(look) {
    const a = look && typeof look.attachment === 'object' ? look.attachment : null;
    if (!a) return null;
    const media = typeof a.media === 'string' ? a.media : '';
    if (a.state === 'ready' && typeof a.text === 'string' && a.text.trim()) return { text: a.text.trim(), media };
    if (a.state === 'merged') return { text: '', media };
    return null;
  }

  // The text of a voice message or an audio for the button under its row (LexMessage.files, В7.21, 29.11.2026):
  // `look.attachment` of a message with such a file, in a state its line shows — working, ready, failed, silent —
  // → { state, text, reason } or null (merged, no field, another kind of file: the message as before). With it the
  // bubble has no words of its own and no digest under the file: all its text is what was said, under the button.
  function voiceTextOf(look, files) {
    const a = look && typeof look.attachment === 'object' ? look.attachment : null;
    if (!a || !/^(working|ready|failed|silent)$/.test(a.state)) return null;
    if (a.media && !/^(voice|audio)$/.test(a.media)) return null;
    if (!files.some((f) => (f.kind === 'voice' || f.kind === 'audio') && f.path)) return null;
    return { state: a.state, text: typeof a.text === 'string' ? a.text : '', reason: typeof a.reason === 'string' ? a.reason : '' };
  }

  // The state of the digest of a photo, a video or a document (look.attachment), for its button in the line of the time
  // (LexMessage.digestFold): { state: working|failed|ready|silent, media, reason, at } or null. A voice message
  // and an audio file are not here: their words stand in the voice part's own Transcribe.
  function digestStateOf(look) {
    const a = look && typeof look.attachment === 'object' ? look.attachment : null;
    if (!a || !/^(working|failed|ready|silent)$/.test(String(a.state || ''))) return null;
    const media = typeof a.media === 'string' ? a.media : '';
    if (media === 'voice' || media === 'audio') return null;
    // Nothing to say of the file (03.12.2026): the line stays, «Nothing to read in the photo», of its one height.
    const silent = a.state === 'silent' || (a.state === 'ready' && !(typeof a.text === 'string' && a.text.trim()));
    return { state: silent ? 'silent' : a.state, media, reason: typeof a.reason === 'string' ? a.reason : '', at: a.at || null };
  }

  // What the database read off the files of a message and put into its text (10.12.2026, Gennady: «наш разбор, а не слова
  // клиента»; the marks — LexAgentWords.READ_PHOTO and READ_DOC, lex-agent-words.js, one file for the page and the server):
  // the text on a photo — numbered on Profi, with the clock and the battery of the phone's screen — and the text of a
  // document. As readOff in ProfiDigest.swift. → { own, read, photo }: the rest of the text, and what was read as Markdown
  // ('' — nothing): one part as it is, several — each under «**Photo N**»; every line break stays (LexMessage.body).
  function readOff(text) {
    const W = global.LexAgentWords;
    if (!W || !W.READ_PHOTO) return { own: String(text || ''), read: '', photo: false };
    const parts = [];
    let s = String(text || '').replace(W.READ_PHOTO, (_, n, body) => {
      if (body.trim()) parts.push({ n: n ? Number(n) : 0, text: body.trim() });
      return '';
    });
    const photo = parts.length > 0;
    const doc = W.READ_DOC.exec(s);
    if (doc) {
      if (doc[1].trim()) parts.push({ n: 0, text: doc[1].trim() });
      s = s.slice(0, doc.index);
    }
    const read = parts.length > 1 || (parts[0] && parts[0].n)
      ? parts.map((p, i) => `**Photo ${p.n || i + 1}**\n${p.text}`).join('\n\n')
      : parts.length ? parts[0].text : '';
    return { own: s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), read, photo };
  }

  // The line of a chat in a list (its last message): what the database read off a file is not the person's words there
  // either (LexAgentWords.withoutReadings), nor are the marks a messenger draws as a look — *bold*, _italic_, ~struck~ (one cut
  // off by the end of the line too). `ProfiMessageRow.listWords` of the iPhone is the same rule.
  const LOOKS = /(^|[\s(«"„—–-])(\*{1,2}|_|~)(?=\S)([^*_~]*[^*_~\s])\2(?![\p{L}\p{N}])/gu;
  function listWords(text) {
    const W = global.LexAgentWords;
    return (W && W.withoutReadings ? W.withoutReadings(text) : String(text || '')).replace(/\s+/g, ' ').trim()
      .replace(LOOKS, '$1$3').replace(/^(\*{1,2}|_|~)(?=[\p{L}\p{N}«"(])/u, '');
  }

  // The person's own words of a message whose file the digest reads (as `ownWords` in ProfiDigest.swift): what the
  // database put there about the file goes — the marks of the file, what it read off a photo or out of a document
  // (readOff), and all of a voice message, a video note or a video (its words are what was said in it). What is left is
  // the caption the person wrote.
  function ownWords(text, digest, files) {
    if (/^(voice|audio|video)$/.test(digest.media) || files.some((f) => /^(voice|audio|video)$/.test(f.kind))) return '';
    let s = readOff(text).own;
    s = withoutFileMarks(s, files.length ? files : [{ kind: digest.media === 'image' ? 'image' : 'file' }]);
    return s.replace(/\[фото(?: \d{1,2})?(, текста на нём нет|, текст с картинки не прочитан)?\][ \t]*/g, '')
      .replace(/^\[(файл|текста в файле нет|текста нет)[^\]\n]*\][ \t]*/gm, '')
      .replace(/\n{3,}/g, '\n\n').trim();
  }

  // What the parts need to show the stored files (LexMessage.files): one for the order chats and the
  // chats of Lex — LexFileAttach.webIo (lex-file-attach.js).
  const fileIo = global.LexFileAttach.webIo;
  // The Russian form of a word by its number: 1 участник, 3 участника, 5 участников.
  function plural(n, one, few, many) {
    const a = Math.abs(n) % 100;
    const b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b === 1) return one;
    return b >= 2 && b <= 4 ? few : many;
  }

  // ── the ticks under what went to the client ─────────────────────────────────
  // The tick of Profi's list of chats, the same drawing, colours and size: one grey stroke, the
  // client has not read it yet; the second stroke and both blue, he has. The server says which. It is
  // the common part of the stamp now (LexMessage.ticks, В7.2): under what went in every channel.
  const TICK_NS = 'http://www.w3.org/2000/svg';
  const tickNode = (status) => global.LexMessage.ticks(status);

  function priceLine(price) {
    if (!price) return '';
    if (typeof price.summa === 'number') {
      const sum = String(price.summa).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
      const unit = price.edinica === 'час' ? 'per hour' : 'per job';
      return `${price.ot ? 'from ' : ''}${sum} ₽ ${unit}`;
    }
    return price.text || '';
  }

  // Where a box goes: the server decides (profi_reply_where.sql) — the place of the client's latest
  // message: Profi, Max, Telegram or WhatsApp. The box only names it: on Send before the press (a new
  // message from another place changes it with the next reading of the chat), in the line under it
  // after. null is Profi.
  function placeName(ch) {
    const c = global.LexMessage && global.LexMessage.CHANNELS[ch || 'profi'];
    return c ? c.name : 'Профи.ру';
  }

  // One box: the card of a message to a person (В7.20, В7.51; Gennady 07.12.2026: never a bubble until it went) — the
  // head (whom, where, «изменено тобой», «Ждёт тебя»), the words, the price, the row (В7.23): «Hold to send to <client>»,
  // Edit, Schedule…, the quiet Cancel. window is the row of the server; none yet while the answer is being written (the
  // same card, its row off). A box that went is one quiet line: what went stands in the chat as a message with its
  // ticks (the echo of the messenger, the monitor's message).
  // A draft that answers one message of the client carries its quote (В7.35), as the client will see it.
  // The text is the window's: the person may have changed it (Edit → Save). The window itself — its drawing, Edit, the
  // line of a refusal, the press on its way — is the one window of Lex (LexDraftBox.windows, lex-draft-box.js); its
  // presses go by the door of the chat (LexDraftBox.door: profi_* of an order chat, folder-send of a chat of the folders).
  // A caller that brings no window of its own (a check page calling LexProfi.boxNode): one is made for it, with the door
  // of its kind of chat.
  function withWindows(deps) {
    // follows: the order chat and the chat of the folders hear the signal of their section (profi, folders) for a press the
    // server took — the card is drawn anew by it, not by a reading of its own (dev-tools/budgets.json card-send, card-schedule)
    if (!deps.windows) deps.windows = global.LexDraftBox.windows({ refresh: () => Promise.resolve(deps.refresh && deps.refresh()), follows: !!deps.follows, putBack: deps.putBack, copy: deps.copy });
    if (!deps.door) {
      const P = global.LexChatProfile;
      const d = global.LexDraftBox.door({
        profile: P ? P.profileOfKind(deps.folder ? 'person' : 'order') : null, kind: deps.folder ? 'folder' : 'profi',
        rpc: deps.rpc, folderSend: deps.folderSend, chatKey: () => deps.chatKey || null, order: () => deps.order || null,
      });
      deps.door = () => d;
    }
    return deps;
  }

  // o (paintAnswer): slot — the place of the draft under its answer (the key it is drawn by until its window comes, and
  // the window takes that drawing over: LexDraftBox.windows, view.from); wait — no window yet, one is to come: the row
  // stands already, off and pale (03.12.2026, Gennady: «черновик без шума» — the row and its size from the first word, the
  // window turns the same row on); to — the channel the draft will go to as far as the chat knows; price — the line of the
  // price the window will have (an order chat).
  function boxNode(text, win, deps0, quote, o = {}) {
    const M = global.LexMessage;
    const deps = withWindows(deps0);
    const quoteNode = () => (quote && M.quote ? M.quote(quote, { io: fileIo, onPress: deps.openQuote || null }) : null);
    if (!win) {
      const to = o.to || deps.replyTo || null;
      const view = { key: o.slot || `writing:${text}`, root: 'lex-draft-box lex-profi-box', words: text, quote: quoteNode, price: o.price || null,
        card: Object.assign(cardOf(deps, to), { look: o.wait ? 'ask' : 'wait' }) };
      if (o.wait) {
        // The card as it will stand, its row off (03.12.2026, «черновик без шума»): the window that comes turns it on.
        const w = holdWords(deps, to, false, false);
        view.writing = true;
        view.editLabel = deps.folder ? 'Message to the person' : 'Message to the client';
        view.hold = { channel: to || 'profi', words: w.words, label: w.label, wait: true };
        view.taps = [{ label: 'Schedule…', role: 'schedule', wait: true }, { label: 'Cancel', role: 'cancel', wait: true, quiet: true }];
        // «Reply to…» too, where the window will have it: not on the first reply of an order, the one with a price (box_quote.sql)
        if (typeof deps.pickQuote === 'function' && !o.price) view.quoteTap = Object.assign(global.LexDraftBox.quoteTap(!!quote), { wait: true });
        view.lineRoom = true;
      }
      // No window will come (the tag did not close, the text is empty, the turn on the server has none): the draft alone.
      return deps.windows.draw(view, {});
    }
    const view = boxLook(win, deps, quote);
    view.from = o.slot || null;
    if (win.text == null) view.words = text;
    return deps.windows.draw(view, boxActs(win, deps));
  }

  // A window of the model as the card shows it, with the message it answers over its words. «Reply to…» and «Edit quote» in its
  // row (В7.172, Gennady 29.12.2026: «отредактировать, на какой кусок сообщения откликаться», and a card with no quote
  // takes one): the sheet of the last messages of this chat, a message or a part of it picked there; the server keeps it
  // (profi_box_quote). Only where the server says the quote may change (`quotes` of the window, box_quote.sql).
  function boxLook(win, deps, quote) {
    const M = global.LexMessage;
    const view = boxView(win, deps);
    view.root = 'lex-draft-box lex-profi-box';
    view.words = win.text;
    view.quote = () => (quote && M.quote ? M.quote(quote, { io: fileIo, onPress: deps.openQuote || null }) : null);
    view.price = priceLine(win.price) || null;
    if (win.quotes === true && !win.pressing && typeof deps.pickQuote === 'function') {
      view.quoteTap = global.LexDraftBox.quoteTap(!!win.quote, () => deps.pickQuote(win));
    }
    return view;
  }

  // The head of the card of a box (lex-draft-box.js, paintCard): whom — the client, the person, the group by its title —
  // and the place it goes to.
  function cardOf(deps, to) {
    const who = deps.group != null ? String(deps.group || '').trim() : String(deps.client || '').trim();
    // an order chat with no known messenger goes to Profi.ru (the hold says so too)
    return { who, messenger: to ? placeName(to) : deps.folder ? '' : placeName('profi'), editWord: 'Edit' };
  }

  // A box whose text may still change: nothing has gone out of it. The person's own text has its own Edit
  // (when it did not go); the server says the same (profi_box_text).
  function canEdit(win) {
    return !!win && !win.direct && (win.state === 'ready' || win.state === 'scheduled' || (win.state === 'failed' && !!win.retry));
  }

  // What a box says under it about where it stands: the server's state of the box in words.
  // who — whom the text went to: the client of an order, the person of a folder chat.
  // group — the title of the group of a folder chat: the lines name it («Sent to the group <title> in Telegram.»).
  // Then the server's own line about the quote that did not go (`note`, profi_box_note.sql), word for word.
  function stateLine(win, who = 'the client', group = null) {
    return [stateWords(win, who, group), win.note || ''].filter(Boolean).join(' ');
  }
  function stateWords(win, who, group) {
    const g = group != null ? `the group ${group}`.trim() : null;
    switch (win.state) {
      case 'scheduled': return global.LexSendLater.scheduledLine(win.sendAt);
      case 'queued': return sendingLine(win.channel, group);
      case 'sent': return win.channel ? `Sent to ${who} in ${placeName(win.channel)}.` : `Sent to ${who}.`;
      case 'failed': return g
        ? `Not sent to ${g}${win.channel ? ` in ${placeName(win.channel)}` : ''}. ${win.error || ''}`.trim()
        : `Not sent${win.channel ? ` to ${placeName(win.channel)}` : ''}. ${win.error || ''}`.trim();
      case 'unknown':
        return win.channel
          ? `${placeName(win.channel)} did not confirm it. Look at the chat there: Lex will not send it again. ${win.error || ''}`
          : `The site did not confirm it. Look at the chat on Profi: Lex will not send it again. ${win.error || ''}`;
      // A box whose tag named a time the server did not take (profi_box_at.sql): why it waits for a hold.
      default: return win.state === 'ready' && win.atNote ? win.atNote : '';
    }
  }

  // The row of a box and its line, from its state on the server, as the one window draws them (LexDraftBox.windows).
  // One set for the box in an answer of the model and for the person's own text at the end of the chat (outboxNode).
  // What sends to the client goes by a hold only (В7.23, Gennady 16.11.2026: a tap sends nothing anywhere):
  //   may leave (ready) — «Hold to send to <client>»; failed with a retry — «Hold to send again»;
  //     a box of the model has «⋯» by it (and the right button on the send): «Schedule…» — the same
  //     text at a time (lex-send-later.js), where the door of the chat has a time (an order chat) — and «Edit» — the
  //     words changed in the box itself;
  //   scheduled — «Hold to send now», «Edit», «Reschedule…» and «Cancel» (Gennady, 08.12.2026, as Slack): Edit
  //     changes the words where it waits (the time stays), Reschedule… the time (the words stay); Cancel — the box
  //     of the model waits for a send again, the person's own text leaves the chat and comes back into the field
  //     (deps.putBack). The box of the model and the person's own text alike; a box may have been born scheduled by
  //     the time of its tag (<client_text at="…">, profi_box_at.sql);
  //   the person's own text that did not leave — «Delete» as well.
  // «Cancel» and «Delete» work by a tap, as before: nothing goes to a person by them.
  function boxView(win, deps) {
    const open = !win.replaced && !win.cancelled && (win.state === 'ready' || (win.state === 'failed' && win.retry));
    const scheduled = !win.replaced && !win.cancelled && win.state === 'scheduled';
    const door = deps.door();
    const line = stateLine(win, boxWho(deps), deps.group);
    // Where it goes: the window says (`to`, a reply goes to the channel of the message it quotes); an older server — the
    // place of the client's latest message.
    const to = win.to || deps.replyTo || null;
    const card = Object.assign(cardOf(deps, to), { edited: !!win.edited && !win.direct });
    const P = global.LexDraftBox.pieces;
    const n = P ? P.count(win.text) : 1;
    const view = {
      // In pieces (В7.51, 14.12.2026): the pieces that went stand in the chat as its messages (the echo of the channel), the
      // card holds the rest; «Sending 2 of 3 to Profi.ru…» while they go.
      sent: P ? P.sent(win) : 0,
      going: win.state === 'queued' || win.state === 'sending',
      key: `win:${win.id}`,
      data: { window: win.id, state: win.cancelled ? 'cancelled' : win.replaced ? 'replaced' : win.state, direct: win.direct ? 'yes' : null },
      // A card that waits for its time is edited where it waits, the model's box and the person's own text alike
      // (Gennady, 08.12.2026, as Slack: «Hold to send now», «Edit», «Reschedule…», «Cancel»).
      editable: (canEdit(win) || scheduled) && !win.replaced && !win.cancelled,
      editLabel: deps.folder ? 'Message to the person' : 'Message to the client',
      line: line ? { text: line } : null,
      taps: [],
      hold: null,
      card,
    };
    // The look of the card (lex-draft-box.js, paintCard): waits for him — yellow; waits for its time or is on its way —
    // grey; what went — one quiet line (the lane has the real message: the echo of the messenger, the monitor's message);
    // cancelled — one quiet line; replaced by a newer variant — grey, no row.
    if (win.cancelled) {
      card.look = 'quiet';
      card.quiet = 'Cancelled — it will not be sent.';
      view.line = null;
    } else if (win.replaced) {
      card.look = 'replaced';
      view.line = { text: 'Заменено новым вариантом.' };
    } else if (win.state === 'sent') {
      card.look = 'quiet';
      card.quiet = line;
      view.line = null;
    } else if (open) {
      card.look = 'ask';
      if (view.line && win.state === 'failed') Object.assign(view.line, { error: true, lead: failedLead(win, deps.group) });
    } else if (win.state === 'failed' || win.state === 'unknown') {
      // not gone, and a second send is not safe (the monitor may have sent it): grey, no row, the reason in the line
      card.look = 'wait';
      if (view.line && win.state === 'failed') view.line.error = true;
    } else {
      card.look = 'wait';
    }
    if (open || scheduled) {
      const again = open && win.state === 'failed';
      const { words, label } = holdWords(deps, to, scheduled, again);
      // A box of the model keeps the room of its line: ready and scheduled are one height (03.12.2026).
      if (!win.direct) view.lineRoom = true;
      view.hold = { channel: to || 'profi', words, label, busy: door.kind === 'profi' ? 'Going to the monitor…' : 'Sending…' };
      if (open && !win.direct) {
        // The row of a card that waits for him: the hold, Edit (the card's own), Schedule… — the same text at a time
        // (lex-send-later.js), where the door of the chat has a time — and the quiet Cancel: the draft will not go.
        if (door.schedules) {
          view.taps.push({
            label: 'Schedule…', role: 'schedule',
            run: async (press) => {
              const at = await global.LexSendLater.pick({ text: plainOf(win.text), client: deps.client, at: null });
              if (at) press('Scheduling…', () => door.at(win, at));
            },
          });
        }
        view.taps.push({ label: 'Cancel', role: 'cancel', act: 'cancel', busy: 'Cancelling…', quiet: true });
      }
      // Waiting for its time: «Hold to send now», «Edit» (the words change where it waits, the time stays),
      // «Reschedule…» — the sheet of the time open on its time (the words stay) — and the quiet «Cancel»: the box of the
      // model waits for a hold again, the person's own text leaves the chat and comes back into the field.
      if (scheduled) {
        if (door.schedules) {
          view.taps.push({
            label: 'Reschedule…', role: 'schedule',
            run: async (press) => {
              const at = await global.LexSendLater.pick({ text: plainOf(win.text), client: deps.client, at: win.sendAt || null });
              // a box the watchman took meanwhile keeps its way: the press says so, nothing moves
              if (at) {
                press('Rescheduling…', async () => {
                  const r = await door.at(win, at);
                  return r && r.ok !== false && r.state && r.state !== 'scheduled'
                    ? Object.assign({}, r, { ok: false, text: 'It is on its way already: the time does not change.' }) : r;
                });
              }
            },
          });
        }
        view.taps.push({ label: 'Cancel', role: 'cancel', act: 'cancel', busy: 'Cancelling…', quiet: true });
      }
    }
    if (win.direct && (win.state === 'failed' || win.state === 'ready')) {
      view.taps.push({ label: 'Delete', role: 'delete', act: 'cancel', busy: 'Deleting…', last: true, quiet: true });
    }
    // A press of «Schedule…» the server has no row of yet (laterPress, 03.12.2026): the same card, its row drawn off and
    // the line of a press on its way — nothing to cancel or send yet.
    if (scheduled && n > 1 && view.line && P) view.line.text = `${view.line.text} ${P.atOnce(n, false)}`;
    if (win.pressing) {
      if (view.hold) view.hold.wait = true;
      view.taps = [];
      card.look = 'wait';
      view.line = { text: 'Scheduling…' };
    }
    return view;
  }

  // The first words of the line of a box that did not go (board 1б: «Not sent to Profi.ru.» --danger 600, the reason
  // --fg-muted) — the same words as stateWords.
  function failedLead(win, group) {
    const ch = win.channel ? placeName(win.channel) : '';
    return group != null ? `Not sent to ${`the group ${group}`.trim()}${ch ? ` in ${ch}` : ''}.` : `Not sent${ch ? ` to ${ch}` : ''}.`;
  }
  // The words of a text in pieces as one text (the sign of a cut is never shown, copied or put back into the field).
  function plainOf(text) {
    const M = global.LexMessage;
    return M && M.plainPieces ? M.plainPieces(text) : String(text || '');
  }

  // The words of the row that sends a box, and what a screen reader names it.
  function holdWords(deps, to, scheduled, again) {
    const name = firstName(deps.client);
    // The chat of a group names the whole group, the same words as the menu of the held arrow (2026-11-21).
    const group = deps.group != null ? `the group ${deps.group}`.trim() : null;
    const words = scheduled ? 'Hold to send now' : again ? 'Hold to send again' : group ? `Hold to send to ${group}` : name ? `Hold to send to ${name}` : 'Hold to send';
    const label = `Send${scheduled ? ' now' : again ? ' again' : ''} to ${group || name || (deps.folder ? 'the person' : 'the client')} on ${placeName(to)}. Hold to send`;
    return { words, label };
  }

  // The presses of a box, by the door of its chat.
  function boxActs(win, deps) {
    const door = deps.door();
    return {
      // The box the server took is on its way: «Sending to Telegram…» («The monitor is sending it.» on Profi) stands
      // under the row, off, until the chat read again draws its new state.
      send: async () => {
        const r = await door.send(win);
        const going = r && r.ok !== false && !r.busy && (r.state === 'queued' || r.state === 'sending');
        return going ? Object.assign({}, r, { after: sendingLine(r.channel || null, deps.group) }) : r;
      },
      text: async (words) => {
        const r = await door.text(win, words);
        if (r && typeof r.words === 'string') win.text = r.words;
        return r;
      },
      cancel: () => door.cancel(win),
      // The message it answers, or the part of it, picked by hand: the card shows what the server keeps at once — the quote, and the
      // messenger the quoted message leads to; the chat is drawn anew by the signal of its section.
      quote: async (q) => {
        const r = await door.quote(win, q);
        if (!r || r.ok === false || !r.box) return r;
        for (const k of ['quote', 'to', 'note', 'quotes', 'sendAt', 'state', 'channel']) { if (k in r.box) win[k] = r.box[k]; else delete win[k]; }
        return Object.assign({}, r, { saved: true, view: boxLook(win, deps, win.quote && typeof win.quote === 'object' ? win.quote : null) });
      },
    };
  }

  // The client as the button names him: the first word of his name («Дмитрий Петров» → «Дмитрий»).
  // The words of a turn of the model as one plain line for a line over the field and for Copy: the Markdown links
  // are their words, the marks of emphasis are gone, the paragraphs go through a space; cut at `max` signs.
  function plainLine(text, max) {
    const plain = String(text || '')
      .replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1')
      .replace(/(\*\*|__|~~|`)/g, '')
      .replace(/\s*\n\s*/g, ' ').trim();
    return plain.length > max ? plain.slice(0, Math.max(0, max - 1)).trimEnd() + '…' : plain;
  }

  function firstName(client) {
    return String(client || '').trim().split(/\s+/)[0] || '';
  }

  // The person's own text to the client, sent without the model (profi_send_text): it has no
  // answer of the model to stand in, so it stands at the end of the chat as an outgoing message
  // with its line and buttons, until what went to the client comes back into the chat. Which
  // ones stand here the server says (`outbox`, profi_send_later.sql). Its row and its line are the one window's
  // (LexDraftBox.windows) with the person's own bubble in place of the draft.
  function outboxNode(win, deps0) {
    const M = global.LexMessage;
    const deps = withWindows(deps0);
    // The message it answers, or the piece of it (`quote` of the window, quote_piece.sql), as on the message it becomes.
    const quote = () => (win.quote && M.quote ? M.quote(win.quote, { io: fileIo, onPress: deps.openQuote || null }) : null);
    // Not sent (17.11.2026): the common part of a message that did not go (LexMessage.unsent, the same as
    // under a word to Lex in the main chat) — «Not sent» and why, «Hold to retry» (a tap sends nothing to
    // the client, В7.23) when the monitor said a second sending is safe, «⋯» with Edit and Delete. It
    // stands until the person sends it again or deletes it (the server keeps it in `outbox`).
    if (win.state === 'failed' && M.unsent) {
      const root = make('div', 'lex-profi-msg is-sent lex-profi-outbox-item lex-unsent');
      root.dataset.window = String(win.id);
      const body = global.LexLinks.into(make('div', '', ''), plainOf(win.text), null, { captions: false });
      root.appendChild(M.bubble({ side: 'out', body, quote: quote() }));
      const door = deps.door();
      const cancel = async () => {
        try { await door.cancel(win); } catch (e) {
          if (deps.notify) deps.notify('Not done. ' + ((e && e.message) || ''));
          return false;
        }
        deps.refresh();
        return true;
      };
      let part = null;
      part = M.unsent({
        note: [win.channel ? `to ${placeName(win.channel)}` : '', win.error || ''].filter(Boolean).join(' · '),
        retryHold: true,
        onRetry: win.retry ? async () => {
          part.update({ sending: true });
          try {
            const r = await door.send(win);
            if (r && r.ok === false) throw new Error(r.text || '');
          } catch (e) {
            part.update({ sending: false, note: 'Not sent again. ' + ((e && e.message) || '') });
            return;
          }
          deps.refresh();
        } : null,
        onEdit: deps.putBack ? async () => {
          if (!deps.putBack(plainOf(win.text))) return;
          await cancel();
        } : null,
        copy: () => plainOf(win.text),
        onDelete: () => { cancel(); },
      });
      root.appendChild(part);
      return root;
    }
    // Waiting for its time: the grey card of a message that waits (lex-draft-box.js, paintCard; 07.12.2026: a message
    // that has not gone is never a bubble) — «Scheduled: …», «Hold to send now», «Edit», «Reschedule…» and «Cancel».
    if (win.state === 'scheduled') {
      const view = boxView(win, deps);
      view.root = 'lex-draft-box lex-profi-box';
      view.words = win.text;
      view.quote = quote;
      view.card.look = 'wait';
      return deps.windows.draw(view, boxActs(win, deps));
    }
    // On its way (queued): his bubble with the clock where the ticks will stand.
    const body = global.LexLinks.into(make('div', '', ''), plainOf(win.text), null, { captions: false });
    const fl = outboxFiles(win.files);
    if (fl) body.appendChild(fl);
    let stamp = null;
    if ((win.state === 'queued' || win.state === 'sending') && M.ticks) {
      // In the queue, not gone yet (В7.2, 27.11.2026): the clock where the ticks will stand; the queue sent it — the
      // message stands in the chat with its tick.
      stamp = M.stamp({ timeText: '', tail: M.ticks('queued') });
    }
    const bubble = M.bubble({ side: 'out', body, quote: quote(), stamp });
    const view = boxView(win, deps);
    // the person's own text is his bubble, not a card; what went keeps its line under it («Sent to the client in Telegram.»)
    const went = view.card && view.card.look === 'quiet' ? view.card.quiet : null;
    delete view.card;
    if (went) view.line = { text: went };
    view.root = 'lex-profi-msg is-sent lex-profi-outbox-item';
    view.body = bubble;
    view.noteFirst = true;
    return deps.windows.draw(view, boxActs(win, deps));
  }

  // The files that go with the person's own text of a chat of the folders (folder_send_files.sql, `files` of a send):
  // the cards of the field (LexMessage.fileChip), with no cross — they are on their way with the words. null — none.
  // o.busy — the files of a text that stands at the press and waits for them (localSend): the same cards, with no path
  // yet, paler, the common ring on the mark after 500 ms.
  function outboxFiles(list, o) {
    const M = global.LexMessage;
    const busy = !!(o && o.busy);
    const items = (Array.isArray(list) ? list : []).filter((f) => f && (f.path || busy || f.local || f.src));
    if (!items.length || !M || typeof M.fileChip !== 'function') return null;
    const root = make('div', 'lex-profi-outbox-files');
    // The photos of a press (03.12.2026): one album in the one 3:4 shape from the press, the pictures of this page
    // (src — the field's preview); the message the server makes of it keeps these very pictures (LexMessage.morph).
    const pics = M.album ? items.filter((f) => f.kind === 'image' && f.src) : [];
    if (pics.length) root.appendChild(M.album(pics.map((f) => ({ src: f.src, name: f.name || '' })), { who: 'You' }));
    for (const f of items) {
      if (pics.includes(f)) continue;
      root.appendChild(M.fileChip({ name: f.name || (f.kind === 'image' ? 'Photo' : ''), mime: f.mime || '', bytes: f.bytes || 0 },
        busy ? { busy: true } : undefined));
    }
    return root;
  }

  // ── «While you're busy» (profi_busy.sql, 2026-11-19) ──────────────────────────────────────────────────
  // The bot's short message to the client while Gennady is busy stands at the end of the chat as a text that
  // has not gone yet, like his own text on its way (outboxNode): until it goes (then it is the message in the
  // chat), is cancelled, or is taken into a box. `busy` of profi_open says the state and what it holds:
  //   waiting    the countdown: «Goes at 14:05», Cancel with the seconds on it (В7.29) and Edit; at zero —
  //              «Sending now…», the buttons gone (the bot has the text);
  //   rewriting  the client wrote more, the agent writes the text again: Cancel;
  //   cancelled, not_sent   the text stays and Edit; what the bot says about it (`reason`) is its own words,
  //              Russian, shown as they are.
  // Edit takes the text into a box of the chat (the same box as the draft after a call): the bot stops the
  // countdown and the chat shows the box, to change by hand and send by holding (В7.23). Both buttons go to the
  // bot (profi_busy_command) with the job they were pressed on; the bot's word comes back as the result of the
  // command, a refusal stands under the text.
  // d: rpc, order, refresh() — read the chat again, edited() — the box came, show it.
  const BUSY_WAIT_S = 8;
  const clockOf = (sec) => new Date(sec * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  const BUSY_REFUSED = {
    changed: 'The text has just changed. Look at it again.',
    closed: 'It is not waiting any more.',
  };
  const busyRefusal = (code) => BUSY_REFUSED[code] || 'It did not go.';
  async function busyResult(rpc, id, seconds) {
    const until = Date.now() + seconds * 1000;
    for (;;) {
      let r = null;
      try { r = await rpc('profi_command_result', { p_id: id }); } catch (_) { /* once more below */ }
      if (r && r.done) return r.result || {};
      if (Date.now() >= until) return { ok: false, error: 'The monitor did not answer. Is the working Mac awake?' };
      await new Promise((res) => setTimeout(res, 500));
    }
  }
  // A press on Cancel or Edit, from the card or from a button of a notification: the command goes to the bot with
  // the job it was pressed on, the bot's word is waited for. → { ok, error? } (error — words to show as they are).
  async function busyCommand(rpc, order, kind, job) {
    try {
      const r = await rpc('profi_busy_command', { p_op_id: newOpId(), p_order: String(order), p_kind: kind, p_job: job || '' });
      if (!r || !r.ok) return { ok: false, error: busyRefusal(r && r.error) };
      const res = await busyResult(rpc, r.id, BUSY_WAIT_S);
      return res.ok ? { ok: true } : { ok: false, error: res.error || 'The agent did not take it.' };
    } catch (e) {
      return { ok: false, error: (e && e.message) || 'The command did not go.' };
    }
  }
  // What a press said, kept by the order and the job it was made on: while the bot answers, the chat is drawn again at
  // the database's signal (a command in the queue changes the section — the live check, 19.11.2026: the card made then
  // forgot «Cancelling…» and its buttons were on again), and the card made then must still say the words of the press
  // — or the bot's refusal, the card standing as it was. `paint` is the newest card's: the one a press repaints.
  const busyTalk = new Map();
  function talkOf(key) {
    let t = busyTalk.get(key);
    if (!t) {
      t = { pending: '', refused: '', paint: null };
      busyTalk.set(key, t);
      if (busyTalk.size > 40) busyTalk.delete(busyTalk.keys().next().value);
    }
    return t;
  }
  function busyNode(b, d) {
    const M = global.LexMessage;
    // A message to the client that has not gone: the grey card of one that waits for its time (lex-draft-box.js; 07.12.2026,
    // no bubble of a message that has not gone) — it goes by itself unless he cancels it.
    const root = make('div', 'lex-draft-box lex-profi-box lex-profi-busy is-card is-wait');
    root.dataset.busy = b.state;
    // The seconds are counted on the server's clock (`now`), not on the page's.
    const skew = Number.isFinite(b.now) ? b.now - Date.now() / 1000 : 0;
    const secondsLeft = () => (b.sendAt || 0) - (Date.now() / 1000 + skew);
    const span = b.sendAt && b.at && b.sendAt > b.at ? b.sendAt - b.at : 0;
    // pending — the words of a press under way; refused — what the bot or the server answered to the last press.
    const talk = talkOf(`${d.order}|${b.job}`);
    let cd = null;
    let seen = false;

    const press = (kind) => async () => {
      talk.pending = kind === 'cancel' ? 'Cancelling…' : 'Opening the text…';
      talk.refused = '';
      if (talk.paint) talk.paint();
      const res = await busyCommand(d.rpc, d.order, kind, b.job);
      talk.pending = '';
      if (!res.ok) talk.refused = res.error;
      else if (kind === 'edit' && d.edited) d.edited();
      if (talk.paint) talk.paint();
      if (d.refresh) d.refresh();
    };

    function paint() {
      const going = b.state === 'waiting' && secondsLeft() <= 0;
      const words = String(b.text || '').trim();
      const head = global.LexDraftBox.head({ who: String(d.client || '').trim(), messenger: 'Профи.ру', copy: words ? () => M.copyText(words) : null });
      const text = global.LexLinks.into(make('div', 'lex-draft-card-text'), b.text || '', null, { captions: false });
      const when = b.state === 'waiting' && b.sendAt ? make('div', 'lex-draft-box-info', `Goes at ${clockOf(b.sendAt)}`) : null;
      const line = talk.pending || talk.refused || (
        going ? 'Sending now…'
          : b.state === 'waiting' ? (b.retry ? `It did not go${b.reason ? `: ${b.reason}` : ''}. Trying again.` : '')
          : b.state === 'rewriting' ? 'The client wrote more: the agent writes the text again.'
          : b.state === 'cancelled' ? 'Cancelled: it will not go.'
          : b.reason || 'The agent did not send it.');
      const note = make('div', 'lex-profi-box-note', line);
      note.setAttribute('role', 'status');
      const foot = make('div', 'lex-profi-box-foot');
      cd = null;
      const can = (b.state === 'waiting' && !going) || b.state === 'rewriting' || b.state === 'cancelled' || b.state === 'not_sent';
      if (can) {
        if (b.state === 'waiting' || b.state === 'rewriting') {
          const cancel = button('lex-profi-btn is-danger', 'Cancel', press('cancel'));
          cancel.dataset.role = 'busy-cancel';
          if (talk.pending) cancel.disabled = true;
          foot.appendChild(cancel);
          if (b.state === 'waiting' && !talk.pending) cd = M.countdown(cancel);
        }
        if (b.state !== 'rewriting') {
          const edit = button('lex-profi-btn', 'Edit', press('edit'));
          edit.dataset.role = 'busy-edit';
          if (talk.pending) edit.disabled = true;
          foot.appendChild(edit);
        }
      }
      foot.hidden = !foot.childElementCount;
      root.replaceChildren(...[head, text, when, foot, note].filter(Boolean));
      if (cd) {
        const left = Math.max(0, secondsLeft());
        cd.set(left, span > 0 ? left / span : 0);
      }
    }
    talk.paint = paint;
    paint();

    // The seconds go on by themselves between the server's words; at zero the buttons go (the bot has the text).
    if (b.state === 'waiting' && b.sendAt) {
      const timer = setInterval(() => {
        if (!root.isConnected) { if (seen) clearInterval(timer); return; }
        seen = true;
        const left = secondsLeft();
        if (left <= 0) { clearInterval(timer); paint(); return; }
        if (cd) cd.set(left, span > 0 ? left / span : 0);
      }, 1000);
    }
    return root;
  }

  function sendingLine(ch, group = null) {
    if (group != null) return `Sending to the group ${group}`.trim() + (ch ? ` in ${placeName(ch)}` : '') + '…';
    return ch ? `Sending to ${placeName(ch)}…` : 'The monitor is sending it.';
  }

  // Whom a box of a chat sends to, as its lines name it: the client of an order, the person or the group of a folder.
  function boxWho(deps) {
    if (deps.group != null) return `the group ${deps.group}`.trim();
    return deps.folder ? 'the person' : 'the client';
  }

  function strokeIcon(paths, size) {
    const svg = document.createElementNS(TICK_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('aria-hidden', 'true');
    for (const [tag, attrs] of paths) {
      const n = document.createElementNS(TICK_NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      n.setAttribute('fill', 'none');
      n.setAttribute('stroke', 'currentColor');
      n.setAttribute('stroke-width', '2');
      n.setAttribute('stroke-linecap', 'round');
      n.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(n);
    }
    return svg;
  }
  // The arrow out of the window: the order on the site of Profi.
  const outIcon = () => strokeIcon([['path', { d: 'M14 4h6v6' }], ['path', { d: 'M20 4l-9 9' }],
    ['path', { d: 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5' }]], 20);

  // ── an order chat ───────────────────────────────────────────────────────────
  // The channel of a message of an order chat that the server does not name otherwise: the site
  // of Profi. Messages of the client from Max, Telegram or WhatsApp come named (`channels`).
  const CHANNEL = 'profi';


  // The words of a message of the monitor as its bubble shows them: the links to its photos and the marks
  // of its files the bubble draws itself are out (the quote of it and Copy take the same words).
  function wordsOf(t) {
    const out = t.origin === 'profi_sent' || t.origin === 'folder_out';
    const shots = !out ? photosOf(t.attachments) : [];
    const stored = storedFilesOf(t.attachments);
    let words = shots.length ? withoutPhotoLinks(t.text, shots) : String(t.text || '');
    if (stored.length) words = withoutFileMarks(words, stored);
    return words;
  }

  // The formatting of a message of a person or of Gennady (message_markdown_look.sql, 28.11.2026): `look.markdown`, the
  // text in the Markdown of the chat dialect the database of events wrote from the entities of Telegram, the marks of
  // WhatsApp, the elements of Max. The marks of the files and the links to the photos the bubble draws itself stand
  // round it as round the text, so they go the same way (wordsOf). '' — no formatting, or a digest of the file stands
  // (its own words stay plain): the bubble draws the text as before. The line of the list, the quote, Copy and the
  // notifications keep the plain text.
  function markdownOf(t, look) {
    const md = look && typeof look.markdown === 'string' ? look.markdown : '';
    if (!md.trim() || digestOf(look) || !global.LexMarkdown) return '';
    const out = t.origin === 'profi_sent' || t.origin === 'folder_out';
    const shots = !out ? photosOf(t.attachments) : [];
    const stored = storedFilesOf(t.attachments);
    let words = shots.length ? withoutPhotoLinks(md, shots) : md;
    if (stored.length) words = withoutFileMarks(words, stored);
    return words;
  }

  // The words of a message with the digest of its file (digestOf): { own, digest } — the person's own words and the
  // Markdown of the digest ('' — none). Without a digest, what the database read off its files and left in the text
  // (readOff: an older message, a message of Profi's site whose look has no digest) is the digest, `read` — { media }:
  // it stands folded under the same button (LexMessage.digestFold), never as the person's words; otherwise `own` is
  // wordsOf(t). The quote and Copy take both.
  function partsOf(t, look) {
    const digest = digestOf(look);
    if (!digest) {
      const words = wordsOf(t);
      const r = readOff(words);
      if (!r.read) return { own: words, digest: '' };
      const media = r.photo || photosOf(t.attachments).length || storedFilesOf(t.attachments).some((f) => f.kind === 'image') ? 'image' : 'file';
      return { own: ownWords(words, { media }, storedFilesOf(t.attachments)), digest: r.read, read: { media } };
    }
    const out = t.origin === 'profi_sent' || t.origin === 'folder_out';
    const shots = !out ? photosOf(t.attachments) : [];
    const text = shots.length ? withoutPhotoLinks(t.text, shots) : String(t.text || '');
    return { own: ownWords(text, digest, storedFilesOf(t.attachments)), digest: digest.text };
  }
  const shownWords = (t, look) => {
    const p = partsOf(t, look);
    return [p.own, p.digest].filter(Boolean).join('\n\n');
  };

  // What a quote says of a message the screen has (В7.35), while the server has not said it yet: the
  // draft of an answer still being written names the message it answers by its short number (the
  // attribute `reply_to` of <client_text>, profi_message_looks.sql); the window of the box brings the
  // server's quote when the answer is done.
  function quoteOfTurn(t, look, client) {
    const files = storedFilesOf(t.attachments);
    const voice = files.find((f) => f.kind === 'voice' || f.kind === 'audio');
    const photo = files.find((f) => f.kind === 'image' && f.path) || photosOf(t.attachments)[0] || null;
    const video = files.find((f) => f.kind === 'video');
    const kind = look.sticker ? 'sticker' : voice ? 'voice' : video ? 'video' : photo ? 'photo' : files.length ? 'file' : 'text';
    // The person of a chat of a folder writes as folder_in; in a group his name rides in the look (author).
    const mine = t.origin !== 'profi_client' && t.origin !== 'folder_in';
    const author = typeof look.author === 'string' && look.author.trim() ? look.author.trim() : null;
    return {
      uid: String(t.uid || ''), who: mine ? 'me' : 'client', name: mine ? null : (author || client || null),
      text: look.sticker ? (look.sticker.emoji || '') : shownWords(t, look), kind,
      seconds: (voice || video || {}).duration || null,
      photo: photo ? (photo.path ? { path: photo.path } : { url: photo.url }) : null,
    };
  }

  // The piece of a message an answer is to, for the line of a reply and for what goes with it (quote_piece.sql): the words
  // as selected, and about where they start in the message — the place of the same words nearest to `at` (the selection
  // itself), in UTF-16 units; a formatted text may not have them word for word, then `at` itself. The line is the draft of
  // the chat, so the piece is no longer than PIECE_MAX. null — nothing selected.
  const PIECE_MAX = 2000;
  const PICK_LAST = 40;   // the messages the sheet of a card's quote has (pickQuote)
  function pieceFrom(part, whole, at) {
    let words = String(part || '').trim();
    if (!words) return null;
    if (words.length > PIECE_MAX) words = words.slice(0, PIECE_MAX).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
    const near = Number.isInteger(at) && at >= 0 ? at : null;
    const text = String(whole || '');
    let best = -1;
    for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + 1)) {
      if (best < 0 || (near !== null && Math.abs(i - near) < Math.abs(best - near))) best = i;
      if (near === null) break;
    }
    const offset = best >= 0 ? best : near;
    return { quoteText: words, ...(offset === null ? {} : { quoteOffset: offset }) };
  }
  // A quote of a piece shows its words, not the start of the message (the server's own does: lex_quote_piece).
  const pieceQuote = (q, words) => (q && words ? Object.assign({}, q, { text: words, kind: 'text', piece: true }) : q);

  // The short number of a message in what the model reads (profi_message_looks.sql): the first 6 hex of
  // SHA-256 of its uid. The page counts it for the messages it shows, to find the one a draft answers.
  function shortNumber(uid) {
    const subtle = global.crypto && global.crypto.subtle;
    if (!subtle || typeof TextEncoder !== 'function') return Promise.resolve(null);
    return subtle.digest('SHA-256', new TextEncoder().encode(uid))
      .then((buf) => [...new Uint8Array(buf).slice(0, 3)].map((b) => b.toString(16).padStart(2, '0')).join(''))
      .catch(() => null);
  }

  // deps: rpc, copy, order, reload(), putBack(text) — a text taken back from the way to the
  // client, or a box to edit by hand, goes into the field; onClean(on) — the clean view
  // changed; clean — false: the chat opens with the discussion shown (Reply yourself);
  // the look of a message (В7.35–В7.40): sheet({ title, body, onClose }) → { close } — the common sheet
  // of the window; showInChat(uid) — the chat goes to a message and lights it; reply({ quoteUid, head,
  // quoteText?, quoteOffset?, text }) — the line of a reply over the field (В7.26), to the whole message or to the piece
  // quoteText of it; replyPiece() — that piece, { text, offset } or null; replyQuote() — the uid of the message the line
  // of a reply answers now, or null; replyDone() — the text left with it, the line goes; ask({ quoteUid, n, head, text,
  // lines }) — the line of Ask Lex over the field (29.11.2026): the arrow sends a word to Lex about those messages.
  // the agent «Кто это» (В7.50, В7.54) — deps also gives: go(place) — a press on a link of Lex inside its words or on a
  // line of its message («chat/p:<person>», «order/<number>»): the screen opens that chat. A word of the field goes to
  // the agent (the page: wc-app.js send, sendWhois) only with the line «Reply to Lex» Gennady put by Reply in its menu, in
  // the chat of a person and of a group alike; there are no buttons. whoScreen() — the window's own
  // chat: the press of the head that opens the screen of whom the chat is with right of it (wc-app.js), or null (a frame
  // of a tile: the sheet of the card, the section Agents).
// folder — the chat of a person or a group of a folder of chats (Kolya, Other; folder_chats.sql): the same
  // messages, with no order over them. The person's chat has the model, the assistant in correspondence
  // (assistant_folder_chats.sql): a tap gives the text to the model, its boxes go by the door of the chat
  // (LexDraftBox.door, deps.folderSend(body) — the edge function folder-send); holding the arrow, sendText(text,
  // quoteUid, opts) → true once the server took the text for the person (the page sends it by the same door). The chat of a group is the same in everything (Gennady, 30.11.2026): the menu, the
  // box and the lines under the text name the group, for every member of it reads the text (Gennady, 20.11.2026). A chat
  // for reading only (data.send false, a person's or a group's) answers why (the door's closed()).
  const FRESH = new Map();   // chatKey → { sent, uids } — the talk written on this page since it was hidden (createChat, fresh)
  function createChat(deps) {
    const folder = !!deps.folder;
    let data = null;
    // The view of the talk with Lex (docs/spec/21-chat-canvas.md, «Разговор с моделью в чате человека», 25.11.2026): the
    // chat's own). What stood before a message that went to the person is off the screen, its sign is the mark in the line
    // of the time of that message (LexMessage.talkMark); what nothing went after — the tail — is in sight, in a chat never
    // touched too (Gennady, 02.12.2026). Kept on the server for every device (chat_view_set, `view` of profi_item /
    // folder_item) is one word: clean — «hide all», the tail too; a word to Lex from the field takes it off, so that the
    // answer is seen, and so does a chat opened by Reply yourself. What is shown over that is this screen's alone and
    // lives until the chat is left or a message goes: all — the button in the bar, open — the messages whose mark is
    // pressed ('tail' — the talk after the last of them). A task chat of an agent has none of it.
    let clean = false;
    let all = false;
    const open = new Set();
    // The last message that went to the person, as the server says (`view.sent`, late ones left out): a new one puts what
    // was shown away. undefined — not said yet.
    let sentUid;
    // What the last painting put: the marks by the uid of their message, the place of every turn of the talk, and whether
    // none of the talk is on the screen (the button in the bar, its words).
    let marks = new Map();
    let placeOf = new Map();
    let hides = false;
    // The words to the server on their way: an answer read meanwhile says the view of before, and is not taken.
    let viewWrites = 0;
    // The first view the server gave this chat is taken as it is, or — opened by Reply yourself — told the server.
    let viewTaken = false;
    // The boxes of the chat are the one window of Lex (LexDraftBox.windows): it keeps the words being typed into a box
    // (Edit, not yet saved), the line of a refusal and a press on its way while the answer is drawn again.
    const windows = global.LexDraftBox.windows({
      refresh: () => Promise.resolve(deps.reload && deps.reload()),
      // the chat is drawn anew by the signal of its section after a press the server took (deps.follows: the page)
      follows: !!deps.follows,
      putBack: deps.putBack, copy: deps.copy,
    });
    // The door of the chat: where its boxes and its held arrow send, by its profile (LexChatProfile.doorOf). One per
    // kind of the chat, so that the number of a press that got no answer stays for the next press.
    let doorNow = null;
    const door = () => {
      const profile = self.profile();
      const kind = global.LexChatProfile ? global.LexChatProfile.doorOf(profile) : folder ? 'folder' : 'profi';
      if (doorNow && doorNow.kind === kind) return doorNow;
      doorNow = global.LexDraftBox.door({
        profile, kind, rpc: deps.rpc, folderSend: deps.folderSend,
        chatKey: () => (data && data.chatKey) || null,
        order: () => deps.order,
        // A chat of the folders that takes no messages (for reading only, in no folder): a press says why and sends nothing.
        closed: () => (!data || data.send ? '' : 'This chat takes no messages now.'),
      });
      return doorNow;
    };
    const boxDeps = () => ({ rpc: deps.rpc, copy: deps.copy, refresh: deps.reload, notify: deps.notify,
      putBack: deps.putBack, replyTo: (data && data.replyTo) || null, client: (data && data.client) || null,
      openQuote: (q) => self.openQuote(q), pickQuote: (win) => self.pickQuote(win), folder, windows, door,
      // the chat of a group: its whole title names where a box goes (every member reads it)
      group: folder && data && data.kind === 'group' ? String(data.title || data.client || '').trim() : null });
    // The look of a message (В7.35–В7.40). The messages of the monitor the screen drew, by uid (the sheet
    // of a quote shows one with its neighbours, a toggle draws one again); their short numbers; the edited
    // ones whose earlier text is open; the message the last word to Lex answered (its draft carries its
    // quote while it is being written); the list of turns the screen draws into.
    const drawn = new Map();
    // Albums (folder_turn_albums.sql, 03.12.2026): the server says which turns are one album — `album` {id, idx, size}
    // on each part (wc-history.js toTurn). The first part draws them all in its one 3:4 shape; the others stand hidden in
    // their places. A part that came is first seen at `firstSeen`: a fresh photo of the person at the end of the chat waits
    // up to a second after the latest of its parts (HOLD_MS), so an album is drawn whole from its first frame.
    const firstSeen = new Map();
    let holdTimer = null;
    const HOLD_MS = 1000;
    const mediaTurn = (t) => (Array.isArray(t.attachments) && t.attachments.some((a) => a && (a.kind === 'image' || a.kind === 'video')))
      || /^\s*\[(фото|видео)/.test(String(t.text || ''));
    // The album as one turn: its first part with the files of every part in order and the words of the one part that has
    // words of its own (the caption); a part whose file has not come is its empty cell (albumComing).
    const albumTurnOf = (t) => {
      const parts = t.albumParts;
      const cap = parts.find((p) => withoutFileMarks(p.text, [{ kind: 'image' }, { kind: 'video' }]).trim()) || parts[0];
      const attachments = [];
      let coming = 0;
      for (const p of parts) {
        const files = (Array.isArray(p.attachments) ? p.attachments : []);
        if (files.length) attachments.push(...files); else if (/\[фото/.test(p.text)) coming += 1;
      }
      return Object.assign({}, t, { text: cap.text, attachments, albumComing: coming });
    };
    const numbers = new Map();
    const counted = new Set();
    const earlierOpen = new Set();
    let sentQuote = null;
    let sentPiece = null;
    // What each answer with drafts was drawn from (paintAnswer): the same is not drawn again.
    const painted = new WeakMap();
    // The answers this page streamed (their drafts wait for the windows the server makes when the turn ends), and the
    // number of each answer's node: the place of a draft under it is `slot:<n>:<i>` (paintAnswer).
    const streamed = new WeakSet();
    // When an answer streamed here ended (its first drawing without the stream), and the timer that draws it once more
    // when its wait is over: a draft waits for its window at most WAIT_MAX after the end, as on the iPhone (noteBoxWaits,
    // 90 s). A chat that cannot be read (06.12.2026: profi_item over the statement timeout of the base, 500 at every read)
    // never brings the turn done, and the row stood pale, «writing», for good — now the draft stands alone, no row.
    const endedAt = new WeakMap();
    const WAIT_MAX = 90000;
    const answerNo = new WeakMap();
    let answers = 0;
    // The server's turn of an answer is done in what the chat read last: its windows came with it (the base makes them in
    // the same write that ends the turn, lex_profi_turn_closed) — a draft with none of them will get none.
    const turnDone = (uid) => {
      const c = data && data.chat && data.chat.conversation;
      const rows = c && Array.isArray(c.turns) ? c.turns : [];
      const r = uid ? rows.find((x) => x && x.turn_uid === uid) : null;
      return !!r && !(r.live && typeof r.live === 'object') && r.state !== 'running';
    };
    let lane = null;
    // What my press changed on a message before the server has it (the press is Gennady's «yes»; Stream Chat does
    // reactions and edits so too, «What's optimistic and what isn't»): uid → { react, edit }.
    //   react — my reaction { emoji | null (taken off), at }: it goes when a reading brings the same reaction (the `data`
    //           setter) or the server refuses (react);
    //   edit  — the new words of my message that went to a person { text, at, t0, was, edits } (editNow, 03.12.2026): the
    //           bubble shows them at the press with the clock of «on its way»; it goes when a reading brings the edit
    //           (settleEdit: the turn has the new words, or other words than at the press and one more earlier text), when
    //           the server refuses (back) and after EDIT_TTL in any case — a messenger that never answered must not hide
    //           for good what the chat says (the iPhone's PressMine.ttl);
    //   gone  — my «Delete for everyone» of my message that went { at, t0 } (deleteSent, 15.12.2026): the bubble is marked
    //           deleted at the press (the bin, «deleted», paler); it goes when a reading brings `deletedAt`, when the server
    //           refuses and after EDIT_TTL.
    // All are mixed into the look of the message (lookOf) and into what the message is drawn from (sigOf); the words of
    // an edit also into the turn (withEdit), which the bubble, Copy, Edit, a quote and Forward read.
    const pressMine = new Map();
    const EDIT_TTL = 90000;
    const mineOf = (uid, kind) => { const m = pressMine.get(uid); return (m && m[kind]) || null; };
    const putMine = (uid, kind, v) => {
      const m = Object.assign({}, pressMine.get(uid));
      if (v) m[kind] = v; else delete m[kind];
      if (m.react || m.edit || m.gone) pressMine.set(uid, m); else pressMine.delete(uid);
    };
    const goneLive = (uid) => { const g = mineOf(uid, 'gone'); return g && Date.now() - g.t0 < EDIT_TTL ? g : null; };
    const editLive = (uid) => { const e = mineOf(uid, 'edit'); return e && Date.now() - e.t0 < EDIT_TTL ? e : null; };
    const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
    // The turn with the words of my edit on its way (marked, so it is never taken for what a reading brought).
    const withEdit = (t) => {
      const e = t && t.uid ? editLive(String(t.uid)) : null;
      return e && !t.editNow ? Object.assign({}, t, { text: e.text, editNow: true }) : t;
    };
    // A reading drew the message t: it has the edit now — the press says nothing any more.
    const settleEdit = (uid, t) => {
      const e = mineOf(uid, 'edit');
      if (!e || !t || t.editNow) return;
      const now = flat(wordsOf(t));
      const l = data && data.looks ? data.looks[uid] : null;
      const n = l && Array.isArray(l.edits) ? l.edits.length : 0;
      if (now === flat(e.text) || (now !== flat(e.was) && n > e.edits) || !editLive(uid)) putMine(uid, 'edit', null);
    };
    const lookOf = (uid) => {
      const l = data && data.looks && uid ? data.looks[uid] : null;
      let base = l && typeof l === 'object' ? l : {};
      // Who wrote a message of a group, by the screen's words (a member with no name).
      const author = typeof base.author === 'string' ? global.LexMessage.memberName(base.author) : null;
      if (author !== null && author !== base.author) base = Object.assign({}, base, { author });
      const m = mineOf(uid, 'react');
      if (m) {
        const others = (Array.isArray(base.reactions) ? base.reactions : []).filter((r) => !(r && r.who === 'me'));
        base = Object.assign({}, base, { reactions: m.emoji ? [...others, { emoji: m.emoji, who: 'me', at: m.at }] : others });
      }
      const g = goneLive(uid);
      if (g && !base.deletedAt) base = Object.assign({}, base, { deletedAt: g.at });
      const e = editLive(uid);
      if (e) {
        // My edit on its way: «edited» at the time of the press, the clock in the box of the ticks, and no formatting of
        // the old words (look.markdown would draw them).
        base = Object.assign({}, base, { editedAt: e.at, status: 'queued', editing: e.at });
        delete base.markdown;
      }
      return base;
    };
    // The branch «who is this» (19.11.2026, В7.50; no buttons since 21.11.2026, В7.54): a turn of it is drawn from its
    // look {case, turn, by, kind, headline, writer, rows, ask, open}. Nothing of it waits for a word of Gennady, in the chat of
    // a person and of a group alike (Gennady, 01.12.2026 and 09.12.2026: a group is a chat like a person's): the arrow with no
    // line is the assistant's, the way to the agent is Reply in the menu of its message. A task chat of an agent of the base
    // (a:, the section «Agents», 21.11.2026) is made of such turns alone (`editor:<n>`): the agent's words, Gennady's, the
    // system's; Gennady just writes words.
    const WHOIS_UID = /^profi:(?:whois|editor):[0-9]{1,18}$/;
    const agent = () => !!(data && data.kind === 'agent');
    const whoisOf = (uid) => {
      const w = lookOf(uid).whois;
      return w && typeof w === 'object' ? w : null;
    };
    // The last turn of a case, whoever wrote it: what Lex has not answered yet is a word of Gennady that is the last.
    const lastOfCase = (id) => {
      let last = 0;
      for (const l of Object.values((data && data.looks) || {})) {
        const w = l && typeof l === 'object' ? l.whois : null;
        if (w && w.case === id && Number(w.turn) > last) last = Number(w.turn);
      }
      return last;
    };
    // A word of Gennady the server refused, by the uid of the turn it answered: { error } — «Не отправлено: …» stands in
    // red under that message until the next word goes.
    const whoisNote = new Map();
    // The word of Gennady to Lex that the database has not shown yet (a press of Send that answers the agent, the page:
    // wc-app.js sendWhois). At the press it stands at the end of the chat «Sending…»; once the server took it Lex
    // «thinks» under it; it goes the moment the chat draws the word itself, or in 8 s if that does not come.
    // { text, at, state: 'sending' | 'taken', before: the uids of his words the chat had, quoteUid }.
    let whoisWord = null;
    let whoisWordTimer = 0;
    // Texts to the person of a chat of the folders that stand at the end of the chat from the press (27.11.2026: a
    // text with files does not wait for them): { text, files, state: 'queued' | 'taken' | 'failed', note, seen,
    // onRetry, onEdit, onDelete } — until the server's outbox brings the same text (taken, then a fresh reading).
    const localSends = [];
    // The bubbles of the presses at the end of the feed (paintPresses, 03.12.2026): the key of a press (its number, or the
    // server's row) → its node; the words of a node (a server that names no number: the message is found by them); the
    // keys of the presses that became their message (never drawn again).
    const pressNodes = new Map();
    const pressWords = new WeakMap();
    const pressTaken = new Set();
    // The moment of a press, by its node: a server that names no number finds the message by its words, never an older one.
    const pressWhen = new WeakMap();
    // A number of a press, as the server keeps it: lower case (the window of an order chat, 'profi:direct:' || lower(op)).
    const opKey = (op) => (op ? String(op).toLowerCase() : '');
    const pressKey = (x) => (x && x.press ? x.press : x && x.op ? `op:${opKey(x.op)}` : x && x.id != null ? `id:${x.id}` : '');
    let pressSeq = 0;
    // The press as the device keeps it until the server has it (webchat/wc-kept-sends.js): a restart loses nothing of one that is
    // kept whole. Not a voice message (its sound is this window's), not a «Schedule…» (refused, its words go back into the field).
    // l.kept — the device has written it whole (it may refuse: a full disk).
    const keepPress = (l) => {
      if (typeof deps.keepSend !== 'function' || l.sendAt || !l.op || (l.files || []).some((f) => f && f.kind === 'voice')) return;
      const n = l.keeping = (l.keeping || 0) + 1;
      l.kept = false;
      deps.keepSend(self, l).then((whole) => { if (l.keeping === n) l.kept = whole; });
    };
    const forgetPress = (l) => { if (typeof deps.forgetSend === 'function' && l.ops && l.ops.length) deps.forgetSend(l.ops[0]); };
    // The server has a press whose answer was not heard: its row says more than «sending». In a chat of a folder that word is no answer yet —
    // the base did not take the text, the row stays so, and only the same number again moves it (folder-door.ts handOver, 502).
    const serverHas = (l, rows) => l.state === 'failed' && !l.refused && rows.some((r) => opKey(r.op) === opKey(l.op) && !(folder && r.state === 'sending'));
    // The press of this page a number of the server belongs to (its first number or a Retry's).
    const twinOf = (op) => {
      const k = opKey(op);
      return k ? localSends.find((l) => !l.sendAt && Array.isArray(l.ops) && l.ops.some((o) => opKey(o) === k)) || null : null;
    };
    // The rows of the presses of this chat as the server has them. A chat of the folders: its sends (lex_folder_sends; `turn`
    // — the message the row became). An order chat (03.12.2026, profi_send_link.sql): the person's own texts sent now — the
    // direct windows, their number in their turn ('profi:direct:<op>'), the messages they became in `turns` (the first is the
    // message the bubble becomes; a long text goes in pieces, the rest are new messages). A text that waits for its time, or a
    // window that may still leave by a hold (ready), stands in the outbox (outboxNode).
    const DIRECT_TURN = 'profi:direct:';
    const PRESS_STATES = new Set(['queued', 'sending', 'sent', 'failed', 'unknown']);
    const winRow = (w) => {
      const turn = String(w.turn || '');
      const turns = Array.isArray(w.turns) ? w.turns.map(String) : [];
      return { id: w.id, op: turn.startsWith(DIRECT_TURN) ? opKey(turn.slice(DIRECT_TURN.length)) || null : null,
        turn: turns[0] || null, turns, state: w.state, text: w.text || '', channel: w.to || w.channel || null,
        quote: w.quote && typeof w.quote === 'object' ? w.quote : null, quoteUid: (w.quote && w.quote.uid) || null,
        error: w.error || null, retry: !!w.retry, sentAt: w.sentAt || null, outbox: !!w.outbox, win: w };
    };
    const pressRows = () => (folder ? ((data && data.sends) || []).filter((s) => s && s.state !== 'dropped')
      : ((data && data.windows) || []).filter((w) => w && w.direct && PRESS_STATES.has(w.state)).map(winRow).filter((r) => r.op));
    // Is the message of this uid drawn in the feed.
    const onFeed = (uid) => !!uid && !!lane && lane.isConnected
      && [...lane.querySelectorAll(':scope > .lex-profi-msg[data-uid]')].some((x) => x.dataset.uid === uid);
    const recent = (at, ms) => Date.parse(at || '') > Date.now() - ms;
    // The host of the outbox the chat painted last (the timer and the word repaint it themselves).
    let outboxHost = null;
    // What a message is drawn from: its look, its open earlier text, what Profi said the client read. A turn of the branch
    // also from the state of its case: the last word of the model, the last turn, a refused word under it.
    const sigOf = (uid) => JSON.stringify([lookOf(uid), earlierOpen.has(uid), ((data && data.readTurns) || []).includes(uid),
      WHOIS_UID.test(uid)
        ? [lastOfCase((whoisOf(uid) || {}).case), whoisNote.get(uid) || null] : null]);
    // A message drawn again in its place: what the feed itself puts into its row (the price of the step) is put again
    // (deps.redrawn).
    // The node stays (LexMessage.morph, 03.12.2026): only what the fresh drawing says otherwise changes in it — a tick, a
    // reaction, the time, an edited word; the price and the mark of the talk the feed put into it stay where they stand.
    const OWN = ['is-notice', 'is-sent', 'is-client', 'is-group-in', 'lex-unsent', 'lex-press'];
    // The words of the reactions of a message: their row came, went or changed.
    const reactsOf = (x) => { const r = x.querySelector('.lex-reacts'); return r ? r.textContent : ''; };
    const again = (n, node) => {
      const M = global.LexMessage;
      const same = M.morph && (n.dataset.uid ? n.dataset.uid === (node.dataset && node.dataset.uid)
        : n.classList.contains('lex-press') && node.classList.contains('lex-profi-msg'));
      // A reaction as Telegram has it (03.12.2026): the row stands under the text and the bubble grows to it smoothly
      // (LexMessage.grow), the bubble the same node; its pills come in by their opacity.
      const bub = same ? n.querySelector('.lex-bubble') : null;
      const was = bub ? reactsOf(n) : '';
      const from = bub && was !== reactsOf(node) ? bub.getBoundingClientRect().height : 0;
      const kept = same ? M.morph(n, node, { own: OWN, data: ['in', 'author', 'press'] }) : (n.replaceWith(node), node);
      if (from && M.grow && kept.querySelector('.lex-bubble') === bub) {
        M.grow(bub, from);
        const row = !was && kept.querySelector('.lex-reacts');
        if (row && typeof row.animate === 'function') row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
      }
      const mark = kept.dataset && marks.get(kept.dataset.uid);
      if (mark) M.setTalkMark(kept, mark);
      if (typeof deps.redrawn === 'function') deps.redrawn(kept);
      return kept;
    };
    // One message drawn again where it stands (a reaction put or taken off before the server has it).
    const redraw = (uid) => {
      const t = drawn.get(uid);
      const n = lane && lane.isConnected ? [...lane.querySelectorAll(':scope > .lex-profi-msg[data-uid]')].find((x) => x.dataset.uid === uid) : null;
      if (t && n) again(n, self.messageNode(t));
    };
    // The uids of the words of Gennady to Lex the chat has (his turns of the branch), to know which one is new.
    const whoisHisWords = () => Object.entries((data && data.looks) || {})
      .filter(([, l]) => l && typeof l === 'object' && l.whois && l.whois.by === 'gennady').map(([u]) => u);
    const remember = (t) => {
      const uid = String(t.uid || '');
      if (!uid) return;
      drawn.set(uid, t);
      if (counted.has(uid)) return;
      counted.add(uid);
      shortNumber(uid).then((n) => { if (n) numbers.set(n, uid); });
    };
    // Who said a message, for the line of a reply: the client by his first name, mine «You».
    // The quote over a text of his own that has not become a message yet: the message it answers, or the piece of it.
    // Does the messenger of this chat quote a piece of a message (LexChatProfile.quotesPart: what the base said with the
    // chat, else the table)? The messenger an answer to a message goes to: the message's own.
    const quotesPart = (ch) => {
      const P = Profiles();
      const profile = P && self.profile();
      return !P || typeof P.quotesPart !== 'function' ? true : P.quotesPart(ch, data && data.quotePart, profile && profile.channels);
    };
    // The price a draft of an order chat will have (the window takes the order's price, the tag's own sum over it,
    // profi_box_at.sql): the price of a window the chat has, else the order's own (profi_open_price.sql: the first reply
    // has no window yet, and its line stands from the first word), with the tag's sum. None known — none drawn.
    const draftPrice = (p) => {
      const ws = ((data && data.windows) || []).filter((w) => w && !w.direct && w.price);
      const base = ws.length ? ws[ws.length - 1].price : (data && data.price) || null;
      if (!p.price) return base;
      return Object.assign({}, base || {}, p.price);
    };
    const channelOfAnswer = (uid) => {
      const P = Profiles();
      return (data && data.channels && data.channels[uid]) || (P && P.channelOfUid(uid)) || (folder ? (data && data.replyTo) : null) || 'profi';
    };
    const pendingQuote = (uid, piece0) => {
      const piece = piece0 && uid && quotesPart(channelOfAnswer(String(uid))) ? piece0 : null;
      const t = uid ? withEdit(drawn.get(String(uid))) : null;
      if (!t) return uid && piece ? { uid: String(uid), who: 'client', text: piece, kind: 'text', piece: true } : null;
      return pieceQuote(quoteOfTurn(t, lookOf(String(uid)), data && data.client), piece);
    };
    const quoteNodeOf = (q) => (q && global.LexMessage.quote
      ? global.LexMessage.quote(q, { io: fileIo, onPress: (x) => self.openQuote(x) }) : null);
    const replyHead = (q) => `Reply to ${q.who === 'client' ? (firstName(q.name) || 'the client') : global.LexMessage.quoteName(q)}`;
    // A chat with the clean view: an order chat, a chat of a person or a group; a task chat of an agent has none.
    const cleanable = () => !folder || !!(data && (data.kind === 'person' || data.kind === 'group'));
    // The view the server says with a reading of the chat (`view`): taken unless a word of this screen is on its way.
    // The first reading of a chat opened with the talk shown (Reply yourself, a draft after a call) tells the server so.
    function takeView(v) {
      const view = v && v.view;
      if (!view || typeof view !== 'object') return;
      // A message went to the person since: what was shown on this screen is put away.
      if (view.sent !== undefined) {
        if (sentUid !== undefined && view.sent !== sentUid) { all = false; open.clear(); putAway(fresh()); }
        sentUid = view.sent;
      }
      if (viewWrites) return;
      // `clean` of a server or of a device's copy that does not say `sent` is the clean view of before 02.12.2026: not «hide all».
      const on = view.sent !== undefined && view.clean === true;
      if (!viewTaken) {
        viewTaken = true;
        if (deps.clean === false && cleanable() && on) {
          clean = true;
          self.setClean(false);
          return;
        }
      }
      if (on === clean) return;
      clean = on;
      if (on) { all = false; open.clear(); }
      if (deps.onClean) deps.onClean(self.clean);
    }
    // The screen changed by a press: the message pressed (none — the first one seen) stays where it stands (wc-thread.js still).
    const still = (fn, node) => (typeof deps.still === 'function' ? deps.still(fn, node || null) : fn());
    // A message went to the person: of the talk written on this page what stood before it is put away — by the server's word
    // of the same reading (`hiddenDiscussion`, chat_talk_began.sql). What Lex was still answering when it went or ended while
    // it was written, and what was said to him after, stays: it is not read yet (29.12.2026, 30.12.2026).
    function putAway(f) {
      const before = data && Array.isArray(data.hiddenDiscussion) ? new Set(data.hiddenDiscussion.map(String)) : null;
      if (!before) { f.uids.clear(); return; }
      for (const uid of [...f.uids]) if (before.has(uid)) f.uids.delete(uid);
    }
    // The turns with Lex written on this page in this chat since its talk was hidden, by uid: in the clean view they alone
    // are seen (Gennady 02.12.2026: «показывается только новый ход»), till the next «hide all» or message that goes to the
    // person. Kept by the chat, not by its object: leaving the chat mid-answer and coming back shows the answer.
    function fresh() {
      const key = (data && data.chatKey) || '';
      let f = FRESH.get(key);
      if (!f) { f = { sent: sentUid, uids: new Set() }; FRESH.set(key, f); }
      // A message went to the person while this chat was not on the screen.
      if (sentUid !== undefined && f.sent !== undefined && f.sent !== sentUid) putAway(f);
      if (sentUid !== undefined) f.sent = sentUid;
      return f;
    }
    const repaint = () => { if (lane && lane.isConnected) { self.paintHidden(lane); self.series(lane); } };
    // A press on the mark of a message: its talk alone, shown or hidden.
    const toggleTalk = (key, node) => {
      const m = marks.get(key);
      if (!m) return;
      const on = !m.open;
      // Over «show all» one press hides one: the rest stay shown by their own marks.
      if (all) { all = false; for (const [k, x] of marks) { open.add(k); if (x.tail) open.add('tail'); } }
      if (on) open.add(key); else open.delete(key);
      if (m.tail) { if (on) open.add('tail'); else open.delete('tail'); }
      still(repaint, node);
    };
    const self = {
      order: deps.order,
      get data() { return data; },
      set data(v) {
        data = v;
        takeView(v);
        for (const uid of [...pressMine.keys()]) {
          const m = mineOf(uid, 'react');
          if (!m) continue;
          const l = v && v.looks ? v.looks[uid] : null;
          const mine = (l && Array.isArray(l.reactions) ? l.reactions : []).filter((r) => r && r.who === 'me');
          if (m.emoji ? mine.some((r) => emojiKey(r.emoji) === emojiKey(m.emoji)) : !mine.length) putMine(uid, 'react', null);
        }
        // My deletion came back (look.deletedAt): the chat says it itself.
        for (const uid of [...pressMine.keys()]) {
          const l = v && v.looks ? v.looks[uid] : null;
          if (mineOf(uid, 'gone') && l && l.deletedAt) putMine(uid, 'gone', null);
        }
      },

      // The order is the first message of the client (Gennady, 25.11.2026; docs/PLAN-CHAT-UNIFY.md, «Карточка заказа»): the
      // message of an order (LexMessage.order, В7.29) as wide as a bubble of the client, at the top of the chat, before
      // everything that came after it. The title opens the order on the site of Profi; «Chat on Profi» after the
      // budget; then what the order is, its blocks (the description folds at its lines — Show more, В7.82 — its files
      // are links to the files themselves), and last the server's words when the order was left. The server gives no
      // hour of the order (only «Заказ оставлен … назад»), so the head has no time: those words are its time. A chat of
      // a folder has no order: null.
      firstMessage() {
        if (folder || !data) return null;
        const M = global.LexMessage;
        const sections = (data.sections || []).map((sec) => ({
          title: sec && sec.title,
          text: sec && sec.text,
          // The files the client attached to the order (the block «Файлы», 2026-11-14): only a file of the site of Profi.
          links: (Array.isArray(sec && sec.links) ? sec.links : [])
            .filter((l) => l && typeof l.url === 'string' && PROFI_FILE.test(l.url)),
        }));
        const node = M.order({
          order: deps.order, title: data.title || '', url: data.orderUrl || null, timeText: '',
          budget: data.budget || null,
          links: data.chatUrl ? [{ text: 'Chat on Profi', url: data.chatUrl }] : [],
          facts: (data.facts || []).join(' · '), sections, note: (data.foot || []).join(' · '),
          fold: `order:${deps.order}`, side: 'in',
        });
        const root = make('div', 'wc-turn lex-profi-msg is-client is-order');
        root.dataset.origin = 'profi_order';
        root.appendChild(node);
        // The message of the order, not an answer of a model (docs/spec/21-chat-canvas.md, «Виды чатов и их части»): the
        // common menu — Copy (the words of the order) and Select, as an order of New orders.
        if (M.attachMenu) {
          M.attachMenu(node, {
            text: () => M.orderWords({ title: data.title, budget: data.budget, facts: (data.facts || []).join(' · '),
              sections, note: (data.foot || []).join(' · ') }),
            body: node.querySelector('.lex-order-in') || node,
            who: () => data.client || 'Client',
            at: () => null,
            host: () => root.parentElement,
          });
        }
        return root;
      },

      // What the monitor writes into the chat, as in Telegram (2026-11-13): the client on the
      // left, what went to him on the right with the mark of Profi, a notice of Profi as a plate
      // in the middle. Every message says the channel it came by beside its time: the server
      // names the turns that came from elsewhere (`channels`, profi_open), the rest came from
      // Profi.ru. The parts know every channel (lex-message.js).
      // The look of a message (В7.35–В7.40, `looks` of profi_open by uid): «Forwarded from …», the quote of
      // the message it answers, emoji alone at 22, a sticker without a bubble, reactions left of the stamp,
      // «edited» and the earlier text, a deleted one paler; the ticks under what went, in every channel.
      // A press on the right button of a mouse, or a finger held 480 ms, opens its menu (В7.36).
      // o.still — a copy for the sheet of a message: no menu, a quote that does not open.
      // o.press — the bubble of a press that is not a message yet (pressItems, 03.12.2026): { key, look, channel, media,
      // place } — drawn as its message will be, with the clock in the place of the ticks; the message takes it in place.
      messageNode(t, o) {
        // The branch «who is this» in the chat of a new person: the question of Lex, the word of Gennady to it, a line of the system.
        // a turn of a task chat of an agent (agent_word.sql) is drawn as the branch was before it, by its agent branch
        if (t.origin === 'folder_whois' || t.origin === 'agent_word') return self.whoisNode(t, o);
        const M = global.LexMessage;
        // A part of an album other than its first (folder_turn_albums.sql): its photo stands in the first part's bubble;
        // the part keeps its place in the feed, hidden, so a reading that has it again changes nothing.
        if (t.albumOf && !(o && (o.press || o.still))) {
          const part = make('div', 'wc-turn lex-profi-msg lex-album-part');
          part.hidden = true;
          if (t.uid) { part.dataset.uid = String(t.uid); remember(t); part.dataset.look = sigOf(String(t.uid)); }
          if (t.origin) part.dataset.origin = String(t.origin);
          if (t.authoredAt) part.dataset.at = t.authoredAt;
          if (t.origin !== 'folder_out') part.dataset.in = '1';
          return part;
        }
        if (t.albumParts && !(o && o.press)) t = albumTurnOf(t);
        // The turn as the chat has it (remembered), and as it is drawn: with the words of my edit on its way (withEdit), unless
        // this reading brings the edit itself (settleEdit).
        const raw = t;
        if (t.uid && !(o && o.press)) { settleEdit(String(t.uid), t); t = withEdit(t); }
        // A chat of a folder: what the person wrote on the left (folder_in), Gennady's on the right
        // (folder_out), whichever messenger it went by.
        const out = t.origin === 'profi_sent' || t.origin === 'folder_out';
        const notice = t.origin === 'profi_notice';
        const uid = String(t.uid || '');
        const press = (o && o.press) || null;
        const named = press ? press.channel : data && data.channels && data.channels[uid];
        const ch = !notice && named && M.CHANNELS[named] ? named : folder ? null : CHANNEL;
        const look = press ? (press.look || {}) : lookOf(uid);
        const still = !!(o && o.still);
        if (!still && !press) remember(raw);
        // A group of a folder: who wrote it (the server puts his name into the look of a group's message only).
        const author = folder && !out && !notice && typeof look.author === 'string' && look.author.trim() ? look.author.trim() : '';
        const groupIn = folder && !out && !notice && (!!author || !!(data && data.kind === 'group'));
        let node;
        if (notice) {
          node = M.notice({ channel: ch, at: t.authoredAt, body: global.LexLinks.into(make('span', 'lex-notice-text', ''), t.text) });
        } else {
          // The ticks under everything that went, in every channel (В7.2): the server's step of the ladder
          // (`status`), a server before it — `delivery`, an older one — what Profi said it read (`readTurns`).
          const status = M.tickStatus(look, look.delivery)
            || (new Set((data && data.readTurns) || []).has(uid) ? 'read' : 'sent');
          const tail = out ? tickNode(status) : null;
          // An edited message says when its text was written (`editedAt`), as the canvas has it.
          const at = look.editedAt && !look.deletedAt ? look.editedAt : t.authoredAt;
          if (look.sticker && typeof look.sticker === 'object') {
            // The picture of a sticker of Telegram comes as the turn's stored image too: it is drawn as the
            // sticker, never as a photo in a bubble, and its words («[стикер 👍]») are not shown.
            const pic = storedFilesOf(t.attachments).find((f) => f.kind === 'image' && f.path);
            const sticker = look.sticker.path || look.sticker.url || !pic ? look.sticker
              : Object.assign({}, look.sticker, { path: pic.path, mime: pic.mime || look.sticker.mime });
            node = M.sticker({ side: out ? 'out' : 'in', sticker, at, tail, io: fileIo,
              reactions: M.reactions(look.reactions, { client: data && data.client, group: !!data && data.kind === 'group', onMine: self.canReact(t) ? () => self.react(uid, '') : null }) });
          } else {
            // A photo of the client (profi_client_photos.sql): the picture over the text; its link «[фото](…)»
            // the monitor put into the text is not repeated under it. The stored files of the turn
            // (chat_files.sql) stand there too: a photo, a voice message, a video, a document.
            const shots = !out ? photosOf(t.attachments) : [];
            const stored0 = M.files ? storedFilesOf(t.attachments) : [];
            // A document the message names whose stored copy has not come yet (03.12.2026): its card stands from the first
            // frame at its size, the stored one takes its place.
            // A fresh photo the message names («[фото]») stands as its cell of the one shape of a photo (3:4) until its file
            // comes into that very cell: nothing changes its size under the reader.
            const freshNow = Date.now() - (Date.parse(t.authoredAt || '') || 0) < 10 * 60 * 1000;
            // An album: the files of its parts, and the parts whose files have not come yet as their empty cells.
            const stored = t.albumComing != null
              ? stored0.concat(Array.from({ length: !out && freshNow ? t.albumComing : 0 }, () => ({ kind: 'image', coming: true })))
              : stored0.length || shots.length || press ? stored0 : comingFilesOf(t.text, { photos: !out && freshNow });

            // The digest of the file (look.attachment, digestOf): under the file the person's own words, then the
            // digest in Markdown, instead of what the database read off the file.
            const said = partsOf(t, look);
            const coming = stored.some((f) => f.coming);
            if (coming) said.own = withoutFileMarks(said.own, stored);
            // A voice message or an audio the database heard (voiceTextOf): its text stands under its own button in the
            // row of the sound, not as the words of the bubble; the row also knows whether it came to Gennady and when.
            // A fresh voice message of the person the base has not heard yet: its line «Lex is listening…» stands from the
            // first frame, of the one height of the line its words take (03.12.2026).
            // An older voice message whose look has no word of the database (10.12.2026): what it heard stands in the text
            // («Голосовое, 0:06» and the words) — the same folded text under «→A», not the words of the bubble.
            const sound = stored.some((f) => (f.kind === 'voice' || f.kind === 'audio') && f.path);
            const heard = sound && !look.attachment ? said.own.trim() : '';
            const voiceText = voiceTextOf(look, stored) || (!out && !look.attachment && sound
              && Date.now() - (Date.parse(t.authoredAt || '') || 0) < 10 * 60 * 1000 && !heard ? { state: 'working', text: '', reason: '' } : null)
              || (heard ? { state: 'ready', text: heard, reason: '' } : null);
            const words = voiceText ? '' : said.own;
            // The viewer of a photo (В7.107) names who sent it, when, and the caption.
            const view = { who: out ? 'You' : author || (data && data.client) || '', at: t.authoredAt, caption: words };
            const shown = stored.map((f) => (f.kind === 'voice' || f.kind === 'audio'
              ? Object.assign({}, f, { incoming: !out, at: t.authoredAt, transcript: voiceText }) : f));
            const parts = [shots.length && M.photos ? M.photos(shots, view) : null,
              shown.length ? M.files(shown, fileIo, { mine: out, view, round: String(t.text || '').includes('[кружок') }) : null].filter(Boolean);
            // A voice message keeps its own part (voiceText): no folded digest line under it.
            // A fresh file of the person the digest has not taken yet (no `attachment` in its look): the line «Lex is reading
            // the file…» stands from the first frame (03.12.2026) — the digest comes within seconds and takes it in place.
            // Every chat kind (Gennady's decision 03.12.2026): the line comes at once with the attachment, folded, of one height.
            const waits = !out && !look.attachment && !voiceText && (shots.length > 0 || stored.some((f) => f.kind === 'file' || f.kind === 'image' || f.kind === 'video'))
              && Date.now() - (Date.parse(t.authoredAt || '') || 0) < 10 * 60 * 1000;
            // What the database read off the files and left in the text (said.read): ready under the same button,
            // unless the digest of the agent is still on its way (its ring) — failed or silent, the reading is what there is.
            const state = digestStateOf(look);
            const dg = M.digestFold && !voiceText ? (said.read && (!state || state.state !== 'working')
              ? { state: 'ready', media: said.read.media, reason: '', at: null }
              : state || (waits ? { state: 'working', media: shots.length || stored.some((f) => f.kind === 'image') ? 'image' : stored.some((f) => f.kind === 'video') ? 'video' : 'file', reason: '', at: null } : null)) : null;
            const many = shots.length + stored.filter((f) => f.kind === 'image').length > 1;
            let media = press && press.media ? press.media : parts[0] || null;
            if (!press && parts.length > 1) {
              media = make('div', 'lex-files');
              media.append(...parts);
            }
            const quote = look.quote && typeof look.quote === 'object'
              ? M.quote(look.quote, { io: fileIo, onPress: still ? null : (q) => self.openQuote(q) }) : null;
            const edited = Array.isArray(look.edits) && look.edits.length > 0;
            node = M.bubble({ side: out ? 'out' : 'in', media,
              // A group of a folder: the name of who wrote over his message, as Telegram has it — in the colour of his
              // letter, over the first message of his run only (series, lex-profi.css .is-joined-prev).
              label: author ? M.authorName(author) : null,
              // A long text — the person's words or the digest of a file — folds at its lines (Show more, В7.82); the
              // state is the message's while the page lives. A copy in the sheet of a message stands whole.
              body: (() => {
                // With its formatting (markdownOf) the words are the one body of a message (LexMessage.body), the words
                // of a person (no rule, no formula).
                const md = voiceText ? '' : coming ? withoutFileMarks(markdownOf(t, look), stored) : markdownOf(t, look);
                const formatted = () => M.body(make('div', '', ''), md, { people: true });
                // A photo, a video or a document: the digest stands folded under its button in the line of the time
                // (В7.21, 07.12.2026); a voice message keeps its own part.
                if (dg && (dg.state !== 'ready' || said.digest)) {
                  return M.digestFold(words, said.digest, { state: dg.state, media: dg.media, many, reason: dg.reason,
                    at: dg.at || t.authoredAt, key: uid });
                }
                const text = said.digest && !voiceText ? M.digest(words, said.digest) : md ? formatted() : linkedText(make('div', '', ''), words);
                return still || !M.readMore || (!said.digest && M.emojiOnly(words)) ? text : M.readMore(text, { key: uid });
              })(),
              // «Forwarded from <name>»; `forwarded` alone — the author is not known (WhatsApp): «Forwarded».
              forwarded: typeof look.forwardedFrom === 'string' && look.forwardedFrom.trim() ? look.forwardedFrom.trim()
                : look.forwarded === true ? true : null,
              quote,
              big: !media && !said.digest && M.emojiOnly(words),
              reactions: M.reactions(look.reactions, { client: data && data.client, group: !!data && data.kind === 'group', onMine: self.canReact(t) ? () => self.react(uid, '') : null }),
              after: edited && earlierOpen.has(uid) ? M.earlier(look.edits) : null,
              faded: !!look.deletedAt,
              stamp: M.stamp({ channel: ch, at, tail, edited: edited || !!look.editedAt, deleted: !!look.deletedAt }) });
          }
        }
        const root = make('div', `wc-turn lex-profi-msg ${notice ? 'is-notice' : out ? 'is-sent' : 'is-client'}`);
        root.appendChild(node);
        // His own text that went without its quote: the server's line of its box, under the message it became.
        if (out && !still && !press && look.sendNote) {
          const line = make('div', 'lex-draft-box-note', String(look.sendNote));
          line.setAttribute('role', 'status');
          root.appendChild(line);
        }
        // A message of someone in a group (В7.1, 28.11.2026): his photo or letter 36 at the left of the last message of
        // his run, the others of the run under the same column (lex-profi.css .is-group-in); the run is series().
        if (groupIn) {
          root.classList.add('is-group-in');
          root.dataset.author = author;
          const face = M.avatar(author || '?', { size: 36 });
          face.classList.add('lex-profi-face');
          root.appendChild(face);
        }
        if (t.uid) root.dataset.uid = uid;
        if (t.origin) root.dataset.origin = String(t.origin);
        if (t.authoredAt) root.dataset.at = t.authoredAt;
        // What the look was drawn from: a fresh reading that says otherwise draws the message again
        // (paintHidden), a reaction or an edit comes without a new turn.
        if (press) {
          // The press: no uid yet, its key; where it goes said by the stamp to the pointer and to a screen reader.
          root.classList.add('lex-press');
          root.dataset.press = press.key;
          if (press.place) {
            const st = node.querySelector('.lex-stamp');
            if (st) { st.title = press.place; st.setAttribute('aria-label', press.place); }
          }
        } else root.dataset.look = sigOf(uid);
        // The client's words and Profi's notices come without the person: they can be new.
        if (!out) root.dataset.in = '1';
        if (!notice && !still) self.attachMenu(root, node, t);
        return root;
      },

      // Messages the chat has read and not drawn yet (wc-thread.js, the feed in parts): a draft being written may answer
      // one of them by its short number (boxQuote), and a press on its quote leads to it.
      // The albums of the turns a reading brought (wc-thread.js renderTurns, before the drawing): the first part of each
      // album gets the parts (albumParts), the others the album they belong to (albumOf) — the signature of a turn is
      // what it is drawn from, so a part that changes draws its album again. o.again — the chat read again where it stands:
      // a fresh photo or video of the person at the end that is not on the screen waits up to HOLD_MS after the latest
      // part came (o.rerun draws it then); o.shown — the uids on the screen. → the turns to draw now.
      albums(list, o) {
        const byId = new Map();
        for (const t of list) {
          const a = t && t.album;
          if (!a || !a.id) continue;
          if (!byId.has(a.id)) byId.set(a.id, []);
          byId.get(a.id).push(t);
        }
        for (const [id, parts] of byId) {
          parts.sort((p, q) => p.album.idx - q.album.idx);
          const lead = parts.find((p) => String(p.uid) === id);
          if (!lead || parts.length < 2) continue;
          lead.albumParts = parts.map((p) => ({ uid: String(p.uid), text: String(p.text || ''),
            attachments: Array.isArray(p.attachments) ? p.attachments : null, sendOp: p.sendOp || null }));
          for (const p of parts) if (p !== lead) p.albumOf = id;
        }
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
        const now = Date.now();
        for (const t of list) if (t && t.uid && !firstSeen.has(String(t.uid))) firstSeen.set(String(t.uid), o && o.again ? now : 0);
        if (!o || !o.again || typeof o.rerun !== 'function') return list;
        const shown = o.shown || new Set();
        let cut = list.length;
        let latest = 0;
        for (let i = list.length - 1; i >= 0; i--) {
          const t = list[i];
          if (!t || !t.uid || t.origin !== 'folder_in' || shown.has(String(t.uid)) || !mediaTurn(t)) break;
          latest = Math.max(latest, firstSeen.get(String(t.uid)) || 0);
          cut = i;
        }
        const wait = latest + HOLD_MS - now;
        if (cut === list.length || wait <= 0) return list;
        holdTimer = setTimeout(() => { holdTimer = null; o.rerun(); }, wait);
        return list.slice(0, cut);
      },

      know(list) {
        for (const t of list || []) {
          if (t && ['folder_in', 'folder_out', 'folder_whois', 'agent_word', 'profi_client', 'profi_sent', 'profi_notice'].includes(t.origin)) remember(t);
        }
      },

      // The branch «who is this» (19.11.2026, В7.50; no buttons since 21.11.2026, В7.54). A turn of the model is the
      // message of the agent «Кто это»: the mark, the conclusion, the lines of who writes and whom the agent takes him
      // for (a press opens that chat or that card), the reason (Markdown with links: a site opens in a new tab, a place
      // of Lex — in Lex), what the agent waits for under a line. Gennady answers in words: Reply in the menu of the message,
      // in a group as in the chat of a person (09.12.2026). A word of Gennady in the branch is his bubble to
      // Lex; a line of the system («Отменено: …») is a plate. The look of a turn is `look.whois`; the person never gets
      // any of it, and the assistant in correspondence never reads it.
      whoisNode(t, o) {
        const M = global.LexMessage;
        const uid = String(t.uid || '');
        const w = whoisOf(uid) || {};
        const by = w.by === 'gennady' ? 'gennady' : w.by === 'system' ? 'system' : 'model';
        const still = !!(o && o.still);
        if (!still) remember(t);
        // The chat draws the word the press put at its end: the word of the press goes, this one takes its place.
        if (!still && by === 'gennady' && whoisWord && !whoisWord.before.includes(uid)) self.whoisSettle();
        const row = make('div', `wc-turn lex-profi-msg is-whois is-${by}`);
        if (uid) row.dataset.uid = uid;
        row.dataset.origin = t.origin === 'agent_word' ? 'agent_word' : 'folder_whois';
        if (t.authoredAt) row.dataset.at = t.authoredAt;
        row.dataset.look = sigOf(uid);
        let words = String(t.text || '');
        const kind = ['attached', 'guess', 'question', 'reply', 'undone'].includes(w.kind) ? w.kind : null;
        if (by === 'system' || kind === 'undone') {
          row.classList.add('is-notice');
          row.appendChild(M.notice({ text: words, at: t.authoredAt }));
          return row;
        }
        if (by === 'gennady') {
          // His word to the model about this question: the grey bubble of the person's word to Lex, no label over it — the
          // colour says whom it went to (05.12.2026); in a task chat of an agent no crossed eye either: every word there
          // goes to the agent.
          const bubble = self.whoisWordBubble(words, t.authoredAt, { plain: agent(), files: storedFilesOf(t.attachments) });
          row.appendChild(bubble);
          if (!still) self.attachWhoisMenu(row, bubble, t, 'out', false);
          // Lex has not answered yet: Lex «thinks» under the word (the sign «Lex thinks»), for a minute and a half
          // at most — the agent writes in seconds; a sign that stayed would say what is not true.
          const waited = Date.now() - (Date.parse(t.authoredAt || '') || 0);
          if (!still && !agent() && w.open && Number(w.turn) === lastOfCase(w.case) && waited >= 0 && waited < 90000) {
            const thinking = self.thinking();
            row.appendChild(thinking);
            setTimeout(() => thinking.remove(), 90000 - waited);
          }
          return row;
        }
        // The conclusion stands on top (plain, 16.12.2026) and what the agent waits for under a line: the words between are the reason.
        const headline = typeof w.headline === 'string' ? w.headline.trim() : '';
        const ask = typeof w.ask === 'string' ? w.ask.trim() : '';
        words = words.trim();
        if (headline && words.startsWith(headline)) words = words.slice(headline.length).trim();
        if (ask && words.endsWith(ask)) words = words.slice(0, words.length - ask.length).trim();
        // The one body of a message, with the places of Lex as links.
        const body = M.body(make('div', '', ''), words, { lex: true });
        const onGo = (place) => { if (typeof deps.go === 'function') deps.go(place); };
        // A task chat of an agent: its word under the agent's name with no bubble (boards AgChat, AgChatWaiting).
        if (agent()) {
          const ag = (data && data.agent) || {};
          const part = M.whois({ task: true, author: ag.name || ag.key || '', body, at: t.authoredAt, onGo });
          row.appendChild(part);
          // What the agent brought with its word: the cards and the pictures of an answer (В7.112).
          const brought = M.answerFiles ? M.answerFiles(storedFilesOf(t.attachments), fileIo) : null;
          // The row of actions stands under all of it: the word and its files are one.
          let whole = null;
          if (brought) {
            whole = make('div', '');
            row.appendChild(whole);
            whole.append(part, brought);
          }
          row.dataset.in = '1';
          if (!still) self.attachWhoisMenu(row, part, t, null, false, whole);
          return row;
        }
        // A word of an agent of the base about a thing, in the chat where it happened (agent_in_chat.sql, Gennady 08.12.2026;
        // the agent «Календарь»: «Поставил: …», «Закрыл: …», «у тебя в это время уже …»): the message of the agent (В7.54)
        // under «Lex · <agent>», its first line plain (16.12.2026); a press on it opens its thread — the task chat of the agent about the
        // thing (look.agent.thread) — as a link of Lex does. No Reply: words to the agent go in its thread.
        const ag = lookOf(uid).agent;
        const thread = ag && typeof ag === 'object' && /^a:[a-z0-9_-]{1,40}-[0-9]{1,18}$/.test(String(ag.thread || '')) ? ag.thread : '';
        if (thread) {
          const lines = words.split('\n');
          const head = lines[0].trim();
          const part = M.whois({ message: true, mark: String(ag.name || '').trim() || 'агент', headline: head,
            body: M.body(make('div', '', ''), lines.slice(1).join('\n').trim(), { lex: true }), at: t.authoredAt, onGo,
            thread: () => onGo(`chat/${thread}`) });
          row.appendChild(part);
          row.dataset.in = '1';
          row.dataset.thread = thread;
          if (!still) self.attachWhoisMenu(row, part, t, null, false);
          return row;
        }
        const rows = self.whoisRows(w);
        // The conclusion may hold a link (who wrote: his Telegram): an inline link, as in the words.
        let headlineBody = null;
        if (headline && /\]\(|:\/\//.test(headline)) {
          headlineBody = M.body(make('div', '', ''), headline, { lex: true });
        }
        const tied = (w.writer && w.writer.kind === 'group') || (Array.isArray(w.rows) && w.rows.some((r) => r && r.kind === 'deal'));
        const mark = kind === 'attached' ? (tied ? 'привязал сам' : 'присоединил сам') : '';
        // An attach of the agent that still stands (`undo`: the database can still undo it; an undone one loses it) is
        // yellow, «look here» (25.11.2026: Gennady sees at once whom the agent joined here, and says «не он» if not).
        const attention = kind === 'attached' && w.undo === true;
        const part = M.whois({
          message: true, mark, headline, rows, body, ask, headlineBody, at: t.authoredAt, onGo,
          note: whoisNote.get(uid) || null, attention,
        });
        row.appendChild(part);
        // The message comes without the person: it can be new (the «Новые» line, the unread of the chat).
        row.dataset.in = '1';
        // Reply in its menu: the only way to the agent, so on every message of it («Записал: …» too), in the chat of a person
        // and of a group alike (09.12.2026).
        if (!still) self.attachWhoisMenu(row, part, t, null, true);
        return row;
      },

      // The lines of the message (В7.54): who writes (`writer`: a person or a group, the channel and the address or the
      // members), then whom the agent takes him for (`rows`: «Это», «Дело», «Думаю, это»). A line opens what Lex can open:
      // the person's chat (`chat/p:<id>`), the order chat (`order/<n>`), the card of the person when it is this order
      // chat; a writer with a site (`url`) opens it in a new tab. The chat on the screen itself is no link.
      // «Пишет» stands over an attach only: in the chat of one person the chat itself says who writes (Gennady, 01.12.2026).
      whoisRows(w) {
        const out = [];
        const M = global.LexMessage;
        // The channel comes as a word («Telegram», «WhatsApp», «Max»); an id of a channel is named by its part.
        const channelName = (c) => {
          const word = String(c || '').trim();
          const known = M.CHANNELS && M.CHANNELS[word.toLowerCase()];
          return (known && known.name) || word;
        };
        const wr = w.writer && typeof w.writer === 'object' ? w.writer : null;
        if (wr && String(wr.name || '').trim() && (wr.kind === 'group' || w.kind === 'attached' || (data && data.kind === 'group'))) {
          const group = wr.kind === 'group';
          const n = Number(wr.members);
          const members = Number.isFinite(n) && n > 0 ? `${n} ${plural(n, 'участник', 'участника', 'участников')}`
            : (typeof wr.members === 'string' ? wr.members.trim() : '');
          const sub = [channelName(wr.channel), group ? members : String(wr.address || '').trim()].filter(Boolean).join(' · ');
          const url = typeof wr.url === 'string' && /^https:\/\/\S+$/.test(wr.url) ? wr.url : '';
          out.push({ caption: group ? 'Группа' : 'Пишет', name: String(wr.name).trim(), sub,
            face: { name: String(wr.name).trim() }, ...(url ? { href: url } : {}) });
        }
        for (const r of Array.isArray(w.rows) ? w.rows : []) {
          if (!r || typeof r !== 'object' || !String(r.name || '').trim()) continue;
          const deal = r.kind === 'deal';
          const caption = r.role === 'maybe' ? 'Думаю, это' : deal ? 'Дело' : 'Это';
          const press = self.whoisPress(r.go);
          out.push({ caption, name: String(r.name).trim(), sub: String(r.sub || '').trim(),
            face: { name: String(r.name).trim(), deal }, ...(press ? { onPress: press } : {}) });
        }
        return out;
      },

      // What a press on a line opens: null — nothing, the line is no link.
      whoisPress(go) {
        const place = String(go || '');
        const p = /^chat\/(p:[0-9a-f-]{36})$/.exec(place);
        if (p) {
          if (folder && data && data.ref === p[1]) return null;
          return typeof deps.go === 'function' ? () => deps.go(place) : null;
        }
        const n = /^order\/([A-Za-z0-9_-]{1,40})$/.exec(place);
        if (!n) return null;
        if (!folder && String(deps.order || '') === n[1]) {
          // This very order chat: the line opens the card of the person, as the bar over the chat does (В7.41).
          return global.LexPerson && deps.person && data && data.chatKey
            ? () => global.LexPerson.open({ chatKey: data.chatKey, name: (data && data.client) || 'Client', call: deps.person,
              kept: deps.personKept, changed: deps.personChanged, onGone: deps.onPersonGone, io: fileIo })
            : null;
        }
        return typeof deps.go === 'function' ? () => deps.go(place) : null;
      },

      // The menu of a turn of the branch: Copy and Select as of every message; Reply where `canReply` (whoisNode).
      attachWhoisMenu(row, face, t, side, canReply, whole) {
        const M = global.LexMessage;
        if (!M || !M.attachMenu) return;
        const uid = String(t.uid || '');
        M.attachMenu(face, {
          ...(side ? { side } : {}),
          ...(whole ? { foot: whole } : {}),
          body: face.querySelector('.lex-q-text, .lex-bubble-text') || face,
          who: () => (side === 'out' ? '' : 'Lex'),
          at: () => t.authoredAt || null,
          host: () => row.parentElement,
          reply: canReply && typeof deps.reply === 'function' ? () => self.whoisReply(uid) : null,
        });
      },

      // The line «Reply to Lex» over the field with the first words of the message; the next word of the field goes to the
      // agent of this case (the page: send() in wc-app.js), not to the person, not to the assistant.
      whoisLine(uid) {
        const t = drawn.get(uid);
        if (!t) return null;
        const w = whoisOf(uid) || {};
        return { quoteUid: uid, head: 'Reply to Lex', text: plainLine(String(w.headline || '').trim() || t.text, 160) };
      },
      whoisReply(uid) {
        const line = self.whoisLine(uid);
        if (line && typeof deps.reply === 'function') deps.reply(line);
      },

      // The turn `uid` of the branch drawn again in its place (a refused word under it).
      redrawWhois(uid) {
        const n = lane ? [...lane.querySelectorAll(':scope > .lex-profi-msg[data-uid]')].find((x) => x.dataset.uid === uid) : null;
        if (n && drawn.has(uid)) again(n, self.whoisNode(drawn.get(uid)));
      },

      // The word of Gennady to Lex: the grey bubble of the person's word, the same in the chat and at its end. No label over
      // it (Gennady 05.12.2026: grey is his word to Lex, blue what went to the person — the colour says it) and no crossed eye
      // by its time (07.12.2026); o.files — what he put to the word, drawn as in any word to Lex: the pictures as squares, the
      // files as cards (LexMessage.files, В7.21).
      whoisWordBubble(words, at, o) {
        const M = global.LexMessage;
        const list = (o && Array.isArray(o.files)) ? o.files : [];
        const media = list.length && M.files ? M.files(list, fileIo, { free: true, view: { who: 'You', at, caption: words } }) : null;
        // His words as he typed them (format 'plain', 08.12.2026): every mark a sign, the links, dates and breaks found.
        // Long ones fold by their lines (Show more, В7.82; Gennady 14.12.2026: «мои сообщения часто очень длинные»).
        const folds = !!(M.readMore && M.mayFold && M.mayFold(words));
        const body = folds ? M.readMore(M.body(make('div', '', ''), words, { format: 'plain' }), { key: `own:${words}` }) : null;
        return M.bubble({ side: 'out', tone: 'self', text: words, format: 'plain', ...(body ? { body } : {}),
          ...(media ? { media } : {}), stamp: M.stamp({ at }) });
      },

      // Lex «thinks»: the assistant waiting for its first word — the sign «Lex thinks» alone (LexBusy.thinkSign, В7.137) in
      // the row of the line of the work (lex-turn-work.css .lex-work-row), as over an answer being written: one sign, the
      // same in every chat.
      thinking() {
        const box = make('div', 'lex-msg lex-profi-answer lex-whois-thinking', '');
        box.setAttribute('role', 'status');
        box.setAttribute('aria-label', 'Lex is thinking');
        // No head (05.12.2026, «спокойный ход ответа»: no «✦ Агент Профи 13:03» in a task chat of an agent either; a chat with
        // a person has none since 03.12.2026).
        const row = make('div', 'lex-work-row', '');
        if (global.LexBusy && typeof global.LexBusy.thinkSign === 'function') row.append(global.LexBusy.thinkSign());
        box.append(row);
        return box;
      },

      // A press of Send that answers the agent (the page: wc-app.js sendWhois). false — a word of this
      // chat is on its way: the second press does nothing, the caller keeps the words in the field. Otherwise the word
      // stands at the end of the chat at once, «Sending…», and an earlier refusal under a message goes.
      whoisSending(text, quoteUid) {
        if (whoisWord) return false;
        for (const u of [...whoisNote.keys()]) { whoisNote.delete(u); self.redrawWhois(u); }
        whoisWord = { text: String(text || ''), at: new Date().toISOString(), state: 'sending', before: whoisHisWords(), quoteUid: quoteUid || null };
        self.repaintOutbox();
        return true;
      },

      // The server took the word: Lex thinks under it until the chat draws the word itself (8 s at most).
      whoisTaken() {
        if (!whoisWord) return;
        whoisWord.state = 'taken';
        clearTimeout(whoisWordTimer);
        whoisWordTimer = setTimeout(() => self.whoisSettle(), 8000);
        self.repaintOutbox();
      },

      // The server refused the word: it leaves the end of the chat, and the refusal stands in red under the message of the
      // question it answered. false — the chat has drawn the word already: it went, nothing to take back.
      whoisRefused(why) {
        const w = whoisWord;
        if (!w) return false;
        whoisWord = null;
        clearTimeout(whoisWordTimer);
        if (w.quoteUid) {
          whoisNote.set(w.quoteUid, { error: String(why || 'Try again.') });
          self.redrawWhois(w.quoteUid);
        }
        self.repaintOutbox();
        return true;
      },

      // The word of the press is not at the end of the chat any more: the chat draws it, or the time is out.
      whoisSettle() {
        if (!whoisWord) return;
        clearTimeout(whoisWordTimer);
        whoisWord = null;
        self.repaintOutbox();
      },

      // The word of the press as it stands at the end of the chat: as the chat will draw it, «Sending…» or Lex thinking under it.
      whoisWordItem() {
        const w = whoisWord;
        const root = make('div', 'wc-turn lex-profi-msg is-whois is-gennady is-pending');
        root.appendChild(self.whoisWordBubble(w.text, w.at));
        if (w.state === 'sending') {
          const note = make('div', 'lex-profi-box-note', 'Sending…');
          note.setAttribute('role', 'status');
          root.appendChild(note);
        } else root.appendChild(self.thinking());
        return root;
      },

      // A text to the person with its files, at the end of the chat at the press (wc-app.js sendToFolder, pending): the
      // bubble as the server's outbox draws it, with the clock «In the queue» (В7.2) while its files upload and the
      // text goes; the server took it — it stays until the chat is read again (then the server's own item stands in
      // its place); it did not go — the common part of a text not sent (В7.47) under it. → the item (localSet,
      // localDrop).
      localSend(o) {
        const item = Object.assign({ text: '', files: [], state: 'queued', at: new Date().toISOString() }, o || {});
        item.press = `press:${++pressSeq}`;
        item.ops = item.op ? [item.op] : [];
        localSends.push(item);
        keepPress(item);
        // What went to the person puts the talk with Lex away (takeView, view.sent): at the press, while the feed goes to
        // its end anyway — not when the server says so a moment later under the reader (03.12.2026). A text at a time
        // (sendAt, laterPress) has not gone: nothing changes.
        // What Lex is answering now stays in sight: its answer is not read yet (29.12.2026, a send while Lex answers). So does
        // what he ended since this text was begun (item.began, 30.12.2026): it came while Gennady wrote to the person.
        if (!item.sendAt) {
          all = false;
          open.clear();
          const T = global.WcThread;
          const f = fresh();
          f.uids.clear();
          for (const uid of T && typeof T.talkRunning === 'function' ? T.talkRunning(item.began) : []) f.uids.add(String(uid));
        }
        self.repaintOutbox();
        return item;
      },

      // «Schedule…» of the held arrow (03.12.2026, «отложенная сразу»): the text waits for its time from the press on —
      // the window of a scheduled text stands at the end of the chat at once, as the server draws it (outboxNode), its row
      // off and «Scheduling…» under it until the server has its row; the field and the line of a Reply are cleared by the
      // caller at once. One press, one number (the number of «Send now», v1.531.14): the server's row of this number takes
      // its place (laterOfChat) — a chat of the folders by `sends[].op`, an order chat by the window's turn
      // 'profi:direct:<op>'; a reading before the answer finds no row and keeps the press. Refused or no answer — the
      // window goes and deps.laterBack gives the words, the line and the files back (wc-app.js).
      //   o = { text, at (Date), quoteUid, piece, files (the records of the bucket), field (the field as it stood,
      //         WcAttach.snapshot: it comes back as it was on a refusal), call(op) → the door's answer, taken(r) — the
      //         server took it }
      laterPress(o) {
        const line = typeof deps.replyNow === 'function' ? deps.replyNow() : null;
        const files = Array.isArray(o.files) ? o.files : [];
        const local = self.localSend({ op: opKey(newOpId()), text: o.text, sendAt: o.at.toISOString(),
          quoteUid: o.quoteUid || null, quoteText: (o.piece && o.piece.text) || null, files });
        if (o.quoteUid && typeof deps.replyDone === 'function') deps.replyDone();
        (async () => {
          let r = null;
          let why = null;
          try { r = await o.call(local.op); } catch (e) { why = (e && e.message) || ''; }
          if (why === null && r && r.ok === false) why = r.text || '';
          if (why !== null) {
            self.localDrop(local);
            if (typeof deps.laterBack === 'function') deps.laterBack({ text: o.text, line, field: o.field || null, why });
            else if (deps.notify) deps.notify(`Not sent. ${why}`.trim());
            return;
          }
          self.localSet(local, { state: 'taken', takenAt: new Date().toISOString() });
          if (typeof o.taken === 'function') o.taken(r);
          deps.reload();
        })();
        return local;
      },

      // The presses of «Schedule…» of this chat the server has no row of yet, as windows of a scheduled text; a press
      // whose row the server has (any state: it may have gone or been cancelled since) is over. Taken and no row in ten
      // minutes — over too, as a press of «Send now».
      laterOfChat() {
        const have = new Set(folder ? ((data && data.sends) || []).map((s) => opKey(s.op))
          : ((data && data.windows) || []).map((w) => String((w && w.turn) || ''))
            .filter((t) => t.startsWith(DIRECT_TURN)).map((t) => opKey(t.slice(DIRECT_TURN.length))));
        const out = [];
        for (let i = localSends.length - 1; i >= 0; i--) {
          const l = localSends[i];
          if (!l.sendAt) continue;
          if (have.has(opKey(l.op)) || (l.state === 'taken' && Date.parse(l.takenAt) < Date.now() - 600000)) { localSends.splice(i, 1); continue; }
          out.unshift({ id: l.press, op: l.op, text: l.text, state: 'scheduled', sendAt: l.sendAt, direct: true, outbox: true,
            pressing: true, to: (data && data.replyTo) || null, quoteUid: l.quoteUid || null,
            quote: pendingQuote(l.quoteUid, l.quoteText), files: l.files && l.files.length ? l.files : null });
        }
        return out;
      },
      localSet(item, patch) {
        if (!item) return;
        if (item.owner && item.owner !== self) { item.owner.localSet(item, patch); return; }
        Object.assign(item, patch || {});
        if (item.op && Array.isArray(item.ops) && !item.ops.includes(item.op)) item.ops.push(item.op);
        if (item.state === 'taken') { item.seen = data; forgetPress(item); } else keepPress(item);
        self.repaintOutbox();
      },
      localDrop(item) {
        if (item && item.owner && item.owner !== self) { item.owner.localDrop(item); return; }
        const i = localSends.indexOf(item);
        if (i >= 0) localSends.splice(i, 1);
        if (item) forgetPress(item);
        self.repaintOutbox();
      },

      // The texts of this page the server has no word of — on their way, or not sent (no network: no row there) — leave with
      // the chat and come back with it (wc-app.js parkSends, 29.12.2026): another chat opened in the same column took the
      // bubble along, or the words were gone with this object. A press goes on while its chat is closed (localSet of the
      // object that made it); from takeSends on it is the opened one that shows it (owner).
      parkSends() {
        const out = localSends.filter((l) => !l.sendAt && l.state !== 'taken');
        for (const l of out) l.owner = null;
        return out;
      },
      takeSends(list) {
        for (const l of list || []) {
          if (localSends.includes(l)) continue;
          l.press = `press:${++pressSeq}`;
          l.owner = self;
          localSends.push(l);
        }
      },
      // One of them stands here now — or a «Schedule…» on its way — and a reload of the page takes it for good (wc-app.js wouldLose).
      holdsSends() { return localSends.some(pressHolds); },

      // A press of this chat the device kept (r — webchat/wc-kept-sends.js), after a restart: the same bubble where it stood, not
      // sent. Retry goes with the number of the press; without a file that never got to the bucket there is no Retry — Edit
      // brings the words and the other files back.
      takeKept(r) {
        const mine = [r.id, r.op].map(opKey);
        if (localSends.some((l) => (l.ops || []).some((o) => mine.includes(opKey(o))))) return;
        const item = { op: r.op, ops: r.op === r.id ? [r.op] : [r.id, r.op], text: r.text, at: r.at, began: r.began, state: 'failed', note: r.note, refused: r.refused,
          quoteUid: r.quote, quoteText: (r.piece && r.piece.text) || null, piece: r.piece, recs: r.files, lost: r.lost,
          files: r.files.concat(r.lost.map((name) => ({ kind: 'file', name, local: true }))), press: `press:${++pressSeq}`, owner: self, kept: true };
        const go = async () => {
          let out = null;
          try {
            out = await self.door().direct(r.text, { op: item.op, quote: r.quote, piece: r.piece, began: r.began, ...(r.files.length ? { files: r.files } : {}) });
          } catch (e) { self.localSet(item, { state: 'failed', note: (e && e.message) || 'Try again.', refused: false }); return false; }
          if (out && out.ok === false) { self.localSet(item, { state: 'failed', note: out.text || 'Try again.', refused: true }); return false; }
          self.localSet(item, { state: 'taken' });
          deps.reload();
          return true;
        };
        const anew = () => { self.localSet(item, { state: 'queued', op: opKey(newOpId()), refused: false }); return go(); };
        if (!r.lost.length) {
          item.onRetry = () => { if (item.refused && folder) return anew(); self.localSet(item, { state: 'queued' }); return go(); };   // an order keeps its number for good (sendNow)
          item.again = anew;
        }
        item.onEdit = () => {
          if (typeof deps.putBack === 'function' && !deps.putBack(r.text)) return;
          self.localDrop(item);
          if (r.files.length && typeof deps.keptFiles === 'function') deps.keptFiles(r.files, true);
        };
        item.onDelete = () => { self.localDrop(item); if (typeof deps.keptFiles === 'function') deps.keptFiles(r.files, false); };
        localSends.push(item);
        self.repaintOutbox();
      },

      // The outbox painted again where the chat painted it last, if that is still the outbox of this chat.
      repaintOutbox() {
        if (outboxHost && outboxHost.__profiChat === self && outboxHost.isConnected) self.paintOutbox(outboxHost);
      },

      // The presses of a chat of a folder at the end of the feed (03.12.2026, «сообщение целиком»): each is one bubble from
      // the press on, drawn as its message will be (messageNode with o.press) — the channel, the time of the press, the
      // quote, the clock where the ticks will stand; «Sending…» is the clock, no line under it. A fresh reading changes it
      // in place (LexMessage.morph): the server took it, it went (one tick), it did not (the common part of a text not
      // sent, В7.47, under the same bubble). The message the server makes of it takes this node (pressNode, from the feed's
      // drawing): nothing is removed and nothing drawn anew. sends — the server's rows of this chat.
      paintPresses(sends, sendPlace) {
        const T = global.WcThread;
        const M = global.LexMessage;
        if (!T || typeof T.pressPut !== 'function' || !M) return;
        // The message each number became: the look of a message (`op`), the turn (`send_op`), the row (`turn`).
        const opTurn = new Map();
        for (const [u, l] of Object.entries((data && data.looks) || {})) if (l && typeof l === 'object' && l.op) opTurn.set(opKey(l.op), u);
        for (const s of sends.concat(pressRows())) if (s.op && s.turn) opTurn.set(opKey(s.op), String(s.turn));
        // The numbers of every window of an order chat: a press of this page whose window does not stand as a press (a
        // window that waits for a hold, or left the outbox long ago) is not drawn by the page any more.
        const winOps = new Set(folder ? [] : pressRows().map((r) => r.op).concat(((data && data.windows) || [])
          .filter((w) => w && w.direct && String(w.turn || '').startsWith(DIRECT_TURN)).map((w) => opKey(String(w.turn).slice(DIRECT_TURN.length)))));
        // A press of this page and the server's rows of it are one bubble (its key: the press; a Retry is a new number of
        // the same press): the row of its current number once the server has it, else the press itself.
        const groups = new Map();
        for (const s of sends) {
          if (s.state === 'scheduled') continue;
          const local = twinOf(s.op);
          const key = local ? local.press : pressKey(s);
          if (!key || pressTaken.has(key)) continue;
          if (onFeed(s.turn || (s.op && opTurn.get(opKey(s.op))))) continue;
          const g = groups.get(key) || { key, rows: [], local };
          g.rows.push(s);
          groups.set(key, g);
        }
        for (let i = localSends.length - 1; i >= 0; i--) {
          const l = localSends[i];
          if (l.sendAt) continue;   // a press of «Schedule…» stands in the outbox (laterOfChat)
          const key = l.press;
          const g = groups.get(key);
          const gone = pressTaken.has(key) || (l.ops || []).some((op) => onFeed(opTurn.get(opKey(op))))
            // an order chat: the server has its window, and the window stands elsewhere or is over
            || (!folder && l.state === 'taken' && !g && winOps.has(opKey(l.op)))
            // a server that names no number: taken, and no message in ten minutes — as before, it goes
            || (l.state === 'taken' && !g && Date.parse(l.at) < Date.now() - 600000);
          if (gone) { localSends.splice(i, 1); forgetPress(l); groups.delete(key); continue; }
          // Its answer was not heard, and the server has it: the word is the server's.
          if (g && serverHas(l, g.rows)) { Object.assign(l, { state: 'taken', seen: data }); forgetPress(l); }
          if (g) g.local = l; else groups.set(key, { key, rows: [], local: l });
        }
        const list = [...groups.values()].map((g) => {
          const cur = g.local ? g.rows.find((r) => opKey(r.op) === opKey(g.local.op)) : null;
          const x = g.local ? (g.local.state === 'taken' && cur ? cur : g.local) : g.rows[g.rows.length - 1];
          return { key: g.key, x, local: g.local || null };
        });
        // The order of the presses: the order of their time (a window of an order chat has none of its own: its press's).
        const when = (p) => Date.parse(p.x.at || (p.local && p.local.at) || p.x.sentAt || '') || 0;
        list.sort((p, q) => when(p) - when(q));
        const want = new Set();
        for (const { key, x, local } of list) {
          want.add(key);
          const st = x.state;
          const failed = st === 'failed';
          // An order chat: the site did not confirm it (unknown) — it may have gone, Lex will not send it again: the mark of
          // the bubble and the line of the window under it, no Retry, no Delete (as the outbox drew it).
          const unknown = st === 'unknown';
          const files = local && Array.isArray(local.files) && local.files.length ? local.files : x.files;
          const quote = x.quote || pendingQuote(x.quoteUid, x.quoteText);
          const ch = x.channel || (x.quoteUid ? channelOfAnswer(String(x.quoteUid)) : null) || (data && data.replyTo) || null;
          const place = sendPlace({ channel: ch });
          const at = x.at || (local && local.at) || null;
          const t = { uid: '', origin: folder ? 'folder_out' : 'profi_sent', text: x.text || '', authoredAt: at };
          const fresh = self.messageNode(t, { press: {
            key,
            look: Object.assign({ status: failed || unknown ? 'failed' : st === 'sent' ? 'sent' : 'queued' }, quote ? { quote } : {}),
            channel: ch,
            media: outboxFiles(files, { busy: !!local && local.state === 'queued' }),
            place: st === 'stand' ? 'A stand account: this text goes to nobody.'
              : failed || unknown ? '' : `${place ? `Sending to ${place}` : 'Sending'}${x.test ? ' (test chat)' : ''}`,
          } });
          if (failed && M.unsent) {
            fresh.classList.add('lex-unsent');
            fresh.appendChild(self.unsentPart(x, local, sendPlace));
          } else if (unknown && x.win) {
            const line = make('div', 'lex-draft-box-note', stateLine(x.win, firstName(data && data.client) || 'the client'));
            line.setAttribute('role', 'status');
            fresh.appendChild(line);
          }
          const was = pressNodes.get(key);
          if (was && was.isConnected && was.classList.contains('lex-press')) {
            pressWords.set(was, String(x.text || '').trim());
            if (at) pressWhen.set(was, Date.parse(at) || 0);
            was.__pressOps = local ? local.ops.slice() : [];
            again(was, fresh);
            continue;
          }
          fresh.__pressOps = local ? local.ops.slice() : [];
          pressWords.set(fresh, String(x.text || '').trim());
          if (at) pressWhen.set(fresh, Date.parse(at) || 0);
          pressNodes.set(key, fresh);
          T.pressPut(fresh);
        }
        for (const [key, n] of pressNodes) {
          if (want.has(key)) continue;
          // A press whose message the server has and the feed has not drawn yet stays for it.
          const ops = (key.startsWith('op:') ? [key.slice(3)] : (n.__pressOps || [])).map(opKey);
          if (ops.some((op) => opTurn.has(op) && !onFeed(opTurn.get(op))) && n.isConnected) continue;
          pressNodes.delete(key);
          if (n.classList.contains('lex-press')) T.pressDrop(n);
        }
      },
      // The part of a text not sent (В7.47) under its bubble: Retry (the same words anew), Edit, Delete. x — the server's
      // row or the press of this page; local — the press of this page, if it is one.
      unsentPart(x, local, sendPlace) {
        const M = global.LexMessage;
        let part = null;
        if (local && local === x) {
          part = M.unsent({
            note: [sendPlace({ channel: (data && data.replyTo) || null }) ? `to ${sendPlace({ channel: (data && data.replyTo) || null })}` : '', local.note || ''].filter(Boolean).join(' · '),
            // an order chat: a tap sends nothing to the client (В7.23) — «Hold to retry»
            retryHold: !folder,
            onRetry: typeof local.onRetry === 'function' ? async () => { part.update({ sending: true }); await local.onRetry(); } : null,
            onEdit: typeof local.onEdit === 'function' ? () => local.onEdit() : null,
            copy: () => local.text || '',
            onDelete: () => { if (typeof local.onDelete === 'function') local.onDelete(); else self.localDrop(local); },
          });
          return part;
        }
        if (!folder && x.win) return self.orderUnsent(x.win, local);
        const s = x;
        const drop = async () => {
          try { await deps.rpc('folder_send_drop', { p_id: s.id }); } catch (e) {
            if (deps.notify) deps.notify('Not done. ' + ((e && e.message) || ''));
            return false;
          }
          deps.reload();
          return true;
        };
        // The press of this page the server could not send: Retry sends the same press again — the same bubble, a new
        // number — and the failed row goes.
        const again2 = local && typeof local.again === 'function' && !s.moved ? local.again : null;
        part = M.unsent({
          note: [sendPlace(s) ? `to ${sendPlace(s)}` : '', s.error || ''].filter(Boolean).join(' · '),
          // its «yes» was to the chat it moved from (chat_moves.sql): nothing goes elsewhere by one press, Edit puts the words back
          onRetry: again2 ? async () => {
            part.update({ sending: true });
            const ok = await again2();
            if (ok) await drop();
            else part.update({ sending: false });
          } : typeof deps.sendText === 'function' && !s.moved ? async () => {
            part.update({ sending: true });
            // the same words with the same files (the row keeps them, folder_send_files.sql)
            const ok = await deps.sendText(s.text || '', s.quoteUid || null, { again: true,
              piece: s.quoteText ? { text: s.quoteText, offset: s.quoteOffset } : null,
              files: Array.isArray(s.files) && s.files.length ? s.files : null });
            if (!ok) { part.update({ sending: false }); return; }
            await drop();
          } : null,
          onEdit: deps.putBack ? async () => {
            if (!deps.putBack(s.text || '')) return;
            if (local) self.localDrop(local);
            await drop();
          } : null,
          copy: () => s.text || '',
          onDelete: () => { if (local) self.localDrop(local); drop(); },
        });
        return part;
      },
      // The bubble of a press the message t of the feed is (wc-thread.js morphed): by its number — the look's `op`, the
      // turn's `send_op`, the row's `turn` — or, a server that names none, by its words. The press is that message from now.
      // The part of the person's own text of an order chat the monitor did not send (В7.47, as outboxNode drew it): «Hold to
      // retry» when the monitor said a second sending is safe (the same window, the same press — its message still takes
      // this bubble), Edit (the words back into the field, the window goes), Delete. local — the press of this page.
      orderUnsent(win, local) {
        const M = global.LexMessage;
        const d = door();
        const cancel = async () => {
          try { await d.cancel(win); } catch (e) {
            if (deps.notify) deps.notify('Not done. ' + ((e && e.message) || ''));
            return false;
          }
          if (local) self.localDrop(local);
          if (deps.reload) deps.reload();
          return true;
        };
        let part = null;
        part = M.unsent({
          note: [win.channel ? `to ${placeName(win.channel)}` : '', win.error || ''].filter(Boolean).join(' · '),
          retryHold: true,
          // The hold goes at once (as a press of a chat of the folders): the bubble is on its way again — its clock, the part
          // goes — while the monitor is asked; a refusal brings the part back with why.
          onRetry: win.retry ? async () => {
            const was = { state: win.state, error: win.error, retry: win.retry };
            Object.assign(win, { state: 'queued', error: null, retry: false });
            self.repaintOutbox();
            try {
              const r = await d.send(win);
              if (r && r.ok === false) throw new Error(r.text || '');
            } catch (e) {
              Object.assign(win, was, { error: 'Not sent again. ' + ((e && e.message) || '') });
              self.repaintOutbox();
              return;
            }
            if (deps.reload) deps.reload();
          } : null,
          onEdit: deps.putBack ? async () => {
            if (!deps.putBack(plainOf(win.text))) return;
            await cancel();
          } : null,
          copy: () => plainOf(win.text),
          onDelete: () => { cancel(); },
        });
        return part;
      },
      pressNode(t) {
        if (!t || t.origin !== (folder ? 'folder_out' : 'profi_sent') || !pressNodes.size || t.albumOf) return null;
        const uid = String(t.uid || '');
        const rows = pressRows();
        // A long text of an order chat went in pieces: only the first message of its window takes the bubble, the others
        // are new messages under it.
        if (!folder && rows.some((r) => Array.isArray(r.turns) && r.turns.indexOf(uid) > 0)) return null;
        // an album of his: the press of any of its parts is the album's bubble (the press drew all its photos)
        const opOf = (u, own) => {
          const lk = lookOf(u);
          const rw = rows.find((s) => s && s.turn === u);
          return opKey(own || (lk && lk.op) || (rw && rw.op) || '') || null;
        };
        const row = rows.find((s) => s && s.turn === uid);
        const op = opOf(uid, t.sendOp || t.send_op)
          || (t.albumParts ? t.albumParts.map((p) => opOf(p.uid, p.sendOp)).find(Boolean) : null) || null;
        const twin = twinOf(op);
        let key = twin ? twin.press : op ? `op:${op}` : row ? pressKey(row) : '';
        let node = key ? pressNodes.get(key) : null;
        if (!node && !op) {
          // No number (an old monitor, a server before send_turn_link.sql): its words, and never a message older than the
          // press (the site gives the minute of a message: two minutes of slack).
          const words = String(t.text || '').trim();
          const at = Date.parse(t.authoredAt || '') || 0;
          for (const [k, n] of pressNodes) {
            const pressed = pressWhen.get(n) || 0;
            if (at && pressed && at < pressed - 120000) continue;
            if (n.isConnected && !n.classList.contains('lex-unsent') && pressWords.get(n) === words) { key = k; node = n; break; }
          }
        }
        if (!node || !node.isConnected || !node.classList.contains('lex-press')) return null;
        pressNodes.delete(key);
        pressTaken.add(key);
        for (let i = localSends.length - 1; i >= 0; i--) if (localSends[i].press === key) forgetPress(localSends.splice(i, 1)[0]);
        return node;
      },
      // The node on the screen takes a fresh drawing of its message in place (wc-thread.js morphed).
      drawAgain(n, node) { return again(n, node); },

      // The menu of a message (В7.36): the common menu of a message (LexMessage.attachMenu, block 2 of 2026-11-18)
      // — Reply (with the words selected in it, if any), Copy, Select, Show the earlier text of an edited one. The
      // right button of a mouse, a finger held 480 ms, the key of the menu, «⋯» of the row under it for a mouse; over
      // a photo, a link or a file the right button gives the browser's own menu.
      attachMenu(root, face, t) {
        const M = global.LexMessage;
        if (!M || !M.attachMenu) return;
        // The node stays through a fresh drawing (again), and the bubble of a press becomes its message where it stands
        // (03.12.2026): the menu reads the message the node is now and the turn as the chat has it now. A press that is
        // not a message yet has Copy alone.
        const uidOf = () => String(root.dataset.uid || t.uid || '');
        const cur = () => withEdit(drawn.get(uidOf()) || t);
        const out = t.origin === 'profi_sent' || t.origin === 'folder_out';
        M.attachMenu(face, {
          side: out ? 'out' : 'in',
          text: () => {
            const look = lookOf(uidOf());
            return look.sticker ? (look.sticker.emoji || 'Sticker') : shownWords(cur(), look);
          },
          body: face.querySelector('.lex-bubble-text') || face,
          who: () => {
            if (out) return '';
            const look = lookOf(uidOf());
            return (folder && typeof look.author === 'string' && look.author.trim()) || (data && data.client) || 'Client';
          },
          at: () => cur().authoredAt || null,
          host: () => root.parentElement,
          // Reply where the profile of the chat offers it (`menu`: reply — a person, a group, an order chat; not a task
          // chat of an agent).
          get reply() { return self.offersItem('reply') && uidOf() ? (part, at) => self.replyTo(uidOf(), part, at) : null; },
          // Edit of a message that went to a person (19.11.2026): read when the menu opens, as the window of WhatsApp
          // for editing closes 15 minutes after the send.
          // Past the window of the messenger the item stands grey with its term ({ note }, 29.11.2026).
          get editSent() {
            if (!uidOf()) return null;
            const st = self.editState(cur());
            if (st === 'ok') return () => self.editSent(cur());
            return st === 'late' ? { note: self.editWindowNote(cur()) || 'Too late to edit' } : null;
          },
          // Delete of my message that went (15.12.2026): for everyone in its messenger, after the question; read when the
          // menu opens (the term of WhatsApp closes 48 h after the send). Never a message of the person. Past the term it
          // stands grey with it ({ note }, as Edit).
          get deleteSent() {
            if (!uidOf()) return null;
            const st = self.deleteState(cur());
            if (st === 'ok') return () => self.deleteSent(cur());
            return st === 'late' ? { note: self.deleteWindowNote(cur()) || 'Too late to delete' } : null;
          },
          // Ask Lex about this message (29.11.2026): a message of the person (or of a member of a group) in a chat whose
          // field talks with Lex; the line «Ask Lex about this message» over the field, the arrow sends a word to Lex.
          get ask() { const uid = uidOf(); return uid && !out && self.canAsk() ? () => self.askLex(uid) : null; },
          // «Ask Lex» in the bar of Select: the chosen messages go into the word to Lex as lines «Name: words».
          get askMany() { return self.canAsk() ? (list) => self.askLexMany(list) : null; },
          // The bar of reactions over the items (24.11.2026): the emoji of the channel of this message; mine is marked.
          get react() { return uidOf() && self.canReact(cur()) ? () => self.reactSpec(cur()) : null; },
          // «Forward to…» (zahod 3 of docs/archive/PLAN-HOME-BLOCKS.md): the words and the files of the message into the draft of
          // another chat the window picks; nothing is sent.
          get forward() { const uid = uidOf(); return uid && typeof deps.forward === 'function' ? () => deps.forward(self.forwardOf(uid), face) : null; },
          earlier: () => {
            const uid = uidOf();
            const look = lookOf(uid);
            if (!Array.isArray(look.edits) || !look.edits.length) return null;
            return {
              open: earlierOpen.has(uid),
              toggle: () => {
                if (earlierOpen.has(uid)) earlierOpen.delete(uid); else earlierOpen.add(uid);
                if (root.isConnected) again(root, self.messageNode(cur()));
              },
            };
          },
        });
      },

      // Ask Lex is offered where a word of the field goes to Lex and the window has the line over the field: a chat of a
      // person, a group in a folder, an order chat — the profile offers Reply and the arrow sends to the model; not a task
      // chat of an agent (its words go to the agent), not a chat whose field takes no text.
      canAsk() {
        if (!data || typeof deps.ask !== 'function' || agent()) return false;
        const profile = self.profile();
        if (!profile || profile.send !== 'model' || !self.offersItem('reply')) return false;
        const to = self.addressee();
        return !(to && to.to === 'closed');
      },
      // The line «Ask Lex about this message · only you see it» over the field with the first words of the message; the
      // word to Lex the arrow sends quotes it (quoteUid — the model is told which one it is).
      askLex(uid) {
        const t = drawn.get(uid);
        if (!t || typeof deps.ask !== 'function') return;
        const look = lookOf(uid);
        const q = quoteOfTurn(t, look, data && data.client);
        const name = global.LexMessage.quoteName(q);
        const words = String((look.sticker ? (look.sticker.emoji || 'Sticker') : shownWords(t, look)) || '').replace(/\s+/g, ' ').trim();
        deps.ask({ quoteUid: uid, n: 1, head: 'Ask Lex about this message · only you see it',
          text: `${name}: ${global.LexMessage.quoteWords(q)}`, lines: [`${name}: ${words || global.LexMessage.quoteWords(q)}`] });
      },
      // Several chosen messages: no quote (a word carries one), their words go into the word itself as lines «Name: …».
      askLexMany(list) {
        if (typeof deps.ask !== 'function' || !Array.isArray(list) || !list.length) return;
        const client = (data && data.client) || 'Client';
        // A message without words (a photo, a file) still counts: its line says so.
        const lines = list.map((p) => `${p.out ? 'Я' : (p.who || client)}: ${String(p.text || '').replace(/\s+/g, ' ').trim() || '(вложение без текста)'}`);
        const first = lines[0].length > 80 ? `${lines[0].slice(0, 79)}…` : lines[0];
        deps.ask({ quoteUid: null, n: lines.length,
          head: `Ask Lex about ${lines.length === 1 ? 'this message' : `${lines.length} messages`} · only you see it`,
          text: first, lines });
      },

      // What a message forwards (zahod 3): its words as the bubble shows them and its stored files (chat-files), as
      // records { path, name, mime, bytes, kind }; from — the key of this chat. A sticker forwards nothing.
      forwardOf(uid) {
        const t = withEdit(drawn.get(String(uid || '')));
        if (!t) return null;
        const look = lookOf(String(uid));
        const files = storedFilesOf(t.attachments).filter((f) => typeof f.path === 'string' && f.path)
          .map((f) => ({ path: f.path, name: f.name || '', mime: f.mime || '', bytes: Number(f.bytes) || 0, kind: f.kind || 'file' }));
        const text = look.sticker ? '' : String(shownWords(t, look) || '').trim();
        return { uid: String(uid), text, files, from: (data && data.chatKey) || null };
      },

      // Reply to a message (В7.26): the line of a reply over the field; the next word to Lex, or one's own
      // text to the client, goes as the answer to it (`quoteUid`).
      // part — the words selected in the message (block 2): the line shows them, and they go with the answer as they are
      // (quoteText) — the messenger quotes the piece, not the whole message (quote_piece.sql, 01.12.2026). at — about where
      // they start in the message: of the same words met several times the nearest one is meant.
      replyTo(uid, part, at) {
        const t = withEdit(drawn.get(uid));
        if (!t || typeof deps.reply !== 'function') return;
        const q = quoteOfTurn(t, lookOf(uid), data && data.client);
        const piece = pieceFrom(part, shownWords(t, lookOf(uid)), at);
        deps.reply({ quoteUid: uid, head: replyHead(q), ...(piece || {}),
          text: piece ? `«${piece.quoteText.replace(/\s+/g, ' ').trim()}»` : global.LexMessage.quoteWords(q),
          ...(piece ? { quoteWhole: global.LexMessage.quoteWords(q).slice(0, 200) } : {}) });
      },

      // The line of a reply to a piece of the message (the page: wc-app.js paintReply): what the messenger quotes the piece
      // of — null; one that quotes the whole message — the words that say so. The word to Lex carries the piece all the same.
      quotesWhole(uid) {
        const ch = uid ? channelOfAnswer(String(uid)) : null;
        return !ch || quotesPart(ch) ? null : `${placeName(ch)} quotes the whole message`;
      },

      // A word to Lex went with the line of a reply: the draft being written for it carries the quote of
      // that message until the server's window brings its own (see boxQuote).
      quoteSent(uid, piece) {
        sentQuote = uid || null;
        sentPiece = (uid && piece && piece.text) || null;
      },

      // The quote over a draft (В7.35): the server's (`quote` of its window), or, while the answer is
      // being written, the message its tag names (`reply_to`, a short number) or the one the word to Lex
      // answered; `reply_to=""` — no quote.
      boxQuote(part, win) {
        if (win && Object.prototype.hasOwnProperty.call(win, 'quote')) return win.quote && typeof win.quote === 'object' ? win.quote : null;
        if (part.replyTo === '') return null;
        const uid = part.replyTo ? numbers.get(part.replyTo) : sentQuote;
        const t = uid ? withEdit(drawn.get(uid)) : null;
        if (!t) return null;
        // The piece: the words he selected himself for that message, else the ones the tag quotes (box_quote.sql: the window brings
        // them as they stand in the message); a messenger that quotes no piece — the whole message.
        const q = quoteOfTurn(t, lookOf(uid), data && data.client);
        const piece = !quotesPart(channelOfAnswer(uid)) ? null : (uid === sentQuote && sentPiece) || (q.kind === 'voice' || q.kind === 'sticker' ? null : part.piece || null);
        return pieceQuote(q, piece);
      },

      // A press on a quote (В7.37): the sheet of that message over the chat, which does not move — when it
      // was, the message in a frame with one message before it and two after, «Show in chat» and «Reply».
      // A message this chat does not have — the quote's own words, «Show in chat» off.
      // A press on a quote (block 2, 2026-11-18): the chat goes to the message itself and lights it, the button
      // «down» brings the reader back (WcThread.showTurn); a message the chat does not have — its sheet.
      openQuote(q, looked) {
        const M = global.LexMessage;
        if (!q) return;
        const uid = String(q.uid || '');
        if (uid && drawn.has(uid) && typeof deps.showInChat === 'function' && deps.showInChat(uid, { back: true })) return;
        // A message older than what the chat has read (a chat of a person opens with its last 80, 04.12.2026): the pages up
        // to it are read (deps.earlierTo, lex_folder_turns_to) and the chat goes to it; not found — its sheet, as before.
        if (uid && !looked && typeof deps.earlierTo === 'function') {
          Promise.resolve().then(() => deps.earlierTo(uid)).catch(() => false).then((ok) => {
            if (ok && typeof deps.showInChat === 'function' && deps.showInChat(uid, { back: true })) return;
            self.openQuote(q, true);
          });
          return;
        }
        if (typeof deps.sheet !== 'function') return;
        const t = uid ? drawn.get(uid) : null;
        let nodes;
        let lit;
        let title = 'Message';
        if (t) {
          const order = lane ? [...lane.querySelectorAll(':scope > .lex-profi-msg[data-uid]')].map((n) => n.dataset.uid) : [uid];
          const at = Math.max(0, order.indexOf(uid));
          const near = order.slice(Math.max(0, at - 1), at + 3).filter((u) => drawn.has(u));
          nodes = near.map((u) => self.messageNode(drawn.get(u), { still: true }));
          const own = nodes[near.indexOf(uid)];
          lit = own ? own.querySelector('.lex-bubble, .lex-sticker-pic') : null;
          title = M.newsWhen(t.authoredAt) || title;
        } else {
          const bubble = M.bubble({ side: q.who === 'client' ? 'in' : 'out', text: q.text || M.quoteWords(q) });
          const root = make('div', `wc-turn lex-profi-msg ${q.who === 'client' ? 'is-client' : 'is-sent'}`);
          root.appendChild(bubble);
          nodes = [root];
          lit = bubble;
        }
        let sheet = null;
        const body = M.messageSheet({
          nodes, lit,
          onShow: t && typeof deps.showInChat === 'function' ? () => { if (sheet) sheet.close(); deps.showInChat(uid); } : null,
          onReply: () => {
            if (sheet) sheet.close();
            if (t) { self.replyTo(uid); return; }
            if (typeof deps.reply === 'function') deps.reply({ quoteUid: uid, head: replyHead(q), text: M.quoteWords(q) });
          },
        });
        M.mark(body.querySelector('.lex-msgsheet-lane'), null);
        // The copies in the sheet stand in runs as in the chat: the name over the first, the letter at the last.
        self.series(body.querySelector('.lex-msgsheet-lane'));
        sheet = deps.sheet({ title, body });
      },

      // What a card answers, picked by hand (В7.172): the sheet with the last messages of this chat (and the ones around the
      // message it answers now), a press on one — the whole of it, words selected in it — that part.
      // → { uid, piece, at } | null — no quote | undefined — closed with nothing picked.
      // far — the card stands in another chat than the person's own (the main chat, an agent's; wc-app.js pickCardQuote): this chat is
      // on no screen, its messages come by far.read → { data, turns } into the sheet the press has opened, the ladder of loading
      // (В7.87) in it until then; far.only — the messengers whose messages may be answered there.
      pickQuote(win, far) {
        const M = global.LexMessage;
        if (typeof deps.sheet !== 'function' || !M.quotePick) return Promise.resolve(undefined);
        return new Promise((resolve) => {
          let sheet = null;
          let done = false;
          const K = global.LexSkeleton;
          const room = far ? make('div', 'lex-quotepick-far') : null;
          const wait = far && K ? K.ladder(room, { skeleton: () => K.bubbles(4), skeletonAt: K.LADDER.CHAT_SKELETON_MS }) : null;
          const end = (v) => { if (done) return; done = true; if (wait) wait.stop(); resolve(v); if (sheet) sheet.close(); };
          const open = (body) => deps.sheet({ title: 'Reply to a message', body, onClose: () => end(undefined) });
          if (!far) {
            const pick = self.quoteList(win, lane ? [...lane.querySelectorAll(':scope > .lex-profi-msg[data-uid]')].map((n) => n.dataset.uid) : [], end);
            sheet = open(pick.body);
            pick.start();
            return;
          }
          sheet = open(room);
          far.read.then((got) => {
            if (done) return;
            self.data = got.data;
            for (const t of self.albums(got.turns)) remember(t);
            const pick = self.quoteList(win, got.turns.map((t) => String(t.uid || '')).filter((u) => u && far.only.includes(channelOfAnswer(u))), end);
            const show = () => { room.replaceChildren(pick.body); pick.start(); };
            if (wait) wait.done(show); else show();
          }, (e) => { console.warn('[lex] the messages of a card:', e && e.message); if (wait) wait.fail(); });
        });
      },
      // The messages a card may answer, as the sheet shows them: of the uids of the chat (in its order) the last ones and the ones
      // around the message it answers now. onPick — of LexMessage.quotePick.
      quoteList(win, uids, onPick) {
        const M = global.LexMessage;
        const own = (u) => { const t = drawn.get(u); return !!t && !t.albumOf && /^profi:/.test(u) && ['folder_in', 'folder_out', 'profi_client', 'profi_sent'].includes(t.origin) && !(lookOf(u) || {}).deletedAt; };
        const all = uids.filter((u, i, l) => own(u) && l.indexOf(u) === i);
        const q = win.quote && typeof win.quote === 'object' ? win.quote : null;
        const uid = q ? String(q.uid || '') : '';
        const at = all.indexOf(uid);
        const list = all.slice(Math.max(0, at >= 0 ? Math.min(at - 2, all.length - PICK_LAST) : all.length - PICK_LAST));
        const nodes = list.map((u) => self.messageNode(withEdit(drawn.get(u)), { still: true }));
        if (q && at < 0) {   // older than what the chat has read: its own words stand first
          const root = make('div', `wc-turn lex-profi-msg ${q.who === 'client' ? 'is-client' : 'is-sent'}`);
          root.dataset.uid = uid;
          root.appendChild(M.bubble({ side: q.who === 'client' ? 'in' : 'out', text: q.piece ? q.text : q.text || M.quoteWords(q) }));
          nodes.unshift(root);
        }
        const pick = M.quotePick({
          nodes, uid, had: !!q, piece: q && q.piece ? q.text : null, at: null,
          whole: (u) => {
            const ch = channelOfAnswer(u);
            if (!quotesPart(ch)) return `${placeName(ch)} quotes the whole message`;
            const t = drawn.get(u);
            const kind = t ? quoteOfTurn(t, lookOf(u), data && data.client).kind : 'text';
            return kind === 'voice' ? 'A voice message is quoted whole' : kind === 'sticker' ? 'A sticker is quoted whole' : '';
          },
          onPick,
        });
        const row = pick.body.querySelector('.lex-quotepick-lane');
        M.mark(row, null);
        self.series(row);
        return pick;
      },

      // The person's word to the model: on the right, grey, no label over it (05.12.2026: the colour says whom it went to),
      // the time under it. The answer of the model: on the left, without a head (03.12.2026: the head «✦ Lex · 17:34 · only
      // you see this» is gone; 07.12.2026: none in a task chat of an agent either). Dressing twice changes nothing.
      dress(thread) {
        // The person's word: the thread drew it in the one bubble of a chat already (wc-thread.js userTurn, 07.12.2026);
        // the time of the word is not in the bubble: it stands in the row of actions under it (В7.78).
        // The model's word: a message without a bubble (В7.13) across the whole lane, its drafts on the right; no head over
        // it, in a task chat of an agent too (05.12.2026, «спокойный ход ответа»: the chat itself says whose it is; the time
        // stands in the row under the answer).
        for (const t of thread.querySelectorAll(':scope > .wc-turn-assistant')) {
          if (t.classList.contains('wc-turn-news') || t.classList.contains('wc-turn-error')) continue;
          if (!t.classList.contains('lex-profi-answer')) t.classList.add('lex-msg', 'lex-profi-answer');
        }
      },

      // Runs of messages as in Telegram (В7.1, 28.11.2026): messages of one author on one side, each at most 15 minutes
      // after the one before it and on the same day, stand as one run — 2 between them, 8 between runs, the corner at the
      // author's side 5 where two of a run meet; in a group his name stands over the first of the run and his photo or
      // letter at the left of the last (lex-profi.css). One author: in a group the same name (data-author), else the
      // same side. Anything between two messages breaks the run: a word to Lex or an answer of Lex, a notice, a call,
      // the order, a day line, «Новые», a fold. One pass over the lane; the classes are put and taken off, so it can be
      // run after every change (wc-thread.js runs it whenever the lane changes). In the task chat of an agent — no runs.
      series(lane) {
        if (!lane) return;
        const off = agent();
        const RUN_GAP = 15 * 60 * 1000;
        const marks = [];
        let prev = null;
        for (const n of lane.children) {
          if (n.hidden || n.classList.contains('lex-profi-hidden')) continue;
          const msg = n.classList.contains('lex-profi-msg');
          const ok = !off && msg && (n.classList.contains('is-sent') || n.classList.contains('is-client'))
            && !n.classList.contains('is-whois') && !n.classList.contains('is-pending');
          if (!ok) {
            if (msg) marks.push({ n, ok: false, prev: false, next: false });
            prev = null;
            continue;
          }
          const at = Date.parse(n.dataset.at || '');
          const key = n.classList.contains('is-sent') ? 'out' : `in:${n.dataset.author || ''}`;
          const join = !!prev && prev.key === key && Number.isFinite(at) && Number.isFinite(prev.at)
            && Math.abs(at - prev.at) <= RUN_GAP && new Date(at).toDateString() === new Date(prev.at).toDateString();
          const m = { n, ok: true, prev: join, next: false };
          if (join) prev.m.next = true;
          marks.push(m);
          prev = { key, at, m };
        }
        for (const m of marks) {
          m.n.classList.toggle('is-joined-prev', m.prev);
          m.n.classList.toggle('is-joined-next', m.next);
          m.n.classList.toggle('in-series', m.ok);
        }
      },

      // The parts of an answer in the order the model wrote them: its words without a bubble, each
      // draft for the client on the right with its own row of buttons (В7.20).
      // mdOpts — more for the words of a stream (the fade of the pace, fadeMs).
      paintAnswer(turn, bubble, raw, md, streaming, mdOpts) {
        const live = (on) => Object.assign({}, on ? mdOpts : null, { streaming: !!on });
        const parts = splitAnswer(raw);
        const boxes = parts.filter((p) => p.kind === 'box');
        if (!boxes.length) {
          bubble.classList.remove('lex-profi-boxes');
          md.into(bubble, parts.map((p) => p.text.trim()).join('\n\n'), live(streaming));
          // No word yet: the dots of the stream stand in it (wc-app.css).
          bubble.hidden = !parts.length && !streaming;
          return;
        }
        bubble.classList.add('lex-profi-boxes');
        bubble.hidden = false;
        const uid = turn.dataset.uid || '';
        const wins = ((data && data.windows) || []).filter((w) => w.turn === uid);
        if (streaming) streamed.add(turn);
        if (!answerNo.has(turn)) answerNo.set(turn, ++answers);
        // A draft of an answer streamed here waits for its window until the chat read has the turn done (end states,
        // 03.12.2026): an answer of the history, or one whose done turn brought no window, draws its drafts without a row.
        let waits = streamed.has(turn) && !turnDone(uid);
        if (streaming) endedAt.delete(turn);
        else if (waits) {
          if (!endedAt.has(turn)) endedAt.set(turn, Date.now());
          const left = WAIT_MAX - (Date.now() - endedAt.get(turn));
          if (left <= 0) waits = false;
          else if (!turn.__profiWaitTimer) {
            turn.__profiWaitTimer = setTimeout(() => {
              turn.__profiWaitTimer = null;
              if (turn.isConnected && !turn.classList.contains('is-streaming')) self.paintAnswer(turn, bubble, turn.dataset.raw || raw, md, false);
            }, left + 50);
          }
        }
        // A turn that got its end (or its stream again) needs no drawing at the end of the wait.
        if (!waits && turn.__profiWaitTimer) { clearTimeout(turn.__profiWaitTimer); turn.__profiWaitTimer = null; }
        // The same answer with the same windows is not drawn again (block 2, 2026-11-18): a signal of any
        // order came here every 1–3 s and took away what the person was selecting in it.
        const sig = streaming ? null : JSON.stringify([raw, wins, sentQuote, data && data.client, waits]);
        if (sig && painted.get(bubble) === sig) return;
        if (sig) painted.set(bubble, sig); else painted.delete(bubble);
        let i = 0;
        // While it streams only the last part grows: its words take the markdown of a stream and its caret (В7.92). Each
        // words keep their node over the frames: the node holds what of them is already shown (the fade of the new piece).
        const last = streaming ? parts[parts.length - 1] : null;
        // The words keep their nodes on every drawing (03.12.2026, «без скачков»): a reading that changed a window draws
        // no word anew, and the windows that say the same stand (LexDraftBox.windows keeps them).
        const kept = [...bubble.querySelectorAll(':scope > .lex-profi-words')];
        const want = parts.map((p) => {
          if (p.kind === 'text') {
            const words = kept.shift() || make('div', 'lex-profi-words', '');
            const text = p.text.trim();
            if (p === last || words.__profiText !== text || words.__profiLive) md.into(words, text, live(p === last));
            words.__profiText = text;
            words.__profiLive = p === last;
            return words;
          }
          const idx = i++;
          const win = streaming || p.open ? null : wins.find((w) => w.idx === idx) || null;
          // No window yet: the row stands, off, while one is to come — the answer is being written, or it ended here and
          // its tag closed on words (the server makes no window of an open tag or an empty one: Stop in the middle of a
          // draft leaves the draft alone, without a row).
          const wait = !win && (streaming || (waits && !p.open && !!p.text.trim()));
          const q = p.replyTo === '' ? null : p.replyTo ? numbers.get(p.replyTo) : sentQuote;
          return boxNode(p.text, win, boxDeps(), self.boxQuote(p, win), {
            slot: `slot:${answerNo.get(turn)}:${idx}`, wait,
            to: q ? channelOfAnswer(String(q)) : null,
            price: wait && !folder ? priceLine(draftPrice(p)) || null : null,
          });
        });
        // Laid in place (LexDraftBox.place): a window that stands is never taken out to be put back — the field of an Edit
        // open in it keeps its caret and what is being typed while another window of the answer changes (08.12.2026).
        if (want.length !== bubble.children.length || want.some((n, j) => bubble.children[j] !== n)) global.LexDraftBox.place(bubble, want);
      },

      // A call with the client (В7.42, profi_calls.sql): its own card over the whole lane — the recording (`call.audio`,
      // streamed by its link), the line of the sound, the short summary and «Show more» to the detailed one — or a plate
      // for a missed call and a call without a recording (В7.3). Its view rides in the turn ({kind: 'call'}); no
      // transcript is asked for. The one place a call is drawn on the page: the order chat, the chat of a person and of
      // a group. It is the conversation with the client, so the clean view keeps it (lex-profi-msg).
      callNode(t) {
        const M = global.LexMessage;
        const v = ((Array.isArray(t.attachments) ? t.attachments : []).find((a) => a && a.kind === 'call') || {}).call || {};
        const root = make('div', 'wc-turn lex-profi-msg is-call');
        if (t.uid) root.dataset.uid = String(t.uid);
        if (t.authoredAt) root.dataset.at = t.authoredAt;
        const ch = M.CHANNELS[v.channel] ? v.channel : null;
        const who = firstName(data && data.client);
        if (v.kind && v.kind !== 'call') {
          // The call stands at its start, but the plate comes when the call is over: its time says the end.
          const start = Date.parse(v.at || t.authoredAt || '');
          const at = v.seconds > 0 && start ? new Date(start + v.seconds * 1000).toISOString() : (v.at || t.authoredAt);
          root.classList.add('is-notice');
          const name = who || 'the client';
          const text = v.kind === 'missed' ? `Missed call from ${name}`
            : v.kind === 'noanswer' ? `Call to ${name}, no answer`
            : v.kind === 'unrecorded' ? `Call, ${M.callLength(v.seconds)}, not recorded`
            : v.direction === 'out' ? `Call to ${name}` : `Call from ${name}`;
          root.appendChild(M.notice({ channel: ch, text, at }));
          return root;
        }
        root.appendChild(M.call({
          key: String(v.key || t.uid || ''), channel: ch, at: v.at || t.authoredAt, seconds: v.seconds,
          name: who, full: (data && data.client) || '', state: v.state, short: v.short, sections: v.sections,
          audio: v.audio && typeof v.audio === 'object' ? v.audio : null, io: fileIo,
        }));
        return root;
      },

      // The person's own texts on their way to the client, at the end of the chat (outboxNode).
      paintOutbox(host) {
        if (!host) return;
        outboxHost = host;
        host.__profiChat = self;
        // A chat of a folder: what Gennady sent and the database has not sent yet, and what it could not
        // send (until he sends it again or deletes it). A sent one stands in the chat as his message once the
        // database has it.
        if (folder) {
          const M = global.LexMessage;
          // A group: the line under the text names it — «Sending to the group <title> in Telegram…».
          const sendPlace = (s) => {
            const ch = s.channel ? placeName(s.channel) : '';
            if (!data || data.kind !== 'group') return ch;
            return `the group ${data.title || data.client || ''}`.trim() + (ch ? ` in ${ch}` : '');
          };
          // The texts that wait for their time stand here; every other press is a bubble at the end of the feed itself
          // (paintPresses, 03.12.2026): drawn once as its message, it becomes that message where it stands.
          const sends = ((data && data.sends) || []).filter((s) => s && s.state !== 'dropped');
          const items = sends.filter((s) => s.state === 'scheduled').map((s) => outboxNode({
            // Waiting for its time (folder-send with sendAt): the person's own text as the grey card that waits —
            // «Hold to send now» (the same number of the press, without a time), «Edit» (folder_send_text),
            // «Reschedule…» (the same number with the new time) and «Cancel» (its words come back into the field) —
            // the one window, with the door of the chat.
            id: s.id, op: s.op || null, text: s.text || '', state: 'scheduled', sendAt: s.sendAt || null,
            direct: true, outbox: true, to: s.channel || (data && data.replyTo) || null, quoteUid: s.quoteUid || null,
            quote: pendingQuote(s.quoteUid, s.quoteText),
            files: Array.isArray(s.files) ? s.files : null,
          }, boxDeps())).concat(self.laterOfChat().map((w) => outboxNode(w, boxDeps())));
          self.paintPresses(sends, sendPlace);
          // The word to Lex of the branch «who is this» the press put here, until the chat draws it.
          if (whoisWord) items.push(self.whoisWordItem());
          // A closed task chat ends with the agent's last word: no plate «Closed» (Gennady 12.12.2026, the dots as in the
          // Claude app) — its blue dot in the list says it is done and unread.
          // the windows that stand stay where they are (an Edit open in one keeps its field: LexDraftBox.place)
          global.LexDraftBox.place(host, items);
          host.hidden = !items.length;
          return;
        }
        // An order chat (03.12.2026, profi_send_link.sql): the person's own text sent now is a bubble at the end of the feed
        // from the press (paintPresses), and the message `profi_sent` the monitor made of it takes that node by its number
        // (pressNode). A window stands as a press while it is in the outbox, while the message it named is not drawn yet
        // (ten minutes at most), or — a monitor that names none — for two minutes after it went, for the press of this page
        // (its message is then found by its words). What waits for its time or for a hold stays here.
        const presses = pressRows().filter((r) => r.outbox
          || (r.turns.length && !onFeed(r.turns[0]) && recent(r.sentAt, 600000))
          || (!r.turns.length && r.state === 'sent' && twinOf(r.op) && recent(r.sentAt, 120000)));
        const pressIds = new Set(pressRows().map((r) => r.id));
        const wins = ((data && data.windows) || []).filter((w) => w.outbox && !pressIds.has(w.id));
        self.paintPresses(presses, (s) => (s && s.channel ? placeName(s.channel) : ''));
        const nodes = wins.concat(self.laterOfChat()).map((w) => outboxNode(w, boxDeps()));
        // The bot's short message while Gennady is busy (busyNode) comes last: it is the newest.
        const busy = data && data.busy && typeof data.busy === 'object' ? data.busy : null;
        if (busy) {
          nodes.push(busyNode(busy, { rpc: deps.rpc, order: deps.order, refresh: deps.reload, client: boxDeps().client,
            // The box Edit made is a model's box: the clean view would hide it, so the chat shows the discussion.
            edited: () => self.setClean(false) }));
        }
        // The windows that say the same are the same nodes (LexDraftBox.windows): they are not taken out and put back.
        if (nodes.length !== host.children.length || nodes.some((n, j) => host.children[j] !== n)) global.LexDraftBox.place(host, nodes);
        host.hidden = !nodes.length;
      },

      // Does the field of this chat take text (LexComposerBox.hint, .locked). An order chat and the chat of a person or a
      // group in a folder do (a tap goes to Lex, a hold to the client, the person or the group — the rule of sendMenu
      // below). A chat in no folder and a chat for reading only do not.
      addressee() {
        // A task chat of an agent: no Send to a person (the server says send: false), but the field is open — its words
        // go to the agent as a turn of the model.
        if (folder && data && !data.send && data.kind !== 'agent') return { to: 'closed' };
        return { to: 'order' };
      },

      // Holding the arrow of the field (wc-composer.js): the text to the client at once, without
      // the model, or at a time. Both go to the server as the person's own box (profi_send_text);
      // where it goes is the server's rule, the same as for Send of a box. run → true once the
      // server took the text (the field is cleared then). The composer draws it with
      // LexSendLater.menu: a grey line on top, the mark of the place by the first item.
      // The address of a chat the agent «Кто это» attached without a «yes» (В7.54, the mark `whois.attached` of the chat):
      // while it stands, the menu of the arrow names where the text goes — «Telegram @ник» — not only the messenger.
      attachedAddress(place) {
        const list = data && data.whois && Array.isArray(data.whois.attached) ? data.whois.attached : [];
        const name = place ? String(placeName(place) || '').toLowerCase() : '';
        const hit = list.find((a) => a && a.address && (a.channel ? a.channel === place
          : name && String(a.address).toLowerCase().startsWith(name)));
        return hit ? String(hit.address) : '';
      },

      sendMenu(text, opts) {
        // opts.filesAlone — the field has files and no words (wc-composer.js): only a chat of the folders sends them so,
        // as a message without a caption (Gennady 02.12.2026); opts.what names what goes («Photo», the file's name).
        const alone = !String(text || '').trim() && !!(opts && opts.filesAlone) && !!folder;
        if (!data || !data.chatKey || (!String(text || '').trim() && !alone)) return null;
        // The line of a reply over the field (В7.26): the text goes as the answer to that message, and
        // the line leaves with it. Without a line the call is as it was. opts.plain — the text of a message
        // already in the chat (sendNow): the line over the field is not its business, no quote.
        const quoteUid = !(opts && opts.plain) && typeof deps.replyQuote === 'function' ? deps.replyQuote() : null;
        // With the line «Reply to Lex» over the field its words go to the agent and nowhere else: no way to send them to
        // the person. With no line the held arrow has its ways, whatever waits: a press is to the agent, a hold to the person.
        if (quoteUid && WHOIS_UID.test(quoteUid)) return null;
        const piece = quoteUid && typeof deps.replyPiece === 'function' ? deps.replyPiece() : null;
        // A chat of a folder: the text goes to the person without the assistant, where he wrote last, or to the
        // messenger of the message it answers — now, or at a time (folder-send with sendAt: the row waits in Lex and
        // leaves by itself; where it goes is decided when it leaves). Into a group: the head and the item name it, for
        // every member of it reads the text.
        if (folder) {
          if (typeof deps.sendText !== 'function' || !data.send) return null;
          const where = (quoteUid && data.channels && data.channels[quoteUid]) || data.replyTo || null;
          const sign = where && global.LexMessage ? global.LexMessage.channel(where) : null;
          // «Schedule…» — the same text at a time, where the door of the chat has one for the text (LexChatProfile.laterOf).
          // The files of the field come with the press (wc-composer.js: run(text, { files }), the door carries them —
          // LexChatProfile.filesOf) and go with the words, now or at the time.
          const filesOf = (extra) => (extra && Array.isArray(extra.files) && extra.files.length ? extra.files : null);
          const later = door().later ? [{
            label: 'Schedule…',
            icon: 'clock',
            run: async (_t, extra) => {
              const at = await global.LexSendLater.pick({ text: text || (opts && opts.what) || '', client: data.client || data.title || null });
              return at ? deps.sendText(text, quoteUid, { piece, at, files: filesOf(extra), field: (extra && extra.field) || null }) : false;
            },
          }] : [];
          if (data.kind === 'group') {
            return {
              group: true,
              head: `To the group ${data.title || data.client || ''}`.trim() + ': everyone in it will read this',
              items: [{ label: `Send to the ${where ? placeName(where) + ' ' : ''}group now`, icon: sign || 'send',
                now: true, run: (_t, extra) => deps.sendText(text, quoteUid, { piece, files: filesOf(extra), pending: (extra && extra.pending) || null, began: extra && extra.began }) }].concat(later),
            };
          }
          const at = self.attachedAddress(where);
          return {
            head: `To ${data.client || data.title || 'the person'}, without Lex`,
            items: [{ label: `Send to ${at || (where ? placeName(where) : 'the person')} now`, icon: sign || 'send',
              now: true, run: (_t, extra) => deps.sendText(text, quoteUid, { piece, files: filesOf(extra), pending: (extra && extra.pending) || null, began: extra && extra.began }) }].concat(later),
          };
        }
        // The person's own text goes by the door of the chat (profi_send_text), as its boxes do; a refusal or no
        // answer leaves the field as it is and says why.
        // Now (03.12.2026, as a chat of the folders — wc-app.js sendToFolderNow): the text is its bubble at the end of the
        // feed at once, with the number of its press (the window's turn 'profi:direct:<op>', the message's send_op), and
        // leaves the field at once; the server is waited for by the bubble. No answer — the same number again (the server
        // keeps one window per number); a refusal — the bubble says why, Retry by a hold, Edit, Delete.
        // field — the pictures and files of the field as they stood (wc-composer.js: they went nowhere, the head said so):
        // held off the field until the server took the text, then dropped; a refusal gives them back with the words (Edit).
        const fieldDone = (field) => { if (field && typeof deps.fieldDone === 'function') deps.fieldDone(field); };
        // began — when he began to write it (wc-composer.js, fieldBegan): an answer of Lex that ended since stays in sight.
        const sendNow = (field, began) => {
          const op = opKey(newOpId());   // any number of the one rule (op_id_one_rule.sql: lex_op_id_ok, _shared/op-id.ts)
          const local = self.localSend({ op, text, quoteUid: quoteUid || null, quoteText: (piece && piece.text) || null, piece: piece || null, field: field || null, began });
          if (quoteUid && typeof deps.replyDone === 'function') deps.replyDone();
          if (global.WcThread && typeof global.WcThread.scrollToEnd === 'function') global.WcThread.scrollToEnd();
          if (typeof deps.sent === 'function') deps.sent(text);
          const failed = (note, refused) => self.localSet(local, {
            state: 'failed', note, refused: !!refused,
            onRetry: () => { self.localSet(local, { state: 'queued' }); return go(); },
            onEdit: () => {
              if (typeof deps.putBack === 'function' && !deps.putBack(text)) return;
              self.localDrop(local);
              if (field && typeof deps.fieldBack === 'function') deps.fieldBack(field);
            },
            onDelete: () => { self.localDrop(local); fieldDone(field); },
          });
          const go = async () => {
            let r = null;
            try {
              r = await door().direct(text, { op: local.op, quote: quoteUid, piece, began });
            } catch (e) {
              failed((e && e.message) || 'Try again.');
              return false;
            }
            if (r && r.ok === false) { failed(r.text || 'Try again.', true); return false; }
            self.localSet(local, { state: 'taken' });
            fieldDone(field);
            field = null;
            deps.reload();
            return true;
          };
          go();
          return 'held';
        };
        const send = async (at, field, began) => {
          if (!at && typeof self.localSend === 'function') return sendNow(field, began);
          // At a time (03.12.2026): the window of the scheduled text stands at the press, the field is cleared at once.
          if (at) {
            self.laterPress({ text, at, quoteUid, piece, field, taken: () => fieldDone(field),
              call: (op) => door().direct(text, { op, quote: quoteUid, piece, at }) });
            return 'held';
          }
          let r = null;
          try {
            r = await door().direct(text, { quote: quoteUid, piece, at });
          } catch (e) {
            if (deps.notify) deps.notify('Not sent. ' + ((e && e.message) || ''));
            return false;
          }
          deps.reload();
          if (r && r.ok === false) {
            if (deps.notify) deps.notify(`Not sent. ${r.text || ''}`.trim());
            return false;
          }
          if (quoteUid && typeof deps.replyDone === 'function') deps.replyDone();
          // The window shows the text in the line of the chat at once and the other tiles of the chat read it (its echo
          // reads nothing, 02.12.2026); a text at a time is no line yet — only the tiles read it.
          if (typeof deps.sent === 'function') deps.sent(at ? null : text);
          return true;
        };
        // A reply goes to the channel of the message it answers (profi_message_looks.sql); without a line of
        // a reply — where the client wrote last.
        const place = quoteUid ? ((data.channels && data.channels[quoteUid]) || 'profi') : (data.replyTo || null);
        const mark = global.LexMessage && global.LexMessage.channel(place || 'profi');
        return {
          head: `To ${data.client || 'the client'}, without Lex`,
          // «Schedule…» — where the door of the chat has a time for the text (an order chat: profi_send_text with p_at).
          items: [
            { label: `Send to ${self.attachedAddress(place) || placeName(place)} now`, icon: mark || 'send', run: (_t, extra) => send(null, extra && extra.field, extra && extra.began) },
          ].concat(door().later ? [{
            label: 'Schedule…',
            icon: 'clock',
            run: async (_t, extra) => {
              const at = await global.LexSendLater.pick({ text, client: data.client });
              return at ? send(at, extra && extra.field) : false;
            },
          }] : []),
        };
      },

      // «Send now» in the menu of one's own word to Lex (19.11.2026): the text of that message goes to the client
      // or the person as it stands, at once, without the model — the first item of sendMenu, with no quote. null
      // — this chat sends to nobody (for reading only, in no folder) or the message has no words.
      sendNow(text) {
        if (!self.offersItem('sendNow')) return null;   // the profile of the chat: a person, a group, an order chat
        const menu = self.sendMenu(text, { plain: true });
        return menu && menu.items && menu.items[0] ? menu.items[0] : null;
      },

      // The profile of this chat (lex-chat-profile.js): what the server said with it, else the table's row by its key
      // and the kind of its folder. null — the table did not load: nothing of a channel is offered.
      // The door of this chat (LexDraftBox.door): where its boxes and its held arrow send to the person.
      door() { return door(); },

      // The name of this chat, as its row in the list (chatName).
      name() { return chatName(data, folder); },

      profile() {
        const P = Profiles();
        return P && data ? P.profileOf(data.chatKey, data) : null;
      },
      // Does the profile of this chat offer this item of the menu of a message (reply, edit, react, sendNow)? No table
      // or no chat — no.
      offersItem(item) {
        const profile = self.profile();
        return !!profile && Profiles().offers(profile, item);
      },

      // «Edit» of a message that went to a person (19.11.2026): Gennady's own text, in a chat whose profile offers Edit,
      // by a channel that has it (in the window of that channel), not a photo, a voice message, a
      // file or a sticker, not deleted, in a chat that has the person behind it. The chat draws the menu from this each
      // time it opens (the window closes while the chat stands).
      canEditSent(t) { return self.editState(t) === 'ok'; },
      // The same, with the reason: 'ok' — it may be edited now; 'late' — everything lets it but the window of its
      // messenger, which is over (the menu shows Edit grey with the term, 29.11.2026); null — no Edit here at all.
      editState(t) {
        if (!data || typeof deps.edit !== 'function' || typeof deps.editText !== 'function') return null;
        const uid = String((t && t.uid) || '');
        const profile = self.profile();
        if (!profile || !Profiles().offers(profile, 'edit')) return null;
        const edit = Profiles().editOf(uid, profile.channels);
        if (!edit) return null;
        if (t.origin !== 'profi_sent' && t.origin !== 'folder_out') return null;
        if (folder && !data.send) return null;
        const look = lookOf(uid);
        if (look.deletedAt || look.sticker) return null;
        if (storedFilesOf(t.attachments).length || photosOf(t.attachments).length) return null;
        if (!wordsOf(t).trim()) return null;
        const sentAt = Date.parse(t.authoredAt || '');
        if (!Number.isFinite(sentAt)) return null;
        return edit.windowS != null && Date.now() - sentAt >= edit.windowS * 1000 ? 'late' : 'ok';
      },
      // The term of the window of Edit of this message's messenger, for the grey item: «WhatsApp: 15 min», «Telegram:
      // 48 h», «Max: 7 days» — from the profile of the channel (LexChatProfile CHANNELS.edit.windowS).
      editWindowNote(t) {
        const P = Profiles();
        const profile = self.profile();
        const edit = P ? P.editOf(String((t && t.uid) || ''), profile && profile.channels) : null;
        return edit ? self.termNote(t, edit.windowS) : '';
      },
      // A term of the messenger of this message in words: «WhatsApp: 15 min»; none — nothing.
      termNote(t, windowS) {
        if (windowS == null) return '';
        const name = self.placeOf(String((t && t.uid) || ''));
        const s = Number(windowS) || 0;
        const term = s < 3600 ? `${Math.round(s / 60)} min` : s <= 48 * 3600 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} days`;
        return name ? `${name}: ${term}` : term;
      },
      // The name of the messenger of a message: «WhatsApp».
      placeOf(uid) {
        const P = Profiles();
        const profile = self.profile();
        const ch = P ? P.channelOfUid(uid, profile && profile.channels) : '';
        const C = global.LexMessage && global.LexMessage.CHANNELS;
        return (C && C[ch] && C[ch].name) || ch;
      },

      // Edit begins: the words of the message go into the field and the line over it says what is being edited; the
      // arrow of the field edits the message at the person (deps.edit → the page, wc-app.js).
      editSent(t) {
        const uid = String((t && t.uid) || '');
        if (!uid || typeof deps.edit !== 'function') return;
        deps.edit({ uid, head: 'Edit message', text: wordsOf(t) });
      },

      // The edit goes to the server (the edge function message-edit) with the number of its press: → { state: 'edited' |
      // 'waiting' | 'stand' }; the words of a refusal («too late», «not a text») are the error.
      editText(uid, text, op) {
        if (typeof deps.editText !== 'function') return Promise.reject(new Error('This chat does not edit messages.'));
        return deps.editText(uid, text, op);
      },

      // The press of the arrow of an edit (03.12.2026, «всё сразу по нажатию»): the bubble has the new words at once, «edited»
      // and the clock of «on its way», and keeps them through every drawing until a reading brings the edit (pressMine,
      // settleEdit). → { back() }: the server refused or edited nothing — the bubble has its words again (unless a later
      // press of the same message has taken its place).
      editNow(uid, text) {
        uid = String(uid || '');
        const had = editLive(uid);
        const t = drawn.get(uid);
        const l = data && data.looks ? data.looks[uid] : null;
        const mark = { text: String(text || ''), at: new Date().toISOString(), t0: Date.now(), was: had ? had.was : t ? wordsOf(t) : '',
          edits: had ? had.edits : l && Array.isArray(l.edits) ? l.edits.length : 0 };
        putMine(uid, 'edit', mark);
        redraw(uid);
        return {
          back() {
            if (mineOf(uid, 'edit') !== mark) return;
            putMine(uid, 'edit', had);
            redraw(uid);
          },
        };
      },
      // Is an edit of this message on its way (its words stand in the bubble).
      editGoing(uid) { return !!editLive(String(uid || '')); },

      // Delete of my message that went (Gennady, 15.12.2026; the iPhone: DeleteSent.swift): my own message (folder_out,
      // and profi_sent of the chat of an order, which goes by Telegram as often as by Profi.ru — never the person's,
      // never another member's of a group), in a chat whose profile offers it, by a channel that has it and that the
      // server opened in this chat (`deletes` of folder_item and profi_item: live, or a test chat while its executor is in
      // its test mode), not deleted, in a chat that is not for reading only. 'ok' — it may be deleted now; 'late' —
      // everything lets it but the term of its messenger, which is over; null — no Delete here at all.
      deleteState(t) {
        if (!data || typeof deps.deleteSent !== 'function' || (folder && !data.send)) return null;
        const uid = String((t && t.uid) || '');
        if (!uid || (t.origin !== 'folder_out' && t.origin !== 'profi_sent') || lookOf(uid).deletedAt) return null;
        const profile = self.profile();
        if (!profile || !Profiles().offers(profile, 'delete') || !Profiles().deletableUid(uid, profile.channels)) return null;
        const open = self.deleteOpen(uid);
        if (!open) return null;
        const s = Number(open.windowS);
        const at = Date.parse(t.authoredAt || '');
        return !(s > 0) || !Number.isFinite(at) || Date.now() - at < s * 1000 ? 'ok' : 'late';
      },
      // What the server opened for the channel of this message in this chat: { windowS } or null.
      deleteOpen(uid) {
        const profile = self.profile();
        const ch = Profiles().channelOfUid(uid, profile && profile.channels);
        const open = data && data.deletes && typeof data.deletes === 'object' ? data.deletes[ch] : null;
        return open && typeof open === 'object' ? open : null;
      },
      // The term for the grey item: «WhatsApp: 48 h», «Max: 7 days».
      deleteWindowNote(t) {
        const open = self.deleteOpen(String((t && t.uid) || ''));
        return open ? self.termNote(t, open.windowS) : '';
      },

      // «Delete» pressed: the question of the messengers first («Delete for everyone?»), then the bubble is marked deleted
      // at once and the server deletes it for everyone (deps.deleteSent → the edge function message-delete). Refused — the
      // mark goes and the reason is said; a stand — the mark goes, nothing was deleted; else the chat is read again.
      // An album is one bubble and several messages of the messenger: all its parts are deleted, the first one last — it is
      // the one the bubble is drawn from, so a part that did not go leaves the bubble as it was, with Delete in its menu.
      async deleteSent(t) {
        const uid = String((t && t.uid) || '');
        if (!uid || self.deleteState(t) !== 'ok') return null;
        const place = self.placeOf(uid);
        const who = data && data.kind === 'group' ? 'The members of the group' : (data && data.client) || 'The person';
        const ui = global.WcUI;
        if (ui && typeof ui.confirm === 'function') {
          const yes = await ui.confirm('Delete for everyone?',
            `${who} will no longer see it${place ? ` in ${place}` : ''}. In Lex it stays, marked deleted.`,
            { okText: 'Delete for everyone', danger: true });
          if (!yes) return null;
        }
        const mark = { at: new Date().toISOString(), t0: Date.now() };
        putMine(uid, 'gone', mark);
        redraw(uid);
        const back = (why) => {
          if (mineOf(uid, 'gone') === mark) { putMine(uid, 'gone', null); redraw(uid); }
          if (why && deps.notify) deps.notify(why);
        };
        const again = () => { if (typeof self.reload === 'function') self.reload(); else if (deps.reload) deps.reload(); };
        const chatKey = data.chatKey || deps.chatKey || '';
        const rest = (Array.isArray(t.albumParts) ? t.albumParts : []).map((p) => String(p.uid))
          .filter((u) => u !== uid && !lookOf(u).deletedAt);
        try {
          await Promise.all(rest.map((u) => deps.deleteSent(u, chatKey)));
          const out = await deps.deleteSent(uid, chatKey);
          if (out && out.state === 'stand') back('This is a stand: nothing was deleted.'); else again();
          return out;
        } catch (err) {
          back(`Not deleted. ${(err && err.message) || ''}`.trim());
          if (rest.length) again();
          return null;
        }
      },

      // The reaction on a message at a person (24.11.2026): in a chat whose profile offers it — of a person, of a group,
      // of an order —, by a channel that has it, a message of a person or Gennady's own that has gone, not deleted (a sticker
      // may be reacted to). Not on a message that has not gone yet (it has no uid of a messenger).
      canReact(t) {
        if (!data || typeof deps.react !== 'function') return false;
        const uid = String((t && t.uid) || '');
        const profile = self.profile();
        if (!profile || !Profiles().offers(profile, 'react') || !Profiles().reactableUid(uid, profile.channels)) return false;
        if (!['profi_sent', 'folder_out', 'profi_client', 'folder_in'].includes(t.origin)) return false;
        if (folder && !data.send) return false;
        return !lookOf(uid).deletedAt;
      },

      // What the bar of reactions in the menu needs (LexMessage.reactBar): the channel and its own list of emoji (null —
      // the common set), the emoji I have put on this message (the screen's, with the one the press has just put) and what
      // a press does.
      reactSpec(t) {
        const uid = String((t && t.uid) || '');
        const profile = self.profile();
        const channel = Profiles() ? Profiles().channelOfUid(uid, profile && profile.channels) : '';
        const mine = (lookOf(uid).reactions || []).find((r) => r && r.who === 'me');
        const rule = Profiles() ? Profiles().reactOf(uid, profile && profile.channels) : null;
        return { channel, emoji: (rule && rule.emoji) || null, mine: mine ? mine.emoji : null, pick: (emoji) => self.react(uid, emoji) };
      },

      // A press on an emoji of the bar (or on my pill): the message shows it at once, the server sends it (the edge
      // function message-react); '' takes it off. The server says { status: 'reacted' | 'removed' | 'waiting' | 'stand' }:
      // the first three keep the mark until the reading brings the reaction (waiting — the pill stands with its mark), a
      // stand sent nothing. A refusal (422, 502) puts the screen back and says why.
      react(uid, emoji) {
        if (!uid || typeof deps.react !== 'function') return Promise.resolve(null);
        const had = mineOf(uid, 'react');
        const back = () => {
          if (mineOf(uid, 'react') !== mark) return;
          putMine(uid, 'react', had);
          redraw(uid);
        };
        const mark = { emoji: emoji || null, at: new Date().toISOString() };
        putMine(uid, 'react', mark);
        redraw(uid);
        return Promise.resolve(deps.react(uid, emoji || '')).then((out) => {
          if (out && out.status === 'stand') { back(); if (deps.notify) deps.notify('This is a stand: nothing was reacted.'); return out; }
          if (typeof self.reload === 'function') self.reload();
          return out;
        }, (err) => {
          back();
          if (deps.notify) deps.notify('Not reacted. ' + ((err && err.message) || ''));
          return null;
        });
      },

      // The talk with Lex off the screen (docs/spec/21-chat-canvas.md, «Разговор с моделью в чате человека»). Every run of the
      // talk — what is not the conversation with the person (the side of the turn, data-talk) and not a word Lex did not take
      // (lex-unsent: it stays with why) nor the answer being written — belongs to the next message after it that went to the person; the runs with only
      // messages of the person between them, to one. Off the screen is what the server keeps off (hiddenDiscussion: before
      // the last message that went, a late one left out) with that message drawn; after «hide all» (clean) — all of it, the
      // tail too. The sign is the mark in the line of the time of that message, of the tail — of the last message of the
      // conversation that has such a line; no such message — the button in the bar alone. A press on a mark shows its talk
      // where it was said (toggleTalk). The model still reads it all. The marks of Profi follow the server with it: what
      // the client has read turns blue.
      paintHidden(thread) {
        self.dress(thread);
        lane = thread;
        const M = global.LexMessage;
        const on = cleanable();
        const hidden = new Set((on && data && data.hiddenDiscussion) || []);
        // A word Lex did not take (wc-thread.js paintUnsent) is kept on the screen: lex-profi-keep.
        for (const t of thread.querySelectorAll(':scope > .wc-turn')) t.classList.toggle('lex-profi-keep', t.classList.contains('lex-unsent'));
        // The side of a message is the server's (data-talk of the turn, wc-thread.js renderTurns: lex_turn_talk, one rule
        // with the iPhone); a node drawn without a turn behind it (the stage of an agent, a plate) is the conversation.
        const isTalk = (n) => (n.dataset.talk === '1' || n.dataset.talk === '0' ? n.dataset.talk === '1'
          : !n.classList.contains('lex-profi-msg'));
        // The bubble of a press is what went to the person from the press on (03.12.2026): the talk before it is its talk.
        const said = (n, what) => !!(n.dataset.uid || n.dataset.press) && n.classList.contains('lex-profi-msg') && n.classList.contains(what)
          && !n.classList.contains('is-whois') && !n.classList.contains('is-pending') && !!M.stampOf(n);
        const keyOf = (n) => n.dataset.uid || n.dataset.press || '';
        // A turn the server says stood before a message that the feed shows over it (`view.before`: the messenger's time is a
        // whole second, the answer and the Send after it may share it) belongs to that message.
        const before = (on && data && data.view && data.view.before) || {};
        const told = new Map();
        const groups = [];
        let run = [];
        let last = null;
        for (const n of on ? thread.children : []) {
          if (n.hidden || !n.classList.contains('wc-turn') || n.classList.contains('lex-profi-keep') || n.classList.contains('is-streaming')) continue;
          if (isTalk(n)) {
            const to = n.dataset.uid && Object.prototype.hasOwnProperty.call(before, n.dataset.uid) ? before[n.dataset.uid] : null;
            if (to) { if (!told.has(to)) told.set(to, []); told.get(to).push(n); } else run.push(n);
            continue;
          }
          const sent = said(n, 'is-sent');
          if (sent || said(n, 'is-client')) last = n;
          if (sent && run.length) { groups.push({ nodes: run, at: n, tail: false }); run = []; }
        }
        for (const [uid, nodes] of told) {
          const n = [...thread.querySelectorAll(':scope > .lex-profi-msg[data-uid]')].find((x) => x.dataset.uid === uid && said(x, 'is-sent'));
          const g = n && groups.find((x) => x.at === n);
          if (g) g.nodes.push(...nodes);
          else if (n) groups.push({ nodes, at: n, tail: false });
          else run.push(...nodes);
        }
        if (run.length) groups.push({ nodes: run, at: last, tail: true });
        // A word to Lex written here after «hide all» and its answer are seen; what was hidden stays hidden.
        const said0 = fresh().uids;
        const off = new Set();
        const next = new Map();
        placeOf = new Map();
        let seen = 0;
        for (const g of groups) {
          const key = g.at ? keyOf(g.at) : '';
          const away = g.nodes.filter((n) => (clean && !said0.has(n.dataset.uid)) || (!g.tail && !!n.dataset.uid && hidden.has(n.dataset.uid)));
          const shown = all || (g.tail ? open.has('tail') : open.has(key));
          for (const n of g.nodes) placeOf.set(n, { key, tail: g.tail });
          if (!shown) for (const n of away) off.add(n);
          seen += shown ? g.nodes.length : g.nodes.length - away.length;
          if (!away.length || !key) continue;
          const m = next.get(key) || { count: 0, open: true, tail: false, node: g.at };
          m.count += away.length;
          m.open = m.open && shown;
          m.tail = m.tail || g.tail;
          next.set(key, m);
        }
        marks = next;
        for (const n of thread.children) {
          if (n.classList.contains('wc-turn')) n.classList.toggle('lex-profi-hidden', off.has(n));
        }
        // A row of a voice talk and the line of a day with nothing on the screen under them go with the talk.
        let row = null;
        let day = null;
        for (const n of thread.children) {
          if (n.classList.contains('lex-msg-day')) {
            if (day) day.classList.add('lex-profi-hidden');
            day = n;
            continue;
          }
          if (n.classList.contains('wc-vtalk-row')) { row = n; continue; }
          if (n.classList.contains('wc-vcard-lost')) {
            const p = n.previousElementSibling;
            n.classList.toggle('lex-profi-hidden', !!p && p.classList.contains('lex-profi-hidden'));
            continue;
          }
          if (!n.classList.contains('wc-turn') || n.hidden) continue;
          const gone = n.classList.contains('lex-profi-hidden');
          if (row) {
            row.classList.toggle('lex-profi-hidden', gone);
            row = null;
          }
          if (!gone && day) { day.classList.remove('lex-profi-hidden'); day = null; }
        }
        if (day) day.classList.toggle('lex-profi-hidden', off.size > 0);
        // A message whose look the fresh reading says otherwise — a reaction, an edit, a deletion, the
        // client read it — is drawn again in its place (the ticks turn blue so too).
        for (const n of thread.querySelectorAll(':scope > .lex-profi-msg[data-uid]')) {
          const t = drawn.get(n.dataset.uid);
          if (!t) continue;
          if (n.dataset.look !== sigOf(n.dataset.uid)) again(n, self.messageNode(t));
        }
        for (const [key, m] of marks) m.onClick = (b) => toggleTalk(key, b.closest('.wc-turn'));
        for (const n of thread.querySelectorAll(':scope > .lex-profi-msg[data-uid], :scope > .lex-profi-msg.lex-press')) M.setTalkMark(n, marks.get(keyOf(n)) || null);
        const was = hides;
        hides = on && !all && !seen;
        if (hides !== was && deps.onClean) deps.onClean(self.clean);
      },
      // A message of the talk the search, a link or a quote leads to: its talk is shown (this screen's alone).
      reveal(node) {
        const p = placeOf.get(node);
        if (!p || !node.classList.contains('lex-profi-hidden')) return;
        open.add(p.tail ? 'tail' : p.key);
        repaint();
      },

      // The bar over the chat: the client's photo or letter (В7.12), the name of the chat as in the list and the channel, and on the right the
      // button of the clean view (2026-11-14): pressed, only the conversation with the client
      // stays on the screen — the card of the order, the client's messages, what went to him and
      // the notices of Profi. The order on the site of Profi is the title of the card now.
      bar() {
        const M = global.LexMessage;
        const person = make('div', 'lex-profi-person', '');
        // The button of the talk with Lex: some of it on the screen — a press hides all, the tail too (kept on the
        // server); none — it shows all (this screen's, until the chat is left or a message goes).
        const cleanButton = () => {
          const link = make('button', 'wc-icon-btn lex-profi-clean', '');
          link.type = 'button';
          const paint = () => {
            const off = self.hides;
            link.classList.toggle('is-on', off);
            link.setAttribute('aria-pressed', off ? 'true' : 'false');
            link.title = off ? 'Show the discussion with Lex' : 'Hide the discussion with Lex';
            link.setAttribute('aria-label', link.title);
            const paths = [['path', { d: 'M11 3l1.9 5.1L18 10l-5.1 1.9L11 17l-1.9-5.1L4 10l5.1-1.9z' }],
              ['path', { d: 'M19 14l.8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8z' }]];
            if (off) paths.push(['path', { d: 'M3 3l18 18' }]);
            link.replaceChildren(strokeIcon(paths, 20));
          };
          paint();
          link.addEventListener('click', () => { self.toggleAll(); paint(); });
          return link;
        };
        // A chat of a folder: the person (his photo, folder_photos.sql) or the group, and the messenger he
        // wrote by last (a group: its own); the clean view (the talk with the assistant) and the card for both (the
        // profile says `card: 'person'`; personOpen).
        // A task chat of an agent (board AgChat, 22.11.2026): the face of the agent 40 (В7.56), the title of the chat, under it
        // «<the agent> · Agent is working | Waiting for you» («Waiting for you» in yellow); a closed chat — the agent's name
        // alone (Gennady 12.12.2026: no «Closed»); a press opens the passport of the agent (deps.agentPassport); no clean view.
        if (folder && agent() && global.LexSection && global.LexSection.agentFace) {
          const ag = (data && data.agent) || {};
          const name = self.name();
          const STATE = { waiting: 'Waiting for you', working: 'Agent is working' };
          const words = make('div', 'lex-profi-person-words', '');
          const line = make('div', 'lex-profi-person-channel', '');
          line.appendChild(document.createTextNode(ag.name || ag.key || ''));
          // a closed chat and the empty one of «New chat» say nothing after the name; a state the page does not know — working
          const st = data && data.chatKey && ag.state !== 'closed' && ag.state !== 'new' ? STATE[ag.state] || STATE.working : '';
          if (st) line.append(' · ', make('span', ag.state === 'waiting' ? 'lex-profi-agent-wait' : '', st));
          words.append(make('div', 'lex-profi-person-name', name), line);
          person.append(global.LexSection.agentFace(ag.key || '', { size: 40 }), words);
          // The window's own chat: the passport right of the chat (deps.whoScreen); else the section Agents at it.
          const here = ag.key && typeof deps.whoScreen === 'function' ? deps.whoScreen() : null;
          const open = here || (ag.key && typeof deps.agentPassport === 'function' ? () => deps.agentPassport(ag.key) : null);
          return { person, link: null, open, who: ag.name || name, brief: null };
        }
        if (folder) {
          // The name of the chat («Евгений | настройка Claude», folder_chat_title.sql); the card has the person's own (`client`).
          const name = self.name();
          const where = data && data.replyTo && M.CHANNELS[data.replyTo] ? M.CHANNELS[data.replyTo].name : '';
          const line = agent() ? ((data.agent && data.agent.name) || '')
            : data && data.kind === 'group' ? (where ? `Group · ${where}` : 'Group') : where;
          const words = make('div', 'lex-profi-person-words', '');
          words.append(make('div', 'lex-profi-person-name', name), make('div', 'lex-profi-person-channel', line));
          person.append(M.avatar(name, { photo: data && data.photo, io: fileIo }), words);
          // «Who is this» (В7.52): the words the entry of the database brought (folder_open `brief`); a press opens the
          // card, as the name. A server that does not know the card of a chat of the folders yet (before
          // person_card_folder.sql) refuses: the card shows what the chat itself knows, with nothing to press (`bare`).
          const open = self.personOpen((data && data.client) || name, { name: (data && data.client) || name, photo: (data && data.photo) || null, who: line || null });
          return { person, link: data && (data.kind === 'person' || data.kind === 'group') ? cleanButton() : null, open, who: name,
            brief: M.brief(data && data.brief, { onOpen: open }) };
        }
        const who = (data && data.client) || 'Client';
        const words = make('div', 'lex-profi-person-words', '');
        words.append(make('div', 'lex-profi-person-name', self.name()), make('div', 'lex-profi-person-channel', M.CHANNELS[CHANNEL].name));
        person.append(M.avatar(who, { photo: data && data.photo, io: fileIo }), words);
        // The photo and the name are one button of the window: it opens the card of the person
        // (lex-person.js, В7.41). null — the window gives no door of the card.
        const open = self.personOpen(who, null);
        // «Who is this» (В7.52): the words kept on the order (profi_open `brief`); a press opens the card, as the name.
        return { person, link: cleanButton(), open, who, brief: M.brief(data && data.brief, { onOpen: open }) };
      },

      // What a press on the head opens: the card of the person (lex-person.js, В7.41) where the profile of the chat says
      // `card: 'person'` — an order chat, a person or a group of the folders — and the window gives the door of the card; else null.
      // bare — what the card shows when the server refuses it (a chat of the folders); null — its words of the refusal.
      personOpen(name, bare) {
        const profile = self.profile();
        // The window's own chat (deps.whoScreen, wc-app.js): the card of the person, the client or the group right of
        // the chat, the same screen as in a tile of the board. A frame of a tile has none: the sheet of the card.
        const here = profile && profile.card === 'person' && data && data.chatKey && typeof deps.whoScreen === 'function' ? deps.whoScreen() : null;
        if (here) return here;
        if (!profile || profile.card !== 'person' || !global.LexPerson || !deps.person || !data || !data.chatKey) return null;
        const key = data.chatKey;
        return () => global.LexPerson.open({ chatKey: key, name, call: deps.person, kept: deps.personKept, changed: deps.personChanged, onGone: deps.onPersonGone, io: fileIo, bare });
      },

      // «Who is this» of an order chat comes with the card of the person (the server asks the database and keeps
      // the words on the order, chat_brief.sql): the chat asks the card once it is open, and when the words are
      // not the ones on the screen, reads the order again — they come with it and the device keeps them
      // (profi_item, lex-reads.js), so the next opening has them at once. A chat of a folder gets its words
      // with its entry. A card that did not come changes nothing.
      async askBrief() {
        if (folder || !deps.person || !data || !data.chatKey) return;
        const key = data.chatKey;
        let card = null;
        try {
          card = (await deps.person({ op: 'card', chatKey: key })).card;
        } catch (e) {
          console.warn('[profi] who is this:', e && e.message);
          return;
        }
        if (!card || !data || data.chatKey !== key) return;
        const words = (card.brief && card.brief.text) || null;
        if (words !== (data.brief || null) && deps.reload) deps.reload();
      },

      // The view of the talk with Lex: only the screen — the model reads the whole chat — kept on the server for the chat,
      // so another device and the next opening show the same. A task chat of an agent has no clean view.
      // clean — «hide all»; hides — none of the talk is on the screen (the button in the bar, the menu of a tile).
      get clean() { return clean && cleanable(); },
      get hides() { return hides; },
      // The clean view has a button (the bar of a window, the head of a tile): a chat of a person, a group or an order —
      // not the task chat of an agent (as bar() gives its `link`).
      get canClean() { return !!data && (folder ? !(agent() && global.LexSection && global.LexSection.agentFace) && (data.kind === 'person' || data.kind === 'group') : true); },
      // The button in the bar and the menu: some of the talk on the screen — hide all of it, the tail too; none — show all.
      toggleAll() {
        if (!self.hides) { self.setClean(true); return; }
        all = true;
        open.clear();
        still(repaint);
        if (deps.onClean) deps.onClean(self.clean);
      },
      newTalk(uids) { for (const uid of uids || []) if (uid) fresh().uids.add(String(uid)); },
      // «Hide all» put on or taken off: the screen at once, the server after it (chat_view_set). A refusal (no network)
      // leaves the view on this screen only.
      setClean(value) {
        const was = clean;
        clean = !!value;
        if (clean) { all = false; open.clear(); fresh().uids.clear(); }
        still(repaint);
        if (deps.onClean) deps.onClean(self.clean);
        if (clean === was) return;
        const key = data && data.chatKey;
        if (!key || !deps.rpc || !cleanable()) return;
        viewWrites += 1;
        Promise.resolve().then(() => deps.rpc('chat_view_set', {
          p_chat_key: key, p_clean: clean, p_shown: null,
        })).then((view) => {
          // The copy this device keeps of the chat says the new view: the next opening shows it at once.
          if (view && typeof view === 'object' && data && data.chatKey === key) {
            data.view = view;
            if (typeof self.keep === 'function') self.keep(data);
          }
        }).catch((e) => console.warn('[profi] the view of the chat is not kept:', e && e.message))
          .finally(() => { viewWrites -= 1; });
      },
    };
    return self;
  }

  // ── the section ─────────────────────────────────────────────────────────────
  // The sections of this window: a press on an order in one is on the screen of the others at once.
  const MATES = global.LexSection.peers ? global.LexSection.peers() : null;
  const cancels = new Map();   // order → { at, view: the monitor's view of the order or null }
  const replied = new Map();   // order → the server's word at the press of Reply yourself

  // ── the commands to the monitor (profi_command → the signal «profi_cmd» → profi_command_result) ──────────────
  // One for the section and for the screens of the Profi agent (wc-agents.js: Auto-send, Working Mac, Monitor; 02.12.2026,
  // variant A of the agent's settings). deps: rpc, signals. → { command(kind, order, args), waitResult(id, waitS),
  // run(kind, args) → the result ({ ok: false, error } — it did not work), status() → what the monitor says of itself
  // (profi_home().status: macs, auto, switching, noMoney, stopped) }.
  function monitorOf(deps) {
    async function command(kind, order, args) {
      return deps.rpc('profi_command', { p_op_id: newOpId(), p_kind: kind, p_order: order || null, p_args: args || {} });
    }
    // The answer of a command comes with the signal «profi_cmd»: one look at once, in case it
    // came before the signal was followed, then a look at every signal of this command and
    // after the channel opens again. waitS (twenty seconds by default) without an answer — one
    // last look, since the channel may have been down, and then the monitor is away.
    function waitResult(id, waitS = COMMAND_WAIT_S) {
      return new Promise((resolve) => {
        let over = false;
        let follower = null;
        const finish = (v) => {
          if (over) return;
          over = true;
          clearTimeout(timer);
          if (follower) follower.stop();
          resolve(v);
        };
        const timer = setTimeout(async () => {
          try {
            const r = await deps.rpc('profi_command_result', { p_id: id });
            if (r && r.done) { finish(r.result || {}); return; }
          } catch (_) { /* the answer below */ }
          finish({ ok: false, error: 'The monitor did not answer. Is the working Mac awake?' });
        }, waitS * 1000);
        const look = async (signal) => {
          if (over || (signal && signal.payload && String(signal.payload.id) !== String(id))) return;
          const r = await deps.rpc('profi_command_result', { p_id: id });
          if (r && r.done) finish(r.result || {});
        };
        if (deps.signals) follower = deps.signals.follow(['profi_cmd'], look);
        if (follower) follower.now(); else look(null).catch(() => { /* asked once more at the end of the wait, above */ });
      });
    }
    async function run(kind, args) {
      try {
        const r = await command(kind, null, args);
        return await waitResult(r.id);
      } catch (e) {
        return { ok: false, error: (e && e.message) || 'The command did not go.' };
      }
    }
    async function status() {
      const h = await deps.rpc('profi_home', {});
      return (h && h.status) || {};
    }
    return { command, waitResult, run, status };
  }
  // The reports of the day the monitor gives (the menu Today of the Profi agent's main screen, the screen «report» here).
  const REPORTS = [['answered', 'Answered today'], ['unanswered', 'Unanswered today'], ['question', 'In question today'],
    ['summary', 'Summary of the day'], ['stats', 'Statistics']];

  // deps.place — the section stands in a place of its own (webchat/wc-section-make.js): the head of New orders and the gear
  // of the settings are in its own bar.
  function createSection(deps) {
    const mates = MATES && MATES.join((what, order) => { repaintOrder(order); });
    // What a screen of the section shows is read the window's way (lex-reads.js): the copy first.
    // A window that gives no such way reads the server alone.
    const readKept = deps.read || ((name, args, show) => deps.rpc(name, args).then((v) => { show(v, true, false); return v; }));
    const frame = global.LexSection.createFrame({
      title: 'Clients',
      cls: 'lex-profi',
      back: deps.back,
      root: deps.root,
      out: deps.out,
      signals: deps.signals,
      events: ['profi'],
      check: (signal) => poll(signal),
      onBack: () => { syncHead(); return paint(); },
    });
    const { say } = frame;
    // A reading of a screen that failed says nothing on it (Gennady, 20.11.2026): what the screen has stays, and the
    // bot's alert tells what is broken. Only a press that did not go says so on the line.
    const quiet = (where) => (e) => { console.warn(`[profi] ${where}:`, e && e.message); };

    let rev = null;
    let ticker = null;
    // What the monitor says of itself (profi_home): the status for the settings, the title of New orders, the clients of
    // the order chats for the Mac app. The chats in it are the main page's business (people_home), not drawn here.
    let home = null;
    let feedEls = new Map();
    let clockOffset = 0;
    let report = null;

    function go(id, title) {
      frame.push({ id, title, chat: id === 'feed' });   // New orders is a chat: its ground (lex-section.css .is-chat)
      if (id === 'feed') feedOpened();
      syncHead();
      paint();
    }
    // New orders on the screen is read as a chat at its opening (Gennady 15.12.2026: «он должен работать так же, как все
    // остальные»): the window reads its line (deps.feedRead); the orders, their state and buttons are not touched.
    function feedOpened() { if (typeof deps.feedRead === 'function') deps.feedRead(); }

    const monitor = monitorOf(deps);
    const { command, waitResult } = monitor;

    // The order chats the window holds (the frame's keep): every chat whose line comes on the
    // screen is read ahead, one answer each (profi_item, nothing read or written by it), and a
    // press shows the chat from it at once. A line that looks different now is read again.
    const orderOfKey = new Map();
    const remember = (order, item) => {
      if (item && item.chatKey) orderOfKey.set(item.chatKey, order);
      return item;
    };
    const held = global.LexSection.keep({
      load: (order) => deps.rpc('profi_item', { p_order: order }).then((item) => remember(order, item)),
    });
    // the photo too: a new photo of the client is read again for the bar over the chat
    const stampOf = (c) => [c.at, c.last, c.tick, c.status || '', c.unread, c.closed, c.photo || ''].join('|');
    const keepOf = (order) => (item) => held.put(order, remember(order, item));

    // opts.showLex — the chat opens with the discussion shown: the notification of a draft after a call brings the
    // person to that draft (В7.42), which the clean view would hide.
    // opts.from — where the press came from: the tabs of the people open the chat with no way back to this
    // section's list (wc-app.js, the arrow stays out). fail(text) — where a failure is told then (the status line of
    // the section is not on the screen).
    // Inside its own screen alone: scrollIntoView moves the board under a tile with it.
    function intoBody(body, n, middle) {
      const r = n.getBoundingClientRect();
      const b = body.getBoundingClientRect();
      body.scrollTop += r.top - b.top - (middle ? Math.max(0, (b.height - r.height) / 2) : 0);
    }
    const openOrder = (order, opts, fail) => frame.open(
      (wanted) => deps.openOrder(order, wanted, held.get(order), keepOf(order), opts), 'The chat did not open.', fail);

    // A press on an order outside the feed. While its reply still waits there (Cancel or
    // Send), the order opens in the feed, the way Telegram shows it: opening a chat for it
    // would stop the sending (Reply yourself), and a look at an order stops nothing. The line
    // of the main page says so (feed); the section's last reading of its chats (profi_home)
    // says it for an order the page has no line for, and the feed itself for one that has no
    // line there. opts.fresh — a notification: only the feed itself is asked, what the section
    // read a while ago may be old. A failed read counts as waiting, so that a bad network never
    // stops a reply either. The feed is a screen of this section: while the section is on the
    // screen it is pushed in place, otherwise the window shows the section on it (deps.showFeed).
    let focusOrder = null;
    async function orderWaits(order) {
      try {
        const r = await deps.rpc('profi_feed', { p_limit: 60 });
        const it = (r.items || []).find((x) => x.order === order);
        return !!it && (it.actions || []).some((a) => a === 'cancel' || a === 'send');
      } catch (_) { return true; }
    }
    // opts.press — a press on the board (a frame of a tile, wc-board-live.js): opts.feed is what its line says. «Does not
    // wait» is taken as it is (the chat opens at once from its copy); «waits» is asked of the feed, which has the last word
    // on a reply; no word of the line — the feed is asked, as before.
    async function openOrderOrFeed(order, opts, fail) {
      const line = opts && opts.fresh ? null : ((home && home.chats) || []).find((c) => c.order === order);
      const said = opts && opts.press && typeof opts.feed === 'boolean' ? opts.feed : line && typeof line.feed === 'boolean' ? line.feed : null;
      const waits = said === false ? false : said === true && !(opts && opts.press) ? true : await orderWaits(order);
      if (!waits) { openOrder(order, opts, fail); return; }
      if (!frame.isShown() && typeof deps.showFeed === 'function') { await deps.showFeed(order); return; }
      focusOrder = order;
      if (frame.screen === 'feed') await paintFeed();
      else go('feed', feedTitle());
    }
    const feedTitle = () => (home && home.feed && home.feed.title) || 'New orders';

    // The menu of a chat (lex-chat-menu.js, В7.33): Pin or Unpin, Mark as read or unread, Delete
    // chat. The server decides what the press means for the list (chat_states.sql); the list is read
    // anew at once, and every other window reads it by the signal of the change.
    const DELETE_TEXT = 'It disappears from Lex. Nothing changes on Profi.ru or in the messengers. '
      + 'A new message of the client brings it back.';
    async function chatAct(c, act, o) {
      try {
        // The mark is not a line of the list: the numbers of the unread carry it, and the signal «unread»
        // brings them to every device (important_chats.sql).
        if (act === 'important' || act === 'unimportant') global.LexSection.markImportant(c.chatKey, act === 'important');
        if (act === 'mute' || act === 'unmute') global.LexSection.markMuted(c.chatKey, act === 'mute');
        await deps.rpc('chat_act', { p_op_id: newOpId(), p_chat_key: c.chatKey, p_act: act });
      } catch (e) {
        if (act === 'important' || act === 'unimportant') global.LexSection.markImportant(c.chatKey, act !== 'important');
        if (act === 'mute' || act === 'unmute') global.LexSection.markMuted(c.chatKey, act !== 'mute');
        const text = (e && e.message) || 'It did not work.';
        if (o && o.fail) o.fail(text); else say(text, true);
        return;
      }
      if (['important', 'unimportant', 'mute', 'unmute'].includes(act)) return;
      if (o && o.after) o.after();
    }

    // A line of a chat (В7.34): the photo or the letter of the client, large while he wrote last; his name and the order (ten of them
    // are called Елена); his last message; the pin, the tick of Profi when Gennady or the bot wrote last.
    // o — «Flow» draws the line (lex-flow.js): { from, fail, after, feed(order) }. A reply that
    // waits in the feed opens the feed, and the feed is a screen of this section: feed() shows it.
    function chatLine(c, o) {
      const tick = global.LexMessage.tickStatus(c, c.tick);   // the step of the ladder, a server before it — `tick`
      const line = global.LexSection.row({
        face: { person: c.client || c.title || '?', photo: c.photo, io: fileIo }, said: global.LexSection.saidOf(c.by, tick),
        title: c.title, sub: listWords(plainLinks(c.last || '')),
        pinned: !!c.pinned, bot: c.by === 'bot',
        end: tick ? tickNode(tick) : null,
        onClick: () => (o && o.feed && c.feed ? o.feed(c.order)
          : openOrderOrFeed(c.order, o && o.from ? { from: o.from } : undefined, o && o.fail)),
        chat: true,
        muted: !!c.muted || global.LexSection.isMuted(c.chatKey) === true,
        unread: { order: c.order, number: true },
        // The status dot (В7.136): grey while Lex writes an answer in the order chat; the number stays beside it.
        status: c.chatKey && !c.feed ? { chat: c.chatKey } : null,
        // the agent «Кто это» attached the client's messenger (В7.54): «Lex: <its headline>» in place of the last message
        lex: c.whois && c.whois.wait ? c.whois.wait : null,
        // The draft of the order chat, while it has one: «Draft: …» in place of the last message.
        draft: c.chatKey && !c.feed ? c.chatKey : null,
      });
      if (c.chatKey && global.LexChatMenu) {
        const act = (name) => chatAct(c, name, o);
        global.LexChatMenu.attach(line, () => ({
          // Mark as read or unread by the one number of the chat (chat_read_one.sql), as its line shows it.
          title: c.title, pinned: !!c.pinned, unread: global.LexSection.chatUnread(c.chatKey) > 0 || global.LexSection.lexLast(c.chatKey), act,
          muted: global.LexSection.isMuted(c.chatKey),
          // Archive or Unarchive: the server's word of the line (chat_archive.sql); a server without it — no item
          archived: typeof c.archived === 'boolean' ? c.archived : undefined,
          // Open in new window (В7.79): the order chat itself, also when a reply waits for it in New orders.
          window: c.order ? { kind: 'profi_message', chatKey: c.chatKey, order: String(c.order) } : null,
          important: global.LexSection.isImportant(c.chatKey),
          remove: () => global.LexChatMenu.remove({ confirm: deps.confirm, text: DELETE_TEXT, act }),
        }));
      }
      // A reply that waits in the feed opens the feed, not the chat: nothing to read ahead. An order chat that stands open on
      // the page reads itself (lex-folders.js chatLine).
      if (!c.feed && deps.stands && deps.stands(c.chatKey)) held.forget(c.order);
      else if (!c.feed) held.watch(line, c.order, stampOf(c));
      return line;
    }

    // ── new orders ───────────────────────────────────────────────────────────
    // Cancel answers the press at once (2026-11-14, Gennady: the button stood as it was while the
    // monitor worked). The order shows «Cancelling…» with its buttons grey; the monitor's answer
    // brings what the order shows after — its own view of the order, the same the next copy of the
    // order will say; the server's copy takes over as soon as it moved on from the countdown. Before,
    // the screen waited for that copy: 1.4–3.1 s after the press, while the sending was off in 0.4 s.
    // «Cancelled» stands only by the monitor's word: a reply already gone is said so. A cancelled order
    // then folds as every done one (В7.29).

    function shown(it) {
      const c = cancels.get(it.order);
      if (!c) return it;
      if ((it.state !== 'countdown' && it.state !== 'sending') || Date.now() - c.at > CANCEL_HOLD_S * 1000) {
        cancels.delete(it.order);
        return it;
      }
      if (!c.view) return Object.assign({}, it, { state: 'cancelling', stateLine: null, busy: true });
      return Object.assign({}, it, { state: c.view.state, stateLine: c.view.state_line || null,
        actions: c.view.actions || [], sendAt: c.view.send_at || null });
    }

    async function cancelOrder(order) {
      cancels.set(order, { at: Date.now(), view: null });
      say('');   // a line left by an earlier press is not about this one
      repaintPressed(order);
      let res;
      try {
        const r = await command('cancel', order, { pressed_at: Date.now() / 1000 });
        res = await waitResult(r.id, CANCEL_WAIT_S);
      } catch (err) {
        res = { ok: false, error: (err && err.message) || 'The command did not go.' };
      }
      const c = cancels.get(order);
      if (!c) return;   // the server's copy of the order came first and said it all
      const view = res.ok ? res.order : null;
      if (view && view.state !== 'countdown' && view.state !== 'sending') c.view = view;
      else if (!res.ok) {
        cancels.delete(order);
        if (res.state === 'pozdno') say('Too late: the reply had already gone.', true);
        else if (res.state !== 'net') say(res.error || 'It did not cancel.', true);
      }
      // An answer with nothing to show yet (a sending being cut off, a monitor without the view):
      // «Cancelling…» stays until the server's copy of the order moves on.
      repaintPressed(order);
    }

    // Every order one message (В7.29, the design Gennady chose on 14.11.2026): what waits for a
    // decision stands whole with its buttons; what is done (sent, cancelled, stopped) stands folded in
    // three lines and opens in place. The words of the states and the buttons are the monitor's word
    // on the server; this draws them.
    const DONE = new Set(['sent', 'cancelled', 'stopped']);
    // Done orders opened by a press on their three lines, and the order the screen was opened at.
    const opened = new Set();
    // Reply yourself pressed: the order folds at once, «Stopped: you reply yourself.», until the
    // server says anything else of it than it said at the press (the monitor took the command, or the
    // reply had gone already) — `replied`, over the section.
    // How long a countdown runs, when the server does not say when it began (a server before
    // countdown_at): the seconds left when the screen first saw it.
    const spans = new Map();
    const wordOf = (it) => `${it.state}|${(it.actions || []).join(',')}`;
    function stateOf(it) {
      const at = replied.get(it.order);
      if (at === undefined) return it.state;
      if (at === wordOf(it)) return 'stopped';
      replied.delete(it.order);
      return it.state;
    }

    // What stands on the right above the reply: the price before the reply leaves, how it ended after.
    function stateWords(it, state) {
      const line = it.stateLine ? ` ${it.stateLine}` : '';
      switch (state) {
        case 'countdown':
        case 'ready': {
          const price = priceLine(it.price);
          const words = [price ? `Price: ${price}` : '', state === 'ready' ? it.stateLine || '' : ''].filter(Boolean);
          return { text: words.join(' · ') };
        }
        case 'sending': return { text: 'Sending now…' };
        case 'cancelling': return { text: 'Cancelling…' };
        case 'queued': return { text: 'In the queue.' };
        case 'sent': return { text: it.paid ? `Sent. Paid ${Math.round(it.paid)} ₽.` : 'Sent.', icon: 'tick' };
        case 'cancelled': return { text: 'Cancelled: nothing went.', icon: 'cross' };
        case 'stopped': return { text: 'Stopped: you reply yourself.', icon: 'reply' };
        case 'failed': return { text: `Not sent.${line}`, danger: true };
        case 'unknown': return { text: `The site did not confirm it. Look at the order on Profi.${line}`, danger: true };
        default: return { text: it.stateLine || '' };
      }
    }

    // The seconds left and the share of the countdown left, on the server's clock.
    function countdownOf(it) {
      const left = Math.max(0, (it.sendAt || 0) - (Date.now() / 1000 + clockOffset));
      let span = it.countdownAt && it.sendAt ? it.sendAt - it.countdownAt : 0;
      if (!(span > 0)) {
        if (!spans.has(it.order)) spans.set(it.order, left);
        span = spans.get(it.order);
      }
      return { left, share: span > 0 ? left / span : 0 };
    }

    function orderNode(it) {
      const M = global.LexMessage;
      // While its Cancel is under way: «Cancelling…» with the buttons grey, then the monitor's view.
      it = shown(it);
      const state = stateOf(it);
      const actions = state === it.state ? (it.actions || []) : [];
      const hasChat = it.hasChat || state !== it.state;
      const done = DONE.has(state);
      const base = { order: it.order, title: it.title, url: it.orderUrl, at: it.at, client: it.client, budget: it.budget,
        pay: it.pay, state: stateWords(it, state) };
      if (done && !opened.has(it.order)) {
        return { node: M.order({ ...base, folded: true, onOpen: () => { opened.add(it.order); repaintOrder(it.order); } }) };
      }
      let cd = null;
      const foot = make('div', 'lex-profi-box-foot');
      // Each button names its action (data-key): a node drawn again in place keeps a button only for the same action
      // (LexMessage.morph), never a Cancel turned into a Send with the press of the Cancel.
      const act = (label, cls, fn, key) => {
        const b = button(`lex-profi-btn${cls ? ` ${cls}` : ''}`, label, async (e) => {
          e.currentTarget.disabled = true;
          try { await fn(); } catch (err) { say((err && err.message) || 'The command did not go.', true); }
        });
        b.dataset.key = key;
        if (it.busy) b.disabled = true;
        foot.appendChild(b);
        return b;
      };
      for (const a of actions) {
        if (a === 'cancel') {
          const b = act('Cancel', 'is-danger', () => cancelOrder(it.order), 'cancel');
          if (state === 'countdown') cd = M.countdown(b);
        }
        if (a === 'send') act('Send', 'is-main', () => command('send_draft', it.order), 'send');
        if (a === 'reply_self') act('Reply yourself', '', () => replySelf(orderNow(it)), 'reply_self');
      }
      if (hasChat && !actions.includes('reply_self')) { const o = button('lex-profi-btn', 'Open chat', () => openOrder(it.order)); o.dataset.key = 'open'; foot.appendChild(o); }
      // The band in Russian with the monitor's reason right under it (Gennady, 18.11.2026); a monitor
      // that gave no reason — what to do.
      const ask = it.uncertain && !done && actions.length && !it.busy ? {
        title: 'Не уверен, что заказ подходит',
        text: it.why || (state === 'countdown' ? 'Отмени, если заказ не подходит.' : 'Отклик не отправлен: отправь или ответь сам.'),
      } : null;
      // A long description folds at its lines (Show more, В7.82), as the order at the top of its chat does.
      // Why the order fits, once the feed gives it (`fit`, a field of its own — never the doubt of `why`): «Fits» under the facts.
      const fit = !it.uncertain && typeof it.fit === 'string' && it.fit.trim() ? { text: it.fit.trim() } : null;
      const node = M.order({ ...base, text: it.description, fold: `feed:${it.order}`, reply: it.draft, ask, fit,
        foot: foot.childElementCount ? foot : null,
        onFold: done ? () => { opened.delete(it.order); repaintOrder(it.order); } : null });
      // A message of the monitor, not an answer of a model (docs/spec/21-chat-canvas.md, «Виды чатов и их части»): the
      // common menu — Copy (the title, the client, the text of the order) and Select; its buttons stay its own.
      if (M.attachMenu) {
        M.attachMenu(node, {
          text: () => { const x = orderNow(it); return M.orderWords({ ...base, title: x.title, client: x.client, budget: x.budget, text: x.description, reply: x.draft }); },
          body: node.querySelector('.lex-order-in') || node,
          who: () => orderNow(it).client || feedTitle(),
          at: () => orderNow(it).at || null,
          host: () => node.parentElement,
        });
      }
      if (cd) {
        const c = countdownOf(it);
        cd.set(c.left, c.share);
      }
      return { node, cd };
    }

    // An order of New orders is a message of the one cell (LexMessage.cell, docs/spec/21-chat-canvas.md, «Одна ячейка
    // сообщения»): its kind is `profi_order` of the table of the kinds of messages, its drawer is this feed's (orderNode —
    // the order with its buttons and countdown); the feed gives the drawer the item behind the turn.
    function orderCell(it) {
      let cd = null;
      const turn = { role: 'assistant', origin: 'profi_order', uid: `order:${it.order}`, authoredAt: it.at || null,
        text: [it.title, it.description].filter(Boolean).join('\n\n'), order: it };
      const node = global.LexMessage.cell(turn, { orders: (x) => { const r = orderNode(x); cd = r.cd; return r.node; } });
      return { node, cd };
    }

    // A press on an order: drawn again here and in every other section of the window.
    function repaintPressed(order) {
      repaintOrder(order);
      if (mates) mates.tell('order', order);
    }
    // One order drawn again in its place: opened, folded, pressed.
    function repaintOrder(order) {
      const el = feedEls.get(order);
      if (!el || !el.n.isConnected) return;
      feedEls.set(order, putOrder(el.it, el));
    }
    // What an order of the feed is drawn from: the item and what this window did to it (opened, Cancel under way, Reply
    // yourself pressed). The same — the node stands as it is.
    const feedSig = (it) => JSON.stringify([it, opened.has(it.order), replied.get(it.order) || null,
      cancels.has(it.order) ? (cancels.get(it.order).view || 'wait') : null]);
    // An order drawn into its node (03.12.2026, «без скачков»): the node that stands keeps its place and takes the fresh
    // drawing (LexMessage.morph) — only what differs changes; its Cancel counts down on the button that stays.
    const ORDER_OWN = ['is-folded'];
    function putOrder(it, was) {
      const M = global.LexMessage;
      const { node, cd } = orderCell(it);
      node.dataset.at = it.at || '';
      if (!was || !was.n || !was.n.isConnected) return { it, n: node, cd, sig: feedSig(it) };
      const n = M.morph ? M.morph(was.n, node, { own: ORDER_OWN }) : (was.n.replaceWith(node), node);
      const btn = n !== node && cd ? n.querySelector('.lex-order-countdown') : null;
      const kept = btn ? M.countdown(btn) : cd;
      if (btn) { const c = countdownOf(it); kept.set(c.left, c.share); }
      return { it, n, cd: kept, sig: feedSig(it) };
    }
    // The order the feed holds now (a button or a menu of a node that stayed reads it when pressed).
    const orderNow = (it) => { const e = feedEls.get(it.order); return e ? e.it : it; };

    // Reply yourself: the reply stops, the chat of the order is made with the bot's draft in it, and
    // it opens (Gennady, 14.11.2026). The order folds in the same frame; the chat comes with the one
    // answer of the server (profi_command gives the chat, `item`; a server before that — one more
    // reading, profi_item).
    function replySelf(it) {
      replied.set(it.order, wordOf(it));
      opened.delete(it.order);
      repaintPressed(it.order);
      const going = command('reply_self', it.order, { pressed_at: Date.now() / 1000 });
      frame.open(async (wanted) => {
        let r;
        try {
          r = await going;
        } catch (e) {
          replied.delete(it.order);
          repaintPressed(it.order);
          throw e;
        }
        const item = r && r.item;
        if (item && item.chatKey && item.chat) held.put(it.order, remember(it.order, item));
        if (!wanted()) return;
        await deps.openOrder(it.order, wanted, held.get(it.order), keepOf(it.order), { replySelf: true });
      }, 'The chat did not open.');
    }

    function feedAtEnd(body) {
      return body.scrollTop + body.clientHeight >= body.scrollHeight - 80;
    }

    // The feed as it was read the last time: drawn at once when the feed opens, the server's
    // answer comes after and takes its place.
    let lastFeed = null;
    let feedWaits = null;     // the drawing owed once the hand lets an order go: its off()
    let feedEnd = false;      // the reader stood at the end when an open menu held the place
    const feedLater = (lane) => { if (!feedWaits) feedWaits = global.LexMessage.letGo(lane, () => { feedWaits = null; if (lastFeed) drawFeed(lastFeed, false); }); };
    async function paintFeed() {
      if (frame.screen !== 'feed') return;
      // A feed screen just opened is empty: what this window read the last time goes on it at
      // once; with nothing read yet — the copy this device kept. The server's answer comes after.
      if (lastFeed && !frame.body.childElementCount) drawFeed(lastFeed, false);
      try {
        await readKept('profi_feed', { p_limit: 60 }, (r, fresh) => {
          if (!r) return;
          lastFeed = r;
          if (fresh || !frame.body.childElementCount) drawFeed(r, fresh);
        }, () => !lastFeed);
      } finally {
        // No answer of the server, and the copy was held back for an order it lacks: the copy, as it is.
        if (frame.screen === 'feed' && !frame.body.childElementCount && lastFeed) { focusOrder = null; drawFeed(lastFeed, false); }
      }
    }

    // fresh — the server's answer just now: the clock of the countdowns is taken from it, and the
    // order to bring into view is let go once the fresh feed is drawn. The orders stand in a lane of
    // messages (`lex-bubbles`), a plate with the day between two days (В7.14).
    function drawFeed(r, fresh) {
      const { body } = frame;
      if (frame.screen !== 'feed') return;
      // The mouse held down over the orders is waited for, a moment. An order under the hand — a selection in it, its menu
      // open — stays as it stands and is drawn once it is let go; all the rest, a new order first of all, is drawn at once
      // (29.12.2026: a selection forgotten here kept every new order off the screen).
      const old = body.querySelector(':scope > .lex-profi-lane');
      const LM = global.LexMessage;
      if (old && LM.isPressed(old)) { feedLater(old); return; }
      const hand = old ? LM.heldIn(old) : new Set();
      const lit = old ? LM.menuIn(old) : null;   // a scroll would close its menu: it stays where it is on the screen
      // A notification of an order the copy does not hold (an order that came after this window read the feed): the copy is
      // not drawn — it would stand somewhere and move to the order when the server brings it; the server's feed is drawn
      // at the order once (14.12.2026). paintFeed draws the copy after all if the server does not answer.
      if (!old && !fresh && focusOrder && !(r.items || []).some((it) => it.order === focusOrder)) return;
      const stick = !body.childElementCount || feedAtEnd(body) || feedEnd;
      feedEnd = !!lit && stick;
      if (lit) feedLater(old);
      if (fresh) clockOffset = (r.now || Date.now() / 1000) - Date.now() / 1000;
      if (focusOrder) opened.add(focusOrder);
      const items = r.items || [];
      const before = feedEls;
      feedEls = new Map();
      // Nothing yet: the empty state of every section (В7.61), the face of the Profi agent — as on the iPhone (SectionEmpty).
      if (!items.length) { body.replaceChildren(global.LexSection.emptyState({ face: global.LexSection.agentFace('profi', { size: 48, quiet: true }), title: 'No orders yet.' })); return; }
      // The lane stays and every order keeps its node (03.12.2026, «без скачков»: before, every reading — each signal of
      // the bot — emptied the screen and drew all the orders anew, and the reader lost his place): an order that says the
      // same is not touched, one that changed takes its fresh drawing in place, a new one is put at its place, a gone one
      // goes. What the reader looks at stays where it is on the screen (WebKit keeps no scroll anchor by itself).
      const lane = old || make('div', 'lex-bubbles lex-profi-lane');
      const anchor = lit ? { n: lit, top: lit.getBoundingClientRect().top } : old && !stick ? feedAnchor(body, lane) : null;
      const nodes = [];
      for (const it of items) {
        const was = before.get(it.order);
        const here = was && was.n.parentNode === lane ? was : null;
        const under = !!here && hand.has(here.n);
        if (under && here.sig !== feedSig(it)) feedLater(lane);
        if (here && (under || here.sig === feedSig(it))) {
          feedEls.set(it.order, { it, n: here.n, cd: here.cd, sig: here.sig });
          nodes.push(here.n);
          continue;
        }
        const e = putOrder(it, here);
        feedEls.set(it.order, e);
        nodes.push(e.n);
        // An order whose look changed under Gennady's eyes (the client answered, the reply went, the agent was
        // cancelled) lights up for a moment in its place (LexMessage.flash).
        if (was && orderLook(was.it) !== orderLook(it)) LM.flash(e.n.querySelector('.lex-order') || e.n);
      }
      const want = new Set(nodes);
      for (const n of [...lane.children]) {
        if (want.has(n) || n.classList.contains('lex-msg-day')) continue;
        if (hand.has(n)) feedLater(lane); else n.remove();
      }
      let at = lane.firstElementChild;
      for (const n of nodes) {
        while (at && at !== n && !want.has(at)) at = at.nextElementSibling;
        if (at === n) { at = n.nextElementSibling; continue; }
        lane.insertBefore(n, at);
      }
      LM.mark(lane);
      if (!old) body.replaceChildren(lane);
      const focus = focusOrder && feedEls.get(focusOrder);
      // The order asked for is let go once it stands here; a fresh feed without it — it is not there to go to.
      if (focus || fresh) focusOrder = null;
      // Where New orders stand (14.12.2026, the rule of Gennady; docs/DESIGN-RULES.md, «Где встаёт чат»), one placer:
      // the order a notification or a press names — its top just under the head; a plain open — the first order still
      // waiting for him (Send or Cancel), else the end. Placed once and held there while the heights settle (Read more,
      // the windows of a draft, a fresh drawing) until his own hand moves the feed (holdFeed). An order at the end of a feed
      // stands at the end: the feed cannot bring it higher (09.12.2026: pulled to the middle, it jumped 300–400 px).
      if (focus) holdFeed(body, focus.n);
      else if (!old) {
        const w = items.find(orderWaitsHere);
        holdFeed(body, w ? feedEls.get(w.order).n : null);
      } else if (feedHeld && feedHeld.body === body && !lit) placeHeld();
      else if (stick && !lit) body.scrollTop = body.scrollHeight;
      else if (anchor) {
        const moved = anchor.n.isConnected ? anchor.n.getBoundingClientRect().top - anchor.top : 0;
        if (moved) body.scrollTop += moved;
      }
    }
    // An order still waiting for him: its reply counts down or waits for Send (as orderWaits asks the feed).
    const orderWaitsHere = (it) => (it.actions || []).some((a) => a === 'cancel' || a === 'send');
    // The place New orders were put at (14.12.2026): { body, n } — the node whose top stands just under the head (the
    // padding the body keeps for its floating head), n null — the end. Held by a ResizeObserver of the lane (its call
    // comes after the layout, before the paint: a height that settles moves nothing on the screen) and by every drawing of
    // the feed, until his own hand moves it (the wheel, a finger, a key, a press, the scrollbar).
    let feedHeld = null;
    const feedHands = new WeakSet();
    function placeHeld() {
      const h = feedHeld;
      if (!h || !h.body.isConnected || (h.n && !h.n.isConnected)) { feedHeld = null; return; }
      const { body } = h;
      if (!h.n) body.scrollTop = body.scrollHeight;
      else {
        const s = getComputedStyle(body);
        const pad = parseFloat(s.scrollPaddingTop) || parseFloat(s.paddingTop) || 0;
        // not laid out yet (a window still hidden): placed at its first frame on the screen
        if (!body.offsetHeight) { h.tries = (h.tries || 0) + 1; if (h.tries < 120) requestAnimationFrame(placeHeld); return; }
        // In the feed's own points, by the offsets (the window of Lex grows by a scale: the screen's points are not the
        // feed's, and a place measured on the screen while it grows is put right again by a point or two under the eyes).
        let y = 0;
        let e = h.n;
        for (; e && e !== body; e = e.offsetParent) y += e.offsetTop;
        if (e !== body) { const b = body.getBoundingClientRect(); y = body.scrollTop + (h.n.getBoundingClientRect().top - b.top) / (b.height ? b.height / body.offsetHeight : 1); }
        const to = Math.max(0, Math.min(Math.round(y - pad), body.scrollHeight - body.clientHeight));
        if (Math.abs(to - body.scrollTop) >= 1) body.scrollTop = to;
      }
      h.put = body.scrollTop;
    }
    function holdFeed(body, n) {
      feedHeld = { body, n: n || null, put: null };
      placeHeld();
      if (feedHands.has(body)) return;
      feedHands.add(body);
      const free = () => { if (feedHeld && feedHeld.body === body) feedHeld = null; };
      for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown']) body.addEventListener(e, free, { passive: true });
      // the scrollbar: a scroll that is not the one the placer wrote
      body.addEventListener('scroll', () => { const h = feedHeld; if (h && h.body === body && h.put != null && Math.abs(body.scrollTop - h.put) > 1) feedHeld = null; }, { passive: true });
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => { if (feedHeld && feedHeld.body === body) placeHeld(); });
        ro.observe(body);
        const lane = body.querySelector(':scope > .lex-profi-lane');
        if (lane) ro.observe(lane);
      }
    }
    // The first node of the lane the reader sees at the top of the feed, and where it stands on the screen.
    function feedAnchor(body, lane) {
      const top = body.getBoundingClientRect().top;
      for (const n of lane.children) {
        const r = n.getBoundingClientRect();
        if (r.bottom > top + 1) return { n, top: r.top };
      }
      return null;
    }

    // The look of an order as the feed draws it, without the seconds of its countdown.
    const orderLook = (it) => JSON.stringify([it.state, it.stateLine, it.title, it.client, it.budget, it.price, it.draft, it.actions, it.uncertain, it.why, it.fit]);

    // The countdowns go on by themselves, between the server's words: the seconds on Cancel and the
    // ground under them.
    function tick() {
      if (frame.screen !== 'feed') return;
      for (const { it, cd } of feedEls.values()) {
        if (!cd) continue;
        const c = countdownOf(it);
        cd.set(c.left, c.share);
      }
    }

    // The head of New orders, as over an order chat (2026-11-14): the mark of Профи.ру, «New
    // orders», «Профи.ру» under it. The window shows it in its bar while the screen is on.
    function feedHead() {
      const M = global.LexMessage;
      const mark = M.channel('profi');
      mark.classList.add('lex-profi-mark');
      const words = make('div', 'lex-profi-person-words');
      words.append(make('div', 'lex-profi-person-name', feedTitle()),
        make('div', 'lex-profi-person-channel', M.CHANNELS.profi.name));
      return [mark, words];
    }
    // The gear of New orders in a place of its own.
    // The settings of New orders are the Profi agent's own screen (02.12.2026): deps.settings opens it; a window without
    // the section Agents keeps the old screen of the section.
    const gearBtn = deps.place ? global.LexSection.gearButton(() => {
      if (deps.settings && deps.settings()) return;
      kinds = null; go('settings', 'Settings');
    }) : null;
    function syncHead() {
      if (deps.place && frame.screen === 'feed') frame.setHead({ title: feedTitle(), sub: global.LexMessage.CHANNELS.profi.name, tail: gearBtn });
      if (deps.head) deps.head(frame.isShown() && frame.screen === 'feed' ? feedHead() : null);
    }

    // ── settings: the rest of the bot's menu ─────────────────────────────────
    let kinds = null;
    let focusBlock = null;
    function paintSettings() {
      const { body } = frame;
      body.replaceChildren();
      const st = (home && home.status) || {};
      const block = (title) => {
        const b = make('div', 'lex-profi-block');
        b.appendChild(make('div', 'lex-profi-block-title', title));
        body.appendChild(b);
        return b;
      };
      const run = (kind, args, doneText) => async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        say('Going to the monitor…');
        try {
          const r = await command(kind, null, args);
          const res = await waitResult(r.id);
          say(res.ok === false ? (res.error || 'It did not work.') : doneText, res.ok === false);
        } catch (err) {
          say((err && err.message) || 'The command did not go.', true);
        }
        btn.disabled = false;
      };

      const macs = block('Working Mac');
      for (const m of st.macs || []) {
        const row = make('div', 'lex-profi-mac');
        row.appendChild(make('span', '', m.name));
        if (m.working) row.appendChild(make('span', 'lex-section-mark', 'Working'));
        else row.appendChild(button('lex-profi-btn', 'Switch here', run('switch_mac', { mac: m.id }, 'Switching: it takes about a minute.')));
        macs.appendChild(row);
      }
      if (!(st.macs || []).length) macs.appendChild(make('div', 'lex-profi-empty', 'The monitor has not said yet.'));
      if (st.switching) macs.appendChild(make('div', 'lex-profi-empty', 'A switch is going on.'));

      const auto = block('Sending');
      auto.appendChild(make('div', 'lex-profi-line', st.auto
        ? 'The agent sends a reply by itself when it is sure.' : 'A reply goes only when you press Send.'));
      auto.appendChild(button('lex-profi-btn', st.auto ? 'Turn auto-send off' : 'Turn auto-send on',
        run(st.auto ? 'auto_off' : 'auto_on', {}, 'Done.')));
      if (st.noMoney) {
        auto.appendChild(make('div', 'lex-profi-line is-error', 'Paid replies are on pause: the card has no money.'));
        auto.appendChild(button('lex-profi-btn', 'Card topped up', run('card_topped_up', {}, 'Paid replies go again.')));
      }

      // Every kind of the group Profi.ru, one row with the menu of four positions: the same rows as Settings →
      // Notifications (LexSection.kindsList; the kinds come from the server). Painted once per visit, so that a
      // repaint of the screen does not read them again.
      const notes = block('Notifications');
      notes.dataset.block = 'notifications';
      if (!kinds) {
        kinds = global.LexSection.kindsList({
          rpc: deps.rpc, only: 'profi', menu: (anchor, items) => global.WcUI.menu(anchor, items),
          tell: (text, error) => say(text, error),
        });
        kinds.load();
      }
      notes.appendChild(kinds.node);

      const all = block('Monitor');
      if (st.stopped) all.appendChild(make('div', 'lex-profi-line is-error', st.stopped));
      all.appendChild(button('lex-profi-btn', 'Stop everything', run('stop_all', {}, 'Stopped.')));
      all.appendChild(button('lex-profi-btn', 'Start everything', run('start_all', {}, 'Started.')));
      all.appendChild(button('lex-profi-btn', 'Update both Macs', run('update_macs', {}, 'The Macs are updating.')));

      const rep = block('Today');
      for (const [name, label] of REPORTS) {
        rep.appendChild(button('lex-profi-btn', label, () => { report = { name, label }; go('report', label); }));
      }
      if (focusBlock) {
        const b = body.querySelector(`[data-block="${focusBlock}"]`);
        focusBlock = null;
        if (b) intoBody(body, b, false);
      }
    }

    async function paintReport() {
      const { body } = frame;
      body.replaceChildren(make('div', 'lex-profi-empty', 'Asking the monitor…'));
      try {
        const r = await command('report', null, { name: report.name });
        const res = await waitResult(r.id);
        if (frame.screen !== 'report') return;
        body.replaceChildren();
        if (res.ok === false) { say(res.error || 'It did not work.', true); return; }
        if (res.text) { body.appendChild(global.LexLinks.into(make('div', 'lex-profi-text'), res.text)); return; }
        body.appendChild(make('div', 'lex-profi-block-title', res.title || ''));
        const list = make('div', 'lex-section-list');
        held.unwatch();
        for (const it of res.items || []) {
          const line = global.LexSection.row({
            chat: true, full: true, title: it.title, sub: it.paid ? `${Math.round(it.paid)} ₽` : (it.noText ? 'No text' : ''),
            onClick: () => openOrderOrFeed(it.order),
          });
          list.appendChild(line);
          held.watch(line, it.order, `report|${it.paid || ''}`);
        }
        body.appendChild(list);
        if (report.name === 'answered') {
          body.appendChild(button('lex-profi-btn', 'Open all on the Mac', async () => { await command('open_answered'); }));
        }
      } catch (e) {
        if (frame.screen === 'report') say((e && e.message) || 'It did not work.', true);
      }
    }

    // The screen the section stands on (never its first one: see `enter`).
    function paint() {
      const { screen } = frame;
      if (screen === 'feed') return paintFeed().catch(quiet('feed'));
      if (screen === 'settings') paintSettings();
      else if (screen === 'report') return paintReport();
      return null;
    }

    // What the monitor says of itself and of the chats (profi_home): the copy this device kept while the section holds
    // nothing yet, then the server's answer. Only the answer carries the number of change that is the server's of now.
    async function reloadHome() {
      await readKept('profi_home', { p_groups: true }, (h, fresh) => {
        if (!h) return;
        home = h;
        // The clients of the order chats (the line's title is «client | order»), for whoever names buttons by them.
        if (fresh && typeof deps.clients === 'function') {
          const names = (Array.isArray(h.chats) ? h.chats : []).map((c) => {
            const parts = String((c && c.title) || '').split(' | ');
            return parts.length > 1 ? parts[0] : '';
          }).filter(Boolean);
          try { deps.clients(names); } catch (_) { /* a hook must not stop the screen */ }
        }
        if (fresh) rev = h.rev;
      }, () => !home);
    }

    // A change counts as seen only when it reached the screen and the open order chat: after
    // a failed read the frame tries again. An error goes up to the watch of the frame. The
    // signal carries the new number of the change, so no question about it goes first; a
    // look to catch up (no signal) asks the number. The list and the open order chat are
    // read at once, side by side: the two answers do not wait for each other.
    async function poll(signal) {
      const told = signal && signal.payload && signal.payload.rev != null ? Number(signal.payload.rev) : null;
      if (told != null && rev != null && told <= rev) return;
      // Signals about other chats only (profi_signal_chat.sql: a write about one order chat says it, `chat`), with no
      // number of the account missed between (they go one by one): the open chat has nothing new, the section is not on
      // the screen — nothing to read (03.12.2026: every order chat of the board read itself at every change of another).
      // No number yet (a frame of a tile reads no list of the section): the reading of the chat when it opened is the
      // last one read.
      if (told != null && !frame.isShown() && typeof deps.openKey === 'function') {
        const all = (signal.all || [signal]).map((s) => (s && s.payload) || {}).sort((a, b) => Number(a.rev) - Number(b.rev));
        const open = deps.openKey();
        const from = rev != null ? rev + 1 : Number(all[0].rev);
        const others = all.every((p, i) => Number(p.rev) === from + i && typeof p.chat === 'string' && p.chat !== open);
        if (others) { rev = told; return; }
      }
      const r = told != null ? told : await deps.rpc('profi_rev', {});
      if (r === rev) return;
      const seen = rev;
      try {
        const reads = [];
        if (frame.isShown()) {
          reads.push((async () => {
            await reloadHome();
            const { screen } = frame;
            if (screen === 'settings') paint();
            else if (screen === 'feed') await paintFeed();
          })());
        }
        if (deps.onChange) reads.push(deps.onChange());
        await Promise.all(reads);
        rev = Math.max(r, rev || 0);
      } catch (e) {
        rev = seen;
        throw e;
      }
    }

    return {
      el: frame.el,
      stopOpening: frame.stopOpening,
      // The person left an order chat and its visit ended (what came is read): the chat is read
      // again, so the next press shows it as it is now, with the «Новые» line from this visit.
      visited(chatKey) {
        const order = orderOfKey.get(chatKey);
        if (order) held.ahead(order, null);
      },
      // The section is on the screen, on the screen `enter` chose (or on the one it was left on).
      async show() {
        frame.enter();
        syncHead();
        // The signals are followed before the first reading: a change during it is not lost.
        // The person may leave during the reading: hide() stops the watch, and an order chat
        // starts its own.
        this.watch();
        // The screen as this device saw it the last time, in the first frame; the server's answer takes its place. What the
        // monitor says of itself (the status of the settings, the title of New orders) is read beside it.
        const drawing = paint();
        try {
          await reloadHome();
          syncHead();
          if (frame.screen === 'settings') paint();
          await drawing;
        } catch (e) {
          quiet('show')(e);
          // The frame looks again after a pause until one look goes, so the copy of the last time does not stay for good.
          frame.lookNow();
        }
      },
      // The app started and has the section: what the monitor says of itself is read while the section is not on the
      // screen yet, so that its first showing has the status, the title and the clients of the order chats.
      async warm() {
        if (frame.isShown()) return;
        try {
          await reloadHome();
        } catch (e) {
          console.warn('[profi] warm:', e && e.message);
        }
      },
      // The screen follows the server while the section or an order chat is open.
      watch() {
        frame.watch();
        if (!ticker) ticker = setInterval(tick, 500);
      },
      unwatch() {
        frame.unwatch();
        clearInterval(ticker);
        ticker = null;
      },
      hide() {
        this.unwatch();
        if (deps.head) deps.head(null);
      },
      destroy() {
        this.hide();
        held.unwatch();
        if (feedWaits) { feedWaits(); feedWaits = null; }
        if (mates) mates.leave();
        frame.destroy();
      },
      // The screen of the section now ('feed', 'settings', …): the page tells the server which screen is open, the list of
      // new orders has a number of unread of its own (webchat/wc-app.js, presenceKey). The bot's service chat is no screen
      // of the section since 26.11.2026: an ordinary chat of the one feed (webchat/wc-app.js, openBotChat).
      get screen() { return frame.screen; },
      // The screen in its place of its own (a tile after a reload): the settings, else New orders; a report is not kept.
      where: () => { const s = frame.ids.slice(1).filter((x) => x === 'feed' || x === 'settings'); return s.length > 1 || s[0] === 'settings' ? { ids: s } : null; },
      restore(w) {
        const ids = (Array.isArray(w.ids) ? w.ids : []).filter((x) => x === 'feed' || x === 'settings');
        if (!ids.length) return;
        frame.reset();
        for (const id of ids) { if (id === 'settings') { kinds = null; focusBlock = null; } frame.push({ id, title: id === 'feed' ? feedTitle() : 'Settings', chat: id === 'feed' }); }
        syncHead();
        paint();
      },
      // A press on an order outside the feed, or a notification about a message of an order chat (opts.fresh): the chat of
      // the order, or New orders at it while its reply waits there. The chat opens over the main page when opts.from is
      // 'people'.
      openOrder: openOrderOrFeed,
      // Its reply waits in New orders (asked of the feed itself): the board opens it there, else its chat.
      orderWaits,
      // The line of an order chat as the main page of the people draws it.
      line: chatLine,
      // The ways in from outside (the line of New orders on the main page, its gear, a notification): the screens of the
      // section start over on the one asked for — 'feed' (at `order`, or at its top) or 'settings' — so that the arrow leads out of the section, to the main page (lex-section.js, root). It is said
      // before the section is on the screen, and the first screen of the section is never seen on the way.
      enter(screen, order) {
        frame.reset();
        if (screen === 'feed') {
          focusOrder = order || null;
          frame.push({ id: 'feed', title: feedTitle(), chat: true });
          feedOpened();
        } else if (screen === 'report') {
          // a report of the day (the menu Today of the Profi agent's main screen): order — its name
          const r = REPORTS.find((x) => x[0] === order) || REPORTS[0];
          report = { name: r[0], label: r[1] };
          frame.push({ id: 'report', title: r[1] });
        } else {
          // order — here the block to stand at («notifications»: the row Profi.ru of Settings → Notifications).
          kinds = null;
          focusBlock = order || null;
          frame.push({ id: 'settings', title: 'Settings' });
        }
      },
    };
  }

  // The drawer of an order of New orders in the one cell (LexMessage.cells): the feed that draws it gives the order behind
  // the turn (ctx.orders, drawFeed); anywhere else it is drawn by its look (`own`) as an ordinary turn of its words.
  if (global.LexMessage && global.LexMessage.cells) {
    global.LexMessage.cells.register('profi_order', (t, ctx) => (ctx && ctx.orders && t.order ? ctx.orders(t.order) : undefined));
  }

  // boxNode — also for the check of a box on a page of its own (dev-tools/check-profi-box.mjs).
  // A text to a person this window alone has: on its way, or not sent and not whole on the device (keepPress) — or with the pictures and
  // files of the field that stood beside it (l.field, an order chat: they do not go, Edit brings them back).
  const pressHolds = (l) => l.state !== 'taken' && !(l.state === 'failed' && l.kept && !['images', 'files', 'entries'].some((k) => l.field && (l.field[k] || []).length));
  global.LexProfi = { pressHolds, isChatKey, splitAnswer, clientTag, createSection, monitorOf, REPORTS, createChat, chatName, newOpId, boxNode, outboxNode, busyNode, busyCommand,
    storedFilesOf, withoutFileMarks, digestOf, voiceTextOf, digestStateOf, ownWords, readOff, listWords };
})(typeof window !== 'undefined' ? window : globalThis);
