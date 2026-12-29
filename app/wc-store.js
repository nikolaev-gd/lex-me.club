// webchat/wc-store.js — the page's key-value store.
//
// IndexedDB, not localStorage. localStorage gives ~5MB per origin and a
// synchronous API; the local copy of every conversation outgrows that, and a
// synchronous write in the middle of a streaming answer is a visible stutter.
//
// The API is promise-only and takes a string or an array of strings. There is
// deliberately no "object of defaults" form and no "null takes everything"
// form: a store that half-supports a shape hands back {} and the caller reads
// that as "nothing was ever set".
//
// Change notification has two audiences and they are not the same one.
// Subscribers in THIS tab must hear their own writes — that is how the sidebar
// repaints when the composer appends a turn. Other tabs hear through
// BroadcastChannel, which never echoes to its own sender, so local delivery is
// explicit rather than a side effect of the channel.
(function (global) {
  'use strict';

  const DB_NAME = 'lex_webchat';
  const DB_VERSION = 1;
  const STORE = 'kv';
  const CHANNEL = 'lex-webchat-kv';

  let dbPromise = null;
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        const db = req.result;
        // Deleted or closed from outside (the site's data removed): the next call opens it anew.
        db.onclose = () => { dbPromise = null; };
        db.onversionchange = () => { try { db.close(); } catch (_) { /* closed already */ } dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function tx(mode, fn) {
    return openDb().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const out = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(out && out.value !== undefined ? out.value : out);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  function normalizeKeys(keys) {
    if (typeof keys === 'string') return [keys];
    if (Array.isArray(keys)) return keys.slice();
    throw new TypeError(
      'WcStore: keys must be a string or an array of strings, got '
      + Object.prototype.toString.call(keys)
      + '. The defaults-object and take-everything forms do not exist here.'
    );
  }

  // ── Notification ─────────────────────────────────────────────────────────
  const subs = new Set();
  let channel = null;
  try { channel = new BroadcastChannel(CHANNEL); } catch (_) { channel = null; }
  if (channel) {
    channel.onmessage = (e) => {
      const d = e && e.data;
      if (d && d.changes) deliver(d.changes, false);
    };
  }

  // ── Settings kept in memory ────────────────────────────────────────────────
  // A read of IndexedDB answers in a task of its own: after a press the browser drew the new bubble first, and the message
  // went to the server 0.1–0.2 s later for the sake of five settings (29.12.2026). The keys named by hot() stand in memory once
  // read, and a get of such keys alone answers at once. They are kept true by the word every reader gets: the writes of the
  // other windows (the channel) and of this one — from the call of a write until its end the key is read from the base.
  const kept = new Map();   // key → { has, value, writing, n }
  const cool = (keys) => keys.forEach((k) => { const h = kept.get(k); if (h) { h.has = false; h.writing += 1; h.n += 1; } });
  const wrote = (keys) => keys.forEach((k) => { const h = kept.get(k); if (h) h.writing = Math.max(0, h.writing - 1); });
  function keep(changes) {
    Object.keys(changes).forEach((k) => {
      const h = kept.get(k);
      if (!h) return;
      h.n += 1;
      h.has = h.writing === 0;   // another write of it is on its way: the base says what stands
      h.value = h.has ? changes[k].newValue : undefined;
    });
  }
  const copyOf = (v) => (v && typeof v === 'object' ? structuredClone(v) : v);   // as the base gives it: nobody's own to change

  function deliver(changes, alsoRemote) {
    keep(changes);
    // Snapshot first: a subscriber that unsubscribes itself while being called
    // would otherwise make the iterator skip whoever came after it.
    Array.from(subs).forEach((fn) => {
      try { fn(changes); } catch (err) { console.warn('[wc-store] subscriber threw:', err && err.message); }
    });
    if (alsoRemote && channel) {
      try { channel.postMessage({ changes }); } catch (_) { /* channel closed */ }
    }
  }

  // Reported as {key: {newValue}} — the shape the readers expect. Old values
  // would need a read before every write and nothing here asks for one, so the
  // field is absent rather than invented.
  function changesFor(items) {
    const out = {};
    Object.keys(items).forEach((k) => { out[k] = { newValue: items[k] }; });
    return out;
  }

  const WcStore = {
    // The keys a press must not wait for (above); read into memory now.
    hot(keys) {
      const list = normalizeKeys(keys);
      list.forEach((k) => { if (!kept.has(k)) kept.set(k, { has: false, value: undefined, writing: 0, n: 0 }); });
      return WcStore.get(list);
    },

    get(keys) {
      const list = normalizeKeys(keys);
      if (list.length && list.every((k) => kept.has(k) && kept.get(k).has)) {
        const now = {};
        list.forEach((k) => { const v = kept.get(k).value; if (v !== undefined) now[k] = copyOf(v); });
        return Promise.resolve(now);
      }
      const was = new Map(list.filter((k) => kept.has(k)).map((k) => [k, kept.get(k).n]));
      return openDb().then((db) => new Promise((resolve, reject) => {
        const out = {};
        const t = db.transaction(STORE, 'readonly');
        const st = t.objectStore(STORE);
        list.forEach((k) => {
          const r = st.get(k);
          r.onsuccess = () => { if (r.result !== undefined) out[k] = r.result; };
        });
        t.oncomplete = () => {
          // nothing wrote the key while it was read: what was read stands
          was.forEach((n, k) => { const h = kept.get(k); if (h && h.n === n && h.writing === 0) { h.value = copyOf(out[k]); h.has = true; } });
          resolve(out);
        };
        t.onerror = () => reject(t.error);
      }));
    },

    // Convenience for the overwhelmingly common one-key read. Returns the value
    // itself, not a wrapper — `await WcStore.one('theme')`.
    one(key, fallback) {
      return WcStore.get(key).then((o) => (o[key] === undefined ? fallback : o[key]));
    },

    set(items) {
      const names = Object.keys(items);
      cool(names);
      return tx('readwrite', (st) => {
        names.forEach((k) => st.put(items[k], k));
      }).finally(() => wrote(names)).then(() => { deliver(changesFor(items), true); });
    },

    // Все имена, что сейчас лежат в базе. Нужен ровно одному вызывателю —
    // чистке при смене человека (wc-wipe.js): она перечисляет НЕ то, что стирает,
    // а то, что переживает, и без списка наличного второй половины вопроса не
    // задать.
    keys() {
      return openDb().then((db) => new Promise((resolve, reject) => {
        const t = db.transaction(STORE, 'readonly');
        const r = t.objectStore(STORE).getAllKeys();
        r.onsuccess = () => resolve(Array.from(r.result || []).map(String));
        t.onerror = () => reject(t.error);
      }));
    },

    remove(keys) {
      const list = normalizeKeys(keys);
      cool(list);
      return tx('readwrite', (st) => { list.forEach((k) => st.delete(k)); })
        .finally(() => wrote(list))
        .then(() => {
          const out = {};
          list.forEach((k) => { out[k] = { newValue: undefined }; });
          deliver(out, true);
        });
    },

    // One transaction over the store, for the copies of the server's answers (lex-reads.js): they
    // read what lies there and write only what changed, without a word to the subscribers or the
    // other tabs. A copy is read when a screen opens, nobody follows it, and a feed of a megabyte
    // has no business travelling to every tab on each answer.
    run: tx,

    // Written and removed without a word to the subscribers or the other tabs.
    putQuiet(items) {
      const names = Object.keys(items);
      cool(names);
      return tx('readwrite', (st) => {
        names.forEach((k) => st.put(items[k], k));
      }).finally(() => wrote(names));
    },
    removeQuiet(keys) {
      const list = normalizeKeys(keys);
      cool(list);
      return tx('readwrite', (st) => { list.forEach((k) => st.delete(k)); }).finally(() => wrote(list));
    },

    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      subs.add(fn);
      return () => { subs.delete(fn); };
    },
  };

  global.WcStore = WcStore;
})(typeof self !== 'undefined' ? self : globalThis);
