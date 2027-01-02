// wc-spaces.js — the list of the screens of a wide window (docs/spec/20-chat-glavnaya-na-kompyutere.md, «Экраны»;
// docs/spec/60-server-raskladka-glavnoj.md). The page and the Mac app (one build); the iPhone and the extension have none.
//
// A screen that stands at the top of the sidebar is a place: its own blocks, its own window of Lex, its own layout. The built in ones —
// Main (its id is 'today', the key of its layout), «Ждёт тебя», People, Agents, Docs, the calendar, News — and the ones Gennady made
// (since 01.01.2027 webchat/wc-screens.js: by putting a second thing beside a chat, or by «+»). Any of them goes off the top by its × or
// Hide, a built in one comes back from the «+».
//
// Where the list lives. The layout of each space is a key of `user_settings.data.homeLayout` (home_layout.sql: the key is
// any name of `^[a-z][a-z0-9_-]{0,31}$`, the server checks no list), so a space needs no server change: its layout is the
// key of its id. The list of the own spaces and the built in entries taken off the rail are one more key of the same object
// — `homeLayout.spaces`, written by the same door (`lex_home_layout_put`) as `{ v, cols: [], spaces: [{ id, name, icon, … }],
// hidden: [id], names: { id: name } }`: the door keeps any object with `cols`, and the signal «home_layout» (id 'spaces') brings a change to
// every window. A deleted space leaves only the list, one taken off the rail only gets its id into `hidden`: the layout
// stays under its key, so undo brings the space back whole, after a reload too. Every change is made on the list as it
// stands now — one change and its undo never carry another's back.
//
// The top of the sidebar is the screens he made (Gennady 01.01.2027: «все эти ждёт тебя, people — это всё одно и то же»; «пусть
// будет просто main остаётся. Всё остальное должно иметь возможность удаляться»; docs/spec/20-chat-glavnaya-na-kompyutere.md,
// «Экраны»): Main, Docs, the calendar and his own; «Ждёт тебя», People, Agents and News are off the top until he takes them from the «+».
// A list written before that day (no `v`) is read so; every list written since has `v: 2` and says what is hidden by itself.
// An own screen says more than its name:
//   free   its name follows what stands in it (webchat/wc-screens.js nameOf); gone once he names it
//   auto   it came up by itself, when a second thing was put beside a chat; left with one thing, it goes by itself
//   has    what stands in it, as words (LexBlocks-side keys: c:<chat>, o:<order>, s:<section>…) — its faces and its dot in the
//          sidebar of a window that never opened it
//
//   WcSpaces.BUILTIN, AWAY, FIXED, HIDEABLE, KEY, isOwnId(id)
//   WcSpaces.ownOf(stored)          → the own spaces of what the door gave: [{ id, name, icon, free?, auto?, has? }], valid and once each
//   WcSpaces.hiddenOf(stored)       → the built in entries taken off the top: [id], known and once each
//   WcSpaces.add(own, name, icon, more)   → { own, id }   — pure: a new list, or null when the change cannot be made; more — { id,
//                                           free, auto, has }
//   WcSpaces.patch(own, id, more)         → own — what stands in it, its name while it follows it
//   WcSpaces.taken(own, name, except, hidden) → another space on the rail has that name
//   WcSpaces.rename(own, id, name)  → own
//   WcSpaces.remove(own, id)        → { own, entry, index }
//   WcSpaces.restore(own, entry, index) → own
//   WcSpaces.hide(hidden, id), unhide(hidden, id) → hidden
//   WcSpaces.store({ read(show), put(body), signals, last(), onList() })
//        → { list (on the rail, built in and own: [{ id, name, own }]), ready, hidden, removed ([{ id, name }]), has(id),
//            isBuiltin(id), nameOf(id), taken(name, except), add(name) → id, rename(id, name) → the old name, remove(id) →
//            { entry, index }, restore(entry, index), hide(id), unhide(id), load(), watch(), unwatch() }
//        ready — the copy of this device or the server said the list: till then it is the one this device saw last (last() → as `kept`
//        gave it, or null), and with none — Main alone, so that what was taken off never shows for a frame of the start.
(function (global) {
  'use strict';

  // The places of the sidebar (18.12.2026, Gennady: the sidebar as Claude's): Main, «Ждёт тебя», People, Agents, Docs, the calendar
  // (01.01.2027), News (the last two — an account with that section), then his own. Every built in one can be renamed and hidden (the menu of its row);
  // a hidden one comes back from the «+» (webchat/wc-screens.js newMenu). Its name of his own is kept in `names`.
  const BUILTIN = Object.freeze([
    Object.freeze({ id: 'today', name: 'Main' }),
    Object.freeze({ id: 'wait', name: 'Ждёт тебя' }),
    Object.freeze({ id: 'people', name: 'People' }),
    Object.freeze({ id: 'agents', name: 'Agents' }),
    Object.freeze({ id: 'docs', name: 'Docs' }),
    Object.freeze({ id: 'calendar', name: 'Calendar' }),
    Object.freeze({ id: 'news', name: 'News' }),
  ]);
  // Each place can be hidden (18.12.2026); off the top until he takes them (01.01.2027).
  const HIDEABLE = BUILTIN;
  const AWAY = Object.freeze(['wait', 'people', 'agents', 'news']);
  // Main, Docs and the calendar stand for good (Gennady 01.01.2027: «и main, и docs, и календарь оставляем фиксированными»): no × in
  // their rows; Hide of the menu is still there.
  const FIXED = Object.freeze(['today', 'docs', 'calendar']);
  const V = 2;
  const isOld = (l) => !(Number(l && l.v) >= V);
  // Till that day the calendar was no place, and he had made a screen for it: it is that place now, by the name he gave it.
  const wasCalendar = (s) => !!s && typeof s === 'object' && (s.icon === 'calendar' || /^(calendar|календарь)$/i.test(clean(s.name)));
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

  const bodyOf = (stored) => (stored && typeof stored === 'object' ? stored.layout || stored : {});
  const listOf = (stored, key) => (stored && typeof stored === 'object'
    ? (stored.layout && Array.isArray(stored.layout[key]) ? stored.layout[key] : (Array.isArray(stored[key]) ? stored[key] : []))
    : []);
  const known = (ids) => HIDEABLE.map((s) => s.id).filter((id) => ids.includes(id));
  function hiddenOf(stored) {
    const raw = listOf(stored, 'hidden');
    return known(isOld(bodyOf(stored)) ? raw.concat(AWAY) : raw);
  }
  function hide(hidden, id) {
    return HIDEABLE.some((s) => s.id === id) && !hidden.includes(id) ? known(hidden.concat([id])) : null;
  }
  const unhide = (hidden, id) => (hidden.includes(id) ? hidden.filter((x) => x !== id) : null);
  // The names he gave the built in places: { id: name }.
  function namesOf(stored) {
    const l = bodyOf(stored);
    const raw = l.names && typeof l.names === 'object' ? l.names : {};
    const out = {};
    for (const s of BUILTIN) { const n = clean(raw[s.id]); if (n) out[s.id] = n; }
    const cal = isOld(l) && !out.calendar ? listOf(stored, 'spaces').find((s) => isOwnId(s && s.id) && wasCalendar(s)) : null;
    if (cal && clean(cal.name)) out.calendar = clean(cal.name);
    return out;
  }
  function ownOf(stored) {
    const old = isOld(bodyOf(stored));
    const raw = listOf(stored, 'spaces').filter((s) => !(old && wasCalendar(s)));
    const seen = new Set();
    const out = [];
    for (const s of raw) {
      if (!s || typeof s !== 'object' || !isOwnId(s.id) || seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(entryOf(s));
      if (out.length >= MAX_OWN) break;
    }
    return out;
  }
  const HAS_MAX = 6;
  const hasOf = (v) => [...new Set((Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x && x.length <= 120))].slice(0, HAS_MAX);
  function entryOf(s) {
    const out = { id: s.id, name: clean(s.name) || 'Screen', icon: iconOf(s.icon) };
    if (s.free) out.free = true;
    if (s.auto) out.auto = true;
    const has = hasOf(s.has);
    if (has.length) out.has = has;
    return out;
  }
  const newId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // No name is taken (Gennady 08.12.2026): two spaces may have one name.
  const taken = () => false;
  function add(own, name, icon, more) {
    if (own.length >= MAX_OWN) return null;
    const m = more || {};
    let id = m.id;
    if (id && (!isOwnId(id) || own.some((s) => s.id === id))) return null;
    if (!id) { id = newId(); while (own.some((s) => s.id === id)) id = newId(); }
    return { own: own.concat([entryOf({ ...m, id, name: clean(name) || 'New screen', icon })]), id };
  }
  // A name he gave stays: it follows nothing, and the screen does not go by itself.
  function rename(own, id, name) {
    const n = clean(name);
    const i = own.findIndex((s) => s.id === id);
    if (i < 0 || !n || (own[i].name === n && !own[i].free)) return null;
    const out = own.map((s) => ({ ...s }));
    out[i].name = n;
    delete out[i].free;
    delete out[i].auto;
    return out;
  }
  function patch(own, id, more) {
    const i = own.findIndex((s) => s.id === id);
    if (i < 0) return null;
    const next = entryOf({ ...own[i], ...more, name: own[i].free && more.name ? more.name : own[i].name, id });
    if (same(next, own[i])) return null;
    return own.map((s, k) => (k === i ? next : { ...s }));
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
    out.splice(Math.max(0, Math.min(Number(index) || 0, out.length)), 0, entryOf(entry));
    return out;
  }

  // ── The list in the account ──────────────────────────────────────────────────────────────────────────────────────
  function store(o) {
    const by = `w${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    let own = [];
    let hidden = [];
    let names = {};
    let ready = false;      // the copy or the server said the list
    let sure = false;       // …said it, not «nothing came»: a change made before would be written over the screens he has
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
        sure = true;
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
      putting = Promise.resolve(o.put({ p_space: KEY, p_layout: { v: V, cols: [], spaces: d.own, hidden: d.hidden, names: d.names }, p_label: d.label || '', p_by: by }))
        .then((v) => {
          if (dirty === d) dirty = null;
          // A read asked before this write and answered after it is older than what stands (rev).
          if (v && typeof v === 'object') { rev = Number(v.rev) || rev; fresh = true; }
        }, (e) => { console.warn('[spaces] write:', e && e.message); })
        .finally(() => { putting = null; if (dirty && dirty !== d) flush(); });
      return putting;
    }
    function write(nextOwn, nextHidden, label, nextNames) {
      if (!nextOwn || !nextHidden || !sure) return false;
      show(nextOwn, nextHidden, nextNames);
      dirty = { own: nextOwn.map((s) => ({ ...s })), hidden: nextHidden.slice(), names: Object.assign({}, names), label };
      flush();
      return true;
    }
    // Before the list is known — what this device saw last of it (o.last); it saw nothing — Main alone (what he hid never shows for a
    // frame of the start).
    let seen = false;
    function early() {
      if (ready || seen || !o.last) return;
      const l = o.last();
      if (!l) return;
      seen = true;
      own = ownOf(l);
      hidden = hiddenOf(l);
      names = namesOf(l);
    }
    const shown = (id) => { early(); return ready || seen ? !hidden.includes(id) : id === 'today'; };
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
      get sure() { return sure; },
      get kept() { return { v: V, spaces: own.map((s) => ({ ...s })), hidden: hidden.slice(), names: { ...names } }; },
      get hidden() { return hidden.slice(); },
      get removed() { return HIDEABLE.filter((s) => hidden.includes(s.id)).map((s) => ({ id: s.id, name: builtinName(s) })); },
      get list() { early(); return BUILTIN.filter((s) => shown(s.id)).map((s) => ({ id: s.id, name: builtinName(s), own: false })).concat(own.map((s) => ({ ...s, own: true }))); },
      has: (id) => BUILTIN.some((s) => s.id === id && shown(id)) || own.some((s) => s.id === id),
      nameOf(id) {
        early();
        const b = BUILTIN.find((x) => x.id === id);
        if (b) return builtinName(b);
        const s = own.find((x) => x.id === id);
        return s ? s.name : '';
      },
      isBuiltin: (id) => BUILTIN.some((s) => s.id === id),
      isOwn: (id) => own.some((s) => s.id === id),
      taken: (name, except) => taken(own, name, except, hidden),
      add(name, icon, more) {
        const r = add(own, name, icon, more);
        if (!r || !write(r.own, hidden, 'New screen')) return null;
        return r.id;
      },
      entry: (id) => { const s = own.find((x) => x.id === id); return s ? { ...s } : null; },
      patch(id, more) { return write(patch(own, id, more), hidden, 'What stands in a screen'); },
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

  global.WcSpaces = { BUILTIN, AWAY, FIXED, HIDEABLE, KEY, V, isOwnId, newId, ownOf, hiddenOf, namesOf, hide, unhide, taken, add, rename, patch, remove, restore, store };
})(typeof window !== 'undefined' ? window : globalThis);
