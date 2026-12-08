// wc-board-open.js — where a press inside a tile of the board opens: in that tile, and only there (Gennady 04.12.2026,
// about a Small chat tile that went on the whole board: «у нас не должно быть интерфейсов целых экранов … чтобы это
// соответствовало логике, духу … блочной системы»; docs/spec/20-chat.md, «Всё открывается внутри блока»;
// docs/DESIGN-RULES.md). The page and the Mac app (one build); the iPhone and a window narrower than 1100 (no board) have
// their own ways and are not touched here.
//
// The model: window → space → board 4 × 2 → tile → the path inside the tile. A press inside a tile opens only as the next
// level of that tile's own path, «‹» back; it never changes the board, the space or the window — no tile is put on the
// whole board by it, no tile is added beside, no other tile is lit (also when the same chat stands as a tile elsewhere).
// The size of a tile changes how much of it is shown, never what a press does: every tile is live at each of the four
// sizes — a Small chat tile has its feed and its field working in place; a list of any size is a unit «list + open»
// (columns when wide, a stack with «‹» when narrow, wc-board-unit.js); a tile that is no unit shows the chat pressed in it
// in its own place («Your move»), and a section asked by its rows over itself (wc-board-section.js open). As in the
// list–detail of Android and Apple: narrow — the detail stacks in place with its back; wide — columns.
// Side by side only by Gennady's own act: a row or a head pulled out to a free cell, a tile widened (lex-board.js). The
// whole board only by his own act: a double click on the empty place of a head, ⋯ → «Full screen»; Escape and «‹» bring
// the tile back with what stood in it.
// What comes from outside the board — a notification (the Mac's too), a lex:// link (one pressed inside a chat tile too),
// «Forward to…» a person with no tile, ⌘2, «Sections ▸» of the rail, a row of a list of the panel, the chat of Lex the
// board cannot name, the place where the window was closed — is decided here too, by outside(thing), one rule for every
// way in (Gennady 07.12.2026; docs/spec/20-chat.md, «Что приходит снаружи»). The board never gets a fifth column and never
// moves for it, and the window with the board never shows a thing on its whole place (Gennady 09.12.2026: «на всё окно»
// does not exist there any more):
//   1. it stands open in a tile of the board on the screen (a chat tile, a unit with it open, a section tile; a chat of an
//      agent — any block of that agent) → that tile is lit (blinks), nothing else changes;
//   2. else another window of the Mac app holds it, or shows its space → that window comes up and opens it (elsewhere);
//   3. else the space of its unit — People (the people's chats, a client of Profi.ru, «Who is it»), Agents (the agents'
//      chats, the alerts of Агент Профи, New orders, Extended Mind, the chats of Lex), Docs — on the screen, then: it stands
//      there (a list of a unit there names it) → lit; an empty cell → a new Small tile there, lit; no cell → inside the
//      main block on the left of that space (the messenger, the agents, the pages) when that block holds such things, lit;
//      its «‹» leads back to what stood there;
//   4. no block for it — no space of its own (Calendar), the main block does not take it (a chat of Lex in Agents, a chat
//      of a person no list of the messenger names), a window of one space with no free cell — it opens in the window of
//      Lex in the corner (corner: the button L raised, the thing drawn by the same painters as in its block; «‹» back to
//      what the window showed before).
//   A window of one space (the Mac app, ?window=space) never leaves its space (Gennady 08.12.2026: a link to Агент Профи
//   pressed in the window of People turned that window into Agents, the agent where the messenger stood): a thing of
//   another space goes, at step 2, to the window that shows that space, else to the main window, which does step 3 there;
//   with no window to take it (no Mac app) — a free cell of its own board, else the window of Lex in its corner.
// Before it (04.12–07.12.2026) a thing not on the board opened in a temporary panel on the right with «Pin as block»;
// 07.12–09.12.2026 a thing with no block went on the whole place of the window with «‹ Back to <space>».
//
// Pure: unit(dims) — a list tile of that size is a unit (any size on the board); live(dims) — a tile of that size shows
// what is open in it live (any size on the board): the two size rules every kind of tile asks, instead of gates of its own.
// create(d) — d:
//   board()                  the board is on the screen (the wide window in the mode Today)
//   unitPress(id, row, ref)  a row of a unit pressed (wc-board-unit.js press) → true when its path took it
//   chatIn(id, ref)          the chat in that tile (wc-board-chat.js openIn: the tab of a chat tile, the chat of a tile that
//                            is no unit, the column of a unit) → true when it stands there
//   section(id, spec)        a section over that tile (wc-board-section.js open) → true when it stands there
//   page(id, pageId)         a page of Docs in that tile (the unit of Docs picks it, else the section Docs over the tile)
//   lit(thing, wanted, home) a thing from outside that stands on the board on the screen: shown there and lit → true; home —
//                            the board is its own space's (a list there that names it takes it too)
//   spaceOf(thing)           the space of its unit ('people', 'agents', 'docs' …), or null
//   elsewhere(thing, space)  another window holds it or shows that space — or, from a window of one space, the main window
//                            for a thing of another space: it came up there → true (the Mac app; else none)
//   stays(space)             this window keeps its own space and cannot show that one (a window of one space)
//   toSpace(space, wanted, thing) that space on the screen, drawn and known, its lists read → true
//   place(thing, wanted)     a new Small tile in a free cell of the board on the screen, lit → true
//   main(thing, wanted)      inside the main block of the space on the screen, lit → true
//   corner(thing, wanted)    in the window of Lex in the corner of the board on the screen, raised → true
// gives: press(id, what) → true when the tile took it; false — not on the board, or the tile cannot (its caller then does
// what a window without a board does); outside(thing, wanted) → a promise: true when a board shows it (or another press came
// meanwhile), false — no board on the screen, or not even the window of Lex can draw it. what: { ref, row? , named? } a chat (named false — the board cannot name its place:
// only a unit's row takes it); { section, … } a section (the spec of wc-board-section.js open); { page } a page of Docs.
(function (global) {
  'use strict';

  const unit = (dims) => !!dims;
  const live = (dims) => !!dims;

  function create(d) {
    const on = () => { try { return !!(d.board && d.board()); } catch (_) { return false; } };
    function press(id, what) {
      if (!id || !what || !on()) return false;
      if (what.ref) {
        if (what.row && d.unitPress && d.unitPress(id, what.row, what.ref)) return true;
        if (what.named === false) return false;
        return !!(d.chatIn && d.chatIn(id, what.ref));
      }
      if (what.page) return !!(d.page && d.page(id, what.page));
      if (what.section) return !!(d.section && d.section(id, what));
      return false;
    }
    async function outside(thing, wanted) {
      const still = () => (wanted ? wanted() : true);
      if (!thing || !on()) return false;
      // No block for it: the window of Lex in the corner of the board on the screen.
      const corner = async () => (!still() || !!(d.corner && await d.corner(thing, wanted)) || !still());
      if (d.lit && d.lit(thing, wanted, false)) return true;
      const sp = d.spaceOf ? d.spaceOf(thing) : null;
      if (!sp) return corner();
      if (d.elsewhere && d.elsewhere(thing, sp)) return true;
      // A window of one space with no other window to take it: a free cell here, never another space here.
      if (d.stays && d.stays(sp)) {
        if (d.place && await d.place(thing, wanted)) return true;
        return corner();
      }
      if (!d.toSpace || !await d.toSpace(sp, wanted, thing)) return !still();
      if (!still()) return true;
      if (d.lit && d.lit(thing, wanted, true)) return true;
      if (d.place && await d.place(thing, wanted)) return true;
      if (d.main && await d.main(thing, wanted)) return true;
      return corner();
    }
    return { press, outside, unit, live };
  }

  global.WcBoardOpen = { create, unit, live };
})(typeof window !== 'undefined' ? window : globalThis);
