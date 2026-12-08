// wc-folders.js — the row of tabs of «Messengers» and the folders Gennady makes himself (01.12.2026, the mock «Папки
// Messengers»; supabase/migrations/own_folders.sql; docs/spec/20-chat.md, «Вкладки «Messengers» и свои папки»; STANDARD.md
// В7.27, В7.33, В7.117). The page and the Mac app (one build). Not the folders of the base (lex_folders): those are its sections.
//
// The state is the account's: { rev, row: [{ id, title, std }], off: [{ id, title, std }], folders: [{ id: 'own:<n>', title,
// keys }], limits }, All is first always and stands in no list. `std` — the standard name of a built-in tab; its title is the
// owner's name over it, when he gave one (lex_messengers_tab_name, 08.12.2026). It comes with lex_flow('all') (field `messengers`) and with the answer
// of every command; the signal «messengers» {id, rev, by} says that another window changed it — it is read anew
// (lex_messengers), and the larger rev is taken. A server before it gives none: `known` stays false and nothing of this shows.
//
// What a person does stands on the screen at once: a command is laid over the server's state until its answer comes (so a
// state read meanwhile never takes it back), the commands go one after another, each with the number of its operation (sent
// again with the same number when the network fails). Refused, the state is the server's again and a short word says why.
// Every change is one step of the board's own undo (lex-today.js remember); refused — its step goes too.
//
// A chat of a folder is named by the key of its row of lex_flow: the chatKey of a person or a group, 'profi:<order>'.
//
// create(d) — d:
//   rpc(name, args)       a call of the base; its error has `status` (HTTP) and `hint` (the word of a refusal)
//   follow(run)           the signal «messengers»: run(signal) → what stops it
//   opId()                the number of an operation
//   remember(undo, label) a step of undo → a function that takes it back out
//   blocks(id)            the tiles of that folder off every space → a function that puts them back
//   say(text)             a short word of a refusal
//   onChange()            the state changed
// gives: known, take(v, fresh), gone(id), deleted(id), row, off, folders, has(id), tab(id), titleOf(id), keysOf(id), ofChat(key), real(id), whenReal(id), taken(name,
//   but), create(name, keys), edit(id, { name, add, remove }), rename(id, name), toggle(id, key), remove(id), back(id), move(id, after), limits.
// dialog(o), menus — below (WcFolders.ui).
(function (global) {
  'use strict';

  const RETRY = [800, 2400];       // a command that met no server is sent again
  const READ_AGAIN = [1000, 5000, 15000];
  const NAME_MAX = 24;
  const WORDS = {
    name_empty: 'Enter a name.', name_long: 'Name is too long.', name_taken: 'Name is taken.', no_folder: 'This folder is gone.',
    no_chat: 'This chat is gone.', no_tab: 'This tab is gone.', too_many_folders: '30 folders at most.', too_many_chats: '500 chats at most.',
    sign_in: 'Sign in again.',
  };
  const wordOf = (e) => (e && e.hint && WORDS[e.hint]) || (e && e.status ? 'Not saved.' : 'No network. Not saved.');
  const isOwn = (id) => /^own:/.test(String(id || ''));
  // A name as the server takes it and as it compares it (lex_own_folder_name, lex_own_folder_name_key).
  const HIDDEN = /[\u0001-\u001f\u007f-\u009f​‎‏‪-‮⁠-⁩﻿]/g;
  const nameOf = (s) => String(s == null ? '' : s).normalize('NFC').replace(/\s+/g, ' ').replace(HIDDEN, '').replace(/ +/g, ' ').trim();
  const nameKey = (s) => nameOf(s).replace(/[­‌‍︎️]/g, '').toLowerCase().replace(/ё/g, 'е').trim();
  const listOf = (v) => (Array.isArray(v) ? v : []).filter((x) => x && typeof x === 'object' && x.id != null);
  const tabOf = (x) => Object.assign({ id: String(x.id), title: String(x.title || '') }, x.std != null ? { std: String(x.std) } : {});
  const clean = (v) => ({
    rev: Number(v.rev) || 0,
    row: listOf(v.row).map(tabOf),
    off: listOf(v.off).map(tabOf),
    folders: listOf(v.folders).map((x) => ({ id: String(x.id), title: String(x.title || ''), keys: new Set((Array.isArray(x.keys) ? x.keys : []).map(String)) })),
    limits: v.limits && typeof v.limits === 'object' ? v.limits : {},
  });
  const copy = (s) => ({ rev: s.rev, row: s.row.map((x) => ({ ...x })), off: s.off.map((x) => ({ ...x })), folders: s.folders.map((f) => ({ ...f, keys: new Set(f.keys) })), limits: s.limits });
  // A tab after another one: 'all' — the first, one that is not there — the end (lex_messengers_tab_put).
  function placed(row, tab, after) {
    const rest = row.filter((x) => x.id !== tab.id);
    const i = after === 'all' ? 0 : rest.findIndex((x) => x.id === after) + 1;
    rest.splice(after !== 'all' && i === 0 ? rest.length : i, 0, tab);
    return rest;
  }
  // The tab a tab stands after now.
  const beforeOf = (row, id) => { const i = row.findIndex((x) => x.id === id); return i > 0 ? row[i - 1].id : 'all'; };

  function create(d) {
    let base = null;          // the server's state; null — not known (or a server before it)
    let pending = [];         // the commands on their way: { op, apply(state) }
    let shown = null;         // base with the commands over it
    let shownText = '';
    let ver = 0;              // the number of what is shown
    let tail = Promise.resolve();
    const mine = new Set();   // the numbers of this window's operations
    const alias = new Map();  // the id a new folder has till the answer → its own, or null: it was refused
    const asked = new Map();  // …whom its own id is told
    let stop = null;
    let made = 0;
    let sure = false;         // the server has answered: base is more than the copy of this device
    let old = false;          // …and it is a server before the folders
    const off0 = new Set();   // the folders the server said are not there (deleted)
    const doubt = new Set();  // the ids asked for that it has not been asked about: a folder just made elsewhere, maybe

    const real = (id) => { const r = alias.get(id); return r || id; };
    function redraw(anyway) {
      let s = null;
      if (base) { s = copy(base); for (const p of pending) p.apply(s); }
      const t = s ? text(s) : '';
      const same = !!s && t === shownText;
      shown = s;
      shownText = t;
      if (same && !anyway) return;
      ver += 1;
      if (d.onChange) d.onChange();
    }
    const text = (s) => JSON.stringify([s.row, s.off, s.folders.map((f) => [f.id, f.title, [...f.keys].sort()])]);
    // fresh — the server's own answer, not the copy of this device.
    function take(v, fresh) {
      if (!v || typeof v !== 'object' || !Array.isArray(v.row)) {
        if (fresh && !base && !old) { old = true; if (d.onChange) d.onChange(); }
        return false;
      }
      const n = clean(v);
      if (base && n.rev < base.rev) return false;
      old = false;
      const turned = fresh && !sure;
      if (fresh) {
        sure = true;
        if (base) for (const f of base.folders) off0.add(f.id);
        for (const f of n.folders) { off0.delete(f.id); doubt.delete(f.id); }
      }
      base = n;
      if (!stop && d.follow) stop = d.follow(heard) || (() => {});
      redraw(turned);
      return true;
    }
    // A folder that is not there. Only the server's word hides its tile: the copy of this device may be older than the
    // layout of the board, so an unknown one keeps its place until the server has been asked about it.
    function gone(id) {
      if (shown && tabIn(shown, id)) return false;
      if (old || off0.has(id) || (base && base.folders.some((f) => f.id === id))) return true;
      if (sure && !doubt.has(id)) { doubt.add(id); Promise.resolve().then(() => read(0)); }
      return false;
    }
    // …and the server said it is deleted: its tiles may be taken off the layouts.
    const deleted = (id) => sure && off0.has(id) && !(shown && tabIn(shown, id));
    let reading = null;
    let again = false;
    function read(i) {
      if (reading) { again = true; return reading; }
      const about = [...doubt];
      reading = Promise.resolve(d.rpc('lex_messengers', {})).then((v) => {
        take(v, true);
        // Asked after the tile was seen, and not there: deleted.
        const none = about.filter((id) => !base || !base.folders.some((f) => f.id === id));
        for (const id of none) { doubt.delete(id); off0.add(id); }
        if (none.length) redraw(true);
      }, (e) => {
        console.warn('[folders] read:', e && e.message);
        const ms = READ_AGAIN[i || 0];
        if (ms) setTimeout(() => read((i || 0) + 1), ms);
      }).finally(() => { reading = null; if (again) { again = false; read(0); } });
      return reading;
    }
    // Another window's change; the channel back after a break (no payload) — it may have missed one.
    function heard(signal) {
      const list = signal ? signal.all || [signal] : [];
      const news = list.some((x) => { const p = x && x.payload; return !p || !((p.by && mine.has(p.by)) || (base && Number(p.rev) <= base.rev)); });
      return signal && !news ? null : read(0);
    }

    // ── a command ──
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    async function ask(name, args) {
      for (let i = 0; ; i += 1) {
        try { return await d.rpc(name, args); } catch (e) {
          // No answer, or a gate before the base: the same number again — done already, it is not done twice.
          const lost = !e || !e.status || [502, 503, 504].includes(e.status);
          if (!lost || i >= RETRY.length) throw e || new Error('no answer');
          await wait(RETRY[i]);
        }
      }
    }
    // name, args() — the function and its arguments at the moment it is sent; apply — what it does to the state; o: undo()
    // and label — its step of undo, done(answer), failed(error) → true: the word of it is said there.
    function run(name, args, apply, o) {
      const opt = o || {};
      const op = d.opId();
      mine.add(op);
      const p = { op, apply };
      pending.push(p);
      const forget = opt.undo && d.remember ? d.remember(opt.undo, opt.label || '') : null;
      redraw();
      tail = tail.then(async () => {
        try {
          const a = args();
          if (!a) throw Object.assign(new Error('its folder was refused'), { status: 400, hint: 'no_folder', quiet: true });
          const v = await ask(name, Object.assign({ p_op_id: op }, a));
          pending = pending.filter((x) => x !== p);
          if (opt.done) opt.done(v);
          if (!take(v, true)) redraw();
        } catch (e) {
          pending = pending.filter((x) => x !== p);
          console.warn(`[folders] ${name}:`, e && e.message);
          if (forget) forget();
          const said = opt.failed ? opt.failed(e) : false;
          redraw();
          if (!said && !(e && e.quiet) && d.say) d.say(wordOf(e));
          // Not known whether it was done: what the server has.
          if (!e || !e.status) read(0);
        }
      });
      return tail;
    }
    const idArg = (id, more) => () => (alias.has(id) && !alias.get(id) ? null : Object.assign({ p_id: real(id) }, more));
    const folderIn = (s, id) => s.folders.find((f) => f.id === real(id)) || s.folders.find((f) => f.id === id) || null;
    const folder = (id) => (shown ? folderIn(shown, id) : null);
    const tabIn = (s, id) => s.row.find((x) => x.id === real(id)) || null;

    function createFolder(name, keys, o) {
      const tmp = `own:new${made += 1}`;
      const n = nameOf(name);
      alias.set(tmp, '');
      const apply = (s) => {
        // The server has it already (its state came before its answer).
        const known = alias.get(tmp) || (s.folders.find((f) => nameKey(f.title) === nameKey(n) && !before.has(f.id)) || {}).id;
        if (known && s.folders.some((f) => f.id === known)) return;
        s.folders.push({ id: tmp, title: n, keys: new Set(keys) });
        s.row.push({ id: tmp, title: n });
      };
      const before = new Set(base ? base.folders.map((f) => f.id) : []);
      run('lex_own_folder_create', () => ({ p_name: n, p_keys: [...keys] }), apply, {
        label: 'New folder', undo: () => dropFolder(tmp, true),
        done: (v) => { alias.set(tmp, String((v && v.id) || '')); tellReal(tmp); },
        failed: (e) => { alias.set(tmp, null); tellReal(tmp); return !!(o && o.refused && o.refused(e)); },
      });
      return tmp;
    }
    function tellReal(tmp) { for (const fn of asked.get(tmp) || []) fn(alias.get(tmp) || null); asked.delete(tmp); }
    // The id of a folder just made, once the server has given it (null — it refused).
    function whenReal(id, fn) {
      if (!alias.has(id) || alias.get(id) !== '') { fn(alias.has(id) ? alias.get(id) : id); return; }
      asked.set(id, (asked.get(id) || []).concat([fn]));
    }
    // what: { name, add, remove }; o: { undo false — no step, refused(e) }.
    function edit(id, what, o) {
      const f = folder(id);
      if (!f) return false;
      const opt = o || {};
      const name = what.name != null && nameOf(what.name) !== f.title ? nameOf(what.name) : null;
      const add = (what.add || []).filter((k) => !f.keys.has(k));
      const remove = (what.remove || []).filter((k) => f.keys.has(k));
      if (name == null && !add.length && !remove.length) return false;
      const was = f.title;
      const apply = (s) => {
        const x = folderIn(s, id);
        if (!x) return;
        if (name != null) { x.title = name; const t = s.row.find((y) => y.id === x.id); if (t) t.title = name; }
        for (const k of remove) x.keys.delete(k);
        for (const k of add) x.keys.add(k);
      };
      run('lex_own_folder_edit', idArg(id, { p_name: name, p_add: add, p_remove: remove }), apply, {
        label: opt.label || 'Edited a folder', failed: opt.refused,
        undo: opt.undo === false ? null : () => edit(id, { name: name != null ? was : null, add: remove, remove: add }, { undo: false }),
      });
      return true;
    }
    // The owner's name of a built-in tab; empty or its standard name — the standard one again (lex_messengers_tab_name).
    // His folder is named by edit. o: { undo false — no step, refused(e) }.
    function rename(id, name, o) {
      if (isOwn(id)) return edit(id, { name }, Object.assign({ label: 'Renamed a folder' }, o));
      const t = shown && (tabIn(shown, id) || shown.off.find((x) => x.id === id));
      if (!t) return false;
      const opt = o || {};
      const std = t.std || '';
      const n = nameOf(name);
      const to = !nameKey(n) || (std && nameKey(n) === nameKey(std)) ? std : n;
      if (!to || to === t.title) return false;
      const was = t.title;
      run('lex_messengers_tab_name', () => ({ p_id: id, p_name: to === std ? '' : to }), (s) => {
        for (const x of s.row.concat(s.off)) if (x.id === id) x.title = to;
      }, { label: 'Renamed a tab', failed: opt.refused, undo: opt.undo === false ? null : () => rename(id, was, { undo: false }) });
      return true;
    }
    function toggle(id, key) {
      const f = folder(id);
      if (!f) return;
      edit(id, f.keys.has(key) ? { remove: [key] } : { add: [key] }, { label: 'Chats of a folder' });
    }
    // A folder of his goes with its blocks of every space; the chats stay. quiet — it is an undo, no step of its own.
    function dropFolder(id, quiet) {
      const f = folder(id);
      const t = shown && tabIn(shown, id);
      if (!f || !t) return;
      const kept = { title: f.title, keys: [...f.keys] };
      const rowWas = shown.row.map((x) => x.id);
      let put = null;
      const apply = (s) => {
        const x = folderIn(s, id);
        if (!x) return;
        s.folders = s.folders.filter((y) => y !== x);
        s.row = s.row.filter((y) => y.id !== x.id);
      };
      const blocksBack = () => { if (put) { const p = put; put = null; p(); } };
      const undo = () => {
        const back = (s) => {
          const rid = real(id);
          if (s.folders.some((x) => x.id === rid)) return;
          s.folders.push({ id: rid, title: kept.title, keys: new Set(kept.keys) });
          // After the nearest of the tabs that stood before it and still stand (lex_own_folder_restore).
          const left = rowWas.slice(0, rowWas.indexOf(t.id)).reverse().find((x) => s.row.some((y) => y.id === x));
          s.row = placed(s.row, { id: rid, title: kept.title }, left || 'all');
        };
        run('lex_own_folder_restore', idArg(id), back, { failed: () => { if (d.blocks && put === null) put = d.blocks(real(id)); return false; } });
        blocksBack();
      };
      // The blocks first: the board takes them off as tiles, not as a folder it does not know.
      if (d.blocks) put = d.blocks(real(id));
      run('lex_own_folder_delete', idArg(id), apply, {
        label: 'Removed a folder', undo: quiet ? null : undo, failed: () => { blocksBack(); return false; },
      });
    }
    function move(id, after, o) {
      const t = shown && tabIn(shown, id);
      if (!t) return false;
      const was = beforeOf(shown.row, t.id);
      const to = after || 'all';
      if (was === to || to === t.id) return false;
      run('lex_messengers_tab_put', () => { const a = idArg(id)(); return a ? Object.assign(a, { p_after: real(to) }) : null; },
        (s) => { const x = tabIn(s, id); if (x) s.row = placed(s.row, x, real(to)); },
        { label: 'Moved a tab', undo: o && o.undo === false ? null : () => move(id, was, { undo: false }) });
      return true;
    }
    // A built-in tab off the row, and back at its place (or at the end).
    function off(id, o) {
      const t = shown && tabIn(shown, id);
      if (!t) return false;
      const was = beforeOf(shown.row, t.id);
      run('lex_messengers_tab_off', () => ({ p_id: id }), (s) => {
        const x = tabIn(s, id);
        if (!x) return;
        s.row = s.row.filter((y) => y !== x);
        if (!s.off.some((y) => y.id === id)) s.off.push(x);
      }, { label: 'Removed a tab', undo: o && o.undo === false ? null : () => on(id, was, { undo: false }) });
      return true;
    }
    function on(id, after, o) {
      const t = shown && shown.off.find((x) => x.id === id);
      if (!t) return false;
      run('lex_messengers_tab_put', () => ({ p_id: id, p_after: after ? real(after) : null }), (s) => {
        const x = s.off.find((y) => y.id === id) || tabIn(s, id);
        if (!x) return;
        s.off = s.off.filter((y) => y.id !== id);
        s.row = placed(s.row, x, after || '');
      }, { label: 'Added a tab', undo: o && o.undo === false ? null : () => off(id, { undo: false }) });
      return true;
    }
    return {
      take,
      get known() { return !!shown; },
      get rev() { return ver; },
      get row() { return shown ? shown.row : []; },
      get off() { return shown ? shown.off : []; },
      get folders() { return shown ? shown.row.map((t) => folderIn(shown, t.id)).filter(Boolean) : []; },
      get limits() { return Object.assign({ name: NAME_MAX, folders: 30, chats: 500 }, shown && shown.limits); },
      has: (id) => !!(shown && tabIn(shown, id)),
      // A tab of the row or off it: { id, title, std }.
      tab: (id) => (shown && (tabIn(shown, id) || shown.off.find((x) => x.id === id))) || null,
      gone,
      deleted,
      folder,
      titleOf: (id) => { const t = shown && (tabIn(shown, id) || shown.off.find((x) => x.id === id)); return t ? t.title : ''; },
      keysOf: (id) => { const f = folder(id); return f ? f.keys : null; },
      real,
      whenReal,
      isNew: (id) => alias.get(id) === '',
      // The name is another's: All, a tab of the row or off it, another folder. but — the folder or the built-in tab named:
      // its own name and its standard one are its.
      taken(name, but) {
        const k = nameKey(name);
        const f = but && folder(but);
        if (f && nameKey(f.title) === k) return false;
        const t = but && !f && shown ? shown.row.concat(shown.off).find((x) => x.id === but) : null;
        if (t && (nameKey(t.title) === k || (t.std && nameKey(t.std) === k))) return false;
        const me = f ? f.id : t ? t.id : null;
        return ['All', 'Telegram', 'WhatsApp', 'Max', 'Profi.ru'].concat(shown ? shown.row.concat(shown.off).filter((x) => x.id !== me).map((x) => x.title) : [])
          .some((x) => nameKey(x) === k);
      },
      create: createFolder,
      edit,
      rename,
      toggle,
      remove: (id) => { if (isOwn(id)) dropFolder(id); else off(id); },
      back: (id) => on(id, null),
      move,
    };
  }

  // What stands in the name is no name: the word under the field ('' — it is one).
  const badName = (F, v, but) => {
    const n = nameOf(v);
    if (!nameKey(n)) return WORDS.name_empty;
    if ([...n].length > F.limits.name) return WORDS.name_long;
    return F.taken(n, but) ? WORDS.name_taken : '';
  };

  // ── the window of a folder, the menus of the row, the submenu of a chat ──────────────────────────────────────────
  // ui(d) — d: folders (create above), chats() → [{ key, title, sub, at, face() }] every chat of a person, a group, an order
  // (the newest first); ready() → the archived ones are asked for; markRead(tab); unreadIn(tab); mark(tab) → a node.
  function ui(d) {
    const F = d.folders;
    const UI = global.WcUI;
    const S = global.LexSection;
    const make = (t, c, x) => S.make(t, c, x);
    let open = null;         // the window open now: it is told when the state or the list of chats changed

    // o: { id } — «Edit folder»; else «New folder»: keys, name, error. made(tmp) — the folder just made.
    function dialog(o) {
      const f = o.id ? F.folder(o.id) : null;
      if (o.id && !f) return null;
      const keys = new Set(o.keys || (f ? f.keys : []));
      const was = new Set(f ? f.keys : []);
      const place = make('div', 'wc-folder-list lex-section');
      const list = make('div', 'lex-section-list');
      list.setAttribute('role', 'group');
      list.setAttribute('aria-label', 'Chats');
      const rowOf = (c) => {
        const r = S.row({ lead: c.face(), title: c.title, sub: c.sub, onClick: () => toggle(c) });
        const b = r.querySelector('.lex-section-row-main');
        const ck = make('span', 'lex-folder-check');
        ck.setAttribute('aria-hidden', 'true');
        b.append(ck);
        b.dataset.key = c.key;
        tick(r, c.key);
        return r;
      };
      function tick(r, key) {
        const b = r.querySelector('.lex-section-row-main');
        const on = keys.has(key);
        if (b.getAttribute('aria-checked') === String(on)) return;
        b.setAttribute('role', 'checkbox');
        b.setAttribute('aria-checked', String(on));
        r.querySelector('.lex-folder-check').replaceChildren(global.LexChecklist.circle(on));
      }
      // Hundreds of chats: a row is drawn once, a press changes that row alone.
      let pool = d.chats();
      let count = null;       // the number of «Selected»
      const drawn = new Map();   // key → { sig, row }
      const listed = (c) => {
        const sig = `${c.title}|${c.sub}`;
        let e = drawn.get(c.key);
        if (!e || e.sig !== sig) { e = { sig, row: rowOf(c) }; drawn.set(c.key, e); } else tick(e.row, c.key);
        return e.row;
      };
      const picked = () => pool.filter((c) => keys.has(c.key)).length;
      // The picked ones on top: gathered at the opening and when the hand leaves the list.
      let top = new Set(keys);
      function group(title, count, rows, first) {
        const g = make('div', 'lex-search-section');
        const l = S.groupLabel(title);
        l.classList.add('lex-search-group');
        if (first) l.classList.add('is-first');
        if (count != null) l.append(make('span', 'lex-search-count', String(count)));
        const b = make('div', 'lex-search-rows');
        b.append(...rows);
        g.append(l, b);
        return g;
      }
      function paint() {
        const a = pool.filter((c) => top.has(c.key));
        const z = pool.filter((c) => !top.has(c.key));
        const st = list.scrollTop;
        const at = document.activeElement && list.contains(document.activeElement) ? document.activeElement : null;
        list.replaceChildren(...[a.length ? group('Selected', picked(), a.map(listed), true) : null, z.length ? group('Chats', null, z.map(listed), !a.length) : null].filter(Boolean));
        count = a.length ? list.querySelector('.lex-search-count') : null;
        list.scrollTop = st;
        if (at && at.isConnected) at.focus({ preventScroll: true });
      }
      // found — pressed in the search, which draws itself after it.
      function toggle(c, found) {
        if (keys.has(c.key)) keys.delete(c.key); else keys.add(c.key);
        const e = drawn.get(c.key);
        if (e) tick(e.row, c.key);
        if (count) count.textContent = String(picked());
        if (!found) search.refresh();
      }
      const gather = () => { if ([...top].sort().join() === [...keys].sort().join()) return; top = new Set(keys); paint(); };
      list.addEventListener('mouseleave', gather);
      list.addEventListener('focusout', (e) => { if (e.relatedTarget && !list.contains(e.relatedTarget)) gather(); });
      list.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        const bs = [...list.querySelectorAll('.lex-section-row-main')];
        const i = bs.indexOf(document.activeElement);
        if (i < 0) return;
        e.preventDefault();
        const t = bs[Math.max(0, Math.min(bs.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
        t.focus({ preventScroll: true });
        t.scrollIntoView({ block: 'nearest' });
      });
      const search = global.LexSearch.create({
        label: 'Search chats',
        nothing: (q) => `No chat with “${q}”.`,
        recent: () => [],
        names: (q) => pool.filter((c) => global.LexNameMatch.match(c.title, q))
          .map((c) => ({ id: `p-${c.key}`, key: c.key, title: c.title, marks: 'title', sig: `${keys.has(c.key)}|${c.sub}`, row: () => rowOf(c), chat: c })),
        ask: () => Promise.resolve({ chats: [], chatsTotal: 0, messages: [], total: 0, cursor: null }),
        isPicked: () => false,
        onPick: (x) => toggle(x.chat, true),
        inside: (n) => place.contains(n),
        onChange: (s) => { const on = s.isOpen && !!s.query; list.hidden = on; search.found.style.display = on ? '' : 'none'; if (!on) gather(); },
      });
      search.found.style.display = 'none';
      place.append(list, search.found);
      paint();
      const me = { repaint: () => { pool = d.chats(); paint(); search.refresh(); } };
      open = me;
      if (d.ready) d.ready();
      const ctl = { remove: false };
      UI.prompt(f ? 'Edit folder' : 'New folder', o.name != null ? o.name : f ? f.title : '', {
        okText: f ? 'Save' : 'Create', cls: 'is-folder', maxlength: F.limits.name, placeholder: 'Folder name', after: [search.field, place], error: o.error || '',
        check: (v) => badName(F, v, f && f.id),
        onEscape: () => { if (search.isOpen && search.query) { search.step(); return true; } return false; },
        left: f ? { label: 'Delete folder', onClick: () => { ctl.remove = true; } } : null,
      }).then((v) => {
        search.close();
        if (open === me) open = null;
        if (ctl.remove) { F.remove(f.id); return; }
        if (v == null) return;
        // The server refused the name (another window took it): the window again, with what stood in it.
        const refused = (e) => {
          if (!e || !/^name_/.test(e.hint || '') || open) return false;
          const m = document.getElementById('wc-modal');
          if (m && !m.hidden) return false;
          setTimeout(() => dialog(Object.assign({}, o, { keys: [...keys], name: v, error: WORDS[e.hint] })), 0);
          return true;
        };
        if (f) F.edit(f.id, { name: v, add: [...keys].filter((k) => !was.has(k)), remove: [...was].filter((k) => !keys.has(k)) }, { refused });
        else { const tmp = F.create(v, [...keys], { refused }); if (o.made) o.made(tmp); }
      });
      return search;
    }

    // «Rename» of the menu of a tab (08.12.2026, Gennady: «Сделай, чтобы я мог менять название этих групп»): the name alone,
    // the same field as the window of a folder. A built-in tab: empty — its standard name, which is the placeholder;
    // renamed — «Reset name» at the left. His folder: a name it must have.
    function renameDialog(id, o) {
      const own = isOwn(id);
      const t = F.tab(id);
      if (!t) return null;
      const std = own ? '' : t.std || '';
      const ctl = { reset: false };
      const value = o && o.name != null ? o.name : t.title;
      return UI.prompt(own ? 'Rename folder' : 'Rename tab', value, {
        okText: 'Save', cls: 'is-rename', maxlength: F.limits.name, placeholder: own ? 'Folder name' : std || 'Tab name', error: (o && o.error) || '',
        check: (v) => (!own && !nameKey(nameOf(v)) ? '' : badName(F, v, id)),
        left: !own && std && t.title !== std ? { label: 'Reset name', onClick: () => { ctl.reset = true; } } : null,
      }).then((v) => {
        if (ctl.reset) { F.rename(id, ''); return; }
        if (v == null) return;
        // The server refused the name (another window took it): the field again, with what stood in it.
        const refused = (e) => {
          if (!e || !/^name_/.test(e.hint || '')) return false;
          const m = document.getElementById('wc-modal');
          if (m && !m.hidden) return false;
          setTimeout(() => renameDialog(id, { name: v, error: WORDS[e.hint] }), 0);
          return true;
        };
        F.rename(id, v, { refused });
      });
    }

    // The menu of a tab (В7.8 at the pointer; right button, a held finger, the menu key, Shift+F10). Every tab, All too,
    // has «Add to the row ›» — what the «+» after the tabs offered until 07.12.2026 (it went: at the edge where the tabs
    // are cut it seemed to lie over the last one; Gennady 07.12.2026, as the folders of Telegram and the tabs of Chrome
    // add from the menu of a tab): a new folder and the built-in tabs that are off the row, read when it opens. The
    // others: All — «Mark as read»; his folder — «Rename», «Edit», «Mark as read», «Remove»; a built-in tab — «Rename», «Mark as
    // read», «Remove from the row» (All has no «Rename», as «All chats» of Telegram). What takes a tab off stays last.
    // select(id) — the tab picked in that tile.
    function tabMenu(id, at, select) {
      const read = d.unreadIn(id) > 0 ? { label: 'Mark as read', icon: 'check', onSelect: () => d.markRead(id) } : null;
      const add = { label: 'Add to the row', icon: 'plus', items: () => {
        const off = F.off;
        return [{ label: 'New folder', icon: 'plus', onSelect: () => dialog({ made: select }) }, off.length ? { separator: true } : null]
          .concat(off.map((t) => ({ label: t.title, svg: d.mark(t.id), onSelect: () => { F.back(t.id); select(t.id); } }))).filter(Boolean);
      } };
      const name = { label: 'Rename', icon: 'pencil', onSelect: () => renameDialog(id) };
      const list = id === 'all' ? [add, read]
        : isOwn(id) ? [name, { label: 'Edit', svg: S.markSvg(S.RAIL_MARKS.folder, 16, 2), onSelect: () => dialog({ id }) }, read, add, { label: 'Remove', icon: 'trash', danger: true, onSelect: () => F.remove(id) }]
          : [name, add, read, { label: 'Remove from the row', icon: 'x', onSelect: () => F.remove(id) }];
      return UI.menu(at, list.filter(Boolean), { label: id === 'all' ? 'All' : F.titleOf(id) });
    }
    // «Add to folder ›» of the menu of a chat (lex-chat-menu.js): his folders, each with its tick, and a new one with it.
    function chatItem(key, select) {
      if (!F.known || !key) return null;
      const svg = () => S.markSvg(S.RAIL_MARKS.folder, 16, 2);
      return { label: 'Add to folder', icon: svg(), items: () => {
        const list = F.folders.map((f) => ({ label: f.title, icon: svg(), checked: () => { const x = F.keysOf(f.id); return !!x && x.has(key); }, run: () => F.toggle(f.id, key) }));
        if (list.length) list.push({ separator: true });
        list.push({ label: 'Create new folder', icon: S.markSvg(S.RAIL_MARKS.plus || ['M12 5v14', 'M5 12h14'], 16, 2), run: () => dialog({ keys: [key], made: select }) });
        return list;
      } };
    }
    return { dialog, renameDialog, tabMenu, chatItem, changed: () => { if (open) open.repaint(); } };
  }

  global.WcFolders = { create, ui, isOwn, nameOf, nameKey, placed };
})(typeof window !== 'undefined' ? window : globalThis);
