// lex-live-words.js — real-time transcribe on the page lex-me.club/app and in the Mac app: the words of a dictation
// while it is said, behind an arrow over Stop (Gennady 30.12.2026, the canvas «Диктовка Lex: слова по ходу речи», boards D and E;
// STANDARD.md В7.173; docs/spec/30-voice-zapis.md). The iPhone's twin: LiveWords.swift and Parts/LiveWordsPanel.swift.
//
// The mode is not a recognizer: the recording is the ordinary one and its words come after Stop from the file recognizer.
// Here a live recognizer listens beside it (LexDictationLive.createChain) and what it hears is a draft for the eye: shown
// in the panel at the top of the box, never written into the field. Its line may break — the recording does not notice.
//
//   realTime([on])   the mode picked at the microphone, this device's (localStorage); with a value — picks it
//   begin(box)       a real-time recording begins: the arrow stands → {
//     hear(cap)        the capture of the recording (LexDictationLive.capture), at the press: a tee of it hears the same sound
//     listen({ stream, model, knobs, transport })  the line to the live recognizer rises
//     text(s)          the words, when the recording's own recognizer is a live one
//     show(yes)        the chat of the recording is on the screen
//     stop()           Stop: nobody listens, the draft stands until the clean words come
//     end()            the clean words are in the field, or there are none: the arrow and the panel go }
// One stop: closed or open. Open it is as tall as its text and grows with it, a line at a time, to ten lines — never a line of
// empty ground (Gennady 30.12.2026, board E: «свайп наверх и постепенно заполняется»).
//
//   opens(...)       does a pull leave the panel open — the rule of the iPhone's LiveWords.opens
//   twin(model)      the live recognizer beside a file one: its «-Streaming» sister in the catalog, else the first live one
(function (global) {
  'use strict';

  if (global.LexLiveWords) return;

  const KEY = 'lexDictationRealTime';
  const MOST = 10;   // lines
  const LOST = 'No connection. Words will come after Stop.';
  const HEARS = 'Listening…';   // opened before the first word

  function realTime(on) {
    try {
      if (on !== undefined) global.localStorage.setItem(KEY, on ? '1' : '0');
      return global.localStorage.getItem(KEY) === '1';
    } catch (_) { return false; }
  }

  function twin(model) {
    const C = global.LexDictationCatalog;
    if (!C || typeof C.isLive !== 'function') return null;
    if (C.isLive(model + '-Streaming')) return model + '-Streaming';
    return C.options().find((m) => C.isLive(m)) || null;
  }

  // open — it stood open when the pull began; up — the way of the pull, speed — px a second, up.
  function opens({ open, up, speed }) {
    if (speed > 180 || (up > 16 && speed > -60)) return true;
    if (speed < -180 || (up < -16 && speed < 60)) return false;
    return !!open;
  }

  const reduced = () => !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function begin(box) {
    if (!box) return null;
    const field = box.querySelector('textarea');
    const panel = document.createElement('div');
    panel.className = 'lex-live-words';
    const words = document.createElement('div');
    words.className = 'lex-live-words-text';
    panel.appendChild(words);
    const grip = document.createElement('button');
    grip.type = 'button';
    grip.className = 'lex-live-words-grip';
    grip.innerHTML = '<span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 15l6.5-6.5 6.5 6.5"/></svg></span>';
    const mark = grip.querySelector('svg');
    box.append(panel, grip);
    box.classList.add('has-live-words');

    let h = 0, v = 0, to = 0, raf = 0, last = 0, open = false, tall = 0;
    let shown = true, stopped = false, over = false, heard = false, lost = false;
    let chain = null, mine = null, first = null, drag = null, pinned = true;
    const D = global.LexDictationLive;

    const line = () => parseFloat(getComputedStyle(words).lineHeight) || 22;
    // As tall as the text; the most is ten lines, and the feed keeps at least a third of the window.
    function full() {
      const l = line(), pad = 18;
      const most = Math.max(2, Math.min(MOST, Math.floor((global.innerHeight * 0.6 - pad) / l)));
      return Math.max(l + pad, Math.min(words.offsetHeight, most * l + pad));
    }
    function paint() {
      box.style.setProperty('--lex-live-words-h', h.toFixed(1) + 'px');
      panel.style.opacity = String(Math.min(1, h / 40));
      panel.style.visibility = h > 1 && shown ? '' : 'hidden';
      mark.style.transform = `rotate(${(180 * Math.min(1, h / (line() + 18))).toFixed(1)}deg)`;
      // The lines go up with the edge, not before it: a new one comes from under the bottom.
      const lag = pinned && !reduced() ? Math.max(0, Math.min(line(), full() - h)) : 0;
      words.style.transform = lag > 0.3 ? `translateY(${lag.toFixed(1)}px)` : '';
      const label = open ? 'Hide words' : 'Show words';
      if (grip.title !== label) { grip.title = label; grip.setAttribute('aria-label', label); }
      if (pinned) panel.scrollTop = panel.scrollHeight;
    }
    // The text changed or the box did: the open panel follows it.
    function grow() {
      const was = tall;
      tall = words.offsetHeight;
      if (over || drag) return;
      const next = open ? full() : 0;
      if (next !== to) { settle(next, v); return; }
      if (open && pinned && was && tall > was && !reduced() && words.animate) {   // at its tallest: the lines go up under the edge
        words.animate([{ transform: `translateY(${Math.min(line(), tall - was)}px)` }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
      }
    }
    // The spring of the iPhone's panel (stiffness 420, damping 38), with the speed the hand left.
    function frame(now) {
      raf = 0;
      let dt = Math.min(0.05, Math.max(0.001, (now - (last || now - 16)) / 1000));
      last = now;
      while (dt > 0) { const e = Math.min(dt, 0.004); v += (-420 * (h - to) - 38 * v) * e; h += v * e; dt -= e; }
      if (h < 0) { h = 0; v = 0; }
      if (Math.abs(h - to) < 0.4 && Math.abs(v) < 8) { h = to; v = 0; }
      paint();
      if (h !== to) raf = global.requestAnimationFrame(frame);
      else if (over) remove();
    }
    function settle(next, speed) {
      to = next;
      if (reduced()) { h = to; v = 0; paint(); if (over) remove(); return; }
      v = Math.max(-2600, Math.min(2600, speed || 0));
      last = 0;
      if (!raf) raf = global.requestAnimationFrame(frame);
    }
    function step() { open = !open; settle(open ? full() : 0, 0); }

    // ── The hand: on the arrow (a press with no way is a step) and on Stop of the bar (a press with no way is Stop) ──
    function take(e) {
      if (stopped || over || (e.button !== undefined && e.button !== 0)) return;
      const own = e.currentTarget === grip;
      drag = { id: e.pointerId, y: e.clientY, from: h, own, el: e.currentTarget, on: false, track: [[e.timeStamp, e.clientY]] };
      if (own) { e.preventDefault(); try { grip.setPointerCapture(e.pointerId); } catch (_) { /* a synthetic pointer */ } }
    }
    function move(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const up = drag.y - e.clientY;
      if (!drag.on) {
        if (Math.abs(up) < (drag.own ? 4 : 8)) return;
        drag.on = true;
        if (raf) { global.cancelAnimationFrame(raf); raf = 0; }
        if (!drag.own) { try { drag.el.setPointerCapture(e.pointerId); } catch (_) { /* a synthetic pointer */ } }
      }
      h = Math.max(0, Math.min(full(), drag.from + up));   // never past the text: no empty ground under the finger either
      drag.track.push([e.timeStamp, e.clientY]);
      while (drag.track.length > 2 && e.timeStamp - drag.track[0][0] > 100) drag.track.shift();
      paint();
    }
    let swallow = 0;   // a pull ended on Stop: its click is not a press of Stop
    function drop(e) {
      const d = drag;
      if (!d || e.pointerId !== d.id) return;
      drag = null;
      if (!d.on) { if (d.own && e.type === 'pointerup') step(); return; }
      swallow = e.timeStamp;
      const a = d.track[0], b = d.track[d.track.length - 1];
      const speed = (a[1] - e.clientY) / Math.max(0.016, (Math.max(b[0], e.timeStamp) - a[0]) / 1000);
      open = opens({ open, up: d.y - e.clientY, speed });
      settle(open ? full() : 0, speed);
    }
    const noClick = (e) => { if (swallow && e.timeStamp - swallow < 400) { e.preventDefault(); e.stopImmediatePropagation(); } swallow = 0; };
    const stopBtn = () => box.querySelector('.lex-dictation-stop');
    let onStop = null;
    function join() {
      const b = stopBtn();
      if (b && b !== onStop) { onStop = b; b.addEventListener('pointerdown', take); box.addEventListener('click', noClick, true); }
    }
    grip.addEventListener('pointerdown', take);
    grip.addEventListener('mousedown', (e) => e.preventDefault());   // the field keeps its focus
    grip.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); step(); } });
    grip.addEventListener('click', (e) => e.preventDefault());
    global.addEventListener('pointermove', move);
    global.addEventListener('pointerup', drop);
    global.addEventListener('pointercancel', drop);
    panel.addEventListener('scroll', () => { pinned = panel.scrollHeight - panel.clientHeight - panel.scrollTop < 12; }, { passive: true });

    // Centred over Stop, 8 over the box.
    function place() {
      join();
      const b = stopBtn();
      const r = b && b.getBoundingClientRect(), o = box.getBoundingClientRect();
      if (r && r.width) grip.style.left = Math.round(r.left + r.width / 2 - o.left - box.clientLeft - grip.offsetWidth / 2) + 'px';
    }
    const sized = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { place(); if (words.offsetHeight !== tall) grow(); }) : null;
    if (sized) sized.observe(box);

    function say(s) {
      const t = String(s || '');
      if (stopped || over) return;
      if (t) { heard = true; lost = false; }
      const text = t || (heard ? '' : lost ? LOST : HEARS);
      words.classList.toggle('is-lost', !t && !!text);
      if (words.textContent !== text) { words.textContent = text; grow(); if (pinned) panel.scrollTop = panel.scrollHeight; }
    }
    function quiet() {
      if (chain) { chain.stop(); chain = null; }
      if (first) { first.close(); first = null; }
      mine = null;
    }
    function remove() {
      if (raf) global.cancelAnimationFrame(raf);
      raf = 0;
      if (sized) sized.disconnect();
      global.removeEventListener('pointermove', move);
      global.removeEventListener('pointerup', drop);
      global.removeEventListener('pointercancel', drop);
      if (onStop) onStop.removeEventListener('pointerdown', take);
      box.removeEventListener('click', noClick, true);
      panel.remove();
      grip.remove();
      if (!box.querySelector('.lex-live-words')) { box.classList.remove('has-live-words'); box.style.removeProperty('--lex-live-words-h'); }
    }
    say('');
    paint();
    place();
    global.requestAnimationFrame(() => { place(); if (!reduced()) grip.classList.add('is-nodding'); });

    return {
      hear(cap) { if (cap && cap.tee && !stopped) { mine = cap; first = cap.tee(); } },
      listen({ stream, model, knobs, transport }) {
        if (stopped || over || !D || !model) { quiet(); return; }
        chain = D.createChain({
          transport,
          patient: true,
          logTag: '[lex-live-words]',
          config: () => ({ model, knobs: knobs || {}, surface: 'standalone', pageType: 'text' }),
          onText: (t) => say(t),
          onError: () => { lost = true; if (!heard) say(''); },
        });
        // The sound since the press first; a session after it (the cap of the server, a broken line) hears from its own start.
        chain.begin(stream, () => {
          const t = first || (mine ? mine.tee() : null);
          first = null;
          if (t && t.attached()) return t;
          if (t) t.close();
          return null;
        });
      },
      text: (t) => say(t),
      show(yes) {
        shown = !!yes;
        grip.hidden = !shown || stopped;
        box.classList.toggle('has-live-words', shown);
        paint();
        if (shown) place();
      },
      stop() {
        if (stopped) return;
        stopped = true; drag = null; grip.hidden = true; quiet();
        if (!heard) { open = false; settle(0, 0); } else if (open && h !== full()) settle(full(), 0);   // nothing was heard: nothing to wait with
      },
      end() {
        if (over) return;
        this.stop();
        over = true;
        open = false;
        if (h < 1) remove(); else settle(0, 0);
      },
      // For the checks.
      state: () => ({ height: Math.round(h), to: Math.round(to), open, full: Math.round(full()), stopped, over, text: words.textContent, pinned, field: field ? field.value : '' }),
    };
  }

  global.LexLiveWords = Object.freeze({ realTime, begin, opens, twin, KEY, LOST, HEARS });
})(typeof self !== 'undefined' ? self : globalThis);
