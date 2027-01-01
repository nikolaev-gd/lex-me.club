// lex-person.js — the card of a person (ios/Lex/STANDARD.md В7.41, Gennady 16.11.2026).
//
// A press on the photo or the name in the bar of an order chat of Profi.ru, or of a chat of a person of the folders
// (the profile of the chat says `card: 'person'`, 26.11.2026), opens the card of the person on the page and in the program for the Mac: the sheet in the middle (В7.15). The card is a
// text about the person (Gennady, 16.11.2026, after the first card): on top the photo or the letter 96
// (В7.12), the name 22/650 and who he is 15 `--fg-muted`; then «About» — his own text from his profile
// in Telegram or Max, read only, with its place («From Telegram»); then «Your notes» — Gennady's own
// text about him, with «Edit» (or «Add a note») in its head; then «Open the chat in» — second buttons
// (В7.7) of 44, of equal width, with the mark of the service 18: Telegram, WhatsApp, Profi.ru; the
// phone with a button that copies it; Mute with a switch and Delete contact in `--danger`. The iPhone
// draws the same card in PersonCard.swift by the same numbers.
//
// «In brief» is the head of the card the database keeps about the person (Gennady, 03.12.2026): four lines, a chevron,
// the whole block is the button. A press opens the page of the card in the same place — the name of the person and ✕ in
// the head of the box (✕ goes back to Contact), then «Updated today at 15:12» 13 `--fg-muted`, the head of the card
// 15/22 in 600, and the whole page drawn by the common Markdown (`LexMarkdown.render` in `.lex-md`): read only. A person
// with no card in the database keeps the words «who is this» there, with nothing to press. While Contact or the page is
// open, a change of the card in the database is drawn by itself (`changed`, the signal `person_card`).
//
// Everything the card shows comes from the server (supabase/functions/person-card): the server asks
// the database of Gennady who the person is and puts the card together. `extra` — the blocks the server
// adds later — is drawn as it comes, with no change here. Three questions go to the server: the card,
// the notes, Mute/Delete/Restore.
//
//   LexPerson.open({ chatKey, name, call, kept, changed, onGone, io, bare })
//     call(body) → Promise<{ card }>, refuses with Error(<words of the server>)
//     kept(chatKey) → Promise of the answer this device kept (lex-reads.js, `person_card`), or null: the card stands
//                  from it at once and the server's card takes its place; none — the ladder of loading
//     changed(run) → stop()  cards of people changed in the database: run(ids) with their numbers there, run(null) —
//                  read anyway (the channel came back and could not say what was missed). None — no following.
//     io         — the files of the person's chats ({ blob(path) }, fileIo of lex-profi.js): the photo
//                  the server keeps (`card.photo`) comes through it; none — the letter alone
//     onGone()   — the sheet closed on a person deleted from Lex: his chat is off the list now
//     bare       — { name, photo, who } of the chat itself: what a chat of the folders shows when the server refuses its
//                  card (a server before person_card_folder.sql answers 404): the head only, nothing to press, no error.
//                  None — the words of the refusal, as for an order chat.
(function (global) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const HOST = 'wc-person';
  const ICONS = {
    pencil: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
    bellOff: ['M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5', 'M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7',
      'M10.3 21a1.94 1.94 0 0 0 3.4 0', 'M2 2l20 20'],
    trash: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
    undo: ['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
    copy: ['M9 9h10v10H9z', 'M5 15V5h10'],
    check: ['M4 12l5 5L20 6'],
    chevron: ['M9 6l6 6-6 6'],
  };

  // Words with their links (lex-links.js): an address, a mail or a phone in a text of a card opens, as in a chat.
  function linked(cls, text, tag) {
    const n = make(tag || 'div', cls);
    return global.LexLinks ? global.LexLinks.into(n, text || '') : Object.assign(n, { textContent: text || '' });
  }

  function make(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function icon(name, size) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'lex-person-icon');
    for (const d of ICONS[name]) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', 'currentColor');
      p.setAttribute('stroke-width', '2');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(p);
    }
    return svg;
  }

  // The mark of a service: the same one as in the stamp of a message (В7.2), bigger.
  function mark(channel, size) {
    const M = global.LexMessage;
    const n = M && M.channel ? M.channel(channel) : null;
    if (!n) return null;
    n.setAttribute('width', String(size));
    n.setAttribute('height', String(size));
    n.classList.add('lex-person-mark');
    return n;
  }

  // The first word of the name: «Delete Dmitry from Lex?».
  const firstWord = (name) => (String(name || '').trim().split(/\s+/)[0] || 'this person');
  const newOp = () => (global.crypto && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());

  function action(o) {
    const n = make(o.tag || 'button', 'lex-person-act' + (o.danger ? ' is-danger' : ''));
    if (n.tagName === 'BUTTON') n.type = 'button';
    n.appendChild(icon(o.icon, 18));
    n.appendChild(make('span', 'lex-person-act-words', o.label));
    if (o.end) n.appendChild(o.end);
    if (o.onClick) n.addEventListener('click', o.onClick);
    return n;
  }

  // «Edit» of the head of the box (the sheet В7.15, the screen of the person on the board): the button of «Your notes»
  // — the pencil 16 and the word 15/600, 44 high — before the ✕. edit — { label, onClick }.
  function headEdit(edit) {
    const b = make('button', 'lex-person-edit-btn lex-person-head-edit');
    b.type = 'button';
    b.append(icon('pencil', 16), make('span', '', edit.label || 'Edit'));
    b.setAttribute('aria-label', 'Edit the name');
    b.addEventListener('click', (e) => { e.stopPropagation(); edit.onClick(); });
    return b;
  }

  // When the database changed the card last: «Updated today at 15:12», «Updated yesterday at 09:40», «Updated 26 Nov
  // at 18:00», another year — «Updated 26 Nov 2025 at 18:00». The iPhone says the same (PersonCardPage.swift).
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function updatedWords(at, now) {
    const d = new Date(at);
    if (!at || Number.isNaN(d.getTime())) return '';
    const n = now ? new Date(now) : new Date();
    const dayOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const back = Math.round((dayOf(n) - dayOf(d)) / 86400000);
    const pad = (x) => String(x).padStart(2, '0');
    const day = back === 0 ? 'today' : back === 1 ? 'yesterday'
      : `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === n.getFullYear() ? '' : ` ${d.getFullYear()}`}`;
    return `Updated ${day} at ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  // The page of the card the server gave, or null: nothing to open behind «In brief».
  const pageOf = (card) => (card && card.page && (card.page.summary || card.page.markdown) ? card.page : null);

  // The common switch (В7.59, LexSection.toggle), the same as in the settings.
  function toggle(on, onChange) {
    const label = global.LexSection.toggle(!!on, onChange, 'Mute');
    return { label, input: label.input };
  }

  // A block of the server added later (`extra`): rows of a label and a value, a link opens its place.
  function extraBlock(b) {
    const block = make('div', 'lex-person-block');
    block.dataset.block = b.id || '';
    for (const r of b.rows || []) {
      const row = make(r.url ? 'a' : 'div', 'lex-person-row' + (r.url ? ' is-link' : ''));
      if (r.url) {
        row.href = r.url;
        row.target = '_blank';
        row.rel = 'noopener';
      }
      const words = make('span', 'lex-person-words');
      words.append(make('span', 'lex-person-label', r.label || ''), r.url ? make('span', 'lex-person-value', r.value || '') : linked('lex-person-value', r.value, 'span'));
      row.appendChild(words);
      block.appendChild(row);
    }
    return block;
  }

  // ── the card ─────────────────────────────────────────────────────────────────
  function cardNode(raw, act, io) {
    const M = global.LexMessage;
    // A Profi.ru order number never shows (lex-agent-words.js, one rule): a card kept on the device before the server
    // cleaned its name may still carry it.
    const clean = (s) => (global.LexAgentWords && s ? global.LexAgentWords.withoutOrderNo(s) : s);
    const card = Object.assign({}, raw, { name: clean(raw.name), who: clean(raw.who) });
    const root = make('div', 'lex-person');
    const head = make('div', 'lex-person-head');
    const photo = make('div', 'lex-person-photo');
    photo.appendChild(M.avatar(card.name, { photo: card.photo || null, io, size: 96 }));
    head.append(photo, make('div', 'lex-person-name', card.name || ''));
    if (card.who) head.appendChild(make('div', 'lex-person-who', card.who));
    root.appendChild(head);

    // «In brief», the first block: the head of the card the database keeps about the person — four lines, a chevron,
    // the whole block opens the page of the card. A person with no card there: the words «who is this» (В7.52), whole,
    // read only, nothing to press.
    if (card.brief && card.brief.text) {
      const title = card.brief.title || 'In brief';
      const brief = make('div', 'lex-person-block lex-person-text lex-person-brief');
      const top = make('div', 'lex-person-text-head');
      top.appendChild(make('span', 'lex-person-text-title', title));
      // A block that opens the page is one button: its words stay words; the page itself has the links.
      brief.append(top, pageOf(card) ? make('div', 'lex-person-text-body', card.brief.text) : linked('lex-person-text-body', card.brief.text));
      if (pageOf(card)) {
        brief.classList.add('is-link');
        brief.setAttribute('role', 'button');
        brief.tabIndex = 0;
        brief.setAttribute('aria-label', `${title}: ${card.brief.text}. Open the card`);
        top.appendChild(icon('chevron', 16));
        brief.addEventListener('click', () => act('page'));
        brief.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          act('page');
        });
      }
      root.appendChild(brief);
    }

    // About: the person's own text from his profile.
    if (card.about && card.about.text) {
      const about = make('div', 'lex-person-block lex-person-text');
      const top = make('div', 'lex-person-text-head');
      top.appendChild(make('span', 'lex-person-text-title', 'About'));
      if (card.about.from) {
        const m = card.about.source ? mark(card.about.source, 14) : null;
        if (m) top.appendChild(m);
        top.appendChild(make('span', 'lex-person-from', card.about.from));
      }
      about.append(top, linked('lex-person-text-body', card.about.text));
      root.appendChild(about);
    }

    // Your notes: Gennady's own text about the person.
    const notes = card.notes || {};
    if (notes.can) {
      const block = make('div', 'lex-person-block lex-person-text lex-person-notes');
      const top = make('div', 'lex-person-text-head');
      top.appendChild(make('span', 'lex-person-text-title', 'Your notes'));
      const edit = make('button', 'lex-person-edit-btn');
      edit.type = 'button';
      edit.append(icon('pencil', 16), make('span', '', notes.text ? 'Edit' : 'Add a note'));
      edit.addEventListener('click', () => act('notes'));
      top.appendChild(edit);
      block.appendChild(top);
      if (notes.text) block.appendChild(linked('lex-person-text-body', notes.text));
      root.appendChild(block);
    }

    // Open the chat in: the places the person can be written to.
    if ((card.open || []).length) {
      const wrap = make('div', 'lex-person-open');
      wrap.appendChild(make('div', 'lex-person-label', 'Open the chat in'));
      const row = make('div', 'lex-person-open-row');
      for (const o of card.open) {
        const b = M.button({ label: o.label });
        const m = mark(o.channel, 18);
        if (m) b.prepend(m);
        b.setAttribute('aria-label', 'Open the chat in ' + o.label);
        b.dataset.channel = o.channel;
        b.addEventListener('click', () => global.open(o.url, '_blank', 'noopener'));
        row.appendChild(b);
      }
      wrap.appendChild(row);
      root.appendChild(wrap);
    }

    // The phone, with a button that copies it. The number itself calls (a link of Lex, lex-links.js): on the Mac —
    // through the iPhone, as a phone in a chat does.
    if (card.phone) {
      const block = make('div', 'lex-person-block');
      const row = make('div', 'lex-person-row lex-person-phone');
      const words = make('span', 'lex-person-words');
      const value = make('span', 'lex-person-value');
      const L = global.LexLinks;
      const tel = L && (L.telOf(card.phone) || (/\d/.test(card.phone) ? 'tel:' + card.phone.replace(/[^\d+]/g, '') : null));
      value.appendChild(tel ? L.anchor(card.phone, tel) : document.createTextNode(card.phone));
      words.append(make('span', 'lex-person-label', 'Phone'), value);
      const copy = make('button', 'wc-icon-btn is-44 lex-person-copy');
      copy.type = 'button';
      copy.setAttribute('aria-label', 'Copy the phone');
      copy.title = 'Copy the phone';
      copy.appendChild(icon('copy', 18));
      copy.addEventListener('click', async () => {
        const ok = await navigator.clipboard.writeText(card.phone.replace(/[^\d+]/g, '')).then(() => true, () => false);
        if (!ok) return;
        copy.replaceChildren(icon('check', 18));
        setTimeout(() => copy.replaceChildren(icon('copy', 18)), 1500);
      });
      row.append(words, copy);
      block.appendChild(row);
      root.appendChild(block);
    }

    for (const b of card.extra || []) if ((b.rows || []).length) root.appendChild(extraBlock(b));

    // A bare card (o.bare of open): the server gave none, so nothing of it is pressed — no Mute, no Delete.
    if (card.bare) return root;
    const acts = make('div', 'lex-person-block lex-person-acts');
    if (card.deleted) {
      root.appendChild(make('div', 'lex-person-note', 'Deleted from Lex. Restore brings the card and the chat back.'));
      acts.appendChild(action({ icon: 'undo', label: 'Restore contact', onClick: () => act('restore') }));
    } else {
      const sw = toggle(card.muted, (on, input) => act(on ? 'mute' : 'unmute', input));
      acts.appendChild(action({ tag: 'label', icon: 'bellOff', label: 'Mute', end: sw.label }));
      // A group of a messenger (its card from the head of its chat on the board): the chat leaves Lex, not a contact.
      acts.appendChild(action({ icon: 'trash', label: card.kind === 'group' ? 'Delete chat' : 'Delete contact', danger: true, onClick: () => act('delete') }));
    }
    root.appendChild(acts);
    return root;
  }

  // The page of the card: when the database changed it, its head, and the whole page as the common Markdown draws it —
  // the names of the sections are headings, the lines of a list are a list. Read only.
  function pageNode(card) {
    const p = pageOf(card) || {};
    const root = make('div', 'lex-person-page');
    const when = updatedWords(p.updatedAt);
    if (when) root.appendChild(make('div', 'lex-person-page-when', when));
    if (p.summary) root.appendChild(linked('lex-person-page-lead', p.summary));
    if (p.markdown && global.LexMarkdown) {
      const text = make('div', 'lex-md lex-person-page-text');
      text.appendChild(global.LexMarkdown.render(p.markdown, { lex: false }));
      root.appendChild(text);
    }
    return root;
  }

  // Your notes: a field of many lines, the words under it from the server, Cancel and Save.
  function notesNode(card, onSave, onCancel) {
    const form = make('form', 'lex-person-edit');
    form.noValidate = true;
    const field = make('textarea', 'lex-person-notes-field');
    field.value = (card.notes && card.notes.text) || '';
    field.maxLength = 4000;
    field.setAttribute('aria-label', 'Your notes');
    const err = make('div', 'lex-person-error');
    err.setAttribute('role', 'alert');
    err.hidden = true;
    const M = global.LexMessage;
    const cancel = M.button({ label: 'Cancel' });
    const save = M.button({ label: 'Save', main: true });
    save.type = 'submit';
    cancel.addEventListener('click', onCancel);
    const buttons = make('div', 'lex-person-buttons');
    buttons.append(cancel, save);
    form.append(field, make('div', 'lex-person-note', (card.notes && card.notes.hint) || 'Only you see this.'), err, buttons);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      save.disabled = true;
      err.hidden = true;
      try {
        await onSave(field.value);
      } catch (x) {
        err.textContent = (x && x.message) || 'Not saved. Try again.';
        err.hidden = false;
        save.disabled = false;
      }
    });
    setTimeout(() => field.focus(), 0);
    return form;
  }

  // Edit of the name (Gennady, 15.12.2026): «Name» 13 over one field of 44, the words under it, Cancel and Done. The
  // name is Lex's own: the database of Gennady keeps it, the messengers and Profi.ru keep theirs, no one is told.
  function nameNode(card, onSave, onCancel) {
    const form = make('form', 'lex-person-edit lex-person-rename');
    form.noValidate = true;
    const label = make('label', 'lex-person-label', 'Name');
    const field = make('input', 'lex-person-name-field');
    field.type = 'text';
    field.value = (card.edit && card.edit.name) || card.name || '';
    field.maxLength = 120;
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.setAttribute('aria-label', 'Name');
    label.appendChild(field);
    const err = make('div', 'lex-person-error');
    err.setAttribute('role', 'alert');
    err.hidden = true;
    const M = global.LexMessage;
    const cancel = M.button({ label: 'Cancel' });
    const done = M.button({ label: 'Done', main: true });
    done.type = 'submit';
    const empty = () => { done.disabled = !field.value.trim(); };
    field.addEventListener('input', empty);
    empty();
    cancel.addEventListener('click', onCancel);
    const buttons = make('div', 'lex-person-buttons');
    buttons.append(cancel, done);
    form.append(label, make('div', 'lex-person-note', RENAME_HINT), err, buttons);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!field.value.trim()) return;
      done.disabled = true;
      err.hidden = true;
      try {
        await onSave(field.value.trim());
      } catch (x) {
        err.textContent = (x && x.message) || 'Not saved. Try again.';
        err.hidden = false;
        done.disabled = false;
      }
    });
    setTimeout(() => { field.focus(); field.select(); }, 0);
    return form;
  }
  const RENAME_HINT = 'Only in Lex. Telegram, WhatsApp and Profi.ru keep their own names, and no one is told.';

  // The card in a box of the page: the sheet of open(), or the screen of the person beside a chat on the board
  // (webchat/wc-board-chat.js, «Экран сущности из шапки»). The load ladder, the notes, Mute, Delete and Restore are the same
  // in both. o — as open(), and title(words, back) — the head of the box says «Your notes» while they are edited and the
  // name of the person while the page of his card is open (null — back to its own word); `back` — what the ✕ of the box
  // does meanwhile instead of closing it (the page of the card goes back to Contact); `edit` — { label, onClick }: the
  // button «Edit» of the head, before its ✕, while the card itself stands and its name can be edited (card.edit.can).
  // named(name) — the name the card says now (a new one after Done), for a head that names the person.
  // → { card (the card on the screen now, or null), stop() — the box is gone: nothing paints into it any more }.
  function mount(box, o) {
    const UI = global.WcUI;
    let card = null;
    let editing = false;
    let paged = false;      // the page of the card stands in the box
    let cardTop = 0;        // where Contact was scrolled to when the page was opened
    let gone = false;
    // The card is read at the press: until it comes, the ladder of loading (lex-skeleton.js, В7.87) — nothing for
    // 500 ms, then the skeleton of its lines; never a word of its own.
    const busy = make('div', 'lex-person-wait');
    box.replaceChildren(busy);
    const S = global.LexSkeleton;
    let wait = null;

    const leavePage = () => {
      if (!paged) return;
      paged = false;
      if (o.title) o.title(null);
      paint();
      box.scrollTop = cardTop;
    };
    const paint = () => {
      if (gone || editing) return;
      if (paged && !pageOf(card)) { leavePage(); return; }   // the database has no card of him any more
      if (paged) {
        // a card that changed while it is read: the new words in the same place of the page
        const top = box.scrollTop;
        box.replaceChildren(pageNode(card));
        box.scrollTop = top;
        return;
      }
      box.replaceChildren(cardNode(card, act, o.io));
      // «Edit» in the head of the box (15.12.2026): the name of a person the database knows
      if (o.title) o.title(null, null, card && card.edit && card.edit.can && !card.bare && !card.deleted ? EDIT : null);
      // the name the card says now (a new one after Done): the head of the box that names the person takes it
      if (o.named && card && card.name && !card.bare) o.named(card.name);
    };
    const EDIT = { label: 'Edit', onClick: () => act('rename') };
    const fail = (e) => UI.toast((e && e.message) || 'The server of Lex did not answer.', { error: true });
    // The server's card over the one on the screen: the same card is not drawn again (what is on the screen — the tick
    // of a copied phone, the place read — stays as it is).
    const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; } };
    const take = (next) => {
      const was = card;
      card = next;
      return !(was && same(was, next));
    };

    async function mark(what, input) {
      try {
        const r = await o.call({ op: 'mark', chatKey: o.chatKey, act: what, opId: newOp() });
        card = r.card;
        paint();
      } catch (e) {
        if (input) input.checked = !input.checked;
        fail(e);
      }
    }

    async function act(what, input) {
      if (what === 'page') {
        if (!pageOf(card) || paged) return;
        cardTop = box.scrollTop;
        paged = true;
        if (o.title) o.title(card.name || o.name || 'Card', leavePage);
        paint();
        box.scrollTop = 0;
        return;
      }
      if (what === 'notes') {
        editing = true;
        if (o.title) o.title('Your notes');
        const back = () => {
          editing = false;
          if (o.title) o.title(null);
          paint();
        };
        box.replaceChildren(notesNode(card, async (text) => {
          const r = await o.call({ op: 'note', chatKey: o.chatKey, text, opId: newOp() });
          card = r.card;
          back();
        }, back));
        return;
      }
      if (what === 'rename') {
        // the name becomes a field: «Edit contact» in the head, its ✕ — Cancel, as Cancel under the field
        if (!card || !card.edit || !card.edit.can || editing) return;
        editing = true;
        const back = () => {
          editing = false;
          paint();
        };
        if (o.title) o.title('Edit contact', back, null);
        box.replaceChildren(nameNode(card, async (name) => {
          const r = await o.call({ op: 'edit', chatKey: o.chatKey, name, opId: newOp() });
          card = r.card;
          back();
        }, back));
        return;
      }
      if (what === 'delete') {
        const yes = await UI.confirm('Delete ' + firstWord(card.name) + ' from Lex?',
          'The card and the chat leave Lex. Nothing changes in the messengers.', { okText: 'Delete', danger: true });
        if (yes) await mark('delete');
        return;
      }
      await mark(what, input);
    }

    const shown = (fn) => { if (wait) wait.done(fn); else fn(); };
    let fromCopy = false;
    const copy = o.kept ? Promise.resolve(o.kept(o.chatKey)).catch(() => null) : Promise.resolve(null);
    copy.then((c) => {
      // The kept card goes on the screen only while the server's has not come; then the ladder is not climbed.
      if (c && c.card && !card) {
        card = c.card;
        fromCopy = true;
        paint();
        if (global.LexBusy && global.LexBusy.settle) global.LexBusy.settle();
      } else if (!card && S) wait = S.ladder(busy, { skeleton: () => S.list(S.settingRow, 4) });
      return o.call({ op: 'card', chatKey: o.chatKey });
    }).then((r) => {
      if (!r || !r.card) throw new Error('The server of Lex sent no card.');
      if (take(r.card)) shown(paint);
    }).catch((e) => {
      // The kept card stands: the server's word does not take it off the screen.
      if (fromCopy) { console.warn('[person] the card of', o.chatKey, 'stays from the copy:', e && e.message); return; }
      if (o.bare) {
        console.warn('[person] the card of', o.chatKey, 'did not come:', e && e.message);
        card = { name: o.bare.name || o.name || '', photo: o.bare.photo || null, who: o.bare.who || null, bare: true };
        shown(paint);
        return;
      }
      if (wait) wait.stop();
      busy.textContent = (e && e.message) || 'The server of Lex did not answer.';
    });
    // The card changed in the database while Contact or its page is open: read again and draw, with no word and no
    // ladder; the device keeps the new card (the caller's `call`). The notes being edited are not touched.
    const reread = () => o.call({ op: 'card', chatKey: o.chatKey }).then((r) => {
      if (gone || !r || !r.card) return;
      if (take(r.card)) paint();
    }).catch((e) => console.warn('[person] the card of', o.chatKey, 'was not read again:', e && e.message));
    const unfollow = o.changed ? o.changed((ids) => {
      if (gone || !card || card.bare) return null;
      const me = String(card.person || '').toLowerCase();
      if (ids && !ids.some((id) => String(id).toLowerCase() === me)) return null;
      return reread();
    }) : null;
    return {
      get card() { return card; },
      stop() { gone = true; if (wait) wait.stop(); if (unfollow) unfollow(); },
    };
  }

  function open(o) {
    const UI = global.WcUI;
    let m = null;
    let back = null;
    // The page of the card stands in the sheet: Escape goes back to Contact instead of closing the sheet.
    const onKey = (e) => {
      if (e.key !== 'Escape' || !back) return;
      e.stopPropagation();
      back();
    };
    const sheet = UI.sheet(HOST, 'Contact', [], () => {
      global.removeEventListener('keydown', onKey, true);
      const card = m && m.card;
      if (m) m.stop();
      if (card && card.deleted && o.onGone) o.onGone(card);
    });
    const frame = sheet.body.closest('.wc-sheet-card');
    const head = () => (frame ? frame.querySelector('.wc-sheet-head h2') : null);
    // …and so does its ✕.
    const x = frame ? frame.querySelector('.wc-sheet-head .wc-icon-btn') : null;
    if (x) {
      x.addEventListener('click', (e) => {
        if (!back) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        back();
      }, true);
    }
    global.addEventListener('keydown', onKey, true);
    m = mount(sheet.body, Object.assign({}, o, {
      title: (t, goBack, edit) => {
        back = goBack || null;
        const h = head();
        if (h) h.textContent = t || 'Contact';
        if (x) { x.title = back ? 'Back to Contact' : 'Close'; x.setAttribute('aria-label', x.title); }
        // «Edit» before the ✕ (15.12.2026), while the card stands and its name can be edited
        if (x) {
          const was = x.parentNode.querySelector('.lex-person-head-edit');
          if (was) was.remove();
          if (edit) x.parentNode.insertBefore(headEdit(edit), x);
          if (back && h && t === 'Edit contact') x.title = 'Cancel';
          x.setAttribute('aria-label', x.title);
        }
      },
    }));
    return sheet;
  }

  global.LexPerson = { open, mount, cardNode, pageNode, notesNode, nameNode, headEdit, firstWord, updatedWords };
})(typeof window !== 'undefined' ? window : globalThis);
