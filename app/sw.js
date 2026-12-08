// sw.js — the page of Lex kept on the device (a service worker): the page and its own files open
// from here, with no question to the network, from the second opening on. lex-reads.js keeps the
// screens' data on the device; this keeps the code. docs/spec/90-release.md.
//
// The build (dev-tools/build-webchat.mjs) writes BUILD and FILES below: the stamp of this version
// and every file index.html loads, under the very address it loads it by, the page itself first.
// Installed, the worker takes the whole version into a cache of its own; then the page and its
// files come from that cache. A new version is a new sw.js: the browser asks the server for it at
// every opening of the page and whenever the page shows again (the page calls update), past every
// cache. The new worker takes its whole version while the page works on, then takes over, and the
// page opens with it the next time. Two versions are kept, so an old page still running finds a
// file it asks for late. A version that failed to come whole is not installed: the old one stays.
//
// Without a build — the stand of a helper (webchat-serve.mjs) — FILES is empty and the worker
// stands aside: a stand always serves its files as they are on the disk.
'use strict';

const BUILD = "1796768201";
const FILES = ["./","lex-busy.js?v=1796768201","lex-chat-profile.js?v=1796768201","lex-stop.js?v=1796768201","lex-motion-recorder.js?v=1796768201","lex-motion-watch.js?v=1796768201","wc-log.js?v=1796768201","wc-store.js?v=1796768201","wc-bus.js?v=1796768201","wc-haptics.js?v=1796768201","lex-links.js?v=1796768201","lex-tags.js?v=1796768201","lex-markdown.js?v=1796768201","lex-open-markers.js?v=1796768201","wc-ui.js?v=1796768201","model-registry.js?v=1796768201","lex-draft-box.js?v=1796768201","lex-answer-row.js?v=1796768201","lex-speak.js?v=1796768201","lex-account-events.js?v=1796768201","lex-back.js?v=1796768201","lex-section.js?v=1796768201","lex-tiles.js?v=1796768201","lex-skeleton.js?v=1796768201","lex-reads.js?v=1796768201","lex-message.js?v=1796768201","lex-file-attach.js?v=1796768201","lex-news.js?v=1796768201","lex-send-later.js?v=1796768201","lex-chat-window.js?v=1796768201","lex-chat-menu.js?v=1796768201","lex-person.js?v=1796768201","lex-profi.js?v=1796768201","lex-folders.js?v=1796768201","lex-flow.js?v=1796768201","lex-board.js?v=1796768201","lex-today.js?v=1796768201","lex-list-order.js?v=1796768201","wc-agent-screen.js?v=1796768201","lex-agent-words.js?v=1796768201","wc-agents.js?v=1796768201","wc-calendar.js?v=1796768201","lex-checklist.js?v=1796768201","wc-shopping.js?v=1796768201","tiptap.js?v=1796768201","lex-doc-editor.js?v=1796768201","lex-doc-session.js?v=1796768201","wc-docs.js?v=1796768201","wc-section-make.js?v=1796768201","lex-chat-money.js?v=1796768201","lex-step-popup.js?v=1796768201","model-picker-dropdown.js?v=1796768201","lex-dictation-catalog.js?v=1796768201","lex-dictation-limit.js?v=1796768201","lex-dictation-wav.js?v=1796768201","lex-dictation-live.js?v=1796768201","lex-dictation-grow.js?v=1796768201","lex-teacher-core.js?v=1796768201","lex-composer-input.js?v=1796768201","lex-composer-box.js?v=1796768201","lex-composer.js?v=1796768201","lex-dictation-bar.js?v=1796768201","lex-drafts.js?v=1796768201","lex-long-press.js?v=1796768201","lex-brand-mark.js?v=1796768201","lex-settings-fields.js?v=1796768201","lex-billing-gate.js?v=1796768201","lex-error-text.js?v=1796768201","lex-turn-work.js?v=1796768201","lex-voice-events.js?v=1796768201","lex-pulse.js?v=1796768201","lex-mic-watch.js?v=1796768201","lex-word-pick.js?v=1796768201","lex-edge-call.js?v=1796768201","lex-settings-cells.js?v=1796768201","lex-action-presets.js?v=1796768201","lex-turn-id.js?v=1796768201","lex-turn-follow.js?v=1796768201","lex-apart.js?v=1796768201","lex-web-config.js?v=1796768201","lex-web-auth.js?v=1796768201","wc-history.js?v=1796768201","lex-dictation-relay.js?v=1796768201","lex-direct-mode.js?v=1796768201","lex-direct-providers.js?v=1796768201","wc-backend.js?v=1796768201","wc-attach.js?v=1796768201","wc-wipe.js?v=1796768201","wc-topup.js?v=1796768201","microphone.js?v=1796768201","history-injector.js?v=1796768201","thread-writer.js?v=1796768201","feed-check.js?v=1796768201","telemetry.js?v=1796768201","call-server.js?v=1796768201","voice-tools.js?v=1796768201","gemini-live.js?v=1796768201","spoken-clock.js?v=1796768201","wc-voice-config.js?v=1796768201","wc-voice.js?v=1796768201","wc-voice-screen.js?v=1796768201","wc-mic-card.js?v=1796768201","wc-sidebar.js?v=1796768201","wc-word-pick.js?v=1796768201","wc-lane.js?v=1796768201","wc-thread.js?v=1796768201","wc-composer.js?v=1796768201","wc-mac-dictation.js?v=1796768201","wc-quick.js?v=1796768201","wc-header.js?v=1796768201","wc-find.js?v=1796768201","wc-settings.js?v=1796768201","lex-name-match.js?v=1796768201","lex-search.js?v=1796768201","wc-spaces.js?v=1796768201","wc-tab-row.js?v=1796768201","wc-folders.js?v=1796768201","wc-messenger.js?v=1796768201","wc-board-live.js?v=1796768201","wc-board-nav.js?v=1796768201","wc-board-kept.js?v=1796768201","wc-board-open.js?v=1796768201","wc-board-section.js?v=1796768201","wc-board-chat.js?v=1796768201","wc-board-doc.js?v=1796768201","wc-board-unit.js?v=1796768201","wc-board-add.js?v=1796768201","wc-app.js?v=1796768201","lex-palette.css?v=1796768201","lex-busy.css?v=1796768201","lex-settings-fields.css?v=1796768201","lex-answer-row.css?v=1796768201","lex-speak.css?v=1796768201","lex-links.css?v=1796768201","lex-markdown.css?v=1796768201","lex-section.css?v=1796768201","lex-tiles.css?v=1796768201","lex-skeleton.css?v=1796768201","lex-search.css?v=1796768201","lex-message.css?v=1796768201","lex-turn-work.css?v=1796768201","lex-checklist.css?v=1796768201","lex-news.css?v=1796768201","lex-profi.css?v=1796768201","lex-person.css?v=1796768201","lex-composer-box.css?v=1796768201","lex-dictation-bar.css?v=1796768201","lex-send-later.css?v=1796768201","model-picker-dropdown.css?v=1796768201","wc-app.css?v=1796768201","wc-calendar.css?v=1796768201","lex-doc-editor.css?v=1796768201","wc-docs.css?v=1796768201"];

const PREFIX = 'lex-app-';
const CACHE = PREFIX + BUILD;
const KEEP = 2;
// What is taken into the cache when asked for late: code and pictures, never data.
const CODE = /\.(?:js|css|wasm|svg|png|woff2?)$/;

self.addEventListener('install', (e) => {
  if (!FILES.length) { self.skipWaiting(); return; }
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // The caches come in the order they were made: this version and the one before it stay.
    const ours = (await caches.keys()).filter((n) => n.startsWith(PREFIX));
    const keep = FILES.length ? ours.slice(-KEEP) : [];
    if (FILES.length && !keep.includes(CACHE)) keep.push(CACHE);
    await Promise.all(ours.filter((n) => !keep.includes(n)).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  if (!FILES.length) return;
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  if (url.pathname === new URL('sw.js', scope).pathname) return;
  if (req.mode === 'navigate') {
    // The page itself, of this version, from the device.
    e.respondWith(caches.open(CACHE)
      .then((c) => c.match(FILES[0]))
      .then((hit) => hit || fetch(req)));
    return;
  }
  if (!CODE.test(url.pathname)) return;
  e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((resp) => {
    if (resp.ok && resp.type === 'basic') {
      const copy = resp.clone();
      caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
    }
    return resp;
  })));
});
