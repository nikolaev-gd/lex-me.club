// webchat/wc-find.js — the search in a chat of people (the canvas «Служебное ленты», Gennady 29.11.2026).
//
// The magnifier in the head of a chat of a person, a group or an order opens a line of search over the whole head:
// the field, «1 of 3», «older» and «newer», and the cross (Esc). Every place the words stand in a message is lit
// yellow (the CSS Custom Highlight API: the messages are not touched — no node is cut, nothing of the menu, the
// selection or the words of a message changes); the found message the search stands on is brought to the middle of
// the screen and lit by the jump of the chat to a message (WcThread.showTurn — one jump for the quote, the search and
// «@»). Not found in what is loaded — the earlier pages of the chat are read, one by one, until it is found or the
// history ends; «older» past the oldest found reads on the same way.
//
//   WcFind.init()                 the button and the line (index.html: #wc-find-open, #wc-find)
//   WcFind.setAvailable(on)       the open chat is a chat of people (wc-app.js paintProfiBar); off — the line closes
//   WcFind.close()
//   WcFind.mark(m)                the words of a search outside the chat (lex-search.js) lit in it: m — { uid, words: { tokens,
//                                 forms } }, the message found brighter; null — off. The search in the chat goes before it.
(function (global) {
  'use strict';

  const MIN = 2;            // a search starts with two letters
  const PAGES = 40;         // at most this many earlier pages read for one search
  let btn = null, bar = null, input = null, count = null, older = null, newer = null, shut = null;
  let on = false;
  let available = false;
  let query = '';
  let hits = [];            // newest first: { uid, turn, ranges }
  let at = 0;
  let seq = 0;
  let watch = null;
  let again = null;
  let marked = null;        // { uid, words } — lit for a search outside the chat (mark)
  let markWatch = null;
  let markAgain = 0;

  const highlights = () => (global.CSS && CSS.highlights && typeof global.Highlight === 'function' ? CSS.highlights : null);

  // The words of the messages of the open chat, newest first: the text of every bubble of a message with its uid.
  function collect(q) {
    const turns = document.getElementById('wc-turns');
    if (!turns || q.length < MIN) return [];
    const low = q.toLocaleLowerCase();
    const out = [];
    for (const turn of turns.querySelectorAll(':scope > [data-uid]')) {
      if (turn.hidden) continue;
      const ranges = [];
      for (const box of turn.querySelectorAll('.lex-bubble-text')) {
        const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const text = (n.nodeValue || '').toLocaleLowerCase();
          let i = text.indexOf(low);
          while (i >= 0) {
            const r = document.createRange();
            r.setStart(n, i);
            r.setEnd(n, i + low.length);
            ranges.push(r);
            i = text.indexOf(low, i + low.length);
          }
        }
      }
      if (ranges.length) out.push({ uid: turn.dataset.uid, turn, ranges });
    }
    return out.reverse();
  }

  function paintLight() {
    const H = highlights();
    if (!H) return;
    H.delete('lex-find');
    H.delete('lex-find-now');
    if (!on && marked) { paintMarked(H); return; }
    if (!on || !hits.length) return;
    const all = [];
    hits.forEach((h, i) => { if (i !== at) all.push(...h.ranges); });
    if (all.length) H.set('lex-find', new Highlight(...all));
    if (hits[at]) H.set('lex-find-now', new Highlight(...hits[at].ranges));
  }

  // A word of a message answers when it begins with a word of the query, or is a form of one the server found; the text of
  // a voice message counts too.
  function paintMarked(H) {
    const turns = document.getElementById('wc-turns');
    const M = global.LexNameMatch;
    if (!turns || !M) return;
    const tokens = marked.words.tokens || [];
    const forms = new Set(marked.words.forms || []);
    const now = [];
    const rest = [];
    for (const turn of turns.querySelectorAll(':scope > [data-uid]')) {
      if (turn.hidden) continue;
      for (const b of turn.querySelectorAll('.lex-bubble-text, .lex-voice-text, .wc-bubble')) {
        if (b.parentElement.closest('.lex-bubble-text, .wc-bubble')) continue;
        const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          for (const x of M.words(n.nodeValue || '')) {
            const w = M.fold(x.w);
            if (!forms.has(w) && !tokens.some((t) => w.startsWith(t))) continue;
            const r = document.createRange();
            r.setStart(n, x.i);
            r.setEnd(n, x.i + x.w.length);
            (turn.dataset.uid === marked.uid ? now : rest).push(r);
          }
        }
      }
    }
    if (rest.length) H.set('lex-find', new Highlight(...rest));
    if (now.length) H.set('lex-find-now', new Highlight(...now));
  }

  function paintBar() {
    if (!bar) return;
    const n = hits.length;
    count.textContent = query.length < MIN ? '' : n ? `${at + 1} of ${n}` : 'No results';
    older.disabled = !(n && (at < n - 1 || (global.WcThread && WcThread.hasEarlier && WcThread.hasEarlier())));
    newer.disabled = !(n && at > 0);
  }

  function show() {
    const h = hits[at];
    paintLight();
    paintBar();
    if (h && global.WcThread && WcThread.showTurn) WcThread.showTurn(h.uid);
  }

  // An earlier page puts the reader back where he stood after its layout (keepPlace, a frame later): the jump to the
  // found message waits for that, or the put-back undoes it.
  const settled = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  // Read the earlier pages until the words are found (or `more` pages more), keeping the message the search stands on.
  async function readOn(mine, want) {
    for (let p = 0; p < PAGES; p++) {
      if (mine !== seq || !global.WcThread || !WcThread.hasEarlier || !WcThread.hasEarlier()) return false;
      count.textContent = 'Searching…';
      const got = await WcThread.loadEarlier().catch(() => false);
      if (mine !== seq) return false;
      const next = collect(query);
      if (next.length > want) { hits = next; await settled(); return true; }
      if (!got) return false;
    }
    return false;
  }

  async function run(text) {
    const mine = ++seq;
    query = String(text || '').trim();
    hits = collect(query);
    at = 0;
    if (!hits.length && query.length >= MIN) await readOn(mine, 0);
    if (mine !== seq) return;
    show();
  }

  async function step(dir) {
    if (!hits.length) return;
    const mine = ++seq;
    if (dir > 0 && at >= hits.length - 1) {
      const uid = hits[at].uid;
      if (!(await readOn(mine, hits.length)) || mine !== seq) { paintBar(); return; }
      const i = hits.findIndex((h) => h.uid === uid);
      at = i >= 0 ? i : at;
    }
    const i = at + dir;
    if (i < 0 || i >= hits.length) return;
    at = i;
    show();
  }

  // The chat was drawn again (a signal, an earlier page): the found places are found again, on the same message.
  function refind() {
    clearTimeout(again);
    again = setTimeout(() => {
      if (!on || query.length < MIN) return;
      const uid = hits[at] && hits[at].uid;
      hits = collect(query);
      const i = hits.findIndex((h) => h.uid === uid);
      at = i >= 0 ? i : 0;
      paintLight();
      paintBar();
    }, 60);
  }

  function open() {
    if (!available || !bar) return;
    on = true;
    bar.hidden = false;
    document.querySelector('.wc-topbar') && document.querySelector('.wc-topbar').classList.add('is-finding');
    input.value = query;
    input.focus();
    input.select();
    const turns = document.getElementById('wc-turns');
    if (turns && typeof MutationObserver === 'function') {
      watch = new MutationObserver(refind);
      watch.observe(turns, { childList: true, subtree: true });
    }
    if (query) run(query); else paintBar();
  }

  function close() {
    if (!on) return;
    on = false;
    seq++;
    hits = [];
    query = '';
    if (watch) { watch.disconnect(); watch = null; }
    if (bar) bar.hidden = true;
    const top = document.querySelector('.wc-topbar');
    if (top) top.classList.remove('is-finding');
    paintLight();
    if (btn && available) btn.focus({ preventScroll: true });
  }

  const WcFind = {
    init() {
      btn = document.getElementById('wc-find-open');
      bar = document.getElementById('wc-find');
      if (!btn || !bar) return;
      input = bar.querySelector('.wc-find-input');
      count = bar.querySelector('.wc-find-count');
      older = bar.querySelector('.wc-find-older');
      newer = bar.querySelector('.wc-find-newer');
      shut = bar.querySelector('.wc-find-close');
      btn.addEventListener('click', open);
      input.addEventListener('input', () => run(input.value));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      });
      // Esc closes the line from its buttons too, and when the focus fell to the page (a button that went disabled).
      document.addEventListener('keydown', (e) => {
        if (!on || e.key !== 'Escape' || e.target === input) return;
        const t = e.target;
        if (!(t === document.body || t === document.documentElement || bar.contains(t))) return;
        e.preventDefault(); e.stopPropagation(); close();
      }, true);
      older.addEventListener('click', () => step(1));
      newer.addEventListener('click', () => step(-1));
      shut.addEventListener('click', close);
      btn.hidden = true;
    },
    setAvailable(yes) {
      available = !!yes;
      if (btn) btn.hidden = !available;
      if (!available) close();
    },
    open,
    close,
    mark(m) {
      marked = m && m.uid && m.words ? { uid: String(m.uid), words: m.words } : null;
      if (markWatch) { markWatch.disconnect(); markWatch = null; }
      const turns = document.getElementById('wc-turns');
      if (marked && turns && typeof MutationObserver === 'function') {
        markWatch = new MutationObserver(() => { clearTimeout(markAgain); markAgain = setTimeout(paintLight, 60); });
        markWatch.observe(turns, { childList: true, subtree: true, characterData: true });
      }
      paintLight();
    },
    isOpen: () => on,
    // The search fits the chat open (a chat of people): the magnifier of a tile asks it (wc-board-chat.js).
    isAvailable: () => available,
  };

  global.WcFind = WcFind;
})(typeof self !== 'undefined' ? self : globalThis);
