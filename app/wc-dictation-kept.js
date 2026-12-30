// webchat/wc-dictation-kept.js — a recording whose words have not come yet stays in this browser (29.12.2026).
//
// The ordinary dictation asks for its words after Stop: the whole recording goes to the recognizer in one request. A
// request that failed (no network, the recognizer refused) or a window closed before the answer took the recording with it —
// up to half an hour of speech, where a live dictation had left the words grown so far. So the recording is written here
// before the request and leaves with its words. What stays is asked for again when the network is back, when the window is
// shown and when the page starts, and its words land in the field (the draft) of the chat they were said for. The twin on the
// iPhone — `DictationTapes` (ios/Lex/Lex/DictationTape.swift).
//
// It lies in WcStore under names of its own, as bytes and not as a Blob (Safari's private window takes no Blob into its
// store): a change of the person wipes it with the rest (wc-wipe.js). One window works on a
// recording at a time, by a lock of the browser (navigator.locks): the lock lives as long as its window, so the recording of a
// closed window is free for the next one. The log has lengths only, never the words.
(function (global) {
  'use strict';

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('dictation: ' + place, err, code); };

  const PREFIX = 'wcDictKept:';
  // Refusals of one recording before it is let go (a recognizer that never takes it). No network is not a refusal.
  const TRIES = 20;
  let opts = null;
  let running = false;

  const store = () => global.WcStore;
  function alone(id, fn) {
    const locks = global.navigator && global.navigator.locks;
    return locks ? locks.request(PREFIX + id, { ifAvailable: true }, (l) => (l ? fn() : null)) : fn();
  }

  // No network, or it broke on the way (Chrome «Failed to fetch», Safari «Load failed»); nobody signed in yet.
  function offline(err) {
    if (global.navigator && global.navigator.onLine === false) return true;
    return !!err && (err.lexSignIn === true || /failed to fetch|load failed|networkerror|network connection/i.test(String(err.message || err)));
  }

  // rec: { key — the chat of the field it was said into, durationMs, blob }. ask(rec) → its words; throws — the recording
  // stays, and the error goes on to the caller (`lexNotKept` on it — the browser did not take the recording: it is not here).
  function hold(rec, ask) {
    const id = (global.crypto && global.crypto.randomUUID) ? global.crypto.randomUUID() : String(Date.now()) + Math.random();
    if (!store()) return ask(rec);
    const row = { key: rec.key, durationMs: rec.durationMs, type: rec.blob.type, at: Date.now(), tries: 0 };
    const write = async () => {
      try {
        if (!row.bytes) row.bytes = await rec.blob.arrayBuffer();
        await store().set({ [PREFIX + id]: row });
        return true;
      } catch (e) { console.warn('[Lex] dict kept: not written:', e && e.message); return false; }
    };
    return new Promise((words, refused) => {
      alone(id, async () => {
        const kept = write();
        try { words(await ask(rec)); } catch (err) {   // the words go on at once: they do not wait for the browser's disk
          if (!await kept) { if (err && typeof err === 'object') err.lexNotKept = true; }
          else if (rec.key !== row.key) { row.key = rec.key; await write(); }   // a new chat got its key meanwhile
          refused(err);
          return;
        }
        await kept;
        await store().remove(PREFIX + id).catch((err) => { fault('the kept recording was not removed', err); });
      }).catch(refused);
    });
  }

  // What is left, the oldest first.
  async function run(why) {
    if (running || !opts || !store() || (global.navigator && global.navigator.onLine === false)) return;
    running = true;
    try {
      const names = (await store().keys()).filter((k) => k.startsWith(PREFIX));
      if (!names.length) return;
      const all = await store().get(names);
      names.sort((a, b) => ((all[a] && all[a].at) || 0) - ((all[b] && all[b].at) || 0));
      console.debug(`[Lex] dict kept: ${names.length} (${why})`);
      for (const name of names) {
        await alone(name.slice(PREFIX.length), async () => {
          const rec = await store().one(name, null);   // another window may have had it meanwhile
          if (!rec || !rec.bytes) return;
          let text = '';
          try { text = await opts.ask({ key: rec.key, durationMs: rec.durationMs, blob: new Blob([rec.bytes], { type: rec.type }) }); } catch (err) {
            if (offline(err)) return;
            rec.tries = (rec.tries || 0) + 1;
            if (rec.tries >= TRIES) await store().remove(name); else await store().set({ [name]: rec });
            return;
          }
          await store().remove(name);
          console.debug(`[Lex] dict kept: ${String(text || '').length} chars for its chat`);
          if (text) opts.land(rec.key, text);
        });
      }
    } catch (e) {
      console.warn('[Lex] dict kept:', e && e.message);
    } finally { running = false; }
  }

  // o: { ask(rec) → words, land(key, words) }.
  function start(o) {
    const first = !opts;
    opts = o;
    if (!first) return;
    global.addEventListener('online', () => { run('network'); });
    global.document.addEventListener('visibilitychange', () => { if (global.document.visibilityState === 'visible') run('shown'); });
    run('start');
  }

  global.WcDictationKept = Object.freeze({ hold, start, run, offline });
})(typeof self !== 'undefined' ? self : globalThis);
