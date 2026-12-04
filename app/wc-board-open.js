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
// «Forward to…» a person with no tile, ⌘2, «Sections ▸» of the rail, the chat of Lex the board cannot name — is decided
// here too, by outside(thing) (Gennady 04.12.2026, rule 3, «Хорошо, сделай»; docs/spec/20-chat.md, «Что приходит
// снаружи»): it stands on the board of the space on the screen — its tile is lit and shows the right place (wc-app.js
// lightThing, the order of before: a chat tile, a unit, a section); it does not — it opens in the ONE temporary panel on
// the right (webchat/wc-board-peek.js), the board narrower beside it and usable; the next one replaces what the panel
// shows. Lex never adds a tile by itself: «Pin as block» in the panel is Gennady's own act. Before it a thing not on the
// board was put as a new Small tile in the first free cell, and a full board opened it on the whole place with the toast
// «The board is full. Remove a block to make room.».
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
//   lit(thing, wanted)       a thing from outside that stands on the board (or in the panel already): shown there → true
//   peek(thing, wanted)      the thing in the temporary panel → true when it stands there
// gives: press(id, what) → true when the tile took it; false — not on the board, or the tile cannot (its caller then does
// what a window without a board does); outside(thing, wanted) → true when the board or the panel shows it, false — no
// board on the screen (the caller does what a window without a board does). what: { ref, row? , named? } a chat (named false — the board cannot name its place:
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
    function outside(thing, wanted) {
      if (!thing || !on()) return false;
      if (d.lit && d.lit(thing, wanted)) return true;
      return !!(d.peek && d.peek(thing, wanted));
    }
    return { press, outside, unit, live };
  }

  global.WcBoardOpen = { create, unit, live };
})(typeof window !== 'undefined' ? window : globalThis);
