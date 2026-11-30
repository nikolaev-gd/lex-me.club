// wc-board-live.js — every chat on the board alive at once (docs/spec/20-chat.md, «Чаты на доске»; Gennady 29.11.2026:
// «задумка как раз в том, чтобы все чаты полноценно работали» — ten chats open, ten alive). The page and the Mac app (one
// build); the iPhone has its own (ChatStore per chat).
//
// Each chat that stands live in a tile is the page's own window of one chat (?window=chat, lex-chat-window.js), embedded
// (&embed=1): the same code as the main window and the Mac's window of a chat, so every kind of chat (Lex, a person,
// a group of Telegram, WhatsApp, Max, an agent's task chat, an order of Profi.ru, the voice) streams, stops, sends,
// records, marks and searches exactly as it does there, each with its own state (its feed, its field, its draft, its
// stream and its Stop). What a window of its own does by itself and a tile must not, the frame takes from the page:
//   · the channel of the base's signals — ONE socket for the page: the frame follows the page's channel through the
//     relay of lex-account-events.js (createRelay), as the extension's windows follow its worker;
//   · the pass — the page renews it, the frame asks the page (lex-web-auth.js, one refresh at a time);
//   · presence — the page says which chat is on the screen (the tile last pressed), a frame never does;
//   · «seen» — a frame begins its visit only while its tile is on the screen (shown), never first in a gesture (a chat
//     held or carried is read once it stands), and ends it when hidden;
//   · a new version of the page — the page takes it (all frames with it), a frame never reloads itself;
//   · the microphone — one at a time for the whole window (the voice, a voice message, a dictation): while one
//     records, the microphone of every other is out of reach (html[data-lex-mic-elsewhere]).
//
// A frame lives in ONE layer over the board, never inside a tile: a frame taken out of the page and put back is loaded
// again (its stream, its field and its scroll gone), and the board moves the nodes of its tiles freely (a space
// switched, a tile on the whole board, a skeleton). The tile gives the place (`host`), the layer puts the frame over it
// at every change (VS Code keeps its webviews so: one layer, laid over the editor's element). While the board is in a
// gesture that moves something (a tile carried, its size drawn, a message carried) the frames step aside and each tile shows a still copy of
// its chat (its last messages and its field), so the tile carried is never under a frame and a drop sees the tiles.
//
// create(d) — the page's side. d:
//   layerParent           the node the layer goes into (it stays in the page for the page's life)
//   urlOf(ref)            the address of the embedded window of that chat, or null
//   on()                  the board is on the screen
//   said(slot, word, data)  a frame says: 'ready' {key}, 'chat' {key, title}, 'focus', 'escape', 'forward' {payload, rect},
//                         'carry' {phase, x, y, payload}
// gives: show(slot, ref, host, { now, quiet }) (now: a chat pressed, loaded past the queue; quiet: a chat pulled out, its
// field leaves the cursor where it is), drop(slot), sync(), each(fn), busy(), focusedKey(), frameOf(slot), forget(fn)
//
// embedded() — the frame's side: the page's host, or null when this page is no frame of a tile.
(function (global) {
  const MAX_FRAMES = 16;            // frames kept at once; past it the one hidden longest (and idle) goes
  const IDLE_DROP_MS = 15 * 60000;  // a frame hidden this long and idle goes (its chat comes back from the server)
  const SYNC_MS = 450;              // after a change the layer follows the hosts for this long (the board's moves)
  // Frames load three at a time, the ones on the screen first: ten frames at once ask the server for ~1100 files together
  // and the browser refuses part of them (net::ERR_INSUFFICIENT_RESOURCES — measured 29.11.2026: a tile stayed empty).
  // Until its frame is up a tile shows its chat's last messages (wc-board-chat.js).
  const LOADING_MAX = 3;
  const LOAD_WAIT_MS = 12000;       // a frame loaded that never said 'ready' frees its place in the queue after this
  const make = (tag, cls) => { const n = document.createElement(tag); if (cls) n.className = cls; return n; };

  // ── the microphone of the whole window: one at a time (every realm of the page: the page and its frames) ─────────
  // The top window keeps who holds it; each realm's getUserMedia({audio}) asks it first and gives it back when every
  // track of its stream is stopped or ended.
  function topOf(win) { try { return win.top && win.top.document ? win.top : win; } catch (_) { return win; } }
  function micLock(win) {
    const top = topOf(win);
    if (!top.__lexMic) {
      const realms = new Set();
      top.__lexMic = {
        owner: null,
        realms,
        paint() {
          for (const w of [...realms]) {
            try {
              if (!w.document) { realms.delete(w); continue; }
              const el = w.document.documentElement;
              if (this.owner && this.owner !== w) el.dataset.lexMicElsewhere = '1';
              else delete el.dataset.lexMicElsewhere;
            } catch (_) { realms.delete(w); }
          }
        },
      };
    }
    const lock = top.__lexMic;
    lock.realms.add(win);
    return lock;
  }
  function guardMicrophone(win) {
    const md = win.navigator && win.navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function' || md.__lexGuarded) return;
    const lock = micLock(win);
    const ask = md.getUserMedia.bind(md);
    md.getUserMedia = async function (c) {
      if (!c || !c.audio) return ask(c);
      if (lock.owner && lock.owner !== win) {
        try { if (!lock.owner.document) lock.owner = null; } catch (_) { lock.owner = null; }
      }
      if (lock.owner && lock.owner !== win) {
        throw new win.DOMException('The microphone is busy in another chat.', 'NotReadableError');
      }
      const s = await ask(c);
      lock.owner = win;
      lock.paint();
      const tracks = s.getAudioTracks();
      let left = tracks.length;
      const gone = () => {
        left -= 1;
        if (left <= 0 && lock.owner === win) { lock.owner = null; lock.paint(); }
      };
      for (const t of tracks) {
        let done = false;
        const once = () => { if (!done) { done = true; gone(); } };
        const stop = t.stop.bind(t);
        t.stop = () => { stop(); once(); };
        t.addEventListener('ended', once);
      }
      if (!tracks.length) { lock.owner = null; lock.paint(); }
      return s;
    };
    md.__lexGuarded = true;
    win.addEventListener('pagehide', () => { if (lock.owner === win) { lock.owner = null; lock.paint(); } lock.realms.delete(win); });
    lock.paint();
  }
  guardMicrophone(global);

  // ── the frame's side ─────────────────────────────────────────────────────────────────────────────────────────────
  // This page is the frame of a tile: the window of one chat with &embed=1 inside the page that keeps the host.
  function embedded() {
    try {
      if (global.parent === global) return null;
      if (!/[?&]embed=1(&|$)/.test(String(global.location.search || ''))) return null;
      const host = global.parent.LexLiveHost;
      return host && typeof host.said === 'function' ? host : null;
    } catch (_) { return null; }
  }

  // ── the page's side ──────────────────────────────────────────────────────────────────────────────────────────────
  function create(d) {
    const layer = make('div', 'lex-live-layer');
    layer.setAttribute('aria-hidden', 'false');
    d.layerParent.appendChild(layer);
    const frames = new Map();   // slot → { slot, el, ref, key, url, host, ready, shown, at, focusAt, title }
    let focused = null;         // the slot whose frame was pressed last
    let raf = 0;
    let followUntil = 0;
    let gesture = false;

    const winOf = (f) => { try { return f.el.contentWindow; } catch (_) { return null; } };
    const appOf = (f) => { const w = winOf(f); try { return w && w.WcApp ? w.WcApp : null; } catch (_) { return null; } };
    function slotOfWin(win) {
      for (const f of frames.values()) if (winOf(f) === win) return f;
      return null;
    }

    // The page's host for its frames (embedded() above reads it).
    const host = {
      // The relay's line to the page's one channel of signals (lex-account-events.js createRelay).
      channel(win) {
        return (onMessage, onGone) => {
          const ch = global.WcSignals;
          if (!ch || typeof ch.onAny !== 'function') { setTimeout(onGone, 0); return { close() {} }; }
          const offs = [];
          const pass = (fn) => (...a) => { try { fn(...a); } catch (_) { /* the frame is going */ } };
          offs.push(ch.onAny(pass((event, payload) => onMessage({ type: 'signal', event, payload }))));
          offs.push(ch.onLive(pass((v, i) => onMessage({ type: 'live', live: !!v, caughtUp: !!(i && i.caughtUp) }))));
          const close = () => { while (offs.length) { try { offs.pop()(); } catch (_) { /* gone */ } } };
          try { win.addEventListener('pagehide', close); } catch (_) { /* no window */ }
          setTimeout(pass(() => onMessage({ type: 'live', live: !!(ch.isLive && ch.isLive()), caughtUp: true })), 0);
          return { close };
        };
      },
      auth: () => global.LexWebAuth || null,
      shown(win) { const f = slotOfWin(win); return !!(f && f.shown); },
      said(win, word, data) {
        const f = slotOfWin(win);
        if (!f) return;
        // Ready: it is told what the board decided (on the screen or not, held or not), never «shown» by itself — a frame
        // ready under the hand, or scrolled away, reads nothing.
        if (word === 'ready') { f.ready = true; f.el.classList.add('is-ready'); loaded(f); f.__said = undefined; paintShown(f, !!f.shown); kick(); }
        if (word === 'chat' && data && data.key) { f.key = String(data.key); if (data.title) f.title = String(data.title); }
        if (word === 'focus') { focused = f.slot; f.focusAt = Date.now(); }
        if (d.said) { try { d.said(f.slot, word, data || {}); } catch (e) { console.warn('[live] said:', e && e.message); } }
      },
      guard: (win) => guardMicrophone(win),
    };
    global.LexLiveHost = host;

    function urlFor(ref) { const u = d.urlOf(ref); return u ? `${u}${u.includes('?') ? '&' : '?'}embed=1` : null; }
    const quietUrl = (u, quiet) => (u && quiet ? `${u}&quiet=1` : u);
    // The frame of a slot, made the first time its tile shows a chat live.
    // quiet — a chat just pulled out onto the board: its field does not take the cursor by itself (&quiet=1, wc-app.js).
    function frameFor(slot, ref, now, quiet) {
      let f = frames.get(slot);
      if (f) return f;
      const url = quietUrl(urlFor(ref), quiet);
      if (!url) return null;
      const el = make('iframe', 'lex-live-frame');
      el.setAttribute('allow', 'microphone; clipboard-read; clipboard-write; autoplay');
      el.title = String((ref && ref.title) || 'Chat');
      f = { slot, el, ref, key: String((ref && ref.chatKey) || ''), url, host: null, ready: false, shown: false, at: Date.now(), focusAt: 0, title: el.title,
        loading: false, tries: 0, waited: 0, now: !!now };
      frames.set(slot, f);
      layer.appendChild(el);
      // Loaded and silent (its files refused, its start failed): its place in the queue goes to the next, and it is
      // loaded once more.
      el.addEventListener('load', () => {
        if (!f.loading || f.ready) return;
        clearTimeout(f.waited);
        f.waited = setTimeout(() => {
          if (f.ready || !frames.has(slot)) return;
          loaded(f);
          if (f.tries < 2) { f.queued = true; pump(); }
        }, LOAD_WAIT_MS);
      });
      f.queued = true;
      f.queuedAt = performance.now();
      pump();
      // Focus inside the frame: the tile is the one in use (presence, its ring).
      el.addEventListener('focus', () => { focused = slot; f.focusAt = Date.now(); });
      trim();
      return f;
    }
    // The chat of a slot: the same frame takes another chat in place (its app opens it as a notification would), or loads
    // it when its app is not up yet.
    function show(slot, ref, hostEl, o) {
      if (!ref) return null;
      // A chat the person pressed (o.now) loads at once, past the queue of the tiles that stand live by themselves.
      const f = frameFor(slot, ref, o && o.now, o && o.quiet);
      if (!f) return null;
      const key = String(ref.chatKey || '');
      const sameRef = JSON.stringify(f.ref || {}) === JSON.stringify(ref);
      if (!sameRef) {
        const app = appOf(f);
        const quiet = !!(o && o.quiet);
        const url = quietUrl(urlFor(ref), quiet);
        f.ref = ref;
        f.title = String(ref.title || f.title || 'Chat');
        f.el.title = f.title;
        if (key && f.key === key) { /* the frame already holds that chat (it was adopted) */ }
        else if (f.ready && app && typeof app.embedOpen === 'function') { f.key = key; app.embedOpen(Object.assign({}, d.placeOf(ref), quiet ? { quiet: true } : null)); }
        else if (url && url !== f.url) {
          f.key = key;
          f.url = url;
          f.now = !!(o && o.now);
          if (f.loading || !f.queued) { f.ready = false; f.el.classList.remove('is-ready'); f.el.src = url; f.tries = 1; }
        }
      }
      if (f.host !== hostEl) {
        f.host = hostEl;
        if (hostEl) watch(hostEl);
      }
      f.at = Date.now();
      if (f.queued) pump();
      kick();
      return f;
    }
    function drop(slot) {
      const f = frames.get(slot);
      if (!f) return;
      frames.delete(slot);
      if (focused === slot) focused = null;
      clearTimeout(f.waited);
      f.el.remove();
      pump();
    }
    // The queue of loading: the next frame waiting, one on the screen first.
    function onScreen(f) {
      const h = f.host;
      if (!h || !h.isConnected) return false;
      const r = h.getBoundingClientRect();
      return r.width > 0 && r.bottom > 0 && r.top < global.innerHeight && r.right > 0 && r.left < global.innerWidth;
    }
    function pump() {
      let busyNow = 0;
      for (const f of frames.values()) if (f.loading) busyNow += 1;
      for (const f of frames.values()) {
        if (!f.queued || !f.now) continue;
        f.queued = false; f.loading = true; f.tries += 1; f.el.src = f.url; busyNow += 1;
      }
      while (busyNow < LOADING_MAX) {
        const waiting = [...frames.values()].filter((f) => f.queued);
        if (!waiting.length) return;
        // On the screen first, and of those the one asked last: a chat just pressed is not kept behind the tiles of the start.
        const seen = waiting.filter(onScreen);
        const f = seen.length ? seen.reduce((a, b) => ((b.queuedAt || 0) > (a.queuedAt || 0) ? b : a)) : waiting[0];
        f.queued = false;
        f.loading = true;
        f.tries += 1;
        f.el.src = f.url;
        busyNow += 1;
      }
    }
    function loaded(f) {
      clearTimeout(f.waited);
      if (!f.loading) return;
      f.loading = false;
      pump();
    }
    // Too many frames: the one hidden longest that holds nothing (no words, no stream, no recording) goes.
    function trim() {
      if (frames.size <= MAX_FRAMES) return;
      const idle = [...frames.values()].filter((f) => !f.shown && !busyOf(f)).sort((a, b) => a.at - b.at);
      while (frames.size > MAX_FRAMES && idle.length) drop(idle.shift().slot);
    }
    function busyOf(f) {
      const app = appOf(f);
      try { return !!(app && typeof app.embedBusy === 'function' && app.embedBusy()); } catch (_) { return false; }
    }

    // ── following the hosts ───────────────────────────────────────────────────────────────────────────────────────
    const seen = new WeakSet();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => kick()) : null;
    function watch(el) { if (ro && !seen.has(el)) { seen.add(el); ro.observe(el); } }
    const mo = new MutationObserver(() => kick());
    mo.observe(d.layerParent, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
    new MutationObserver(() => kick()).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    global.addEventListener('resize', kick);
    // A scroll moves the frames in the same event, before the frame is drawn — not one frame later (a chat lagging over
    // the tile below it while the board scrolls).
    document.addEventListener('scroll', () => { sync(); kick(); }, true);
    document.addEventListener('transitionrun', kick, true);
    document.addEventListener('transitionend', kick, true);
    document.addEventListener('pointermove', (e) => { if (e.buttons) kick(); }, true);
    function kick() {
      followUntil = Date.now() + SYNC_MS;
      if (!raf) raf = requestAnimationFrame(step);
    }
    function step() {
      raf = 0;
      sync();
      if (Date.now() < followUntil) raf = requestAnimationFrame(step);
    }

    function paintShown(f, on) {
      if (f.shown === on && f.__said === on) return;
      f.shown = on;
      const app = appOf(f);
      if (f.ready && app && typeof app.embedShown === 'function') {
        f.__said = on;
        try { app.embedShown(on); } catch (_) { /* the frame is going */ }
      }
    }
    // A still copy of the chat in its tile while the frames step aside: its last messages and its field.
    function still(f) {
      const h = f.host;
      if (!h || !h.isConnected || !global.LexTiles || !LexTiles.peek) return;
      const app = appOf(f);
      let turns = null;
      try { turns = app && typeof app.embedPeek === 'function' ? app.embedPeek() : null; } catch (_) { turns = null; }
      const old = h.querySelector(':scope > .lex-live-still');
      const box = make('div', 'lex-live-still');
      box.appendChild(LexTiles.peek({ turns: Array.isArray(turns) ? turns : [], hint: `Message ${String(f.title || 'chat').split(' | ')[0]}…`, onCompose: () => {} }));
      if (old) old.replaceWith(box); else h.appendChild(box);
    }

    function sync() {
      const on = !!d.on();
      // Only while something really moves (lex-board.js gesture().moving()): a press held on a row or a head leaves every
      // chat live — the swap to still copies and back read as a jump of every chat on the board.
      const g = document.documentElement.classList.contains('lex-board-moving');
      if (g && !gesture) for (const f of frames.values()) if (f.shown) still(f);
      // The gesture over: the frames are back, their still copies go (a frame is transparent over its tile).
      if (!g && gesture) for (const f of frames.values()) { const c = f.host && f.host.querySelector(':scope > .lex-live-still'); if (c) c.remove(); }
      gesture = g;
      layer.classList.toggle('is-held', g);
      const L = layer.getBoundingClientRect();
      for (const f of frames.values()) {
        const h = f.host;
        let r = on && h && h.isConnected ? h.getBoundingClientRect() : null;
        if (r && (r.width < 60 || r.height < 60)) r = null;
        let clip = null;
        if (r) {
          const c = (h.closest('.lex-board-scroll') || h.closest('#wc-today') || layer).getBoundingClientRect();
          clip = { t: Math.max(0, c.top - r.top), l: Math.max(0, c.left - r.left), b: Math.max(0, r.bottom - c.bottom), rt: Math.max(0, r.right - c.right) };
          if (clip.t + clip.b >= r.height || clip.l + clip.rt >= r.width) r = null;
        }
        if (!r) {
          if (f.el.style.visibility !== 'hidden') f.el.style.visibility = 'hidden';
          paintShown(f, false);
          continue;
        }
        const s = f.el.style;
        const w = `${Math.round(r.width)}px`;
        const ht = `${Math.round(r.height)}px`;
        const tr = `translate(${Math.round(r.left - L.left)}px, ${Math.round(r.top - L.top)}px)`;
        if (s.width !== w) s.width = w;
        if (s.height !== ht) s.height = ht;
        if (s.transform !== tr) s.transform = tr;
        // The grip of the tile stays the tile's (its size is drawn there): the frame leaves its square free.
        const wrap = h.closest('.lex-board-block');
        const grip = wrap && wrap.querySelector('.lex-board-grip');
        const gr = grip && grip.getClientRects().length ? grip.getBoundingClientRect() : null;
        const gx = gr ? Math.min(80, Math.max(0, Math.ceil(r.right - gr.left) + 2)) : 0;
        const gy = gr ? Math.min(80, Math.max(0, Math.ceil(r.bottom - gr.top) + 2)) : 0;
        const inset = `inset(${clip.t}px ${clip.rt}px ${clip.b}px ${clip.l}px)`;
        const notch = gx && gy && gx < r.width && gy < r.height
          ? `polygon(0 0, 100% 0, 100% calc(100% - ${gy}px), calc(100% - ${gx}px) calc(100% - ${gy}px), calc(100% - ${gx}px) 100%, 0 100%)` : 'none';
        // Cut by the edge of the board (scrolled) and the grip still in view: both cuts at once, or the frame covers the grip.
        const W = Math.round(r.width);
        const Hh = Math.round(r.height);
        const both = gx && gy && clip.b < gy && clip.rt < gx && W - gx > clip.l && Hh - gy > clip.t
          ? `polygon(${clip.l}px ${clip.t}px, ${W - clip.rt}px ${clip.t}px, ${W - clip.rt}px ${Hh - gy}px, ${W - gx}px ${Hh - gy}px, ${W - gx}px ${Hh - clip.b}px, ${clip.l}px ${Hh - clip.b}px)` : inset;
        const cp = clip.t || clip.l || clip.b || clip.rt ? both : notch;
        if (s.clipPath !== cp) s.clipPath = cp;
        if (s.visibility !== 'visible') s.visibility = 'visible';
        // The marks of the tile under it (a message carried onto it, a tile merged into it) are drawn on the frame too.
        f.el.classList.toggle('is-drop', !!(wrap && wrap.classList.contains('is-drop')));
        f.el.classList.toggle('is-merge', !!(wrap && wrap.classList.contains('is-merge')));
        f.el.classList.toggle('is-focused', focused === f.slot);
        // In a gesture the frames are hidden (is-held), only still copies show: a frame not seen before is not seen now —
        // a chat held or carried out (a pulled row, a drop not made yet) is read once it stands on the board, not before.
        if (!g || f.shown) paintShown(f, true);
        f.at = Date.now();
      }
    }

    // Idle frames hidden for long go; checked when something changes on the board, never on a timer.
    function forgetOld() {
      const now = Date.now();
      for (const f of [...frames.values()]) if (!f.shown && now - f.at > IDLE_DROP_MS && !busyOf(f)) drop(f.slot);
    }
    global.addEventListener('focus', forgetOld);

    return {
      layer,
      show,
      drop,
      sync: kick,
      frameOf: (slot) => frames.get(slot) || null,
      each: (fn) => { for (const f of [...frames.values()]) fn(f); },
      appOf,
      // Something is put together or going on in a frame (words, a file, a recording, a stream): the page waits for it.
      busy: () => [...frames.values()].some(busyOf),
      // The chat of the tile in use: the frame pressed last while it is on the screen.
      focusedKey() {
        const f = focused ? frames.get(focused) : null;
        return f && f.shown && f.key ? f.key : null;
      },
      focusedSlot: () => focused,
      slots: () => [...frames.keys()],
    };
  }

  global.LexBoardLive = { create, embedded, guardMicrophone };
})(typeof window !== 'undefined' ? window : globalThis);
