// webchat/wc-mac-dictation.js — the agent Scribe (key `dictation`, before 26.11.2026 «Диктовка») on the Mac: recording
// and recognition for the Mac program (2026-11-25, Gennady: Scribe moves into Lex as a separate agent with its own
// settings; 26.11.2026 the contract «Scribe в Lex»: three recognizers, the history in the agent's screen).
//
// ── Who does what ───────────────────────────────────────────────────────────
// The Mac program (macos/Sources/LexShell/Dictation*.swift) owns what a page cannot: the global keys (right Cmd+Space,
// right Opt+Space), the pill «В эфире», the dot at the mouse, the paste into the field of another program — and, since
// 26.11.2026, the microphone for every recognizer that takes a file: it records from the press itself, as Scribe did
// (the page's getUserMedia woke up late and the first words were lost), and keeps the file on disk. This page owns
// the rest — the recognizer and the text, and the microphone of a LIVE recognizer — with the same parts as the
// microphone of the field (wc-composer.js): the recognizer catalog (lex-dictation-catalog.js), a file or a live
// session (lex-dictation-live.js), the direct mode (the sound goes from the Mac straight to the provider,
// LexDirectProviders through WC_DICTATE / LEX_DICTATION_LIVE_*). Its recognizer and knobs are the AGENT's (the base,
// supabase/functions/dictation-agent), not the chat microphone's; its money belongs to no conversation (noChat).
//
// ── The words between them ───────────────────────────────────────────────────
// Mac → page: feed(id, piece) · recognize({clientId, app, appId, mimeType, durationMs, at, reason, retry?, parts?}) —
//   a file the Mac recorded itself (every recognizer that takes a file); a WAV longer than 6 minutes comes as parts
//   [{id, mimeType, durationMs}] (each fed under its own id), recognized at once with one ref, a failed part tried once
//   more, the texts joined by a space into one row (Scribe's `_ms_split_wav`); retry — «Recognize again» of the
//   history, the same row; log({clientId, status, at, audioMs, …}) — a row without a recognition (pending at the
//   press, cancelled, interrupted); drop(id, why?) — ✕ while recognizing: the row says «cancelled» at once, a text that
//   comes later is saved into it (ok) and not pasted (word `late`); why 'aside' — a recovery stepped aside, its answer
//   is dropped;
//   toast(text, error?) — a line from the Mac (no recording on this Mac; «Saved to Downloads» is not an error);
//   audioFeed(id, piece, done, mime, err) — the recording for the player of a history row, asked by audio(id) → blob
//   URL (act dictation.audio, 29.11.2026); recognize's `choice` (ms-smart, ms-verbatim, gpt) — the recognizer picked in
//   the row's menu, this run only; a retry that got no text leaves the row as it was; shellChanged() — `__lexShell` changed (the keys);
//   start({clientId, app, appId}) · stop() · cancel() — a LIVE recognizer, the page records; settings().
// Page → Mac: lexshell.postMessage({word: 'dictation', event, …}):
//   settings {keys_on, model, live, wavRate, maxRecordMs} — the agent's settings and the recognizer's route (read on
//                                   load and after every dictation): the Mac picks WAV / m4a before the press;
//   state {phase}                 — live only: 'recording', 'busy' (recognizing), 'idle';
//   level {v}                     — live only: the loudness 0…1, 20 times a second while recording;
//   alarm {kind}                  — live only: 'nosound' (the microphone ended or went mute), 'quiet' (12 s at the floor);
//   result {clientId, text}       — the text to paste; error {clientId, message} — no text, and why;
//   late {clientId, text}         — the text of a dictation ✕ had dropped: into its note, not pasted.
// The rows go to the base's log (op «put») under the dictation's client_id: `pending` at the press, then the end
// (ok, empty, cancelled, failed) — the base keeps the first `at` and never lets a late `pending` spoil an end.
// `device` is this Mac (`__lexShell.device`: kenneth, alexandra), `style` the mode of Microsoft (knobs.mode).
// recipe() — the body the next press sends, for the direct mode's warm (wc-backend.js): the same model and knobs.
//
// Active only inside the Mac program that says so (window.__lexShell.dictation), and never in a window of one chat.
(function (global) {
  'use strict';

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('dictation: ' + place, err, code); };

  const shell = global.__lexShell;
  if (!shell || shell.platform !== 'macos' || !shell.dictation || shell.solo) return;

  const TAG = '[wc-mac-dictation]';
  const DEVICE = typeof shell.device === 'string' && shell.device ? shell.device : 'mac';
  const QUIET_DB = -55;          // the floor: below it a level counts as silence
  const QUIET_ALARM_MS = 12000;  // so long at the floor — «Микрофон?»
  const LEVEL_MS = 50;           // 20 times a second

  function tell(event, more) {
    try { global.webkit.messageHandlers.lexshell.postMessage(Object.assign({ word: 'dictation', event }, more || {})); }
    catch (e) { console.warn(TAG, 'shell:', e && e.message); }
  }

  // ── The agent's settings (the base) ─────────────────────────────────────────
  let settings = null;
  let settingsAt = 0;
  async function readSettings(fresh) {
    if (!fresh && settings && Date.now() - settingsAt < 60000) return settings;
    try {
      const r = await global.WcHistory.dictationAgent({ op: 'settings' });
      const was = settings ? JSON.stringify([settings.model, settings.knobs]) : null;
      settings = { model: r.model || null, knobs: (r.knobs && typeof r.knobs === 'object') ? r.knobs : {}, keys_on: !!r.keys_on, version: r.version };
      settingsAt = Date.now();
      // Another recognizer or other knobs: the direct mode fetches the recipe of the next press now (wc-backend.js warm).
      if (was !== null && was !== JSON.stringify([settings.model, settings.knobs]) && global.WcDirect && global.WcDirect.ready) {
        global.WcDirect.ready().then((dm) => dm.warm()).catch((err) => { fault('the recipe ahead of the press', err); });
      }
      // The Mac records the file itself from the press (Dictation.swift): it must know the format before it.
      let route = null;
      try { route = await global.LexDictationCatalog.route(settings.model, global.LexModelRegistry.defaultDictationModel); }
      catch (e) { console.warn(TAG, 'route:', e && e.message); }
      const ok = !!(route && route.ok);
      tell('settings', { keys_on: settings.keys_on, model: ok ? route.model : settings.model, live: ok ? !!route.live : false,
        wavRate: ok && route.wavRate ? route.wavRate : null, maxRecordMs: ok && route.maxRecordMs ? route.maxRecordMs : null });
    } catch (e) {
      console.warn(TAG, 'settings:', e && e.message);
    }
    return settings || { model: null, knobs: {}, keys_on: false };
  }

  // The provider by the recognizer's name, for the log: the catalog does not carry it.
  function providerOf(model) {
    const m = String(model || '').toLowerCase();
    if (m.startsWith('mai-')) return 'microsoft';
    if (m.startsWith('gpt') || m.includes('whisper')) return 'openai';
    if (m.startsWith('gemini') || m.startsWith('chirp')) return 'google';
    if (m.startsWith('nova') || m.includes('deepgram')) return 'deepgram';
    if (m.startsWith('scribe') || m.includes('eleven')) return 'elevenlabs';
    return null;
  }

  // What the next press sends (model and knobs as recognize() sends them): the recipe of the direct mode, warm ahead.
  async function recipe() {
    const s = await readSettings(false);
    const route = await global.LexDictationCatalog.route(s.model, global.LexModelRegistry.defaultDictationModel);
    if (!route || !route.ok) return null;
    return route.live ? { kind: 'dictation-live', body: { model: route.model, knobs: s.knobs || {} } }
      : { kind: 'dictation', body: { model: route.model, knobs: s.knobs || {} } };
  }

  // ── One dictation ───────────────────────────────────────────────────────────
  let cur = null;   // { clientId, app, appId, at, stream, rec, live, chunks, route, dict, meter, cancelled }

  function meter(stream) {
    let ctx, an, timer;
    let quietSince = Date.now();
    let quietTold = false;
    try {
      ctx = new (global.AudioContext || global.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(stream);
      an = ctx.createAnalyser();
      an.fftSize = 1024;
      src.connect(an);
    } catch (e) { console.warn(TAG, 'meter:', e && e.message); }
    const buf = an ? new Float32Array(an.fftSize) : null;
    timer = setInterval(() => {
      if (!an) return;
      an.getFloatTimeDomainData(buf);
      let s = 0;
      for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      const db = 20 * Math.log10(Math.sqrt(s / buf.length) || 1e-9);
      const v = Math.max(0, Math.min(1, (db - QUIET_DB) / 40));
      tell('level', { v: Math.round(v * 100) / 100 });
      if (db > QUIET_DB) { quietSince = Date.now(); quietTold = false; }
      else if (!quietTold && Date.now() - quietSince > QUIET_ALARM_MS) { quietTold = true; tell('alarm', { kind: 'quiet' }); }
    }, LEVEL_MS);
    stream.getAudioTracks().forEach((t) => {
      t.addEventListener('ended', () => tell('alarm', { kind: 'nosound' }));
      t.addEventListener('mute', () => tell('alarm', { kind: 'nosound' }));
    });
    return { close() { clearInterval(timer); try { ctx && ctx.close(); } catch (_) { /* noop */ } } };
  }

  function release(d) {
    if (d.meter) d.meter.close();
    if (d.stream) d.stream.getTracks().forEach((t) => t.stop());
  }

  async function journal(d, status, extra) {
    const row = Object.assign({
      client_id: d.clientId, at: new Date(d.at).toISOString(), ended_at: new Date().toISOString(), status,
      audio_ms: d.audioMs != null ? d.audioMs : null, recognizer: providerOf(d.model), model: d.model || null,
      app: d.app || null, app_id: d.appId || null, device: DEVICE, source: 'mac', style: d.style !== undefined ? d.style : styleOf(d.model),
      seconds: d.stoppedAt ? Math.round((Date.now() - d.stoppedAt) / 100) / 10 : null,
    }, extra || {});
    if (status === 'pending') { delete row.ended_at; delete row.seconds; delete row.audio_ms; }
    Object.keys(row).forEach((k) => { if (row[k] === null || row[k] === undefined) delete row[k]; });
    // A recognized retry clears the reason of the failure before it («interrupted»): the base keeps a reason not sent.
    if (status === 'ok' && !('reason' in row)) row.reason = null;
    try { await global.WcHistory.dictationAgent({ op: 'put', dictation: row }); }
    catch (e) { console.warn(TAG, 'log:', e && e.message); }
  }

  // The mode of Microsoft for the row (knobs.mode of the agent): smart or verbatim; other recognizers have none.
  function styleOf(model) {
    if (providerOf(model) !== 'microsoft') return null;
    const m = settings && settings.knobs && settings.knobs.mode;
    return m === 'verbatim' ? 'verbatim' : m === 'smart' ? 'smart' : null;
  }

  // The history row that said «Recognizing…» after a «Recognize again» (wc-agent-screen.js) hears the end — after the
  // row is written (04.12.2026: the word came before the write, the screen painted its old lines, «Cancelled» stayed).
  function told(d, ok) {
    if (!d.retry) return;
    try { global.dispatchEvent(new CustomEvent('lex-mac-dictation', { detail: { id: d.clientId, done: true, ok } })); } catch (_) { /* noop */ }
  }

  function finish(d, text, err) {
    if (cur === d) cur = null;
    tell('state', { phase: 'idle' });
    // «Recognize again» that did not get a text leaves the row as it was (its text, its state): the answer of before is
    // not lost to a failed retry (29.11.2026; MacWhisper keeps the original until the new run succeeds).
    if (d.retry && (d.cancelled || err || !text)) {
      if (!d.cancelled) tell('error', { clientId: d.clientId, message: err ? String(err) : 'Nothing was recognised' });
      if (!d.cancelled && !d.auto) toast(err ? `Not recognized again: ${String(err).slice(0, 160)}` : 'Nothing was recognised', true);
      told(d, false);
      return;
    }
    if (d.cancelled) { journal(d, 'cancelled'); return; }
    let written;
    // The text goes to the Mac first (the paste waits for nothing), the row after it.
    if (err) {
      tell('error', { clientId: d.clientId, message: String(err) });
      written = journal(d, 'failed', { reason: String(err).slice(0, 500) });
    } else if (!text) {
      tell('error', { clientId: d.clientId, message: 'Nothing was recognised' });
      written = journal(d, 'empty');
    } else {
      tell('result', { clientId: d.clientId, text });
      written = journal(d, 'ok', { text });
    }
    Promise.resolve(written).then(() => told(d, !err && !!text));
    readSettings(true);
  }

  // ✕ while recognizing, and the text came after it (04.12.2026): it is not pasted — the person has moved on — but it is
  // not lost either: the row gets it (ok), the Mac's note too (`late`), and the history shows it.
  function lateText(d, text) {
    if (cur === d) cur = null;
    if (!text) { told(d, false); return; }
    tell('late', { clientId: d.clientId, text });
    Promise.resolve(journal(d, 'ok', { text })).then(() => told(d, true));
  }

  async function start(opts) {
    if (cur) return false;
    const o = opts || {};
    const d = { clientId: o.clientId || (global.crypto.randomUUID ? global.crypto.randomUUID() : String(Date.now())),
      app: o.app || null, appId: o.appId || null, at: Date.now(), chunks: [], cancelled: false };
    cur = d;
    let cap = null;
    try { cap = global.LexDictationLive && global.LexDictationLive.capture ? global.LexDictationLive.capture() : null; } catch (_) { cap = null; }
    const choiceP = (async () => {
      const s = await readSettings(false);
      const route = await global.LexDictationCatalog.route(s.model, global.LexModelRegistry.defaultDictationModel);
      return { s, route };
    })();
    try {
      d.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (cap) { try { cap.attach(d.stream); } catch (_) { try { cap.close(); } catch (__) { /* noop */ } cap = null; } }
    } catch (e) {
      if (cap) { try { cap.close(); } catch (_) { /* noop */ } }
      finish(d, null, 'No microphone: ' + ((e && e.message) || e));
      return false;
    }
    d.meter = meter(d.stream);
    const { s, route } = await choiceP;
    if (d.cancelled) { if (cap) { try { cap.close(); } catch (_) { /* noop */ } } release(d); finish(d, null, null); return false; }
    if (!route.ok) {
      if (cap) { try { cap.close(); } catch (_) { /* noop */ } }
      release(d);
      finish(d, null, route.gate === 'login' ? 'Sign in to Lex to dictate.' : 'No list of recognizers: ' + (route.error || ''));
      return false;
    }
    d.model = route.model;
    d.dict = { model: route.model, knobs: s.knobs || {} };
    journal(d, 'pending');
    if (route.live) {
      if (!global.LexDictationLive) { release(d); finish(d, null, 'Live dictation is not loaded — reload Lex'); return false; }
      let final = null;
      d.live = global.LexDictationLive.create({
        transport: { call: (type, payload) => global.WcBus.call(type, payload).catch(() => null), subscribe: (fn) => global.WcBus.subscribe(fn) },
        onCaptureStart: () => { d.at = Date.now(); tell('state', { phase: 'recording' }); },
        onDelta: () => {},
        onClosing: () => { if (cur === d) stop(); },
        onEnded: (info) => { final = ((info && info.text) || '').trim() || final; },
        onError: (msg) => { if (!d.stoppedAt) { release(d); finish(d, null, msg); } },
      });
      const taken = cap;
      cap = null;
      await d.live.start(taken || d.stream, { model: route.model, knobs: d.dict.knobs, surface: 'standalone', pageType: 'text', noChat: true });
      d.liveFinal = () => final;
      return true;
    }
    if (cap) { try { cap.close(); } catch (_) { /* noop */ } }
    try {
      d.rec = route.wavRate ? global.LexDictationWav.create(d.stream, route.wavRate) : new MediaRecorder(d.stream, { audioBitsPerSecond: 64000 });
    } catch (e) {
      release(d);
      finish(d, null, 'Cannot record audio here');
      return false;
    }
    d.rec.ondataavailable = (e) => { if (e.data && e.data.size) d.chunks.push(e.data); };
    d.rec.onstop = async () => {
      release(d);
      if (d.cancelled) { finish(d, null, null); return; }
      d.audioMs = Date.now() - d.at;
      const blob = new Blob(d.chunks, { type: d.rec.mimeType || 'audio/webm' });
      const lim = global.LexDictationLimit.capture();
      if (blob.size < lim.minBlobBytes || d.audioMs < lim.minDurationMs) { finish(d, null, null); return; }
      tell('state', { phase: 'busy' });
      try {
        const base64 = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onloadend = () => { const t = String(r.result || ''); resolve(t.slice(t.indexOf(',') + 1)); };
          r.onerror = () => reject(new Error('read failed'));
          r.readAsDataURL(blob);
        });
        const r = await global.WcBus.call('WC_DICTATE', { base64, mimeType: blob.type, durationMs: d.audioMs,
          requestId: d.clientId, dict: d.dict, noChat: true, ref: 'mac-dictation:' + d.clientId });
        finish(d, ((r && r.text) || '').trim(), null);
      } catch (e) {
        finish(d, null, (e && e.message) || String(e));
      }
    };
    d.rec.start();
    d.at = Date.now();
    tell('state', { phase: 'recording' });
    if (route.maxRecordMs > 0) d.capTimer = setTimeout(() => { if (cur === d) stop(); }, route.maxRecordMs);
    return true;
  }

  async function stop() {
    const d = cur;
    if (!d || d.stoppedAt) return false;
    d.stoppedAt = Date.now();
    if (d.capTimer) clearTimeout(d.capTimer);
    if (d.rec) { if (d.rec.state !== 'inactive') d.rec.stop(); return true; }
    if (d.live) {
      d.audioMs = Date.now() - d.at;
      tell('state', { phase: 'busy' });
      const heard = d.live.heard ? d.live.heard() : d.live.isReady();
      const pending = heard ? d.live.stop() : (d.live.abort(), null);
      release(d);
      const res = pending ? await pending : null;
      if (!heard) { finish(d, null, null); return true; }
      if (!res || !res.ok) { finish(d, null, 'Could not transcribe'); return true; }
      finish(d, ((res.text || (d.liveFinal && d.liveFinal()) || '')).trim(), null);
      return true;
    }
    return false;
  }

  function cancel() {
    const d = cur;
    if (!d) return false;
    d.cancelled = true;
    if (d.capTimer) clearTimeout(d.capTimer);
    if (d.rec && d.rec.state !== 'inactive') { d.rec.stop(); return true; }
    if (d.live) { try { d.live.abort(); } catch (_) { /* noop */ } release(d); finish(d, null, null); return true; }
    return true;
  }

  // ── A file the Mac recorded (the recognizers that take a file) ───────────────
  // The Mac writes the sound from the press itself (AVAudioRecorder, the way Scribe did — the page's microphone woke
  // up late and the first words were lost) and hands the finished file here in base64 pieces: feed(id, piece)…,
  // then recognize({clientId, app, appId, mimeType, durationMs, at, reason}). The answer goes back by the words
  // result / error with the same clientId; the log row is written here as for the page's own recording.
  const pieces = new Map();
  // ✕ on the pill while recognizing (why 'abort', the default): the row says «cancelled» at once and the pill is gone;
  // a text that comes later is not pasted but saved into the row (lateText, 04.12.2026 — before, it was thrown away and
  // the row stayed «cancelled» over a recording the provider had recognized). A «Recognize again» keeps its row as it
  // was until a text comes. why 'aside' — a recovery stepped aside for a fresh press (Dictation.swift stepAside): it is
  // queued again on the Mac, its late answer is dropped as before (a text saved now would be recognized twice).
  const dropped = new Map();   // id → 'abort' | 'aside'
  const going = new Map();     // id → the dictation being recognized
  function drop(id, why) {
    const how = why === 'aside' ? 'aside' : 'abort';
    dropped.set(id, how);
    const d = going.get(id);
    if (d && how === 'abort' && !d.retry) journal(d, 'cancelled');
    return true;
  }
  function feed(id, piece) {
    const a = pieces.get(id) || [];
    a.push(String(piece || ''));
    pieces.set(id, a);
    return 'ok';
  }

  // One file (or one part) to the recognizer; a part that failed is tried once more.
  async function dictateOne(base64, o, d, s, route, tries) {
    for (let k = 0; ; k++) {
      try {
        const r = await global.WcBus.call('WC_DICTATE', { base64, mimeType: o.mimeType || 'audio/wav', durationMs: o.durationMs || null,
          requestId: o.id, dict: { model: d.model, knobs: route.live ? {} : (s.knobs || {}) }, noChat: true, ref: 'mac-dictation:' + d.clientId });
        return ((r && r.text) || '').trim();
      } catch (e) {
        if (k + 1 >= tries) throw e;
        console.warn(TAG, 'part', o.id, 'failed, again:', e && e.message);
      }
    }
  }

  async function recognize(o) {
    const id = o.clientId;
    const parts = Array.isArray(o.parts) && o.parts.length > 1 ? o.parts : null;
    const take = (key) => { const b = (pieces.get(key) || []).join(''); pieces.delete(key); return b; };
    const bodies = parts ? parts.map((p) => take(p.id)) : [take(id)];
    const d = { clientId: id, app: o.app || null, appId: o.appId || null, at: Number(o.at) || Date.now(),
      audioMs: o.durationMs || null, stoppedAt: Date.now(), cancelled: false, retry: !!o.retry, auto: !!o.auto };
    // «Recognize again» with the recognizer picked in the row's menu: this one run only, the agent keeps its own.
    const s = choiceSettings(await readSettings(false), o.retry ? o.choice : null);
    if (s.style !== undefined) d.style = s.style;
    const route = await global.LexDictationCatalog.route(s.model, global.LexModelRegistry.defaultDictationModel);
    if (!route.ok) {
      finish(d, null, route.gate === 'login' ? 'Sign in to Lex to dictate.' : 'No list of recognizers: ' + (route.error || ''));
      return false;
    }
    // A live recognizer chosen after the press: the file goes to the default file recognizer.
    d.model = route.live ? null : route.model;
    going.set(id, d);
    // ✕ came while the settings were read.
    if (dropped.get(id) === 'abort' && !d.retry) journal(d, 'cancelled');
    try {
      let text;
      if (parts) {
        // A long recording of Microsoft: the parts at once, one ref, one row; the texts in order, by a space.
        const texts = await Promise.all(parts.map((p, i) => dictateOne(bodies[i], { id: p.id, mimeType: p.mimeType || o.mimeType, durationMs: p.durationMs }, d, s, route, 2)));
        text = texts.filter(Boolean).join(' ').trim();
      } else {
        text = await dictateOne(bodies[0], { id, mimeType: o.mimeType, durationMs: d.audioMs }, d, s, route, 1);
      }
      const how = dropped.get(id);
      dropped.delete(id);
      if (how === 'abort') { lateText(d, text); return true; }
      if (how) { d.cancelled = true; finish(d, null, null); return true; }
      if (!text && o.reason) finish(d, null, o.reason);
      else finish(d, text, null);
    } catch (e) {
      const how = dropped.get(id);
      dropped.delete(id);
      // ✕ and then no text: the row already says «cancelled» (a retry's row stays as it was).
      if (how === 'abort') { lateText(d, ''); return true; }
      if (how) { d.cancelled = true; finish(d, null, null); return true; }
      finish(d, null, (e && e.message) || String(e));
    } finally {
      going.delete(id);
    }
    return true;
  }

  // The three recognizers of the agent's screen (brain.dictation_screen_settings): the value of a row's menu → the
  // model and knobs of one run; the description for GPT (knobs.prompt) stays. Unknown or none — the agent's own.
  function choiceSettings(s, choice) {
    const knobs = Object.assign({}, s.knobs || {});
    if (choice === 'ms-smart' || choice === 'ms-verbatim') {
      const mode = choice === 'ms-smart' ? 'smart' : 'verbatim';
      return { model: 'MAI-Transcribe-2', knobs: Object.assign(knobs, { mode }), style: mode };
    }
    if (choice === 'gpt') return { model: 'gpt-transcribe', knobs, style: null };
    return s;
  }

  // ── The recording for the player of a history row (the word `agent`, act dictation.audio) ──────────────────────
  // The Mac sends the file back in base64 pieces (audioFeed), the last with done; audio(id) → Promise<blob URL>.
  // A few recordings are kept (a 20-minute WAV is ~38 MB); the oldest URL is let go.
  const audios = new Map();   // id → { url } | { pieces, waiters: [{ ok, no }] }
  const AUDIO_KEEP = 4;
  function audio(id) {
    const have = audios.get(id);
    if (have && have.url) return Promise.resolve(have.url);
    return new Promise((ok, no) => {
      if (have) { have.waiters.push({ ok, no }); return; }
      const slot = { pieces: [], waiters: [{ ok, no }] };
      audios.set(id, slot);
      slot.timer = setTimeout(() => { if (audios.get(id) === slot && !slot.url) { audios.delete(id); slot.waiters.forEach((w) => w.no(new Error('The Mac did not send the recording'))); } }, 60000);
      if (!act('dictation.audio', id)) { audios.delete(id); clearTimeout(slot.timer); no(new Error('This Mac cannot play it')); }
    });
  }
  function audioFeed(id, piece, done, mime, err) {
    const slot = audios.get(id);
    if (!slot || slot.url) return 'ok';
    if (err) { clearTimeout(slot.timer); audios.delete(id); slot.waiters.forEach((w) => w.no(new Error(String(err)))); return 'ok'; }
    if (piece) slot.pieces.push(String(piece));
    if (!done) return 'ok';
    clearTimeout(slot.timer);
    try {
      const bin = atob(slot.pieces.join(''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      slot.url = URL.createObjectURL(new Blob([bytes], { type: mime || 'audio/wav' }));
      slot.pieces = [];
      slot.waiters.forEach((w) => w.ok(slot.url));
      slot.waiters = [];
      const kept = [...audios.entries()].filter(([, x]) => x.url);
      for (const [k, x] of kept.slice(0, Math.max(0, kept.length - AUDIO_KEEP))) { URL.revokeObjectURL(x.url); audios.delete(k); }
    } catch (e) {
      audios.delete(id);
      slot.waiters.forEach((w) => w.no(e));
    }
    return 'ok';
  }

  // A row for what never reached a recognizer (✕ on the Mac's own recording, a microphone that did not start).
  async function log(o) {
    const d = { clientId: o.clientId, app: o.app || null, appId: o.appId || null,
      at: Number(o.at) || (Date.now() - (o.audioMs || 0)), audioMs: o.audioMs || null, model: settings && settings.model };
    await journal(d, o.status || 'cancelled', o.reason ? { reason: String(o.reason).slice(0, 500) } : null);
    return true;
  }

  // The Mac's own presses of the agent's screen (`__lexShell.acts`, the word `agent`): play, retry, keys, delete.
  const acts = Array.isArray(shell.acts) ? shell.acts.map(String) : [];
  function act(name, id, value) {
    if (!acts.includes(name)) return false;
    try {
      global.webkit.messageHandlers.lexshell.postMessage(Object.assign({ word: 'agent', act: name, id: id || null }, value !== undefined ? { value } : {}));
      return true;
    } catch (e) { console.warn(TAG, 'act:', e && e.message); return false; }
  }
  const listeners = new Set();
  function toast(text, error) {
    if (global.WcUI && typeof global.WcUI.toast === 'function') global.WcUI.toast(String(text || ''), { error: error !== false });
  }

  global.LexMacDictation = Object.freeze({
    start, stop, cancel, feed, recognize, drop, log, recipe, act, toast, audio, audioFeed,
    settings: () => readSettings(true),
    busy: () => !!cur,
    device: DEVICE,
    can: (name) => acts.includes(name),
    keysHere: () => (shell.dictation && typeof shell.dictation === 'object' && typeof shell.dictation.keysHere === 'boolean' ? shell.dictation.keysHere : null),
    onShell: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    shellChanged: () => { for (const fn of [...listeners]) { try { fn(); } catch (_) { /* noop */ } } },
  });
  // The keys follow the agent's settings from the first moment the page is up.
  setTimeout(() => readSettings(true), 1500);
})(typeof self !== 'undefined' ? self : globalThis);
