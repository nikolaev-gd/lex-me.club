// wc-board-corner.js — the window of Lex in the corner of the board takes what has no block (Gennady 09.12.2026;
// docs/spec/20-chat.md, «Что приходит снаружи», «Окно Lex — место для всего, чему нет блока»). The page and the Mac app
// (one build), the board of a window from 1100; the iPhone and a narrow window have no board and their own ways.
//
// The window with the board never shows a thing on its whole place: what comes from outside (a notification of any kind,
// a link, ?go=, a row of a list of the panel, «Sections ▸», Calendar, the place the window was closed at) opens in its
// block when the board has one (wc-board-open.js outside), and in the window of Lex in the corner when it has none.
// The window shows it as its block does, by the same painters: a chat — the live chat of the board (wc-board-chat.js,
// its feed with «New messages», its field, its buttons, the card of whom it is with); a section — the section in a tile
// (wc-board-section.js open: Calendar, New orders, Agents at an agent, Docs at a page, Extended Mind at its feed). Its own
// chat of Lex (the main chat, `lex` of the layout) stays under it.
//
// What stands in the window is a short stack over its own chat: a thing that comes while the window shows another one
// takes its place, and «‹ <the one before>» leads back to it (the last «‹» — to the chat of Lex). The window folded (L,
// Escape) lets the stack go: L raises the chat of Lex again. The stack lives in this window only (not in the layout, not
// over a reload): what came from outside is not kept as the corner's own.
//
// How it comes (Gennady 09.12.2026: «вырастая из кнопки L», as the launchers of chat do — Intercom, Crisp): the thing is
// laid in the window first, then the window grows out of the button (lex-board.js raiseLex: scale and opacity from the
// button, 200 ms, ease-out); raised already — the content changes by a dissolve of 120 ms (swapLex), the window does not
// fold. Less motion asked — at once (ios/Lex/STANDARD.md, В6).
//
// What it shows is pulled out onto the board by its head, as any open thing of a tile (09.12.2026): a chat — a chat tile, a
// section — its tile; it leaves the stack then (left), ⌘Z puts it back.
//
// create(d) — d:
//   today              the board (lex-today.js create): space, lexUp, refresh(), raiseLex(on), swapLex()
//   chat()             the chats of the board (wc-board-chat.js): guest(slot, g | null), guestSlot(slot), tell(slot, place),
//                      focusField(slot, still)
//   section()          the sections in tiles (wc-board-section.js): NAMES, open(id, spec, { up }), close(id)
//   refOf(ref)         the chat as the lists of the board name it (its title, its real key)
//   nameOf(ref)        the short name of a chat for «‹», or ''
// gives: show(thing, wanted) → true when the window shows it; back() → true when it stepped back; clear() — the stack goes
// (the window folded); holds(thing) — it stands in the window now; top() — what stands there (null — its own chat).
(function (global) {
  'use strict';

  const MAX = 8;   // things kept under the one on the screen
  const NAMES = { agents: 'Agents', news: 'News', calendar: 'Calendar', shopping: 'Shopping list', docs: 'Docs', profi: 'New orders', em: 'Extended Mind', settings: 'Settings', chats: 'Chats' };

  function create(d) {
    const LB = global.LexBoard;
    const CORNER = LB.CORNER;
    const stacks = new Map();   // space → [{ kind: 'chat', ref, place } | { kind: 'section', spec }]
    const space = () => d.today.space || 'today';
    const stackOf = (sp) => { let s = stacks.get(sp); if (!s) { s = []; stacks.set(sp, s); } return s; };
    const slotOf = (sp) => `${sp}|${CORNER}`;

    // The thing as the window holds it; null — the window cannot draw it (a folder, a block: their own blocks only).
    function entryOf(thing) {
      if (!thing) return null;
      if (thing.ref) return { kind: 'chat', ref: d.refOf ? d.refOf(thing.ref) : thing.ref, place: thing.place || null };
      if (thing.agent && thing.screen) {
        // A screen of an agent: the section Agents at it (its own main screen, or its folder of chats).
        const spec = thing.screen === 'folder' ? { section: 'agents', agent: String(thing.agent) } : { section: 'agents', agent: String(thing.agent), at: thing.screen };
        return { kind: 'section', spec };
      }
      if (thing.section && d.section() && d.section().NAMES[thing.section]) return { kind: 'section', spec: Object.assign({}, thing) };
      // A folder of chats (a link ?go=folder/…): its list, as the section «chats» of a list of the board draws it (the rows of
      // the lists, a chat pressed opens over it in the same place).
      if (thing.folder) {
        const title = String(thing.title || thing.folder).replace(/^(tab:)?folder:/, '');
        return { kind: 'section', spec: { section: 'chats', title, chats: { what: 'all', kind: 'folder', ref: { folder: thing.folder }, title } } };
      }
      return null;
    }
    const keyOf = (e) => (e.kind === 'chat' ? `c:${LB.refKey(e.ref)}` : `s:${e.spec.section}:${e.spec.agent || ''}:${e.spec.at || ''}:${e.spec.page || ''}:${(e.spec.chats && e.spec.chats.ref && e.spec.chats.ref.folder) || ''}`);
    function nameOf(e) {
      if (!e) return 'Lex';
      if (e.kind === 'section') return (e.spec.agent && e.spec.title) || (e.spec.chats && e.spec.chats.title) || NAMES[e.spec.section] || 'Section';
      const n = d.nameOf ? d.nameOf(e.ref) : '';
      return n || String(e.ref.title || '').split(/\s[|·]\s/)[0].trim() || 'Chat';
    }
    const top = () => { const s = stacks.get(space()); return s && s.length ? s[s.length - 1] : null; };

    // What the window shows: the top of the stack over its own chat; «‹» names the one under it.
    function paint() {
      const sp = space();
      const s = stackOf(sp);
      const t = s.length ? s[s.length - 1] : null;
      const backTo = nameOf(s.length > 1 ? s[s.length - 2] : null);
      const sec = d.section();
      const chat = d.chat();
      if (sec) {
        if (t && t.kind === 'section') sec.open(CORNER, Object.assign({}, t.spec, { back: backTo }), { up: () => back(), left: () => left(t) });
        else sec.close(CORNER);
      }
      if (chat) chat.guest(slotOf(sp), t && t.kind === 'chat' ? { ref: t.ref, back: () => back(), backTo, left: () => left(t) } : null);
      d.today.refresh();
    }
    // The cursor into the field of the chat that stands in the window (a section keeps the keys where they are).
    function focus(wanted) {
      const chat = d.chat();
      const t = top();
      if (!chat || !t || t.kind !== 'chat') return;
      const slot = chat.guestSlot(slotOf(space()));
      if (!slot) return;
      if (t.place && chat.tell) chat.tell(slot, t.place);
      if (chat.focusField) chat.focusField(slot, wanted);
    }

    function show(thing, wanted) {
      const e = entryOf(thing);
      if (!e) return false;
      const s = stackOf(space());
      const was = s.length ? s[s.length - 1] : null;
      const same = !!was && keyOf(was) === keyOf(e);
      if (same) Object.assign(was, e.kind === 'chat' ? { place: e.place } : { spec: e.spec });
      else {
        // The same thing deeper in the stack comes up from there (no second copy of it under «‹»).
        const i = s.findIndex((x) => keyOf(x) === keyOf(e));
        if (i >= 0) s.splice(i, 1);
        s.push(e);
        if (s.length > MAX) s.splice(0, s.length - MAX);
      }
      const up = !!d.today.lexUp;
      // Laid in the window first, then it rises (or, raised already, its content changes): no empty chat of Lex seen first.
      paint();
      if (!up) d.today.raiseLex(true);
      else if (!same && d.today.swapLex) d.today.swapLex();
      focus(wanted);
      return true;
    }
    // «‹» of the thing in the window: the one under it (the last — the chat of Lex).
    function back() {
      const s = stacks.get(space());
      if (!s || !s.length) return false;
      s.pop();
      paint();
      if (d.today.swapLex) d.today.swapLex();
      focus();
      return true;
    }
    // Pulled out of the window onto the board as a block (Gennady 09.12.2026: «всё, что в нём стоит, … вытащить на доску
    // блоком»; lex-board.js — the head of what the window shows, as a row or a head of a tile): it leaves the stack — the
    // window shows the one under it, or folds when none is left (as when its own chat is pulled out). → what undoes it.
    function left(e) {
      const sp = space();
      const s = stacks.get(sp);
      const i = s ? s.indexOf(e) : -1;
      if (i < 0) return null;
      s.splice(i, 1);
      if (s.length) { paint(); if (d.today.swapLex) d.today.swapLex(); } else if (d.today.lexUp) d.today.raiseLex(false); else paint();
      return () => { if (space() !== sp) return; s.push(e); paint(); if (!d.today.lexUp) d.today.raiseLex(true); };
    }
    // The window folded: the stack goes; the window shows the chat of Lex when it is raised again. Drawn after the turn: a
    // fold may come from inside a drawing of the board (lex-board.js paintLex).
    function clear() {
      const sp = space();
      const s = stacks.get(sp);
      if (!s || !s.length) return;
      s.length = 0;
      Promise.resolve().then(() => { if (space() === sp && !s.length) paint(); });
    }
    function holds(thing) {
      const e = entryOf(thing);
      const t = top();
      return !!(e && t && keyOf(e) === keyOf(t));
    }
    return { show, back, clear, holds, top, _stack: () => (stacks.get(space()) || []).slice() };
  }

  global.WcBoardCorner = { create };
})(typeof window !== 'undefined' ? window : globalThis);
