// webchat/wc-attach.js — pictures and any files in the composer (files since 2026-11-17:
// lex-file-attach.js, the cards over the field — LexMessage.fileChip, В7.49).
//
// Three ways in — the paperclip, a paste, a drag — and one path out. The rules
// are the extension's, because the thing on the other end is the same server
// and the same providers: shrink anything wider than 1600 px, refuse anything
// over 3 MB of base64, and send the picture as a neutral block beside the text.
//
// ── Two things this surface does BETTER than the extension, not merely
// differently ───────────────────────────────────────────────────────────────
//
// 1. STORAGE IS LOCAL. In the extension the picture crosses into the service
//    worker and back through three messages, because the IndexedDB it wants
//    lives on chrome-extension:// and a content script's storage APIs belong
//    to whatever site it is standing on. That relay costs two base64
//    conversions of every image — sendMessage serialises through JSON and
//    turns a Blob into {} — so every picture crosses twice, as text, at 4/3
//    size. Here the database is on our own origin: the Blob is stored AS a
//    Blob and shown through URL.createObjectURL, with no encoding at all.
//
// 2. HEIC DECODES IN THE PAGE. The extension raises an invisible document for
//    it, for two reasons that are both gone here: the decoder is wasm and
//    needs a CSP that allows it (an extension has one; an arbitrary host page
//    is a coin-flip), and it needs a canvas, which a service worker has not.
//    This page is ours, so libheif loads straight into it. It is 1.4 MB, so it
//    loads ON DEMAND — the first HEIC pays, nothing else does.
//
// The teacher does not draw pictures, only reads them.
(function (global) {
  'use strict';

  const { el, icon, toast } = WcUI;
  // A failure kept quiet here so that the message goes on tells its place (lex-busy.js, «A failure leaves a trace»).
  const fault = (place, err, code) => { if (global.LexBusy && global.LexBusy.fault) global.LexBusy.fault(place, err, code); };
  // A file that went nowhere leaves the bucket; one that stayed there is nobody's.
  const dropFile = (path) => {
    global.LexFileAttach.webDrop(path).then((gone) => { if (!gone) fault('files: left in the bucket'); }).catch((err) => fault('files: left in the bucket', err));
  };

  const MAX_WIDTH = 1600;
  // The ceiling is on BASE64 CHARACTERS, not on image bytes: 3 MiB of base64 is
  // about 2.25 MB of picture. The server's body cap is 5 MB and the body also
  // carries the whole conversation, so refusing here beats eating a 413.
  const MAX_BASE64 = 3 * 1024 * 1024;
  // How many pictures one message carries AS PICTURES (30.11.2026, the limit of the server's cc-pictures.ts); one more is
  // a file. And how much base64 they may take together: the request is one body of 5 MB (llm-proxy
  // LEX_MAX_TEXT_BODY_BYTES) with the words and the meta beside them. Over it the larger pictures are pressed (fitAll).
  const MAX_PICTURES = 8;
  const MAX_TOTAL = 4 * 1024 * 1024;
  const GIF = 'image/gif';
  const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp', GIF];
  const HEIC_MIMES = ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'];

  const isHeic = (file) => HEIC_MIMES.indexOf(file.type) >= 0 || /\.hei[cf]$/i.test(file.name || '');
  const isAccepted = (file) => ACCEPTED.indexOf(file.type) >= 0;

  // ── The picture store ────────────────────────────────────────────────────
  // Its own database, not the key-value one: pixels and settings have nothing
  // to do with each other, and a store of megabyte blobs inside the settings DB
  // would be read every time anything asks for a setting.
  const DB_NAME = 'lex_webchat_images';
  const STORE = 'images';
  let dbPromise = null;

  function db() {
    if (dbPromise) return dbPromise;
    // Соединение переживает удаление базы (чистка при выходе) и остаётся
    // мёртвым: транзакция по нему кидает NotFoundError. Поэтому обещание
    // сбрасывается, как только соединение закрылось или база снесена, — иначе
    // после повторного входа местное хранилище не заработало бы до
    // перезагрузки страницы.
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(STORE)) {
          const st = d.createObjectStore(STORE, { keyPath: 'key' });
          st.createIndex('ts', 'ts');
        }
      };
      req.onsuccess = () => {
        const d = req.result;
        d.onclose = () => { dbPromise = null; };
        d.onversionchange = () => { try { d.close(); } catch (_) { /* closed already */ } dbPromise = null; };
        resolve(d);
      };
      req.onerror = () => { dbPromise = null; reject(req.error); };
    });
    return dbPromise;
  }

  async function put(record) {
    await withDb((d) => new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(record);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    }));
    evict().catch((err) => fault('pictures: the store of this device not trimmed', err));
    return record.key;
  }

  // Одна повторная попытка на мёртвом соединении: база могла быть удалена
  // чисткой при выходе, и второй заход открывает её заново.
  async function withDb(run) {
    try {
      return await run(await db());
    } catch (e) {
      if (!e || (e.name !== 'NotFoundError' && e.name !== 'InvalidStateError')) throw e;
      dbPromise = null;
      return run(await db());
    }
  }

  async function get(key) {
    return withDb((d) => new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, 'readonly');
      const r = tx.objectStore(STORE).get(key);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    }));
  }

  // Один объект из приватного бакета. Подписанных адресов нет вовсе: запрос
  // идёт с обычным заголовком входа, и право на объект сервер проверяет на
  // КАЖДЫЙ запрос (политика чтения своего префикса на storage.objects).
  async function fetchFromBucket(path) {
    const A = global.LexWebAuth;
    if (!A || typeof path !== 'string' || path.indexOf('user-attachments/') !== 0) return null;
    const token = await A.validToken();
    if (!token) return null;
    const resp = await fetch(A.supabaseUrl() + '/storage/v1/object/authenticated/' + path, {
      headers: { apikey: A.anonKey(), Authorization: 'Bearer ' + token },
    });
    if (!resp.ok) return null;
    return resp.blob();
  }

  const MAX_COUNT = 300;
  const MAX_BYTES = 100 * 1024 * 1024;
  const CACHE_MAX_BYTES = 10 * 1024 * 1024;   // a file read back from the bucket bigger than this is not kept (url)

  // Oldest out first, same two ceilings the extension uses. Reads only the
  // metadata it needs to decide — never the pixels.
  async function evict() {
    const d = await db();
    const rows = await new Promise((resolve, reject) => {
      const tx = d.transaction(STORE, 'readonly');
      const out = [];
      const cur = tx.objectStore(STORE).index('ts').openCursor();
      cur.onsuccess = (e) => {
        const c = e.target.result;
        if (!c) { resolve(out); return; }
        out.push({ key: c.value.key, ts: c.value.ts, bytes: c.value.bytes || 0 });
        c.continue();
      };
      cur.onerror = () => reject(tx.error);
    });
    let total = rows.reduce((n, r) => n + r.bytes, 0);
    const doomed = [];
    let i = 0;
    while ((rows.length - doomed.length > MAX_COUNT || total > MAX_BYTES) && i < rows.length) {
      doomed.push(rows[i].key);
      total -= rows[i].bytes;
      i++;
    }
    if (!doomed.length) return;
    const w = await db();
    await new Promise((resolve) => {
      const tx = w.transaction(STORE, 'readwrite');
      doomed.forEach((k) => tx.objectStore(STORE).delete(k));
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    });
  }

  // ── HEIC, loaded only when one turns up ──────────────────────────────────
  //
  // Ищется в ДВУХ местах, и это не перестраховка, а две настоящие раскладки:
  //   · в выкладке всё сложено ПЛОСКО в один каталог `/app/` — библиотека
  //     лежит там же, рядом с этим файлом, и никакого `vendor/` там нет:
  //     сборщик копирует файлы по имени, без подкаталогов
  //     (dev-tools/build-webchat.mjs);
  //   · в разработке страница лежит в `webchat/`, а библиотека — общая с
  //     расширением, на уровень выше, в `vendor/`.
  // Путь считается от адреса ЭТОГО файла, а не от адреса страницы: иначе он
  // разъедется, как только чат откроют не с `/index.html`.
  //
  // ⚠ Здесь стояло `vendor/libheif-bundle.js` — адрес, которого нет НИ В ОДНОЙ
  // из двух раскладок: в выкладке подкаталога `vendor/` не существует, в
  // разработке его нет и подавно (`webchat/vendor/` не заводили). Из-за этого
  // фотография с айфона не открывалась на живой странице вообще — оба адреса
  // отдавали 404, и человек видел «could not load the heic decoder». Прожило
  // незамеченным, потому что сценарий гоняет чат с ЛОКАЛЬНОГО сервера, который
  // раздаёт весь чекаут: там второй адрес (`../vendor/…`) исправно работает, и
  // до первого дело не доходит. Ровно это теперь стережёт сборка — она
  // проверяет адреса ПО СОБРАННОМУ КАТАЛОГУ, а не по исходникам.
  const SELF_DIR = (document.currentScript && document.currentScript.src)
    ? document.currentScript.src.replace(/[^/]+$/, '')
    : './';
  const HEIF_CANDIDATES = ['libheif-bundle.js', '../vendor/libheif-bundle.js'];

  let heifPromise = null;
  function loadHeif() {
    if (heifPromise) return heifPromise;
    const tryOne = (i) => new Promise((resolve, reject) => {
      if (i >= HEIF_CANDIDATES.length) { reject(new Error('could not load the heic decoder')); return; }
      const el = document.createElement('script');
      el.src = new URL(HEIF_CANDIDATES[i], SELF_DIR).href;
      el.onload = () => (global.libheif ? resolve(global.libheif()) : reject(new Error('libheif did not come up')));
      el.onerror = () => { el.remove(); resolve(tryOne(i + 1)); };
      document.head.append(el);
    });
    heifPromise = tryOne(0).catch((err) => { heifPromise = null; throw err; });
    return heifPromise;
  }

  async function decodeHeic(file) {
    const mod = await loadHeif();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const images = new mod.HeifDecoder().decode(bytes);
    if (!images || !images.length) throw new Error('no images inside the heic file');
    const image = images[0];
    const width = image.get_width();
    const height = image.get_height();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const data = ctx.createImageData(width, height);
    await new Promise((resolve, reject) => {
      image.display(data, (d) => (d ? resolve() : reject(new Error('heic: did not render'))));
    });
    ctx.putImageData(data, 0, 0);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
    if (!blob) throw new Error('heic: jpeg not produced');
    return blob;
  }

  // ── Normalising ──────────────────────────────────────────────────────────
  async function decodeBitmap(blob) {
    if (global.createImageBitmap) {
      try { return await createImageBitmap(blob); } catch (_) { /* fall through */ }
    }
    const url = URL.createObjectURL(blob);
    try {
      return await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('the image did not open'));
        img.src = url;
      });
    } finally { URL.revokeObjectURL(url); }
  }

  // A picture drawn again as a JPEG no wider than `width` (and no wider than it is).
  async function shrinkTo(blob, w, h, width, quality) {
    const outW = Math.min(w, width);
    const outH = Math.max(1, Math.round(h * outW / w));
    const canvas = global.OffscreenCanvas
      ? new OffscreenCanvas(outW, outH)
      : Object.assign(document.createElement('canvas'), { width: outW, height: outH });
    const ctx = canvas.getContext('2d');
    // JPEG has no alpha, so a transparent PNG would come out with black where
    // it was see-through. White underlay first.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, outW, outH);
    const bitmap = await decodeBitmap(blob);
    ctx.drawImage(bitmap, 0, 0, outW, outH);
    if (bitmap.close) bitmap.close();
    const out = canvas.convertToBlob
      ? await canvas.convertToBlob({ type: 'image/jpeg', quality })
      : await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
    // The extension's version falls back to the ORIGINAL blob here while still
    // reporting mime 'image/jpeg' and the shrunken dimensions — the attachment
    // then lies about its own format and size. Refusing is the honest answer:
    // an encoder that returned nothing produced nothing.
    if (!out) throw new Error('could not re-encode the image');
    return { blob: out, mime: 'image/jpeg', width: outW, height: outH };
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => {
        const s = String(fr.result || '');
        resolve(s.slice(s.indexOf(',') + 1));
      };
      fr.onerror = () => reject(fr.error || new Error('the file could not be read'));
      fr.readAsDataURL(blob);
    });
  }

  async function normalize(file) {
    if (!file || !file.size) throw new Error('the file is empty');

    let blob = file;
    let mime = file.type;
    if (isHeic(file)) {
      blob = await decodeHeic(file);
      mime = 'image/jpeg';
    } else if (!isAccepted(file)) {
      throw new Error('unsupported format: ' + (file.type || 'unknown'));
    }

    const bitmap = await decodeBitmap(blob);
    let width = bitmap.width;
    let height = bitmap.height;
    if (bitmap.close) bitmap.close();

    // Width is the ONLY trigger. Under 1600 px the original bytes go out
    // untouched — re-encoding a small picture only loses quality. A GIF is never
    // drawn anew: it would lose its animation (fitAll sends it as a file instead).
    if (width > MAX_WIDTH && mime !== GIF) {
      const shrunk = await shrinkTo(blob, width, height, MAX_WIDTH, 0.9);
      blob = shrunk.blob;
      mime = shrunk.mime;
      width = shrunk.width;
      height = shrunk.height;
    }

    const base64 = await blobToBase64(blob);
    if (base64.length > MAX_BASE64) {
      // A picture that does not fit a request goes as a file (acceptImage), where the chat takes files.
      throw Object.assign(new Error('image too large — ' + Math.round(blob.size / 1024 / 1024 * 10) / 10 + ' MB'), { large: true });
    }

    return { blob, mime, base64, width, height, bytes: blob.size };
  }

  // Several pictures of one message fit the one request: while they are over MAX_TOTAL together, every picture over its
  // share is drawn again smaller, step by step. What is shown and kept is what goes. A GIF is not drawn anew (it would
  // lose its animation): what still does not fit after the steps goes as a file, a GIF first, the largest first.
  const PRESS = [[1600, 0.82], [1280, 0.78], [1024, 0.72], [800, 0.66], [640, 0.6]];
  let fitting = Promise.resolve();   // one at a time
  async function fitAll() {
    const total = () => pending.reduce((n, a) => n + a.base64.length, 0);
    for (const [width, quality] of PRESS) {
      if (total() <= MAX_TOTAL) return;
      const share = Math.floor(MAX_TOTAL / pending.length);
      for (const a of pending.slice().sort((x, y) => y.base64.length - x.base64.length)) {
        if (a.mime === GIF || a.base64.length <= share || total() <= MAX_TOTAL) continue;
        const row = await get(a.key).catch(() => null);
        if (!row || !row.blob || pending.indexOf(a) < 0) continue;
        const s = await shrinkTo(row.blob, a.width, a.height, width, quality).catch(() => null);
        if (!s || s.blob.size >= row.blob.size) continue;
        const base64 = await blobToBase64(s.blob);
        await put({ key: a.key, blob: s.blob, mime: s.mime, width: s.width, height: s.height, bytes: s.blob.size, ts: Date.now() });
        Object.assign(a, { base64, mime: s.mime, width: s.width, height: s.height });
      }
    }
    const ps = fieldParts();
    if (!global.LexFileAttach || (ps && !ps.files)) return;
    const bySize = (x, y) => (y.mime === GIF) - (x.mime === GIF) || y.base64.length - x.base64.length;
    while (total() > MAX_TOTAL) {
      const a = pending.slice().sort(bySize)[0];
      const bytes = Uint8Array.from(atob(a.base64), (c) => c.charCodeAt(0));
      URL.revokeObjectURL(a.previewUrl);
      pending.splice(pending.indexOf(a), 1);
      acceptFile(new File([bytes], a.name || 'picture.' + (a.mime.split('/')[1] || 'jpg'), { type: a.mime }));
    }
  }

  // ── The strip above the composer ─────────────────────────────────────────
  const pending = [];     // {key, seq, name, mime, width, height, base64, previewUrl, node} in the order they were chosen
  let picSeq = 0;
  const reading = [];     // {seq, node, home}: pictures still being read — the arrow and a held send wait for them (ready)
  let coming = [];        // the pictures of the draft restore() has not drawn yet: they are the field's already (snapshot)
  let restored = Promise.resolve();
  // The field is of one chat at a time, and a picture may still be read, a file still go up when that chat is left. Whose
  // field it was is fixed at the choice — `home`, the key of its draft (WcAttach.fieldKey, set by the page): it lands on
  // the field of that chat, or in its draft (onAway) when another one is on the screen.
  const homeNow = () => (typeof WcAttach.fieldKey === 'function' ? WcAttach.fieldKey() : null) || null;
  const readingHere = () => reading.filter((r) => r.home === homeNow());
  const roaming = [];     // files still on their way up whose chat was left
  function away(home, more) {
    if (!home || typeof WcAttach.onAway !== 'function') return;
    try { WcAttach.onAway(home, more); } catch (e) { console.warn('[wc-attach] away:', e && e.message); }
  }
  const pictureRef = (a) => ({ key: a.key, seq: a.seq, mime: a.mime, width: a.width, height: a.height, ...(a.name ? { name: a.name } : {}) });
  const fileRef = (f) => ({ name: f.name, mime: f.mime, bytes: f.bytes, rec: f.rec });
  // In the order they were chosen, whatever was read first.
  function place(att) {
    att.node = chipFor(att);
    const at = pending.findIndex((a) => a.seq > att.seq);
    if (at < 0) pending.push(att); else pending.splice(at, 0, att);
  }
  let elStrip, elForm, elInput, elFile, elAnyFile;

  // ── Any file (2026-11-17, lex-file-attach.js) ────────────────────────────
  // {id, name, mime, bytes, busy, rec, node}: uploaded at once; `rec` — its record for the turn once
  // the server has it. A picture keeps its own way above (sent to the model as a picture).
  const files = [];
  let fileSeq = 0;
  const readyWaits = [];   // WcAttach.ready(): resolved by paint() once no file uploads
  const pictureWaits = []; // WcAttach.pictures(): resolved once no picture is being read
  let fileFails = 0;       // uploads that did not reach the server (a wait of ready() over one sends nothing)

  function fileChipFor(f) {
    return global.LexMessage.fileChip({ name: f.name, mime: f.mime, bytes: f.bytes }, {
      busy: f.busy, progress: f.share, onRemove: () => removeFile(f.id),
    });
  }
  // The share of a file that went up (the ring of a file on its way, В7.111): its card on the field and, once a
  // message took it, the card in the bubble (entryOf → progress).
  function shareOf(f, p) {
    f.share = p;
    if (f.node && typeof f.node.setProgress === 'function') f.node.setProgress(p);
    for (const cb of f.hear || []) { try { cb(p); } catch (_) { /* a card that is gone */ } }
  }

  function paint() {
    const nodes = pending.concat(readingHere()).sort((a, b) => a.seq - b.seq).map((a) => a.node);
    if (files.length) {
      nodes.push(el('.lex-file-chips', {}, files.map((f) => { f.node = fileChipFor(f); return f.node; })));
    }
    elStrip.replaceChildren(...nodes);
    elStrip.hidden = !nodes.length;
    settle();
    WcComposer.refresh();
    // What the field holds changed: the draft of the chat keeps it (wc-app.js, lex-drafts.js).
    if (typeof WcAttach.onChange === 'function') {
      try { WcAttach.onChange(); } catch (e) { console.warn('[wc-attach] change:', e && e.message); }
    }
  }
  const waiting = () => readingHere().length + coming.length > 0 || files.some((f) => f.busy);
  function settle() {
    if (readyWaits.length && !waiting()) readyWaits.splice(0).forEach((r) => r());
    if (pictureWaits.length && !readingHere().length) pictureWaits.splice(0).forEach((r) => r());
  }
  // Every detach() makes the pictures a restore() is still reading not this field's.
  let restoreSeq = 0;

  function removeFile(id) {
    const i = files.findIndex((f) => f.id === id);
    if (i < 0) return;
    const [f] = files.splice(i, 1);
    f.gone = true;
    // Still on its way up: the cross stops the upload itself.
    if (f.stop && !f.rec) f.stop.abort();
    // Uploaded already — out of the bucket too: a file that never went with a message is nobody's.
    if (f.rec && global.LexFileAttach) dropFile(f.rec.path);
    paint();
  }

  // One upload of a file of the field (В7.49). It starts at the moment of the choice and its promise stays on the entry
  // (f.wait → the record or null): the message does not wait for it any more — the bubble stands at the press and the
  // send waits for the files itself (wc-app.js, 27.11.2026: «sending a file is instant, like a text»). On the field a
  // failure takes the card off and says why; a file the message took already (f.taken) is that message's: its failure
  // is said under the bubble (not sent, Retry), not here.
  function uploadEntry(f, chatKey) {
    const F = global.LexFileAttach;
    f.busy = true;
    f.reason = null;
    f.share = null;
    f.stop = typeof AbortController === 'function' ? new AbortController() : null;
    f.wait = (async () => {
      const up = await F.webPost(f.file, chatKey, { onProgress: (p) => shareOf(f, p), signal: f.stop ? f.stop.signal : undefined });
      if (f.gone) {
        // Taken off while it uploaded: the object the server just wrote goes too.
        if (up.ok) dropFile(up.path);
        return null;
      }
      f.busy = false;
      const r = roaming.indexOf(f);
      if (r >= 0) roaming.splice(r, 1);
      if (!up.ok) {
        f.reason = up.reason || 'failed';
        if (f.reason !== 'aborted') fault('files: not uploaded', null, f.reason);
        if (!f.taken) {
          const i = files.indexOf(f);
          if (i >= 0) files.splice(i, 1);
          fileFails++;
          paint();
          toast(F.refusal(up.reason), { error: true });
        }
        return null;
      }
      f.rec = F.record(up, f.file);
      f.mime = f.rec.mime;
      // Its chat was left meanwhile: the file is in that chat's draft.
      if (r >= 0) away(f.home, { files: [fileRef(f)] });
      else if (!f.taken) paint();
      return f.rec;
    })();
    return f.wait;
  }

  async function acceptFile(file, home = homeNow()) {
    const F = global.LexFileAttach;
    const here = home === homeNow();
    const why = F.check(file, here ? pending.length + files.length : 0);
    if (why) { toast(F.refusal(why), { error: true }); return; }
    const f = { id: ++fileSeq, name: file.name || 'file', mime: file.type || '', bytes: file.size, busy: true, rec: null, file, home };
    (here ? files : roaming).push(f);
    uploadEntry(f, (WcAttach.chatKey && WcAttach.chatKey()) || null);
    paint();
    await f.wait;
  }

  // What a message keeps of a file of its own (wc-app.js): the record once it is in the bucket; until then the bytes
  // (the File) and the promise of its upload. Out of the field from this moment.
  function entryOf(f) {
    f.taken = true;
    return {
      name: f.name, mime: f.mime, bytes: f.bytes, rec: f.rec || null, file: f.file || null,
      wait: f.wait || Promise.resolve(f.rec || null),
      get busy() { return !f.rec && !f.reason && !f.gone; },
      get reason() { return f.reason; },
      // The share that went up, told now and on every step (the ring of the card in the bubble, В7.111).
      progress(cb) { (f.hear = f.hear || []).push(cb); cb(f.share == null ? null : f.share); },
      cancel() { if (!f.rec) { f.gone = true; if (f.stop) f.stop.abort(); } },
    };
  }

  function chipFor(att) {
    const chip = el('.wc-chip', { style: { backgroundImage: `url("${att.previewUrl}")` } }, [
      el('button.wc-chip-x', {
        type: 'button', title: 'Remove', 'aria-label': 'Remove image',
        onclick: () => remove(att.key),
      }, [icon('x')]),
    ]);
    return chip;
  }

  function remove(key) {
    const i = pending.findIndex((a) => a.key === key);
    if (i < 0) return;
    URL.revokeObjectURL(pending[i].previewUrl);
    pending.splice(i, 1);
    paint();
  }

  // What the field of the open chat takes (LexComposer.parts of its profile): the one answer for a choice, a paste and a
  // drop — there is no other place that says «this chat takes no files».
  const fieldParts = () => (global.WcComposer && typeof WcComposer.parts === 'function' ? WcComposer.parts() : null);
  function refused() {
    const why = global.LexComposer && typeof global.LexComposer.refuseFiles === 'function'
      ? global.LexComposer.refuseFiles(fieldParts()) : null;
    if (why) toast(why, { error: true });
    return !!why;
  }
  // Several files of one choice, paste or drop, in their order.
  function acceptAll(list, opts) {
    const all = Array.from(list || []).filter(Boolean);
    if (!all.length || refused()) return;
    all.forEach((f) => accept(f, opts));
  }

  // Where a file goes. A picture the image path takes, when the model reads pictures and the message has room for one
  // more picture, — as a picture; anything else, and a picture past MAX_PICTURES, — as a file.
  function accept(file, opts) {
    if (!file || refused()) return;
    const ps = fieldParts();
    const asPicture = global.LexFileAttach && LexFileAttach.isPicture(file) && pending.length + coming.length + readingHere().length < MAX_PICTURES
      && (!ps || ps.image) && !(opts && opts.asFile) && (typeof WcAttach.readsImages !== 'function' || WcAttach.readsImages());
    if (asPicture || !global.LexFileAttach) { acceptImage(file); return; }
    acceptFile(file);
  }

  async function acceptImage(file) {
    if (!file || refused()) return;
    const pictures = pending.length + coming.length + readingHere().length;
    if (pictures >= MAX_PICTURES) { acceptFile(file); return; }
    if (global.LexFileAttach && pictures + files.length >= LexFileAttach.MAX_COUNT) {
      toast(LexFileAttach.refusal('count'), { error: true });
      return;
    }
    const seq = ++picSeq;
    const busy = el('.wc-chip.is-busy');
    const slot = { seq, node: busy, home: homeNow() };
    const asFile = global.LexFileAttach && (fieldParts() || { files: true }).files;
    reading.push(slot);
    paint();
    // The common ring of a wait (lex-busy.js, В7.74): on the preview after 500 ms, never a ring of its own.
    const unbusy = global.LexBusy ? global.LexBusy.start(busy, { block: false }) : () => {};
    try {
      const n = await normalize(file);
      const key = 'img_' + ((global.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now() + '_' + seq);
      await put({ key, blob: n.blob, mime: n.mime, width: n.width, height: n.height, bytes: n.bytes, ts: Date.now() });
      const att = { key, seq, name: file.name || '', mime: n.mime, width: n.width, height: n.height, base64: n.base64 };
      // The chat was left while the picture was read: it was the field of that chat, and is in its draft.
      if (slot.home !== homeNow()) away(slot.home, { images: [pictureRef(att)] });
      else {
        att.previewUrl = URL.createObjectURL(n.blob);
        place(att);
        fitting = fitting.then(fitAll).catch((err) => console.warn('[wc-attach] fit:', err && err.message));
        await fitting;
      }
    } catch (err) {
      if (err && err.large && asFile) acceptFile(file, slot.home);
      else toast(String((err && err.message) || err), { error: true });
    } finally {
      reading.splice(reading.indexOf(slot), 1);
      unbusy();
      paint();
    }
  }

  // Every file of a paste or a drop: a picture first (it takes the picture's place), then the rest.
  function filesFrom(dt) {
    if (!dt) return [];
    let list = dt.files ? Array.from(dt.files) : [];
    if (!list.length && dt.items) {
      list = Array.from(dt.items).filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean);
    }
    const pic = (f) => /^image\//.test(f.type) || /\.hei[cf]$/i.test(f.name || '');
    return list.filter(pic).concat(list.filter((f) => !pic(f)));
  }

  const WcAttach = {
    ready: true,
    MAX_WIDTH,
    MAX_BASE64,
    MAX_PICTURES,
    MAX_TOTAL,

    init() {
      elStrip = document.getElementById('wc-attachments');
      elForm = document.getElementById('wc-composer');
      elInput = document.getElementById('wc-input');
      elFile = document.getElementById('wc-file');

      elFile.addEventListener('change', () => {
        const list = elFile.files ? Array.from(elFile.files) : [];
        elFile.value = '';       // same file twice in a row must fire again
        acceptAll(list);
      });
      // «File» of «+»: any type, several at once.
      elAnyFile = document.getElementById('wc-anyfile');
      if (elAnyFile) {
        elAnyFile.addEventListener('change', () => {
          const list = elAnyFile.files ? Array.from(elAnyFile.files) : [];
          elAnyFile.value = '';
          acceptAll(list);
        });
      }

      elInput.addEventListener('paste', (e) => {
        const list = filesFrom(e.clipboardData);
        if (!list.length) return;          // plain text paste is left alone
        // A copy of both (a cell of a table, a page): a chat that takes no files takes its words.
        const words = e.clipboardData && Array.from(e.clipboardData.types || []).includes('text/plain');
        if (words && global.LexComposer.refuseFiles(fieldParts())) return;
        e.preventDefault();
        acceptAll(list);
      });

      // A depth counter, not a boolean: dragging over a child fires
      // dragleave on the parent, and a boolean makes the highlight flicker.
      let depth = 0;
      // Files over Docs (the section, a page tile of the board) are the page's: lex-doc-editor.js takes them where its
      // drop line stands; never the field's, and no zone rises from there. Elsewhere in Docs (the tree) the browser still
      // does not open the file in place of the page.
      const inDoc = (e) => !!(e.target && e.target.closest && e.target.closest('.lx-doc, .lex-docs, .lex-board-doc-sheet'));
      const filesIn = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
      const hasFiles = (e) => {
        if (!filesIn(e)) return false;
        if (!inDoc(e)) return true;
        if (e.type === 'dragover' || e.type === 'drop') { e.preventDefault(); if (e.type === 'dragover') e.dataTransfer.dropEffect = 'none'; }
        return false;
      };
      // The zone over the chat while files are dragged over the window (В7.113, the board «Вложения»): one «Add to the
      // message» — what is dropped goes on the field, as by the paperclip.
      let zone = null;
      const showZone = (on) => {
        const main = elForm.closest('.wc-main') || document.querySelector('.wc-main');
        if (!on) { if (zone) { zone.root.remove(); zone = null; } elForm.classList.remove('is-dropping'); return; }
        elForm.classList.add('is-dropping');
        if (zone || !main || !global.LexMessage || !LexMessage.dropZone) return;
        // What it promises is the profile of the chat (LexComposer.dropWords): a chat that takes no files says so here too.
        const words = global.LexComposer.dropWords(fieldParts(), global.LexFileAttach ? LexFileAttach.MAX_COUNT : 10);
        zone = LexMessage.dropZone({ title: words.title, note: words.note });
        zone.hot(words.takes);
        main.appendChild(zone.root);
      };

      document.addEventListener('dragenter', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth++;
        showZone(true);
      });
      document.addEventListener('dragover', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        // Without this Chrome never fires `drop` at all.
        const ps = fieldParts();
        e.dataTransfer.dropEffect = ps && !ps.files ? 'none' : 'copy';
      });
      document.addEventListener('dragleave', (e) => {
        if (!hasFiles(e)) return;
        depth = Math.max(0, depth - 1);
        if (!depth) showZone(false);
      });
      document.addEventListener('drop', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        depth = 0;
        showZone(false);
        acceptAll(filesFrom(e.dataTransfer));
      });
    },

    pick() {
      // A model that cannot see is told about, not silently allowed to
      // receive a picture it will ignore.
      elFile.click();
    },

    // «File» of «+».
    pickFile() {
      if (elAnyFile) elAnyFile.click();
    },

    // Set by the page: does the model of this chat read pictures (a picture picked as a file goes
    // the picture's way only then), and the key of the open chat (the folder of the file).
    readsImages: null,
    chatKey: null,

    // Pictures and files together: what the composer counts as «something to send».
    count() { return pending.length + coming.length + readingHere().length + files.length; },
    // The same as a list of what it is — [{kind: 'image' | 'file', name}] — for the words of a held send with no text
    // (LexComposer.filesAloneWords: «Photo», the file's name, «N files»).
    what() {
      const pics = pending.length + coming.length + readingHere().length;
      return Array.from({ length: pics }, () => ({ kind: 'image', name: 'Photo' }))
        .concat(files.map((f) => ({ kind: 'file', name: (f.rec && f.rec.name) || f.name || 'File' })));
    },
    // A file still uploading, a picture still being read — the message waits.
    busy() { return waiting(); },
    // Resolves once every picture of the field is read (a message leaves with all of them), those of its draft too; at
    // once when none is.
    pictures() {
      return Promise.all([restored, readingHere().length ? new Promise((r) => pictureWaits.push(r)) : null]);
    },
    // Resolves once no file of the field is uploading (В7.49, 27.11.2026): the message waits for its file instead of
    // a refusal — the card shows the common ring after 500 ms meanwhile (lex-message.css, .lex-file-chip.is-busy).
    // It resolves false when a file of the wait did not upload (the toast said why): then nothing goes.
    ready() {
      if (!waiting()) return Promise.resolve(true);
      const at = fileFails;
      return new Promise((r) => readyWaits.push(() => r(fileFails === at)));
    },

    // The files of this message, handed to the sender and taken off the field — uploaded or still on their way
    // (27.11.2026: the message does not wait for its files before it stands in the chat). Each: { name, mime, bytes,
    // rec (the record once in the bucket, else null), file (the bytes), wait (→ the record or null), busy, reason,
    // cancel() }.
    takeFiles() {
      const out = files.map(entryOf);
      files.length = 0;
      paint();
      return out;
    },

    // A file of a message that did not upload, once more (Retry of a message not sent): its bytes from memory (the
    // File) or from this page's store (keepBlob, a reload ago). → a fresh entry as takeFiles gives, or null when the
    // bytes are not on this device any more.
    async uploadAgain(e, chatKey) {
      if (!e) return null;
      if (e.rec && e.rec.path) return entryOf({ name: e.name, mime: e.mime, bytes: e.bytes, rec: e.rec, busy: false });
      let file = e.file || null;
      if (!file && e.blob) {
        let row = null;
        try { row = await get(e.blob); } catch (_) { row = null; }
        if (row && row.blob) file = new File([row.blob], e.name || 'file', { type: e.mime || row.mime || '' });
      }
      if (!file) return null;
      const f = { id: ++fileSeq, name: e.name || file.name || 'file', mime: e.mime || file.type || '', bytes: e.bytes || file.size, busy: true, rec: null, file, taken: true };
      uploadEntry(f, chatKey || null);
      return entryOf(f);
    },

    // The bytes of a file still on its way, kept in this page's store under a key, so a message that did not go
    // survives a reload with what it needs for Retry (wc-app.js, the store of unsent messages). Big files are not
    // kept (the store holds 100 MB in all): → the key or null.
    async keepBlob(file) {
      if (!file || !file.size || file.size > 25 * 1024 * 1024) return null;
      const key = 'file_' + ((global.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now() + '_' + Math.random());
      try { await put({ key, blob: file, mime: file.type || '', bytes: file.size, ts: Date.now() }); return key; } catch (_) { return null; }
    },
    async dropBlob(key) {
      if (!key) return;
      try {
        await withDb((d) => new Promise((resolve) => {
          const tx = d.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).delete(key);
          tx.oncomplete = resolve;
          tx.onerror = resolve;
        }));
      } catch (_) { /* nothing kept: nothing to drop */ }
    },

    // «Edit» of a message that did not go: its files back on the field — an uploaded one by its record, one that did
    // not upload from its bytes (it uploads again, its card with the common ring meanwhile).
    async putBack(list) {
      for (const e of Array.isArray(list) ? list : []) {
        if (!e) continue;
        if (files.length + pending.length >= global.LexFileAttach.MAX_COUNT) break;
        if (e.rec && e.rec.path) {
          files.push({ id: ++fileSeq, name: e.name || e.rec.name || 'file', mime: e.rec.mime || e.mime || '', bytes: e.rec.bytes || e.bytes || 0, busy: false, rec: e.rec });
          paint();
          continue;
        }
        let file = e.file || null;
        if (!file && e.blob) {
          let row = null;
          try { row = await get(e.blob); } catch (_) { row = null; }
          if (row && row.blob) file = new File([row.blob], e.name || 'file', { type: e.mime || row.mime || '' });
        }
        if (file) acceptFile(file);
      }
    },

    // Handed to the sender and cleared: the strip's job ends where the turn
    // begins. previewUrl survives — the bubble shows it.
    take() {
      const out = pending.slice();
      pending.length = 0;
      if (elStrip) paint();
      return out;
    },

    // The window says when what the field holds changed (paint): the draft of the chat keeps it.
    onChange: null,
    // The key of the field now, and the draft of a chat that is not on the screen any more: onAway(key, { images, files })
    // — what was chosen there and was ready only after the chat was left.
    fieldKey: null,
    onAway: null,
    // A new chat got its key: what is still being read for its field is that key's.
    rehome(from, to) {
      for (const x of reading.concat(roaming, files)) if (x.home === from) x.home = to;
    },

    // The draft of a chat (lex-drafts.js `attach`): what the field holds, as words a store can keep — a
    // picture by its key in this page's store of pictures (the pixels stay there), a file by its record
    // (it is in the bucket already). A file still uploading is not kept: it has no record yet.
    // o.paths — a press that takes the field and may give it back (a refusal, 04.12.2026): a picture keeps the path it
    // was uploaded to, so it is not uploaded again; a draft keeps no path. The press's snapshot is there whenever the
    // field holds anything: a file still uploading is added to it once the press holds the field (holdBusy).
    snapshot(o) {
      const ref = o && o.paths ? (a) => Object.assign(pictureRef(a), a.path ? { path: a.path } : {}) : pictureRef;
      const images = pending.concat(coming).sort((a, b) => a.seq - b.seq).map(ref);
      const kept = files.filter((f) => f.rec).map(fileRef);
      if (o && o.paths) return this.count() ? { images, files: kept, entries: [] } : null;
      return images.length || kept.length ? { images, files: kept } : null;
    },
    // The press holds the field (wc-composer.js 'held'): the snapshot it was given is made again as the field stands
    // now (a file may have uploaded while the sheet of the time was open); a file still uploading goes on uploading,
    // kept as an entry (its upload's promise) — restore() gives it back, dropHeld() takes it off the bucket.
    holdBusy(snap) {
      if (!snap) return;
      const now = this.snapshot({ paths: true }) || { images: [], files: [] };
      snap.images = now.images;
      snap.files = now.files;
      snap.entries = files.filter((f) => !f.rec).map(entryOf);
    },

    // Off the field, as the chat is left: the picture stays in the store and the file in the bucket —
    // they are the draft of that chat now (snapshot), and come back with it (restore).
    detach() {
      restoreSeq += 1;   // what restore() still reads is not this field's any more
      coming = [];
      roaming.push(...files.filter((f) => f.busy));   // still on its way up: to the draft of its chat (uploadEntry)
      pending.forEach((a) => URL.revokeObjectURL(a.previewUrl));
      pending.length = 0;
      files.length = 0;
      if (elStrip) { elStrip.replaceChildren(); elStrip.hidden = true; }
      settle();
      if (global.WcComposer) WcComposer.refresh();
    },
    // The field is of the chat `fieldKey` now: a picture still being read for it and a file still on its way up stand in
    // it again.
    arrive() {
      const home = homeNow();
      for (let i = roaming.length - 1; i >= 0; i--) if (roaming[i].home === home) files.unshift(...roaming.splice(i, 1));
      if (files.length || readingHere().length) paint();
    },

    // The draft's pictures and files back on the field of its chat. A picture the store no longer has
    // (cleared by the ceiling of the store, another device) is not there: the rest comes back.
    restore(snap) {
      const mine = this.restoreNow(snap).catch((err) => console.warn('[wc-attach] restore:', err && err.message));
      restored = Promise.all([restored, mine]);
      return mine;
    },
    async restoreNow(snap) {
      if (!snap || typeof snap !== 'object') return;
      const mine = restoreSeq;
      const list = (Array.isArray(snap.images) ? snap.images.slice(0, MAX_PICTURES) : []).filter((im) => im && im.key)
        .map((im) => Object.assign({}, im, { seq: ++picSeq }));
      coming = coming.concat(list);
      for (const f of Array.isArray(snap.files) ? snap.files : []) {
        if (!f || !f.rec || !f.rec.path) continue;
        files.push({ id: ++fileSeq, name: f.name || f.rec.name || 'file', mime: f.mime || f.rec.mime || '', bytes: f.bytes || 0, busy: false, rec: f.rec });
      }
      // a file the press held while it uploaded: by its record once there, else its bytes once more
      for (const e of Array.isArray(snap.entries) ? snap.entries : []) {
        const rec = e && e.wait ? await e.wait.catch(() => null) : (e && e.rec);
        if (mine !== restoreSeq) return;
        if (rec && rec.path) files.push({ id: ++fileSeq, name: e.name || rec.name || 'file', mime: rec.mime || e.mime || '', bytes: rec.bytes || e.bytes || 0, busy: false, rec });
        else if (e && e.file) acceptFile(e.file);
      }
      if (files.length) paint();
      for (const im of list) {
        let row = null;
        let base64 = '';
        try {
          row = await get(im.key);
          if (row && row.blob) base64 = await blobToBase64(row.blob);
        } catch (_) { base64 = ''; }
        if (mine !== restoreSeq) return;
        coming = coming.filter((c) => c !== im);
        if (!base64 || pending.some((a) => a.key === im.key)) { paint(); continue; }
        place({
          key: im.key, seq: im.seq, name: im.name || '', mime: row.mime || im.mime, width: row.width || im.width, height: row.height || im.height,
          base64, previewUrl: URL.createObjectURL(row.blob), ...(im.path ? { path: im.path } : {}),
        });
        paint();
      }
      // Some of them were read after the chat had been left: together they may be too much for one request.
      if (!list.length) return;
      fitting = fitting.then(() => (mine === restoreSeq ? fitAll() : null)).catch((err) => console.warn('[wc-attach] fit:', err && err.message));
      await fitting;
    },

    // What the field holds, for a person without the model (the held arrow of a chat of the folders, 2026-11-26):
    // every file by its record (in the bucket already) and the pictures uploaded now (once: the path stays on a picture, so a
    // second press does not upload it again) — [{kind, path, mime, bytes?, name?}]. Nothing is taken off the field:
    // the caller takes it once the server took the text (sent()), or leaves it there after a refusal. Throws
    // Error(words) when the picture did not get into the bucket; a file still uploading is waited for (ready()).
    async forPerson(chatKey) {
      if (!(await WcAttach.ready())) throw new Error('The file did not upload. Try again.');
      const out = files.filter((f) => f.rec && f.rec.path).map((f) => ({
        kind: 'file', path: f.rec.path, mime: f.rec.mime || f.mime || '', ...(f.rec.bytes || f.bytes ? { bytes: f.rec.bytes || f.bytes } : {}),
        ...(f.rec.name || f.name ? { name: f.rec.name || f.name } : {}),
      }));
      const pics = [];
      for (const a of pending) {
        if (!a.path) {
          const up = await WcAttach.upload(a.key, chatKey);
          if (!up.ok) throw new Error('The picture did not upload. Try again.');
          a.path = up.path;
        }
        pics.push({ kind: 'image', path: a.path, mime: a.mime || 'image/jpeg' });
      }
      return pics.concat(out);
    },

    // The same for a text that stands in the chat at the press (27.11.2026): everything of the field is taken off it
    // NOW — { list: the cards to draw at once ([{kind, name, mime, bytes}]), done(): → the records as forPerson gives
    // them, throwing Error(words) when one did not get into the bucket, files: the entries (Retry, Edit), images }.
    takeForPerson(chatKey) {
      const ents = files.map(entryOf);
      const pics = pending.slice();
      files.length = 0;
      pending.length = 0;
      paint();
      // the picture itself (its preview on this page): the bubble of the press shows the photos as their album at once
      const list = pics.map((a) => ({ kind: 'image', name: 'Photo', mime: a.mime || 'image/jpeg', bytes: 0, ...(a.previewUrl ? { src: a.previewUrl } : {}) }))
        .concat(ents.map((e) => ({ kind: 'file', name: e.name, mime: e.mime, bytes: e.bytes })));
      const done = async () => {
        const out = [];
        for (const a of pics) {
          if (!a.path) {
            const up = await WcAttach.upload(a.key, chatKey);
            if (!up.ok) throw new Error('The picture did not upload. Check the connection and try again.');
            a.path = up.path;
          }
          out.push({ kind: 'image', path: a.path, mime: a.mime || 'image/jpeg' });
        }
        for (let i = 0; i < ents.length; i++) {
          let e = ents[i];
          let rec = e.rec || await e.wait;
          if (!rec) {
            // A file that failed before: its bytes go once more (Retry calls done() again).
            const again = e.failed ? await WcAttach.uploadAgain(e, chatKey) : null;
            if (again) { ents[i] = again; e = again; rec = await again.wait; }
          }
          if (!rec) { e.failed = true; throw new Error(global.LexFileAttach.refusal(e.reason)); }
          out.push({ kind: 'file', path: rec.path, mime: rec.mime || e.mime || '', ...(rec.bytes ? { bytes: rec.bytes } : {}), ...(rec.name ? { name: rec.name } : {}) });
        }
        return out;
      };
      // pictures — the same pictures as the field's snapshot keeps them: Edit puts them back as they were (restore).
      return { list, done, files: ents, images: pics, pictures: pics.map((a) => Object.assign(pictureRef(a), a.path ? { path: a.path } : {})) };
    },

    // A field the press held (snapshot with paths) is over — the text went, or was deleted: its files that went nowhere
    // (an order chat) leave the bucket; its pictures stay in this page's store, as any picture that was sent.
    dropHeld(snap) {
      const drop = (rec) => { if (rec && rec.path && global.LexFileAttach) dropFile(rec.path); };
      for (const f of (snap && Array.isArray(snap.files)) ? snap.files : []) if (f) drop(f.rec);
      for (const e of (snap && Array.isArray(snap.entries)) ? snap.entries : []) if (e && e.wait) e.wait.then(drop, () => {});
    },

    // The field's pictures and files went to a person (forPerson): off the field, kept in the bucket — the program that
    // sends takes them from there, maybe later (a text at a time).
    sent() {
      pending.forEach((a) => URL.revokeObjectURL(a.previewUrl));
      pending.length = 0;
      files.length = 0;
      paint();
    },

    // Everything off the field; the uploaded files out of the bucket too (they never went).
    clear() {
      pending.forEach((a) => URL.revokeObjectURL(a.previewUrl));
      pending.length = 0;
      files.splice(0).forEach((f) => {
        f.gone = true;
        if (f.rec && global.LexFileAttach) dropFile(f.rec.path);
      });
      if (elStrip) { elStrip.replaceChildren(); elStrip.hidden = true; }
    },

    // Reading a stored picture back — this is what makes an image survive a
    // reload. Local store first, then the bucket: while the blob is on this
    // machine nothing touches the network, and when it is not (another device,
    // or this one after signing out and back in) the same picture still comes
    // back. What arrives from the server is put into the local store under its
    // own path, so the second look at the same turn is local again.
    async url(key, path) {
      // ⚠️ У КАЖДОГО ШАГА СВОЙ try, И ЭТО НЕ ПЕДАНТИЗМ. Общий try вокруг всего
      // однажды уже съел работающую картинку: выход из аккаунта УДАЛЯЕТ базу
      // `lex_webchat_images`, а соединение с ней закэшировано в `dbPromise` —
      // первое же чтение после входа кидает NotFoundError. С одним try на всё
      // это читалось как «картинки нет» и до бакета дело не доходило вовсе,
      // хотя там она лежала. Местное хранилище — УСКОРЕНИЕ; его поломка не
      // имеет права отменять чтение с сервера.
      let local = null;
      if (key) { try { local = await get(key); } catch (_) { local = null; } }
      if (local && local.blob) return URL.createObjectURL(local.blob);
      if (!path) return null;
      let cached = null;
      try { cached = await get(path); } catch (_) { cached = null; }
      if (cached && cached.blob) return URL.createObjectURL(cached.blob);
      let blob = null;
      try { blob = await fetchFromBucket(path); } catch (_) { blob = null; }
      if (!blob) return null;
      // Кэш — побочный эффект, а не условие ответа. A big file (a video, a sound of a page) is not kept here: the store
      // is for pictures, and a few videos would fill it.
      if (blob.size <= CACHE_MAX_BYTES) {
        try { await put({ key: path, blob, mime: blob.type || 'image/jpeg', ts: Date.now(), bytes: blob.size }); } catch (err) { fault('pictures: the copy on this device', err); }
      }
      return URL.createObjectURL(blob);
    },

    // Send a stored picture to the bucket. Returns { ok, path } or
    // { ok:false, reason } — and never throws: a failed upload must not cancel
    // a message that has already been sent.
    async upload(key, chatKey) {
      const no = (reason, err) => { fault('pictures: not uploaded', err, reason); return { ok: false, reason }; };
      try {
        const rec = await get(key);
        if (!rec || !rec.blob) return no('no_local_blob');
        const A = global.LexWebAuth;
        const token = A && await A.validToken();
        if (!token) return no('auth');
        const fd = new FormData();
        fd.append('file', rec.blob, 'file');
        fd.append('meta', JSON.stringify({ kind: 'image', chat_key: chatKey || null }));
        const resp = await fetch(A.supabaseUrl() + '/functions/v1/attach-upload', {
          method: 'POST',
          headers: { apikey: A.anonKey(), Authorization: 'Bearer ' + token },
          body: fd,
        });
        if (!resp.ok) {
          const body = await resp.json().catch(() => null);
          return no((body && body.error) || ('http_' + resp.status));
        }
        const j = await resp.json().catch(() => null);
        return (j && j.path) ? { ok: true, path: j.path } : no('bad_response');
      } catch (err) {
        return no('offline', err);
      }
    },

    async base64(key) {
      const rec = await get(key);
      if (!rec || !rec.blob) return null;
      return { mime: rec.mime, data: await blobToBase64(rec.blob) };
    },

    // A picture of an earlier turn for the model (wc-backend.js, carryPictures): the blob of this browser by its
    // key, else the copy cached under its path, else the bucket. { mime, data } or null — never throws.
    async pictureData(key, path) {
      const read = async (k) => { try { return k ? await get(k) : null; } catch (_) { return null; } };
      let rec = (await read(key)) || (await read(path));
      let blob = rec && rec.blob;
      if (!blob && path) { try { blob = await fetchFromBucket(path); } catch (_) { blob = null; } }
      if (!blob) return null;
      const mime = (rec && rec.mime) || blob.type || 'image/jpeg';
      if (!/^image\/(png|jpeg|gif|webp)$/.test(mime)) return null;
      try { return { mime, data: await blobToBase64(blob) }; } catch (_) { return null; }
    },

    // Exposed for the scenario set, which feeds a file straight in rather than
    // driving a native file dialog.
    accept,
    acceptFile,
    normalize,
    fetchFromBucket,
    // An iPhone's photo (HEIC) → a JPEG blob (the picture of a document goes up so: lex-doc-editor.js).
    decodeHeic,
  };

  global.WcAttach = WcAttach;
})(typeof self !== 'undefined' ? self : globalThis);
