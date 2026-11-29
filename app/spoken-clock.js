// voice/spoken-clock.js — LexVoiceSpokenClock: how much of Lex's spoken answer has been heard so far.
//
// The transcript of an answer arrives faster than its voice: the provider sends the whole text in the
// first second or two, the speaker plays it for ten. The feed shows the words ahead of the voice faint
// and the words already spoken in the normal colour (docs/spec/30-voice.md, «Живой разговор»), and an
// answer cut off mid-speech keeps its unspoken tail faint under «Interrupted» — on screen and in the
// stored turn (cut_voice, spoken_chars; supabase/migrations/voice_turn_cut.sql).
//
// Neither transport tells the page which word is being said. What the page does know is when the
// voice actually started and stopped coming out of the speaker (OpenAI: output_audio_buffer.started /
// .stopped / .cleared; Google: the module's own playback, onTeacherSpeaking). So the clock measures the
// playback time of the current answer and turns it into characters at a speaking rate; the rate is
// learned from every answer heard to its end (its characters over its playback time), so it follows
// the voice and the language in use. The count never runs past the text received so far.
//
// No DOM here and no transport: the surface feeds it (text, audio, cut) and draws what it reports
// (onProgress). One module for every surface that plays a voice talk.
(function (global) {
  'use strict';
  if (global.LexVoiceSpokenClock) return;

  // Characters per second of speech before any answer was heard to its end: an unhurried voice of the
  // models in use, measured on Russian and English answers alike (14–16).
  const DEFAULT_CPS = 15;
  const MIN_CPS = 8;
  const MAX_CPS = 30;
  // An answer shorter than this in playback teaches the rate nothing (a «Fine.» is all pause).
  const LEARN_MIN_MS = 1500;
  const TICK_MS = 80;

  function create(opts) {
    const o = opts || {};
    const now = typeof o.now === 'function' ? o.now : () => Date.now();
    const onProgress = typeof o.onProgress === 'function' ? o.onProgress : () => {};
    let cps = Number.isFinite(o.cps) && o.cps > 0 ? o.cps : DEFAULT_CPS;
    // The answer being spoken or about to be: { id, text, startAt, ended, shown }.
    let cur = null;
    // The voice started before the first word of its answer came in.
    let audioSince = null;
    let timer = null;

    const estimate = () => {
      if (!cur || cur.startAt == null) return 0;
      return Math.min(cur.text.length, Math.floor(((now() - cur.startAt) * cps) / 1000));
    };
    const report = (chars) => {
      if (!cur || chars === cur.shown) return;
      cur.shown = chars;
      try { onProgress(cur.id, chars); } catch (_) { /* the surface's own error */ }
    };
    const stopTick = () => { if (timer) { clearInterval(timer); timer = null; } };
    const startTick = () => {
      if (timer || o.tick === false) return;
      timer = setInterval(() => { if (cur && cur.startAt != null && !cur.ended) report(estimate()); }, TICK_MS);
    };

    return {
      // The transcript of an answer so far (each delta and the final text).
      text(id, text) {
        if (!id) return;
        const t = String(text || '');
        if (!cur || cur.id !== id) {
          // A next answer while the last one never said «stopped» (an event lost on the way): the last one
          // was heard to its end.
          if (cur && !cur.ended && cur.startAt != null) { cur.ended = true; report(cur.text.length); }
          stopTick();
          cur = { id, text: t, startAt: audioSince, ended: false, shown: -1 };
          audioSince = null;
          if (cur.startAt != null) startTick();
          return;
        }
        cur.text = t;
      },
      // The voice came out of the speaker (true) or stopped by itself, played to its end (false).
      audio(on) {
        if (on) {
          if (cur && !cur.ended && cur.startAt == null) { cur.startAt = now(); startTick(); }
          // No answer waits for its voice: this voice is of the next one, whose words are still on the way.
          else audioSince = now();
          return;
        }
        audioSince = null;
        if (!cur || cur.ended || cur.startAt == null) return;
        const ms = now() - cur.startAt;
        if (ms >= LEARN_MIN_MS && cur.text.length > 0) {
          const heard = (cur.text.length * 1000) / ms;
          cps = Math.min(MAX_CPS, Math.max(MIN_CPS, cps * 0.6 + heard * 0.4));
        }
        cur.ended = true;
        stopTick();
        report(cur.text.length);
      },
      // The answer was cut off now (barge-in, the end button, the link lost): what was heard of it.
      // → { id, chars } — or null when no answer is being spoken.
      cut() {
        if (!cur || cur.ended || cur.startAt == null) return null;
        const chars = estimate();
        cur.ended = true;
        stopTick();
        return { id: cur.id, chars };
      },
      speaking() { return !!(cur && !cur.ended && cur.startAt != null); },
      current() { return cur ? cur.id : null; },
      cps() { return cps; },
      // The talk ended: nothing is ticking any more.
      stop() { stopTick(); cur = null; audioSince = null; },
    };
  }

  global.LexVoiceSpokenClock = { create, DEFAULT_CPS };
})(typeof self !== 'undefined' ? self : globalThis);
