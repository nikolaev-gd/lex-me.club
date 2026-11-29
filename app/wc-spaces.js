// wc-spaces.js — the spaces of the main page of a wide window (zahod 4 of docs/PLAN-HOME-BLOCKS.md, decision 5;
// docs/spec/20-chat.md, «Пространства»; ios/Lex/STANDARD.md В7.102). The page and the Mac app (one build); the iPhone and
// the extension have none.
//
// A space is a board of tiles of its own (lex-board.js): its own layout, undo and versions. Three are built in and always
// there — Today, People (the chats of the people: Flow and Messengers in one, 29.11.2026), Agents, Docs, News — and Gennady makes
// his own: «New space» in the rail or in ⋯ of the thin bar asks its name and its mark first (the designer's dialog,
// 29.11.2026), Rename and Delete in the entry's own menu. Calendar stays a section on the rail (its own screen); the
// section Docs opens from its tiles.
//
// Where the list lives. The layout of each space is a key of `user_settings.data.homeLayout` (home_layout.sql: the key is
// any name of `^[a-z][a-z0-9_-]{0,31}$`, the server checks no list), so a space needs no server change: its layout is the
// key of its id. The list of the own spaces is one more key of the same object — `homeLayout.spaces`, written by the same
// door (`lex_home_layout_put`) as `{ cols: [], spaces: [{ id, name, icon }] }`: the door keeps any object with `cols`, and the
// signal «home_layout» (id 'spaces') brings a change to every window. A deleted space leaves only the list: its layout
// stays under its key, so undo brings the space back whole, after a reload too.
//
//   WcSpaces.BUILTIN, KEY, isOwnId(id)
//   WcSpaces.ownOf(stored)          → the own spaces of what the door gave: [{ id, name, icon }], valid and once each
//   WcSpaces.add(own, name, icon)         → { own, id }   — pure: a new list, or null when the change cannot be made
//   WcSpaces.taken(own, name, except) → another space has that name
//   WcSpaces.rename(own, id, name)  → own
//   WcSpaces.remove(own, id)        → { own, entry, index }
//   WcSpaces.restore(own, entry, index) → own
//   WcSpaces.store({ read(show), put(body), signals, onList() })
//        → { list (built in and own: [{ id, name, own }]), has(id), nameOf(id), taken(name, except), add(name) → id, rename(id, name) → the
//            old name, remove(id) → { entry, index }, restore(entry, index), load(), watch(), unwatch() }
(function (global) {
  'use strict';

  const BUILTIN = Object.freeze([
    Object.freeze({ id: 'today', name: 'Today' }),
    Object.freeze({ id: 'people', name: 'People' }),
    Object.freeze({ id: 'agents', name: 'Agents' }),
    // Docs (29.11.2026, the designer's model): the list of the pages, the page open, the chats of Lex beside it.
    Object.freeze({ id: 'docs', name: 'Docs' }),
    // News (29.11.2026, the designer's «News на видное место»): the news and the one open beside them; the rail shows it
    // only for an account that has the section News, with the yellow dot of a news not read.
    Object.freeze({ id: 'news', name: 'News' }),
  ]);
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

  function ownOf(stored) {
    const raw = stored && typeof stored === 'object'
      ? (stored.layout && Array.isArray(stored.layout.spaces) ? stored.layout.spaces : (Array.isArray(stored.spaces) ? stored.spaces : []))
      : [];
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
  // A name another space has (any case): «Name is taken».
  const taken = (own, name, except) => {
    const n = clean(name).toLowerCase();
    return BUILTIN.some((s) => s.name.toLowerCase() === n) || own.some((s) => s.id !== except && s.name.toLowerCase() === n);
  };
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
    let fresh = false;      // the server's answer came (the copy draws only the first frame)
    let rev = 0;
    let dirty = null;       // the list not written yet
    let putting = null;
    let reading = null;

    function show(next) {
      if (same(next, own)) return;
      own = next;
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
        show(ownOf(v));
      })).catch((e) => { console.warn('[spaces] read:', e && e.message); })
        .finally(() => { reading = null; });
      return reading;
    }
    function flush() {
      if (putting || !dirty) return putting;
      const d = dirty;
      putting = Promise.resolve(o.put({ p_space: KEY, p_layout: { cols: [], spaces: d.own }, p_label: d.label || '', p_by: by }))
        .then((v) => {
          if (dirty === d) dirty = null;
          if (v && typeof v === 'object') rev = Number(v.rev) || rev;
        }, (e) => { console.warn('[spaces] write:', e && e.message); })
        .finally(() => { putting = null; if (dirty && dirty !== d) flush(); });
      return putting;
    }
    function write(next, label) {
      if (!next) return false;
      show(next);
      dirty = { own: next.map((s) => ({ ...s })), label };
      flush();
      return true;
    }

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
      get list() { return BUILTIN.map((s) => ({ id: s.id, name: s.name, own: false })).concat(own.map((s) => ({ id: s.id, name: s.name, icon: s.icon, own: true }))); },
      has: (id) => BUILTIN.some((s) => s.id === id) || own.some((s) => s.id === id),
      nameOf(id) {
        const s = BUILTIN.find((x) => x.id === id) || own.find((x) => x.id === id);
        return s ? s.name : '';
      },
      isOwn: (id) => own.some((s) => s.id === id),
      taken: (name, except) => taken(own, name, except),
      add(name, icon) {
        const r = add(own, name, icon);
        if (!r || !write(r.own, 'New space')) return null;
        return r.id;
      },
      rename(id, name) {
        const was = (own.find((s) => s.id === id) || {}).name;
        const next = rename(own, id, name);
        return next && write(next, 'Renamed a space') ? was : null;
      },
      remove(id) {
        const r = remove(own, id);
        if (!r || !write(r.own, 'Deleted a space')) return null;
        return { entry: r.entry, index: r.index };
      },
      restore(entry, index) { return write(restore(own, entry, index), 'Undo'); },
      load,
      watch() { if (frame && !watched) { watched = true; frame.watch(); } },
      unwatch() { if (frame && watched) { watched = false; frame.unwatch(); } },
    };
  }

  global.WcSpaces = { BUILTIN, KEY, isOwnId, ownOf, taken, add, rename, remove, restore, store };
})(typeof window !== 'undefined' ? window : globalThis);
