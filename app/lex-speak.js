// lex-speak.js — «Listen» under an answer of Lex: the answer read aloud by the server's voice
// (supabase/functions/speech) while its words light up as they are read (ios/Lex/STANDARD.md В7.78).
// One code for every browser window that draws the row under an answer (lex-answer-row.js); the
// page lex-me.club/app and the Mac app that shows it configure it in webchat/wc-thread.js.
//
// What a press does. The words of the answer are taken from what is on the screen (the bubble the
// Markdown drew), not from the raw text: what is read and what lights up is one list by construction.
// Code blocks, citation numbers, hidden spoilers, buttons and bare addresses are not read. The words
// are cut into sentences, the sentences packed into pieces (the first one short, so the sound starts
// at once), and the pieces go to the server one after another; the next piece is ordered only when
// less than LEAD_S seconds of sound are left to play — the server bills what was ordered even when
// the person stops, so nothing is ordered far ahead.
//
// The sound is raw PCM, 16-bit LE mono at the rate of the header X-Lex-Sample-Rate (24 kHz), played by
// Web Audio buffer by buffer as it streams in. The server gives no timings of words: the word that is
// read is estimated from the place in the sound, inside each piece in proportion to the characters of
// its words (the length of a piece is known exactly once its sound has all come).
//
// The words are lit without touching the answer: the CSS Custom Highlight API paints ranges over the
// text nodes as they are. Where it is missing the words are wrapped in spans for the reading and
// unwrapped after it. Pause, stop and the end give the text its full colour back.
//
// One answer reads at a time: a press on another answer stops the first one.
//
//   LexSpeak.configure({ auth, meta, request, notify, bodyOf, buttonOf, highlight })
//   LexSpeak.press(turn)   the button of the row: start, pause, go on
//   LexSpeak.toggle(turn)  for a menu: start, or stop if this answer is being read
//   LexSpeak.stop()        silence now
//   LexSpeak.stateOf(turn) 'idle' | 'loading' | 'playing' | 'paused'
(function (global) {
  'use strict';

  if (global.LexSpeak) return;

  const SAMPLE_RATE = 24000;
  /** The first piece: a sentence, so the first sound comes quickly. */
  const FIRST_MAX = 160;
  /** Later pieces: whole sentences up to this many characters. */
  const PIECE_MAX = 320;
  /** A sentence longer than this is cut at a word (the server reads at most 1200, SPEECH_MAX_CHARS). */
  const SENTENCE_MAX = 600;
  /** Order the next piece when less sound than this is left to play. */
  const LEAD_S = 8;
  /** Characters a second before the first piece has told the real pace of the voice. */
  const CPS = 14;
  const TICK_MS = 80;
  /** A buffer is scheduled once a tenth of a second has come: small to start at once, big enough not to stutter. */
  const STEP_S = 0.1;

  // ── Pure: words, sentences, pieces, the place in the sound ────────────────────────────────────

  const URL_RE = /^(?:https?:\/\/|www\.)\S+$/i;
  // A word that is only the marks of Markdown or emoji says nothing aloud (the server drops them too,
  // _shared/speech.ts spokenText).
  const MARKS_RE = /^[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}‍️*_~#|`>•]+$/u;
  const ENDS_SENTENCE_RE = /[.!?…]["'»”“)\]*_]*$/;
  const ENDS_PAUSE_RE = /[.!?…:;,]["'»”“)\]*_]*$/;
  const SOFT_BREAK_RE = /[,;:—–]$/;

  function isSpoken(text) {
    return !!text && !URL_RE.test(text) && !MARKS_RE.test(text);
  }

  /** Words of a plain text: a line break starts a new block (a paragraph, an item of a list). */
  function wordsOfText(text) {
    const out = [];
    let brk = false;
    for (const line of String(text == null ? '' : text).split(/\n+/)) {
      for (const m of line.matchAll(/\S+/g)) {
        if (!isSpoken(m[0])) continue;
        out.push({ text: m[0], brk: brk && out.length > 0 });
        brk = false;
      }
      brk = true;
    }
    return out;
  }

  /** The weight of a word in a piece: its characters and the space after it. */
  const weightOf = (w) => [...w.text].length + 1;

  /** Sentences as [from, to) of word indexes: a sentence ends at its mark or where a new block starts. */
  function sentencesOf(words) {
    const out = [];
    let from = 0;
    for (let i = 0; i < words.length; i++) {
      const next = words[i + 1];
      if (i + 1 === words.length || ENDS_SENTENCE_RE.test(words[i].text) || (next && next.brk)) {
        out.push([from, i + 1]);
        from = i + 1;
      }
    }
    // A sentence too long for one request is cut at a word, after a comma where there is one.
    const cut = [];
    for (const [a, b] of out) {
      let start = a;
      let chars = 0;
      let soft = -1;
      for (let i = a; i < b; i++) {
        chars += weightOf(words[i]);
        if (SOFT_BREAK_RE.test(words[i].text)) soft = i;
        if (chars > SENTENCE_MAX && i > start) {
          const end = soft > start ? soft + 1 : i;
          cut.push([start, end]);
          start = end;
          soft = -1;
          chars = 0;
          for (let k = start; k <= i; k++) chars += weightOf(words[k]);
        }
      }
      if (start < b) cut.push([start, b]);
    }
    return cut;
  }

  /** Pieces for the server: { from, to, chars } — the first one short, the rest whole sentences up to PIECE_MAX. */
  function piecesOf(words) {
    const out = [];
    let cur = null;
    for (const [a, b] of sentencesOf(words)) {
      let chars = 0;
      for (let i = a; i < b; i++) chars += weightOf(words[i]);
      const max = out.length ? PIECE_MAX : FIRST_MAX;
      if (cur && cur.chars + chars <= max && !(out.length === 0 && cur.chars >= 40)) {
        cur.to = b;
        cur.chars += chars;
        continue;
      }
      if (cur) out.push(cur);
      cur = { from: a, to: b, chars };
    }
    if (cur) out.push(cur);
    return out;
  }

  /** What one piece says: its words, a full stop where a block ends without one (a heading, an item). */
  function pieceText(words, piece) {
    let s = '';
    for (let i = piece.from; i < piece.to; i++) {
      const w = words[i];
      if (s) {
        if (w.brk && !ENDS_PAUSE_RE.test(s)) s += '.';
        s += ' ';
      }
      s += w.text;
    }
    return s;
  }

  /** The pace of the voice: characters a second over the pieces whose sound has all come. */
  function paceOf(pieces) {
    let chars = 0;
    let secs = 0;
    for (const p of pieces) if (p.done && p.got > 0) { chars += p.chars; secs += p.got; }
    return secs >= 1 ? chars / secs : CPS;
  }

  /** The length of a piece in seconds: exact when its sound has all come, estimated before. */
  function lengthOf(p, cps) {
    if (p.done) return p.got || 0;
    return Math.max(p.got || 0, p.chars / (cps || CPS));
  }

  function totalOf(pieces) {
    const cps = paceOf(pieces);
    let t = 0;
    for (const p of pieces) t += lengthOf(p, cps);
    return t;
  }

  /**
   * The word being read at `t` seconds of sound: inside its piece, in proportion to the characters.
   * -1 before the first word; words.length past the last.
   */
  function wordAt(words, pieces, t) {
    if (!pieces.length || t < 0) return -1;
    const cps = paceOf(pieces);
    let start = 0;
    for (const p of pieces) {
      const len = lengthOf(p, cps);
      if (t < start + len) {
        const frac = len > 0 ? (t - start) / len : 0;
        const goal = frac * p.chars;
        let acc = 0;
        for (let i = p.from; i < p.to; i++) {
          acc += weightOf(words[i]);
          if (acc > goal) return i;
        }
        return p.to - 1;
      }
      start += len;
    }
    return words.length;
  }

  /** «0:04» */
  function clock(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  /** What the person reads when the voice did not come, by the status of the server (0 — no answer at all). */
  function errorText(status, body) {
    const b = body && typeof body === 'object' ? body : {};
    if (status === 402) {
      const G = global.LexBillingGate;
      const info = { needed: b.needed_usd, available: b.available_usd, missing: b.missing_usd };
      return G && typeof G.message === 'function' ? G.message(info) : 'Please top up your balance';
    }
    if (status === 0) return 'No connection — the answer was not read aloud.';
    if (status === 401) return 'Sign in again to listen.';
    if (status === 403) return 'Listening is not available for this account.';
    if (status === 400) return 'There is nothing to read aloud in this answer.';
    if (status === 429) return 'The voice is busy — try again in a moment.';
    return 'The voice did not answer. Try again.';
  }

  // ── The words on the screen ───────────────────────────────────────────────────────────────────

  const SKIP_SEL = 'pre, .lex-md-code, .lex-md-cite, .lex-md-spoiler, button, svg, script, style, img, '
    + '[data-lex-skip], [aria-hidden="true"], .lex-speak-skip';
  const BLOCK_SEL = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, dt, dd, div, ul, ol, table';

  /** Words of a drawn answer, each with the ranges of its text: { text, brk, ranges }. */
  function collectWords(body) {
    const doc = body.ownerDocument;
    const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        const p = n.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        const skip = p.closest(SKIP_SEL);
        return skip && body.contains(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      },
    });
    const raw = [];
    let lastBlock = null;
    let pendingBrk = false;
    let tight = false;   // the text before ended inside a word («**bold**ed» is one word)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const data = n.data;
      if (!data) continue;
      const blk = n.parentElement.closest(BLOCK_SEL);
      const block = blk && body.contains(blk) ? blk : body;
      if (block !== lastBlock) {
        if (lastBlock !== null) { pendingBrk = true; tight = false; }
        lastBlock = block;
      }
      let first = true;
      for (const m of data.matchAll(/\S+/g)) {
        const r = doc.createRange();
        r.setStart(n, m.index);
        r.setEnd(n, m.index + m[0].length);
        const last = raw[raw.length - 1];
        if (first && m.index === 0 && tight && last) {
          last.text += m[0];
          last.ranges.push(r);
        } else {
          raw.push({ text: m[0], brk: pendingBrk, ranges: [r] });
          pendingBrk = false;
        }
        first = false;
      }
      if (/\S/.test(data)) tight = !/\s$/.test(data);
      else tight = false;
    }
    // Addresses and bare marks are not read and not lit; a block that starts with one passes its start on.
    const out = [];
    let carry = false;
    for (const w of raw) {
      if (!isSpoken(w.text)) { carry = carry || w.brk; continue; }
      if (carry) { w.brk = out.length > 0; carry = false; }
      if (!out.length) w.brk = false;
      out.push(w);
    }
    return out;
  }

  // ── Lighting the words ────────────────────────────────────────────────────────────────────────

  const HL_AHEAD = 'lex-speak-ahead';
  const HL_SAID = 'lex-speak-said';
  const HL_CUR = 'lex-speak-cur';

  function canHighlight() {
    return typeof CSS !== 'undefined' && CSS && CSS.highlights && typeof global.Highlight === 'function';
  }

  /** Paints the progress over the words. mode 'highlight' (nothing in the answer changes) or 'spans'. */
  function makeLight(body, words, mode) {
    let lit = 0;        // words already said
    let cur = -1;
    let shown = false;
    let wrapped = false;
    let hl = null;

    function wrap() {
      // Backwards: wrapping a range splits its text node, the ranges before it in that node stay valid.
      const all = [];
      words.forEach((w, i) => w.ranges.forEach((r) => all.push([i, r])));
      for (let k = all.length - 1; k >= 0; k--) {
        const [i, r] = all[k];
        const span = body.ownerDocument.createElement('span');
        span.className = 'lex-speak-w';
        try { r.surroundContents(span); } catch (_) { continue; }
        (words[i].spans || (words[i].spans = [])).unshift(span);
      }
      wrapped = true;
    }
    function unwrap() {
      if (!wrapped) return;
      const parents = new Set();
      for (const w of words) {
        for (const s of w.spans || []) {
          if (!s.parentNode) continue;
          parents.add(s.parentNode);
          while (s.firstChild) s.parentNode.insertBefore(s.firstChild, s);
          s.remove();
        }
        w.spans = null;
      }
      for (const p of parents) { try { p.normalize(); } catch (_) { /* noop */ } }
      wrapped = false;
    }
    const spansOf = (i) => (words[i] && words[i].spans) || [];

    function show() {
      if (shown) return;
      shown = true;
      body.classList.add('lex-speak-reading');
      if (mode === 'highlight') {
        const ahead = new global.Highlight();
        const said = new global.Highlight();
        const now = new global.Highlight();
        said.priority = 1;
        now.priority = 2;
        words.forEach((w, i) => w.ranges.forEach((r) => (i < lit ? said : i === cur ? now : ahead).add(r)));
        CSS.highlights.set(HL_AHEAD, ahead);
        CSS.highlights.set(HL_SAID, said);
        CSS.highlights.set(HL_CUR, now);
        hl = { ahead, said, now };
      } else {
        if (!wrapped) wrap();
        words.forEach((w, i) => spansOf(i).forEach((s) => {
          s.classList.toggle('is-said', i < lit);
          s.classList.toggle('is-cur', i === cur);
        }));
      }
    }
    function hide() {
      if (!shown) return;
      shown = false;
      body.classList.remove('lex-speak-reading');
      if (hl) {
        // One answer reads at a time, so the three names are this reading's.
        for (const name of [HL_AHEAD, HL_SAID, HL_CUR]) CSS.highlights.delete(name);
        hl = null;
      }
      for (const w of words) for (const s of w.spans || []) s.classList.remove('is-said', 'is-cur');
    }
    /** idx — the word being read now (-1 none yet, words.length all said). */
    function set(idx) {
      const nextLit = Math.max(0, Math.min(words.length, idx));
      const nextCur = idx >= 0 && idx < words.length ? idx : -1;
      if (nextLit === lit && nextCur === cur) return;
      if (shown && hl) {
        if (cur >= 0) words[cur].ranges.forEach((r) => { hl.now.delete(r); (cur < nextLit ? hl.said : hl.ahead).add(r); });
        for (let i = lit; i < nextLit; i++) words[i].ranges.forEach((r) => { hl.ahead.delete(r); hl.said.add(r); });
        for (let i = nextLit; i < lit; i++) words[i].ranges.forEach((r) => { hl.said.delete(r); hl.ahead.add(r); });
        if (nextCur >= 0) words[nextCur].ranges.forEach((r) => { hl.ahead.delete(r); hl.said.delete(r); hl.now.add(r); });
      } else if (shown) {
        const lo = Math.min(lit, nextLit, cur < 0 ? Infinity : cur, nextCur < 0 ? Infinity : nextCur);
        const hi = Math.max(lit, nextLit, cur + 1, nextCur + 1);
        for (let i = Math.max(0, lo); i < Math.min(words.length, hi); i++) {
          spansOf(i).forEach((s) => {
            s.classList.toggle('is-said', i < nextLit && i !== nextCur);
            s.classList.toggle('is-cur', i === nextCur);
          });
        }
      }
      lit = nextLit;
      cur = nextCur;
    }
    function end() {
      hide();
      unwrap();
    }
    return { show, hide, set, end };
  }

  // ── Configuration ─────────────────────────────────────────────────────────────────────────────

  const cfg = {
    /** async () => ({ token, anonKey, baseUrl }) — the pass of the window. */
    auth: null,
    /** () => ({ chatKey, sessionId, turnRef, surface }) — what the line of the call is tied to. */
    meta: null,
    /** async (text, { signal }) => Response — the whole transport, instead of auth (a check stubs it). */
    request: null,
    /** (message) => void — the window's notice (a toast); never alert. */
    notify: null,
    /** (turn) => the element with the answer's words. */
    bodyOf: (turn) => (turn && (turn.querySelector('.wc-bubble') || turn.querySelector('.lex-md'))) || null,
    /** (turn) => the Listen button of the turn's row. */
    buttonOf: (turn) => (turn && turn.querySelector('.lex-answer-row-listen')) || null,
    /** 'auto' | 'spans' — how the words are lit. */
    highlight: 'auto',
  };

  function configure(o) {
    for (const k of Object.keys(o || {})) if (k in cfg && o[k] != null) cfg[k] = o[k];
  }

  function notify(message) {
    try {
      if (typeof cfg.notify === 'function') cfg.notify(message);
      else if (global.console) global.console.warn('[LexSpeak] ' + message);
    } catch (_) { /* noop */ }
  }

  async function ask(text, signal) {
    if (typeof cfg.request === 'function') return cfg.request(text, { signal });
    const a = typeof cfg.auth === 'function' ? await cfg.auth() : null;
    if (!a || !a.token) return { ok: false, status: 401, json: async () => ({}) };
    const meta = typeof cfg.meta === 'function' ? (cfg.meta() || {}) : {};
    const body = { text };
    for (const k of ['chatKey', 'sessionId', 'turnRef', 'surface']) if (meta[k] != null && meta[k] !== '') body[k] = meta[k];
    return fetch(String(a.baseUrl || '').replace(/\/+$/, '') + '/functions/v1/speech', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + a.token, apikey: a.anonKey || '', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  }

  // ── One reading ───────────────────────────────────────────────────────────────────────────────

  let current = null;

  function paint(r) {
    const R = global.LexAnswerRow;
    const btn = r.btn;
    if (!btn || !R || typeof R.paintListen !== 'function') return;
    R.paintListen(btn, r.stopped ? { mode: 'idle' } : { mode: r.state, pos: r.pos, dur: r.dur });
  }

  function Reading(turn, body, btn) {
    const r = this;
    r.turn = turn;
    r.body = body;
    r.btn = btn;
    r.state = 'loading';
    r.stopped = false;
    r.pos = 0;
    r.dur = 0;
    r.words = collectWords(body);
    r.pieces = piecesOf(r.words).map((p) => Object.assign(p, { got: 0, done: false }));
    r.dur = totalOf(r.pieces);
    r.fetched = false;
    r.abort = new AbortController();
    r.chunks = [];      // { at: context time, off: sound seconds, dur }
    r.soundEnd = 0;     // seconds of sound scheduled
    r.nextAt = 0;
    r.sources = new Set();
    r.waiters = [];
    const mode = cfg.highlight === 'spans' || !canHighlight() ? 'spans' : 'highlight';
    r.light = makeLight(body, r.words, mode);
    r.muting = false;   // our own wrapping is not a change of the answer
  }

  Reading.prototype.start = function () {
    const r = this;
    if (!r.words.length || !r.pieces.length) { r.stop(); notify(errorText(400)); return; }
    const AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) { r.stop(); notify('This browser cannot play the voice.'); return; }
    try { r.ctx = new AC(); } catch (_) { r.stop(); notify('This browser cannot play the voice.'); return; }
    r.watchAnswer();
    r.withMute(() => { r.light.show(); r.light.set(-1); });
    paint(r);
    r.timer = setInterval(() => r.tick(), TICK_MS);
    r.run();
  };

  Reading.prototype.withMute = function (fn) {
    this.muting = true;
    try { fn(); } finally {
      if (this.observer) this.observer.takeRecords();
      this.muting = false;
    }
  };

  // The answer drawn again (another version, a retry, the chat changed) — its words are not ours any more.
  Reading.prototype.watchAnswer = function () {
    const r = this;
    if (typeof MutationObserver !== 'function') return;
    r.observer = new MutationObserver(() => { if (!r.muting) r.stop(); });
    r.observer.observe(r.body, { childList: true, characterData: true, subtree: true });
  };

  Reading.prototype.position = function () {
    const r = this;
    if (!r.ctx || !r.chunks.length) return 0;
    const now = r.ctx.currentTime;
    let c = null;
    for (let i = r.chunks.length - 1; i >= 0; i--) if (r.chunks[i].at <= now) { c = r.chunks[i]; break; }
    if (!c) return r.chunks[0].off;
    // Older buffers are not needed to find the place any more.
    const k = r.chunks.indexOf(c);
    if (k > 8) r.chunks.splice(0, k - 1);
    return c.off + Math.min(c.dur, now - c.at);
  };

  Reading.prototype.ahead = function () { return this.soundEnd - this.position(); };

  Reading.prototype.schedule = function (f32, rate) {
    const r = this;
    if (r.stopped || !f32.length) return;
    const buf = r.ctx.createBuffer(1, f32.length, rate);
    buf.getChannelData(0).set(f32);
    const src = r.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(r.ctx.destination);
    const at = Math.max(r.nextAt, r.ctx.currentTime + 0.04);
    src.start(at);
    r.sources.add(src);
    src.onended = () => r.sources.delete(src);
    const dur = f32.length / rate;
    r.chunks.push({ at, off: r.soundEnd, dur });
    r.soundEnd += dur;
    r.nextAt = at + dur;
  };

  /** One piece: ask, read the stream, schedule it. Returns true when its sound came, or { status, body }. */
  Reading.prototype.say = async function (piece) {
    const r = this;
    let res;
    try {
      res = await ask(pieceText(r.words, piece), r.abort.signal);
    } catch (e) {
      if (r.stopped) return true;
      return { status: 0 };
    }
    if (r.stopped) return true;
    if (!res || !res.ok || !res.body) {
      const status = (res && res.status) || 0;
      let body = null;
      try { body = res && typeof res.json === 'function' ? await res.json() : null; } catch (_) { body = null; }
      return { status: status === 200 ? 502 : status, body };
    }
    const rate = Number(res.headers && res.headers.get && res.headers.get('x-lex-sample-rate')) || SAMPLE_RATE;
    const step = Math.max(2, Math.round(rate * STEP_S) * 2);
    const reader = res.body.getReader();
    let pend = new Uint8Array(0);
    const flush = (all) => {
      const usable = all ? pend.length - (pend.length % 2) : Math.floor(pend.length / step) * step;
      if (usable < 2) return;
      const view = new DataView(pend.buffer, pend.byteOffset, usable);
      const f32 = new Float32Array(usable / 2);
      for (let i = 0; i < f32.length; i++) f32[i] = view.getInt16(i * 2, true) / 32768;
      pend = pend.slice(usable);
      piece.got += f32.length / rate;
      r.schedule(f32, rate);
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (r.stopped) { try { reader.cancel(); } catch (_) { /* noop */ } return true; }
        if (done) break;
        if (value && value.length) {
          const joined = new Uint8Array(pend.length + value.length);
          joined.set(pend, 0);
          joined.set(value, pend.length);
          pend = joined;
          if (pend.length >= step) flush(false);
        }
      }
    } catch (_) {
      if (r.stopped) return true;
      flush(true);
      piece.done = true;
      return piece.got > 0 ? true : { status: 0 };
    }
    flush(true);
    piece.done = true;
    return piece.got > 0 ? true : { status: 502 };
  };

  Reading.prototype.waitRoom = function () {
    const r = this;
    if (r.stopped || r.ahead() < LEAD_S) return Promise.resolve();
    return new Promise((resolve) => r.waiters.push(resolve));
  };

  Reading.prototype.run = async function () {
    const r = this;
    for (let i = 0; i < r.pieces.length; i++) {
      if (r.stopped) return;
      if (i > 0) await r.waitRoom();
      if (r.stopped) return;
      const got = await r.say(r.pieces[i]);
      if (r.stopped) return;
      if (got !== true) {
        notify(errorText(got.status, got.body));
        // Nothing was heard — the reading is over; otherwise what came plays to its end.
        if (r.soundEnd <= 0) { r.stop(); return; }
        r.pieces.length = i + (r.pieces[i].got > 0 ? 1 : 0);
        if (r.pieces[i]) r.pieces[i].done = true;
        break;
      }
    }
    r.fetched = true;
  };

  Reading.prototype.tick = function () {
    const r = this;
    if (r.stopped) return;
    if (!r.body.isConnected || (r.btn && !r.btn.isConnected)) { r.stop(); return; }
    if (r.state === 'paused') return;
    const pos = r.position();
    if (r.state === 'loading' && r.chunks.length && r.ctx.currentTime >= r.chunks[0].at) r.state = 'playing';
    r.pos = pos;
    r.dur = Math.max(totalOf(r.pieces), pos);
    if (r.waiters.length && r.ahead() < LEAD_S) r.waiters.splice(0).forEach((w) => w());
    if (r.state === 'playing') r.withMute(() => r.light.set(wordAt(r.words, r.pieces, pos)));
    if (r.fetched && r.soundEnd > 0 && pos >= r.soundEnd - 0.005 && r.ctx.currentTime >= r.nextAt) {
      r.stop();
      return;
    }
    paint(r);
  };

  Reading.prototype.pause = function () {
    const r = this;
    if (r.stopped || r.state === 'paused') return;
    r.before = r.state;
    r.state = 'paused';
    try { r.ctx.suspend(); } catch (_) { /* noop */ }
    r.withMute(() => r.light.hide());
    paint(r);
  };

  Reading.prototype.resume = function () {
    const r = this;
    if (r.stopped || r.state !== 'paused') return;
    r.state = r.before === 'loading' && !r.chunks.length ? 'loading' : 'playing';
    try { r.ctx.resume(); } catch (_) { /* noop */ }
    r.withMute(() => r.light.show());
    paint(r);
  };

  Reading.prototype.stop = function () {
    const r = this;
    if (r.stopped) return;
    r.stopped = true;
    clearInterval(r.timer);
    try { r.abort.abort(); } catch (_) { /* noop */ }
    for (const s of r.sources) { try { s.stop(); } catch (_) { /* noop */ } }
    r.sources.clear();
    if (r.ctx) { try { r.ctx.close(); } catch (_) { /* noop */ } }
    r.waiters.splice(0).forEach((w) => w());
    if (r.observer) r.observer.disconnect();
    try { r.light.end(); } catch (_) { /* noop */ }
    r.state = 'idle';
    if (current === r) current = null;
    paint(r);
  };

  // ── API ───────────────────────────────────────────────────────────────────────────────────────

  function begin(turn) {
    if (current) current.stop();
    const body = cfg.bodyOf(turn);
    if (!body) return null;
    const r = new Reading(turn, body, cfg.buttonOf(turn));
    current = r;
    r.start();
    return r.stopped ? null : r;
  }

  /** The Listen button: start; while reading — pause; paused — go on. */
  function press(turn) {
    if (!turn) return;
    if (current && current.turn === turn && !current.stopped) {
      if (current.state === 'paused') current.resume(); else current.pause();
      return;
    }
    begin(turn);
  }

  /** For the menu of a message: start this answer, or stop it if it is the one being read. */
  function toggle(turn) {
    if (!turn) return;
    if (current && current.turn === turn && !current.stopped) { current.stop(); return; }
    begin(turn);
  }

  function stop() { if (current) current.stop(); }

  function stateOf(turn) {
    return current && !current.stopped && (!turn || current.turn === turn) ? current.state : 'idle';
  }

  global.LexSpeak = Object.freeze({
    configure,
    press,
    toggle,
    stop,
    stateOf,
    // The pure part, for dev-tools/test-speak.mjs.
    wordsOfText,
    sentencesOf,
    piecesOf,
    pieceText,
    wordAt,
    totalOf,
    clock,
    errorText,
    collectWords,
  });
})(typeof window !== 'undefined' ? window : globalThis);
