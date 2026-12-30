// wc-kept-sends.js — the texts to people this device holds until the server has them (30.12.2026; the iPhone keeps the same by
// the same rules). Until then such a text lived in the memory of its window: the page loaded again, the program quit, the Mac
// restarted — and «Not sent» was gone with its words, while a message to Lex stood there with its Retry (wc-app.js, lexUnsent).
//
// Written at the press of «Send to … now», over itself as the press goes on:
//   { id, account, chatKey, op, text, quote, piece, files, lost, at, began, note, refused }
//   id — the first number of the press, op — its number now · quote, piece — what it answers · files — the records of the
//   bucket, lost — the names of the files that did not get there (their bytes were the window's) · note — why it did not go,
//   '' — no answer was heard · refused — the page said no itself, the server was not asked (a chat that takes no texts): only
//   then, and in a chat of a folder, Retry is a press with a number of its own (lex-profi.js).
// Gone when the server took the text, by Edit or Delete, and when the server names its number. Nothing here sends: after a
// restart the text stands in its chat not sent, and Retry goes with the number of the press — the server keeps one send for
// a number, so it goes to the person once.
// A press is one window's at a time: the window it was pressed in; left for another chat, or after a restart — the first that
// opens its chat. It holds a lock of the press's name (navigator.locks), and the browser lets the lock go with the window,
// however it went. Two windows with the same «Not sent» would be two Retry of one text.
// The page's store (WcStore): a sign-out and another account wipe it (wc-wipe.js); a record of another account is not read.
(function (global) {
  'use strict';
  const KEY = 'lexNotSent';
  const MOST = 50;
  const OLD_MS = 7 * 86400000;
  // Where the browser has no locks: no answer heard for this long — it did not go.
  const LOST_MS = 120000;
  const LOST_NOTE = 'Lex did not get this message.';
  const GONE_NOTE = 'The file is not on this device any more: attach it again.';
  const when = (r) => Date.parse(r.at) || 0;

  // d: edit(key, fn) — the value under key becomes fn(value), in one transaction of the store; read(key); account() — whose
  // device it is now; fault(place, err); locks — navigator.locks; now().
  function create(d) {
    const now = d.now || Date.now;
    const live = (v) => (Array.isArray(v) ? v : []).filter((r) => r && r.id && now() - when(r) < OLD_MS);
    // One after another: a press that went while its first writing was on its way is not written after it is over.
    let chain = Promise.resolve();
    const inTurn = (job) => { const p = chain.then(job); chain = p.then(() => {}, () => {}); return p; };
    // → true: the device wrote it.
    const edit = (fn) => d.edit(KEY, (v) => fn(live(v)).sort((a, b) => when(a) - when(b)).slice(-MOST))
      .then(() => true, (e) => { d.fault('a text to a person not kept on the device', e); return false; });
    const mine = new Map();     // id → lets its lock go
    const going = new Set();    // the ids on their way from this window
    const free = (id) => { const go = mine.get(id); mine.delete(id); if (go) go(); };
    const own = (id) => new Promise((got) => {
      if (mine.has(id) || !d.locks) { got(true); return; }
      d.locks.request(`lex-send:${id}`, { ifAvailable: true }, (lock) => {
        got(!!lock);
        return lock ? new Promise((go) => { mine.set(id, go); }) : null;
      }).catch((e) => { d.fault('the lock of a text to a person', e); got(true); });
    });
    return {
      // The press is over: the server has it, or Edit, or Delete.
      drop: (id) => {
        going.delete(String(id));
        return inTurn(async () => {
          await edit((l) => l.filter((r) => r.id !== String(id)));
          free(String(id));
        });
      },
      // Its chat was left: it stays on the device, and the next window that opens the chat has it (of).
      letGo: (id) => inTurn(async () => free(String(id))),
      // The press l of the chat chatKey as it is now → true: it is written, and a restart loses nothing of it.
      async put(chatKey, l) {
        const files = l.recs || (l.files || []).filter((f) => f && f.path);
        const lost = l.recs ? l.lost || [] : (l.files || []).filter((f) => f && !f.path).map((f) => f.name || 'file');
        const account = d.account();
        if (!account || !chatKey || !l.ops || !l.ops.length) return false;
        const failed = l.state === 'failed';
        const r = { id: String(l.ops[0]), account, chatKey, op: String(l.op), text: l.text || '', quote: l.quoteUid || null, piece: l.piece || null,
          files, lost, at: l.at, began: l.began || 0, note: failed ? l.note || LOST_NOTE : '', refused: failed && !!l.refused };
        if (failed) going.delete(r.id); else going.add(r.id);
        return inTurn(async () => await own(r.id) && await edit((list) => list.filter((x) => x.id !== r.id).concat([r])) && !lost.length);
      },
      // What did not go from this chat and stands in no other window, the first pressed first: from now on it is this one's
      // → { list, elsewhere }: elsewhere — how many another window has (or the one just closed has not let go yet).
      of: (chatKey) => inTurn(async () => {
        const list = [];
        let elsewhere = 0;
        for (const r of live(await d.read(KEY))) {
          if (r.chatKey !== chatKey || r.account !== d.account() || going.has(r.id)) continue;
          if (!d.locks && !r.note && now() - when(r) < LOST_MS) continue;
          if (await own(r.id)) list.push({ ...r, note: r.lost.length ? GONE_NOTE : r.note || LOST_NOTE }); else elsewhere += 1;
        }
        return { list, elsewhere };
      }),
    };
  }
  global.WcKeptSends = { create, KEY };
})(typeof window !== 'undefined' ? window : globalThis);
