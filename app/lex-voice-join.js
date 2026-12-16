// lex-voice-join.js — LexVoiceJoin: the pieces of a paused voice message joined into one file (Telegram's «record
// more», Gennady 15.12.2026). The page and the Mac app (one build: webchat/); the iPhone does the same in Swift
// (ios/Lex/Lex/VoiceDraft.swift, VoiceJoin) — one rule for both:
//
//   - every join starts from the ORIGINAL pieces, never from the previous join: no copy of a copy;
//   - each piece is decoded to mono PCM; at every seam the end of the piece before fades out and the start of the piece
//     after fades in, linearly, over FADE_SEC (8 ms) — no click where the sound stopped and began again, no silence put in;
//   - the whole is encoded ONCE.
//
// The encoding: Opus through WebCodecs (AudioEncoder, codec 'opus' — Chromium: Chrome and the Electron Mac app) in an
// Ogg file written by the repo's own writer (ogg-opus.js, LexOgg) → 'audio/ogg; codecs=opus', which Telegram takes as
// it is. Where the browser cannot encode Opus or cannot play an Ogg Opus file back (Safari: the draft must play), 16-bit
// mono WAV at 24 kHz. Decoding by an OfflineAudioContext of the target rate resamples on the way (decodeAudioData gives
// the context's rate), so no other pass is needed.
//
// The pieces are decoded, faded and encoded one at a time: a half-hour message never sits in memory as one float array.
//
// join(blobs) → Promise<{ blob, duration, rate, seams, codec } | null> — seams: the sample index (at `rate`) where each
// piece after the first begins (the checks read the joined sound there). null — a piece did not decode or the file was
// not written. One blob → the same blob is not re-encoded by the caller (wc-composer.js keeps it as it is).
//
// The pure part (fade, mono, WAV, the OpusHead, the end of the Ogg stream) runs in node: dev-tools/test-voice-join.mjs.
// No chrome.* here; no colour, no DOM. Loaded by webchat/index.html after ogg-opus.js, before wc-composer.js.
(function (global) {
  'use strict';
  if (global.LexVoiceJoin) return;

  const FADE_SEC = 0.008;
  const OPUS_RATE = 48000;
  const WAV_RATE = 24000;
  const OPUS_BITRATE = 64000;        // as the recorder's own pieces (wc-composer.js makeKeeper, audioBitsPerSecond)
  const OPUS_PRESKIP = 312;          // libopus's lookahead at 48 kHz, when the encoder does not name its own
  const FEED = 4800;                 // frames handed to the encoder at a time (100 ms)

  // ── The pure part ──────────────────────────────────────────────────────────

  // Channels (Float32Array each) → one mono Float32Array: their mean.
  function toMono(channels) {
    const list = (channels || []).filter(Boolean);
    if (!list.length) return new Float32Array(0);
    if (list.length === 1) return Float32Array.from(list[0]);
    const n = Math.min(...list.map((c) => c.length));
    const out = new Float32Array(n);
    for (const c of list) for (let i = 0; i < n; i++) out[i] += c[i];
    for (let i = 0; i < n; i++) out[i] /= list.length;
    return out;
  }

  // The edges of one piece at its seams, in place: fadeIn — its first `edge` samples rise from 0 (a piece after a
  // pause), fadeOut — its last `edge` fall to 0 (a piece before one). Linear, the same rule as VoiceJoin on the iPhone.
  function fadeEdges(pcm, o) {
    const edge = Math.max(0, Math.floor(o.edge || 0));
    const n = pcm.length;
    if (!edge || !n) return pcm;
    if (o.fadeIn) { const e = Math.min(edge, n); for (let j = 0; j < e; j++) pcm[j] *= j / e; }
    if (o.fadeOut) { const e = Math.min(edge, n); for (let j = 0; j < e; j++) pcm[n - 1 - j] *= j / e; }
    return pcm;
  }

  // Mono pieces (Float32Array each, one rate) → one Float32Array with the fades at every seam, and where each seam is.
  function seam(pieces, rate, fadeSec) {
    const edge = Math.round((fadeSec == null ? FADE_SEC : fadeSec) * rate);
    let total = 0;
    for (const p of pieces) total += p.length;
    const out = new Float32Array(total);
    const seams = [];
    let at = 0;
    pieces.forEach((p, i) => {
      const c = Float32Array.from(p);
      fadeEdges(c, { edge, fadeIn: i > 0, fadeOut: i < pieces.length - 1 });
      if (i > 0) seams.push(at);
      out.set(c, at);
      at += c.length;
    });
    return { pcm: out, seams };
  }

  // Float −1…1 → 16-bit PCM.
  function f32ToI16(pcm) {
    const out = new Int16Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) {
      const s = pcm[i] > 1 ? 1 : (pcm[i] < -1 ? -1 : pcm[i]);
      out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7FFF);
    }
    return out;
  }

  // The 44 bytes of a 16-bit mono PCM WAV of `samples` samples at `rate`.
  function wavHeader(samples, rate) {
    const bytes = samples * 2;
    const h = new DataView(new ArrayBuffer(44));
    const tag = (at, s) => { for (let i = 0; i < 4; i++) h.setUint8(at + i, s.charCodeAt(i)); };
    tag(0, 'RIFF'); h.setUint32(4, 36 + bytes, true); tag(8, 'WAVE');
    tag(12, 'fmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
    h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true);
    tag(36, 'data'); h.setUint32(40, bytes, true);
    return new Uint8Array(h.buffer);
  }
  // A whole WAV file (Uint8Array) of a mono float PCM.
  function wav(pcm, rate) {
    const body = f32ToI16(pcm);
    const out = new Uint8Array(44 + body.length * 2);
    out.set(wavHeader(body.length, rate), 0);
    out.set(new Uint8Array(body.buffer, body.byteOffset, body.byteLength), 44);
    return out;
  }

  // The identification header of an Ogg Opus stream (RFC 7845 §5.1): mono, 48 kHz, the pre-skip given.
  function opusHead(preSkip) {
    const h = new Uint8Array(19);
    h.set([0x4F, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0);   // "OpusHead"
    h[8] = 1;                                                   // version
    h[9] = 1;                                                   // channels
    h[10] = preSkip & 0xFF; h[11] = (preSkip >> 8) & 0xFF;
    const r = OPUS_RATE;
    h[12] = r & 0xFF; h[13] = (r >> 8) & 0xFF; h[14] = (r >> 16) & 0xFF; h[15] = (r >>> 24) & 0xFF;
    // output gain 0, mapping family 0
    return h;
  }
  const isOpusHead = (b) => !!b && b.length >= 19 && String.fromCharCode.apply(null, b.subarray(0, 8)) === 'OpusHead';

  // The end of the stream at the sample it really ends (RFC 7845 §4.5): the granule of the last page is set to
  // pre-skip + the samples of sound, when the packets cover that much — the encoder pads its last frame, and without
  // this the file would be up to a frame longer than what was said. The page's CRC is written again. In place.
  function trimEnd(ogg, granule) {
    const crc32 = global.LexOgg && global.LexOgg.crc32;
    if (!crc32 || !(granule >= 0)) return ogg;
    for (let p = ogg.length - 27; p >= 0; p--) {
      if (ogg[p] !== 0x4F || ogg[p + 1] !== 0x67 || ogg[p + 2] !== 0x67 || ogg[p + 3] !== 0x53) continue;
      if (!(ogg[p + 5] & 0x04)) return ogg;   // the last page is not marked end-of-stream: leave it
      let had = 0;
      for (let i = 7; i >= 0; i--) had = had * 256 + ogg[p + 6 + i];
      if (granule >= had) return ogg;          // only ever shorter than the packets
      const lo = granule % 0x100000000;
      const hi = Math.floor(granule / 0x100000000);
      for (let i = 0; i < 4; i++) { ogg[p + 6 + i] = (lo >>> (8 * i)) & 0xFF; ogg[p + 10 + i] = (hi >>> (8 * i)) & 0xFF; }
      const nseg = ogg[p + 26];
      let len = 27 + nseg;
      for (let i = 0; i < nseg; i++) len += ogg[p + 27 + i];
      const page = ogg.subarray(p, p + len);
      for (let i = 0; i < 4; i++) page[22 + i] = 0;
      const c = crc32(page);
      for (let i = 0; i < 4; i++) page[22 + i] = (c >>> (8 * i)) & 0xFF;
      return ogg;
    }
    return ogg;
  }

  // ── The browser part ───────────────────────────────────────────────────────

  // A piece → mono Float32Array at `rate` (the context resamples while it decodes).
  async function decode(blob, rate) {
    const OAC = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    if (!OAC) throw new Error('no OfflineAudioContext');
    const ctx = new OAC(1, 1, rate);
    const data = await blob.arrayBuffer();
    const buf = await new Promise((resolve, reject) => {
      // The callback form too: older WebKit has no promise from decodeAudioData.
      const p = ctx.decodeAudioData(data, resolve, reject);
      if (p && typeof p.then === 'function') p.then(resolve, reject);
    });
    const ch = [];
    for (let i = 0; i < buf.numberOfChannels; i++) ch.push(buf.getChannelData(i));
    return toMono(ch);
  }

  // Can this browser make AND play back an Ogg Opus file? Asked once.
  let opusOk = null;
  function canOpus() {
    if (opusOk) return opusOk;
    opusOk = (async () => {
      try {
        if (typeof global.AudioEncoder !== 'function' || typeof global.AudioData !== 'function' || !global.LexOgg) return false;
        const plays = typeof global.Audio === 'function' && new global.Audio().canPlayType('audio/ogg; codecs=opus') !== '';
        if (!plays) return false;
        const r = await global.AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: OPUS_RATE, numberOfChannels: 1, bitrate: OPUS_BITRATE });
        return !!(r && r.supported);
      } catch (_) { return false; }
    })();
    return opusOk;
  }

  // One piece after another through a sink: { add(pcm), end() → Promise<Blob> }.
  function opusSink() {
    const packets = [];
    let head = null;
    let failed = null;
    const enc = new global.AudioEncoder({
      output: (chunk, meta) => {
        if (!head && meta && meta.decoderConfig && meta.decoderConfig.description) {
          const d = meta.decoderConfig.description;
          const b = d instanceof ArrayBuffer ? new Uint8Array(d) : new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
          if (isOpusHead(b)) head = b.slice();
        }
        const p = new Uint8Array(chunk.byteLength);
        chunk.copyTo(p);
        packets.push(p);
      },
      error: (e) => { failed = e || new Error('the encoder failed'); },
    });
    enc.configure({ codec: 'opus', sampleRate: OPUS_RATE, numberOfChannels: 1, bitrate: OPUS_BITRATE });
    let frames = 0;
    return {
      add(pcm) {
        for (let at = 0; at < pcm.length; at += FEED) {
          if (failed) throw failed;
          const part = pcm.subarray(at, Math.min(pcm.length, at + FEED));
          const data = new global.AudioData({
            format: 'f32-planar', sampleRate: OPUS_RATE, numberOfChannels: 1, numberOfFrames: part.length,
            timestamp: Math.round(frames * 1e6 / OPUS_RATE), data: Float32Array.from(part),
          });
          enc.encode(data);
          data.close();
          frames += part.length;
        }
      },
      async end() {
        await enc.flush();
        try { enc.close(); } catch (_) { /* closed */ }
        if (failed) throw failed;
        if (!packets.length) throw new Error('no Opus packets');
        const h = head || opusHead(OPUS_PRESKIP);
        const preSkip = h[10] | (h[11] << 8);
        const ogg = trimEnd(global.LexOgg.write(h, packets), preSkip + frames);
        return new Blob([ogg], { type: 'audio/ogg; codecs=opus' });
      },
      drop() { try { enc.close(); } catch (_) { /* closed */ } },
    };
  }
  function wavSink(rate) {
    const parts = [];
    let samples = 0;
    return {
      add(pcm) { const i16 = f32ToI16(pcm); parts.push(i16); samples += i16.length; },
      async end() { return new Blob([wavHeader(samples, rate)].concat(parts), { type: 'audio/wav' }); },
      drop() {},
    };
  }

  async function join(blobs) {
    const list = (blobs || []).filter(Boolean);
    if (!list.length) return null;
    const opus = await canOpus();
    const rate = opus ? OPUS_RATE : WAV_RATE;
    const edge = Math.round(FADE_SEC * rate);
    let sink = null;
    try {
      sink = opus ? opusSink() : wavSink(rate);
      const seams = [];
      let at = 0;
      for (let i = 0; i < list.length; i++) {
        const pcm = fadeEdges(await decode(list[i], rate), { edge, fadeIn: i > 0, fadeOut: i < list.length - 1 });
        if (i > 0) seams.push(at);
        sink.add(pcm);
        at += pcm.length;
      }
      const blob = await sink.end();
      sink = null;
      return { blob, duration: at / rate, rate, seams, codec: opus ? 'opus' : 'wav' };
    } catch (err) {
      if (sink) sink.drop();
      console.warn('[lex-voice-join] the pieces did not join (' + list.length + ' pieces):', err && err.message);
      return null;
    }
  }

  global.LexVoiceJoin = Object.freeze({
    FADE_SEC, OPUS_RATE, WAV_RATE,
    toMono, fadeEdges, seam, f32ToI16, wavHeader, wav, opusHead, trimEnd, decode, canOpus, join,
  });
})(typeof self !== 'undefined' ? self : globalThis);
