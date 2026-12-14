// lex-composer-box.js — the composer's text and its layout rule, the same on
// every surface: the words of a field that takes no typing, and which of the two
// layouts the box takes for what is typed in it. The composer's sizes and the two layouts
// themselves live next door in lex-composer-box.css; the two files are one
// module.
//
// Loaded by the extension (both content_scripts in manifest.json and
// LexSurfaceDeps.scripts — the side panel and the small window) and by the web
// page (webchat/index.html; the Mac app shows that page). The iPhone app gets
// the words of a locked field at build time: dev-tools/ios-composer-box.mjs runs this
// file and writes it into the app bundle, so no surface keeps its own copy;
// the layout rule is written again in Swift (ChatScreen.swift, ComposerLayout),
// because SwiftUI lays the box out itself.
//
// The empty field carries no hint of who gets the text (Gennady's decision
// 2026-11-19: «To Lex», «To <name> · <channel>» and «To Lex · hold ↑ to …» are
// gone from every field on every surface; they were added 17.11.2026 and cut
// off with an ellipsis in a narrow field). The only words left in an empty
// field say why it takes no typing: «This chat takes no messages now» in a chat
// in no folder or for reading only.
//
// The layout follows Gemini's composer (owner's decision 2026-11-13): one line
// — a pill with «+», the text and the microphone inside — while the field is
// empty and while what is typed fits on that line; text above a row of buttons
// once it does not. See fit() below.
(function (root) {
  'use strict';

  // The words of a field that takes no typing: why it does not. The iPhone gets
  // them at build time (composer-box.json).
  const HINTS = Object.freeze({
    closed: 'This chat takes no messages now',
    // The empty field of the iPhone over the tabs (STANDARD.md В7.143, Gennady 09.12.2026); the page keeps no hint.
    ask: 'Ask Lex',
    about: 'Ask Lex about {name}',
    message: 'Message {name}',
    pages: 'Ask Lex about pages',
    day: 'Ask Lex about the day',
  });

  // to: 'closed' — a chat that takes no text now (in no folder, for reading only);
  // any other chat takes text and has no hint. 'closed' is a field that takes no
  // typing (locked()).
  function hint(o) {
    const to = o && o.to;
    return to === 'closed' ? HINTS.closed : '';
  }
  const locked = (o) => !!(o && o.to === 'closed');

  const BOX = '.ytvocab-chat-input-wrapper, .wc-composer';
  const PRESETS = '.ytvocab-chat-modesplit, .wc-mode-split';
  const MULTI = 'is-multiline';
  const DICTATING = 'is-dictating';
  const QUIET = 'is-dictation-quiet';

  function num(style, name, fallback) {
    const v = parseFloat(style.getPropertyValue(name));
    return Number.isFinite(v) ? v : fallback;
  }

  // Are action presets part of this chat? The row is in the box and has pills,
  // and the window has not switched it off (an order chat of Profi.ru and the
  // feeds of Extended Mind hide it with display:none). In the one-line layout
  // the row is only tucked away (lex-composer-box.css), never display:none, so
  // this answer does not depend on the layout it decides.
  function presetsOn(box) {
    const row = box.querySelector(PRESETS);
    if (!row || !row.children.length) return false;
    return getComputedStyle(row).display !== 'none';
  }

  // The extension's windows: the feed is the flex sibling the composer takes
  // its height from, so the field may grow by as much as the feed still has.
  // The feed ends under the window's header, which is what "no taller than the
  // room above the keyboard less the header" means there.
  function defaultRoom(field) {
    const main = field.closest('.ytvocab-popup-main');
    const feed = main && main.querySelector(':scope > .ytvocab-chat-history');
    if (!feed) return Infinity;
    return field.offsetHeight + feed.clientHeight;
  }

  // Lay the box out for what is in the field and size the field. Called on
  // every change of the field, of what can be sent and of the window's size.
  //
  //   field        the textarea;
  //   opts.canSend there is something to send (text, a picture, chosen words) —
  //                with action presets in the chat that alone opens the row of
  //                buttons, because the presets live there; default: text;
  //   opts.room    () => px the field may take at most (the room above the
  //                keyboard less the header and the box's own chrome);
  //                default: the extension's feed, see defaultRoom;
  //   opts.recording the dictation bar is on (lex-dictation-bar.js); default:
  //                the box wears its class `is-dictating`. While recording the
  //                row of buttons is the bar: an empty field is one line with
  //                the wave in the field's place, any text — the text above the
  //                bar (Gennady's boards of 22.11.2026). A dictation whose words
  //                are hidden (`is-dictation-quiet`, lex-dictation-bar.js) is
  //                one line whatever the field holds (Gennady 14.12.2026).
  //
  // Which layout fits is decided by laying the text out on one line and
  // measuring: everything happens in one task, before the browser paints, so
  // the box never shows a wrong layout for a frame.
  function fit(field, opts) {
    if (!field) return;
    const box = field.closest(BOX);
    if (!box) return;
    const o = opts || {};
    const text = field.value || '';
    const fs = getComputedStyle(field);
    const line = parseFloat(fs.lineHeight) || 22;
    const pad = (parseFloat(fs.paddingTop) || 0) + (parseFloat(fs.paddingBottom) || 0);
    const canSend = (typeof o.canSend === 'boolean') ? o.canSend : text.trim().length > 0;
    const recording = (typeof o.recording === 'boolean') ? o.recording : box.classList.contains(DICTATING);
    const quiet = box.classList.contains(QUIET);

    // An empty field is one line whatever its hint: a long hint is cut with an
    // ellipsis (lex-composer-box.css), not wrapped into a second line of the box.
    // So is the field of a dictation whose words are hidden.
    if (quiet || (!text && (recording || !(canSend && presetsOn(box))))) {
      box.classList.remove(MULTI);
      field.style.height = 'auto';
      if (!field.scrollHeight) { field.style.height = ''; return; }   // not laid out yet
      field.style.height = (line + pad) + 'px';
      field.style.overflowY = 'hidden';
      return;
    }

    let multi;
    if (recording) multi = true;
    else if (canSend && presetsOn(box)) multi = true;
    else if (!text) multi = false;
    else if (text.indexOf('\n') !== -1) multi = true;
    else {
      box.classList.remove(MULTI);
      field.style.height = 'auto';
      multi = field.scrollHeight - pad > line * 1.5;
    }
    box.classList.toggle(MULTI, multi);

    const maxLines = num(getComputedStyle(box), '--lex-composer-max-lines', 15);
    let cap = line * maxLines + pad;
    const room = (typeof o.room === 'function') ? o.room() : defaultRoom(field);
    if (Number.isFinite(room)) cap = Math.min(cap, Math.max(line + pad, room));

    field.style.height = 'auto';
    const natural = field.scrollHeight;
    if (!natural) { field.style.height = ''; return; }   // not laid out yet (hidden window)
    field.style.height = Math.min(natural, cap) + 'px';
    field.style.overflowY = natural > cap + 1 ? 'auto' : 'hidden';
  }

  root.LexComposerBox = Object.freeze({ HINTS, hint, locked, fit });
})(typeof self !== 'undefined' ? self : globalThis);
