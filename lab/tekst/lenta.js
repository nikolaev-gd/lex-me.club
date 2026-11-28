// dev-tools/vitrina-teksta/lenta.js — draws the cases of cases.js in the feed of the page: for each case its title, the
// answer of a model as the list of the chat draws it (WcThread: beginAssistant → chunk → done, the path of a real
// stream) and the same text in the common bubble (LexMessage.bubble). The cases of group Е are typed for real: the
// words come in frames of 50 ms, stand at the place of the canvas, then the answer ends (or the person stops it) and
// it starts again. ?freeze=1 leaves them at the place of the canvas.
(function () {
  'use strict';
  const q = new URLSearchParams(location.search);
  const only = q.get('g');
  const freeze = q.get('freeze') === '1';
  if (freeze) document.documentElement.classList.add('vt-freeze');
  const { groups, cases } = window.VitrinaCases;
  const M = window.LexMessage;
  const T = window.WcThread;
  T.init({});
  const turns = document.getElementById('wc-turns');
  // The words of an answer come over the bus of the page, as the backend sends them (wc-backend.js → wc-thread.js).
  const say = (type, msg) => window.WcBus.broadcast(Object.assign({ type }, msg));

  const div = (cls, text) => { const n = document.createElement('div'); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  let seq = 0;

  // The bubble of a chat with people: Markdown through the common text (lex-markdown.js), or a person's plain words
  // with their links (a long one folds, Read more; emoji alone stand without a bubble).
  function bubble(c, text, streaming) {
    const out = c.side === 'out';
    let body;
    const big = !!c.plain && M.emojiOnly(text);
    if (c.plain) {
      body = window.LexLinks.into(div('', ''), text);
      if (!big && M.readMore) body = M.readMore(body, { key: 'vt-' + (++seq) });
    } else {
      body = div('');
      window.LexMarkdown.into(body, text, { streaming: !!streaming });
    }
    const stamp = streaming || (c.stream && c.stream.stop) ? null : M.stamp({ timeText: c.at || '12:00', tail: out && M.ticks ? M.ticks('read') : null });
    return M.bubble({ side: out ? 'out' : 'in', body, big, stamp });
  }

  function bubbleRow(node) {
    const row = div('vt-bubbles lex-bubbles');
    row.append(node);
    return row;
  }

  // One answer of a model through the stream of the list: words in frames, then done.
  function answer(slot, text, opts) {
    const id = 'vt-' + (++seq);
    T.beginAssistant(id);
    const turn = turns.lastElementChild;
    slot.after(turn);
    if (opts && opts.partial != null) {
      say('STREAM_CHUNK', { requestId: id, text: opts.partial });
      return { id, turn };
    }
    say('STREAM_CHUNK', { requestId: id, text });
    say('STREAM_DONE', { requestId: id });
    return { id, turn };
  }

  function cutAt(c) {
    const at = c.md.indexOf(c.stream.cut);
    return at < 0 ? c.md.length : at + c.stream.cut.length;
  }

  // A text of group Е typed for real: ~6 signs every 50 ms (the frames of a stream on the page), a stand of 2,5 s at the
  // place of the canvas, the rest, then 2 s of the finished (or stopped) answer, and again.
  function typeLoop(c, slot, bubbleSlot) {
    const stop = cutAt(c);
    const end = c.stream.stop ? stop : c.md.length;
    let turn = null;
    let id = null;
    let shown = 0;
    let bub = null;
    const putBubble = (text, streaming) => {
      const b = bubbleRow(bubble(c, text, streaming));
      if (bub) bub.replaceWith(b); else bubbleSlot.after(b);
      bub = b;
    };
    const start = () => {
      if (turn) turn.remove();
      id = 'vt-' + (++seq);
      T.beginAssistant(id);
      turn = turns.lastElementChild;
      slot.after(turn);
      shown = 0;
      putBubble('', true);
      setTimeout(tick, 600);
    };
    const tick = () => {
      const next = Math.min(shown + 6, shown < stop ? stop : end);
      const piece = c.md.slice(shown, next);
      shown = next;
      say('STREAM_CHUNK', { requestId: id, text: piece });
      putBubble(c.md.slice(0, shown), true);
      if (shown === stop && shown < end) return void setTimeout(tick, 2500);
      if (shown === stop && c.stream.stop) {
        setTimeout(() => {
          say('STREAM_DONE', { requestId: id, stopped: true });
          putBubble(c.md.slice(0, shown), false);
          const note = div('vt-stopped', 'Stopped');
          bub.querySelector('.lex-bubble').append(note);
          setTimeout(start, 2500);
        }, 2500);
        return;
      }
      if (shown >= end) {
        say('STREAM_DONE', { requestId: id });
        putBubble(c.md, false);
        return void setTimeout(start, 2000);
      }
      setTimeout(tick, 50);
    };
    start();
  }

  // The words that can be pressed (А. «Слова-кнопки»): the look of the page's mode of picking words (wc-app.css,
  // `.wc-wordpick-on .vocab-word`), on this one answer; one word is chosen.
  function pickable(node, chosen) {
    if (!node) return;
    document.body.classList.add('wc-wordpick-on');
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const texts = [];
    for (let t = walker.nextNode(); t; t = walker.nextNode()) texts.push(t);
    for (const t of texts) {
      const parts = t.data.split(/([\p{L}\p{N}-]+)/u);
      const frag = document.createDocumentFragment();
      for (const p of parts) {
        if (!p) continue;
        if (/^[\p{L}\p{N}-]+$/u.test(p)) {
          const w = document.createElement('span');
          w.className = 'vocab-word' + (p === chosen ? ' vocab-word--selected' : '');
          w.textContent = p;
          frag.append(w);
        } else frag.append(document.createTextNode(p));
      }
      t.replaceWith(frag);
    }
  }

  for (const g of groups) {
    if (only && only !== g.id) continue;
    const head = div('vt-group');
    head.id = g.id;
    head.append(div('vt-group-name', `${g.letter}. ${g.name}`), div('vt-group-note', g.note));
    T.appendNode(head);
    for (const c of cases.filter((x) => x.g === g.id)) {
      const card = div('vt-case');
      const title = div('vt-case-title', c.title);
      card.append(title);
      if (c.note) card.append(div('vt-case-note', c.note));
      T.appendNode(card);
      const l1 = div('vt-label', 'Ответ модели');
      T.appendNode(l1);
      const l2 = div('vt-label', 'Пузырь');
      if (c.stream) {
        T.appendNode(l2);
        if (freeze) {
          const part = c.md.slice(0, cutAt(c));
          const a = answer(l1, c.md, { partial: part });
          if (c.stream.stop) {
            // Stopped by the person: the canvas shows the end state — the words that came, «Stopped» under them.
            say('STREAM_DONE', { requestId: a.id, stopped: true });
            const b = bubbleRow(bubble(c, part, false));
            b.querySelector('.lex-bubble').append(div('vt-stopped', 'Stopped'));
            l2.after(b);
          } else {
            l2.after(bubbleRow(bubble(c, part, true)));
          }
        } else {
          typeLoop(c, l1, l2);
        }
        continue;
      }
      const done = answer(l1, c.md);
      if (c.words) pickable(done.turn.querySelector('.wc-bubble'), 'Code');
      T.appendNode(l2);
      T.appendNode(bubbleRow(bubble(c, c.bubble || c.md, false)));
    }
  }

  // The frame tells the page around it how tall it is (index.html sizes the frame to it).
  const tell = () => { try { parent.postMessage({ vitrinaHeight: document.documentElement.scrollHeight, name: window.name }, '*'); } catch (_) {} };
  new ResizeObserver(tell).observe(document.body);
  tell();
})();
