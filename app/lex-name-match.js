// lex-name-match.js — does a chat answer to the words typed into the search: one rule for the page, the Mac app and the
// server (lex_name_match, supabase/migrations/chat_search.sql).
//
// Every word of the query begins a word of the name: letter for letter (case and ё do not matter), or, when one of the two
// is written in Latin letters, sound for sound: «максим» finds «Maxim» and «Maksim», «maxim» finds «Максим». Two Cyrillic
// words are compared by their letters only, so «щ» never finds «сч».
//
// TABLE is the one table of the letters. The server has the same table as a jsonb literal, written by
// `node dev-tools/name-match-sql.mjs`; dev-tools/test-name-match.mjs fails when the two differ, and the cases of
// dev-tools/fixtures/name-match.json are held against both (test-name-match.mjs, test-chat-search-db.sh).
//
//   LexNameMatch.match(name, query) → [[from, to], …] — the letters found in `name` (UTF-16 places, a range for every word
//                                     of the query, in the query's order); null — the name does not answer
//   LexNameMatch.words(text)        → [{ w, i }] — the words of a text and where they start
//   LexNameMatch.fold(text)         → the text in small letters, ё as е (the same length)
(function (global) {
  'use strict';

  // The longest key at a place wins; a letter that is not here stands for itself; «i» after «i» is one «i»
  // (Юлия — Yulia, Дмитрий — Dmitry).
  const TABLE = {
    а: 'a', б: 'b', в: 'v', г: 'g', ґ: 'g', д: 'd', е: 'e', є: 'e', ж: 'zh', з: 'z', и: 'i', і: 'i', ї: 'i', й: 'i', к: 'k',
    л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh',
    щ: 'sch', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'iu', я: 'ia',
    shch: 'sch', sch: 'sch', ch: 'ch', ck: 'k', c: 'k', kh: 'h', x: 'ks', y: 'i', ye: 'e', yo: 'e', j: 'i', w: 'v',
  };
  const MAX = Math.max(...Object.keys(TABLE).map((k) => k.length));
  const WORD = /[\p{L}\p{N}]+/gu;

  const fold = (s) => Array.from(String(s == null ? '' : s), (c) => {
    const low = c.toLowerCase();
    return low.length === c.length ? low.replace('ё', 'е') : c;
  }).join('');
  const words = (s) => [...String(s == null ? '' : s).matchAll(WORD)].map((m) => ({ w: m[0], i: m.index }));
  // The sounds of a word (folded): { t, at } — at[n] is where the letters of t[n] end in the word.
  function sounds(w) {
    let t = '';
    const at = [];
    for (let i = 0; i < w.length;) {
      let n = Math.min(MAX, w.length - i);
      while (n > 1 && !Object.hasOwn(TABLE, w.slice(i, i + n))) n -= 1;
      const key = w.slice(i, i + n);
      const out = Object.hasOwn(TABLE, key) ? TABLE[key] : key;
      i += n;
      for (const c of out) {
        if (c === 'i' && t.endsWith('i')) at[at.length - 1] = i;
        else { t += c; for (let k = 0; k < c.length; k += 1) at.push(i); }
      }
    }
    return { t, at };
  }
  const latin = (w) => /[a-z]/.test(w);

  function match(name, query) {
    const asked = words(query).map((x) => fold(x.w));
    if (!asked.length) return null;
    const has = words(name).map((x) => ({ w: fold(x.w), i: x.i }));
    const out = [];
    for (const q of asked) {
      const s = sounds(q).t;
      let hit = null;
      for (const { w, i } of has) {
        if (w.startsWith(q)) { hit = [i, i + q.length]; break; }
        if (!s || !(latin(q) || latin(w))) continue;
        const m = sounds(w);
        if (m.t.startsWith(s)) { hit = [i, i + m.at[s.length - 1]]; break; }
      }
      if (!hit) return null;
      out.push(hit);
    }
    return out;
  }

  global.LexNameMatch = { TABLE, match, words, fold };
})(typeof window !== 'undefined' ? window : globalThis);
