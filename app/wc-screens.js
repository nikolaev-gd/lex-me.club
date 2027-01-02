// webchat/wc-screens.js — the screens of the sidebar (Gennady 01.01.2027; docs/spec/20-chat-glavnaya-na-kompyutere.md, «Экраны»).
// The page and the Mac app, a window with the sidebar.
//
// Two kinds of screens:
//   · the plain one — what he pressed in the list, alone: «если я просто открываю внизу в списке чат, это просто открывается сам чат
//     отдельно». One per window, no row at the top, its layout is this window's own (wc-places.js `local`): the next press puts
//     another thing in it, and no screen of his changes;
//   · the pinned ones — the rows at the top: «в этот экран можно добавить только, если я добавляю что-то: либо перетаскиваю, либо
//     через плюсик». A second thing put beside the chat of the plain screen pins it: «она поднимается наверх и там закрепляется».
// The plain screen has the id a pinned one would have, so pinning changes nothing on the screen: the live chats, a draft, a
// recording go on; the id enters the list of the account (wc-spaces.js) and the layout is written. The next press makes a new plain one.
// A screen that came up by itself (`auto`) goes by itself when one thing is left in it: it is the plain screen again.
//
// The name of a screen follows what stands in it («Елена, Константин») until he gives it one (`free`).
//
// create(d) — d:
//   places()               WcPlaces of the window
//   reg                    WcSpaces.store (null — an account without screens)
//   on()                   this window has screens (not the window of one place)
//   account()              whose window it is: what was open last is kept for that account only
//   rowOf(word)            the row of the list of chats for a word of `has` ('c:<chat key>', 'o:<order>'), or null
//   section(id)            { title, mark, has } of a section or of a list of chats (has — the account has it), or null
//   waiting(row)           a row of the list has a number now
//   go(id)                 a place on the screen
//   newChat()              the ref of a new chat with Lex
//   show(run)              the place of the window changes inside run() → what it returned (wc-app.js: what stood over the blocks goes)
//   menu(anchor, items)    WcUI.menu; say(text) — a word at the bottom
//   marks                  LexSection.PAGE_MARKS, svg(paths) → a mark 16
// gives: first(), isPlain(id), plainName(), nameAtStart(id), layout(id), open(spec) → the id of its block or null, changed(place, layout),
//   closed(place, layout), went(), listCame(), newMenu(anchor), addMenu(anchor), remove(id), facesOf(entry), waits(entry)
(function (global) {
  'use strict';

  const KEPT = 'lexScreen';
  const LB = () => global.LexBlocks;

  // ── pure: what stands in a layout, as words, and the name it gives ──
  function wordOf(b) {
    const B = LB();
    if (B.isChat(b)) { const c = b.chats[0] || {}; return c.order ? `o:${c.order}` : c.chatKey ? `c:${c.chatKey}` : ''; }
    const kind = b.kind || B.kindOf(b.id);
    const r = b.ref || {};
    if (kind === 'section') return r.section === 'profi' ? 's:orders' : `s:${r.section || ''}`;
    if (kind === 'folder') return r.agent ? `a:${r.agent}` : `f:${r.folder || 'all'}`;
    if (kind === 'pages' || kind === 'doc') return 's:docs';
    return `s:${kind}`;
  }
  const wordsOf = (layout) => [...new Set(LB().flat(layout).map(wordOf).filter((w) => w.length > 2))];
  // «Елена Вишнякова» is «Елена» in the name of a screen; a short first word («Мой Молдова») and the name of a group stay whole.
  function shortName(name, whole) {
    const s = String(name || '').replace(/\s+/g, ' ').trim().split(/\s[|·]\s/)[0].trim();
    const first = s.split(' ')[0];
    return !whole && first.length >= 4 && first !== s ? first : s;
  }

  function create(d) {
    const P = () => d.places();
    const has = () => !!(d.on && d.on() && d.reg);
    let plain = null;       // { id, layout } — the plain screen of this window
    let kept = null;        // what was on the screen last: { at: 'plain' | <id>, name, plain: { id, layout } }

    // ── what was open last (this window: a page loaded again by itself; this device: a new start) ──
    function read() {
      for (const from of ['sessionStorage', 'localStorage']) {
        try {
          const v = JSON.parse(global[from].getItem(KEPT) || 'null');
          if (v && v.at && v.account === d.account()) return Object.assign(v, { same: from === 'sessionStorage' });
        } catch (_) { /* nothing kept */ }
      }
      return null;
    }
    let wrote = '';
    function keep() {
      if (!has()) return;
      const at = P() ? P().space : 'today';
      const v = JSON.stringify({ account: d.account(), at: isPlain(at) ? 'plain' : at, name: isPlain(at) ? '' : d.reg.nameOf(at),
        plain: plain && plain.layout && LB().flat(plain.layout).length ? { id: plain.id, layout: plain.layout } : null });
      if (v === wrote) return;
      wrote = v;
      for (const to of ['sessionStorage', 'localStorage']) { try { global[to].setItem(KEPT, v); } catch (_) { /* this load only */ } }
    }
    function first() {
      if (!has()) return 'today';
      kept = read();
      if (!kept) return 'today';
      const p = kept.plain;
      // (a start of its own takes a new id: two windows of one device never pin one screen)
      if (p && p.layout && global.WcSpaces.isOwnId(p.id)) plain = { id: kept.same ? p.id : global.WcSpaces.newId(), layout: LB().clean(p.layout) };
      if (kept.at === 'plain') return plain ? plain.id : 'today';
      return String(kept.at);
    }
    // The name of the screen of the start, before the list of the screens is read.
    const nameAtStart = (id) => (kept && kept.at === id && kept.name ? String(kept.name) : '');

    const isPlain = (id) => !!plain && plain.id === id;
    const layout = (id) => (isPlain(id) ? plain.layout : null);
    function plainId() {
      if (!plain) plain = { id: global.WcSpaces.newId(), layout: null };
      return plain.id;
    }

    // ── the name and the faces ──
    const rowName = (r) => (r.line && r.line.client) || r.title || '';
    function nameOfWord(w, title) {
      const [k, key] = [w[0], w.slice(2)];
      if (k === 's') {
        if (key === 'orders') return 'New orders';
        return (d.section(key) || {}).title || '';
      }
      const r = k === 'c' || k === 'o' ? d.rowOf(w) : null;
      if (r && r.kind === 'person') return shortName(rowName(r), !!(r.line && (r.line.kind === 'group' || /^g:/.test(r.line.ref || ''))));
      return shortName(title || (r && (r.topic || r.title)) || '', true);
    }
    function nameOf(l) {
      const out = [];
      for (const b of LB().flat(l)) {
        const c = LB().isChat(b) ? b.chats[0] || {} : b.ref || {};
        const n = nameOfWord(wordOf(b), c.client || c.title || '');
        if (n && !out.includes(n)) out.push(n);
      }
      return out.join(', ');
    }
    const plainName = () => (plain && plain.layout ? nameOf(plain.layout) : '');
    // The faces of a screen whose name follows what stands in it: the people first, two at most; one thing that is no person — its
    // mark; else null (the mark he picked, or the four tiles).
    function facesOf(e) {
      if (!e || !Array.isArray(e.has) || !e.free) return null;
      const people = e.has.map((w) => (w[0] === 'c' || w[0] === 'o' ? d.rowOf(w) : null)).filter((r) => r && r.kind === 'person')
        .map((r) => ({ name: rowName(r) || '?', photo: (r.face && r.face.photo) || (r.line && r.line.photo) || null }));
      if (people.length) return { people: people.slice(0, 2) };
      const s = e.has.length === 1 && e.has[0][0] === 's' ? d.section(e.has[0].slice(2)) : null;
      return s ? { mark: s.mark } : null;
    }
    const waits = (e) => !!e && Array.isArray(e.has) && e.has.some((w) => { const r = w[0] === 'c' || w[0] === 'o' ? d.rowOf(w) : null; return !!r && d.waiting(r); });

    // ── pinned and back ──
    // auto — a second thing beside the chat of the plain screen; else by his own press («+»).
    function pin(id, auto) {
      const l = P().layoutOf(id) || (plain && plain.layout);
      if (!d.reg.sure) { Promise.resolve(d.reg.load()).then(() => { if (isPlain(id) && d.reg.sure && (!auto || LB().flat(P().layoutOf(id)).length > 1)) pin(id, auto); }, () => null); return false; }
      const made = d.reg.add(nameOf(l) || 'New screen', 'space', { id, free: true, auto: !!auto, has: wordsOf(l) });
      if (!made) { d.say('24 screens at most.'); return false; }
      plain = null;
      P().adopt(id);
      keep();
      return true;
    }
    function changed(sp, l) {
      if (!has() || !P()) return;
      if (isPlain(sp)) {
        plain.layout = l;
        if (LB().flat(l).length > 1) pin(sp, true); else keep();
        return;
      }
      const e = P().knows(sp) ? d.reg.entry(sp) : null;
      if (e) d.reg.patch(sp, { name: nameOf(l) || (e.free ? 'New screen' : ''), has: wordsOf(l) });
    }
    function closed(sp, l) {
      const e = has() ? d.reg.entry(sp) : null;
      if (!e || !e.auto || LB().flat(l).length !== 1) return;
      plain = { id: sp, layout: l };   // first: the list without it still finds it on the screen
      d.reg.remove(sp);
      keep();
    }

    // ── opened ──
    // spec — what a row of the list carries or a thing from outside ({ ref }, { tile }, { block }, reveal).
    function open(spec) {
      if (!has() || !spec) return null;
      const id = plainId();
      const out = d.show(() => P().openAlone(id, spec));
      if (out) keep();
      return out;
    }
    // A pinned screen of his own press with this thing in it, or with nothing (spec null).
    function make(spec) {
      const was = plain;
      const id = global.WcSpaces.newId();
      plain = { id, layout: null };
      const ok = d.show(() => (spec ? !!P().openAlone(id, spec) : P().setSpace(id)));
      if (ok) pin(id, false);
      if (!isPlain(id)) plain = was;
      return ok;
    }

    // ── the two «+» ──
    // What can stand on a screen and has no row in the list of chats.
    const THINGS = ['calendar', 'docs', 'news', 'agents', 'shopping', 'em'];
    const BLOCK = { docs: 'pages', news: 'news', agents: 'agents' };   // a block of its own kind; the others are a block of their section
    const specOf = (id) => (BLOCK[id] ? { block: { id: BLOCK[id], kind: BLOCK[id] } } : { tile: { kind: 'section', ref: { section: id } } });
    const things = (run, want) => THINGS.filter((id) => !want || want(id)).map((id) => ({ id, s: d.section(id) })).filter((x) => x.s && x.s.has)
      .map((x) => ({ label: x.s.title, svg: d.svg(x.s.mark), onSelect: () => run(x.id) }));
    const newChat = () => ({ ref: d.newChat() });
    // The screen of a thing at the top now: the built-in place of its name, or one of his that holds it alone. null — none.
    const atTop = (id) => (d.reg.isBuiltin(id) ? (d.reg.has(id) ? id : null)
      : (d.reg.list.find((s) => s.own && Array.isArray(s.has) && s.has.length === 1 && s.has[0] === `s:${id}`) || { id: null }).id);
    function showThing(id) {
      if (d.reg.isBuiltin(id)) { d.reg.unhide(id); d.go(id); } else make(specOf(id));
    }
    function newMenu(anchor) {
      const at = P().space;
      const alone = isPlain(at) ? plainName() : '';
      const back = d.reg.removed.filter((x) => !THINGS.includes(x.id));
      const more = things(showThing, (id) => !atTop(id));   // what stands at the top already is a press on its row
      d.menu(anchor, [
        alone ? { label: `Pin “${alone}”`, svg: d.svg(d.marks.pin), onSelect: () => { if (isPlain(at)) pin(at, false); } } : null,
        { label: 'New chat', svg: d.svg(d.marks.pencil), onSelect: () => open(newChat()) },
        more.length ? { separator: true } : null,
        ...more,
        back.length ? { separator: true } : null,
        ...back.map((x) => ({ label: x.name, svg: d.svg(x.id === 'people' ? d.marks.people : x.id === 'wait' ? d.marks.wait : d.marks.home), onSelect: () => { d.reg.unhide(x.id); d.go(x.id); } })),
        { separator: true },
        { label: 'Empty screen', svg: d.svg(d.marks.space), onSelect: () => make(null) },
      ].filter(Boolean));
    }
    function addMenu(anchor) {
      const put = (spec) => { if (P().add(spec) === 'full') d.say('Six blocks at most on a screen.'); };
      d.menu(anchor, [{ label: 'New chat', svg: d.svg(d.marks.pencil), onSelect: () => put(newChat()) }, { separator: true }, ...things((id) => put(specOf(id)))]);
    }
    // × of a row: a built-in place goes off the top («+» brings it back), his own screen goes.
    function remove(id) {
      if (d.reg.isBuiltin(id)) { d.reg.hide(id); return; }
      d.reg.remove(id);
      P().forget(id);
    }

    // The list of the screens came or changed: what stands in a screen made before its list said it is read once.
    const asked = new Set();
    function listCame() {
      if (!has() || !P()) return;
      for (const s of d.reg.list) {
        if (!s.own || Array.isArray(s.has) || asked.has(s.id)) continue;
        asked.add(s.id);
        P().knowSpace(s.id).then((ok) => { if (ok) changed(s.id, P().layoutOf(s.id)); }, () => null);
      }
    }

    return { first, isPlain, plainName, nameAtStart, layout, open, changed, closed, went: keep, listCame, newMenu, addMenu, remove, facesOf, waits };
  }

  global.WcScreens = { create, wordOf, wordsOf, shortName };
})(typeof window !== 'undefined' ? window : globalThis);
