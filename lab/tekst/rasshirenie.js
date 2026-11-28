// dev-tools/vitrina-teksta/rasshirenie.js — draws the cases of cases.js in a window of the extension: for each case its
// title and the answer of a model as the chat of the extension draws it — a bubble .ytvocab-chat-msg-assistant (what
// chat-surface.js createBubble makes) filled by VocabShared.setBubbleMarkdown (shared.js), the one path of the
// extension's text: every frame of a stream with { streaming: true }, the finished text without it. The extension has no
// chats with people, so there is no bubble of Telegram here (lenta.html shows it for the page). The cases of group Е are
// typed for real: the words come in frames of 50 ms, stand at the place of the canvas, then the answer ends (or the
// person stops it) and it starts again. ?freeze=1 leaves them at the place of the canvas.
(function () {
  'use strict';
  const q = new URLSearchParams(location.search);
  const only = q.get('g');
  const freeze = q.get('freeze') === '1';
  const panel = q.get('frame') === 'panel';
  if (freeze) document.documentElement.classList.add('vt-freeze');
  const surface = document.getElementById('vt-surface');
  // The side panel is the same window with its own class (standalone-chat.js, SIDE_PANEL): the whole column, no corners.
  if (panel) surface.classList.add('ytvocab-chat-surface-sidepanel');
  document.body.classList.add(panel ? 'vt-ext-panel' : 'vt-ext-window');
  const history = document.getElementById('vt-history');
  const { groups, cases } = window.VitrinaCases;
  const S = window.VocabShared;

  const div = (cls, text) => { const n = document.createElement('div'); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  // An answer of a model, as chat-surface.js makes it: the bubble, then its text through the extension's one helper.
  function answer(text, streaming) {
    const b = div('ytvocab-chat-msg ytvocab-chat-msg-assistant');
    S.setBubbleMarkdown(b, text, streaming ? { streaming: true } : undefined);
    return b;
  }

  function cutAt(c) {
    const at = c.md.indexOf(c.stream.cut);
    return at < 0 ? c.md.length : at + c.stream.cut.length;
  }

  // A text of group Е typed for real: ~6 signs every 50 ms, a stand of 2,5 s at the place of the canvas, the rest, then
  // 2 s of the finished (or stopped) answer, and again. The bubble is the same from frame to frame, as in the chat.
  function typeLoop(c, bubble) {
    const stop = cutAt(c);
    const end = c.stream.stop ? stop : c.md.length;
    let shown = 0;
    const start = () => {
      shown = 0;
      S.setBubbleMarkdown(bubble, '', { streaming: true });
      setTimeout(tick, 600);
    };
    const tick = () => {
      shown = Math.min(shown + 6, shown < stop ? stop : end);
      S.setBubbleMarkdown(bubble, c.md.slice(0, shown), { streaming: true });
      if (shown === stop && shown < end) return void setTimeout(tick, 2500);
      if (shown >= end) {
        setTimeout(() => {
          S.setBubbleMarkdown(bubble, c.md.slice(0, shown));
          setTimeout(start, 2000);
        }, c.stream.stop ? 2500 : 0);
        return;
      }
      setTimeout(tick, 50);
    };
    start();
  }

  // The words that can be pressed (А. «Слова-кнопки»): the extension cuts the words of a finished answer into
  // .vocab-word (chat-surface.js sliceBubbleIntoWords); here the cut is by hand, one word is chosen, ⌥ held.
  function pickable(node, chosen) {
    document.documentElement.classList.add('lex-pick-key');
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
    history.append(head);
    for (const c of cases.filter((x) => x.g === g.id)) {
      const card = div('vt-case');
      card.append(div('vt-case-title', c.title));
      if (c.note) card.append(div('vt-case-note', c.note));
      history.append(card);
      if (c.stream) {
        if (freeze) {
          const part = c.md.slice(0, cutAt(c));
          // Stopped by the person: what came stands as a finished answer (chat-surface.js stopStreaming).
          history.append(answer(part, !c.stream.stop));
        } else {
          const b = answer('', true);
          history.append(b);
          typeLoop(c, b);
        }
        continue;
      }
      const b = answer(c.md, false);
      history.append(b);
      if (c.words) pickable(b, 'Code');
    }
  }

  // The frame tells the page around it how tall the window is (rasshirenie.html sizes the frame to it) — the window, not
  // the document: the document is never shorter than the frame, and a frame once too tall would stay so.
  const tell = () => { try { parent.postMessage({ vitrinaHeight: Math.ceil(surface.getBoundingClientRect().bottom), name: window.name }, '*'); } catch (_) {} };
  new ResizeObserver(tell).observe(surface);
  tell();
})();
