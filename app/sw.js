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

const BUILD = "1798673619";
const FILES = ["./","lex-busy.js?v=1798673619","lex-chat-profile.js?v=1798673619","lex-stop.js?v=1798673619","lex-motion-recorder.js?v=1798673619","lex-motion-watch.js?v=1798673619","wc-log.js?v=1798673619","wc-store.js?v=1798673619","wc-bus.js?v=1798673619","wc-haptics.js?v=1798673619","wc-page-offer.js?v=1798673619","wc-kept-sends.js?v=1798673619","lex-links.js?v=1798673619","lex-tags.js?v=1798673619","lex-markdown.js?v=1798673619","lex-open-markers.js?v=1798673619","wc-ui.js?v=1798673619","model-registry.js?v=1798673619","lex-text-models.js?v=1798673619","lex-draft-box.js?v=1798673619","lex-answer-row.js?v=1798673619","lex-account-events.js?v=1798673619","lex-back.js?v=1798673619","lex-section.js?v=1798673619","lex-skeleton.js?v=1798673619","lex-reads.js?v=1798673619","lex-message.js?v=1798673619","lex-file-attach.js?v=1798673619","lex-news.js?v=1798673619","lex-waiting.js?v=1798673619","lex-send-later.js?v=1798673619","lex-chat-window.js?v=1798673619","lex-chat-menu.js?v=1798673619","lex-person.js?v=1798673619","lex-profi.js?v=1798673619","lex-folders.js?v=1798673619","lex-flow.js?v=1798673619","lex-blocks.js?v=1798673619","lex-blocks-migrate.js?v=1798673619","lex-today.js?v=1798673619","lex-list-order.js?v=1798673619","wc-agent-screen.js?v=1798673619","lex-agent-words.js?v=1798673619","wc-agents.js?v=1798673619","wc-calendar.js?v=1798673619","lex-checklist.js?v=1798673619","wc-shopping.js?v=1798673619","tiptap.js?v=1798673619","lex-doc-editor.js?v=1798673619","lex-doc-session.js?v=1798673619","wc-docs.js?v=1798673619","wc-section-make.js?v=1798673619","lex-chat-money.js?v=1798673619","lex-step-popup.js?v=1798673619","model-picker-dropdown.js?v=1798673619","lex-dictation-catalog.js?v=1798673619","lex-dictation-limit.js?v=1798673619","lex-dictation-wav.js?v=1798673619","lex-dictation-live.js?v=1798673619","lex-dictation-grow.js?v=1798673619","lex-teacher-core.js?v=1798673619","lex-composer-input.js?v=1798673619","lex-composer-box.js?v=1798673619","lex-composer.js?v=1798673619","lex-dictation-bar.js?v=1798673619","lex-live-words.js?v=1798673619","ogg-opus.js?v=1798673619","lex-voice-join.js?v=1798673619","lex-drafts.js?v=1798673619","lex-long-press.js?v=1798673619","lex-brand-mark.js?v=1798673619","lex-settings-fields.js?v=1798673619","lex-billing-gate.js?v=1798673619","lex-error-text.js?v=1798673619","lex-turn-work.js?v=1798673619","lex-voice-events.js?v=1798673619","lex-pulse.js?v=1798673619","lex-mic-watch.js?v=1798673619","lex-word-pick.js?v=1798673619","lex-edge-call.js?v=1798673619","lex-settings-cells.js?v=1798673619","lex-turn-id.js?v=1798673619","lex-turn-follow.js?v=1798673619","lex-apart.js?v=1798673619","lex-web-config.js?v=1798673619","lex-web-auth.js?v=1798673619","wc-history.js?v=1798673619","lex-dictation-relay.js?v=1798673619","lex-direct-mode.js?v=1798673619","lex-direct-providers.js?v=1798673619","wc-backend.js?v=1798673619","wc-attach.js?v=1798673619","wc-wipe.js?v=1798673619","wc-topup.js?v=1798673619","microphone.js?v=1798673619","history-injector.js?v=1798673619","thread-writer.js?v=1798673619","feed-check.js?v=1798673619","telemetry.js?v=1798673619","call-server.js?v=1798673619","voice-tools.js?v=1798673619","gemini-live.js?v=1798673619","spoken-clock.js?v=1798673619","wc-voice-config.js?v=1798673619","wc-voice.js?v=1798673619","wc-voice-screen.js?v=1798673619","wc-mic-card.js?v=1798673619","wc-sidebar.js?v=1798673619","wc-word-pick.js?v=1798673619","wc-lane.js?v=1798673619","wc-thread.js?v=1798673619","wc-dictation-kept.js?v=1798673619","wc-composer.js?v=1798673619","wc-mac-dictation.js?v=1798673619","wc-quick.js?v=1798673619","wc-header.js?v=1798673619","wc-find.js?v=1798673619","wc-settings.js?v=1798673619","lex-name-match.js?v=1798673619","lex-search.js?v=1798673619","lex-go-words.js?v=1798673619","wc-spaces.js?v=1798673619","wc-tab-row.js?v=1798673619","wc-folders.js?v=1798673619","wc-messenger.js?v=1798673619","wc-board-live.js?v=1798673619","wc-board-nav.js?v=1798673619","wc-board-kept.js?v=1798673619","wc-board-open.js?v=1798673619","wc-board-section.js?v=1798673619","wc-board-chat.js?v=1798673619","wc-board-doc.js?v=1798673619","wc-board-unit.js?v=1798673619","wc-places.js?v=1798673619","wc-panel.js?v=1798673619","wc-app.js?v=1798673619","lex-palette.css?v=1798673619","lex-busy.css?v=1798673619","lex-settings-fields.css?v=1798673619","lex-answer-row.css?v=1798673619","lex-links.css?v=1798673619","lex-markdown.css?v=1798673619","lex-section.css?v=1798673619","lex-blocks.css?v=1798673619","lex-skeleton.css?v=1798673619","lex-search.css?v=1798673619","lex-message.css?v=1798673619","lex-turn-work.css?v=1798673619","lex-checklist.css?v=1798673619","lex-news.css?v=1798673619","lex-waiting.css?v=1798673619","lex-profi.css?v=1798673619","lex-person.css?v=1798673619","lex-composer-box.css?v=1798673619","lex-dictation-bar.css?v=1798673619","lex-live-words.css?v=1798673619","lex-send-later.css?v=1798673619","model-picker-dropdown.css?v=1798673619","wc-app.css?v=1798673619","wc-calendar.css?v=1798673619","lex-doc-editor.css?v=1798673619","wc-docs.css?v=1798673619"];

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
