// webchat/wc-lane.js — the one owner of the scroll of the lane of messages (docs/spec/20-chat.md, «Как лента рисует себя»;
// docs/DESIGN-RULES.md, «Где встаёт чат»).
//
// Nothing else writes where the lane stands: dev-tools/test-lane-scroll.mjs holds it. Before 02.12.2026 twenty places of
// wc-thread.js wrote it, each by its own rule, and some a frame late: a frame with the lane elsewhere was painted, and the
// next one put it back — the lane jumped at Stop, at a send, at a read of the chat.
//
// One rule, kept after every change of the lane and before the frame is painted:
//   the reader is at the end (following) — the lane stands at its end: what grows there goes up, and what goes away at
//     the end leaves a blank of its height (the reserve), which the next growth takes up — nothing comes down;
//   the reader is higher — the message under his eyes stands where it stood, whatever grew, came or went around it.
// He lets the follow go by his own move up (the wheel, a finger, a key, the scrollbar) and takes it back at the very end,
// by a send or by the button «down».
//
// An answer of the model not read yet (Gennady 07.12.2026, docs/spec/21-chat-canvas.md «Одно «прочитано»»): the lane does
// not bring its end on the screen by itself — its last lines stay under the bottom edge (the follow stands that much higher,
// and a lane too short for it gets a blank over its first message, which stays for the visit). The answer is read when the
// reader's own hand brings its end on the screen: hooks.reached(node). Nothing of the lane's own scroll counts.
//
// How: after every change the module remembers what stands on the screen (mem) and at the next one puts it back (settle).
// A change of wc-thread.js goes through change(why, fn): the place is put right in the same task. Whatever else changes the
// height — a picture that came late, a word that streams, the field, «typing» — is heard by a ResizeObserver, whose call comes
// after the layout and before the paint. Nothing waits for another frame, and the browser's own scroll anchoring is off
// (wc-app.css, .wc-thread): two owners fought, and the Macs before Safari 27 have none. Its own scroll is told from the
// reader's by the value it left (put), not by a flag.
//
// What is taken from others: Telegram Web (Ajaxy/telegram-tt, MessageList.tsx) — the place is the distance of an anchor
// message, measured before and put back after in one go, the growth of the content is a ResizeObserver that pins only who was
// at the end, and the change of the field's height is taken into the same step; use-stick-to-bottom — its own scroll is known
// by the value written.
//
// The recorder of jumps (journal): the module sees by itself that the anchor moved more than JUMP_PX where the reader moved
// nothing, or that the lane went up and back; it notes why, how much, the kind of the chat, the surface, the version and
// whether the reader was at the end. No words, names or numbers of people, no timers; the last JUMPS_KEPT of them, on this
// device: lexDebug.lane() in the console.
(function (global) {
  'use strict';

  // The very end of the lane: only here does a reader who left it take the follow back.
  const END_PX = 2;
  // A blank larger than this share of the lane is not kept: what is over it comes down instead.
  const RESERVE_SHARE = 0.75;
  const SHRINK_MS = 150;     // the blank under the end closes in so long, and a quarter of a ms more for each pixel of it,
  const SHRINK_MAX_MS = 250; // never longer
  const LAST = 14;          // messages remembered at the end
  const NEXT = 24;          // … after the first one on the screen
  const CUT_PX = 40;        // the scroll at the end moved by so much with no hand on it: cut by the browser, not scrolled
  const JUMP_PX = 2;
  const BACK_MS = 1500;     // up and back within this is one jump
  const JUMPS_KEPT = 100;
  const JUMPS_A_MINUTE = 20;
  const JOURNAL = 'wcLaneJumps';
  const HIDDEN_MIN = 16;    // so much of an answer not read stays under the edge at least, whatever it does at its end

  let box = null;           // the node that scrolls
  let list = null;          // its messages
  let tail = null;          // the blank under the end
  let hooks = {};           // bars() scrolled(bySelf) sized(changed) left() info() held() → { node, px } | null, reached(node)
  let held = null;          // { node, px }: an answer whose last px stay under the bottom edge
  let filler = 0;           // the blank over the first message of a lane too short to keep the answer's end under the edge
  let follow = true;
  let reserve = 0;
  let mem = null;           // what stands on the screen: see look()
  let put = 0;              // the scroll as this module left it or saw it last
  let depth = 0;
  let inBars = false;
  let glide = null;         // a smooth scroll on its way: { end } or { to }
  let glideTimer = 0;
  let todo = null;          // a place asked for inside a change
  let loose = false;        // this change takes away on purpose: no blank for what went
  let pressed = null;       // { node, y } — the node a press holds
  let whys = [];

  const maxTop = () => Math.max(0, box.scrollHeight - box.clientHeight);
  const distEnd = () => box.scrollHeight - box.scrollTop - box.clientHeight;
  const atVeryEnd = () => distEnd() <= END_PX;
  const shown = (n) => n.isConnected && n.getClientRects().length > 0;
  const isTurn = (n) => n.classList.contains('wc-turn');
  const padTop = () => parseFloat(getComputedStyle(box).paddingTop) || 0;
  const padBottom = () => parseFloat(getComputedStyle(box).paddingBottom) || 0;

  // ── An answer not read: its end under the bottom edge ─────────────────────
  // The highest scroll at which the last px of the held answer are still under the visible bottom (the field and the bars
  // over the lane are not the screen: the padding of the box); Infinity — nothing is held.
  function holdTop() {
    if (!held || !held.node.isConnected || !shown(held.node)) return Infinity;
    const r = box.getBoundingClientRect();
    const bottom = held.node.getBoundingClientRect().bottom - r.top + box.scrollTop;
    return bottom - (box.clientHeight - padBottom()) - held.px;
  }
  // The end of the held answer is on the screen.
  function answerSeen() {
    if (!held || !held.node.isConnected || !shown(held.node)) return false;
    const r = box.getBoundingClientRect();
    return held.node.getBoundingClientRect().bottom <= r.bottom - padBottom() + 1;
  }
  function setFiller(px) {
    const to = px > 0.5 ? Math.round(px) : 0;
    if (to === filler) return;
    filler = to;
    list.style.marginTop = to ? `${to}px` : '';
  }
  // Asked of the thread at each settle: which answer is held now. A lane too short for it gets the blank it lacks over its
  // first message; once nothing is held the blank only goes as far as the lane has room to scroll (no move on the screen).
  function holdNow() {
    const was = held;
    let h = null;
    try { h = hooks.held ? hooks.held() : null; } catch (_) { h = null; }
    held = h && h.node && h.node.isConnected && shown(h.node) ? { node: h.node, px: Math.max(0, Number(h.px) || 0) } : null;
    if (held) {
      const top = holdTop();
      if (top < 0) setFiller(filler - top);
      else if (filler && top > 0) setFiller(Math.max(0, filler - top));
      if (!was || was.node !== held.node) setReserve(0);
    } else if (filler) {
      const room = maxTop() - reserve;
      if (room > 0.5) {
        const d = Math.min(filler, room);
        const st = box.scrollTop;
        setFiller(filler - d);
        write(st - d);
      }
    }
  }
  function write(y) {
    const to = Math.max(0, Math.min(y, maxTop()));
    if (Math.abs(to - box.scrollTop) > 0.25) box.scrollTop = to;
    put = box.scrollTop;
  }
  function setReserve(px) {
    const to = px > 0.5 ? Math.round(px * 10) / 10 : 0;
    if (to === reserve) return;
    reserve = to;
    if (tail) tail.style.marginTop = to ? `${to}px` : '';
  }
  // Where the content ends, the blank left out, and where a node stands — both counted from the top of the content.
  const contentEnd = (boxTop, st) => (tail ? tail.getBoundingClientRect().bottom - boxTop + st - reserve : box.scrollHeight - reserve);

  // ── What stands on the screen ─────────────────────────────────────────────
  // { w, h, sh, top, end, follow, nodes: [{ node, uid, y, c }], deep } — y from the top of the box, c from the top of the
  // content. Following — the last messages; reading — the first one on the screen and the ones after it (the first may go),
  // and the smallest block of it at the top of the screen (a long answer grows and breaks its lines anew inside).
  function look() {
    if (!box.clientHeight) return mem;
    const r = box.getBoundingClientRect();
    const st = box.scrollTop;
    const m = { w: box.clientWidth, h: box.clientHeight, sh: box.scrollHeight, top: st, end: contentEnd(r.top, st), room: reserve, follow, nodes: [], deep: null };
    const kids = list.children;
    const add = (n, y, h) => m.nodes.push({ node: n, uid: n.dataset.uid || '', y, h, c: y + st });
    if (follow) {
      for (let i = kids.length - 1; i >= 0 && m.nodes.length < LAST; i -= 1) {
        const n = kids[i];
        if (!isTurn(n) || !shown(n)) continue;
        const b = n.getBoundingClientRect();
        add(n, b.top - r.top, b.height);
      }
      m.nodes.reverse();
    } else {
      const edge = r.top + padTop();
      let i = firstBelow(kids, edge);
      for (; i < kids.length && m.nodes.length < NEXT; i += 1) {
        const n = kids[i];
        if (!isTurn(n) || !shown(n)) continue;
        const b = n.getBoundingClientRect();
        if (b.bottom <= edge) continue;
        add(n, b.top - r.top, b.height);
      }
      if (m.nodes.length) m.deep = deepOf(m.nodes[0].node, edge, r.top, st);
    }
    return m;
  }
  // The first child whose bottom is under the edge (a child with no box is passed over).
  function firstBelow(kids, edge) {
    let lo = 0;
    let hi = kids.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      let k = mid;
      while (k < hi && !kids[k].getClientRects().length) k += 1;
      if (k >= hi) { hi = mid; continue; }
      // A day line sticks to the top: it says nothing of where its place is.
      if (kids[k].classList.contains('lex-msg-day') && k + 1 < hi) {
        let t = k + 1;
        while (t < hi && (!kids[t].getClientRects().length || kids[t].classList.contains('lex-msg-day'))) t += 1;
        if (t < hi) k = t;
      }
      if (kids[k].getBoundingClientRect().bottom > edge) hi = mid; else lo = k + 1;
    }
    return lo;
  }
  function deepOf(turn, edge, boxTop, st) {
    let node = turn;
    for (let i = 0; i < 6; i += 1) {
      const next = [...node.children].find((n) => { const q = n.getBoundingClientRect(); return q.height > 0 && q.bottom > edge && getComputedStyle(n).display !== 'inline'; });
      if (!next || next.getBoundingClientRect().top > edge + 4) break;
      node = next;
    }
    if (node === turn) return null;
    const q = node.getBoundingClientRect();
    const y = q.top - boxTop;
    return { node, turn, y, c: y + st, share: q.top < edge && q.height ? (edge - q.top) / q.height : 0, edge: edge - boxTop };
  }
  // The remembered nodes as they stand now: a node drawn anew is found by its uid.
  function finder() {
    let byUid = null;
    return (x) => {
      if (x.node.isConnected && list.contains(x.node)) return shown(x.node) ? x.node : null;
      if (!x.uid) return null;
      if (!byUid) {
        byUid = new Map();
        for (const n of list.children) if (n.dataset.uid && isTurn(n) && !byUid.has(n.dataset.uid)) byUid.set(n.dataset.uid, n);
      }
      const n = byUid.get(x.uid);
      return n && shown(n) ? n : null;
    };
  }

  // ── The place put right ───────────────────────────────────────────────────
  function settle(why) {
    if (!box || depth || inBars) return;
    // Not on the screen: a place asked for waits till it is (the observer hears it come back).
    if (!box.clientHeight) { pressed = null; loose = false; return; }
    if (why) whys.push(why);
    if (hooks.bars) { inBars = true; try { hooks.bars(); } finally { inBars = false; } }
    holdNow();
    const r = box.getBoundingClientRect();
    const st = box.scrollTop;
    const end = contentEnd(r.top, st);
    const now = finder();
    const want = todo;
    const hold = pressed;
    const cut = loose;
    todo = null; pressed = null; loose = false;
    let free = null;
    if (want) placeAsked(want, r.top, st);
    else if (hold && hold.node.isConnected && shown(hold.node)) {
      standAt(st + (hold.node.getBoundingClientRect().top - r.top) - hold.y);
      follow = atVeryEnd();
    } else if (glide) chase();
    else if (follow) {
      let room = 0;
      if (mem && mem.follow && !cut && mem.nodes.length) {
        for (let i = mem.nodes.length - 1; i >= 0; i -= 1) {
          const n = now(mem.nodes[i]);
          if (!n) continue;
          // None of it was on the screen: there is nothing to hold in its place.
          if (mem.nodes[i].y + mem.nodes[i].h <= padTop()) { free = 'far'; break; }
          const c = n.getBoundingClientRect().top - r.top + st;
          const lost = (mem.end - mem.nodes[i].c) - (end - c);
          room = Math.max(0, reserve + lost);
          if (lost > 0.5 && room > box.clientHeight * RESERVE_SHARE) { room = 0; free = 'large'; }
          break;
        }
      }
      // an answer not read: the follow stands so much higher that its last lines stay under the edge
      // (the answer that shrinks a little — its sign of work gone at the end — does not pull the lane back down while
      // its end stays HIDDEN_MIN under the edge: no move back)
      if (held) {
        setReserve(0);
        const t = holdTop();
        write(Math.min(maxTop(), Math.max(t, Math.min(box.scrollTop, t + held.px - HIDDEN_MIN))));
      } else {
        setReserve(room);
        write(maxTop());
        if (reserve) shrinkSoon();
      }
    } else {
      const y = readingTop(r.top, st, now);
      if (y !== null) standAt(y); else { trim(); put = box.scrollTop; }
    }
    mem = look();
    note(want ? 'place' : hold ? 'press' : (cut || free) ? 'free' : '');
  }
  // The scroll at which what the reader reads stands where it stood; null — none of it is in the lane any more.
  function readingTop(boxTop, st, now) {
    if (!mem || mem.follow) return null;
    const d = mem.deep;
    if (d && d.node.isConnected && list.contains(d.node) && shown(d.node)) {
      const q = d.node.getBoundingClientRect();
      if (mem.w !== box.clientWidth && d.share) return st + (q.top - boxTop) + d.share * q.height - d.edge;
      return st + (q.top - boxTop) - d.y;
    }
    for (const x of mem.nodes) {
      const n = now(x);
      if (n) return st + (n.getBoundingClientRect().top - boxTop) - x.y;
    }
    return null;
  }
  // The scroll y, with as much of a blank under the end as it takes (a lane shorter than that has nowhere to scroll).
  function standAt(y) {
    const bare = maxTop() - reserve;
    setReserve(Math.max(0, y - bare));
    write(y);
  }
  // The part of the blank under the screen is not seen: it goes.
  function trim() {
    if (!reserve) return;
    const under = distEnd();
    if (under > 0.5) setReserve(Math.max(0, reserve - Math.floor(under)));
  }
  function placeAsked(p, boxTop, st) {
    stopGlide();
    let y = 0;
    if (p.node) {
      if (!p.node.isConnected || !shown(p.node)) { put = box.scrollTop; return; }
      const q = p.node.getBoundingClientRect();
      const at = st + q.top - boxTop;
      y = p.where === 'middle' ? at - (box.clientHeight - q.height) / 2 : at - padTop() - (p.under || 0);
    } else y = Number(p.top) || 0;
    if (p.smooth) {
      follow = false;
      setReserve(0);
      startGlide({ to: Math.max(0, Math.min(y, maxTop())) });
      return;
    }
    follow = false;
    setReserve(0);
    // a place of its own never shows the end of the answer that is held (it stands as far down as it may)
    write(Math.max(0, Math.min(y, holdTop())));
    if (p.take === 'end') follow = held ? box.scrollTop >= holdTop() - 1 : atVeryEnd();
    else if (p.take === 'near') follow = distEnd() < 60;
  }

  // ── The blank at the end goes, smoothly ───────────────────────────────────
  // Once nothing grows any more (the next frame), the blank under the end closes in SHRINK_MS: the lane comes down to the field
  // as a glide, never as a jump; what grows meanwhile takes up what is left of it.
  let shrink = null;        // { from, at, was } — the blank closing
  let shrinkRaf = 0;
  function shrinkSoon() {
    if (shrinkRaf) return;
    shrinkRaf = requestAnimationFrame(shrinkStep);
  }
  function shrinkStep(now) {
    shrinkRaf = 0;
    if (!box || !follow || glide || !box.clientHeight || !reserve) { shrink = null; return; }
    // Grown meanwhile: what is left of the blank closes from here.
    if (!shrink || Math.abs(shrink.was - reserve) > 0.5) shrink = { from: reserve, at: now };
    // 150 ms for a line, up to 250 for a larger blank: no step of the glide is a jump.
    const k = Math.min(1, (now - shrink.at) / Math.min(SHRINK_MAX_MS, SHRINK_MS + shrink.from / 4));
    const left = shrink.from * (1 - k) * (1 - k);
    setReserve(k >= 1 ? 0 : left);
    shrink.was = reserve;
    write(maxTop());
    mem = look();
    note('shrink');
    if (reserve) shrinkSoon(); else shrink = null;
  }

  // ── A smooth scroll (the button «down», the way back to a quote) ──────────
  function startGlide(g) {
    glide = g;
    clearTimeout(glideTimer);
    glideTimer = setTimeout(endGlide, 1200);
    box.scrollTo({ top: g.end ? maxTop() : g.to, behavior: 'smooth' });
  }
  function chase() {
    if (glide.end && Math.abs((glide.was || 0) - maxTop()) > 1) { glide.was = maxTop(); box.scrollTo({ top: maxTop(), behavior: 'smooth' }); }
    put = box.scrollTop;
  }
  function stopGlide() {
    if (!glide) return;
    glide = null;
    clearTimeout(glideTimer);
  }
  function endGlide() {
    if (!glide) return;
    const toEnd = !!glide.end;
    stopGlide();
    put = box.scrollTop;
    if (toEnd) follow = true;
    else if (atVeryEnd()) follow = true;
    mem = null;
    rebase();
    settle('glide');
    if (hooks.scrolled) hooks.scrolled(true);
  }

  // ── The reader's own hand ─────────────────────────────────────────────────
  // The wheel, a finger, the scrollbar, a key; a scroll that follows it goes on being his.
  let handAt = -1e9;
  let down = false;
  const hand = () => { handAt = performance.now(); };
  const handOn = () => down || performance.now() - handAt < 400;
  function leave() {
    stopGlide();
    // A lane that fits the screen has nowhere to be left for.
    if (!follow || box.scrollTop <= 0.5) return;
    follow = false;
    mem = look();
    rebase();
    if (hooks.left) hooks.left();
  }
  // Where he scrolled is his place from now.
  function taken() {
    const st = box.scrollTop;
    const up = st < put - 0.5;
    put = st;
    if (held) {
      // His hand brought the end of the answer on the screen: it is read (the thread lets it go at once); short of it, the
      // place is his — the follow would pull him back over the end he is going to.
      if (answerSeen()) {
        const node = held.node;
        held = null;
        follow = atVeryEnd();
        if (hooks.reached) hooks.reached(node);
      } else if (follow && Math.abs(st - holdTop()) > 1) { follow = false; if (up && hooks.left) hooks.left(); }
    } else if (up && follow && !atVeryEnd()) { follow = false; if (hooks.left) hooks.left(); } else if (!up && !follow && atVeryEnd()) follow = true;
    trim();
    put = box.scrollTop;
    mem = look();
    rebase();
  }
  function onScroll() {
    if (!box.clientHeight) return;
    const st = box.scrollTop;
    if (glide) {
      put = st;
      const to = glide.end ? maxTop() : glide.to;
      if (Math.abs(st - to) <= 1) endGlide();
      else if (hooks.scrolled) hooks.scrolled(true);
      return;
    }
    if (Math.abs(st - put) <= 1) { if (hooks.scrolled) hooks.scrolled(true); return; }
    if (handOn()) hand();
    else if (mem && (mem.w !== box.clientWidth || mem.h !== box.clientHeight || Math.abs(mem.sh - box.scrollHeight) > 1
      || (follow && Math.abs(st - put) <= CUT_PX))) {
      // Not his: the lane or its content changed its size, and the browser cut the scroll with it — for a moment too, when a
      // field that is being measured is low and high again within one task.
      settle('size');
      if (hooks.scrolled) hooks.scrolled(true);
      return;
    } else if (performance.now() - handAt > 1500) foreign(st - put);   // the tail of his own wheel comes late under load
    taken();
    if (hooks.scrolled) hooks.scrolled(false);
  }
  // Before a change: a scroll of his whose event has not come yet is taken.
  function catchUp() {
    if (!box.clientHeight || glide) return;
    if (handOn() && Math.abs(box.scrollTop - put) > 1 && mem && mem.w === box.clientWidth && mem.h === box.clientHeight && Math.abs(mem.sh - box.scrollHeight) <= 1) taken();
  }

  // ── The recorder of jumps ─────────────────────────────────────────────────
  // What the last painted frame showed against this one: the positions of both are those settle measured anyway, and they
  // are compared after the paint — nothing is read of the page for it.
  let painted = null;       // { nodes } as the last frame showed them
  let waits = false;
  let frameWhy = [];
  let frameOwn = false;     // the frame has a move asked for: a place, a press, the reader's scroll
  let frameSize = false;
  let lastMove = null;      // { d, at, why }
  let minute = { at: 0, n: 0 };
  const chan = typeof MessageChannel === 'function' ? new MessageChannel() : null;
  if (chan) chan.port1.onmessage = () => compare();
  function rebase() { painted = mem; frameWhy = []; frameOwn = false; frameSize = false; lastMove = null; }
  function note(own) {
    if (own) frameOwn = true;
    frameWhy.push(...whys);
    whys = [];
    if (painted && mem && (painted.w !== mem.w || painted.h !== mem.h || Math.abs((painted.sh - painted.end - painted.room) - (mem.sh - mem.end - mem.room)) > 1)) frameSize = true;
    if (waits) return;
    waits = true;
    // Once more before this frame is painted: what followed the change in a task of its own (the observers of the list) may
    // have brought the height back to where it was, and then the ResizeObserver says nothing.
    requestAnimationFrame(() => {
      settle('');
      if (chan) chan.port2.postMessage(0); else compare();
    });
  }
  function compare() {
    waits = false;
    const was = painted;
    const is = mem;
    const why = frameWhy;
    const own = frameOwn;
    const size = frameSize;
    painted = is;
    frameWhy = []; frameOwn = false; frameSize = false;
    if (!was || !is || own || glide || was === is) return;
    const at = new Map();
    for (const x of is.nodes) { at.set(x.node, x.y); if (x.uid && !at.has(x.uid)) at.set(x.uid, x.y); }
    const order = was.follow ? [...was.nodes].reverse() : was.nodes;
    const ref = order.find((x) => at.has(x.node) || (x.uid && at.has(x.uid)));
    if (!ref) return;
    const d = (at.has(ref.node) ? at.get(ref.node) : at.get(ref.uid)) - ref.y;
    if (Math.abs(d) <= JUMP_PX) return;
    const t = performance.now();
    const back = lastMove && t - lastMove.at < BACK_MS && Math.sign(lastMove.d) !== Math.sign(d) ? lastMove : null;
    lastMove = { d, at: t };
    if (size) { lastMove = null; return; }
    if (was.follow && is.follow) {
      // Up at the end is the follow itself; down is content cut off, up and down is a jump there and back.
      if (back) jump('back', d, why);
      else if (d > 0) jump('down', d, why);
    } else if (!was.follow && !is.follow) jump('shift', d, why);
  }
  function foreign(px) { if (Math.abs(px) > JUMP_PX) jump('foreign', px, []); }
  function jump(kind, px, why) {
    const t = Date.now();
    if (t - minute.at > 60000) minute = { at: t, n: 0 };
    if ((minute.n += 1) > JUMPS_A_MINUTE) return;
    let info = {};
    try { info = (hooks.info && hooks.info()) || {}; } catch (_) { /* the journal never breaks the lane */ }
    const one = { at: new Date(t).toISOString(), kind, px: Math.round(px * 10) / 10, why: [...new Set(why)].slice(0, 4).join(',') || '—',
      end: follow, chat: info.chat || '', on: info.on || '', v: info.v || '' };
    if (global.lexLog) global.lexLog('[lane] jump', one);
    try {
      const all = journal();
      all.push(one);
      localStorage.setItem(JOURNAL, JSON.stringify(all.slice(-JUMPS_KEPT)));
    } catch (_) { /* no storage: the journal of this device is empty */ }
  }
  function journal() {
    try { const v = JSON.parse(localStorage.getItem(JOURNAL) || '[]'); return Array.isArray(v) ? v : []; } catch (_) { return []; }
  }

  const WcLane = {
    init(h) {
      hooks = h || {};
      box = document.getElementById('wc-thread');
      list = document.getElementById('wc-turns');
      tail = document.getElementById('wc-thread-tail');
      if (!box || !list) return;
      box.addEventListener('scroll', onScroll, { passive: true });
      if ('onscrollend' in global) box.addEventListener('scrollend', () => { if (glide) endGlide(); }, { passive: true });
      box.addEventListener('wheel', (e) => { hand(); if (e.deltaY < 0) leave(); else stopGlide(); }, { passive: true });
      let touchY = null;
      box.addEventListener('touchstart', (e) => { touchY = e.touches && e.touches[0] ? e.touches[0].clientY : null; }, { passive: true });
      box.addEventListener('touchmove', (e) => {
        hand();
        const y = e.touches && e.touches[0] ? e.touches[0].clientY : null;
        // The finger goes down — the chat goes up, to what was written before.
        if (touchY !== null && y !== null && y > touchY + 1) leave();
        touchY = y;
      }, { passive: true });
      box.addEventListener('touchend', () => { touchY = null; }, { passive: true });
      box.addEventListener('pointerdown', () => { down = true; }, { passive: true });
      global.addEventListener('pointerup', () => { down = false; }, { passive: true });
      global.addEventListener('pointercancel', () => { down = false; }, { passive: true });
      // A message carried out of the chat of a tile: its release may be heard by the board, not by this window.
      box.addEventListener('pointerenter', (e) => { if (!e.buttons) down = false; }, { passive: true });
      box.addEventListener('pointermove', (e) => { if (!e.buttons) down = false; }, { passive: true });
      document.addEventListener('keydown', (e) => {
        const k = e.key;
        const up = k === 'ArrowUp' || k === 'PageUp' || k === 'Home' || (k === ' ' && e.shiftKey);
        if (!up && !(k === 'ArrowDown' || k === 'PageDown' || k === 'End' || k === ' ')) return;
        const t = e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;
        if (t && t !== document.body && t !== document.documentElement && !box.contains(t)) return;
        hand();
        if (up) leave();
      });
      if (typeof ResizeObserver === 'function') {
        const seen = new ResizeObserver((got) => {
          const sized = got.some((x) => x.target === box);
          settle(sized ? 'size' : 'grow');
          if (hooks.sized) hooks.sized(sized);
        });
        for (const n of box.children) if (n !== tail) seen.observe(n, { box: 'border-box' });
        seen.observe(box, { box: 'border-box' });
      }
      mem = look();
      if (global.lexDebug) { try { global.lexDebug.lane = journal; } catch (_) { /* a frozen gate */ } }
    },
    owns: (node) => !!box && node === box,
    // The lane moves by itself smoothly now (the blank closing, the button «down»): for the stand of the measurement.
    moving: () => !!(glide || shrink),
    get following() { return follow; },
    dist: () => (box ? distEnd() : 0),

    // The lane changes by fn (synchronous): what the reader sees is put right before this call returns. Changes inside a
    // change are one. o.node — the node a press holds: it stands where it stood. o.loose — what goes is taken away on
    // purpose (the talk hidden): the end comes down, no blank is left for it.
    change(why, fn, o) {
      if (!box) return fn();
      if (!depth) {
        catchUp();
        if (o && o.node && o.node.isConnected && box.clientHeight) pressed = { node: o.node, y: o.node.getBoundingClientRect().top - box.getBoundingClientRect().top };
      }
      if (o && o.loose) loose = true;
      depth += 1;
      try { return fn(); } finally {
        depth -= 1;
        if (!depth) settle(why);
        else WcLane.why(why);
      }
    },
    // Put right after a change nobody wrapped.
    settle(why) { settle(why || 'keep'); },
    // Whose growth the next frame is (the recorder of jumps); the observer puts the place right.
    why(w) { if (whys.length < 8) whys.push(w); },
    // This change takes away on purpose (o.loose of change, from inside it).
    loosen() { loose = true; },
    // Another chat stands in the lane: nothing of the last one is kept.
    fresh() {
      stopGlide();
      follow = true;
      mem = null;
      todo = null;
      held = null;
      setReserve(0);
      setFiller(0);
      rebase();
    },
    // The answer held under the edge now (null — none), and the blank over a short lane: for the checks.
    get held() { return held ? held.node : null; },
    filler: () => filler,
    // The whole lane stands on the screen without a scroll — its messages, without the blank over a short lane and the
    // reserve under its end (a task chat of an agent that fits is read at once: wc-thread.js heldAnswer, 08.12.2026).
    fits: () => !!box && box.clientHeight > 0 && box.scrollHeight - filler - reserve <= box.clientHeight + 1,
    // The answer is read by a press (the button «down», a send): it is let go before the lane goes to the end.
    letGo() { held = null; },
    // The reader is at the end from now on (a send, the button «down»).
    toEnd(o) {
      if (!box) { follow = true; return; }
      if (o && o.smooth && box.clientHeight && distEnd() > 1) { follow = true; startGlide({ end: true, was: maxTop() }); return; }
      stopGlide();
      follow = true;
      todo = null;
      settle('end');
    },
    // Places: a node in the middle of the lane or a little under its top, or a scroll of before. take — 'end': the reader
    // who stands at the very end by it follows; 'near' — within 60 of it.
    toNode(node, o) { todo = { node, where: 'under', ...(o || {}) }; settle('place'); },
    toTop(top, o) { todo = { top, ...(o || {}) }; settle('place'); },
    top: () => (box ? box.scrollTop : 0),
    // The lane is about to move to another place of the page: a scrolling node taken out and put back starts at its top.
    // → the function that puts the reader back.
    hold() {
      if (!box || !box.isConnected) return () => {};
      catchUp();
      return () => settle('move');
    },
    // A row of something inside a message comes into sight (the sources of an answer), as little as it takes.
    reveal(node) {
      if (!box || !node || !box.contains(node) || !box.clientHeight) return;
      const r = box.getBoundingClientRect();
      const q = node.getBoundingClientRect();
      const pb = parseFloat(getComputedStyle(box).paddingBottom) || 0;
      const over = r.top + padTop() - q.top;
      const under = q.bottom - (r.bottom - pb);
      if (over > 0) WcLane.toTop(box.scrollTop - over, { take: 'end', smooth: true });
      else if (under > 0) WcLane.toTop(box.scrollTop + under, { take: 'end', smooth: true });
    },
    journal,
  };
  global.WcLane = WcLane;
})(typeof self !== 'undefined' ? self : globalThis);
