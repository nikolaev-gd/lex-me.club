// wc-page-offer.js — «A new version of Lex is ready · Update» (30.12.2026).
//
// A window takes a new page by itself only when nothing goes on in it (wc-app.js applyNewPage): no answer comes in any chat of
// the account, no words stand in a field. Gennady keeps several long answers going and a letter half written, so his window
// stood on the former version for as long as they lasted, without a word: on 29.12.2026 he looked for Opus 5.6 in it and it was
// not there. His «да» of 30.12.2026 is on a button for that case, and only for it.
//
// The offer is the common line at the bottom with one word to press (В7.17). It comes when the new page has waited a minute,
// and again when he comes back to the window, at most once in five minutes. The press takes the page at once: an answer goes on
// on the server and is read again, the words typed are drafts. While a reload would lose something — a call, words being
// dictated, a recording, files not sent, a turn waiting for its place — it does not come, and the page waits as before.
//
// No DOM and no page here, only when to say it: dev-tools/test-page-offer.mjs.
(function (global) {
  'use strict';

  const AFTER_MS = 60000;
  const AGAIN_MS = 5 * 60000;
  const SHOWN_MS = 15000;

  /** pending() — a new page waits; seen() — the window is on the screen; loses() — a reload now would lose something;
   *  say(shownMs) — show the line. */
  function create(o) {
    const now = o.now || (() => Date.now());
    const later = o.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    let since = null;    // the page waits from this moment
    let said = null;     // the last time the line stood
    let armed = false;

    function look() {
      if (!o.pending()) { since = null; said = null; return; }
      if (since == null) since = now();
      const left = Math.max(since + AFTER_MS - now(), said == null ? 0 : said + AGAIN_MS - now());
      if (left > 0) { arm(left); return; }
      if (!o.seen()) return;   // nobody looks: back() asks again
      // A call or a recording: asked again a little later, the line is not lost with it.
      if (o.loses()) { arm(5000); return; }
      said = now();
      o.say(SHOWN_MS);
    }
    function arm(ms) {
      if (armed) return;
      armed = true;
      later(() => { armed = false; look(); }, ms);
    }
    return {
      /** The new page was not taken: the window is busy. */
      waits: () => look(),
      /** He came back to the window. */
      back: () => { if (o.pending()) look(); },
    };
  }

  global.WcPageOffer = { create, AFTER_MS, AGAIN_MS, SHOWN_MS };
})(typeof window !== 'undefined' ? window : globalThis);
