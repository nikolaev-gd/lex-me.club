// lex-debug.js — the single gate for verbose logging in the Lex extension.
//
// WHY. The extension used to print ~326 console.log lines unconditionally, and
// the context traces stringified the ENTIRE outgoing request body — system
// prompt, the whole chat history, the video transcript. For a real user that is
// noise in their console plus their own text sitting in an open browser window.
//
// WHAT IT DOES.
//   console.log            → lexLog()           silent by default
//   full request bodies    → guarded by lexDebug.enabled, silent by default
//   console.warn / .error  → NOT touched, they always print
// Warn and error are the trail we need when something actually breaks at a
// user's machine, so they stay unconditional.
//
// HOW TO TURN LOGGING BACK ON.
//   Permanently (the intended way): flip LEX_DEBUG_LOGGING below to true and
//   reload the extension. That is the whole switch — there is no UI checkbox.
//   For one debugging session: call lexDebug.enable() in the console of the
//   realm you care about (or via sw_eval for the service worker). It flips that
//   realm live, no edit and no reload; the next reload returns to the constant.
//   Each realm has its OWN copy — enabling in the service worker does not
//   enable it on the page.
//
// SAFE BY DEFAULT. Two properties on purpose:
//   1. The default is silence. Forget to set anything and the extension is
//      quiet; it can never fall back to "print everything".
//   2. lexLog is a BARE global, deliberately not guarded by `typeof`. If this
//      file is ever missing from a realm, every call site throws ReferenceError
//      immediately and loudly during development instead of silently doing
//      something else in production. That is why this file must be registered
//      FIRST in every realm — see the table below.
//
// WHERE IT IS REGISTERED (every realm that logs needs its own copy):
//   service worker      background.js       importScripts('lex-debug.js') first
//                                           (also covers chat-history-server.js)
//   content scripts     manifest.json       content_scripts[0].js, first entry
//   page MAIN world     manifest.json       content_scripts[1].js, before injected.js
//   superchat           background.js       STANDALONE_CHAT_DEPS, first entry
//   popup / login frame / call-io viewer    before their own script
//
// NOTE FOR chrome.scripting.executeScript({func}): a func: body is serialized
// and runs in another realm WITHOUT this closure. Never call lexLog inside one —
// it would throw in a console we do not watch. Use console.warn there.

(function (global) {
  'use strict';

  // ─── THE SWITCH ─────────────────────────────────────────────────────────
  // false — the extension is quiet (production default).
  // true  — every lexLog line prints AND the full request bodies are traced.
  const LEX_DEBUG_LOGGING = false;
  // ────────────────────────────────────────────────────────────────────────

  const noop = function () {};

  // .bind(console) rather than a wrapping arrow on purpose: bound natives keep
  // the real call site in DevTools, so all 326 lines still point at their own
  // file:line. An arrow wrapper would re-attribute every one of them to this
  // file and make the logs useless for the thing they exist for.
  const real = {
    log: console.log.bind(console),
    info: console.info.bind(console),
    debug: console.debug.bind(console),
  };

  // Current state lives in closure variables, not on the exported object, so
  // nothing outside this file can flip the gate by assignment.
  let on = false;
  let current = noop;

  const api = {
    // Read this before doing expensive work that only feeds a log — the request
    // body traces stringify megabytes of history and must not run when quiet.
    get enabled() { return on; },
    get log() { return current; },
    get info() { return on ? real.info : noop; },
    get debug() { return on ? real.debug : noop; },
    enable() { apply(true); },
    disable() { apply(false); },
  };

  function apply(next) {
    on = !!next;
    current = on ? real.log : noop;
  }

  apply(LEX_DEBUG_LOGGING);

  // Exposed as non-writable accessors. In the MAIN world this file shares a
  // global with youtube.com's own scripts, and lexLog receives extension text —
  // a getter with no setter means a page script cannot swap it for a collector.
  // (It can still call lexDebug.enable(), but everything injected.js logs is
  // data the page already owns; the request-body traces live in the service
  // worker and the isolated world, out of the page's reach.)
  Object.defineProperty(global, 'lexLog', {
    get() { return current; },
    configurable: false,
  });
  Object.defineProperty(global, 'lexDebug', {
    value: Object.freeze(api),
    writable: false,
    configurable: false,
  });
})(typeof self !== 'undefined' ? self : globalThis);
