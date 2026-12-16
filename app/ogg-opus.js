// ogg-opus.js — LexOgg: Opus audio in an Ogg file (RFC 7845), written and cut
// by TIME without decoding it.
//
// Why it exists: YouTube gives the audio as Opus (in WebM). Recognizers that
// read Opus themselves (Google Gemini, Deepgram) get it as is, repacked into
// Ogg — no decoding, no mp3 encoding, which on a 26-minute video took about
// twenty seconds of the wait for subtitles. Microsoft MAI-Transcribe-2 reads
// WAV, MP3 and FLAC only; for it the audio still becomes an mp3 (LexMp3).
//
// The chain cuts the audio into chunks the same way as an mp3 (background.js,
// transcribeRange): buildIndex() walks the file once, sliceRange() hands out a
// standalone Ogg file of [from, to). A cut starts 80 ms before `from` (RFC 7845
// §4.6: the decoder needs that much to settle) and the OpusHead pre-skip drops
// exactly those samples, so the chunk's audio starts at `from` itself — its
// word times shift by `from`, nothing else.
//
// Written by the own audio source in the YouTube tab (audio-source.js; the
// owner's build only) and read by the worker; nothing here is YouTube-specific.
(function (global) {
  'use strict';
  if (global.LexOgg) return;

  const RATE = 48000;          // Opus in Ogg always counts 48 kHz samples
  const PREROLL = 3840;        // 80 ms of audio before a cut, discarded by pre-skip
  const PAGE_PACKETS = 50;     // about a second of 20 ms packets per page

  // CRC-32 the way Ogg computes it: polynomial 0x04C11DB7, not reflected, init 0.
  const CRC = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04C11DB7) : (r << 1);
    CRC[i] = r >>> 0;
  }
  function crc32(bytes) {
    let c = 0;
    for (let i = 0; i < bytes.length; i++) c = ((c << 8) ^ CRC[((c >>> 24) ^ bytes[i]) & 0xFF]) >>> 0;
    return c;
  }

  // 48 kHz samples in an Opus packet, from its first byte (RFC 6716 §3.1):
  // the configuration gives the frame size, the code the number of frames.
  function packetSamples(data) {
    if (!data || !data.length) return 960;
    const toc = data[0];
    const config = toc >> 3;
    const size = config < 12 ? [480, 960, 1920, 2880][config & 3]
      : (config < 16 ? [480, 960][config & 1] : [120, 240, 480, 960][config & 3]);
    const code = toc & 3;
    const count = code === 0 ? 1 : (code === 3 ? ((data[1] || 0) & 0x3F) || 1 : 2);
    return size * count;
  }

  // Silence of `samples` (48 kHz) as Opus packets with no audio in them
  // (TOC byte only — a zero-length frame, RFC 6716 §3.2.1: the decoder fills
  // it by itself). CELT-only full-band frames of 20 / 10 / 5 / 2.5 ms; what is
  // left under 2.5 ms is dropped.
  const SILENT = [[960, 0xF8], [480, 0xF0], [240, 0xE8], [120, 0xE0]];
  function silence(samples) {
    const out = [];
    let left = Math.max(0, Math.round(samples));
    for (const [n, toc] of SILENT) {
      while (left >= n) { out.push(new Uint8Array([toc])); left -= n; }
    }
    return out;
  }

  function preSkipOf(head) {
    return head && head.length >= 12 ? (head[10] | (head[11] << 8)) : 0;
  }

  function page(type, granule, serial, seq, lacing, body) {
    const h = new Uint8Array(27 + lacing.length);
    h[0] = 0x4F; h[1] = 0x67; h[2] = 0x67; h[3] = 0x53;   // "OggS"
    h[4] = 0;
    h[5] = type;
    const lo = granule % 0x100000000;
    const hi = Math.floor(granule / 0x100000000);
    for (let i = 0; i < 4; i++) { h[6 + i] = (lo >>> (8 * i)) & 0xFF; h[10 + i] = (hi >>> (8 * i)) & 0xFF; }
    for (let i = 0; i < 4; i++) { h[14 + i] = (serial >>> (8 * i)) & 0xFF; h[18 + i] = (seq >>> (8 * i)) & 0xFF; }
    h[26] = lacing.length;
    h.set(lacing, 27);
    const out = new Uint8Array(h.length + body.length);
    out.set(h);
    out.set(body, h.length);
    const c = crc32(out);
    for (let i = 0; i < 4; i++) out[22 + i] = (c >>> (8 * i)) & 0xFF;
    return out;
  }

  function lacingOf(len) {
    const n = Math.floor(len / 255) + 1;
    const l = new Uint8Array(n).fill(255);
    l[n - 1] = len % 255;
    return l;
  }

  function concat(parts) {
    let n = 0;
    for (const p of parts) n += p.length;
    const out = new Uint8Array(n);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }

  // An Ogg Opus file made piece by piece: header() gives the first two pages,
  // add(packet) collects packets, take() hands out the pages completed so
  // far, end() the rest (the last page flagged end-of-stream). Granule
  // positions count the packets' samples from 0; samples() — how many so far,
  // written() — how many are in the pages already handed out.
  function makeWriter(head) {
    const serial = 0x4C657821;   // "Lex!"
    let seq = 0;
    let granule = 0;
    let written = 0;
    let body = [];
    let lacing = [];
    let segs = 0;
    let out = [];
    const close = (last) => {
      if (!body.length) return;
      out.push(page(last ? 0x04 : 0x00, granule, serial, seq++, concat(lacing), concat(body)));
      written = granule;
      body = []; lacing = []; segs = 0;
    };
    return {
      header() {
        const vendor = [0x4C, 0x65, 0x78];   // "Lex"
        const tags = new Uint8Array(8 + 4 + vendor.length + 4);
        tags.set([0x4F, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0);   // "OpusTags"
        tags[8] = vendor.length;
        tags.set(vendor, 12);
        return concat([page(0x02, 0, serial, seq++, lacingOf(head.length), head),
          page(0x00, 0, serial, seq++, lacingOf(tags.length), tags)]);
      },
      add(p) {
        const l = lacingOf(p.length);
        if (l.length > 255) throw new Error('ogg: an Opus packet too large for one page');
        // A full page closes when the next packet comes: the last one is
        // always closed by end(), with the end-of-stream flag.
        if (segs + l.length > 255 || body.length >= PAGE_PACKETS) close(false);
        lacing.push(l);
        body.push(p);
        segs += l.length;
        granule += packetSamples(p);
      },
      take() { const o = concat(out); out = []; return o; },
      end() { close(true); return this.take(); },
      samples: () => granule,
      written: () => written,
    };
  }

  // A complete Ogg Opus file: head (OpusHead bytes, its pre-skip as given),
  // packets (Uint8Array each). Returns Uint8Array.
  function write(head, packets) {
    const w = makeWriter(head);
    const first = w.header();
    for (const p of packets) w.add(p);
    return concat([first, w.end()]);
  }

  // Index of an Ogg Opus file written by write(): where every audio packet
  // lies and at which sample it starts. null — not such a file. partial —
  // the file is still arriving (makeWriter's pages in pieces): an unfinished
  // last page is left out instead of failing the whole file.
  async function buildIndex(blob, partial) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    let pos = 0;
    let head = null;
    let tags = false;
    let count = 0;
    let cap = 4096;
    let offs = new Uint32Array(cap);
    let lens = new Uint32Array(cap);
    let starts = new Float64Array(cap);
    let cum = 0;
    while (pos + 27 <= buf.length) {
      if (partial && pos + 27 + buf[pos + 26] > buf.length) break;
      if (buf[pos] !== 0x4F || buf[pos + 1] !== 0x67 || buf[pos + 2] !== 0x67 || buf[pos + 3] !== 0x53) return null;
      const nseg = buf[pos + 26];
      let at = pos + 27 + nseg;
      if (partial) {
        let body = 0;
        for (let k = 0; k < nseg; k++) body += buf[pos + 27 + k];
        if (at + body > buf.length) break;
      }
      let len = 0;
      for (let s = 0; s < nseg; s++) {
        const v = buf[pos + 27 + s];
        len += v;
        if (v === 255) continue;
        const off = at;
        at += len;
        if (at > buf.length) return null;
        if (!head) {
          if (len < 19 || String.fromCharCode.apply(null, buf.subarray(off, off + 8)) !== 'OpusHead') return null;
          head = buf.slice(off, off + len);
        } else if (!tags) {
          tags = true;
        } else {
          if (count === cap) {
            cap *= 2;
            const o = new Uint32Array(cap); o.set(offs); offs = o;
            const l = new Uint32Array(cap); l.set(lens); lens = l;
            const st = new Float64Array(cap); st.set(starts); starts = st;
          }
          offs[count] = off;
          lens[count] = len;
          starts[count] = cum;
          cum += packetSamples(buf.subarray(off, off + Math.min(len, 2)));
          count++;
        }
        len = 0;
      }
      if (len) return null;   // a packet continued on the next page: not written by write()
      pos = at;
    }
    if (!head || !count) return null;
    const preSkip = preSkipOf(head);
    return {
      format: 'ogg', head, preSkip, count,
      offs: offs.subarray(0, count), lens: lens.subarray(0, count), starts: starts.subarray(0, count),
      totalSamples: cum,
      durationSec: Math.max(0, cum - preSkip) / RATE,
    };
  }

  // Last packet starting at or before `sample`; 0 when none does.
  function packetAt(index, sample) {
    let lo = 0;
    let hi = index.count - 1;
    let ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (index.starts[mid] <= sample) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }

  // A standalone Ogg Opus file of [fromSec, toSec) — the same shape as
  // LexMp3.sliceRange: { blob, startSec }, where startSec is the second of the
  // video its audio starts at (exactly fromSec here). null — nothing to cut.
  async function sliceRange(blob, index, fromSec, toSec) {
    if (!blob || !index) return null;
    const from = Math.max(0, Number(fromSec) || 0);
    const fromS = Math.round(from * RATE) + index.preSkip;
    const toS = (toSec == null || toSec >= index.durationSec) ? Infinity : Math.round(toSec * RATE) + index.preSkip;
    const p0 = packetAt(index, Math.max(0, fromS - PREROLL));
    let p1 = index.count;
    if (toS !== Infinity) {
      p1 = packetAt(index, toS) + 1;
      if (index.starts[p1 - 1] >= toS) p1 -= 1;
    }
    if (!(p1 > p0)) return null;
    const skip = fromS - index.starts[p0];
    if (skip < 0 || skip > 0xFFFF) return null;
    const byteFrom = index.offs[p0];
    const byteTo = index.offs[p1 - 1] + index.lens[p1 - 1];
    const bytes = new Uint8Array(await blob.slice(byteFrom, byteTo).arrayBuffer());
    const packets = new Array(p1 - p0);
    for (let k = p0; k < p1; k++) {
      const o = index.offs[k] - byteFrom;
      packets[k - p0] = bytes.subarray(o, o + index.lens[k]);
    }
    const head = index.head.slice();
    head[10] = skip & 0xFF;
    head[11] = (skip >> 8) & 0xFF;
    return { blob: new Blob([write(head, packets)], { type: 'audio/ogg' }), startSec: (fromS - index.preSkip) / RATE };
  }

  global.LexOgg = { RATE, PREROLL, packetSamples, silence, makeWriter, write, buildIndex, sliceRange, crc32 };
})(typeof self !== 'undefined' ? self : globalThis);
