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
//     carried is read once it stands), and ends it when hidden; a chat nobody pressed yet (`held`: the column of a
//     unit that shows what waits) is the same live chat, only its visit waits for the first action inside it — a press, a
//     key, the right button (the frame says 'act'); a scroll and a hover are none. Since 11.12.2026 no part of the board
//     shows a chat held (a unit shows a chat only pressed, wc-board-unit.js): the way stays, nobody takes it;
//   · a new version of the page — the page takes it (all frames with it), a frame never reloads itself;
//   · the microphone — one at a time for the whole window (the voice, a voice message, a dictation): while one
//     records, the microphone of every other is out of reach (html[data-lex-mic-elsewhere]).
//
// A frame lives in ONE layer over the board, never inside a tile: a frame taken out of the page and put back is loaded
// again (its stream, its field and its scroll gone), and the board moves the nodes of its tiles freely (a space
// switched, a tile on the whole board, a skeleton). The tile gives the place (`host`), the layer puts the frame over it
// at every change (VS Code keeps its webviews so: one layer, laid over the editor's element).
//
// A chat open on the board is never shown as anything but itself (Gennady 30.11.2026: a corner drawn, a tile carried — every
// chat of the board became «the first version of itself» until the hand let go). No gesture hides a frame or lays a copy
// over it: the frames stay live and follow their tiles in the same frame of the screen. The two things a gesture needs:
//   · the board must see the pointer over the chats — while html.lex-board-gesture stands the frames take no pointer
//     (wc-app.css; VS Code's sash does the same with every iframe of the window, base/browser/ui/sash/sash.ts);
//   · what the gesture shows must not lie under a chat — the layer makes no stacking context of its own, so a frame and
//     the board are ordered by one scale of z-index: the frames 6; the zones of the hand at the borders of a tile and the
//     slot (7, lex-board.js: an edge of a chat tile is taken over its frame), the pills of an edge (47) and the cards in
//     the hand (90, fixed) stand over them (VS Code: a webview stands one over its anchor's z-index,
//     base/browser/overlayLayoutElement.ts). The tile itself never moves in a gesture (the screen 4 × 2, 04.12.2026).
//
// create(d) — the page's side. d:
//   layerParent           the node the layer goes into (it stays in the page for the page's life)
//   urlOf(ref)            the address of the embedded window of that chat, or null
//   on()                  the board is on the screen
//   stands(slot)          the tile of that slot is a tile of the board on the screen (scrolled past the edge, narrowed until
//                         its chat has no room, under a tile on the whole board — all the same); such a chat never sleeps
//   wake()                draw the tiles again: the tile of a chat asleep is on the board again
//   slept(ref)            the frame of that chat fell asleep: what it left on the device is its newest copy
//   spareUrl()            the address of a frame with no chat in it (the frame ready ahead); none — none is made
//   handAt()              when a hand was last in this window or in a frame of it
//   said(slot, word, data)  a frame says: 'ready' {key}, 'chat' {key}, 'focus', 'escape', 'answered' (an answer of
//                           its own ended while it was not on the screen), 'forward' {payload, rect},
//                         'carry' {phase, x, y, payload}, 'act' {key} (the first action in a chat held)
//   link(place, msg)      a link to a thing of Lex pressed in a tile (lex-links.js go): the board opens it → true
//   newChat(text, take)   «Send to new chat» of a tile's held arrow: the page makes the new chat of Lex with the words and the
//                         files of that field ({ images, files }), the tile keeps its chat → true
//   pressOf(ref)          what the board knows of a chat pressed: { feed } — the reply of the order waits in New orders
//                         (the line of lex_flow), or {}
// gives: tell(slot, place), find(slot, job) (a message the search found: the frame goes to it once its chat stands; job —
// { key, uid, talk, words }, null — its words are lit no more), light(slot, words), show(slot, ref, host, { now, quiet, held, later }) (now: a chat pressed, loaded past the queue; quiet: a chat pulled out,
// its field leaves the cursor where it is; held: a chat nobody pressed yet, see «seen» above; later: nobody sees its place yet, it waits
// for the start of the page to be over), ahead() (a chat opened now loads nothing: a frame with its app up waits for one), drop(slot), sync(), each(fn), busy(), focusedKey(), frameOf(slot), uncover(slot), cover(slot), forget(fn)
//
// THE SLEEP (docs/spec/20-chat.md, «Чаты на доске», «Что засыпает»). The frame of a chat whose tile is not on the board on
// the screen goes after SLEEP_MS, by one timer set to the nearest term — nothing is polled. Not while it holds what its
// frame alone holds or does (keepsAwake; the app of the frame says it, wc-app.js embedKeeps): 'now' — something goes on
// in it (an answer, a recording, a sound, a request), its term begins anew; 'stay' — something stands in it (words in the
// field, a quote, a selection, a menu, a place in the feed that is not its end): it sleeps no more until it is seen again.
// Its tile on the board again — a frame is made anew, quiet (the field does not take the cursor from the chat the person
// is in), under the still copy of the last messages.
//
// THE FRAME READY AHEAD (29.12.2026, Gennady: «у нас моментально должно открываться всегда»). A chat in a block of its own
// needs a frame of its own, and a frame made at the press loads ~130 files and starts the app: 0.3–0.9 s with nothing to
// scroll or type into. So one frame is kept started with no chat in it, off the screen (Chromium keeps one warm page for its
// own windows so; the pools of windows of Electron — minIdle 1). A chat pressed takes it and opens in it in place, as the
// next chat of a list opens in the column of the list: ~0.1 s. The next one is made when the hand rests and nothing
// loads. Until it is taken it hears no signal, reads no chat, marks nothing, takes no cursor. None ready (he goes from chat
// to chat, the hand never rests) — a chat off the board that holds nothing (keepsAwake) gives its frame: one just passed by,
// else the one left longest ago; pressed again, it opens in place too. A chat that fell asleep leaves its frame as the
// ready one when there is none, and its tile back on the board takes the ready one.
//
// embedded() — the frame's side: the page's host, or null when this page is no frame of a tile.
(function (global) {

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('board: ' + place, err, code); };
  const MAX_FRAMES = 16;            // frames kept at once; past it the one hidden longest (idle, its tile not on the board) goes
  // A chat whose tile is not on the board on the screen (another space, a section, a chat on the whole place) falls asleep
  // after this: its frame goes, and with it the copy of the app it holds (Gennady 30.11.2026; it was 15 minutes, and only
  // when the window took the focus). Long enough to look into another space and back with the chats alive.
  // (a check may shorten it for its page: window.__lexSleepMs before the page — dev-tools/motion-scenarios.mjs)
  const SLEEP_MS = Number(global.__lexSleepMs) > 0 ? Number(global.__lexSleepMs) : 150000;
  const SYNC_MS = 450;              // after a change the layer follows the hosts for this long (the board's moves)
  // Frames load three at a time, the ones on the screen first: ten frames at once ask the server for ~1100 files together
  // and the browser refuses part of them (net::ERR_INSUFFICIENT_RESOURCES — measured 29.11.2026: a tile stayed empty).
  // Until its frame is up a tile shows its chat's last messages (wc-board-chat.js).
  const LOADING_MAX = 3;
  const LOAD_WAIT_MS = 12000;       // a frame loaded that never said 'ready' frees its place in the queue after this
  const SPARE_START_MS = 4000;      // the frame ready ahead is made this long after the page came: the start goes first
  const SPARE_REST_MS = 700;        // … and once no hand (mouse, wheel, key) moved for this long
  const SPARE_OLD_MS = 1800000;     // one that waited longer is made anew (the sections and the settings it started with)
  const PASSED_MS = 1500;           // a chat left sooner was passed by, not read: its frame may take the next one
  const WARM_SHOW_MS = 150;         // a chat opening in a ready frame is seen when it is drawn, or after this with its look of waiting
  const WARM_LATE_MS = 450;         // … and after this with the grey bubbles put there for it (wc-app.js embedGrey)
  const FEED_LATE_MS = 5000;        // a chat whose opening is over and whose messages never came stands all the same after this
  const LAY_FRAMES = 2;             // a frame shown at another size is seen once its chat stands still for this many frames
  const LAY_MAX = 12;               // … at most this many frames later
  const ANY = '*';                  // a chat pressed whose key is not known yet (an order by its number): the next one the frame names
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
    const later = new Map();    // slot → the place its chat is asked for once its frame is up (tell)
    const seeks = new Map();    // slot → the message its chat is asked to stand on (find)
    const slept = new Map();    // slot → { id: the chat asleep, asked }: its tile comes back with a frame made anew
    let sleepTimer = 0;
    let sleepAt = 0;
    const inGesture = () => document.documentElement.classList.contains('lex-board-gesture');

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
          // (the frame ready ahead holds no chat: a signal kept for later would be read by the chat that comes into it)
          offs.push(ch.onAny(pass((event, payload) => { if (!isSpare(win)) onMessage({ type: 'signal', event, payload }); })));
          offs.push(ch.onLive(pass((v, i) => onMessage({ type: 'live', live: !!v, caughtUp: !!(i && i.caughtUp) }))));
          const close = () => { while (offs.length) { try { offs.pop()(); } catch (_) { /* gone */ } } };
          try { win.addEventListener('pagehide', close); } catch (_) { /* no window */ }
          setTimeout(pass(() => onMessage({ type: 'live', live: !!(ch.isLive && ch.isLive()), caughtUp: true })), 0);
          return { close };
        };
      },
      // The chat this frame holds, as the board names it (a new chat with an agent: the line of the journal it is about).
      refOf(win) { const f = slotOfWin(win); return f ? f.ref : null; },
      // The chat a frame starts with is the board's press too (ask, pressOf): { press, feed }.
      pressOf(win) { const f = slotOfWin(win); return pressOf(f ? f.ref : null); },
      auth: () => global.LexWebAuth || null,
      shown(win) { const f = slotOfWin(win); return !!(f && f.shown && !f.held); },
      said(win, word, data) {
        if (isSpare(win)) { if (word === 'ready') { spare.ready = true; clearTimeout(spare.waited); guessRoom(spare); } return; }
        const f = slotOfWin(win);
        if (!f) return;
        // Ready: it is told what the board decided (on the screen or not, held or not), never «shown» by itself — a frame
        // ready under the hand, or scrolled away, reads nothing.
        if (word === 'ready') {
          // (the chat this frame held before was read once more on the way to the one asked)
          if (f.warm && !f.ready && f.was && f.was !== f.key && data && String(data.key || '') === f.was) return;
          madeReady(f, data);
        }
        if (word === 'chat' && data && data.key) {
          f.key = String(data.key);
          f.stands = f.key;
          // The chat pressed stands in the frame in place of the one nobody pressed: its visit begins now.
          settle(f);
          seek(f.slot);
        }
        if (word === 'act') {
          if (!f.held) return;
          release(f);
          focused = f.slot;
          f.focusAt = Date.now();
        }
        if (word === 'focus' && !f.held) { focused = f.slot; f.focusAt = Date.now(); }
        if (d.said) { try { d.said(f.slot, word, data || {}); } catch (e) { console.warn('[live] said:', e && e.message); } }
      },
      guard: (win) => guardMicrophone(win),
      // A link of Lex pressed in a tile is the board's (wc-app.js openLexLink) → whether it took it.
      link(win, place, msg) { return !!(slotOfWin(win) && d.link && d.link(place, msg)); },
      // «Send to new chat» of the held arrow in a tile (15.12.2026): the new chat of Lex is the page's — it opens where a
      // chat of Lex opens from the list of chats, and the tile keeps its own chat (wc-app.js sendToNewChat) → whether it took it.
      newChat(win, text, take) { return !!(slotOfWin(win) && d.newChat && d.newChat(text, take)); },
    };
    global.LexLiveHost = host;
    function madeReady(f, data) {
      if (data && data.key) f.stands = String(data.key);
      clearTimeout(f.warmTimer);
      clearTimeout(f.lateTimer);
      guessRoom(f);
      f.ready = true; f.el.style.pointerEvents = ''; loaded(f); f.__said = undefined; paintShown(f, !!f.shown); kick();
      uncover(f);
      if (f.wantFocus) { f.wantFocus = false; focusIn(f); }
      const w = later.get(f.slot);
      if (w) { later.delete(f.slot); tell(f.slot, w); }
      seek(f.slot);
      if (!spare) spareSoon();
    }

    // ── The frame is seen (28.12.2026, Gennady: «наезжает текст») ── The frame is transparent, and the still copy of its
    // chat (.lex-live-wait, wc-board-chat.js) stands under it with the same words: seen together they are one text over
    // another. So a frame is never shown over its copy: a slot with a copy is shown by the board, in the step that takes the
    // copy away (waitGone → uncover), a slot with none at once. No fade between them: an opacity that runs is the
    // compositor's, it goes on while the page is busy laying the chat, and the copy, which only the page can take, stood
    // under the whole frame for that long. A copy the board forgot does not keep the chat unseen: UNCOVER_MS.
    const UNCOVER_MS = 3500;
    function reveal(f) {
      clearTimeout(f.uncover);
      f.carries = false;
      if (!(f.ready || f.warm) || frames.get(f.slot) !== f || f.el.classList.contains('is-ready')) return;
      if (f.lay) { whenStill(f, () => { f.lay = false; reveal(f); }); return; }
      f.el.classList.add('is-ready');
      if (f.fade) f.el.style.opacity = f.fade;   // its block still comes: with it, not whole for a frame
      f.el.style.pointerEvents = '';
      // the chat it takes the place of goes in the same step (stay): both transparent, they are never seen together. That one
      // alone: a chat of another block that comes up meanwhile takes nobody's place.
      for (const x of frames.values()) if (x.stays && x !== f && (x.staysFor === f || sameBox(x.box, f.box))) { x.el.style.visibility = 'hidden'; stay(x, false); }
      // (from the next frames on its opacity fades again: the tile taken in the hand, wc-app.css .is-lifting)
      requestAnimationFrame(() => requestAnimationFrame(() => { if (f.el.classList.contains('is-ready')) f.el.classList.add('is-up'); }));
    }
    // A frame laid out at another size while nobody saw it (sync, newSize) is seen once its chat stands still there: the height
    // of its window, the length of its feed and the place it is scrolled to the same LAY_FRAMES frames running (its feed goes
    // to its end a few frames after the resize on a busy machine).
    function whenStill(f, then) {
      const n = ++f.layN;
      let sig = '';
      let same = 0;
      let left = LAY_MAX;
      const look = () => {
        if (n !== f.layN || frames.get(f.slot) !== f) return;
        let now = '';
        try { const w = winOf(f); const th = w.document.getElementById('wc-thread'); now = `${w.innerHeight}:${th ? `${th.scrollHeight}:${Math.round(th.scrollTop)}` : ''}`; } catch (_) { now = ''; }
        same = now && now === sig ? same + 1 : 0;
        sig = now;
        left -= 1;
        if (same >= LAY_FRAMES || left <= 0) then(); else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }
    function uncover(f) {
      if (!f.host || !f.host.querySelector(':scope > .lex-live-wait')) { reveal(f); return; }
      clearTimeout(f.uncover);
      f.uncover = setTimeout(() => reveal(f), UNCOVER_MS);
    }

    // `v` — the build of this page (WC_BUILD): the frame is a document of its own, and the site lets a document lie in the
    // browser's cache for ten minutes. Without the mark a chat of the board opened right after a new version came would be the
    // page of before (30.12.2026: the Mac app takes a new version from the cache). A stand has no build and no mark.
    const stamped = (u) => (u && global.WC_BUILD && global.WC_BUILD.stamp ? `${u}&v=${encodeURIComponent(global.WC_BUILD.stamp)}` : u);
    function urlFor(ref) { const u = d.urlOf(ref); return u ? stamped(`${u}${u.includes('?') ? '&' : '?'}embed=1`) : null; }
    const chatOf = (ref) => (global.LexBlocks && LexBlocks.refKey ? LexBlocks.refKey(ref) : String((ref && ref.chatKey) || ''));
    const idOf = (ref) => chatOf(ref) || JSON.stringify(ref || {});
    const quietUrl = (u, quiet) => (u && quiet ? `${u}&quiet=1` : u);
    // ── the invisible head (Gennady 09.12.2026: «за шапку, за верхнюю часть любого чата… до нижнего края, там, где пишет
    // Extended Mind. Это будет шапка невидимая, за которую можно перетаскивать») ─────────────────────────────────────
    // The head of a chat lies over its frame, and the frame takes every press of its top but the controls cut out of it.
    // The grip is a transparent strip of the layer over the top of each frame (GRIP high: down to the bottom of the pill of
    // the name), cut as the frame is (its edge, the holes of the controls), and a press on it is a press on the head under
    // it: the board's one path (lex-board.js press via __boardPress) moves the tile, pulls the column, or pulls the
    // conversation of Lex out of its window. It stands in the page before any press: a press begun inside a frame is the
    // frame's until the button is up (WebKit 266883: no moves reach the page, pointer-events or not), so the frame never
    // gets the press to give back (VS Code covers its webviews the same way while a sash moves). The feed under it is seen
    // as before: nothing is drawn, nothing is cut out of the frame. The wheel over it scrolls the chat under it.
    const GRIP = 46;
    function gripFor(f, point) {
      const g = make('div', 'lex-live-grip');
      g.setAttribute('aria-hidden', 'true');
      const boardOf = () => { const h = f.head; return h && h.isConnected ? h.closest('.lex-blocks') : null; };
      g.addEventListener('pointerdown', (e) => {
        const b = boardOf();
        if (b && typeof b.__boardPress === 'function') b.__boardPress(e, f.head);
      });
      g.addEventListener('dblclick', () => {
        const b = boardOf();
        if (b && typeof b.__boardTwice === 'function') b.__boardTwice(f.head);
      });
      // The wheel goes on to the chat under the strip: what it points at in the frame scrolls (its nearest scroller).
      g.addEventListener('wheel', (e) => {
        let doc = null;
        try { doc = f.el.contentDocument; } catch (_) { return; }
        if (!doc) return;
        const r = f.el.getBoundingClientRect();
        const k = f.el.offsetWidth ? r.width / f.el.offsetWidth : 1;
        let n = doc.elementFromPoint((e.clientX - r.left) / k, (e.clientY - r.top) / k);
        const win = doc.defaultView;
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? (win ? win.innerHeight : 600) : 1;
        for (; n && n !== doc.documentElement; n = n.parentElement) {
          const cs = win.getComputedStyle(n);
          if (/(auto|scroll)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) break;
        }
        const sc = n && n !== doc.documentElement ? n : doc.querySelector('.wc-thread') || doc.scrollingElement;
        if (!sc) return;
        e.preventDefault();
        sc.scrollBy({ left: e.deltaX * unit, top: e.deltaY * unit, behavior: 'instant' });
      }, { passive: false });
      g.addEventListener('mouseenter', () => point(true));
      g.addEventListener('mouseleave', () => point(false));
      return g;
    }
    // The frame of a slot, made the first time its tile shows a chat live.
    // quiet — a chat just pulled out onto the board: its field does not take the cursor by itself (&quiet=1, wc-app.js).
    // later — nobody sees it yet (the window of Lex folded): it does not load beside the start of the page (THE START, pump).
    function frameFor(slot, ref, now, quiet, held, back, later) {
      let f = frames.get(slot);
      if (f) return f;
      const url = quietUrl(urlFor(ref), quiet);
      if (!url) return null;
      // A chat pressed opens in a frame whose app is up, in place; so does a chat asleep whose tile is back, when one is
      // ready. The others, live by themselves, load in their queue.
      f = held ? null : now ? warmFrame() : back ? spareFrame() : null;
      if (f) {
        f.was = f.stands;
        // Its own chat is on the screen (he goes from chat to chat): it stands there until the new one is drawn, unless the
        // place is another one (sync). Its feed is on its way out by itself (wc-app.js embedOpen, is-leaving).
        const carries = !!f.box && !f.stays && f.el.style.visibility === 'visible' && f.el.classList.contains('is-ready');
        Object.assign(f, { slot, ref: null, key: '', url, host: null, ready: false, warm: true, shown: false, at: Date.now(), focusAt: 0, askedAt: performance.now(), box: carries ? f.box : null, end: carries ? f.end : null, carries, stays: false, staysFor: null, along: false, lay: false, layN: f.layN + 1,
          now: true, held: false, release: '', releaseFrom: '', wantFocus: false, stands: '', standsRef: '', awayAt: 0, kept: '', shownAt: 0, __said: undefined });
        if (!carries) f.el.classList.remove('is-ready', 'is-up');
        f.el.style.pointerEvents = 'none';
        f.el.removeAttribute('aria-hidden');
        frames.set(slot, f);
        spareSoon();
        trim();
        return f;
      }
      f = newFrame(url, ref);
      Object.assign(f, { slot, ref, key: String((ref && ref.chatKey) || ''), now: !!now, held: !!held, later: !!later, standsRef: idOf(ref) });
      frames.set(slot, f);
      f.queued = true;
      f.queuedAt = performance.now();
      pump();
      trim();
      return f;
    }
    // A frame with nothing in it yet, on the layer: its place (slot) and its chat (ref, key) are its taker's. What it hears
    // by itself speaks of the place it has now — a frame ready ahead gets its place later, one that is given on changes it.
    //   stands, standsRef — what stands in the frame itself: its key as it says, the ref it opened
    function newFrame(url, ref) {
      const el = make('iframe', 'lex-live-frame');
      el.setAttribute('allow', 'microphone; clipboard-read; clipboard-write; autoplay');
      el.title = String((ref && ref.title) || 'Chat');
      const f = { slot: '', el, ref: null, key: '', url, host: null, ready: false, shown: false, at: Date.now(), focusAt: 0, title: el.title,
        loading: false, tries: 0, waited: 0, now: false, later: false, held: false, release: '', releaseFrom: '', wantFocus: false,
        stands: '', standsRef: '', asking: 0, awayAt: 0, kept: '', warm: false, was: '', warmTimer: 0, lateTimer: 0, shownAt: 0, askedAt: 0, box: null, end: null, carries: false, stays: false, staysFor: null, along: false, lay: false, layN: 0 };
      const here = () => frames.get(f.slot) === f;
      // Until its chat stands, a press goes to the tile under it (its still copy), not into an empty page.
      el.style.pointerEvents = 'none';
      layer.appendChild(el);
      // Loaded and silent (its files refused, its start failed): its place in the queue goes to the next, and it is
      // loaded once more.
      el.addEventListener('load', () => {
        if (!f.loading || f.ready) return;
        clearTimeout(f.waited);
        f.waited = setTimeout(() => {
          if (f.ready || !here()) return;
          loaded(f);
          if (f.tries < 2) { f.queued = true; pump(); }
        }, LOAD_WAIT_MS);
      });
      // Focus inside the frame: the tile is the one in use (presence, its ring).
      el.addEventListener('focus', () => { if (f.held || !here()) return; focused = f.slot; f.focusAt = Date.now(); });
      // The mouse over the chat is over its tile: the tile's frame lights as under the mouse (lex-section.css .is-pointed;
      // the tile under a frame never gets :hover).
      const point = (on) => { const w = f.host && f.host.closest('.lex-block'); if (w) w.classList.toggle('is-pointed', on); };
      el.addEventListener('mouseenter', () => point(true));
      el.addEventListener('mouseleave', () => point(false));
      f.grip = gripFor(f, point);
      el.after(f.grip);
      return f;
    }

    // ── the frame ready ahead ──
    let spare = null;         // a frame of newFrame, in no slot; ready — its app is up
    let spareTimer = 0;
    let restAt = 0;           // the last move of a hand in this window (a frame tells its own: hands of wc-app.js)
    const cameAt = performance.now();
    const isSpare = (win) => !!spare && winOf(spare) === win;
    for (const t of ['pointermove', 'pointerdown', 'wheel', 'keydown']) global.addEventListener(t, () => { restAt = Date.now(); }, { capture: true, passive: true });
    const handAt = () => Math.max(restAt, (d.handAt && d.handAt()) || 0);
    // (a check may do without it for its page: window.__lexNoSpare — true: a frame is made at the press; 'ahead': no frame is
    // started ahead, the frames of the chats off the board are taken)
    const noSpare = () => !d.spareUrl || !!global.__lexNoSpare;
    function spareSoon(ms) {
      if (noSpare()) return;
      clearTimeout(spareTimer);
      spareTimer = setTimeout(spareNow, ms || Math.max(SPARE_REST_MS, cameAt + SPARE_START_MS - performance.now()));
    }
    function spareNow() {
      spareTimer = 0;
      if (noSpare() || (spare && Date.now() - spare.at < SPARE_OLD_MS)) return;
      // Nobody looks at the window, or it shows no board: made when it does (visibilitychange below, terms).
      if (document.visibilityState === 'hidden' || !d.on()) return;
      const rests = handAt() + SPARE_REST_MS - Date.now();
      if (rests > 0 || inGesture() || [...frames.values()].some((f) => f.loading || f.queued || (f.warm && !f.ready))) { spareSoon(Math.max(rests, SPARE_REST_MS)); return; }
      const idle = typeof global.requestIdleCallback === 'function' ? (fn) => global.requestIdleCallback(fn, { timeout: 2000 }) : (fn) => setTimeout(fn, 50);
      idle(() => {
        if ((spare && Date.now() - spare.at < SPARE_OLD_MS) || document.visibilityState === 'hidden' || !d.on()) return;
        letSpareGo();
        const f = newFrame(stamped(d.spareUrl()), null);
        spare = f;
        dress(f);
        f.el.src = f.url;
        // Its start failed: made once more, later.
        f.waited = setTimeout(() => { if (spare === f && !f.ready) { letSpareGo(); spareSoon(60000); } }, LOAD_WAIT_MS);
      });
    }
    // Off the screen, at the size of a chat of this board: nothing in it is laid out anew when it is taken.
    function dress(f) {
      let w = 0;
      let h = 0;
      for (const x of frames.values()) if (x.el.offsetWidth > w && x.host && x.host.isConnected) { w = x.el.offsetWidth; h = x.el.offsetHeight; }
      f.el.style.width = `${w || Math.round(global.innerWidth * 0.75)}px`;
      f.el.style.height = `${h || Math.round(global.innerHeight * 0.9)}px`;
      f.el.style.visibility = 'hidden';
      f.el.setAttribute('aria-hidden', 'true');
      gripOff(f);
    }
    function letSpareGo() {
      if (!spare) return;
      const f = spare;
      spare = null;
      clearTimeout(f.waited);
      f.el.remove();
      if (f.grip) f.grip.remove();
    }
    // The one ready ahead, taken; null — none is ready.
    function spareFrame() {
      if (noSpare() || !spare || !spare.ready || !appOf(spare)) return null;
      const f = spare;
      spare = null;
      return f;
    }
    const corner = (slot) => { const B = global.LexBlocks; return !!(B && B.CORNER && String(slot).endsWith(`|${B.CORNER}`)); };
    // The frame of a chat off the board that holds nothing — just passed by, or left longest ago; null — none is free.
    function freeFrame() {
      const passed = (x) => (x.ready ? (x.shown ? Date.now() - x.shownAt < PASSED_MS : !!x.passed) : x.warm);
      // (one nobody pressed yet — the chat the board was started with — gives its frame too: the first press of a window that
      // has just come up, before the frame ready ahead is made; never the corner of Lex: it comes up at a press at any moment)
      return [...frames.values()].filter((x) => (x.ready || x.warm) && !corner(x.slot) && d.stands && !d.stands(x.slot) && !later.has(x.slot) && !seeks.has(x.slot)
        && appOf(x) && !busyOf(x) && !keepsAwake(x)).sort((a, b) => Number(passed(b)) - Number(passed(a)) || a.at - b.at)[0] || null;
    }
    // A frame whose app is up, for the chat pressed now: the one ready ahead, else a free one. null — a frame is made.
    function warmFrame() {
      if (global.__lexNoSpare === true) return null;
      const ready = spareFrame();
      if (ready) return ready;
      const f = freeFrame();
      if (f) leaveSlot(f);
      return f;
    }
    // Would a chat opened now take such a frame: nothing is loaded for it (wc-board-chat.js pulled).
    const ahead = () => global.__lexNoSpare !== true && ((!!spare && spare.ready && !!appOf(spare)) || !!freeFrame());
    // The frame leaves its place, its chat asleep there (a tile that comes back gets a frame again, quiet).
    function leaveSlot(f) {
      const slot = f.slot;
      frames.delete(slot);
      later.delete(slot);
      seeks.delete(slot);
      if (focused === slot) focused = null;
      slept.set(slot, { id: idOf(f.ref), asked: false });
      if (d.slept) d.slept(f.ref);
      gripOff(f);
    }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'hidden') spareSoon(); });
    global.addEventListener('focus', () => spareSoon());
    spareSoon();
    // The chat of a slot: the same frame takes another chat in place (its app opens it as a notification would), or loads
    // it when its app is not up yet.
    function show(slot, ref, hostEl, o) {
      if (!ref) return null;
      const held = !!(o && o.held);
      const asleep = slept.get(slot);
      if (asleep) slept.delete(slot);
      const quiet = held || !!(o && o.quiet) || !!(asleep && asleep.id === idOf(ref));
      const key = String(ref.chatKey || '');
      // Another chat than the one the search found something in: nothing of it is looked for or lit any more.
      const sought = seeks.get(slot);
      if (sought && key && sought.key !== key) find(slot, null);
      // Not the ref asked of the frame: the chat that stands in it — one asked and still on its way is not there yet.
      const same = (f) => (!!key && f.stands === key) || f.standsRef === idOf(ref);
      // A chat nobody pressed, not up yet, and another one pressed in its place: a frame of its own — the first is never read.
      const was = frames.get(slot);
      if (was && was.held && !held && !was.ready && !same(was)) drop(slot);
      // A chat the person pressed (o.now) loads at once, past the queue of the tiles that stand live by themselves.
      const f = frameFor(slot, ref, o && o.now, quiet, held, !!asleep, o && o.later);
      if (!f) return null;
      if (held && !f.held) { f.held = true; f.release = ''; f.wantFocus = false; paintShown(f, f.shown); }
      else if (held) { f.release = ''; f.wantFocus = false; }
      else if (f.held && same(f)) {
        release(f);
        if (o && o.now && !quiet) { if (f.ready) focusIn(f); else f.wantFocus = true; }
      } else if (f.held && !f.release) { f.releaseFrom = f.stands; f.release = key || ANY; }
      else if (f.held) f.release = key || ANY;
      const sameRef = JSON.stringify(f.ref || {}) === JSON.stringify(ref);
      if (!sameRef) {
        const app = appOf(f);
        const url = quietUrl(urlFor(ref), quiet);
        const was = f.ref;
        f.ref = ref;
        f.title = String(ref.title || f.title || 'Chat');
        f.el.title = f.title;
        if (key && f.key === key) { /* the frame already holds that chat (it was adopted) */ }
        else if (was && chatOf(was) && chatOf(was) === chatOf(ref)) { /* the same chat under a new title or a fuller ref: it stays as it stands */ }
        else if ((f.ready || f.warm) && app && typeof app.embedOpen === 'function') { f.key = key; ask(f, app, ref, quiet, f.warm && !f.ready); }
        else if (url && url !== f.url) {
          f.key = key;
          f.url = url;
          f.standsRef = idOf(ref);
          f.now = !!(o && o.now);
          if (f.loading || !f.queued) { f.ready = false; clearTimeout(f.uncover); f.el.classList.remove('is-ready', 'is-up'); f.el.style.pointerEvents = 'none'; f.el.src = url; f.tries = 1; }
        }
      }
      if (f.host !== hostEl) {
        f.host = hostEl;
        if (hostEl) watch(hostEl);
      }
      f.at = Date.now();
      if (f.queued) pump();
      kick();
      if (o && o.now && !f.ready) shed();
      return f;
    }
    // Rows pressed one after another (29.12.2026): a chat pressed loads at once, past the queue, and one left before it
    // stood went on loading beside the one he stopped at (four presses — the last stood 1.1 s after its press). Its block is
    // off the board and it was never seen: its frame goes. Not while its still copy holds words typed there — they go into
    // the chat's draft when it stands (wc-board-chat.js handOver).
    let shedding = 0;
    function shed() {
      if (shedding) return;
      // (the board takes the old block off in the same drawing: looked at after it)
      shedding = requestAnimationFrame(() => {
        shedding = 0;
        for (const f of [...frames.values()]) {
          if (f.ready || !f.now || stands(f) || later.has(f.slot) || seeks.has(f.slot)) continue;
          if (f.warm && !spare && appOf(f)) { leaveSlot(f); spare = f; spare.ready = true; dress(f); continue; }
          const i = f.host && f.host.querySelector('.wc-input-copy');
          if (i && (i.dataset.draft === '1' ? i.value !== i.__draft : i.value)) continue;
          drop(f.slot);
        }
      });
    }
    // What a chat asked of a frame by the board is (02.12.2026): a press, not a notification — the frame opens it from
    // its copy at once, asks the server nothing first, and an order goes to New orders only when its line says its reply
    // waits there (`feed` of the line of lex_flow; d.pressOf). A place a notification asks for (tell) is no press.
    const pressOf = (ref) => Object.assign({}, (d.pressOf && d.pressOf(ref)) || null, { press: true });
    // Another chat asked of a frame that is up. first — a frame just taken for this place: it is seen when the chat is drawn
    // (said 'ready'); its messages on their way for longer — with its own look of waiting (the grey bubbles: the server
    // answers late, no copy of the chat on this device).
    function ask(f, app, ref, quiet, first) {
      const n = ++f.asking;
      const mine = () => frames.get(f.slot) === f && n === f.asking;
      f.standsRef = '';
      clearTimeout(f.warmTimer);
      clearTimeout(f.lateTimer);
      if (first) {
        const look = () => {
          if (!mine() || f.ready || (f.host && f.host.querySelector(':scope > .lex-live-wait'))) return;
          const late = performance.now() - f.askedAt > WARM_LATE_MS;
          // Not drawn yet (a busy machine): its place says so — the grey bubbles, never an empty place (Gennady 29.12.2026).
          if (late && !hasLook(f) && typeof app.embedGrey === 'function') { try { app.embedGrey(true); } catch (_) { /* the frame is going */ } }
          if (late || hasLook(f)) reveal(f); else requestAnimationFrame(look);
        };
        f.warmTimer = setTimeout(look, WARM_SHOW_MS);
      }
      let went = null;
      try { went = app.embedOpen(Object.assign({}, d.placeOf(ref), quiet ? { quiet: true } : null, pressOf(ref), first ? { first: true } : null)); } catch (e) { console.warn('[live] open:', e && e.message); fault('a chat did not open in its tile', e); }
      Promise.resolve(went).catch((err) => { fault('a chat did not open in its tile', err); }).then((how) => {
        if (!mine()) return;
        // Opened something that draws no feed of its own (a new chat, the screen «Ждёт тебя»): it stands all the same. The
        // messages of an order are drawn after its opening is over ('waits'): it is not shown empty before them.
        if (!f.ready && how !== 'waits') madeReady(f, null);
        else if (!f.ready) {
          f.lateTimer = setTimeout(() => {
            if (!mine() || f.ready) return;
            try { if (app.embedGrey) app.embedGrey(false); } catch (_) { /* the frame is going */ }
            madeReady(f, null);
          }, FEED_LATE_MS);
        }
        f.standsRef = idOf(ref);
        settle(f);
        seek(f.slot);
      });
    }
    // The grey bubbles of the chat on its way are drawn in a frame. (Not «a message is drawn»: the chat pressed says 'ready' with
    // its own, and a frame taken from another chat still holds the messages of that one.)
    function hasLook(f) {
      try { return !!f.el.contentDocument.querySelector('#wc-turns [class*="lex-skel"]'); } catch (_) { return true; }
    }
    // A message found by the search: its chat goes to it as soon as it stands in the frame (a frame not up yet, a chat on
    // its way — later, by `seek`). The words stay lit until the search lets them go.
    function find(slot, job) {
      const was = seeks.get(slot);
      if (job) seeks.set(slot, Object.assign({}, job)); else seeks.delete(slot);
      if (job) { seek(slot); return; }
      const f = frames.get(slot);
      const app = was && f && f.ready ? appOf(f) : null;
      if (app && app.embedFound) { try { app.embedFound(null); } catch (_) { /* the frame is going */ } }
    }
    function seek(slot) {
      const job = seeks.get(slot);
      const f = frames.get(slot);
      if (!job || job.sent || !f || !f.ready || f.stands !== job.key) return;
      const app = appOf(f);
      if (!app || typeof app.embedFound !== 'function') return;
      job.sent = true;
      try { Promise.resolve(app.embedFound(job)).catch((err) => { fault('the found message was not shown', err); }); } catch (e) { console.warn('[live] found:', e && e.message); fault('the found message was not shown', e); }
    }
    function light(slot, words) {
      const job = seeks.get(slot);
      if (!job) return;
      if (!words) { find(slot, null); return; }
      job.words = words;
      const f = frames.get(slot);
      const app = job.sent && f && f.ready && f.stands === job.key ? appOf(f) : null;
      if (app && app.embedLight) { try { app.embedLight(job); } catch (_) { /* the frame is going */ } }
    }
    // A chat that stands (or is on its way) is asked for its place in it — a record of a feed, the discussion of an order —
    // as a notification asks the window: once its frame is up.
    function tell(slot, place) {
      const f = frames.get(slot);
      const app = f && f.ready ? appOf(f) : null;
      if (!app || typeof app.embedOpen !== 'function') { later.set(slot, place); return; }
      try { Promise.resolve(app.embedOpen(place)).catch((err) => { fault('the place in a chat was not shown', err); }); } catch (e) { console.warn('[live] tell:', e && e.message); fault('the place in a chat was not shown', e); }
    }
    // The chat pressed stands in place of the one nobody pressed (or waits for the press to be made): its visit begins.
    function settle(f) {
      if (!f.release) return;
      const app = appOf(f);
      const waits = !!(app && typeof app.embedWaits === 'function' && app.embedWaits());
      if (f.release === f.stands || f.release === ANY && (waits || f.stands !== f.releaseFrom)) release(f);
    }
    // A chat nobody pressed was pressed: it is seen from now on (its visit begins while its tile is on the screen).
    function release(f) {
      f.held = false;
      f.release = '';
      paintShown(f, f.shown);
    }
    // The cursor into the field of a chat pressed whose frame stood there already.
    function focusIn(f) {
      // Its tile gone meanwhile (Delete before the chat stood there): a hidden frame takes no cursor — it would hold the keys
      // of the board, ⌘Z among them (05.12.2026, the walk of the board on a slow machine).
      if (f.el.style.visibility === 'hidden') return;
      const app = appOf(f);
      if (!app || typeof app.embedFocus !== 'function') return;
      try { f.el.focus(); app.embedFocus(); } catch (_) { /* the frame is going */ }
    }
    function drop(slot) {
      const f = frames.get(slot);
      if (!f) return;
      frames.delete(slot);
      later.delete(slot);
      seeks.delete(slot);
      slept.delete(slot);
      if (focused === slot) focused = null;
      clearTimeout(f.waited);
      clearTimeout(f.warmTimer);
      clearTimeout(f.lateTimer);
      f.el.remove();
      if (f.grip) f.grip.remove();
      pump();
    }
    // The queue of loading: the next frame waiting, one on the screen first.
    function onScreen(f) {
      const h = f.host;
      if (!h || !h.isConnected) return false;
      const r = h.getBoundingClientRect();
      return r.width > 0 && r.bottom > 0 && r.top < global.innerHeight && r.right > 0 && r.left < global.innerWidth;
    }
    // The blocks glide (lex-blocks.js glideStart, 19.12.2026): a frame starting now would run its app on the page's thread
    // in the frames of the glide (a drop measured: the first frame of the glide 70 ms late) — the loads wait for its end,
    // the block shows its chat's still copy meanwhile.
    let pumpLater = 0;
    const gliding = () => !!(layer.ownerDocument || document).querySelector('.lex-blocks.is-gliding');
    // THE START GOES FIRST (29.12.2026). The window of Lex folded into its button keeps a frame, and at the start of the page
    // that frame — ~130 files, an app, its own questions to the server — came up beside the chat on the screen, though nobody
    // sees it. It waits for the second wave of the start (LexBusy.afterStart: the first screen stands, what it asked is
    // answered). Raised by a press before that, it is seen, and loads at once (sync).
    // (the board says who that is, o.later: the place of a new frame is not on the page yet when the queue is asked)
    let startOver = !(global.LexBusy && global.LexBusy.afterStart);
    if (!startOver) global.LexBusy.afterStart(() => { startOver = true; pump(); });
    const waitsForStart = (f) => !startOver && f.later;
    function pump() {
      if (gliding()) { if (!pumpLater) pumpLater = setTimeout(() => { pumpLater = 0; pump(); }, 120); return; }
      let busyNow = 0;
      for (const f of frames.values()) if (f.loading) busyNow += 1;
      for (const f of frames.values()) {
        if (!f.queued || !f.now || waitsForStart(f)) continue;
        f.queued = false; f.loading = true; f.tries += 1; f.el.src = f.url; busyNow += 1;
      }
      while (busyNow < LOADING_MAX) {
        const waiting = [...frames.values()].filter((f) => f.queued && !waitsForStart(f));
        if (!waiting.length) return;
        // On the screen first, and of those the one asked last: a chat just pressed is not kept behind the tiles of the start.
        // The chats nobody pressed come after the pressed ones.
        const seenAll = waiting.filter(onScreen);
        const seenPressed = seenAll.filter((f) => !f.held);
        const seen = seenPressed.length ? seenPressed : seenAll;
        const f = seen.length ? seen.reduce((a, b) => ((b.queuedAt || 0) > (a.queuedAt || 0) ? b : a)) : waiting.find((x) => !x.held) || waiting[0];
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
    // A frame whose tile stands on the board on the screen (scrolled past the edge too) is never let go: the next drawing
    // of the board would load it again (a board of more chats than MAX_FRAMES loaded the same ones again and again).
    const stands = (f) => !f.host || (!!d.on() && (f.host.isConnected || !!(d.stands && d.stands(f.slot))));
    // Too many frames: the one hidden longest that holds nothing (no words, no stream, no recording) goes.
    function trim() {
      if (frames.size <= MAX_FRAMES) return;
      const idle = [...frames.values()].filter((f) => !f.shown && !stands(f) && !busyOf(f)).sort((a, b) => (b.held ? 1 : 0) - (a.held ? 1 : 0) || a.at - b.at);
      while (frames.size > MAX_FRAMES && idle.length) drop(idle.shift().slot);
    }
    function busyOf(f) {
      // Nothing is put together in a chat nobody pressed (a draft kept there stands in the store of drafts).
      if (f.held) return false;
      const app = appOf(f);
      try { return !!(app && typeof app.embedBusy === 'function' && app.embedBusy()); } catch (_) { return false; }
    }

    // ── following the hosts ───────────────────────────────────────────────────────────────────────────────────────
    const seen = new WeakSet();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => kick()) : null;
    function watch(el) { if (ro && !seen.has(el)) { seen.add(el); ro.observe(el); } }
    // In a gesture the frames move in the same frame of the screen as their tiles: the board writes the place of a tile, this
    // runs right after it, before the paint (by kick alone a chat lagged one frame behind its tile). The frames' own
    // changes (written by sync) are no news.
    const mo = new MutationObserver((list) => {
      if (list.every((m) => layer.contains(m.target))) return;
      if (inGesture() || document.hidden) sync();
      kick();
    });
    mo.observe(d.layerParent, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
    new MutationObserver(() => { sync(); kick(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    global.addEventListener('resize', kick);
    // A scroll moves the frames in the same event, before the frame is drawn — not one frame later (a chat lagging over
    // the tile below it while the board scrolls).
    document.addEventListener('scroll', () => { sync(); kick(); }, true);
    document.addEventListener('transitionrun', kick, true);
    document.addEventListener('transitionstart', kick, true);
    document.addEventListener('transitionend', kick, true);
    // The mouse onto a control of a chat's head and off it: the hole and the shade of the chat under it follow.
    const headHot = (e) => { if (e.target && e.target.closest && e.target.closest('.lex-board-chat-head, .lex-board-exit')) kick(); };
    document.addEventListener('pointerover', headHot, true);
    document.addEventListener('pointerout', headHot, true);
    document.addEventListener('focusin', headHot, true);
    document.addEventListener('focusout', headHot, true);
    document.addEventListener('pointermove', (e) => { if (e.buttons) kick(); }, true);
    // A hidden window draws no frames: what changed is counted at once (the term of a chat that left the screen).
    document.addEventListener('visibilitychange', () => sync());
    global.addEventListener('focus', () => sync());
    function kick() {
      followUntil = Date.now() + SYNC_MS;
      if (!raf) raf = requestAnimationFrame(step);
    }
    function step() {
      raf = 0;
      sync();
      // (a kick inside the sync asked for the next step already: one step a frame, never two)
      if (!raf && Date.now() < followUntil) raf = requestAnimationFrame(step);
    }

    function paintShown(f, on) {
      // What the frame hears: on the screen and pressed — a chat nobody pressed is on the screen and reads nothing.
      const word = on && !f.held;
      if (f.shown === on && f.__said === word) return;
      if (f.shown !== on) { if (on) f.shownAt = Date.now(); else f.passed = !!f.shownAt && Date.now() - f.shownAt < PASSED_MS; }
      f.shown = on;
      const app = appOf(f);
      if (f.ready && app && typeof app.embedShown === 'function') {
        f.__said = word;
        try { app.embedShown(word); } catch (_) { /* the frame is going */ }
      }
    }
    // A frame over the tile on the whole board (lex-board.js paintFocus): clipped by the tile's own outline moved 1 in
    // (LexBlocks.notchPath: round the Lex button while it stands, the tile's line stays seen over it), in the frame's pixels;
    // room — how far the notch reaches into the frame from its right edge, with the gap (0 — it does not reach it).
    // Read only (the place of the tile), with the rest of the reads of sync.
    function fullOf(h, wrap, r, clip, k) {
      const B = global.LexBlocks;
      if (!wrap || k !== 1 || !wrap.classList.contains('is-full') || !B || !B.notchPath || clip.t || clip.b || clip.rt) return null;
      const board = wrap.closest('.lex-blocks');
      const notch = !!(board && board.classList.contains('has-lexbtn'));
      const tw = wrap.offsetWidth;
      const th = wrap.offsetHeight;
      const t = wrap.getBoundingClientRect();
      const dx = Math.round(r.left - t.left);
      const dy = Math.round(r.top - t.top);
      const d0 = B.notchPath(tw, th, { inset: 1, notch, left: dx + clip.l, top: dy, dx, dy });
      const clipPath = `path('${d0}')`;
      const W = h.offsetWidth;
      const H = h.offsetHeight;
      const nx = tw - B.NOTCH;
      const ny = th - B.NOTCH;
      const reaches = notch && dx + W > nx && dy + H > ny;
      return { clip: clipPath, d: d0, room: reaches ? Math.round(dx + W - nx + B.GAP) : 0 };
    }
    // A frame over the tile of the grid whose bottom right corner is the board's (lex-board.js notchOn, .has-notch; 07.12.2026):
    // its edge (edgeOf: moved in by the widest line of a state) goes round the button L as the tile's own outline does —
    // the same notchPath, moved in as far, the same centres; room — as fullOf. null — the frame keeps its plain edge (it does
    // not reach the tile's bottom right corner, the tile is in the hand).
    function notchOf(h, wrap, r, edge, k) {
      const B = global.LexBlocks;
      if (!wrap || k !== 1 || !edge || !edge.rad.br || !wrap.classList.contains('has-notch') || !B || !B.notchPath) return null;
      const t = wrap.getBoundingClientRect();
      const tw = wrap.offsetWidth;
      const th = wrap.offsetHeight;
      const dx = r.left - t.left;
      const dy = r.top - t.top;
      const line = t.right - r.left - edge.R;
      const d = B.notchPath(tw, th, { inset: line, notch: true, left: dx + edge.L, top: dy + edge.T, dx, dy });
      const nx = tw - B.NOTCH;
      const ny = th - B.NOTCH;
      const W = h.offsetWidth;
      const H = h.offsetHeight;
      return { d, room: dx + W > nx && dy + H > ny ? Math.round(dx + W - nx + B.GAP) : 0 };
    }
    // The head of a chat lies over its frame (lex-section.css, 05.12.2026: no strip of a head — the feed runs under the
    // corners): the frame is cut round each control of the head that is shown, so the control is pressed through it, and
    // round the exit button of the tile on the whole board. Each hole is where the control's glass is drawn (its ::before
    // when it has one), in the frame's pixels. over — how far the head reaches down into the frame (the chat keeps its
    // first message under it).
    // Read only, with the rest of the reads of sync.
    const px = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
    // What of a control is seen, in the window's pixels: its ground (an absolute ::before, as the pill's and the «‹»'s 32
    // in their zone of 44), else its own box; null — not seen (none, hidden, or faded out, unless `faded` is let be).
    function groundOf(c, faded) {
      const cs = getComputedStyle(c);
      if (cs.display === 'none' || cs.visibility === 'hidden' || (!faded && Number(cs.opacity) < 0.05)) return null;
      const q = c.getBoundingClientRect();
      if (q.width < 1 || q.height < 1) return null;
      const g = { x: q.left, y: q.top, w: q.width, h: q.height, rad: px(cs.borderTopLeftRadius) || 0 };
      const b = getComputedStyle(c, '::before');
      if (b && b.content && b.content !== 'none' && b.position === 'absolute') {
        const t = px(b.top); const l = px(b.left); const bw = px(b.width); const bh = px(b.height);
        if (t !== null && l !== null && bw > 0 && bh > 0) {
          const k = c.offsetWidth ? q.width / c.offsetWidth : 1;
          g.x += l * k; g.y += t * k; g.w = bw * k; g.h = bh * k;
          const br = String(b.borderTopLeftRadius);
          g.rad = (br.endsWith('%') ? (Math.min(bw, bh) * parseFloat(br)) / 100 : px(br) || 0) * k;
        }
      }
      return g;
    }
    // ── the soft shadow under each button of a corner (lex-section.css «a soft shadow under each button», В7.132) ──────
    // The tile draws each ground's shadow (0 2 8 --shadow) under the frame of a live chat, so the frame is masked by the
    // same shadows: an image as big as the frame, its alpha 1 less the shadow's (.45, blurred 4 = a blur 8 of a CSS
    // shadow, 2 lower) — the feed darkens round each button as the tile would under it. Written only when it changed.
    const n1 = (v) => Math.round(v * 10) / 10;
    function shadowMask(gs, W, H) {
      if (!gs.length) return '';
      const rects = gs.map((q) => `<rect x='${n1(q.x)}' y='${n1(q.y + 2)}' width='${n1(q.w)}' height='${n1(q.h)}' rx='${n1(q.r)}'/>`).join('');
      const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}'><defs><filter id='b' x='-50%' y='-50%' width='200%' height='200%'><feGaussianBlur stdDeviation='4'/></filter>`
        + `<mask id='m' maskUnits='userSpaceOnUse' x='0' y='0' width='${W}' height='${H}'><rect width='${W}' height='${H}' fill='white'/><g filter='url(#b)' fill='black' fill-opacity='.45'>${rects}</g></mask></defs>`
        + `<rect width='${W}' height='${H}' mask='url(#m)'/></svg>`;
      return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    }
    // A ground that casts a shade (box-shadow of the ground a control draws, its ::before or itself): its hole is masked
    // by its shadow (shadowMask). The head of a chat casts none since 08.12.2026 (В7.140); the button of the list of a
    // unit that is no unit of chats still does.
    function shades(c) {
      const b = getComputedStyle(c, '::before');
      if (b && b.content && b.content !== 'none' && b.position === 'absolute') return !!b.boxShadow && b.boxShadow !== 'none';
      const sh = getComputedStyle(c).boxShadow;
      return !!sh && sh !== 'none';
    }
    function holesOf(h, r, k, wrap) {
      const pane = h.parentElement;
      const head = pane && pane.classList.contains('lex-board-pane-chat') ? pane.querySelector(':scope > .lex-board-chat-head') : null;
      const out = { list: [], grounds: [], over: 0, head };
      if (!head) return out;
      const hr = head.getBoundingClientRect();
      if (hr.height > 0 && hr.bottom > r.top && hr.top <= r.top + 1) out.over = Math.round((hr.bottom - r.top) / k);
      // A tall chat has no panel either (15.12.2026, Gennady: «вот эта полоска наверху, её не должно быть нигде»): its head
      // is the low chat's — its controls on their own grounds over the feed, the frame cut round them.
      const cut = (c, bare) => {
        const g = groundOf(c);
        if (!g || g.x + g.w <= r.left || g.x >= r.right || g.y + g.h <= r.top || g.y >= r.bottom) return;
        const q = { x: (g.x - r.left) / k, y: (g.y - r.top) / k, w: g.w / k, h: g.h / k, r: Math.min(g.rad / k, g.w / k / 2, g.h / k / 2) };
        out.list.push(q);
        if (!bare && shades(c)) out.grounds.push(q);
      };
      for (const c of head.children) if (!c.matches('.lex-board-head-fill, .lex-today-title')) cut(c);
      // The empty place of a head is never cut (09.12.2026: the hole of the corner's head showed the tile's ground as a black
      // bar over the message under it): the grip over the frame (gripFor) takes the press there for the head.
      if (wrap) for (const x of wrap.querySelectorAll(':scope > .lex-board-exit, :scope > .lex-block-tools > *')) cut(x, true);
      // The button of the list of a unit stands at the unit's corner (wc-board-unit.js, В7.120; 07.12.2026), over the head
      // of its chat while the list is hidden: a hole of its glass, as a button of the head.
      if (wrap) for (const x of wrap.querySelectorAll('.lex-board-unit-root > .lex-unit-panel')) cut(x);
      // The holes are cut even-odd, where two holes over each other draw the chat again: grounds that meet or overlap
      // (the row of tabs and the clean view by it) are one hole, their box.
      const one = [];
      for (const q0 of out.list) {
        let q = { ...q0 };
        for (let i = one.length - 1; i >= 0; i -= 1) {
          const p = one[i];
          if (q.x > p.x + p.w + 0.5 || p.x > q.x + q.w + 0.5 || q.y > p.y + p.h + 0.5 || p.y > q.y + q.h + 0.5) continue;
          const X = Math.min(p.x, q.x); const Y = Math.min(p.y, q.y);
          q = { x: X, y: Y, w: Math.max(p.x + p.w, q.x + q.w) - X, h: Math.max(p.y + p.h, q.y + q.h) - Y, r: Math.min(p.r, q.r) };
          one.splice(i, 1);
          i = one.length;
        }
        one.push(q);
      }
      out.list = one.sort((a, b) => a.x - b.x);
      return out;
    }
    const n2 = (v) => Math.round(v * 100) / 100;
    // The inner edge of the place of a frame, in the frame's pixels (Gennady 05.12.2026 ~21:40: «лента чата находит
    // наверх… выходит за границы и идёт под people. Он должен внутри оставаться»): the frames stand on a layer over the
    // tiles, so a frame as big as its place drew its feed over the frame line of the tile (1, 2 when active) and past its
    // rounded corners once the head no longer kept the feed 52 lower. The box: the frame's own rectangle within the
    // scrolled board (clip), within the tile inside its line (2 at most), within its column inside the column's line (the
    // line between a list and its chat); a corner that is the tile's corner is rounded concentric with it (18 less 2).
    // Read only, with the rest of the reads of sync.
    const TILE_R = 18;
    function edgeOf(h, r, k, W, H, clip, wrap) {
      let L = clip.l;
      let T = clip.t;
      let R = W - clip.rt;
      let B = H - clip.b;
      const rad = { tl: 0, tr: 0, br: 0, bl: 0 };
      if (!wrap) return { L, T, R, B, rad };
      // the widest line a tile draws (Swap: 2; the active tile keeps 1 since 05.12.2026, its halo lies outside), so no
      // state of the frame is ever drawn over
      const line = Math.max(2, parseFloat(getComputedStyle(wrap, '::before').borderTopWidth) || 0);
      const t = wrap.getBoundingClientRect();
      const tile = { L: (t.left - r.left) / k + line, T: (t.top - r.top) / k + line, R: (t.right - r.left) / k - line, B: (t.bottom - r.top) / k - line };
      const col = h.closest('.lex-unit-col');
      if (col && wrap.contains(col)) {
        const q = col.getBoundingClientRect();
        const cs = getComputedStyle(col);
        L = Math.max(L, (q.left - r.left) / k + (parseFloat(cs.borderLeftWidth) || 0));
        R = Math.min(R, (q.right - r.left) / k - (parseFloat(cs.borderRightWidth) || 0));
      }
      L = Math.max(L, tile.L);
      T = Math.max(T, tile.T);
      R = Math.min(R, tile.R);
      B = Math.min(B, tile.B);
      const cr = Math.max(0, TILE_R - line);
      const at = (a, b) => Math.abs(a - b) < 0.5;
      rad.tl = at(L, tile.L) && at(T, tile.T) ? cr : 0;
      rad.tr = at(R, tile.R) && at(T, tile.T) ? cr : 0;
      rad.br = at(R, tile.R) && at(B, tile.B) ? cr : 0;
      rad.bl = at(L, tile.L) && at(B, tile.B) ? cr : 0;
      return { L, T, R, B, rad };
    }
    // The box of edgeOf as a path, its corners each its own radius.
    const edgePath = (e) => {
      const { L, T, R, B } = e;
      const { tl, tr, br, bl } = e.rad;
      const arc = (q, x, y) => (q ? `A${n2(q)} ${n2(q)} 0 0 1 ${n2(x)} ${n2(y)}` : '');
      return `M${n2(L + tl)} ${n2(T)}H${n2(R - tr)}${arc(tr, R, T + tr)}V${n2(B - br)}${arc(br, R - br, B)}H${n2(L + bl)}${arc(bl, L, B - bl)}V${n2(T + tl)}${arc(tl, L + tl, T)}Z`;
    };
    // A hole within the box of the frame's edge: the part of it inside, null when nothing is.
    function inBox(q, e) {
      const x = Math.max(q.x, e.L);
      const y = Math.max(q.y, e.T);
      const w = Math.min(q.x + q.w, e.R) - x;
      const h = Math.min(q.y + q.h, e.B) - y;
      if (w < 1 || h < 1) return null;
      return { x, y, w, h, r: Math.min(q.r || 0, w / 2, h / 2) };
    }
    // A rounded box as a part of a path (holes cut by evenodd).
    const boxPath = (b) => {
      const { x, y, w, h } = b;
      const r = b.r || 0;
      return `M${n2(x + r)} ${n2(y)}H${n2(x + w - r)}A${n2(r)} ${n2(r)} 0 0 1 ${n2(x + w)} ${n2(y + r)}V${n2(y + h - r)}A${n2(r)} ${n2(r)} 0 0 1 ${n2(x + w - r)} ${n2(y + h)}H${n2(x + r)}A${n2(r)} ${n2(r)} 0 0 1 ${n2(x)} ${n2(y + h - r)}V${n2(y + r)}A${n2(r)} ${n2(r)} 0 0 1 ${n2(x + r)} ${n2(y)}Z`;
    };
    // The head over the chat told to it: --lex-head-over (its first message comes under the head, wc-app.css; no shade
    // and no band at its top, 05.12.2026 and 15.12.2026); written only when it changed.
    function headIn(f, over) {
      let doc = null;
      try { doc = f.el.contentDocument; } catch (_) { return; }
      const de = doc && doc.documentElement;
      if (!de || (f.__headDoc === de && f.__headOver === over)) return;
      f.__headDoc = de;
      f.__headOver = over;
      if (over) de.style.setProperty('--lex-head-over', `${over}px`); else de.style.removeProperty('--lex-head-over');
    }
    // A frame that no place told its room yet (the one ready ahead; one that came up off the board) takes the room of the chat
    // seen last — most likely its own place: nothing in it moves when it is shown there (29.12.2026: its feed came 56 lower for
    // one frame). Its place tells it the exact one (sync).
    let lastRoom = { over: 0, notch: 0 };
    function guessRoom(f) {
      let de = null;
      try { de = f.el.contentDocument.documentElement; } catch (_) { return; }
      if (!de || f.__headDoc === de) return;
      headIn(f, lastRoom.over);
      notchIn(f, lastRoom.notch);
    }
    // The height of a frame sized while hidden (the corner of Lex folded), told to the chat in it at once: the chat writes
    // its --wc-vh in a frame of its own (wc-app.js watchKeyboard), and WebKit runs no frames in a hidden iframe for a
    // while — the window would rise with the old height and its field and feed jump in its first frames (07.12.2026,
    // board-lex in WebKit: 143). The same value the chat writes, so its own write changes nothing.
    function vhIn(f, H) {
      let doc = null;
      try { doc = f.el.contentDocument; } catch (_) { return; }
      const de = doc && doc.documentElement;
      const v = `${Math.round(H)}px`;
      if (!de || de.style.getPropertyValue('--wc-vh') === v) return;
      de.style.setProperty('--wc-vh', v);
    }
    // The room the notch takes at the bottom right of the frame, told to the chat in it (its field and its buttons keep out
    // of it: wc-app.css, --lex-notch-x); written only when it changed, or when the frame holds a new page.
    function notchIn(f, room) {
      let doc = null;
      try { doc = f.el.contentDocument; } catch (_) { return; }
      const de = doc && doc.documentElement;
      if (!de || (f.__notchDoc === de && f.__notch === room)) return;
      f.__notchDoc = de;
      f.__notch = room;
      if (room) de.style.setProperty('--lex-notch-x', `${room}px`); else de.style.removeProperty('--lex-notch-x');
    }
    // The grip of a frame (gripFor): over the top of the frame, its place, scale and cut the frame's; written only when changed.
    function gripOff(f) {
      const g = f.grip;
      f.head = null;
      if (g && g.style.visibility !== 'hidden') g.style.visibility = 'hidden';
    }
    function gripAt(f, head, w, tr, cp, float) {
      const g = f.grip;
      if (!g) return;
      if (!head) { gripOff(f); return; }
      f.head = head;
      const s = g.style;
      const h = `${GRIP}px`;
      if (s.width !== w) s.width = w;
      if (s.height !== h) s.height = h;
      if (s.transform !== tr) s.transform = tr;
      if (g.__cp !== cp) { g.__cp = cp; s.clipPath = cp; }
      if (g.classList.contains('is-float') !== float) g.classList.toggle('is-float', float);
      if (s.visibility !== 'visible') s.visibility = 'visible';
    }
    // ── The chat left stays until the one pressed is seen (29.12.2026) ── A chat pressed opens in a ready frame in ~50 ms: the
    // chat left went at once, and its place blinked empty for those frames. It stays as it was drawn — nothing of it is measured
    // or written: the page has the other chat to draw — in the very place that one takes, until that one is seen (reveal:
    // drawn, or WARM_SHOW_MS). It takes no press and no keys, and its visit is over (paintShown).
    const unseen = (f) => !f.el.classList.contains('is-ready');
    // Its place on the layer: the same as the one it was drawn at last (box); while the blocks glide — the one they glide to
    // (end): measured in the middle of a glide the two were never the same, and the place stood empty (the tester, 29.12.2026:
    // × and a chat pressed right after it, 33–200 ms).
    const sameBox = (a, b) => !!a && !!b && Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2 && Math.abs(a.W - b.W) < 2 && Math.abs(a.H - b.H) < 2;
    const endOf = (q, L) => ({ x: q.r.left - L.left + (q.way ? q.way.x : 0), y: q.r.top - L.top + (q.way ? q.way.y : 0), W: q.W, H: q.H + (q.way ? q.way.h : 0) });
    const samePlace = (f, q, L) => sameBox(f.end || f.box, endOf(q, L));
    // …or, of a screen of several chats left for a screen of one (webchat/wc-screens.js, 02.01.2027), a part of its place: each chat
    // left stays where it stood, whole (`still`), till the one that takes the place of them all is seen.
    const within = (f, q, L) => { const a = f.end || f.box; const b = endOf(q, L); return !!a && a.x > b.x - 2 && a.y > b.y - 2 && a.x + a.W < b.x + b.W + 2 && a.y + a.H < b.y + b.H + 2; };
    function stayers(rows, L) {
      const now = performance.now();
      const comes = rows.filter((q) => q.r && (q.newSize || (unseen(q.f) && ((q.f.warm && !q.f.ready) || q.f.lay) && now - q.f.askedAt < WARM_LATE_MS + 50)) && !q.f.host.querySelector(':scope > .lex-live-wait'));
      if (!comes.length) return;
      for (const q of rows) {
        if (q.r || !q.f.ready || unseen(q.f) || q.f.el.style.visibility !== 'visible') continue;
        // the one it stays for already, wherever its block goes meanwhile (a neighbour closed right after the press); else
        // the one that takes its very place
        const c = comes.find((x) => x.f === q.f.staysFor) || comes.find((x) => samePlace(q.f, x, L));
        if (c) { q.stays = true; q.to = c; continue; }
        const w = comes.length === 1 && within(q.f, comes[0], L) ? comes[0] : null;
        if (w) { q.stays = true; q.to = w; q.f.still = true; }
      }
    }
    // The chat left goes along with the place of the one it stays for: its corner there, cut by that block. Never laid out
    // anew (the page has the other chat to draw); nothing is written while the place stands.
    function stayAlong(f, c, L) {
      const x = Math.round(c.r.left - L.left);
      const y = Math.round(c.r.top - L.top);
      const b = f.box || { x: 0, y: 0, W: 0, H: 0 };
      if (Math.abs(x - b.x) < 2 && Math.abs(y - b.y) < 2 && Math.abs(c.W - b.W) < 2 && Math.abs(c.H - b.H) < 2 && !f.along) return;
      f.along = true;
      const s = f.el.style;
      const tr = `translate(${x}px, ${y}px)`;
      if (s.transform !== tr) s.transform = tr;
      const px = (v) => `${Math.max(0, Math.round(v))}px`;
      const cp = `inset(${px(c.clip.t)} ${px(b.W - (c.W - c.clip.rt))} ${px(b.H - (c.H - c.clip.b))} ${px(c.clip.l)} round 12px)`;
      if (f.__cp !== cp) { f.__cp = cp; s.clipPath = cp; }
    }
    function stay(f, on, forF) {
      f.stays = on;
      f.staysFor = on ? forF || null : null;
      if (!on) { f.along = false; f.still = false; }
      f.el.style.pointerEvents = on ? 'none' : '';
      if (on && document.activeElement === f.el) f.el.blur();
    }
    // The place of every frame, read first (all of them, one layout), then written.
    function sync() {
      const on = !!d.on();
      const g = inGesture();
      const moves = document.documentElement.classList.contains('lex-corner-moves');
      const L = layer.getBoundingClientRect();
      const rows = [];
      for (const f of frames.values()) {
        const h = f.host;
        let r = on && h && h.isConnected ? h.getBoundingClientRect() : null;
        // The corner of Lex folded into its button (lex-board.js moveLex, .is-folded): laid out, not seen — its frame hidden
        // at its size. Its head's room at the top of its feed too (headIn), and its height (vhIn), so nothing in it moves
        // when it rises.
        const fw = r && h.closest('.lex-block.is-folded');
        if (fw) {
          const ho = r.width >= 60 && r.height >= 60 ? holesOf(h, r, 1, fw) : null;
          rows.push(ho ? { f, r: null, W: h.offsetWidth, H: h.offsetHeight, over: ho.over } : { f, r: null });
          continue;
        }
        if (r && (r.width < 60 || r.height < 60)) r = null;
        // A block closed, fading out where it stood (lex-blocks.js leave): its live chat goes at once — fading under the
        // neighbour that glides into its room, two chats stood one over the other for 4–5 frames (the tester of the panel,
        // 19.12.2026: double bubbles, two «Today», two fields); the block's own ground and head fade alone.
        if (r && h.closest('.lex-block.is-leaving')) r = null;

        if (!r) { rows.push({ f, r: null }); continue; }
        // A tile in the hand is drawn a little larger (a scale): the frame keeps the size of its place and takes the scale,
        // so the chat is not laid out anew when the tile is taken and when it is let go.
        const wrap = h.closest('.lex-block');
        let W = h.offsetWidth || Math.round(r.width);
        let H = h.offsetHeight || Math.round(r.height);
        // In a glide (lex-blocks.js glideStart) a chat whose block moves or changes its size is laid out at once at the size
        // its block glides to and only moves, cut by the block: laid out anew in every frame it jumped from the narrow
        // layout to the wide one in one frame near the end (the main chat, 19.12.2026: the bubbles of Anna from the left
        // edge to the middle between 185 and 235 ms). A block that comes has its body pinned at its whole size already.
        const gliding = !!(wrap && !wrap.classList.contains('is-born') && wrap.parentElement && wrap.parentElement.classList.contains('is-gliding'));
        let way = null;   // how far its place still goes: { x, y, h }
        if (gliding) {
          // (the glide of the sidebar keeps its end boxes in data-glide-w/h until it plays, lex-blocks.js slidePlay)
          const tw = parseFloat(wrap.dataset.glideW || wrap.style.width); const th = parseFloat(wrap.dataset.glideH || wrap.style.height);
          // its width at the end at once: the layout of a chat changes at a width of its own (720, wc-app.css) — once, at
          // the start, not in the middle of the glide
          if (tw > 0 && th > 0) {
            way = { x: wrap.dataset.glideW ? 0 : parseFloat(wrap.style.left) - wrap.offsetLeft, y: wrap.dataset.glideW ? 0 : parseFloat(wrap.style.top) - wrap.offsetTop, h: th - wrap.offsetHeight };
            W = Math.max(60, Math.round(W + tw - wrap.offsetWidth));
            // (its height follows the block in every frame: the field rides its bottom edge — the frame's root is as tall as
            // the frame by CSS, wc-app.css html[data-lex-embed], not by a script a frame late)
          }
        }
        let k = gliding ? 1 : r.width / W;
        if (Math.abs(k - 1) < 0.005) k = 1;
        // (the blocks of a sliding place stand past its edge — lex-blocks.css .is-sliding — and their chats with them)
        const bx = h.closest('.lex-blocks');
        const c = (bx && !bx.classList.contains('is-sliding') ? bx : (h.closest('#wc-today') || layer)).getBoundingClientRect();
        const clip = { t: Math.max(0, c.top - r.top) / k, l: Math.max(0, c.left - r.left) / k, b: Math.max(0, r.bottom - c.bottom) / k, rt: Math.max(0, r.right - c.right) / k };
        // What the tile lays over its own chat from the left (the hidden list of a unit and its edge, wc-board-unit.js,
        // В7.120): a tile is a stacking context under the frames, so the frame gives that strip up — it stays live.
        if (wrap) {
          for (const cv of wrap.querySelectorAll('.lex-live-cover')) {
            const q = cv.getBoundingClientRect();
            if (q.width > 0 && q.left < r.left + r.width / 2 && q.right > r.left && q.bottom > r.top && q.top < r.bottom) clip.l = Math.max(clip.l, (q.right - r.left) / k);
          }
        }
        // In a glide a block that comes grows out of an edge with its content at its whole size (lex-blocks.js collapse,
        // pinBody): its chat is cut by the block's own edge, not only by the board's.
        if (wrap && (gliding || wrap.classList.contains('is-born'))) {
          const q = wrap.getBoundingClientRect();
          clip.t = Math.max(clip.t, (q.top - r.top) / k); clip.l = Math.max(clip.l, (q.left - r.left) / k);
          // (the frame is W × H from the host's corner, wider or taller than the host while its block grows: cut at the block)
          clip.b = Math.max(clip.b, (r.top + H * k - q.bottom) / k); clip.rt = Math.max(clip.rt, (r.left + W * k - q.right) / k);
        }
        if (clip.t + clip.b >= H || clip.l + clip.rt >= W) { rows.push({ f, r: null }); continue; }
        const full = fullOf(h, wrap, r, clip, k);
        const edge = full ? null : edgeOf(h, r, k, W, H, clip, wrap);
        // The window of Lex growing out of its button, or a new thing dissolving in it (lex-board.js growLex, swapLex): the
        // frame is in this layer, not in the window, so it takes the window's opacity here, frame by frame.
        let fade = null;
        // a block that came fades in with its chat (lex-blocks.css .is-born)
        if (wrap && (wrap.classList.contains('is-born') || (moves && wrap.classList.contains('is-float')))) {
          fade = 1;
          for (let e = h; e; e = e.parentElement) { fade *= Number(getComputedStyle(e).opacity) || 0; if (e === wrap) break; }
        }
        // A frame that stood, hidden till now, in a place of another size than it was laid out at.
        const st = f.el.style;
        const newSize = f.ready && st.visibility !== 'visible' && !!st.width && (st.width !== `${W}px` || st.height !== `${H}px`);
        rows.push({ f, r, W, H, k, clip, wrap, full, edge, fade, newSize, way, notch: full ? null : notchOf(h, wrap, r, edge, k), holes: holesOf(h, r, k, wrap) });
      }
      stayers(rows, L);
      for (const { f, r, W, H, k, clip, wrap, full, edge, fade, notch, holes, over, stays, to, newSize, way } of rows) {
        const s = f.el.style;
        if (f.stays !== !!stays || (stays && f.staysFor !== to.f)) stay(f, !!stays, to && to.f);
        if (stays) { if (!f.still) stayAlong(f, to, L); gripOff(f); paintShown(f, false); continue; }
        // Only a frame that is seen fades with its block: one whose page is still on its way stays unseen (wc-app.css, 0 without
        // .is-ready) — written on it, the fade of a new block drew the empty page over the copy for 0.2 s (29.12.2026,
        // check-motion standin-narrow). It takes the fade of the moment when it is seen (reveal).
        f.fade = fade == null || fade >= 0.999 ? '' : String(Math.round(fade * 1000) / 1000);
        const op = f.el.classList.contains('is-ready') ? f.fade : '';
        if (s.opacity !== op) s.opacity = op;
        if (!r) {
          if (s.visibility !== 'hidden') s.visibility = 'hidden';
          gripOff(f);
          if (W && H) { const w0 = `${W}px`; const h0 = `${H}px`; if (s.width !== w0) s.width = w0; if (s.height !== h0) s.height = h0; vhIn(f, H); }
          if (over != null) headIn(f, over);
          paintShown(f, false);
          continue;
        }
        const w = `${W}px`;
        const ht = `${H}px`;
        const x = r.left - L.left;
        const y = r.top - L.top;
        const tr = k === 1 ? `translate(${Math.round(x)}px, ${Math.round(y)}px)` : `translate(${x}px, ${y}px) scale(${k})`;
        // The chat in it writes its height only at the resize of its window, a frame or two later — its field stood in the middle
        // of the place meanwhile (511 px, 19.12.2026): it is told it at once, and it is seen when it stands still (whenStill).
        // (one whose chat is not drawn yet draws it at that height: nothing to wait for)
        if (newSize || (f.warm && !f.ready && s.width && (s.width !== w || s.height !== ht))) vhIn(f, H);
        if (newSize) {
          f.lay = true;
          f.askedAt = performance.now();
          f.el.classList.remove('is-ready', 'is-up');
          f.el.style.pointerEvents = 'none';
          // (its still copy stands: it goes in the step the frame is seen, once this layout stands — wc-board-chat.js waitGone)
          if (f.host.querySelector(':scope > .lex-live-wait')) whenStill(f, () => { f.lay = false; }); else reveal(f);
        }
        if (f.carries && !samePlace(f, { r, W, H, way }, L)) { f.carries = false; f.el.classList.remove('is-ready', 'is-up'); }
        if (s.width !== w) s.width = w;
        if (s.height !== ht) s.height = ht;
        if (s.transform !== tr) s.transform = tr;
        // The frame is cut to the inner edge of its place always (edgeOf), and round the controls of the head (holes).
        const outer = full ? full.d : notch ? notch.d : edgePath(edge);
        // A hole is cut only where the frame is: cut even-odd, a hole outside its edge would be a piece of the frame drawn
        // there (06.12.2026: the list of a unit over the chat gives the frame's left up — the hole under the button of the
        // list stood outside, the frame came back over the button, the mouse left it and the list blinked).
        const box = full ? { L: clip.l, T: clip.t, R: W - clip.rt, B: H - clip.b } : edge;
        const cuts = holes.list.map((q) => inBox(q, box)).filter(Boolean);
        const cp = cuts.length ? `path(evenodd, '${outer}${cuts.map(boxPath).join('')}')` : full ? full.clip : `path('${outer}')`;
        // Compared with what was written, not read back (a browser says a path() its own way: it would be written each time).
        if (f.__cp !== cp) { f.__cp = cp; s.clipPath = cp; }
        // The shadows of its head's buttons over the feed (В7.132): the frame darkens round each ground.
        const mk = shadowMask(holes.grounds.filter((q) => inBox(q, box)), W, H);
        if (f.__mk !== mk) {
          f.__mk = mk;
          s.maskImage = mk;
          s.webkitMaskImage = mk;
          s.maskRepeat = mk ? 'no-repeat' : '';
          s.webkitMaskRepeat = mk ? 'no-repeat' : '';
        }
        notchIn(f, full ? full.room : notch ? notch.room : 0);
        // The window of the corner always has its head: the room measured while it stood folded at its size stays when a
        // measure of the moment finds none, so its feed does not move when it rises.
        const fl = !!(wrap && wrap.classList.contains('is-float'));
        headIn(f, holes.over || (fl && f.__headOver) || 0);
        if (s.visibility !== 'visible') s.visibility = 'visible';
        f.box = { x, y, W, H };
        f.end = way ? { x: x + way.x, y: y + way.y, W, H: H + way.h } : null;
        if (f.ready && !fl) lastRoom = { over: f.__headOver || 0, notch: f.__notch || 0 };
        gripAt(f, holes.over ? holes.head : null, w, tr, cp, !!(wrap && wrap.classList.contains('is-float')));
        // The marks of the tile under it (a message carried onto it, a tile merged into it) are drawn on the frame too.
        f.el.classList.toggle('is-drop', !!(wrap && wrap.classList.contains('is-drop')));
        f.el.classList.toggle('is-merge', !!(wrap && wrap.classList.contains('is-merge')));
        // The screen 4 × 2: a tile of the same size under the one carried (they change places), the place of the tile in the
        // hand (pale), a tile just landed (its frame lights) — on the chat over it too.
        f.el.classList.toggle('is-swap', !!(wrap && wrap.classList.contains('is-swap')));
        f.el.classList.toggle('is-lifting', !!(wrap && wrap.classList.contains('is-lifting')));
        f.el.classList.toggle('is-landed', !!(wrap && wrap.classList.contains('is-landed')));
        f.el.classList.toggle('is-focused', focused === f.slot);
        // The corner of Lex raised as a window over the tile on the whole board (lex-board.js raiseLex): its frame over it.
        f.el.classList.toggle('is-float', !!(wrap && wrap.classList.contains('is-float')));
        // A chat that came on the screen in a gesture (a pulled row, a drop not made yet, a board scrolled by the hand) is
        // read once it stands on the board, not before.
        if (!g || f.shown) paintShown(f, true);
        f.at = Date.now();
      }
      // The window of Lex raised: seen now, its frame waits for nothing.
      for (const { f, r } of rows) if (r && f.later) { f.later = false; if (f.queued) pump(); }
      terms();
      wakes();
    }

    // ── the sleep ────────────────────────────────────────────────────────────────────────────────────────────────
    // What keeps the chat of a frame awake: '' | 'now' | 'stay' (see THE SLEEP above).
    function keepsAwake(f) {
      if (f.release || f.wantFocus) return 'now';
      const lock = topOf(global).__lexMic;
      if (lock && lock.owner && lock.owner === winOf(f)) return 'now';
      const app = appOf(f);
      if (!f.ready || !app || typeof app.embedKeeps !== 'function') return '';
      try { return app.embedKeeps({ held: f.held }); } catch (_) { return 'stay'; }
    }
    function sleep() {
      sleepTimer = 0;
      sleepAt = 0;
      sync();
      if (inGesture()) return;   // the end of the gesture is a sync: it comes back here
      const now = Date.now();
      for (const f of [...frames.values()]) {
        if (!f.awayAt || f.kept === 'stay' || now - f.awayAt < SLEEP_MS) continue;
        f.kept = keepsAwake(f);
        if (f.kept === 'now') f.awayAt = now;
        if (f.kept) continue;
        // …and its frame, its app up, is the one ready ahead when there is none.
        if (!spare && !noSpare() && f.ready && !f.held && appOf(f)) { leaveSlot(f); spare = f; f.at = now; dress(f); continue; }
        drop(f.slot);
        slept.set(f.slot, { id: idOf(f.ref), asked: false });
        if (d.slept) d.slept(f.ref);
      }
      terms();
    }
    // Who is away and since when; the one timer — on the nearest term.
    function terms() {
      const now = Date.now();
      if (!spare && !spareTimer && document.visibilityState !== 'hidden' && d.on()) spareSoon();
      let next = 0;
      for (const f of frames.values()) {
        if (f.shown || stands(f)) { f.awayAt = 0; f.kept = ''; continue; }
        if (!f.awayAt) f.awayAt = now;
        if (f.kept !== 'stay' && (!next || f.awayAt + SLEEP_MS < next)) next = f.awayAt + SLEEP_MS;
      }
      if (inGesture()) next = 0;
      if (next === sleepAt) return;
      clearTimeout(sleepTimer);
      sleepAt = next;
      sleepTimer = next ? setTimeout(sleep, Math.max(0, next - now)) : 0;
    }
    // The tile of a chat asleep is on the board again: the board draws it, once a return.
    function wakes() {
      if (!slept.size || !d.wake || !d.on()) return;
      let ask = false;
      for (const [slot, z] of slept) {
        const on = !!(d.stands && d.stands(slot));
        if (on && !z.asked) ask = true;
        z.asked = on;
      }
      // Not inside the drawing of the board that asked for this sync.
      if (ask) setTimeout(() => { if ([...slept.values()].some((z) => z.asked)) d.wake(); }, 0);
    }

    return {
      layer,
      show,
      ahead,
      tell,
      find,
      light,
      drop,
      sync: kick,
      frameOf: (slot) => frames.get(slot) || null,
      // The still copy of the chat of a slot is gone: the board says it in the same step, the frame is seen from now.
      uncover: (slot) => { const f = frames.get(slot); if (f) uncover(f); },
      // A frame that stood before, off the screen now, and a still copy drawn meanwhile in its place: it waits for the same
      // step — else the board's next placing shows it over the copy. One on the screen stays seen.
      cover(slot) {
        const f = frames.get(slot);
        if (!f || !f.ready || f.el.style.visibility === 'visible' || !f.el.classList.contains('is-ready')) return;
        f.el.classList.remove('is-ready', 'is-up');
        uncover(f);
      },
      // What the frame over a host is told of the head over it and of the notch (headIn, notchIn), measured as sync does:
      // { over, notch } — the still copy of its chat under it stands with the same (wc-board-chat.js copyIn); null —
      // the host is not laid out.
      roomOf(h) {
        const r = h && h.isConnected ? h.getBoundingClientRect() : null;
        if (!r || r.width < 60 || r.height < 60) return null;
        const W = h.offsetWidth || Math.round(r.width);
        const H = h.offsetHeight || Math.round(r.height);
        let k = r.width / W;
        if (Math.abs(k - 1) < 0.005) k = 1;
        const wrap = h.closest('.lex-block');
        const c = (h.closest('.lex-blocks') || h.closest('#wc-today') || layer).getBoundingClientRect();
        const clip = { t: Math.max(0, c.top - r.top) / k, l: Math.max(0, c.left - r.left) / k, b: Math.max(0, r.bottom - c.bottom) / k, rt: Math.max(0, r.right - c.right) / k };
        const holes = holesOf(h, r, k, wrap);
        let notch = 0;
        try {
          const full = fullOf(h, wrap, r, clip, k);
          const edge = full ? null : edgeOf(h, r, k, W, H, clip, wrap);
          const nt = full ? null : notchOf(h, wrap, r, edge, k);
          notch = full ? full.room : nt ? nt.room : 0;
        } catch (_) { notch = 0; }
        return { over: holes.over || 0, notch: notch || 0 };
      },
      each: (fn) => { for (const f of [...frames.values()]) fn(f); },
      appOf,
      // The name of the chat of people in a frame, as in the list ({ key, name }); null — none.
      chatNameOf: (f) => { try { return winOf(f).WcThread.profiChatName(); } catch (_) { return null; } },
      // Something is put together or going on in a frame (words, a file, a recording, a stream): the page waits for it.
      busy: () => [...frames.values()].some(busyOf),
      // A reload of the page now would lose something of a frame: a recording, a file, a message not sent (embedLoses).
      loses: () => [...frames.values()].some((f) => { const app = f.held ? null : appOf(f); try { return !!(app && typeof app.embedLoses === 'function' && app.embedLoses()); } catch (_) { return false; } }),
      // The chat of the tile in use: the frame pressed last while it is on the screen.
      focusedKey() {
        const f = focused ? frames.get(focused) : null;
        return f && f.shown && !f.held && f.key ? f.key : null;
      },
      focusedSlot: () => focused,
      slots: () => [...frames.keys()],
    };
  }

  global.LexBoardLive = { create, embedded, guardMicrophone };
})(typeof window !== 'undefined' ? window : globalThis);
