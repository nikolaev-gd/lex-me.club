// lex-dialog.js — LexDialog: the ONE modal-choice window in Lex.
//
// Until this file existed every confirmation in the project was hand-rolled at
// its call site (account sheet zero-balance confirm, delete-account form, …) and
// none of them returned a choice — each wired its own buttons straight into its
// own action. This module is the general mechanism instead: it takes a title,
// some text and a list of options (each may carry a price), and RESOLVES with
// the id the user picked.
//
//   const choice = await LexDialog.ask({
//     title: 'Расшифровать это видео?',
//     text: 'У видео нет английских субтитров.',
//     options: [
//       { id: 'all',   label: 'Всё видео',  priceUsd: 0.38, primary: true },
//       { id: 'topup', label: 'Пополнить' },
//     ],
//   });
//   // → 'all' | 'topup' | null (Escape / backdrop / Отмена)
//
// An option with `danger: true` is the one with no undo (the dictation bar's
// «Discard Recording», lex-dictation-bar.js): red by --danger, class
// ytvocab-dialog-option--danger, and never the one focused on open — the cancel
// button (cancelLabel) takes the focus when no other option can.
//
// Deliberately NOT specific to transcription: the first caller is the ASR cost
// prompt, and the same window is meant for the other "this costs money" forks.
// Anything transcription-shaped (durations, ranges, wording) stays in the
// caller; this file only knows title/text/options/prices.
//
// Not a replacement for the two-step destructive confirmations in
// chat-account-menu.js. Those are two-step ON PURPOSE (see the comment there):
// the user has to read what goes and type a word. A one-click generic dialog is
// the wrong shape for something with no undo — it is the right shape for
// "spend this much?".
//
// Mounting: document.body + a backdrop, above every Lex surface (the reask menu
// and the word popup already sit at 2147483646). Light DOM with .ytvocab-*
// classes like the rest of the project — no shadow DOM anywhere in Lex.
(function (global) {
  'use strict';

  const LXT = (key, params) =>
    (global.LexI18n && typeof global.LexI18n.t === 'function') ? global.LexI18n.t(key, params) : key;

  // Money is rendered by the ONE project formatter (shared.js), so a price in a
  // dialog reads exactly like the same price in a pill. Falls back to plain
  // cents only if shared.js is not loaded on this surface.
  function formatPrice(usd) {
    if (typeof usd !== 'number' || !isFinite(usd)) return '';
    try {
      const s = global.VocabShared;
      if (s && typeof s.formatCost === 'function') return s.formatCost(usd);
    } catch (_) { /* fall through */ }
    return '$' + usd.toFixed(2);
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Only one dialog at a time. A second ask() supersedes the first, which
  // resolves null — a stacked pair of money questions is never what the caller
  // wants, and the loser must not leave a dangling promise.
  let current = null;
  // Who closed the last window: 'choice' | 'cancel' | 'escape' | 'backdrop'
  // (the person) or 'dismiss' | 'replaced' (the app). resolve() says only
  // "picked X" or null; a caller that must tell a person's refusal from the
  // app closing the window under them (the small chat window: a refusal is
  // final until reload, a cancel is not) reads this. seq grows with every
  // closed window, so a caller can tell whether ITS window closed.
  let lastClose = { reason: null, seq: 0 };

  function teardown(result, reason) {
    if (!current) return;
    const c = current;
    current = null;
    lastClose = { reason: reason || 'dismiss', seq: lastClose.seq + 1 };
    try { document.removeEventListener('keydown', c.onKey, true); } catch (_) {}
    try { c.backdrop.remove(); } catch (_) {}
    try { c.resolve(result); } catch (_) {}
  }

  function isOpen() {
    return !!current;
  }

  // Close whatever is open, resolving null. For callers that must drop the
  // question when the context under it disappears (video changed, panel closed).
  function dismiss() {
    teardown(null, 'dismiss');
  }

  function ask(spec) {
    const opts = (spec && Array.isArray(spec.options)) ? spec.options.filter(Boolean) : [];
    if (!opts.length) return Promise.resolve(null);
    // A superseded dialog resolves null before the new one paints.
    teardown(null, 'replaced');

    return new Promise((resolve) => {
      const dismissible = spec.dismissible !== false;

      const backdrop = document.createElement('div');
      backdrop.className = 'ytvocab-dialog-backdrop';

      const box = document.createElement('div');
      box.className = 'ytvocab-dialog';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');

      // disabled — вариант виден, но не выбирается (например, на него не хватает
      // денег: причину говорит его note).
      // danger — вариант, которого не отменить (выбросить запись): красный,
      // --danger, как опасная кнопка диалога страницы (WcUI.confirm { danger }).
      // Фокус и Enter он не получает, даже если стоит первым.
      const optionsHtml = opts.map((o, i) => {
        const price = formatPrice(o.priceUsd);
        return `<button class="ytvocab-dialog-option${o.primary ? ' ytvocab-dialog-option--primary' : ''}`
          + `${o.danger ? ' ytvocab-dialog-option--danger' : ''}`
          + `${o.disabled ? ' ytvocab-dialog-option--disabled' : ''}"`
          + ` type="button" data-idx="${i}"${o.disabled ? ' disabled aria-disabled="true"' : ''}>`
          + `<span class="ytvocab-dialog-option-main">`
          + `<span class="ytvocab-dialog-option-label">${escapeHtml(o.label)}</span>`
          + (o.note ? `<span class="ytvocab-dialog-option-note">${escapeHtml(o.note)}</span>` : '')
          + `</span>`
          + (price ? `<span class="ytvocab-dialog-option-price">${escapeHtml(price)}</span>` : '')
          + `</button>`;
      }).join('');

      box.innerHTML =
        (spec.title ? `<div class="ytvocab-dialog-title">${escapeHtml(spec.title)}</div>` : '')
        + (spec.text ? `<div class="ytvocab-dialog-text">${escapeHtml(spec.text)}</div>` : '')
        + `<div class="ytvocab-dialog-options">${optionsHtml}</div>`
        + (spec.footnote ? `<div class="ytvocab-dialog-footnote">${escapeHtml(spec.footnote)}</div>` : '')
        + (dismissible
          ? `<div class="ytvocab-dialog-actions">`
            + `<button class="ytvocab-dialog-cancel" type="button">`
            + `${escapeHtml(spec.cancelLabel || LXT('dialog.cancel'))}</button></div>`
          : '');

      backdrop.appendChild(box);

      const onKey = (e) => {
        if (e.key !== 'Escape' || !dismissible) return;
        // Swallow it: YouTube's own Escape handler would otherwise act on the
        // player underneath while our window is up.
        e.stopPropagation();
        e.preventDefault();
        teardown(null, 'escape');
      };

      current = { backdrop, resolve, onKey };

      box.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest && e.target.closest('.ytvocab-dialog-option');
        if (btn) {
          const idx = Number(btn.dataset.idx);
          const chosen = opts[idx];
          if (chosen && chosen.disabled) return;
          teardown(chosen ? (chosen.id != null ? chosen.id : idx) : null, 'choice');
          return;
        }
        if (e.target && e.target.closest && e.target.closest('.ytvocab-dialog-cancel')) teardown(null, 'cancel');
      });
      // mousedown, not click: a click that STARTED inside the box and ended on
      // the backdrop (text selection drag) must not read as "dismiss".
      backdrop.addEventListener('mousedown', (e) => {
        if (e.target === backdrop && dismissible) teardown(null, 'backdrop');
      });
      document.addEventListener('keydown', onKey, true);

      document.body.appendChild(backdrop);
      // Focus the primary (or first) option so Enter answers the question and
      // the window is reachable from the keyboard.
      try {
        const all = box.querySelectorAll('.ytvocab-dialog-option:not([disabled]):not(.ytvocab-dialog-option--danger)');
        const primary = box.querySelector('.ytvocab-dialog-option--primary:not([disabled])');
        const cancel = box.querySelector('.ytvocab-dialog-cancel');
        (primary || all[0] || cancel).focus();
      } catch (_) {}
    });
  }

  global.LexDialog = {
    ask, dismiss, isOpen, formatPrice,
    lastClose: () => ({ reason: lastClose.reason, seq: lastClose.seq }),
    lastCloseReason: () => lastClose.reason,
  };
})(typeof window !== 'undefined' ? window : globalThis);
