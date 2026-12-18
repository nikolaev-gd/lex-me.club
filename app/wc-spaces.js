// wc-spaces.js — the spaces of the main page of a wide window (zahod 4 of docs/archive/PLAN-HOME-BLOCKS.md, decision 5;
// docs/spec/20-chat.md, «Пространства»; ios/Lex/STANDARD.md В7.102). The page and the Mac app (one build); the iPhone and
// the extension have none.
//
// A space is a board of tiles of its own (lex-board.js): its own layout, undo and versions. The main one is «Lex» (its id
// is 'today', the key of its layout): always there, its entry on the rail is the mark of Lex. The other built in ones —
// People (the chats of the people: Flow and Messengers in one, 29.11.2026), Agents, Docs, News — and the section Calendar,
// which stands on the rail among them (its own screen). People, Agents, Docs and Calendar always stand (07.12.2026: the
// things from outside go to them); News can be taken off the rail (30.11.2026): Delete in the entry's own menu, back by
// undo or «Removed» in ⋯ of the thin bar. Gennady makes his own: «New space» in the rail or in ⋯ asks its name and its mark first (the designer's dialog,
// 29.11.2026), Rename and Delete in the entry's own menu. The section Docs opens from its tiles.
//
// Where the list lives. The layout of each space is a key of `user_settings.data.homeLayout` (home_layout.sql: the key is
// any name of `^[a-z][a-z0-9_-]{0,31}$`, the server checks no list), so a space needs no server change: its layout is the
// key of its id. The list of the own spaces and the built in entries taken off the rail are one more key of the same object
// — `homeLayout.spaces`, written by the same door (`lex_home_layout_put`) as `{ cols: [], spaces: [{ id, name, icon }],
// hidden: [id] }`: the door keeps any object with `cols`, and the signal «home_layout» (id 'spaces') brings a change to
// every window. A deleted space leaves only the list, one taken off the rail only gets its id into `hidden`: the layout
// stays under its key, so undo brings the space back whole, after a reload too. Every change is made on the list as it
// stands now — one change and its undo never carry another's back.
//
//   WcSpaces.BUILTIN, FIXED, HIDEABLE, KEY, isOwnId(id)
//   WcSpaces.ownOf(stored)          → the own spaces of what the door gave: [{ id, name, icon }], valid and once each
//   WcSpaces.hiddenOf(stored)       → the built in entries taken off the rail: [id], known and once each (never 'today')
//   WcSpaces.add(own, name, icon)         → { own, id }   — pure: a new list, or null when the change cannot be made
//   WcSpaces.taken(own, name, except, hidden) → another space on the rail has that name
//   WcSpaces.rename(own, id, name)  → own
//   WcSpaces.remove(own, id)        → { own, entry, index }
//   WcSpaces.restore(own, entry, index) → own
//   WcSpaces.hide(hidden, id), unhide(hidden, id) → hidden
//   WcSpaces.store({ read(show), put(body), signals, onList() })
//        → { list (on the rail, built in and own: [{ id, name, own }]), ready, hidden, removed ([{ id, name }]), has(id),
//            isBuiltin(id), nameOf(id), taken(name, except), add(name) → id, rename(id, name) → the old name, remove(id) →
//            { entry, index }, restore(entry, index), hide(id), unhide(id), load(), watch(), unwatch() }
//        ready — the copy of this device or the server said what is on the rail: till then the list is the main board and
//        nothing else, so that what was taken off never shows for a frame of the start.
(function (global) {
  'use strict';

  // The places of the sidebar (18.12.2026, Gennady: the sidebar as Claude's): Main, «Ждёт тебя», People, Agents, Docs, News
  // (an account with the section News), then his own. Every built in one can be renamed and hidden (the menu of its row);
  // a hidden one comes back by «Show …» in the menu of «New space». Its name of his own is kept in `names`.
  const BUILTIN = Object.freeze([
    Object.freeze({ id: 'today', name: 'Main' }),
    Object.freeze({ id: 'wait', name: 'Ждёт тебя' }),
    Object.freeze({ id: 'people', name: 'People' }),
    Object.freeze({ id: 'agents', name: 'Agents' }),
    Object.freeze({ id: 'docs', name: 'Docs' }),
    Object.freeze({ id: 'news', name: 'News' }),
  ]);
  // None stays whatever he does (each place can be hidden, 18.12.2026).
  const FIXED = Object.freeze([]);
  const HIDEABLE = BUILTIN;
  const KEY = 'spaces';
  // The id of an own space: a key of homeLayout (home_layout.sql), never one of the built in or the list's own key.
  const ID = /^s[a-z0-9]{4,24}$/;
  const MAX_OWN = 24;
  const NAME_MAX = 40;
  // The mark of an own space (lex-section.js SPACE_ICONS): a word; an unknown one draws the four tiles.
  const ICON = /^[a-z]{2,16}$/;
  const iconOf = (v) => (ICON.test(String(v || '')) ? String(v) : 'space');
  const isOwnId = (id) => ID.test(String(id || '')) && id !== KEY;
  const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch (_) { return false; } };

  const listOf = (stored, key) => (stored && typeof stored === 'object'
    ? (stored.layout && Array.isArray(stored.layout[key]) ? stored.layout[key] : (Array.isArray(stored[key]) ? stored[key] : []))
    : []);
  function hiddenOf(stored) {
    const raw = listOf(stored, 'hidden');
    return HIDEABLE.map((s) => s.id).filter((id) => raw.includes(id));
  }
  function hide(hidden, id) {
    return HIDEABLE.some((s) => s.id === id) && !hidden.includes(id) ? hiddenOf({ hidden: hidden.concat([id]) }) : null;
  }
  const unhide = (hidden, id) => (hidden.includes(id) ? hidden.filter((x) => x !== id) : null);
  // The names he gave the built in places: { id: name }.
  function namesOf(stored) {
    const raw = stored && typeof stored === 'object' ? (stored.layout && stored.layout.names) || stored.names : null;
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const s of BUILTIN) { const n = clean(raw[s.id]); if (n) out[s.id] = n; }
    return out;
  }
  function ownOf(stored) {
    const raw = listOf(stored, 'spaces');
    const seen = new Set();
    const out = [];
    for (const s of raw) {
      if (!s || typeof s !== 'object' || !isOwnId(s.id) || seen.has(s.id)) continue;
      seen.add(s.id);
      out.push({ id: s.id, name: clean(s.name) || 'Space', icon: iconOf(s.icon) });
      if (out.length >= MAX_OWN) break;
    }
    return out;
  }
  const newId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // No name is taken (Gennady 08.12.2026): two spaces may have one name.
  const taken = () => false;
  function add(own, name, icon) {
    if (own.length >= MAX_OWN) return null;
    let id = newId();
    while (own.some((s) => s.id === id)) id = newId();
    return { own: own.concat([{ id, name: clean(name) || 'New space', icon: iconOf(icon) }]), id };
  }
  function rename(own, id, name) {
    const n = clean(name);
    const i = own.findIndex((s) => s.id === id);
    if (i < 0 || !n || own[i].name === n) return null;
    const out = own.map((s) => ({ ...s }));
    out[i].name = n;
    return out;
  }
  function remove(own, id) {
    const index = own.findIndex((s) => s.id === id);
    if (index < 0) return null;
    const out = own.slice();
    const [entry] = out.splice(index, 1);
    return { own: out, entry: { ...entry }, index };
  }
  function restore(own, entry, index) {
    if (!entry || !isOwnId(entry.id) || own.some((s) => s.id === entry.id)) return null;
    const out = own.slice();
    out.splice(Math.max(0, Math.min(Number(index) || 0, out.length)), 0, { id: entry.id, name: clean(entry.name) || 'Space', icon: iconOf(entry.icon) });
    return out;
  }

  // ── The list in the account ──────────────────────────────────────────────────────────────────────────────────────
  function store(o) {
    const by = `w${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    let own = [];
    let hidden = [];
    let names = {};
    let ready = false;      // the copy or the server said the list
    let fresh = false;      // the server's answer came (the copy draws only the first frame)
    let rev = 0;
    let dirty = null;       // the list not written yet
    let putting = null;
    let reading = null;

    function show(nextOwn, nextHidden, nextNames) {
      const nn = nextNames || names;
      if (ready && same(nextOwn, own) && same(nextHidden, hidden) && same(nn, names)) return;
      ready = true;
      own = nextOwn;
      hidden = nextHidden;
      names = nn;
      if (o.onList) o.onList();
    }
    function load() {
      if (reading) return reading;
      reading = Promise.resolve(o.read((v, isFresh) => {
        if (dirty) return;   // a change of this window not written yet stands over everything read
        if (!isFresh && fresh) return;
        if (isFresh) {
          const n = Number(v && v.rev) || 0;
          if (fresh && n < rev) return;
          fresh = true;
          rev = n;
        }
        show(ownOf(v), hiddenOf(v), namesOf(v));
      })).catch((e) => { console.warn('[spaces] read:', e && e.message); })
        // Nothing came (no copy, no server): the list as it is, all of it on the rail.
        .finally(() => { reading = null; if (!ready) show(own, hidden); });
      return reading;
    }
    function flush() {
      if (putting || !dirty) return putting;
      const d = dirty;
      putting = Promise.resolve(o.put({ p_space: KEY, p_layout: { cols: [], spaces: d.own, hidden: d.hidden, names: d.names }, p_label: d.label || '', p_by: by }))
        .then((v) => {
          if (dirty === d) dirty = null;
          // A read asked before this write and answered after it is older than what stands (rev).
          if (v && typeof v === 'object') { rev = Number(v.rev) || rev; fresh = true; }
        }, (e) => { console.warn('[spaces] write:', e && e.message); })
        .finally(() => { putting = null; if (dirty && dirty !== d) flush(); });
      return putting;
    }
    function write(nextOwn, nextHidden, label, nextNames) {
      if (!nextOwn || !nextHidden) return false;
      show(nextOwn, nextHidden, nextNames);
      dirty = { own: nextOwn.map((s) => ({ ...s })), hidden: nextHidden.slice(), names: Object.assign({}, names), label };
      flush();
      return true;
    }
    // Before the list is known only Main stands (what he hid never shows for a frame of the start).
    const shown = (id) => (ready ? !hidden.includes(id) : id === 'today');
    const builtinName = (s) => names[s.id] || s.name;

    const S = global.LexSection;
    const frame = S && o.signals ? S.createFrame({
      title: 'Spaces', signals: o.signals, events: ['home_layout'],
      check: (signal) => {
        if (dirty) flush();
        const p = signal && signal.payload;
        if (p && p.id && p.id !== KEY) return null;
        if (p && p.by === by && Number(p.rev) <= rev) return null;
        return load();
      },
    }) : null;
    let watched = false;

    return {
      get ready() { return ready; },
      get hidden() { return hidden.slice(); },
      get removed() { return HIDEABLE.filter((s) => hidden.includes(s.id)).map((s) => ({ id: s.id, name: builtinName(s) })); },
      get list() { return BUILTIN.filter((s) => shown(s.id)).map((s) => ({ id: s.id, name: builtinName(s), own: false })).concat(own.map((s) => ({ id: s.id, name: s.name, icon: s.icon, own: true }))); },
      has: (id) => BUILTIN.some((s) => s.id === id && shown(id)) || own.some((s) => s.id === id),
      nameOf(id) {
        const b = BUILTIN.find((x) => x.id === id);
        if (b) return builtinName(b);
        const s = own.find((x) => x.id === id);
        return s ? s.name : '';
      },
      isBuiltin: (id) => BUILTIN.some((s) => s.id === id),
      isOwn: (id) => own.some((s) => s.id === id),
      taken: (name, except) => taken(own, name, except, hidden),
      add(name, icon) {
        const r = add(own, name, icon);
        if (!r || !write(r.own, hidden, 'New space')) return null;
        return r.id;
      },
      rename(id, name) {
        const b = BUILTIN.find((x) => x.id === id);
        if (b) {
          const n = clean(name);
          const was = builtinName(b);
          if (!n || n === was) return null;
          const next = Object.assign({}, names);
          if (n === b.name) delete next[id]; else next[id] = n;
          return write(own, hidden, 'Renamed a place', next) ? was : null;
        }
        const was = (own.find((s) => s.id === id) || {}).name;
        const next = rename(own, id, name);
        return next && write(next, hidden, 'Renamed a space') ? was : null;
      },
      remove(id) {
        const r = remove(own, id);
        if (!r || !write(r.own, hidden, 'Deleted a space')) return null;
        return { entry: r.entry, index: r.index };
      },
      restore(entry, index) { return write(restore(own, entry, index), hidden, 'Undo'); },
      hide(id) { return write(own, hide(hidden, id), 'Hid a place'); },
      unhide(id) { return write(own, unhide(hidden, id), 'Returned a space'); },
      load,
      watch() { if (frame && !watched) { watched = true; frame.watch(); } },
      unwatch() { if (frame && watched) { watched = false; frame.unwatch(); } },
    };
  }

  global.WcSpaces = { BUILTIN, FIXED, HIDEABLE, KEY, isOwnId, ownOf, hiddenOf, hide, unhide, taken, add, rename, remove, restore, store };
})(typeof window !== 'undefined' ? window : globalThis);
