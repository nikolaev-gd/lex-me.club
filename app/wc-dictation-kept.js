// webchat/wc-dictation-kept.js — a recording whose words have not come yet stays in this browser (29.12.2026).
//
// The ordinary dictation asks for its words after Stop: the whole recording goes to the recognizer in one request. A
// request that failed (no network, the recognizer refused) or a window closed before the answer took the recording with it —
// up to half an hour of speech, where a live dictation had left the words grown so far. So the recording is written here —
// as he speaks (tape), and whole before the request (hold) — and leaves with its words. What stays is asked for again when the network is back, when the window is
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
  // Refusals of one recording before it is let go (a recognizer that never takes it) — and not before it is a week old, and
  // said. Every show of the window asks, and every chat kept live in a tile with it: twenty refusals were two or three glances at
  // Lex while the recognizer was down (30.12.2026). A refused one is asked for again in ten minutes, with nobody touching the
  // window too; after the twentieth — once in six hours: an answer that cannot be read is a refusal here and is paid for there.
  // No network is not a refusal.
  const TRIES = 20;
  const KEEP_MS = 7 * 24 * 3600000;
  const AGAIN_MS = 10 * 60000;
  const RARE_MS = 6 * 3600000;
  const rests = (rec) => !!rec.triedAt && Date.now() - rec.triedAt < ((rec.tries || 0) < TRIES ? AGAIN_MS : RARE_MS);
  let opts = null;
  let running = false;
  let again = null;
  function later() { if (!again) again = setTimeout(() => { again = null; run('again'); }, AGAIN_MS + 1000); }

  const store = () => global.WcStore;
  const newId = () => ((global.crypto && global.crypto.randomUUID) ? global.crypto.randomUUID() : String(Date.now()) + Math.random());
  const pieces = (id, n) => Array.from({ length: n || 0 }, (_, k) => `wcDictPiece:${id}:${k}`);
  function alone(id, fn) {
    const locks = global.navigator && global.navigator.locks;
    return locks ? locks.request(PREFIX + id, { ifAvailable: true }, (l) => (l ? fn() : null)) : fn();
  }

  // No network, or it broke on the way (Chrome «Failed to fetch», Safari «Load failed»); nobody signed in yet.
  function offline(err) {
    if (global.navigator && global.navigator.onLine === false) return true;
    return !!err && (err.lexSignIn === true || /failed to fetch|load failed|networkerror|network connection/i.test(String(err.message || err)));
  }

  // ── The recording as it goes (30.12.2026) ──
  // Until its Stop a recording lived in the memory of the window alone: ⌘R, the program quit or put anew, a window that fell took
  // up to half an hour of speech, and nothing was said. Its sound comes here every two seconds, a piece under a name of its own; Stop
  // writes the whole and takes the pieces away in one go (hold), the cross takes them too. A window gone in the middle leaves them, and
  // the next start gets their words. Its lock is held while it records: no other window takes it for one left behind.
  // rec: { key, type, rate — of a WAV: its sound comes as PCM16 } → { add(sound), stop(), names(), kept(), close(), end() }; null — not kept.
  const PIECE_MS = 2000;
  function tape(rec) {
    const locks = global.navigator && global.navigator.locks;
    if (!store() || !locks) return null;
    const id = newId();
    const row = { key: rec.key, type: rec.type, rate: rec.rate || 0, at: Date.now(), durationMs: 0, tries: 0, pieces: 0 };
    let sound = [], since = Date.now(), over = false, release = null, written = 0;
    locks.request(PREFIX + id, () => (over ? null : new Promise((r) => { release = r; }))).catch((err) => { fault('the lock of a recording', err); });
    async function write() {
      if (over || !sound.length) return;
      const part = sound;
      sound = []; since = Date.now();
      const n = row.pieces; row.pieces += 1;
      try {
        // PCM without a wait: the last piece of a page that goes (pagehide) is given to the base before it is gone.
        const bytes = row.rate ? global.LexDictationWav.join(part).buffer : await new Blob(part).arrayBuffer();
        if (over) return;
        Object.assign(row, { key: rec.key, durationMs: Date.now() - row.at });
        await store().run('readwrite', (st) => {
          st.put(bytes, `wcDictPiece:${id}:${n}`);
          st.put({ ...row }, PREFIX + id);
          if (st.transaction.commit) st.transaction.commit();
        });
        written += 1;
      } catch (err) { fault('the recording is not kept as it goes', err); }
    }
    global.addEventListener('pagehide', write);
    const stop = () => { over = true; global.removeEventListener('pagehide', write); };   // no piece is written after it
    const close = () => { stop(); if (release) release(); };
    return {
      stop,
      add(s) { if (over) return; sound.push(s); if (Date.now() - since >= PIECE_MS) write(); },
      names: () => [PREFIX + id, ...pieces(id, row.pieces)],
      kept: () => written > 0,
      close,
      end() { close(); store().removeQuiet(this.names()).catch((err) => { fault('the kept recording was not removed', err); }); },
    };
  }

  // rec: { key — the chat of the field it was said into, durationMs, blob, tape }. ask(rec) → its words; throws — the recording
  // stays, and the error goes on to the caller (`lexNotKept` on it — the browser did not take the recording: it is not here).
  function hold(rec, ask) {
    const id = newId();
    if (!store()) return ask(rec);
    const row = { key: rec.key, durationMs: rec.durationMs, type: rec.blob.type, at: Date.now(), tries: 0 };
    if (rec.tape) rec.tape.stop();
    const write = async () => {
      try {
        if (!row.bytes) row.bytes = await rec.blob.arrayBuffer();
        // Quietly: the word of a change would carry the whole recording to every window and every chat kept live.
        await store().run('readwrite', (st) => { st.put(row, PREFIX + id); if (rec.tape) rec.tape.names().forEach((k) => st.delete(k)); });
        if (rec.tape) rec.tape.close();
        return true;
      } catch (e) { console.warn('[Lex] dict kept: not written:', e && e.message); return false; }
    };
    return new Promise((words, refused) => {
      alone(id, async () => {
        const kept = write();
        try { words(await ask(rec)); } catch (err) {   // the words go on at once: they do not wait for the browser's disk
          if (!await kept) {   // the whole did not go in: its pieces stay, if there are any
            if (rec.tape) rec.tape.close();
            if (!(rec.tape && rec.tape.kept()) && err && typeof err === 'object') err.lexNotKept = true;
          }
          else if (rec.key !== row.key) { row.key = rec.key; await write(); }   // a new chat got its key meanwhile
          if (!offline(err)) later();
          refused(err);
          return;
        }
        if (!await kept && rec.tape) rec.tape.end();
        await store().removeQuiet(PREFIX + id).catch((err) => { fault('the kept recording was not removed', err); });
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
          if (!rec || !(rec.bytes || rec.pieces)) return;
          const parts = pieces(name.slice(PREFIX.length), rec.pieces);
          const gone = () => store().removeQuiet([name, ...parts]);
          if (rests(rec)) { later(); return; }
          let text = '';
          try {
            const sound = rec.bytes ? [rec.bytes] : await store().get(parts).then((got) => parts.map((k) => got[k]).filter(Boolean));
            const blob = new Blob(rec.rate ? [global.LexDictationWav.ofPcm(await new Blob(sound).arrayBuffer(), rec.rate)] : sound, { type: rec.type });
            text = await opts.ask({ key: rec.key, durationMs: rec.durationMs, blob });
          } catch (err) {
            if (offline(err)) return;
            rec.tries = (rec.tries || 0) + 1;
            rec.triedAt = Date.now();
            if (rec.tries >= TRIES && Date.now() - rec.at > KEEP_MS) { await gone(); if (opts.gone) opts.gone(rec); return; }
            await store().putQuiet({ [name]: rec });
            later();
            return;
          }
          console.debug(`[Lex] dict kept: ${String(text || '').length} chars for its chat`);
          // The words first, then the sound goes: a window closed between the two has them twice, not never.
          if (text) opts.land(rec.key, text);
          await gone();
        });
      }
    } catch (e) {
      console.warn('[Lex] dict kept:', e && e.message);
    } finally { running = false; }
  }

  // o: { ask(rec) → words, land(key, words), gone(rec) — a recording let go without its words }.
  function start(o) {
    const first = !opts;
    opts = o;
    if (!first) return;
    global.addEventListener('online', () => { run('network'); });
    global.document.addEventListener('visibilitychange', () => { if (global.document.visibilityState === 'visible') run('shown'); });
    run('start');
  }

  global.WcDictationKept = Object.freeze({ hold, tape, start, run, offline });
})(typeof self !== 'undefined' ? self : globalThis);
