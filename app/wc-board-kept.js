// wc-board-kept.js — what stands open in the blocks of a place, kept on this device (docs/spec/20-chat.md, «Открытое не
// теряется»; Gennady 30.11.2026). The page and the Mac app (one build); the iPhone has its own stack.
//
// The layout of the account keeps where a tile stands and the path of a unit. What is open over it is this device's: the
// screen in a unit and what is inside it, the section over a tile, a screen inside a section, the tab of a merged chat
// tile, a chat pressed in a list that is no unit, the tab of a small Messengers, the branches open in the tree of Docs, the
// words of ⌘F. After a reload they stand again. Menus, sheets, the whole board and words not sent are not kept here (the
// drafts have a way of their own).
//
// One record per block — localStorage `lexBlockOpen:<account>|<place>|<id of the block>` —, a part per owner
// ('unit', 'chat', 'list', 'sec', 'ent'). Two windows of one space: the last press wins; a window that only draws writes
// nothing. Nothing is written before the tile has read its record (a tile drawn before its layout is known), and a tile
// off the board takes its record with it.
//
// create(d) — d: account() → the id of the account or ''; ready(space) → the layout of that space is known; storage (checks)
// gives: take(slot, part) → the value kept, once per tile and part of this window (undefined — not yet: ask again at the
//        next drawing; null — nothing kept), write(slot, part, value | null), prune(space, ids)
(function (global) {
  'use strict';

  const PREFIX = 'lexBlockOpen:';
  const MAX = 8000;        // of one record: a state that does not fit is not kept
  // The records of the board of before (18.12.2026: a block keeps the id of its tile, so a record moves as it is): moved
  // once under the new prefix and removed. Goes with the second release, with the carry of the layouts of before.
  const OLD_PREFIX = 'lexTileOpen:';
  function moveOld(s) {
    try {
      for (let i = s.length - 1; i >= 0; i -= 1) {
        const key = s.key(i);
        if (!key || !key.startsWith(OLD_PREFIX)) continue;
        const to = PREFIX + key.slice(OLD_PREFIX.length);
        if (s.getItem(to) == null) s.setItem(to, s.getItem(key));
        s.removeItem(key);
      }
    } catch (e) { console.warn('[board-kept] move:', e && e.message); }
  }

  function create(d) {
    const taken = new Map();   // `${slot}#${part}` → the value as text, as this window knows it
    const store = () => { try { return d.storage || global.localStorage || null; } catch (_) { return null; } };
    { const s0 = store(); if (s0) moveOld(s0); }
    const keyOf = (slot) => { const a = d.account(); return a ? `${PREFIX}${a}|${slot}` : ''; };
    function read(slot) {
      const key = keyOf(slot);
      const s = key && store();
      try { const v = s ? JSON.parse(s.getItem(key) || 'null') : null; return v && typeof v === 'object' ? v : {}; } catch (_) { return {}; }
    }
    function put(slot, rec) {
      const key = keyOf(slot);
      const s = key && store();
      if (!s) return;
      try {
        const text = JSON.stringify(rec);
        if (text === '{}' || text.length > MAX) s.removeItem(key); else s.setItem(key, text);
      } catch (e) { console.warn('[board-kept]', e && e.message); }
    }
    let pruned = '';
    const born = Date.now();
    const seen = new Set();   // the slots this window saw on a board
    return {
      take(slot, part) {
        const k = `${slot}#${part}`;
        if (taken.has(k)) return null;
        if (!d.ready(slot.slice(0, slot.indexOf('|'))) || !d.account()) return undefined;
        const v = read(slot)[part];
        taken.set(k, v == null ? '' : JSON.stringify(v));
        return v == null ? null : v;
      },
      write(slot, part, value) {
        const k = `${slot}#${part}`;
        if (!taken.has(k)) return;
        const text = value == null ? '' : JSON.stringify(value);
        if (taken.get(k) === text) return;
        taken.set(k, text);
        const rec = read(slot);
        if (text) rec[part] = value; else delete rec[part];
        put(slot, rec);
      },
      prune(space, ids) {
        if (!d.ready(space) || !d.account()) return;
        // The copy of the layout may be older than the server's: at the start only what this window saw on the board and
        // sees no more goes, what is left of other days a minute later.
        const all = Date.now() - born > 60000;
        const now = `${all ? 1 : 0}:${space}:${ids.join(',')}`;
        if (now === pruned) return;
        pruned = now;
        for (const id of ids) seen.add(`${space}|${id}`);
        const s = store();
        if (!s) return;
        const head = keyOf(`${space}|`);
        const have = new Set(ids);
        try {
          for (let i = s.length - 1; i >= 0; i -= 1) {
            const key = s.key(i);
            if (key && key.startsWith(head) && !have.has(key.slice(head.length)) && (all || seen.has(`${space}|${key.slice(head.length)}`))) s.removeItem(key);
          }
        } catch (e) { console.warn('[board-kept]', e && e.message); }
        for (const k of [...taken.keys()]) if (k.startsWith(`${space}|`) && !have.has(k.slice(space.length + 1, k.lastIndexOf('#')))) taken.delete(k);
      },
    };
  }

  global.WcBoardKept = { create, PREFIX };
})(typeof window !== 'undefined' ? window : globalThis);
