// voice/voice-tools.js — the functions of the direct voice (2026-11-22): the main chat's voice has one, `ask_lex`.
//
// The voice goes straight from the device to the provider and only talks; anything needing the database or thought
// is a call of `ask_lex`, which the device forwards to the door `voice-ask` of Lex (llm-proxy, _shared/voice-ask.ts)
// and answers with what Lex says. One set of rules for the extension, the page lex-me.club/app (the Mac app is that
// page) and the iPhone (ios/Lex/Lex/GeminiVoice+Tools.swift, rule for rule):
//   • a call is answered once, by its id (Google and OpenAI both may repeat one);
//   • a cancelled call (Google's toolCallCancellation) is not answered;
//   • a failure answers with an error output, so the model says so and never hangs;
//   • an answer longer than the server's VOICE_TOOL_TEXT_MAX is cut with the same tail;
//   • the filler («let me check») and the answer are one turn — the module of the voice holds the pair open;
//   • the door gets his own words of the turn (`heard`, 2026-12-05): the person's speech up to the call as the
//     voice's speech recognition heard it — Google's inputTranscription, OpenAI's transcription of the input audio;
//     never the model's text. Work the door's model passes on (lex_work) is a turn of the chat with his word only
//     with them (_shared/voice-chat-turn.ts). The transcription runs apart from the answer and may come after the
//     call (OpenAI: «may come before or after the Response events»; Google: «no guaranteed ordering»), so the voice
//     waits for it up to HEARD_WAIT_MS before asking, then asks with what there is.
//
//
// Deeds (2026-12-08, the recipe's `tools.deeds`, asked with meta.voiceDeeds: 1): every call of a declared function goes
// to the door voice-do as it is (name and arguments) and is answered by its own frame the moment its answer is ready —
// a quick one never waits for a long one. The quick ones hold the turn as ask_lex did; the long ones (`deeds.slow`,
// declared NON_BLOCKING to Google by the server) do not: the person talks on, other calls go and are answered, and the
// late answer goes to the provider (Google: scheduling WHEN_IDLE; a `quiet` one SILENT, OpenAI without response.create)
// with a word `told` to the door. Only the functions
// of `deeds.heard` wait for a late transcription; the rest go with what was heard by the call. A recipe without deeds
// keeps the old way (run), word for word — the extension asks no deeds.
//
// This file holds what both voices (voice/gemini-live.js and the OpenAI realtime paths: voice/openai-realtime.js in
// the extension, webchat/wc-voice.js on the page) share: the runner of the calls, the frames of the answers, the tail
// of the main chat the voice reads. Asking Lex itself is the surface's (the message LEX_DIRECT_VOICE_ASK, answered by
// LexDirectMode.createVoiceCalls().ask in the worker of the extension and on the page).
(function (global) {
  'use strict';

  // A failure leaves its place and its kind (lex-busy.js, LexBusy.fault).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault('voice: ' + place, err, code); };
  if (global.LexVoiceTools) return;

  // The longest answer the voice reads at once (VOICE_TOOL_TEXT_MAX of the server, toolTextMax on the iPhone).
  const TEXT_MAX = 30000;
  const CUT_TAIL = '\n…(ответ обрезан для голоса)';
  // The tail of the main chat the voice reads (the server's BRAIN_VOICE_CHAIN_CHARS, voiceTail on the iPhone).
  const TAIL_CHARS = 40000;
  // His words for the door: as the server takes them (heardWords of _shared/voice-chat-turn.ts), and how long the voice
  // waits for a transcription that comes after the call (VoiceHeard on the iPhone).
  const HEARD_MAX = 4000;
  const HEARD_WAIT_MS = 2000;

  // His words of the turn → the door's `heard`: spaces folded, at most 4000 characters; "" — none heard.
  function heardWords(text) {
    return typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, HEARD_MAX) : '';
  }

  // Waits until ready() holds, looking every 100 ms, at most capMs.
  async function waitUntil(ready, capMs) {
    const end = Date.now() + (capMs == null ? HEARD_WAIT_MS : capMs);
    while (!ready() && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
  }

  const ERR = {
    noFunction: (name) => `No function «${name}» in this conversation.`,
    empty: 'The question is empty: ask again with the question in words.',
    noAsk: 'Lex cannot be asked from this conversation.',
    broke: 'Lex did not answer: the line broke.',
  };

  function clip(text) {
    const s = String(text == null ? '' : text);
    return s.length > TEXT_MAX ? s.slice(0, TEXT_MAX) + CUT_TAIL : s;
  }

  // The door's wait for a quick deed and for a long one (`deeds.slow`), as on the iPhone.
  const DEED_MS = 20000;
  const SLOW_DEED_MS = 75000;
  const nameSet = (list) => new Set(Array.isArray(list) ? list.filter((n) => typeof n === 'string' && n) : []);

  // What the prep of a direct call says about its functions ({names, nonBlocking, deeds?} — LexDirectMode toolsOf) →
  // {names: Set, nonBlocking, deeds: {door, slow: Set, heard: Set} | null}. Nothing declared — an empty set: a call is
  // then answered with an error.
  function declared(tools) {
    const names = new Set();
    if (tools && Array.isArray(tools.names)) for (const n of tools.names) if (typeof n === 'string' && n) names.add(n);
    const dd = tools && tools.deeds && typeof tools.deeds === 'object' ? tools.deeds : null;
    const deeds = dd ? { door: typeof dd.door === 'string' ? dd.door : '', slow: nameSet(dd.slow), heard: nameSet(dd.heard) } : null;
    return { names, nonBlocking: !!(tools && tools.nonBlocking === true), deeds };
  }

  // The frame of the answers to Google, the server's toolResponseFrame field for field.
  function geminiResponseFrame(answers, nonBlocking) {
    const functionResponses = answers.map((a) => {
      const text = clip(a.text);
      const response = a.isError ? { error: text } : { output: text };
      if (nonBlocking) response.scheduling = 'WHEN_IDLE';
      const r = { name: a.name, response };
      if (a.id) r.id = a.id;
      return r;
    });
    return { toolResponse: { functionResponses } };
  }

  // The frame of one deed's answer to Google (deeds: every call its own frame). A long function's late answer is
  // scheduling WHEN_IDLE — beside `response`, as Google's FunctionResponse has it: inside it gemini-4-live closed the
  // socket with 1007 «Invalid value at tool_response.function_responses[0].scheduling» (probe 08.12.2026). A quick
  // (blocking) function's answer never has the field. A quiet answer of a long one (the door's `quiet`: e.g. the deed
  // was cancelled by his «забей») goes SILENT — into the context, nothing said.
  function geminiDeedFrame(a) {
    const text = clip(a.text);
    const r = { name: a.name, response: a.isError ? { error: text } : { output: text } };
    if (a.id) r.id = a.id;
    if (a.slow) r.scheduling = a.quiet ? 'SILENT' : 'WHEN_IDLE';
    return { toolResponse: { functionResponses: [r] } };
  }

  // Google's toolCall frame → [{id, name, args}].
  function geminiCalls(frame) {
    const list = frame && frame.toolCall && Array.isArray(frame.toolCall.functionCalls) ? frame.toolCall.functionCalls : [];
    return list.filter((c) => c && typeof c.name === 'string' && c.name)
      .map((c) => ({ id: typeof c.id === 'string' ? c.id : '', name: c.name, args: (c.args && typeof c.args === 'object') ? c.args : {} }));
  }

  // An OpenAI realtime event that finishes a function call → {id, name, args} or null. Both
  // response.function_call_arguments.done and response.output_item.done (item.type function_call) carry it; the
  // runner answers the call once.
  function openaiCall(ev) {
    if (!ev) return null;
    let id = null, name = null, rawArgs = null;
    if (ev.type === 'response.function_call_arguments.done') {
      id = ev.call_id; name = ev.name; rawArgs = ev.arguments;
    } else if (ev.type === 'response.output_item.done' && ev.item && ev.item.type === 'function_call') {
      id = ev.item.call_id; name = ev.item.name; rawArgs = ev.item.arguments;
    } else return null;
    if (typeof id !== 'string' || !id) return null;
    let args = {};
    try { const a = typeof rawArgs === 'string' ? JSON.parse(rawArgs || '{}') : rawArgs; if (a && typeof a === 'object') args = a; } catch (err) { fault('tools: the words of the call were not read', err); }
    return { id, name: typeof name === 'string' ? name : '', args };
  }

  // The answer to OpenAI: the output of the call, then a new response (the model reads it out).
  function openaiAnswerEvents(answer) {
    const text = clip(answer.text);
    return [
      { type: 'conversation.item.create', item: { type: 'function_call_output', call_id: answer.id, output: answer.isError ? JSON.stringify({ error: text }) : text } },
      { type: 'response.create' },
    ];
  }

  // A response.done whose output holds a function call: the filler's response — the pair stays open for the answer.
  // holds(name) — whether a call of that function holds the turn (deeds: a long one does not, its filler closes the
  // pair at once); none — every call does.
  function responseHasCall(ev, holds) {
    const out = ev && ev.response && Array.isArray(ev.response.output) ? ev.response.output : [];
    return out.some((o) => o && o.type === 'function_call' && (typeof holds !== 'function' || holds(o.name)));
  }

  // The usage of two OpenAI responses of one pair, summed field by field (numbers, nested details too).
  function sumUsage(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    const out = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const x = a[k], y = b[k];
      if (typeof x === 'number' || typeof y === 'number') out[k] = (Number(x) || 0) + (Number(y) || 0);
      else if ((x && typeof x === 'object') || (y && typeof y === 'object')) out[k] = sumUsage(x || null, y || null);
      else out[k] = x !== undefined ? x : y;
    }
    return out;
  }

  // The newest turns of the main chat up to TAIL_CHARS, starting with a turn of the person (voiceTail on the iPhone).
  function voiceTail(turns, maxChars) {
    const list = Array.isArray(turns) ? turns : [];
    const cap = Number.isFinite(maxChars) ? maxChars : TAIL_CHARS;
    let start = list.length;
    let chars = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      chars += String((list[i] && list[i].content) || '').length;
      if (chars > cap && start < list.length) break;
      start = i;
    }
    while (start < list.length && list[start] && list[start].role === 'assistant') start++;
    return list.slice(start);
  }

  // The calls of one conversation. o: { tools ({names, nonBlocking, deeds?} from the prep), ask(question, id, heard) →
  // Promise<{text, isError}> | null (no door — every call answers an error), deed(name, args, id, heard, slow) →
  // Promise<{text, isError, job, client, quiet}> | null (the door voice-do; a recipe with deeds), log? }. run(fresh, heard?):
  // heard — his words of the turn, a string or a function giving them (it may wait for a late transcription); read once
  // per batch, only when a call goes to the door. None — the door gets none. each(fresh, heard, onAnswer) — the deeds'
  // way: every call on its own, onAnswer(answer) as soon as its answer is ready; heard(now) is asked per call, now —
  // true for a function outside deeds.heard (what was heard by the call, no wait).
  function createRunner(o) {
    const opts = o || {};
    const t = declared(opts.tools);
    const seen = new Set();
    const cancelled = new Set();
    let inFlight = 0;
    let slowOut = 0;
    let used = false;
    const isSlow = (name) => !!(t.deeds && t.deeds.slow.has(name));
    // Whether a call of the function holds the turn: without deeds every call does (the filler and the answer are one
    // turn); with deeds only a quick one.
    const holds = (name) => !t.deeds || !t.deeds.slow.has(name);
    const uuid = () => (global.crypto && typeof global.crypto.randomUUID === 'function')
      ? global.crypto.randomUUID() : 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    // The calls not answered yet: the same call twice is answered once.
    function take(calls) {
      const fresh = [];
      for (const c of calls || []) {
        if (!c || !c.name) continue;
        if (c.id && seen.has(c.id)) continue;
        if (c.id) seen.add(c.id);
        fresh.push(c);
      }
      return fresh;
    }
    function cancel(ids) { for (const id of ids || []) if (id) cancelled.add(id); }
    // Asks Lex the question of every fresh call → the answers, cancelled ones marked.
    async function run(fresh, heardOf) {
      inFlight += 1;
      try {
        const answers = [];
        let heard = null;
        for (const f of fresh) {
          const question = String((f.args && f.args.question) || '').trim();
          let a;
          if (!t.names.has(f.name)) a = { text: ERR.noFunction(f.name), isError: true };
          else if (!question) a = { text: ERR.empty, isError: true };
          else if (typeof opts.ask === 'function') {
            if (heard === null) {
              try { heard = heardWords(typeof heardOf === 'function' ? await heardOf() : heardOf); } catch (_) { heard = ''; }
            }
            try { a = (await opts.ask(question, uuid(), heard)) || { text: ERR.broke, isError: true }; }
            catch (_) { a = { text: ERR.broke, isError: true }; }
          } else a = { text: ERR.noAsk, isError: true };
          answers.push({ id: f.id, name: f.name, text: String(a.text || ''), isError: a.isError === true, cancelled: !!(f.id && cancelled.has(f.id)) });
        }
        // A cancel may come while Lex thinks.
        for (const a of answers) if (a.id && cancelled.has(a.id)) a.cancelled = true;
        return answers;
      } finally { inFlight -= 1; }
    }
    // The deeds' way: every call goes to the door at once and on its own, its answer → onAnswer the moment it is ready
    // ({id, name, text, isError, slow, job, client, quiet, cancelled}); a quick call never waits for a long one of the batch.
    // → a promise of all of them done.
    function each(fresh, heardOf, onAnswer) {
      return Promise.all((fresh || []).map(async (f) => {
        const slow = isSlow(f.name);
        inFlight += 1;
        if (slow) slowOut += 1;
        let a;
        try {
          if (!t.names.has(f.name)) a = { text: ERR.noFunction(f.name), isError: true };
          else if (typeof opts.deed !== 'function') a = { text: ERR.noAsk, isError: true };
          else {
            let heard = '';
            const now = !(t.deeds && t.deeds.heard.has(f.name));
            try { heard = heardWords(typeof heardOf === 'function' ? await heardOf(now) : heardOf); } catch (_) { heard = ''; }
            used = true;
            try { a = (await opts.deed(f.name, f.args || {}, uuid(), heard, slow)) || { text: ERR.broke, isError: true }; }
            catch (_) { a = { text: ERR.broke, isError: true }; }
          }
        } finally {
          inFlight -= 1;
          if (slow) slowOut -= 1;
        }
        const answer = {
          id: f.id, name: f.name, text: String(a.text || ''), isError: a.isError === true, slow,
          job: typeof a.job === 'string' && a.job ? a.job : null,
          client: a.client && typeof a.client === 'object' ? a.client : null,
          // Given to the provider without a request to speak (only a long one's: a quick one is blocking).
          quiet: slow && a.quiet === true,
          // A cancel may come while the door works.
          cancelled: !!(f.id && cancelled.has(f.id)),
        };
        try { if (typeof onAnswer === 'function') onAnswer(answer); } catch (err) { fault('tools: the answer was not taken', err); }
        return answer;
      }));
    }
    return {
      names: t.names, nonBlocking: t.nonBlocking, deeds: t.deeds, take, cancel, run, each, isSlow, holds,
      inFlight: () => inFlight,
      slowInFlight: () => slowOut,
      // Whether a call of this conversation went to the door voice-do (the hang-up word is sent only then).
      used: () => used,
      any: () => t.names.size > 0,
    };
  }

  global.LexVoiceTools = Object.freeze({
    TEXT_MAX, CUT_TAIL, TAIL_CHARS, ERR, HEARD_MAX, HEARD_WAIT_MS, DEED_MS, SLOW_DEED_MS,
    clip, declared, geminiResponseFrame, geminiDeedFrame, geminiCalls, openaiCall, openaiAnswerEvents, responseHasCall, sumUsage, voiceTail,
    heardWords, waitUntil, createRunner,
  });
})(typeof self !== 'undefined' ? self : globalThis);
