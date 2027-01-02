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
// ?go=, «Forward to…» a person with no tile, a row of a list of the panel, the chat of Lex the board cannot name, the place
// where the window was closed — is decided here too, by outside(thing), one rule for every way in. Gennady 09.12.2026 (his
// windows of the Mac app stand on different desktops of macOS, one on People, another on Lex): the board never changes for
// it — no space switched to, no new tile in a free cell, no main block taken over, nothing looked for on other spaces;
// and nothing on the whole place of the window:
//   1. a link, a button of Lex: a block of it stands open on the board on the screen of this window (a chat tile, a unit with it
//      open, a section tile; a chat of an agent — a block of that agent) → that block is lit (blinks), nothing else changes;
//   2. else it stands on the screen of another window of the Mac app → that window comes up (macOS switches to its desktop) and
//      shows it there (elsewhere; the click itself is routed so already by wc-app.js whereNow);
//   3. else — alone on the plain screen of this window (alone; Gennady 01.01.2027: what he pinned changes only by his own hand;
//      wc-screens.js), the calendar — on its own screen. 18–31.12.2026: a block on the right of the place on the screen.
//   A page in a browser (one window) — 1 and 3.
// A notification (01.01.2027) goes past 1: pressed, it is a press on the row of its chat in the list — that chat alone, also when a
// screen of his in front of him holds it («чтобы как обычно открывался вот в списке… как будто бы я в Телеграме перешёл на сообщение»).
// Before it: 04.12–07.12.2026 a temporary panel on the right with «Pin as block»; 07.12–09.12.2026 the space of the thing
// on the screen, a free cell, the main block, and the whole place of the window; 09.12.2026 (morning) the same with the
// window of Lex instead of the whole place.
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
//   lit(thing, wanted)       a block of it stands open on the board on the screen: shown there and lit → true
//   one()                    the window of one place: it has no other screen, a notification is lit in it too
//   elsewhere(thing)         a block of it stands on the screen of another window: it came up there → true (the Mac app)
//   alone(thing, wanted)     the thing alone on the plain screen, lit → true
// gives: press(id, what) → true when the tile took it; false — not on the board, or the tile cannot (its caller then does
// what a window without a board does); outside(thing, wanted, notified) → a promise: true when a board shows it (or another press came
// meanwhile), false — no board on the screen, or no block can draw it. what: { ref, row? , named? } a chat (named false — the board cannot name its place:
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
    async function outside(thing, wanted, notified) {
      const still = () => (wanted ? wanted() : true);
      if (!thing || !on()) return false;
      if ((!notified || (d.one && d.one())) && d.lit && d.lit(thing, wanted)) return true;
      if (d.elsewhere && d.elsewhere(thing)) return true;
      // No block for it on any screen: alone on the plain screen of this window (01.01.2027).
      return !still() || !!(d.alone && await d.alone(thing, wanted)) || !still();
    }
    return { press, outside, unit, live };
  }

  global.WcBoardOpen = { create, unit, live };
})(typeof window !== 'undefined' ? window : globalThis);
