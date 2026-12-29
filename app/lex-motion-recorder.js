// lex-motion-recorder.js — the motion check's eyes inside a page (docs/TOOLS.md, «Проверка движения»). Plain JS, no imports,
// no engine of its own: Playwright puts it into every frame of a page (addInitScript), and the same text can be evaluated
// in any WebView (the Mac app's WKWebView). Between start() and stop() it looks at the page on EVERY animation frame and
// writes down what moved that nobody asked to move:
//
//   shift     a visible element moved on the screen (getBoundingClientRect: a layout change, a transform, a slide —
//             all count), and the move is not explained by a scroll of its container;
//   scroll    a scroll container changed its position without a command, and what was on top of it moved on the screen
//             (a scroll that the browser compensates — scroll anchoring — moves nothing and is not a finding);
//   recreate  an element with a stable key (data-uid, data-flow-key, data-id … or the same tag, class and text) was removed
//             and a NEW node with that key came back — the user sees it blink;
//   rerender  a list was emptied and filled again (or most of its children replaced in one go);
//   flicker   a visible element was hidden (display, visibility, opacity 0, zero size) and shown again within half a second;
//   (Chromium only) the Layout Instability API's own `layout-shift` entries, hadRecentInput ones too — a second witness.
//
// Each finding says what (a short selector, its key, its first words), the kind, how many px, the frame and the ms from
// start(), how many children moved with it, and what came just before it: the DOM writes of the page with the place in
// the page's code that made them (the recorder wraps appendChild, insertBefore, innerHTML, style.*, scrollTop … while it
// records, and reads the caller from the stack), the mutations and the sizes that changed.
//
//   __motion.start({ minPx = 1, keys = [...] })      starts a recording (a new one; the old findings go)
//   __motion.command(ms = 400, what = 'scroll')       the test itself scrolls now: container scrolls in the next ms are
//                                                      commanded, not jumps
//   __motion.expect([{ sel, kind, dir, maxPx, why }])  motion the scenario declares (a new line grows the field, the sent
//                                                      message enters): a finding that fits goes to `expected`
//   __motion.mark(name)                               a moment of the scenario (the first word of an answer, its end):
//                                                      the run tells each finding against the marks
//   __motion.stop() → { frames, ms, findings, expected, witness, events, marks }
//   __motion.peek() → the same without stopping
//
// One file, two users (03.12.2026): the stand (check-motion.mjs puts this text into every frame) and the quiet watcher of
// the live app (lex-motion-watch.js, loaded by webchat/index.html). `window.__motion` is the stand's instance;
// `LexMotionRecorder.create(o)` makes another, independent one — the watcher's, so that a stand recording and a watcher's
// window never reset each other. Options of create() (the defaults are the stand's, unchanged):
//   trace   true — wrap the page's DOM writes to name the cause of a finding (the stand); false — never wrap anything
//           (the live watcher: no stack is read on any write)
//   roots   null — every element of the body is measured on each frame; a function → [elements] — only these and what
//           is inside them (the live watcher: its main parts)
//   keepEl  false; true — every finding of stop()/peek() carries its element as `el` (the watcher reads its part)
//   prime   false; true — start() takes its first look at once, in the same task (the watcher: the act that opens a
//           window changes the page right after); start({ prime }) decides for one recording
// Each instance counts what it costs: `cost` → { frames, ms } — the time of its own frame work (the tick).
(function () {
  'use strict';
  if (window.LexMotionRecorder) return;
  function create(o) {
    const base = Object.assign({ trace: true, roots: null, keepEl: false, prime: false }, o || {});
    let costMs = 0; let costFrames = 0; let costMax = 0; let costPrime = 0;
    const ME = /motion-recorder/;   // lex-motion-recorder.js: its own lines are not the page's

    const KEY_ATTRS = ['data-uid', 'data-flow-key', 'data-key', 'data-chat-key', 'data-id', 'data-unread-chat', 'data-turn-uid', 'data-order'];
    const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'BR', 'WBR', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'TITLE', 'OPTION']);
    // Removed-and-back, hidden-and-shown, emptied-and-filled count when they come back within half a second — by the clock
    // AND within 30 frames (half a second at 60 Hz). By frames alone a loaded Mac (11 frames a second, 16.12.2026) took a
    // scene's own leave and return 0.9 s apart for a flicker: the head of News in news-reopen-narrow, red on main only
    // under load.
    const RECENT = 30;
    const RECENT_MS = 500;
    const raf = window.requestAnimationFrame.bind(window);
    const now = () => performance.now();

    let on = false;
    let opt = { minPx: 1, keys: KEY_ATTRS };
    let t0 = 0;
    let marks = [];
    let frame = 0;
    let prev = new Map();         // element → its box of the last frame
    let scrollers = new Set();
    let spinning = [];            // elements under an infinite animation
    let scrollPrev = new Map();   // container → [scrollLeft, scrollTop]
    let cmdUntil = -1;
    let expects = [];
    let findings = [];
    let events = [];              // the ring of what happened: DOM writes, mutations, sizes
    let witness = [];
    let hidden = new Map();       // element → { frame, box }
    let removed = new Map();      // key → { node, frame, box }
    let emptied = new Map();      // list → { frame, n }
    let mo = null;
    let po = null;

    // ── naming ──
    const keyOf = (el) => {
      if (!el || el.nodeType !== 1) return '';
      for (const a of opt.keys) { const v = el.getAttribute(a); if (v) return `${a}=${v}`; }
      if (el.__boardRef && el.__boardRef.chatKey) return `row=${el.__boardRef.chatKey}`;
      if (el.tagName === 'IFRAME' && el.src) { const m = /[?&]key=([^&]+)/.exec(el.src); return `iframe=${m ? decodeURIComponent(m[1]) : el.src.slice(-60)}`; }
      return '';
    };
    const words = (el) => String((el && el.textContent) || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    const short = (el) => {
      if (!el || el.nodeType !== 1) return String(el);
      if (el === document.documentElement) return 'html';
      if (el === document.body) return 'body';
      let s = el.tagName.toLowerCase();
      if (el.id) s += `#${el.id}`;
      const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter((c) => c && !/^is-|^has-/.test(c)).slice(0, 2) : [];
      if (cls.length) s += `.${cls.join('.')}`;
      return s;
    };
    // A selector path a person can read: up to the nearest ancestor with an id, three steps at most.
    const pathOf = (el) => {
      const parts = [];
      for (let e = el, i = 0; e && e.nodeType === 1 && i < 3; e = e.parentElement, i += 1) {
        parts.unshift(short(e));
        if (e.id) break;
      }
      return parts.join(' > ');
    };
    const sigOf = (el) => `${el.tagName}|${typeof el.className === 'string' ? el.className : ''}|${words(el)}`;

    // ── who wrote: the caller of a DOM write, from the stack (Chrome «at f (url:l:c)», WebKit «f@url:l:c») ──
    function caller() {
      const st = String(new Error().stack || '').split('\n');
      for (const raw of st) {
        const line = raw.trim();
        if (ME.test(line)) continue;
        const u = /((?:https?|file|lex|app):\/\/[^\s()]+?):(\d+)(?::\d+)?\)?$/.exec(line);
        if (!u) continue;
        const file = u[1].split('?')[0].replace(/^.*\//, '');
        if (!file) continue;
        const f = /^at\s+(.+?)\s+\(/.exec(line) || /^(.*?)@/.exec(line);
        const fn = ((f && f[1]) || '').replace(/^(async\s+|Object\.|HTMLElement\.|global code)/, '').trim();
        return `${file}:${u[2]}${fn ? ` ${fn}` : ''}`;
      }
      return '';
    }
    function note(e) {
      if (!on) return;
      e.frame = frame + 1;   // a write between frames f and f+1 is seen in f+1
      e.ms = Math.round(now() - t0);
      events.push(e);
      if (events.length > 600) events.splice(0, events.length - 600);
    }
    // The page's DOM writes, wrapped once (forever: cheap while not recording).
    let hooked = false;
    function hook() {
      if (hooked) return;
      hooked = true;
      const wrap = (proto, name, op, what) => {
        const d = Object.getOwnPropertyDescriptor(proto, name);
        if (!d || typeof d.value !== 'function') return;
        const orig = d.value;
        Object.defineProperty(proto, name, Object.assign({}, d, {
          value: function (...a) {
            const host = (this && this.__owner) || this;
            if (on && host && (host.isConnected || (a[0] && a[0].isConnected))) {
              try { note({ type: op, el: host, what: what ? what.call(this, a) : pathOf(host), by: caller() }); } catch (_) { /* never in the way */ }
            }
            return orig.apply(this, a);
          },
        }));
      };
      const setter = (proto, name, op, cond) => {
        const d = Object.getOwnPropertyDescriptor(proto, name);
        if (!d || !d.set) return;
        Object.defineProperty(proto, name, Object.assign({}, d, {
          set: function (v) {
            if (on && (!cond || cond(this, v))) {
              try { note({ type: op, el: this.__owner || this, what: `${name}=${String(v).slice(0, 40)}`, by: caller() }); } catch (_) { /* never in the way */ }
            }
            return d.set.call(this, v);
          },
        }));
      };
      const N = Node.prototype; const E = Element.prototype;
      const childWhat = function (a) { return `${pathOf(this)} ← ${a[0] && a[0].nodeType === 1 ? short(a[0]) : '#text'}`; };
      wrap(N, 'appendChild', 'insert', childWhat);
      wrap(N, 'insertBefore', 'insert', childWhat);
      wrap(N, 'removeChild', 'remove', function (a) { return `${pathOf(this)} ✕ ${a[0] && a[0].nodeType === 1 ? short(a[0]) : '#text'}`; });
      wrap(N, 'replaceChild', 'replace', childWhat);
      for (const n of ['append', 'prepend', 'replaceChildren', 'before', 'after', 'replaceWith', 'insertAdjacentElement', 'insertAdjacentHTML']) wrap(E, n, n === 'replaceChildren' || n === 'replaceWith' ? 'replace' : 'insert');
      wrap(E, 'remove', 'remove');
      wrap(E, 'setAttribute', 'attr', function (a) { return `${pathOf(this)} [${a[0]}=${String(a[1]).slice(0, 30)}]`; });
      wrap(E, 'toggleAttribute', 'attr', function (a) { return `${pathOf(this)} [${a[0]}]`; });
      wrap(E, 'scrollIntoView', 'scroll-call');
      wrap(E, 'scrollTo', 'scroll-call');
      wrap(E, 'scrollBy', 'scroll-call');
      wrap(E, 'scroll', 'scroll-call');
      setter(E, 'innerHTML', 'replace');
      setter(E, 'className', 'attr');
      setter(N, 'textContent', 'replace', (el) => el.nodeType === 1 && el.childElementCount > 0);
      setter(E, 'scrollTop', 'scroll-set', (el) => { scrollers.add(el); return true; });
      setter(E, 'scrollLeft', 'scroll-set', (el) => { scrollers.add(el); return true; });
      // style.x = … : the style object does not know its element; it is written down by the element that asked for it.
      const sd = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'style');
      if (sd && sd.get) {
        Object.defineProperty(HTMLElement.prototype, 'style', Object.assign({}, sd, {
          get: function () { const s = sd.get.call(this); try { if (s && !s.__owner) Object.defineProperty(s, '__owner', { value: this }); } catch (_) { /* frozen */ } return s; },
        }));
      }
      const C = CSSStyleDeclaration.prototype;
      for (const p of ['transform', 'translate', 'height', 'minHeight', 'maxHeight', 'top', 'bottom', 'left', 'marginTop', 'marginBottom', 'paddingTop', 'paddingBottom', 'display', 'visibility', 'opacity', 'position', 'width']) setter(C, p, 'style');
      wrap(C, 'setProperty', 'style', function (a) { return `${pathOf(this.__owner)} {${a[0]}: ${String(a[1]).slice(0, 30)}}`; });
      wrap(C, 'removeProperty', 'style', function (a) { return `${pathOf(this.__owner)} {${a[0]}: —}`; });
    }

    // ── the frame ──
    const visible = (el) => {
      if (el.checkVisibility) return el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true });
      const s = getComputedStyle(el);
      return s.visibility !== 'hidden' && s.opacity !== '0' && s.display !== 'none';
    };
    // a box the user can see by itself: words, a picture, a field, a background, a border, a shadow (not an empty spacer)
    const CLEAR = /^(transparent|rgba\(0, 0, 0, 0\))$/;
    function paints(el) {
      if (/^(IMG|svg|SVG|CANVAS|VIDEO|IFRAME|INPUT|TEXTAREA|SELECT|BUTTON|HR|PROGRESS)$/.test(el.tagName)) return true;
      for (const n of el.childNodes) if (n.nodeType === 3 && n.data.trim()) return true;
      const s = getComputedStyle(el);
      if (s.backgroundImage !== 'none' || !CLEAR.test(s.backgroundColor) || s.boxShadow !== 'none') return true;
      const bw = parseFloat(s.borderTopWidth) + parseFloat(s.borderBottomWidth) + parseFloat(s.borderLeftWidth) + parseFloat(s.borderRightWidth);
      return bw > 0 && !CLEAR.test(s.borderTopColor);
    }
    // stuck to its container (position sticky or fixed, itself or a box above it inside the container): it stays where it
    // is whatever the scroll, so it can be no anchor (03.12.2026: the day's «Today» stuck at the top hid a jump of 1400 px)
    function pinned(el, c) {
      for (let e = el; e && e !== c; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === 'sticky' || p === 'fixed') return true; }
      return false;
    }
    // what is measured: the whole body, or the roots the watcher named and what is inside them
    function scope() {
      if (!base.roots) return document.body ? document.body.getElementsByTagName('*') : [];
      const out = [];
      let rs = [];
      try { rs = base.roots() || []; } catch (_) { rs = []; }
      for (const r of rs) {
        if (!r || !r.isConnected || out.includes(r)) continue;
        out.push(r);
        for (const e of r.getElementsByTagName('*')) out.push(e);
      }
      return out;
    }
    function findScrollers() {
      const set = new Set();
      const root = document.scrollingElement || document.documentElement;
      set.add(root);
      for (const el of scope()) {
        const s = getComputedStyle(el);
        if (/auto|scroll|overlay/.test(s.overflowY + s.overflowX)) set.add(el);
      }
      scrollers = set;
      spinning = [];
      try {
        for (const a of document.getAnimations()) {
          const t = a.effect && a.effect.getTiming && a.effect.getTiming();
          if (t && t.iterations === Infinity && a.effect.target) spinning.push(a.effect.target);
        }
      } catch (_) { /* no getAnimations */ }
    }
    // An infinite animation that began after the last look (a ring of «busy», the sign «Lex thinks» that came a frame ago):
    // its element and those up to three levels around it are asked themselves, so a dot of a wave is never «a shift».
    const spinsNow = (el) => {
      for (let e = el, i = 0; e && i < 4; e = e.parentElement, i += 1) {
        if (spinning.includes(e)) return true;
        try {
          for (const a of e.getAnimations()) {
            const t = a.effect && a.effect.getTiming && a.effect.getTiming();
            if (t && t.iterations === Infinity) { spinning.push(e); return true; }
          }
        } catch (_) { return false; }
      }
      return false;
    };
    const root = () => document.scrollingElement || document.documentElement;
    // a box that scrolls is a scroll container from that moment, whatever its style said at the last look
    document.addEventListener('scroll', (e) => { if (on && e.target && e.target.nodeType === 1) scrollers.add(e.target); }, true);
    const containerOf = (el) => {
      for (let e = el.parentElement; e; e = e.parentElement) if (scrollers.has(e)) return e;
      return root();
    };

    // A frame of the board nobody sees (webchat/wc-board-live.js: a chat left for another, the frame started ahead, a chat in
    // its place and not shown yet — reveal gives it .is-ready, until then its opacity is 0) is hidden from outside, and its
    // own page does not know it: nothing in it jumps before anybody's eyes (29.12.2026).
    const offScreen = () => { try { const fe = window.frameElement; return !!fe && (fe.style.visibility === 'hidden' || (fe.classList.contains('lex-live-frame') && !fe.classList.contains('is-ready'))); } catch (_) { return false; } };
    function tick() {
      if (!on) return;
      const tc = now();
      frame += 1;
      if (offScreen()) { prev = new Map(); scrollPrev = new Map(); hidden.clear(); removed.clear(); emptied.clear(); raf(tick); return; }
      if (frame === 1 || frame % 15 === 0) findScrollers();
      const T = opt.minPx;
      const ms = Math.round(now() - t0);
      const W = window.innerWidth; const H = window.innerHeight;
      // the scroll of every container this frame, and how much it moved since the last one (own and of its chain)
      const sNow = new Map();
      const sDelta = new Map();
      for (const c of scrollers) { if (c.isConnected || c === root()) sNow.set(c, [c.scrollLeft, c.scrollTop]); }
      const chain = new Map();
      const chainOf = (c) => {
        if (chain.has(c)) return chain.get(c);
        const a = sNow.get(c); const b = scrollPrev.get(c);
        const own = a && b ? [a[0] - b[0], a[1] - b[1]] : [0, 0];
        sDelta.set(c, own);
        const up = c === root() ? [0, 0] : chainOf(containerOf(c));
        const v = [own[0] + up[0], own[1] + up[1]];
        chain.set(c, v);
        return v;
      };
      const cur = new Map();
      const moved = [];
      const resized = [];
      const all = scope();
      const clipOf = new Map();
      for (const el of all) {
        if (SKIP_TAGS.has(el.tagName) || (el.ownerSVGElement)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 1 && r.height < 1) continue;
        if (r.bottom <= 0 || r.top >= H || r.right <= 0 || r.left >= W) continue;
        const c = containerOf(el);
        // clipped away by its scroll container: not on the screen
        if (c !== root()) {
          let cr = clipOf.get(c);
          if (!cr) { cr = c.getBoundingClientRect(); clipOf.set(c, cr); }
          if (r.bottom <= cr.top || r.top >= cr.bottom || r.right <= cr.left || r.left >= cr.right) continue;
        }
        const box = { l: r.left, t: r.top, w: r.width, h: r.height, c };
        if (r.width * r.height >= 200 && !visible(el)) continue;
        cur.set(el, box);
        const p = prev.get(el);
        if (!p) {
          const hd = hidden.get(el);
          if (hd && frame - hd.frame <= RECENT && ms - hd.ms <= RECENT_MS) {
            put({ kind: 'flicker', el, frame, ms, px: Math.round(box.h), frames: frame - hd.frame, note: `hidden ${frame - hd.frame} frame(s), then shown again` });
          }
          hidden.delete(el);
          continue;
        }
        const dvx = box.l - p.l; const dvy = box.t - p.t;
        if (Math.abs(dvx) > T || Math.abs(dvy) > T) {
          const sc = chainOf(c);
          const lx = dvx + sc[0]; const ly = dvy + sc[1];
          if (Math.abs(lx) > T || Math.abs(ly) > T) moved.push({ el, dx: dvx, dy: dvy });
        }
        if (Math.abs(box.w - p.w) > T || Math.abs(box.h - p.h) > T) resized.push({ el, dw: box.w - p.w, dh: box.h - p.h });
      }
      // what left the screen while still in the page: hidden (not scrolled or moved away)
      for (const [el, p] of prev) {
        if (cur.has(el) || !el.isConnected) continue;
        const r = el.getBoundingClientRect();
        const gone = (r.width < 1 && r.height < 1) || !visible(el);
        if (gone && !hidden.has(el)) hidden.set(el, { frame, ms, box: p });
      }
      for (const [el, hd] of hidden) if (frame - hd.frame > RECENT || ms - hd.ms > RECENT_MS || !el.isConnected) hidden.delete(el);
      // only the outermost of what moved together (a child that moved by its own amount is told apart)
      const movedBy = new Map();
      for (const m of moved) movedBy.set(m.el, m);
      for (const m of moved) {
        if (spinning.some((s) => s === m.el || s.contains(m.el)) || spinsNow(m.el)) continue;
        let up = null;
        for (let e = m.el.parentElement, i = 0; e && i < 40; e = e.parentElement, i += 1) {
          const a = movedBy.get(e);
          if (a && Math.abs(a.dx - m.dx) <= T && Math.abs(a.dy - m.dy) <= T) { up = a; break; }
        }
        if (up) { up.with = (up.with || 0) + 1 + (m.with || 0); m.skip = true; continue; }
      }
      for (const m of moved) {
        if (m.skip || spinning.some((s) => s === m.el || s.contains(m.el)) || spinsNow(m.el)) continue;
        if (!m.with && !paints(m.el) && !String(m.el.textContent || '').trim()) continue;
        // an empty box that moved as its content came (nothing of it painted, nothing inside it measured before): nothing
        // seen moved (03.12.2026: the empty list of messages of a chat, then its 300 messages at its end in one frame)
        if (!m.with && !paints(m.el) && ![...prev.keys()].some((e) => e !== m.el && m.el.contains(e))) continue;
        put({ kind: 'shift', el: m.el, frame, ms, dx: Math.round(m.dx), dy: Math.round(m.dy), px: Math.round(Math.max(Math.abs(m.dx), Math.abs(m.dy))), with: m.with || 0 });
      }
      // the innermost of what changed size: a cause
      const resizedSet = new Set(resized.map((r) => r.el));
      let nr = 0;
      for (const r of resized) {
        if (nr >= 4) break;
        if ([...resizedSet].some((o) => o !== r.el && r.el.contains(o))) continue;
        events.push({ type: 'resize', el: r.el, what: `${pathOf(r.el)} ${r.dh ? `h${r.dh > 0 ? '+' : ''}${Math.round(r.dh)}` : ''}${r.dw ? ` w${r.dw > 0 ? '+' : ''}${Math.round(r.dw)}` : ''}`.trim(), frame, ms });
        nr += 1;
      }
      // the scroll containers: commanded, compensated, or a jump of what the user looked at
      for (const c of sNow.keys()) {
        chainOf(c);
        const d = sDelta.get(c) || [0, 0];
        if (Math.abs(d[0]) <= T && Math.abs(d[1]) <= T) continue;
        const commanded = now() <= cmdUntil;
        events.push({ type: commanded ? 'scroll (commanded)' : 'scroll', el: c, what: `${pathOf(c)} scrollTop ${d[1] > 0 ? '+' : ''}${Math.round(d[1])}${d[0] ? ` scrollLeft ${Math.round(d[0])}` : ''}`, frame, ms });
        if (commanded) continue;
        // the anchor: the topmost element of this container seen in both frames
        const isRoot = c === root();
        const cb = isRoot ? { t: 0, l: 0 } : (cur.get(c) || prev.get(c) || { t: 0, l: 0 });
        const cp = isRoot ? { t: 0, l: 0 } : (prev.get(c) || cb);
        let anchor = null;
        const viewH = isRoot ? H : (cb.h || H);
        for (const [el, b] of cur) {
          if (b.c !== c || !prev.has(el) || el === c) continue;
          if (b.t < cb.t - 1 || b.h >= viewH) continue;
          if (anchor && b.t > anchor.b.t) continue;
          if (!paints(el) || pinned(el, c)) continue;
          if (!anchor || b.t < anchor.b.t || (b.t === anchor.b.t && el.contains(anchor.el))) anchor = { el, b };
        }
        if (!anchor) {
          // A jump so far that nothing seen in the frame before is on the screen now (03.12.2026: the thread scrolled up,
          // a send — 1400 px in one frame, and no anchor to measure it by): the scroll itself is the jump, when what was
          // seen is still in the page (not a content put anew, as when another chat opens).
          // Still in the page and still shown: the logo of an empty chat hidden as its messages come (a live frame of a tile
          // opening its long chat at its end, 03.12.2026: 13300 px recorded) was put away, not scrolled away.
          const stayed = [...prev.entries()].some(([el, b]) => b.c === c && el !== c && el.isConnected && paints(el) && visible(el));
          if (stayed && Math.abs(d[1]) > viewH / 3) put({ kind: 'scroll', el: c, frame, ms, dy: -Math.round(d[1]), px: Math.round(Math.abs(d[1])), scrolled: Math.round(d[1]), note: 'nothing seen before stayed on the screen' });
          continue;
        }
        const pb = prev.get(anchor.el);
        const ay = (anchor.b.t - cb.t) - (pb.t - cp.t);
        const ax = (anchor.b.l - cb.l) - (pb.l - cp.l);
        if (Math.abs(ay) > T || Math.abs(ax) > T) {
          put({ kind: 'scroll', el: c, frame, ms, dy: Math.round(ay), dx: Math.round(ax), px: Math.round(Math.max(Math.abs(ay), Math.abs(ax))), scrolled: Math.round(d[1]), anchor: pathOf(anchor.el) });
        }
      }
      for (const [c, v] of sNow) scrollPrev.set(c, v);
      prev = cur;
      const dt = now() - tc;
      costMs += dt; costFrames += 1;
      if (dt > costMax) costMax = dt;
      if (frame === 1) costPrime = Math.max(costPrime, dt);
      raf(tick);
    }

    // a finding: named at the moment it is seen (a node taken out later has no path any more)
    function put(fd) {
      fd.what = pathOf(fd.el);
      fd.text = words(fd.el);
      if (!fd.key) fd.key = keyOf(fd.el);
      findings.push(fd);
    }

    // ── mutations: removed-and-back, emptied-and-filled ──
    function keyedIn(node) {
      const out = [];
      if (node.nodeType !== 1) return out;
      if (keyOf(node)) out.push(node);
      const sel = opt.keys.map((a) => `[${a}]`).concat(['.lex-section-row', 'iframe']).join(',');
      for (const e of node.querySelectorAll(sel)) if (keyOf(e)) out.push(e);
      return out;
    }
    function onMutations(list) {
      if (!on || offScreen()) return;
      const f = frame + 1;
      const ms = Math.round(now() - t0);
      const perTarget = new Map();
      for (const m of list) {
        if (m.type === 'childList') {
          const t = m.target;
          const s = perTarget.get(t) || { gone: 0, came: 0, added: [], sigs: new Set(), keys: new Set() };
          perTarget.set(t, s);
          for (const n of m.removedNodes) {
            if (n.nodeType !== 1) continue;
            const box = prev.get(n);
            if (box) { s.gone += 1; if (keyOf(n)) s.keys.add(keyOf(n)); else s.sigs.add(sigOf(n)); }
            for (const k of keyedIn(n)) { const b = prev.get(k); if (b) removed.set(keyOf(k), { node: k, frame: f, ms, box: b, sig: sigOf(k) }); }
            if (box && box.h >= 8 && !keyOf(n)) removed.set(`sig:${sigOf(n)}`, { node: n, frame: f, ms, box, sig: sigOf(n) });
          }
          for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            s.came += 1;
            s.added.push(n);
          }
          if (m.removedNodes.length || m.addedNodes.length) events.push({ type: 'mutation', el: t, what: `${pathOf(t)} −${m.removedNodes.length} +${m.addedNodes.length}`, frame: f, ms });
        } else if (m.type === 'characterData') {
          const p = m.target.parentElement;
          if (p && prev.has(p)) events.push({ type: 'text', el: p, what: `${pathOf(p)} «${String(m.target.data).slice(0, 30)}»`, frame: f, ms });
        }
      }
      for (const [t, s] of perTarget) {
        let told = false;
        // most of a list replaced at once
        if (s.gone >= 3 && s.came >= 3) {
          const back = s.added.filter((n) => (keyOf(n) ? s.keys.has(keyOf(n)) : s.sigs.has(sigOf(n)))).length;
          if (back * 2 >= s.gone) {
            put({ kind: 'rerender', el: t, frame: f, ms, px: s.gone, note: `${s.gone} visible children removed and ${s.came} added in one go, ${back} of them the same as before` });
            told = true;
          }
        }
        // emptied now, filled later
        if (t.nodeType === 1 && t.childElementCount === 0 && s.gone >= 2) emptied.set(t, { frame: f, ms, n: s.gone, sigs: s.sigs });
        const e = emptied.get(t);
        if (e && s.came > 0 && t.childElementCount > 0 && f > e.frame && f - e.frame <= RECENT && ms - e.ms <= RECENT_MS && !told) {
          const same = s.added.filter((n) => e.sigs.has(sigOf(n))).length;
          put({ kind: 'rerender', el: t, frame: f, ms, px: e.n, note: `emptied (${e.n} visible children) and filled again ${f - e.frame} frame(s) later${same ? `, ${same} the same as before` : ', with new content'}` });
          emptied.delete(t);
          told = true;
        }
        for (const n of s.added) {
          const cand = keyedIn(n).map((k) => [keyOf(k), k]);
          if (!keyOf(n)) cand.push([`sig:${sigOf(n)}`, n]);
          for (const [k, node] of cand) {
            const r = removed.get(k);
            if (!r || r.node === node || f - r.frame > RECENT || ms - r.ms > RECENT_MS) continue;
            removed.delete(k);
            if (told) continue;
            const same = r.sig === sigOf(node);
            put({ kind: 'recreate', el: node, frame: f, ms, px: Math.round(r.box.h), key: k.startsWith('sig:') ? '' : k, note: `removed and added back as a new node${f - r.frame ? ` ${f - r.frame} frame(s) later` : ' in the same frame'}, ${same ? 'the same content' : 'new content'}` });
          }
        }
      }
      for (const [k, r] of removed) if (f - r.frame > RECENT || ms - r.ms > RECENT_MS) removed.delete(k);
      for (const [t, e] of emptied) if (f - e.frame > RECENT || ms - e.ms > RECENT_MS) emptied.delete(t);
    }

    // ── the result ──
    const fits = (fd, x) => {
      if (x.kind && x.kind !== 'any' && x.kind !== fd.kind) return false;
      if (x.sel) {
        let ok = false;
        try { ok = !!(fd.el && fd.el.nodeType === 1 && (fd.el.matches(x.sel) || fd.el.closest(x.sel))); } catch (_) { ok = false; }
        if (!ok) return false;
      }
      // a direction is that direction only: a move up that also goes sideways is not «up»
      const side = Math.abs(fd.dx || 0) <= opt.minPx + 1; const vert = Math.abs(fd.dy || 0) <= opt.minPx + 1;
      if (x.dir === 'up' && !(fd.dy < 0 && side)) return false;
      if (x.dir === 'down' && !(fd.dy > 0 && side)) return false;
      if (x.dir === 'left' && !(fd.dx < 0 && vert)) return false;
      if (x.dir === 'right' && !(fd.dx > 0 && vert)) return false;
      if (x.maxPx != null && Math.abs(fd.total != null ? fd.total : fd.px) > x.maxPx) return false;
      if (x.after != null && fd.ms < x.after) return false;
      return true;
    };
    // the frames of one motion (a slide, a smooth scroll) make one finding
    function merge(list) {
      const out = [];
      const last = new Map();
      for (const f of list) {
        const id = `${f.kind}`;
        const k = last.get(f.el) && last.get(f.el)[id];
        if (k && (f.kind === 'shift' || f.kind === 'scroll') && f.frame - k.lastFrame <= 2) {
          k.dx = (k.dx || 0) + (f.dx || 0); k.dy = (k.dy || 0) + (f.dy || 0);
          k.total = Math.round(Math.max(Math.abs(k.dx), Math.abs(k.dy)));
          k.px = Math.max(k.px, f.px);
          k.frames = (k.frames || 1) + 1;
          k.lastFrame = f.frame;
          k.with = Math.max(k.with || 0, f.with || 0);
          continue;
        }
        const g = Object.assign({ lastFrame: f.frame, frames: f.frames || 1 }, f);
        if (f.kind === 'shift' || f.kind === 'scroll') g.total = f.px;
        out.push(g);
        const m = last.get(f.el) || {};
        m[id] = g;
        last.set(f.el, m);
      }
      return out;
    }
    const causeOf = (fd) => {
      const near = events.filter((e) => e.frame <= fd.frame && e.frame >= fd.frame - 3);
      const x = fd.el;
      const kin = (e) => { const a = e.el; if (!a || !x || a.nodeType !== 1) return 0; if (a === x) return 3; if (a.contains && (a.contains(x) || x.contains(a))) return 2; if (x.parentElement && a.parentElement === x.parentElement) return 1; return 0; };
      const by = near.filter((e) => e.by).map((e, i) => ({ e, k: kin(e), i })).sort((a, b) => b.k - a.k || b.i - a.i).map((o) => o.e);
      const plainEv = near.filter((e) => !e.by).map((e, i) => ({ e, k: kin(e), i })).sort((a, b) => b.k - a.k || b.i - a.i).map((o) => o.e);
      const pick = by.slice(0, 3).concat(plainEv.slice(0, 2));
      return pick.map((e) => `${e.type}: ${e.what}${e.by ? ` ← ${e.by}` : ''}`);
    };
    const plain = (fd) => {
      const o = {
        kind: fd.kind, what: fd.what, key: fd.key || '', text: fd.text, frame: fd.frame, ms: fd.ms, px: fd.total != null ? fd.total : fd.px,
      };
      if (fd.dx || fd.dy) { o.dx = fd.dx || 0; o.dy = fd.dy || 0; }
      if (fd.frames > 1) o.frames = fd.frames;
      if (fd.with) o.with = fd.with;
      if (fd.scrolled != null) o.scrolled = fd.scrolled;
      if (fd.anchor) o.anchor = fd.anchor;
      if (fd.note) o.note = fd.note;
      o.cause = causeOf(fd);
      if (base.keepEl) o.el = fd.el;
      return o;
    };
    // a recreated or flickering box takes its children with it: only the outermost of one frame is told
    function outermost(list) {
      return list.filter((f) => {
        if (f.kind !== 'recreate' && f.kind !== 'flicker') return true;
        const up = list.find((o) => o !== f && o.kind === f.kind && Math.abs(o.frame - f.frame) <= 1 && o.el && f.el && o.el.contains && o.el !== f.el && o.el.contains(f.el));
        if (up) { up.with = (up.with || 0) + 1; return false; }
        return true;
      });
    }
    function result() {
      const merged = merge(outermost(findings));
      const bad = []; const ok = [];
      for (const f of merged) {
        const x = expects.find((e) => fits(f, e));
        if (x) ok.push(Object.assign(plain(f), { why: x.why || '' })); else bad.push(plain(f));
      }
      return {
        url: location.href, frames: frame, ms: Math.round(now() - t0), findings: bad, expected: ok, witness: witness.slice(),
        events: events.slice(-60).map((e) => `#${e.frame} ${e.ms}ms ${e.type}: ${e.what}${e.by ? ` ← ${e.by}` : ''}`),
        marks: marks.slice(),
      };
    }

    return {
      start(o) {
        if (base.trace) hook();
        opt = Object.assign({ minPx: 1, keys: KEY_ATTRS }, o || {});
        on = false;
        prev = new Map(); scrollPrev = new Map(); hidden = new Map(); removed = new Map(); emptied = new Map();
        findings = []; events = []; witness = []; expects = []; marks = []; frame = 0; cmdUntil = -1;
        t0 = now();
        if (mo) mo.disconnect();
        mo = new MutationObserver(onMutations);
        mo.observe(document, { childList: true, subtree: true, characterData: true });
        if (po) po.disconnect();
        po = null;
        try {
          if (window.PerformanceObserver && (PerformanceObserver.supportedEntryTypes || []).includes('layout-shift')) {
            po = new PerformanceObserver((l) => {
              if (!on) return;
              for (const e of l.getEntries()) {
                witness.push({ kind: 'layout-shift', value: Math.round(e.value * 10000) / 10000, hadRecentInput: e.hadRecentInput, ms: Math.round(e.startTime - t0), frame,
                  sources: (e.sources || []).slice(0, 4).map((s) => ({ ...(base.keepEl ? { el: s.node && s.node.nodeType !== 1 ? s.node.parentElement : s.node } : {}), what: s.node ? pathOf(s.node.nodeType === 1 ? s.node : s.node.parentElement) : '?', from: [Math.round(s.previousRect.x), Math.round(s.previousRect.y), Math.round(s.previousRect.width), Math.round(s.previousRect.height)], to: [Math.round(s.currentRect.x), Math.round(s.currentRect.y), Math.round(s.currentRect.width), Math.round(s.currentRect.height)] })) });
              }
            });
            po.observe({ type: 'layout-shift', buffered: false });
          }
        } catch (_) { po = null; }
        on = true;
        // prime: the first look is taken now, not at the next frame — a window opened by an act sees a change the same
        // act makes in the same task (the watcher); the stand starts long before its act and waits for the frame
        if (o && o.prime != null ? o.prime : base.prime) tick(); else raf(tick);
        return true;
      },
      command(ms, what) { cmdUntil = now() + (ms == null ? 400 : ms); note({ type: 'command', el: document.body, what: what || 'scroll' }); return true; },
      expect(list) { expects = expects.concat(list || []); return expects.length; },
      // a moment of the scenario (the first word of an answer, its end): the findings are told against it
      mark(name) { if (on) marks.push({ name: String(name), ms: Math.round(now() - t0), frame }); return on; },
      peek: result,
      stop() { const r = result(); on = false; if (mo) mo.disconnect(); if (po) po.disconnect(); mo = null; po = null; return r; },
      get recording() { return on; },
      get opts() { return opt; },
      get frame() { return frame; },
      get cost() { return { frames: costFrames, ms: Math.round(costMs * 100) / 100, maxMs: Math.round(costMax * 100) / 100, primeMs: Math.round(costPrime * 100) / 100 }; },
      resetCost() { costFrames = 0; costMs = 0; costMax = 0; costPrime = 0; },
    };

  }
  window.LexMotionRecorder = { create };
  if (!window.__motion) window.__motion = create();
}());
//# sourceURL=motion-recorder.js
