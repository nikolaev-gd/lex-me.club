// lex-text-models.js — the text models of the menus are rows of the base (30.12.2026).
//
// Gennady, 29.12.2026: «новые модели должны сами по умолчанию добавляться». Until then a new model of Claude, ChatGPT or
// Gemini reached a menu only with a new version of the page: the list was model-registry.js. Now the list is the table of
// models (public.models: label, efforts, default_effort, menu_order, in_menu, replaced_by — supabase/migrations/text_model_menu.sql),
// and model-registry.js is the spare one, for a window that has never read the base. A model added or replaced there is in
// every open window at once, by the signal «models»; nothing here asks on a timer.
//
// The rows are laid over the registry (LexModelRegistry.applyTextRows): the menus, the levels, the names, the sets the
// requests go by — everything that asks the registry sees them, no second list anywhere. Rows that do not hold — none, or a
// maker left without a single model — are refused whole, and the list the window has stays (a broken list once stopped a
// whole gateway: docs.litellm.ai/blog/model-cost-map-incident).
//
// The iPhone has the same in ModelCatalog.swift: the address of the read is one (PATH), dev-tools/test-text-models.mjs
// compares them.
//
// No chrome.*: the page and the Mac app load this file (dev-tools/check-webchat-clean.sh). The extension keeps its registry.
(function (global) {
  'use strict';

  if (global.LexTextModels) return;

  const SELECT = 'provider,api_model,label,efforts,default_effort,menu_order,in_menu,replaced_by,vision,thinking_off_type,thinking_off_up_to';
  const PATH = '/rest/v1/models?select=' + SELECT
    + '&kind=eq.text&label=not.is.null&order=menu_order.asc,internal_id.asc';

  let source = null;      // () → { ok, rows, at } — the read of the base, by the window that has the pass
  let keep = null;        // { read() → { rows, at } | null, write({ rows, at }) } — the last good rows on this device
  let inflight = null;
  let last = null;        // { at, error? } — the last read, for the window of errors
  const changed = new Set();

  function setSource(fn) { source = typeof fn === 'function' ? fn : null; }

  /** The rows over the registry. → true — the lists changed (and whoever shows a model's name is told). */
  function apply(rows) {
    const reg = global.LexModelRegistry;
    if (!reg || typeof reg.applyTextRows !== 'function') return false;
    let r = null;
    try { r = reg.applyTextRows(rows); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
    if (!r.ok) { console.warn('[models] the rows of the base are refused, the former list stays:', r.error); last = { at: Date.now(), error: r.error }; return false; }
    if (r.changed) for (const fn of changed) { try { fn(); } catch (e) { console.warn('[models]', e && e.message); } }
    return r.changed;
  }

  /** The last rows kept on this device are laid at once: the first menu after the opening has the models of the last time. */
  function setKeep(k) {
    keep = k && typeof k.read === 'function' && typeof k.write === 'function' ? k : null;
    recall();
  }
  function recall() {
    let kept = null;
    try { kept = keep && keep.read(); } catch (_) { kept = null; }
    return kept && Array.isArray(kept.rows) ? apply(kept.rows) : false;
  }

  /** Read the base and lay its rows. Two at once are one read; no answer — the list stays as it is. */
  function load() {
    if (inflight) return inflight;
    if (!source) return Promise.resolve(false);
    inflight = (async () => {
      let r = null;
      try { r = await source(); } catch (e) { r = { ok: false, error: String((e && e.message) || e) }; }
      if (!r || !r.ok || !Array.isArray(r.rows)) { last = { at: Date.now(), error: (r && (r.error || r.gate)) || 'no answer' }; return false; }
      last = { at: Date.now() };
      const was = last;
      const did = apply(r.rows);
      if (last === was && keep) { try { keep.write({ rows: r.rows, at: last.at }); } catch (_) { /* the next opening reads the base */ } }
      return did;
    })().finally(() => { inflight = null; });
    return inflight;
  }

  /** fn() — the lists changed: a name of a model on the screen may be another one now. → off() */
  function onChange(fn) { changed.add(fn); return () => changed.delete(fn); }

  global.LexTextModels = { PATH, setSource, setKeep, recall, load, onChange, last: () => last };
})(typeof self !== 'undefined' ? self : globalThis);
