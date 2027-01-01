/* lex-doc-editor.js — the block editor of «Документы», one module for the page and the Mac app.
 *
 * Needs vendor/tiptap.js (window.LexTiptap: Tiptap 3 + ProseMirror, built by
 * dev-tools/doc-editor/build-vendor.mjs), lex-doc-editor.css, and for its menus the menu of the page
 * (webchat/wc-ui.js: WcUI.menu, WcUI.toolbar — ios/Lex/STANDARD.md В7.8, В7.91). Plain script, no build step:
 *
 *   const ed = LexDocEditor.create(element, {
 *     blocks, meta: { title, icon, cover },
 *     onChange(blocks), onMetaChange(meta),           // every change of the doc / of the head of the page
 *     onCreatePage(blockId, { title, icon, blocks }) → pageId | { pageId, title, icon } | Promise of it,
 *     onOpenPage(pageId, blockId),                     // a press on a page block
 *     onUploadCover(file) → url | Promise of url,      // a picture chosen from the disk for the cover
 *     upload(file, { kind, block, onProgress }) → path | { path, mime?, name? } | Promise of it,  // a file of a media block
 *     uploaded(blockId, props, was, applied),          // an upload ended: the props it gives the block, the path/url
 *                                                      // the block had (a replace), whether this editor put them in;
 *                                                      // false — the editor went or the block is not here (the session
 *                                                      // saves them where the block is)
 *     uploading(blockId) → share 0…1 | null,           // an upload of this block going on outside this editor
 *     resolve(path) → url | Promise of url,            // a file of the account → a URL to show (an object URL)
 *     viewer(items, start, opts), toast(text),         // full screen of a picture (LexMessage.viewer), a short note
 *     open({ path, name, mime, kind }),                // a file of the account opened by the host instead of a download
 *                                                      // (the iPhone: QuickLook or the share sheet), optional
 *     onBlockMenu(id, rect),                           // told after the menu of a block opened (optional)
 *     head: true,                                      // the head of the page: cover, icon, title (default on)
 *     selectionArea, strings,
 *   });
 *   ed.getBlocks(); ed.setBlocks(blocks); ed.getMeta(); ed.setMeta(meta); ed.setPageLink(blockId, { pageId, title, icon });
 *   ed.turnInto(kind, ids?); ed.setColor({ text | bg }, ids?); ed.duplicate(ids?); ed.remove(ids?);
 *   ed.openBlockMenu(id); ed.selectBlocks(ids); ed.selectedIds(); ed.setEditable(bool); ed.insertFiles(files); ed.destroy();
 *   ed.uploadState(blockId, share | null); ed.finishUpload(blockId, props) — an upload the session carries on
 *
 * ── The model ────────────────────────────────────────────────────────────────────────────────
 * Every line is a block, as in Notion. Inside ProseMirror one shape serves every block:
 *
 *   doc            → (block | columnList)+
 *   block {id, textColor, bgColor} → lexContent blockChildren?
 *   lexContent     = paragraph | heading{level 1–4, toggle, open} | bullet | numbered | todo{checked}
 *                    | toggle{open} | callout{icon} | quote          (each holds inline text)
 *                    | divider | page{pageId, title, icon}           (no text: atoms)
 *                    | image | video | audio | file {path | url, name, size, mime, w, h, width, align, caption,
 *                      pending}                                    (media: atoms with a view of their own, no text,
 *                                                                    no colours; caption is a prop, never content)
 *                    | opaque{raw}                                 (a kind of a newer Lex: kept and given back as is)
 *   blockChildren  → (block | columnList)+      the nested blocks of a toggle, a callout, a list item
 *   columnList {id} → column+                   2–5 after normalisation
 *   column {id, width} → block*                 width is a share (flex-grow); empty columns vanish
 *
 * So dragging, Tab and Shift+Tab only ever move a `block` (or a `columnList`) between three kinds
 * of containers: the doc, a blockChildren, a column. Numbers of a numbered list are not stored:
 * they come from consecutive numbered siblings (painted by a decoration). A toggle heading is a
 * heading with toggle: true — it folds its children like a toggle.
 *
 * Ids are stable. Every block, columnList and column has an `id` (UUID). A plugin gives an id to
 * a node that has none and a fresh one to a duplicate (paste, Enter, Duplicate); the node that held
 * the id before the change keeps it. Moving a block and turning it into another kind keep its id.
 * Pasted content gets new ids.
 *
 * Outside the editor (storage, agents) the doc is a tree of blocks, the same shape as Notion's API:
 *
 *   { id, type, props, content, children }
 *     type     — 'paragraph' | 'heading' | 'bullet' | 'numbered' | 'todo' | 'toggle' | 'callout'
 *                | 'quote' | 'divider' | 'page' | 'column_list' | 'column'
 *     props    — { level, toggle, open } { checked } { open } { icon } { pageId, title, icon } { width },
 *                plus textColor / bgColor when set: one of COLORS ('gray' … 'red'), no key = default
 *     content  — inline text as ProseMirror JSON: [{ type:'text', text, marks:[…] }]; marks are
 *                bold, italic, underline, strike, code, link {href}, ink {color}, wash {color}
 *                (ink — the colour of the letters, wash — the ground, by the same names as blocks)
 *     children — nested blocks; a column_list holds columns, a column holds blocks
 *
 * The head of a page is not a block: meta { title, icon (an emoji or ''), cover (a url or '') }.
 *
 * LexDocEditor.toRows(blocks, pageId) flattens it to rows {id, page_id, parent_id, position, type,
 * props, content} for a table; LexDocEditor.fromRows(rows) builds the tree back.
 */
(function () {
  'use strict';
  const T = window.LexTiptap;
  if (!T) { console.error('lex-doc-editor: vendor/tiptap.js is not loaded'); return; }
  const { Editor, Node, Mark, Extension, InputRule, markInputRule, textblockTypeInputRule } = T;
  const { Plugin, PluginKey, Selection, TextSelection, SelectionRange } = T.state;
  const { Fragment, Slice } = T.model;
  const { Decoration, DecorationSet } = T.view;
  const { Mapping, ReplaceAroundStep } = T.transform;

  // ── The addresses in the words of a page (lex-links.js, 01.01.2027) ──────────────────────
  // What was typed here becomes a link of the document (T.Link, autolink); an address, a mail or a phone that came as plain
  // words (an agent, the server, an import) is only drawn as a link — the document stays as it was written. What is
  // an address is the one rule of Lex. A block never changes in place, so each is read once.
  const bareOf = new WeakMap();
  function bareLinks(block) {
    let out = bareOf.get(block);
    if (out) return out;
    out = [];
    if (window.LexLinks) {
      block.forEach((child, offset) => {
        if (!child.isText || child.marks.some((m) => m.type.name === 'link' || m.type.name === 'code')) return;
        let at = offset;
        for (const p of window.LexLinks.pieces(child.text, { captions: false })) {
          if (p.href) out.push({ from: at, to: at + p.text.length, href: p.href });
          at += p.text.length;
        }
      });
    }
    bareOf.set(block, out);
    return out;
  }
  const isAddress = (url) => {
    const p = window.LexLinks ? window.LexLinks.pieces(url, { captions: false }) : null;
    return !p || (p.length === 1 && !!p[0].href);
  };

  // ── Geometry (px). Spacing in lex-doc-editor.css follows the same numbers. ────────────────
  const GUTTER = 50;          // the gutter (+ and ⋮⋮) starts this far left of a block's text
  const GUTTER_ZONE_H = 44;   // the zone of a gutter button in height (В5), its face is 24
  const GUTTER_ZONE_W = 44;   // the zone of «+» in width; the handle's zone is 26 (lex-doc-editor.css)
  const SIDE_LEFT = 32;       // pointer this far left of a block's start → column on the left
  const SIDE_RIGHT_MAX = 64;
  const CALLOUT_SIDE = 28;    // pointer over a callout's icon / left padding (first line) → column left of the callout
  const ROW_EDGE = 12;        // the room above and below the blocks of a row of columns (= .lx-columns padding) → the
                              // line before / after the whole row  // pointer this close to a block's right edge → column on the right
  const GRIP_ZONE_W = 26;     // the zone of the handle in width (lex-doc-editor.css)
  const DRAG_START = 4;       // movement before a press on the handle becomes a drag
  const MAX_COLUMNS = 5;
  // Edge scrolling while a press drags (the band, a block), as Notion has it: a zone at the top and the bottom of the
  // scroller; while the button is held the page moves every frame, also when the pointer stands still, and faster the
  // deeper the pointer goes into the zone and past the edge (tldraw's and Handsontable's model).
  const SCROLL_EDGE = 80;     // the zone, px
  const SCROLL_SLOW = 200;    // px/s where the zone begins
  const SCROLL_FAST = 1500;   // px/s at the edge itself
  const SCROLL_TOP = 4000;    // px/s at most, far past the edge
  const COLUMN_GAP = 48;      // = .lx-columns gap in lex-doc-editor.css
  const NARROW_W = 560;       // a page narrower than this (a phone) stacks its columns one under another (.is-narrow)

  const MEDIA = ['image', 'video', 'audio', 'file'];
  const CONTENT_TYPES = ['paragraph', 'heading', 'bullet', 'numbered', 'todo', 'toggle', 'callout', 'quote', 'divider', 'page', ...MEDIA];
  const isMedia = (c) => !!c && MEDIA.includes(c.type.name);
  // A line that stays whole when the text around it joins: a media block, a block of a kind of a newer Lex.
  const isKept = (c) => isMedia(c) || (!!c && c.type.name === 'opaque');
  const CONTINUES = new Set(['bullet', 'numbered', 'todo', 'toggle']); // Enter keeps the type
  const PLACEHOLDER = {
    paragraph: "Type '/' for commands", bullet: 'List', numbered: 'List', todo: 'To-do',
    toggle: 'Toggle', quote: 'Empty quote', callout: 'Type something…',
  };
  // Notion's ten colours: default (no key) and nine names; each has a colour of the letters and a ground
  // (the tokens --doc-<name> and --doc-<name>-bg of lex-doc-editor.css, dark values in lex-palette.css).
  const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
  const COLOR_NAMES = { gray: 'Gray', brown: 'Brown', orange: 'Orange', yellow: 'Yellow', green: 'Green', blue: 'Blue', purple: 'Purple', pink: 'Pink', red: 'Red' };

  // The line of a block folds its children: a toggle, a toggle heading.
  const isFold = (c) => !!c && (c.type.name === 'toggle' || (c.type.name === 'heading' && !!c.attrs.toggle));
  const isClosedFold = (c) => isFold(c) && !c.attrs.open;
  // The end of the text of a block's line, or null for a line without text (a divider, a page).
  const textEnd = (pos, block) => (block.child(0).isTextblock ? pos + 1 + block.child(0).nodeSize - 1 : null);

  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }
  const isBlockish = (n) => n && (n.type.name === 'block' || n.type.name === 'columnList');
  const isContainer = (n) => n && (n.type.name === 'doc' || n.type.name === 'blockChildren' || n.type.name === 'column');
  const hasId = (n) => n && (n.type.name === 'block' || n.type.name === 'columnList' || n.type.name === 'column');

  function findById(doc, id) {
    let hit = null;
    doc.descendants((node, pos) => {
      if (hit) return false;
      if (hasId(node) && node.attrs.id === id) { hit = { node, pos }; return false; }
      return node.type.name !== 'block' || node.childCount > 1;
    });
    return hit;
  }

  // The innermost block around a resolved position: {node, pos, depth}.
  function blockAround($pos) {
    for (let d = $pos.depth; d > 0; d--) {
      if ($pos.node(d).type.name === 'block') return { node: $pos.node(d), pos: $pos.before(d), depth: d };
    }
    return null;
  }

  // ── BlockSelection: whole blocks (siblings in one container) chosen, as in Notion. ─────────
  // anchor and head are the start positions of the first-chosen and the last-reached block.
  class BlockSelection extends Selection {
    constructor($anchor, $head) {
      const doc = $anchor.doc;
      const a = $anchor.pos, h = $head.pos;
      const lo = Math.min(a, h), hiStart = Math.max(a, h);
      const hiNode = doc.nodeAt(hiStart);
      const $from = doc.resolve(lo), $to = doc.resolve(hiStart + hiNode.nodeSize);
      super($anchor, $head, [new SelectionRange($from, $to)]);
    }
    static valid(doc, a, h) {
      if (a < 0 || h < 0 || a > doc.content.size || h > doc.content.size) return false;
      const $a = doc.resolve(a), $h = doc.resolve(h);
      return isBlockish($a.nodeAfter) && isBlockish($h.nodeAfter) && $a.parent === $h.parent && isContainer($a.parent);
    }
    static create(doc, anchor, head = anchor) {
      return new BlockSelection(doc.resolve(anchor), doc.resolve(head));
    }
    map(doc, mapping) {
      const a = mapping.map(this.anchor, 1), h = mapping.map(this.head, 1);
      if (BlockSelection.valid(doc, a, h)) return BlockSelection.create(doc, a, h);
      return Selection.near(doc.resolve(Math.min(mapping.map(this.from, 1), doc.content.size)));
    }
    eq(other) { return other instanceof BlockSelection && other.anchor === this.anchor && other.head === this.head; }
    replace(tr, content = Slice.empty) {
      if (content.size) return super.replace(tr, content);
      deleteRange(tr, this.from, this.to);
      const $p = tr.doc.resolve(Math.min(tr.mapping.map(this.from, -1), tr.doc.content.size));
      tr.setSelection(Selection.near($p, -1));
    }
    toJSON() { return { type: 'lxblock', anchor: this.anchor, head: this.head }; }
    static fromJSON(doc, json) { return BlockSelection.create(doc, json.anchor, json.head); }
    getBookmark() { return new BlockBookmark(this.anchor, this.head); }
    get nodes() {
      const out = [];
      const $f = this.$from, parent = $f.parent;
      let pos = $f.pos;
      for (let i = $f.index(); i < parent.childCount && pos < this.to; i++) {
        const node = parent.child(i);
        out.push({ node, pos });
        pos += node.nodeSize;
      }
      return out;
    }
  }
  BlockSelection.prototype.visible = false;
  class BlockBookmark {
    constructor(anchor, head) { this.anchor = anchor; this.head = head; }
    map(mapping) { return new BlockBookmark(mapping.map(this.anchor, 1), mapping.map(this.head, 1)); }
    resolve(doc) {
      if (BlockSelection.valid(doc, this.anchor, this.head)) return BlockSelection.create(doc, this.anchor, this.head);
      return Selection.near(doc.resolve(Math.min(this.anchor, doc.content.size)));
    }
  }
  Selection.jsonID('lxblock', BlockSelection);

  // Two blocks anywhere → the run of siblings that covers both (their nearest shared container).
  function blockRange(doc, posA, posB) {
    const $a = doc.resolve(posA), $b = doc.resolve(posB);
    let d = Math.min($a.sharedDepth(posB), $a.depth, $b.depth);
    while (d > 0 && !isContainer($a.node(d))) d--;
    // Two different columns of one list share the columnList: choose the whole list.
    const top = (r) => (r.depth === d ? r.pos : r.before(d + 1));
    return { anchor: top($a), head: top($b) };
  }

  // Delete [from, to) of sibling blocks; a blockChildren left empty goes with them.
  function deleteRange(tr, from, to) {
    const $f = tr.doc.resolve(from);
    const parent = $f.parent;
    if (parent.type.name === 'blockChildren' && from === $f.start() && to === $f.end()) {
      tr.delete(from - 1, to + 1);
    } else if (parent.type.name === 'doc' && from === 0 && to === tr.doc.content.size) {
      tr.replaceWith(0, tr.doc.content.size, makeBlock(tr.doc.type.schema, 'paragraph'));
    } else {
      tr.delete(from, to);
    }
  }

  function makeBlock(schema, type, attrs, inline, kids) {
    const content = schema.nodes[type].create(attrs || null, inline || null);
    const parts = [content];
    if (kids && kids.size) parts.push(schema.nodes.blockChildren.create(null, kids));
    return schema.nodes.block.create({ id: newId() }, parts);
  }

  function withChildren(schema, block, extra) {
    if (!extra || !extra.size) return block;
    const kids = block.childCount > 1 ? block.child(1).content.append(extra) : extra;
    return block.copy(Fragment.from([block.child(0), schema.nodes.blockChildren.create(null, kids)]));
  }

  // ── Moves: Tab, Shift+Tab ─────────────────────────────────────────────────────────────────
  // [from, to) is a run of siblings in tr.doc. They move on tr; returns how far their start
  // moved (the new start minus `from`), or null when the move is not possible.
  function indentIn(tr, from, to) {
    const schema = tr.doc.type.schema;
    const $f = tr.doc.resolve(from);
    const prev = $f.nodeBefore;
    if (!prev || prev.type.name !== 'block') return null;
    const prevPos = from - prev.nodeSize;
    const moved = tr.doc.slice(from, to).content;
    tr.delete(from, to);
    let start;
    if (prev.childCount > 1) { start = from - 2; tr.insert(start, moved); }
    else { tr.insert(from - 1, schema.nodes.blockChildren.create(null, moved)); start = from; }
    const c = prev.child(0);
    if (isClosedFold(c)) tr.setNodeMarkup(prevPos + 1, null, { ...c.attrs, open: true });
    return start - from;
  }

  // The blocks after the run inside the same parent become children of the run's last block,
  // so nothing changes its place on the screen (as in Notion and Google Docs).
  function outdentIn(tr, from, to) {
    const schema = tr.doc.type.schema;
    const $f = tr.doc.resolve(from);
    if ($f.parent.type.name !== 'blockChildren') return null;
    const wEnd = $f.end(), wStart = $f.start();
    const following = tr.doc.slice(to, wEnd).content;
    const movedArr = [];
    tr.doc.slice(from, to).content.forEach((n) => movedArr.push(n));
    const last = movedArr[movedArr.length - 1];
    if (following.size) {
      if (last.type.name !== 'block') return null;
      movedArr[movedArr.length - 1] = withChildren(schema, last, following);
    }
    const parentEnd = $f.after($f.depth - 1);
    const m0 = tr.mapping.maps.length;
    if (from === wStart) tr.delete(wStart - 1, wEnd + 1); else tr.delete(from, wEnd);
    const at = tr.mapping.slice(m0).map(parentEnd);
    tr.insert(at, Fragment.fromArray(movedArr));
    return at - from;
  }

  function shiftSelection(tr, sel, from, to, shift) {
    if (sel instanceof BlockSelection) {
      tr.setSelection(BlockSelection.create(tr.doc, sel.anchor + shift, sel.head + shift));
    } else if (sel.from >= from && sel.to <= to) {
      tr.setSelection(TextSelection.create(tr.doc, sel.anchor + shift, sel.head + shift));
    }
    return tr;
  }

  // Only the attributes a node type has (ProseMirror refuses unknown ones).
  function attrsFor(nodeType, src) {
    if (!src) return null;
    const out = {};
    for (const k of Object.keys(nodeType.attrs)) if (k in src) out[k] = src[k];
    return out;
  }

  // The run of blocks the keyboard acts on: the block selection, or the block of the cursor.
  function actionRange(state) {
    const sel = state.selection;
    if (sel instanceof BlockSelection) return { from: sel.from, to: sel.to };
    const b = blockAround(sel.$from);
    if (!b) return null;
    // A text selection over several blocks: the run of siblings from the first to the last.
    const e = blockAround(sel.$to);
    if (e && e.pos !== b.pos) {
      const r = blockRange(state.doc, b.pos, e.pos);
      const lo = Math.min(r.anchor, r.head), hi = Math.max(r.anchor, r.head);
      return { from: lo, to: hi + state.doc.nodeAt(hi).nodeSize };
    }
    return { from: b.pos, to: b.pos + b.node.nodeSize };
  }

  function cmdIndent(state, dispatch, out) {
    const r = actionRange(state);
    if (!r) return false;
    const tr = state.tr;
    const shift = out ? outdentIn(tr, r.from, r.to) : indentIn(tr, r.from, r.to);
    if (shift != null && dispatch) dispatch(shiftSelection(tr, state.selection, r.from, r.to, shift).scrollIntoView());
    return true; // Tab never leaves the editor
  }

  // ── Enter, Backspace, Delete inside a block's text ────────────────────────────────────────
  function textContext(state) {
    const sel = state.selection;
    if (!(sel instanceof TextSelection)) return null;
    const $from = sel.$from;
    if ($from.parent.type.spec.group !== 'lexContent') return null;
    const b = blockAround($from);
    return b ? { sel, $from, content: $from.parent, block: b.node, bPos: b.pos, depth: b.depth } : null;
  }

  function cmdEnter(state, dispatch) {
    const schema = state.schema;
    if (state.selection instanceof BlockSelection) {
      const head = state.selection.head;
      const last = state.doc.nodeAt(head);
      if (dispatch && last.type.name === 'block') {
        const end = textEnd(head, last);
        if (end != null) dispatch(state.tr.setSelection(TextSelection.create(state.doc, end)));
        else {
          // A divider or a page chosen: a new line under it, as in Notion.
          const at = head + last.nodeSize;
          const tr = state.tr.insert(at, makeBlock(schema, 'paragraph'));
          dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView());
        }
      }
      return true;
    }
    if (!textContext(state)) return false;
    const tr = state.tr;
    if (!state.selection.empty) tr.deleteSelection();
    const $from = tr.selection.$from;
    if ($from.parent.type.spec.group !== 'lexContent') return false;
    const b = blockAround($from);
    const content = $from.parent, bPos = b.pos, depth = b.depth;
    const type = content.type.name;
    const container = $from.node(depth - 1);
    if (content.content.size === 0) {
      // Enter on an empty line, as in Notion. A list item, a to-do or a toggle: the last one inside a block — one level
      // out, the same kind; with lines after it inside, or at the top — text in its place. Text: a new empty line under
      // it at the same level (below), only the last line inside a callout leaves the callout. A callout with no lines
      // inside keeps its card and the new line goes under it. Other kinds (a heading, a quote) become text.
      const lastInside = container.type.name === 'blockChildren' && $from.index(depth - 1) === container.childCount - 1;
      const lastInCallout = lastInside && $from.node(depth - 2).child(0).type.name === 'callout';
      if ((lastInside && CONTINUES.has(type)) || (type === 'paragraph' && lastInCallout)) {
        const shift = outdentIn(tr, bPos, bPos + b.node.nodeSize);
        if (shift != null && dispatch) dispatch(tr.setSelection(TextSelection.create(tr.doc, bPos + shift + 2)).scrollIntoView());
        return true;
      }
      if (type === 'callout' && b.node.childCount === 1) {
        const at = bPos + b.node.nodeSize;
        tr.insert(at, makeBlock(schema, 'paragraph'));
        if (dispatch) dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView());
        return true;
      }
      if (type !== 'paragraph' && type !== 'callout') {
        tr.setNodeMarkup(bPos + 1, schema.nodes.paragraph);
        if (dispatch) dispatch(tr.scrollIntoView());
        return true;
      }
    }
    const off = $from.parentOffset;
    const nextType = CONTINUES.has(type) ? type : 'paragraph';
    const nextAttrs = nextType === type ? attrsFor(schema.nodes[type], { ...content.attrs, checked: false }) : null;
    if (off === 0 && content.content.size > 0) {
      // Cursor at the start: an empty block of the same kind goes above; the text keeps its id.
      tr.insert(bPos, makeBlock(schema, nextType, nextAttrs));
      if (dispatch) dispatch(tr.scrollIntoView());
      return true;
    }
    const after = content.content.cut(off);
    tr.delete($from.pos, $from.end());
    const block = tr.doc.nodeAt(bPos);
    const c = block.child(0);
    const hasKids = block.childCount > 1;
    const closedToggle = isClosedFold(c);
    const intoKids = type === 'callout' || (isFold(c) && c.attrs.open) || (hasKids && !closedToggle);
    const plain = intoKids && (type === 'callout' || isFold(c));
    const nb = makeBlock(schema, plain ? 'paragraph' : nextType, plain ? null : nextAttrs, after);
    let caret;
    if (intoKids) {
      if (hasKids) { const at = bPos + 1 + c.nodeSize + 1; tr.insert(at, nb); caret = at + 2; }
      else { const at = bPos + 1 + c.nodeSize; tr.insert(at, schema.nodes.blockChildren.create(null, nb)); caret = at + 3; }
    } else {
      const at = bPos + block.nodeSize; tr.insert(at, nb); caret = at + 2;
    }
    tr.setSelection(TextSelection.create(tr.doc, caret));
    if (dispatch) dispatch(tr.scrollIntoView());
    return true;
  }

  // ── Reading order, as in Notion: a row of columns reads column 1 from top to bottom, then column 2, …, then the line
  // after the row. Backspace and Delete join lines across the edges of columns and rows in this order.

  // The block whose text is the last line of a block or of a row (the deepest last visible descendant), or null.
  function lastLine(node, pos) {
    for (;;) {
      if (node.type.name === 'columnList') {
        const last = rowEnd(node, pos);
        if (!last) return null;
        ({ node, pos } = last);
        continue;
      }
      if (node.type.name !== 'block') return null;
      if (node.childCount < 2 || isClosedFold(node.child(0))) return { node, pos };
      const c = node.child(0), kids = node.child(1), last = kids.lastChild;
      pos = pos + 1 + c.nodeSize + 1 + kids.content.size - last.nodeSize;
      node = last;
    }
  }

  // The first block of a row (in its first column with blocks) and its last block (in its last column with blocks).
  function rowStart(list, pos) {
    let at = pos + 1;
    for (let i = 0; i < list.childCount; i++) {
      const col = list.child(i);
      if (col.childCount) return { node: col.firstChild, pos: at + 1 };
      at += col.nodeSize;
    }
    return null;
  }
  function rowEnd(list, pos) {
    let at = pos + list.nodeSize - 1;
    for (let i = list.childCount - 1; i >= 0; i--) {
      const col = list.child(i);
      at -= col.nodeSize;
      if (col.childCount) return { node: col.lastChild, pos: at + col.nodeSize - 1 - col.lastChild.nodeSize };
    }
    return null;
  }

  // The block of the line before the block (or the row) at pos: the line above it in its container, the last line of
  // the column before, the line before the row. Null at the top of the page or of the lines inside a block.
  function lineBefore(doc, pos) {
    let $p = doc.resolve(pos);
    for (;;) {
      const parent = $p.parent, index = $p.index();
      if (index > 0) {
        const prev = parent.child(index - 1);
        return lastLine(prev, $p.pos - prev.nodeSize);
      }
      if (parent.type.name !== 'column') return null;
      const d = $p.depth, list = $p.node(d - 1);
      let at = $p.before(d);
      for (let i = $p.index(d - 1) - 1; i >= 0; i--) {
        const col = list.child(i);
        at -= col.nodeSize;
        if (col.childCount) return lastLine(col.lastChild, at + col.nodeSize - 1 - col.lastChild.nodeSize);
      }
      $p = doc.resolve($p.before(d - 1));
    }
  }

  // The block of the line after the block at pos and the lines inside it: {node, pos, edge}; edge — it lies past the
  // edge of a column or of a row. Null at the end of the page or of the lines inside a block.
  function lineAfter(doc, pos) {
    let $p = doc.resolve(pos), edge = false;
    for (;;) {
      const parent = $p.parent, index = $p.index();
      const at = $p.pos + parent.child(index).nodeSize;
      if (index + 1 < parent.childCount) {
        const next = parent.child(index + 1);
        if (next.type.name === 'block') return { node: next, pos: at, edge };
        const first = rowStart(next, at);
        return first && { ...first, edge: true };
      }
      if (parent.type.name !== 'column') return null;
      edge = true;
      const d = $p.depth, list = $p.node(d - 1);
      let colAt = $p.after(d);
      for (let i = $p.index(d - 1) + 1; i < list.childCount; i++) {
        const col = list.child(i);
        if (col.childCount) return { node: col.firstChild, pos: colAt + 1, edge };
        colAt += col.nodeSize;
      }
      $p = doc.resolve($p.before(d - 1));
    }
  }

  const hasRow = (frag) => { let row = false; frag.forEach((n) => { if (n.type.name === 'columnList') row = true; }); return row; };

  function cmdBackspace(state, dispatch, view) {
    const schema = state.schema;
    if (state.selection instanceof BlockSelection) {
      if (dispatch) dispatch(state.tr.deleteSelection().scrollIntoView());
      if (dispatch && view) letGo(view);
      return true;
    }
    const ctx = textContext(state);
    if (!ctx || !ctx.sel.empty || ctx.$from.parentOffset !== 0) return false;
    const { $from, content, block, bPos, depth } = ctx;
    const container = $from.node(depth - 1);
    const nested = container.type.name === 'blockChildren';
    // The line before in reading order — across the edges of columns and rows, as in Notion.
    let target = nested ? null : lineBefore(state.doc, bPos);
    // A picture, a video, a sound or a file before the line: the text joins the line of text before them (they stay);
    // with none there, an empty line goes and the block before it is chosen, as in Notion.
    if (target && isMedia(target.node.child(0))) {
      let text = target;
      while (text && isMedia(text.node.child(0))) text = lineBefore(state.doc, text.pos);
      if (!text) {
        const tr = state.tr;
        if (!content.content.size && block.childCount === 1) tr.delete(bPos, bPos + block.nodeSize);
        tr.setSelection(BlockSelection.create(tr.doc, tr.mapping.map(target.pos)));
        if (dispatch) dispatch(tr.scrollIntoView());
        return true;
      }
      target = text;
    }
    // A heading with a line before it (not inside another block) joins that line at once, as in Notion; the line keeps
    // its kind. The other kinds turn into text first.
    const joins = content.type.name === 'heading' && !content.attrs.toggle && !nested && !!target;
    if (content.type.name !== 'paragraph' && !joins) {
      if (dispatch) dispatch(state.tr.setNodeMarkup(bPos + 1, schema.nodes.paragraph));
      return true;
    }
    if (nested) {
      const tr = state.tr;
      const shift = outdentIn(tr, bPos, bPos + block.nodeSize);
      if (shift != null && dispatch) dispatch(tr.setSelection(TextSelection.create(tr.doc, bPos + shift + 2)).scrollIntoView());
      return true;
    }
    if (!target) {
      // No line before (the top of the page): an empty first line goes away, as in Notion (the caret then goes up to
      // the title, see the Backspace key); a line with text stays.
      if (content.content.size || block.childCount > 1 || container.childCount < 2) return true;
      const tr = state.tr.delete(bPos, bPos + block.nodeSize);
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(bPos, tr.doc.content.size)), 1));
      if (dispatch) dispatch(tr.scrollIntoView());
      return true;
    }
    const tContent = target.node.child(0);
    if (!tContent.isTextblock) {
      // The line before is a divider or a page: it is chosen first, the next Backspace takes it away.
      if (dispatch) dispatch(state.tr.setSelection(BlockSelection.create(state.doc, target.pos)));
      return true;
    }
    // The lines inside the block go after the line it joins; a row cannot go into a column.
    if (block.childCount > 1 && hasRow(block.child(1).content) && state.doc.resolve(target.pos).parent.type.name === 'column') return true;
    // The block goes and its text joins the end of the line before. A column left with no blocks goes, a row left with
    // one column becomes its blocks (normalizePlugin).
    const joinAt = target.pos + 1 + tContent.nodeSize - 1;
    const tr = state.tr.delete(bPos, bPos + block.nodeSize);
    if (block.childCount > 1) tr.insert(target.pos + target.node.nodeSize, block.child(1).content);
    tr.insert(joinAt, content.content);
    tr.setSelection(TextSelection.create(tr.doc, joinAt));
    if (dispatch) dispatch(tr.scrollIntoView());
    return true;
  }

  function cmdDelete(state, dispatch, view) {
    if (state.selection instanceof BlockSelection) return cmdBackspace(state, dispatch, view);
    const ctx = textContext(state);
    if (!ctx || !ctx.sel.empty || ctx.$from.parentOffset !== ctx.content.content.size) return false;
    const { block, bPos } = ctx;
    const joinAt = ctx.$from.pos;
    const c = block.child(0);
    // The line pulled up: the first line inside the block, else the next line in reading order — across the edges of
    // columns and rows, as in Notion.
    let victim, vPos, edge = false;
    if (block.childCount > 1 && !isClosedFold(c)) {
      vPos = bPos + 1 + c.nodeSize + 1; victim = state.doc.nodeAt(vPos);
      if (victim.type.name === 'columnList') {
        const first = rowStart(victim, vPos);
        if (!first) return true;
        ({ node: victim, pos: vPos } = first); edge = true;
      }
    } else {
      // Pictures, videos, sounds and files after the line stay: the next line of text joins it across them.
      const first = lineAfter(state.doc, bPos);
      let next = first, past = false;
      while (next && isKept(next.node.child(0)) && next.node.childCount === 1) { past = past || next.edge; next = lineAfter(state.doc, next.pos); }
      if (first && isKept(first.node.child(0)) && (!next || isKept(next.node.child(0)))) {
        if (dispatch) dispatch(state.tr.setSelection(BlockSelection.create(state.doc, first.pos)));
        return true;
      }
      if (!next) return true;
      ({ node: victim, pos: vPos, edge } = next);
      edge = edge || past;
    }
    if (victim.type.name === 'block' && isKept(victim.child(0))) {
      if (dispatch) dispatch(state.tr.setSelection(BlockSelection.create(state.doc, vPos)));
      return true;
    }
    if (edge && !ctx.content.content.size && block.childCount === 1) {
      // An empty line at the edge of a column or before a row: Delete takes the empty line away and the caret goes to
      // the start of the next line. A column left with no blocks goes (normalizePlugin).
      const tr = state.tr.delete(bPos, bPos + block.nodeSize);
      tr.setSelection(Selection.near(tr.doc.resolve(tr.mapping.map(vPos)), 1));
      if (dispatch) dispatch(tr.scrollIntoView());
      return true;
    }
    const tr = state.tr;
    const kids = victim.childCount > 1 ? victim.child(1).content : Fragment.empty;
    const $v = state.doc.resolve(vPos);
    if ($v.parent.type.name === 'column' && hasRow(kids)) return true;
    if ($v.parent.type.name === 'blockChildren' && $v.parent.childCount === 1 && !kids.size) tr.delete(vPos - 1, vPos + victim.nodeSize + 1);
    else tr.replaceWith(vPos, vPos + victim.nodeSize, kids);
    tr.insert(joinAt, victim.child(0).content);
    tr.setSelection(TextSelection.create(tr.doc, joinAt));
    if (dispatch) dispatch(tr);
    return true;
  }

  // Cmd+Enter, as in Notion: a toggle (or a toggle heading) opens or closes, a to-do is checked or unchecked — the
  // block of the caret or every chosen block.
  function cmdFlip(state, dispatch) {
    const sel = state.selection;
    const at = [];
    if (sel instanceof BlockSelection) {
      for (let p = sel.from; p < sel.to;) { const n = state.doc.nodeAt(p); if (!n) break; at.push(p); p += n.nodeSize; }
    } else {
      const b = blockAround(sel.$from);
      if (b) at.push(b.pos);
    }
    const tr = state.tr;
    let fold = false, todo = false;
    for (const p of at) {
      const c = tr.doc.nodeAt(p).child(0);
      if (isFold(c)) { tr.setNodeMarkup(p + 1, null, { ...c.attrs, open: !c.attrs.open }); fold = true; }
      else if (c.type.name === 'todo') { tr.setNodeMarkup(p + 1, null, { ...c.attrs, checked: !c.attrs.checked }); todo = true; }
    }
    if (!fold && !todo) return false;
    if (dispatch) dispatch(todo ? tr : tr.setMeta('addToHistory', false));
    return true;
  }

  // Chosen blocks deleted, or let go with Esc: nothing keeps the focus and no caret is left, as in Notion — not even a
  // hidden one in the page, where text that comes in without keys (dictation, the emoji picker) would still land.
  // ProseMirror leaves the empty selection alone until the editor takes the focus again. ⌘Z and ⌘⇧Z still reach the
  // editor then (see `create`).
  function letGo(view) {
    view.dom.blur();
    const sel = view.dom.ownerDocument.getSelection();
    if (sel && sel.rangeCount && view.dom.contains(sel.anchorNode)) sel.removeAllRanges();
    view.lxLetGo = true;
  }

  function cmdEscape(state, dispatch, view) {
    const sel = state.selection;
    if (sel instanceof BlockSelection) {
      const n = state.doc.nodeAt(sel.head);
      const end = n.type.name === 'block' ? (textEnd(sel.head, n) ?? sel.head) : sel.head;
      if (dispatch) dispatch(state.tr.setSelection(Selection.near(state.doc.resolve(end), -1)));
      if (view) letGo(view);
      return true;
    }
    const r = actionRange(state);
    if (!r) return false;
    const lastStart = lastSiblingStart(state.doc, r.from, r.to);
    if (dispatch) dispatch(state.tr.setSelection(BlockSelection.create(state.doc, r.from, lastStart)));
    return true;
  }
  function lastSiblingStart(doc, from, to) {
    let p = from;
    for (;;) { const n = doc.nodeAt(p); if (p + n.nodeSize >= to) return p; p += n.nodeSize; }
  }

  // The blocks a reader sees, top to bottom, in one column or on the page: a block, then the blocks inside it (not
  // those of a closed toggle). A row of columns is one stop: the arrows do not go into it.
  function shownBlocks(root, start) {
    const out = [];
    const walk = (node, pos) => node.forEach((child, off) => {
      const p = pos + off;
      out.push(p);
      if (child.type.name === 'block' && child.childCount > 1 && !isClosedFold(child.child(0))) walk(child.child(1), p + 1 + child.child(0).nodeSize + 1);
    });
    walk(root, start);
    return out;
  }

  // ↑ and ↓ with blocks chosen, as in Notion: the choice goes to the block above or below on the screen — into the
  // blocks inside a block and out of them (↑ from the first of them chooses their parent). Shift extends the choice
  // there: the run of one level that covers both, as Shift+click on a handle does.
  function cmdArrow(dir, extend) {
    return (state, dispatch) => {
      const sel = state.selection;
      if (!(sel instanceof BlockSelection)) return false;
      const doc = state.doc, head = sel.head;
      const $h = doc.resolve(head);
      let root = doc, start = 0;
      for (let d = $h.depth; d > 0; d--) if ($h.node(d).type.name === 'column') { root = $h.node(d); start = $h.start(d); break; }
      const list = shownBlocks(root, start);
      let to = null;
      if (dir < 0) { for (const p of list) if (p < head) to = p; }
      // Down: into the blocks inside the chosen one first; Shift goes past them, they are chosen with it already.
      else to = list.find((p) => p >= (extend ? head + doc.nodeAt(head).nodeSize : head + 1));
      if (to == null) return true;
      const r = extend ? blockRange(doc, sel.anchor, to) : { anchor: to, head: to };
      if (dispatch) dispatch(state.tr.setSelection(BlockSelection.create(doc, r.anchor, r.head)).scrollIntoView());
      return true;
    };
  }

  // Cmd+A, as in Notion: the text of the line first; pressed again (or with nothing more to take in the line) — every
  // block of the page, chosen.
  function cmdSelectAll(state, dispatch) {
    const sel = state.selection, doc = state.doc;
    if (sel instanceof TextSelection && sel.$from.sameParent(sel.$to) && sel.$from.parent.isTextblock) {
      const start = sel.$from.start(), end = sel.$from.end();
      if (end > start && (sel.from !== start || sel.to !== end)) {
        if (dispatch) dispatch(state.tr.setSelection(TextSelection.create(doc, start, end)));
        return true;
      }
    }
    if (dispatch) dispatch(state.tr.setSelection(BlockSelection.create(doc, 0, doc.content.size - doc.lastChild.nodeSize)));
    return true;
  }

  // ── Schema ────────────────────────────────────────────────────────────────────────────────
  const attr = (def, name, parse) => ({ default: def, rendered: false, parseHTML: parse || ((el) => el.getAttribute('data-' + name)) });

  const Doc = Node.create({ name: 'doc', topNode: true, content: 'lexBlock+' });
  const Text = Node.create({ name: 'text', group: 'inline' });

  const Block = Node.create({
    name: 'block', group: 'lexBlock', content: 'lexContent blockChildren?', defining: true,
    addAttributes() {
      return { id: attr(null, 'id'), textColor: attr(null, 'color'), bgColor: attr(null, 'bg') };
    },
    parseHTML() { return [{ tag: 'div.lx-block', priority: 60 }, { tag: 'li' }]; },
    renderHTML({ node }) {
      const a = { class: 'lx-block', 'data-id': node.attrs.id };
      if (node.attrs.textColor) a['data-color'] = node.attrs.textColor;
      if (node.attrs.bgColor) a['data-bg'] = node.attrs.bgColor;
      return ['div', a, 0];
    },
  });

  const BlockChildren = Node.create({
    name: 'blockChildren', content: 'lexBlock+',
    parseHTML() {
      return [{ tag: 'div.lx-children', priority: 60 }, { tag: 'ul', context: 'block/' }, { tag: 'ol', context: 'block/' }];
    },
    renderHTML() { return ['div', { class: 'lx-children' }, 0]; },
  });

  const ColumnList = Node.create({
    name: 'columnList', group: 'lexBlock', content: 'column+', isolating: true,
    addAttributes() { return { id: attr(null, 'id') }; },
    parseHTML() { return [{ tag: 'div.lx-columns', priority: 60 }]; },
    renderHTML({ node }) { return ['div', { class: 'lx-columns', 'data-id': node.attrs.id }, 0]; },
  });

  const Column = Node.create({
    name: 'column', content: 'block*', isolating: true,
    addAttributes() {
      return { id: attr(null, 'id'), width: attr(1, 'width', (el) => parseFloat(el.getAttribute('data-width')) || 1) };
    },
    parseHTML() { return [{ tag: 'div.lx-column', priority: 60 }]; },
    renderHTML({ node }) {
      return ['div', { class: 'lx-column', 'data-id': node.attrs.id, 'data-width': String(node.attrs.width), style: `flex-grow:${node.attrs.width}` }, 0];
    },
    // Own view only so a live resize (style changed by hand) is not read back as an edit.
    addNodeView() {
      return ({ node }) => {
        const dom = document.createElement('div');
        dom.className = 'lx-column';
        const paint = (n) => { dom.dataset.id = n.attrs.id || ''; dom.style.flexGrow = String(n.attrs.width); };
        paint(node);
        return {
          dom, contentDOM: dom,
          update(n) { if (n.type.name !== 'column') return false; paint(n); return true; },
          ignoreMutation(m) { return m.type === 'attributes' && m.target === dom; },
        };
      };
    },
  });

  // A content node: the line of a block. Marker (checkbox, triangle, icon) sits outside the text.
  function contentNode(name, opts) {
    return Node.create({
      name, group: 'lexContent', content: 'inline*', defining: true,
      addAttributes() { return opts.attrs ? opts.attrs() : {}; },
      parseHTML() {
        return [{ tag: `div.lx-c[data-type="${name}"]`, contentElement: '.lx-text', priority: 70 },
          { tag: `p[data-lx-type="${name}"]`, priority: 65 }].concat(opts.parse || []);
      },
      renderHTML({ node }) {
        const a = { class: 'lx-c', 'data-type': name };
        if (opts.data) Object.assign(a, opts.data(node));
        const parts = ['div', a];
        const mark = opts.marker && opts.marker(node);
        if (mark) parts.push(mark);
        parts.push(['div', { class: 'lx-text' }, 0]);
        return parts;
      },
      addInputRules() {
        return (opts.rules || []).map((r) => textblockTypeInputRule({ find: r.find, type: this.type, getAttributes: r.attrs }));
      },
    });
  }

  const Paragraph = contentNode('paragraph', { parse: [{ tag: 'p' }] });
  const Heading = contentNode('heading', {
    attrs: () => ({
      level: attr(1, 'level', (el) => Math.min(4, +el.getAttribute('data-level') || +(el.tagName.match(/^H(\d)$/) || [0, 1])[1])),
      // A toggle heading (Notion's «Toggle heading 1–4»): folds its children like a toggle.
      toggle: attr(false, 'toggle', (el) => el.getAttribute('data-toggle') === 'true'),
      open: attr(false, 'open', (el) => el.getAttribute('data-open') === 'true'),
    }),
    data: (n) => (n.attrs.toggle ? { 'data-level': String(n.attrs.level), 'data-toggle': 'true', 'data-open': String(!!n.attrs.open) } : { 'data-level': String(n.attrs.level) }),
    marker: (n) => (n.attrs.toggle ? ['span', { class: 'lx-mark lx-arrow', contenteditable: 'false', 'aria-label': 'Open' }] : null),
    parse: [1, 2, 3, 4, 5, 6].map((l) => ({ tag: 'h' + l, attrs: { level: Math.min(4, l) } })),
    rules: [{ find: /^(#{1,4})\s$/, attrs: (m) => ({ level: m[1].length }) }],
  });
  const Bullet = contentNode('bullet', { rules: [{ find: /^\s*([-+*])\s$/ }] });
  const Numbered = contentNode('numbered', { rules: [{ find: /^\s*(\d+)[.)]\s$/ }] });
  const Todo = contentNode('todo', {
    attrs: () => ({ checked: attr(false, 'checked', (el) => el.getAttribute('data-checked') === 'true') }),
    data: (n) => ({ 'data-checked': String(!!n.attrs.checked) }),
    marker: () => ['span', { class: 'lx-mark lx-check', contenteditable: 'false', 'aria-label': 'Done' }],
    rules: [{ find: /^\[\s?\]\s$/, attrs: () => ({ checked: false }) }, { find: /^\[[xX]\]\s$/, attrs: () => ({ checked: true }) }],
  });
  const Toggle = contentNode('toggle', {
    attrs: () => ({ open: attr(false, 'open', (el) => el.getAttribute('data-open') === 'true') }),
    data: (n) => ({ 'data-open': String(!!n.attrs.open) }),
    marker: () => ['span', { class: 'lx-mark lx-arrow', contenteditable: 'false', 'aria-label': 'Open' }],
    rules: [{ find: /^>\s$/ }],
  });
  const Callout = contentNode('callout', {
    attrs: () => ({ icon: attr('💡', 'icon', (el) => el.getAttribute('data-icon') || (el.querySelector('.lx-icon') || {}).textContent || '💡') }),
    data: (n) => ({ 'data-icon': n.attrs.icon || '' }),
    marker: (n) => (n.attrs.icon ? ['span', { class: 'lx-mark lx-icon', contenteditable: 'false', 'aria-label': 'Change icon' }, n.attrs.icon] : null),
  });
  const Quote = contentNode('quote', { rules: [{ find: /^["“«]\s$/ }] });

  // Lines without text. A divider: «---». A page: the link to a page inside this one, its icon and title
  // (the page itself lives with the one who embeds the editor: onCreatePage, onOpenPage).
  const Divider = Node.create({
    name: 'divider', group: 'lexContent', atom: true, selectable: false,
    parseHTML() { return [{ tag: 'div.lx-c[data-type="divider"]', priority: 70 }, { tag: 'hr' }]; },
    renderHTML() { return ['div', { class: 'lx-c', 'data-type': 'divider', contenteditable: 'false' }, ['div', { class: 'lx-hr' }]]; },
    addInputRules() {
      return [new InputRule({
        // iOS turns «--» into «—» as it is typed (smart dashes): «—-» is the same three dashes.
        find: /^(?:---|—-)$/,
        handler: ({ state, range }) => {
          const tr = state.tr;
          const $from = tr.doc.resolve(range.from);
          const b = blockAround($from);
          // Tiptap puts the typed «-» in before the rule runs: the line holds «---» (or «--» in older Tiptap).
          if (!b || !/^(?:---?|—-?)$/.test($from.parent.textContent)) return null;
          const cPos = b.pos + 1;
          tr.replaceWith(cPos, cPos + b.node.child(0).nodeSize, this.type.create());
          const after = b.pos + tr.doc.nodeAt(b.pos).nodeSize;
          tr.insert(after, makeBlock(state.schema, 'paragraph'));
          tr.setSelection(TextSelection.create(tr.doc, after + 2));
        },
      })];
    },
  });
  const PageLink = Node.create({
    name: 'page', group: 'lexContent', atom: true, selectable: false,
    addAttributes() {
      return { pageId: attr(null, 'page'), title: attr('', 'title'), icon: attr('', 'icon') };
    },
    parseHTML() { return [{ tag: 'div.lx-c[data-type="page"]', priority: 70 }]; },
    renderHTML({ node }) {
      const a = node.attrs;
      return ['div', { class: 'lx-c', 'data-type': 'page', 'data-page': a.pageId || '', 'data-title': a.title || '', 'data-icon': a.icon || '', contenteditable: 'false' },
        ['span', { class: 'lx-page-icon' }, a.icon || ''],
        ['span', { class: 'lx-page-title' + (a.title ? '' : ' is-untitled') }, a.title || 'Untitled']];
    },
  });

  // Media: an image, a video, an audio file, any file — Notion's blocks (docs/spec/22-documents.md, «Картинки и
  // файлы»). Atoms with a view of their own (MediaView). Only these props are saved; the blob of an upload on its way,
  // its share and its error live in the editor's side map (Media.side), never in the doc:
  //   path — a file of the account (attach-upload) | url — a link; name, size, mime — of the file; w, h — its natural
  //   size; width — the width shown, px (none: the whole column); align — left | center | right (none: center);
  //   caption — the words under it; pending — true while its upload has not finished.
  // Props of a newer Lex that this editor does not know ride along in `extra` and go back as they came; never a colour
  // (the guard of the base, see toBlocks).
  const MEDIA_ATTRS = ['path', 'url', 'name', 'size', 'mime', 'w', 'h', 'width', 'align', 'caption', 'pending'];
  const NOT_EXTRA = new Set([...MEDIA_ATTRS, 'textColor', 'bgColor', 'extra']);
  const extraOf = (p) => {
    const o = {};
    for (const k of Object.keys(p || {})) if (!NOT_EXTRA.has(k) && p[k] !== undefined) o[k] = p[k];
    return Object.keys(o).length ? o : null;
  };
  const savedProps = (a) => {
    const o = Object.assign({}, a.extra || {});
    for (const k of MEDIA_ATTRS) if (a[k] != null && a[k] !== '') o[k] = a[k];
    return o;
  };
  // A copy (the clipboard, Duplicate) is not the upload on its way: it never waits for one.
  const copiedProps = (a) => { const o = savedProps(a); delete o.pending; return o; };
  function propsFromDom(el) {
    let p = {};
    try { p = JSON.parse(el.getAttribute('data-props') || '{}') || {}; } catch (_) { p = {}; }
    const o = {};
    for (const k of MEDIA_ATTRS) if (p[k] != null) o[k] = p[k];
    const extra = extraOf(p);
    if (extra) o.extra = extra;
    return o;
  }
  // An <img> of pasted or dropped HTML: a picture of the web is shown by its link; one inside the page (data:) is
  // uploaded as a file (Media.adopt); a picture of the disk or of another page's memory (file:, blob:) is left out.
  function imgAttrs(el) {
    const src = (el.getAttribute('src') || '').trim();
    if (/^https?:\/\//i.test(src)) return { url: src };
    if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(src)) return { url: src };
    return false;
  }
  function mediaNode(name) {
    return Node.create({
      name, group: 'lexContent', atom: true, selectable: false,
      addAttributes() { return Object.fromEntries([...MEDIA_ATTRS, 'extra'].map((k) => [k, { default: null, rendered: false, parseHTML: () => null }])); },
      parseHTML() {
        const rules = [{ tag: `div.lx-c[data-type="${name}"]`, priority: 70, getAttrs: propsFromDom }];
        if (name === 'image') rules.push({ tag: 'img[src]', priority: 60, getAttrs: imgAttrs });
        return rules;
      },
      // The copy on the clipboard carries the props: a block copied and pasted in a page comes back the same.
      renderHTML({ node }) {
        return ['div', { class: 'lx-c', 'data-type': name, 'data-props': JSON.stringify(copiedProps(node.attrs)), contenteditable: 'false' }];
      },
      addNodeView() { return (p) => new MediaView(p, name); },
    });
  }
  const ImageNode = mediaNode('image');
  const VideoNode = mediaNode('video');
  const AudioNode = mediaNode('audio');
  const FileNode = mediaNode('file');
  // A row of a kind this editor does not know (written by a newer client, an agent): kept as it came and given back
  // unchanged on save — a line that says so, its children are blocks as any. raw = { type, props, content }.
  const Opaque = Node.create({
    name: 'opaque', group: 'lexContent', atom: true, selectable: false,
    addAttributes() { return { raw: { default: null, rendered: false, parseHTML: () => null } }; },
    // The copy on the clipboard carries the row whole (data-raw): cut and pasted, it comes back the same.
    parseHTML() {
      return [{ tag: 'div.lx-c[data-type="opaque"]', priority: 70, getAttrs: (el) => {
        let raw = null;
        try { raw = JSON.parse(el.getAttribute('data-raw') || 'null'); } catch (_) { raw = null; }
        return raw && typeof raw === 'object' && typeof raw.type === 'string' && raw.type && !CONTENT_TYPES.includes(raw.type) ? { raw } : false;
      } }];
    },
    renderHTML({ node }) {
      const t = (node.attrs.raw && node.attrs.raw.type) || 'block';
      return ['div', { class: 'lx-c', 'data-type': 'opaque', 'data-raw': JSON.stringify(node.attrs.raw || null), contenteditable: 'false' }, ['span', { class: 'lx-opaque' }, `This block (${t}) is not supported here.`]];
    },
  });

  // Colour of a piece of text: ink — the letters, wash — the ground behind them. By name (COLORS), never a raw
  // value, so a theme repaints them and an agent reads them.
  const colorMark = (name, cls) => Mark.create({
    name, spanning: true, excludes: name,
    addAttributes() { return { color: { default: null, parseHTML: (el) => el.getAttribute('data-' + name), renderHTML: (a) => ({ ['data-' + name]: a.color }) } }; },
    parseHTML() { return [{ tag: `span[data-${name}]`, getAttrs: (el) => (COLORS.includes(el.getAttribute('data-' + name)) ? null : false) }]; },
    renderHTML({ HTMLAttributes }) { return ['span', { ...HTMLAttributes, class: cls }, 0]; },
  });
  const Ink = colorMark('ink', 'lx-ink');
  const Wash = colorMark('wash', 'lx-wash');

  // ── Plugins: ids and columns kept right; selection and drag painted ───────────────────────
  const normKey = new PluginKey('lxNormalize');
  function normalizePlugin() {
    return new Plugin({
      key: normKey,
      appendTransaction(trs, oldState, state) {
        if (!trs.some((t) => t.docChanged)) return null;
        const tr = state.tr;
        // 1. Columns: empty columns go; a list of one column becomes its blocks; none → removed.
        const lists = [];
        state.doc.descendants((node, pos) => {
          if (node.type.name === 'columnList') lists.push({ node, pos });
          return node.type.name !== 'block' || node.childCount > 1;
        });
        // Each empty column goes on its own and the one column left loses its wrappers in place (as BlockNote does), so
        // the caret and the chosen blocks inside keep their places; a replace of the whole row threw them to its end.
        for (const { node, pos } of lists.reverse()) {
          let full = 0;
          node.forEach((col) => { if (col.childCount) full++; });
          if (full === node.childCount && full > 1) continue;
          if (full === 0) { deleteRange(tr, pos, pos + node.nodeSize); break; }
          let at = pos + node.nodeSize - 1;
          for (let i = node.childCount - 1; i >= 0; i--) {
            const col = node.child(i);
            at -= col.nodeSize;
            if (!col.childCount) tr.delete(at, at + col.nodeSize);
          }
          if (full === 1) {
            const end = pos + tr.doc.nodeAt(pos).nodeSize;
            tr.step(new ReplaceAroundStep(pos, end, pos + 2, end - 2, Slice.empty, 0, true));
          }
          break; // one list per pass: ProseMirror calls this again with the result
        }
        // 2. Ids: missing → new; duplicate → the node that had the id before keeps it.
        const mapping = new Mapping();
        trs.forEach((t) => t.mapping.maps.forEach((m) => mapping.appendMap(m)));
        tr.mapping.maps.forEach((m) => mapping.appendMap(m));
        const oldPos = new Map();
        oldState.doc.descendants((n, p) => { if (hasId(n) && n.attrs.id) oldPos.set(n.attrs.id, p); });
        const byId = new Map();
        const fix = [];
        tr.doc.descendants((n, p) => {
          if (!hasId(n)) return;
          if (!n.attrs.id) { fix.push(p); return; }
          if (!byId.has(n.attrs.id)) byId.set(n.attrs.id, [p]); else byId.get(n.attrs.id).push(p);
        });
        for (const [id, list] of byId) {
          if (list.length < 2) continue;
          const keepAt = oldPos.has(id) ? mapping.map(oldPos.get(id), 1) : -1;
          const keep = list.includes(keepAt) ? keepAt : list[0];
          list.forEach((p) => { if (p !== keep) fix.push(p); });
        }
        for (const p of fix) {
          const n = tr.doc.nodeAt(p);
          tr.setNodeMarkup(p, null, { ...n.attrs, id: newId() });
        }
        return tr.docChanged ? tr : null;
      },
      props: {
        transformPasted(slice) {
          const strip = (frag) => {
            const arr = [];
            frag.forEach((n) => {
              if (n.isText) { arr.push(n); return; }
              const attrs = hasId(n) ? { ...n.attrs, id: null } : n.attrs;
              arr.push(n.type.create(attrs, strip(n.content), n.marks));
            });
            return Fragment.fromArray(arr);
          };
          return new Slice(strip(slice.content), slice.openStart, slice.openEnd);
        },
        transformPastedHTML: preparePastedHTML,
        handlePaste(view, e, slice) {
          // Files on the clipboard (a picture copied in a browser, files copied in Finder): blocks in their order at
          // the caret. Not when the clipboard carries text with them (Word, a table of Excel: its picture is a copy).
          const cd = e.clipboardData, m = view.lxMedia;
          const files = cd ? Array.from(cd.files || []) : [];
          const html = cd ? cd.getData('text/html') : '';
          if (files.length && m && m.canUpload() && !/<(p|div|table|span|li|h[1-6])\b/i.test(html || '')) {
            e.preventDefault(); e.stopPropagation();
            m.insertFiles(files, m.caretPlace(view.state));
            return true;
          }
          return pasteBlocks(view, slice);
        },
      },
    });
  }

  // Paste of more than one line. ProseMirror's own fitting would tuck the pasted blocks into
  // the children of the current block (its content allows them there); Notion puts them after it:
  // the first pasted line joins the text at the caret, the rest follow as blocks, and the text
  // after the caret ends up at the end of the last pasted line.
  function pasteBlocks(view, slice) {
    // Parsed against the caret, a slice can come as [line, blockChildren(blocks)]: the parser
    // fitted the following lines into the caret block's children. Read it back as lines.
    let list = [], lead = null, inline = false;
    slice.content.forEach((n, _, i) => {
      if (n.type.spec.group === 'lexContent') { if (i === 0) lead = n; else list.push(n.type.schema.nodes.block.create(null, n)); }
      else if (n.type.name === 'blockChildren') n.content.forEach((c) => list.push(c));
      else if (isBlockish(n)) list.push(n);
      else inline = true;
    });
    if (inline || !list.length) return false;
    if (lead) {
      list.unshift(lead.type.schema.nodes.block.create(null, lead));
      slice = new Slice(Fragment.fromArray(list), 2, slice.openEnd);
    }
    const state = view.state;
    const schema = state.schema;
    const tr = state.tr;
    if (state.selection instanceof BlockSelection) {
      const from = state.selection.from;
      deleteRange(tr, from, state.selection.to);
      const at = Math.min(from, tr.doc.content.size);
      const $at = tr.doc.resolve(at);
      const pos = isContainer($at.parent) ? at : $at.after(blockAround($at) ? blockAround($at).depth : 1);
      tr.insert(pos, Fragment.fromArray(list));
      const lastStart = pos + Fragment.fromArray(list).size - list[list.length - 1].nodeSize;
      view.dispatch(tr.setSelection(BlockSelection.create(tr.doc, pos, lastStart)).scrollIntoView());
      return true;
    }
    if (!(state.selection instanceof TextSelection)) return false;
    if (!state.selection.empty) tr.deleteSelection();
    const $c = tr.selection.$from;
    if ($c.parent.type.spec.group !== 'lexContent') return false;
    const b = blockAround($c);
    const line = $c.parent;
    const tail = line.content.cut($c.parentOffset);
    const rest = list.slice();
    // The first pasted block opens into the caret's line when the slice is open at its start.
    let caretAfter = null;
    // An empty caret line takes the first pasted block whole, with its kind (a list stays a list).
    if (slice.openStart >= 2 && rest[0].type.name === 'block' && rest[0].child(0).isTextblock && line.content.size > 0) {
      const first = rest.shift();
      tr.delete($c.pos, $c.end());
      tr.insert($c.pos, first.child(0).content);
      caretAfter = $c.pos + first.child(0).content.size;
      // children of the first line come right after it, before the other pasted blocks
      if (first.childCount > 1) {
        const kids = []; first.child(1).content.forEach((n) => kids.push(n));
        rest.unshift(...kids);
      }
    }
    const block = tr.doc.nodeAt(b.pos);
    const emptyLine = caretAfter == null && line.content.size === 0 && block.childCount === 1;
    let at = emptyLine ? b.pos : b.pos + block.nodeSize;
    if (emptyLine) tr.delete(b.pos, b.pos + block.nodeSize);
    if (!rest.length) {
      if (tail.size) tr.insert(caretAfter, tail);
      tr.setSelection(TextSelection.create(tr.doc, caretAfter));
      view.dispatch(tr.scrollIntoView());
      return true;
    }
    if (caretAfter == null && tail.size) {
      // Caret mid-line and nothing joined: the line splits around the pasted blocks.
      tr.delete($c.pos, $c.end());
      at = b.pos + tr.doc.nodeAt(b.pos).nodeSize;
      rest.push(makeBlock(schema, 'paragraph', null, tail));
    }
    const frag = Fragment.fromArray(rest);
    tr.insert(at, frag);
    // Caret at the end of the last pasted line; the old tail goes there.
    const lastPos = at + frag.size - rest[rest.length - 1].nodeSize;
    const last = tr.doc.nodeAt(lastPos);
    if (last.type.name === 'block') {
      const end = textEnd(lastPos, last);
      if (end == null) tr.setSelection(BlockSelection.create(tr.doc, lastPos));
      else {
        if (caretAfter != null && tail.size) tr.insert(end, tail);
        tr.setSelection(TextSelection.create(tr.doc, end));
      }
    } else {
      tr.setSelection(BlockSelection.create(tr.doc, lastPos));
    }
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  // Outside HTML → the shapes the parse rules know: list items carry their kind on a <p>.
  function preparePastedHTML(html) {
    if (!/<(li|details|blockquote|input)\b/i.test(html)) return html;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const root = tpl.content;
    const BLOCKY = /^(UL|OL|P|DIV|H[1-6]|BLOCKQUOTE|DETAILS|PRE|TABLE)$/;
    root.querySelectorAll('blockquote').forEach((q) => {
      const p = document.createElement('p');
      p.setAttribute('data-lx-type', 'quote');
      const inner = [...q.children].length && [...q.children].every((c) => c.tagName === 'P')
        ? [...q.children].map((c) => c.innerHTML).join('<br>') : q.innerHTML;
      p.innerHTML = inner;
      q.replaceWith(p);
    });
    root.querySelectorAll('details').forEach((d) => {
      const li = document.createElement('li');
      const p = document.createElement('p');
      p.setAttribute('data-lx-type', 'toggle');
      const sum = d.querySelector(':scope > summary');
      if (sum) { p.innerHTML = sum.innerHTML; sum.remove(); }
      li.appendChild(p);
      if (d.childNodes.length) { const ul = document.createElement('ul'); while (d.firstChild) ul.appendChild(d.firstChild); li.appendChild(ul); }
      d.replaceWith(li);
    });
    [...root.querySelectorAll('li')].reverse().forEach((li) => {
      if (li.firstElementChild && li.firstElementChild.hasAttribute('data-lx-type')) return;
      const box = li.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox], :scope > label > input[type=checkbox]');
      const checked = box ? box.checked || box.hasAttribute('checked') : li.getAttribute('data-checked') === 'true';
      const isTask = !!box || li.hasAttribute('data-checked') || /task-list-item/.test(li.className);
      const kind = isTask ? 'todo' : (li.parentElement && li.parentElement.tagName === 'OL' ? 'numbered' : 'bullet');
      if (box) box.remove();
      const p = document.createElement('p');
      p.setAttribute('data-lx-type', kind);
      if (isTask) p.setAttribute('data-checked', String(!!checked));
      const first = li.firstElementChild;
      if (first && first.tagName === 'P' && li.firstChild === first) { p.innerHTML = first.innerHTML; first.remove(); }
      else {
        while (li.firstChild && !(li.firstChild.nodeType === 1 && BLOCKY.test(li.firstChild.tagName))) p.appendChild(li.firstChild);
      }
      li.insertBefore(p, li.firstChild);
    });
    const div = document.createElement('div');
    div.appendChild(root);
    return div.innerHTML;
  }

  function listMark(n, depth) {
    const k = depth % 3;
    if (k === 0) return String(n);
    if (k === 1) { let s = ''; for (let m = n; m > 0; m = Math.floor((m - 1) / 26)) s = String.fromCharCode(97 + (m - 1) % 26) + s; return s; }
    const R = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
    let s = ''; for (const [v, r] of R) while (n >= v) { s += r; n -= v; }
    return s;
  }

  const uiKey = new PluginKey('lxUi');
  function uiPlugin() {
    return new Plugin({
      key: uiKey,
      state: {
        init: () => ({ dragIds: null }),
        apply(tr, v) { const m = tr.getMeta(uiKey); return m ? { ...v, ...m } : v; },
      },
      props: {
        decorations(state) {
          const decos = [];
          const sel = state.selection;
          if (sel instanceof BlockSelection) {
            for (const { node, pos } of sel.nodes) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'lx-selected' }));
          }
          const { dragIds } = uiKey.getState(state);
          if (dragIds) {
            for (const id of dragIds) {
              const hit = findById(state.doc, id);
              if (hit) decos.push(Decoration.node(hit.pos, hit.pos + hit.node.nodeSize, { class: 'lx-dragging' }));
            }
          }
          // Numbers of numbered lists: a run of numbered siblings counts 1, 2, 3; anything else
          // between them starts again. A run right inside a numbered line counts a, b, c, then i, ii, iii; inside anything
          // else (a toggle, a callout, a bullet) it counts 1, 2, 3 again, as in Notion (checked 05.12.2026).
          const number = (container, start, depth) => {
            let n = 0, pos = start;
            container.forEach((child) => {
              if (child.type.name === 'block') {
                const c = child.child(0);
                if (c.type.name === 'numbered') {
                  n += 1;
                  decos.push(Decoration.node(pos + 1, pos + 1 + c.nodeSize, { 'data-n': listMark(n, depth) }));
                } else n = 0;
                if (child.childCount > 1) number(child.child(1), pos + 1 + c.nodeSize + 1, c.type.name === 'numbered' ? depth + 1 : 0);
              } else {
                n = 0;
                let cp = pos + 1;
                child.forEach((col) => { number(col, cp + 1, depth); cp += col.nodeSize; });
              }
              pos += child.nodeSize;
            });
          };
          number(state.doc, 0, 0);
          // Placeholders: always on empty headings and lists, on an empty text line only at the cursor; an empty
          // quote line shows it alone, not above its blocks.
          const cur = sel instanceof TextSelection && sel.empty ? sel.$from : null;
          state.doc.descendants((node, pos) => {
            if (node.type.spec.group !== 'lexContent') return true;
            if (node.isTextblock) {
              for (const l of bareLinks(node)) {
                decos.push(Decoration.inline(pos + 1 + l.from, pos + 1 + l.to, { nodeName: 'a', href: l.href, target: '_blank', rel: 'noopener noreferrer nofollow' }));
              }
            }
            if (node.isTextblock && node.content.size === 0) {
              const name = node.type.name;
              const here = cur && cur.parent === node && cur.pos === pos + 1;
              const text = name === 'heading' ? 'Heading ' + node.attrs.level : PLACEHOLDER[name];
              const hasKids = state.doc.resolve(pos).parent.childCount > 1;
              // An empty line of a callout over its blocks folds away, so its first block stands by the icon (as in
              // Notion, whose callout is its blocks); the caret in it opens it again.
              if (name === 'callout' && hasKids && !here) { decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'lx-hollow' })); return false; }
              const quiet = name === 'paragraph' || (name === 'quote' && hasKids);
              if (!quiet || here) {
                decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'lx-empty', style: `--lx-ph:"${text}"` }));
              }
            }
            return false;
          });
          return DecorationSet.create(state.doc, decos);
        },
        handleTextInput(view) { return !(view.state.selection instanceof TextSelection); },
        // Typing over chosen blocks (or a picture the browser chose as a node) does nothing (the hidden DOM selection
        // must not be edited).
        handleKeyDown(view, e) {
          if (view.state.selection instanceof TextSelection) return false;
          if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); return true; }
          return false;
        },
        // The browser may tidy the hidden DOM selection of chosen blocks (Chrome moves its ends
        // into the nearest text) and report it back; inside the chosen range and without a mouse
        // press that is not the person choosing text, so the chosen blocks stay chosen.
        createSelectionBetween(view, $anchor, $head) {
          const sel = view.state.selection;
          if (!(sel instanceof BlockSelection) || view.lxPressed) return null;
          const lo = Math.min($anchor.pos, $head.pos), hi = Math.max($anchor.pos, $head.pos);
          return lo >= sel.from && hi <= sel.to ? sel : null;
        },
        handleDOMEvents: {
          // The iPhone's keyboard types without a key the keys above see: its text over chosen blocks would replace
          // them (a picture just put in is chosen), so it does not go in.
          beforeinput(view, e) {
            if (view.state.selection instanceof TextSelection) return false;
            if (e.inputType !== 'insertText' && e.inputType !== 'insertReplacementText') return false;
            e.preventDefault();
            return true;
          },
          // The link opens only from mousedown below: the browser's own click on <a target=_blank> (it follows a
          // link in a page that is only read) would open it a second time.
          click(view, e) {
            if (e.target.closest && e.target.closest('a[href]') && view.dom.contains(e.target)) e.preventDefault();
            return false;
          },
          mousedown(view, e) {
            view.lxPressed = true;
            const release = () => { view.lxPressed = false; document.removeEventListener('mouseup', release, true); };
            document.addEventListener('mouseup', release, true);
            // A link opens with Cmd (Ctrl) held, or with a plain press when the page is only read.
            const link = e.target.closest && e.target.closest('a[href]');
            if (link && view.dom.contains(link) && e.button === 0 && (e.metaKey || e.ctrlKey || !view.editable)) {
              e.preventDefault();
              window.open(link.getAttribute('href'), '_blank', 'noopener');
              return true;
            }
            const mark = e.target.closest && e.target.closest('.lx-mark');
            if (!mark || !view.dom.contains(mark)) return false;
            const blockEl = mark.closest('.lx-block');
            const hit = blockEl && findById(view.state.doc, blockEl.dataset.id);
            if (!hit) return false;
            e.preventDefault();
            const c = hit.node.child(0);
            const at = hit.pos + 1;
            if (!view.editable && !isFold(c)) return true; // a page only read: toggles open, nothing else changes
            if (c.type.name === 'callout') { if (view.lxHooks) view.lxHooks.calloutIcon(blockEl.dataset.id, mark); return true; }
            if (c.type.name === 'todo') view.dispatch(view.state.tr.setNodeMarkup(at, null, { ...c.attrs, checked: !c.attrs.checked }));
            else if (isFold(c)) {
              view.dispatch(view.state.tr.setNodeMarkup(at, null, { ...c.attrs, open: !c.attrs.open }).setMeta('addToHistory', false));
            }
            return true;
          },
        },
      },
    });
  }

  // The id of the one chosen block when it is a picture, a video, a sound or a file (of this kind, if named).
  function oneMedia(state, kind) {
    const sel = state.selection;
    if (!(sel instanceof BlockSelection) || sel.anchor !== sel.head) return null;
    const n = state.doc.nodeAt(sel.anchor);
    const c = n && n.type.name === 'block' ? n.child(0) : null;
    return c && isMedia(c) && (!kind || c.type.name === kind) ? n.attrs.id : null;
  }

  const Keys = Extension.create({
    name: 'lxKeys', priority: 1000,
    addKeyboardShortcuts() {
      const run = (cmd) => () => cmd(this.editor.state, this.editor.view.dispatch, this.editor.view);
      return {
        Enter: run(cmdEnter),
        Backspace: () => {
          // The empty first line of the page goes away and the caret goes to the end of the title, as in Notion.
          const st = this.editor.state, sel = st.selection;
          const first = sel instanceof TextSelection && sel.empty && sel.$from.depth === 2 && sel.$from.index(0) === 0
            && sel.$from.parent.content.size === 0 && sel.$from.parent.type.name === 'paragraph' && st.doc.childCount > 1
            && sel.$from.node(1).childCount === 1;
          const done = run(cmdBackspace)();
          if (first && this.editor.state.doc !== st.doc) { const ui = this.editor.lxUi; if (ui && ui.api._head) ui.api._head.focusTitle(true); }
          return done;
        },
        Delete: run(cmdDelete),
        Tab: run((s, d) => cmdIndent(s, d, false)),
        'Shift-Tab': run((s, d) => cmdIndent(s, d, true)),
        Escape: run(cmdEscape),
        'Mod-Enter': run(cmdFlip),
        ArrowUp: () => run(cmdArrow(-1, false))() || ((this.editor.lxUi && this.editor.lxUi.upToTitle()) || false),
        ArrowDown: run(cmdArrow(1, false)),
        'Shift-ArrowUp': run(cmdArrow(-1, true)),
        'Shift-ArrowDown': run(cmdArrow(1, true)),
        // Cmd+D is the browser's bookmark: the keymap takes it (and prevents the default) before it gets there.
        'Mod-d': () => { const ui = this.editor.lxUi; if (ui) ui.api.duplicate(); return true; },
        // Before Tiptap's own Cmd+A (all the text of the page at once).
        'Mod-a': run(cmdSelectAll),
        'Mod-k': () => { const ui = this.editor.lxUi; if (ui) ui.openLink(); return true; },
        // One chosen picture: Space opens it full screen, Cmd+Alt+M its caption (Notion's keys).
        ' ': () => { const m = this.editor.lxMedia, id = oneMedia(this.editor.state, 'image'); return !!(m && id && m.full(id)); },
        'Mod-Alt-m': () => {
          const m = this.editor.lxMedia, id = oneMedia(this.editor.state);
          if (!m || !id) return false;
          m.caption(id);
          return true;
        },
      };
    },
    addInputRules() {
      // Notion's ~strike~ (Tiptap's own rule is ~~strike~~, it stays too).
      return [markInputRule({ find: /(?:^|\s)(~(?!\s+~)([^~]+)~(?!\s+~))$/, type: this.editor.schema.marks.strike })];
    },
    addProseMirrorPlugins() { return [normalizePlugin(), mediaPlugin(), uiPlugin()]; },
  });
  // The «/» menu and the bar over a selection take their keys before the keys of the blocks (Enter, arrows, Esc).
  const MenuKeys = Extension.create({
    name: 'lxMenus', priority: 1100,
    addProseMirrorPlugins() { return [slashPlugin(this.editor), barPlugin(this.editor)]; },
  });

  // ── Kinds of a block: «Turn into», the «/» menu ───────────────────────────────────────────
  // One list for both menus, in Notion's order. `keys` — the words a filter finds it by, English and Russian.
  const KINDS = [
    { kind: 'paragraph', label: 'Text', glyph: 'Aa', keys: 'text plain paragraph текст абзац обычный простой' },
    { kind: 'heading1', label: 'Heading 1', glyph: 'H1', md: '#', keys: 'heading h1 title big заголовок большой 1' },
    { kind: 'heading2', label: 'Heading 2', glyph: 'H2', md: '##', keys: 'heading h2 subtitle заголовок средний 2' },
    { kind: 'heading3', label: 'Heading 3', glyph: 'H3', md: '###', keys: 'heading h3 заголовок малый 3' },
    { kind: 'heading4', label: 'Heading 4', glyph: 'H4', md: '####', keys: 'heading h4 заголовок 4' },
    { kind: 'page', label: 'Page', icon: 'page', keys: 'page subpage document страница подстраница документ' },
    { kind: 'bullet', label: 'Bulleted list', icon: 'bullet', md: '-', keys: 'bulleted list bullet unordered ul маркированный список точки пункт' },
    { kind: 'numbered', label: 'Numbered list', icon: 'numbered', md: '1.', keys: 'numbered list ordered ol нумерованный список номера цифры' },
    { kind: 'todo', label: 'To-do list', icon: 'todo', md: '[]', keys: 'todo to-do task checkbox check list задача задачи галочка галочки чекбокс дело' },
    { kind: 'toggle', label: 'Toggle list', icon: 'toggle', md: '>', keys: 'toggle list collapse details тогл переключатель раскрывающийся свернуть список' },
    { kind: 'quote', label: 'Quote', icon: 'quote', md: '"', keys: 'quote blockquote citation цитата' },
    { kind: 'callout', label: 'Callout', icon: 'callout', keys: 'callout note box highlight info выноска заметка плашка врезка' },
    { kind: 'divider', label: 'Divider', icon: 'divider', md: '---', slashOnly: true, keys: 'divider line hr separator rule разделитель линия черта' },
    // Media, in Notion's order (Image, Video, Audio, then File — Notion's Code between them Lex has not): only «/», never
    // «Turn into» (a line of text does not become a picture).
    { kind: 'image', label: 'Image', icon: 'image', slashOnly: true, keys: 'image picture photo img картинка изображение фото рисунок' },
    { kind: 'video', label: 'Video', icon: 'video', slashOnly: true, keys: 'video movie youtube vimeo видео ролик фильм' },
    { kind: 'audio', label: 'Audio', icon: 'audio', slashOnly: true, keys: 'audio sound music mp3 аудио звук музыка' },
    { kind: 'file', label: 'File', icon: 'file', slashOnly: true, keys: 'file upload attachment pdf файл вложение' },
    { kind: 'toggleHeading1', label: 'Toggle heading 1', glyph: '▸H1', keys: 'toggle heading h1 тогл заголовок 1' },
    { kind: 'toggleHeading2', label: 'Toggle heading 2', glyph: '▸H2', keys: 'toggle heading h2 тогл заголовок 2' },
    { kind: 'toggleHeading3', label: 'Toggle heading 3', glyph: '▸H3', keys: 'toggle heading h3 тогл заголовок 3' },
    { kind: 'toggleHeading4', label: 'Toggle heading 4', glyph: '▸H4', keys: 'toggle heading h4 тогл заголовок 4' },
    { kind: 'columns2', label: '2 columns', icon: 'col2', keys: 'columns column layout side колонки колонка столбцы 2 две' },
    { kind: 'columns3', label: '3 columns', icon: 'col3', keys: 'columns column layout колонки колонка столбцы 3 три' },
    { kind: 'columns4', label: '4 columns', icon: 'col4', keys: 'columns column layout колонки колонка столбцы 4 четыре' },
    { kind: 'columns5', label: '5 columns', icon: 'col5', keys: 'columns column layout колонки колонка столбцы 5 пять' },
  ];
  const KIND = Object.fromEntries(KINDS.map((k) => [k.kind, k]));

  // The kind of a block's line as a name of KINDS.
  function kindOf(c) {
    const n = c.type.name;
    if (n === 'heading') return (c.attrs.toggle ? 'toggleHeading' : 'heading') + c.attrs.level;
    return n;
  }
  // The type and the attributes of the line of a kind (null for the kinds that are not one line).
  function lineFor(kind, old, kids) {
    const m = /^(toggleHeading|heading)([1-4])$/.exec(kind);
    if (m) {
      const fold = m[1] === 'toggleHeading';
      return { type: 'heading', attrs: { level: +m[2], toggle: fold, open: fold && (old && isFold(old) ? !!old.attrs.open : !!kids) } };
    }
    switch (kind) {
      case 'paragraph': case 'bullet': case 'numbered': case 'quote': return { type: kind, attrs: {} };
      case 'todo': return { type: 'todo', attrs: { checked: old && old.type.name === 'todo' ? !!old.attrs.checked : false } };
      case 'toggle': return { type: 'toggle', attrs: { open: old && isFold(old) ? !!old.attrs.open : !!kids } };
      case 'callout': return { type: 'callout', attrs: { icon: old && old.type.name === 'callout' ? old.attrs.icon : '💡' } };
      default: return null;
    }
  }

  // The run of sibling blocks an action of a menu works on: the given ids, the chosen blocks, the block of the caret.
  function runOf(state, ids) {
    const doc = state.doc;
    if (ids && ids.length) {
      const hits = ids.map((id) => findById(doc, id)).filter(Boolean).sort((a, b) => a.pos - b.pos);
      if (!hits.length) return null;
      const r = blockRange(doc, hits[0].pos, hits[hits.length - 1].pos);
      const lo = Math.min(r.anchor, r.head), hi = Math.max(r.anchor, r.head);
      return { from: lo, to: hi + doc.nodeAt(hi).nodeSize };
    }
    return actionRange(state);
  }
  function nodesIn(doc, from, to) {
    const out = [];
    let pos = from;
    while (pos < to) { const node = doc.nodeAt(pos); out.push({ node, pos }); pos += node.nodeSize; }
    return out;
  }
  // After an action on a run: the run stays chosen (a block selection), or the caret stays where it was.
  function keepChoice(tr, before, from, newTo) {
    if (before instanceof BlockSelection || !(before instanceof TextSelection)) {
      const last = lastSiblingStart(tr.doc, from, newTo);
      if (BlockSelection.valid(tr.doc, from, last)) tr.setSelection(BlockSelection.create(tr.doc, from, last));
    }
    return tr;
  }

  // Turn the blocks of a run into a kind. Keeps each block's id, its text with its marks and its children (a page
  // takes the children with it; columns take the blocks themselves). Returns the ids that became pages.
  function turnRun(tr, from, to, kind) {
    const schema = tr.doc.type.schema;
    const before = tr.selection;
    const m = /^columns([2-5])$/.exec(kind);
    if (m) {
      const n = +m[1];
      const $f = tr.doc.resolve(from);
      if ($f.parent.type.name === 'column') return { ok: false };
      const list = nodesIn(tr.doc, from, to).map((x) => x.node);
      if (list.some((x) => x.type.name === 'columnList')) return { ok: false };
      const per = Math.ceil(list.length / n);
      const cols = [];
      for (let i = 0; i < n; i++) {
        const part = list.slice(i * per, (i + 1) * per);
        cols.push(schema.nodes.column.create({ id: newId(), width: 1 }, part.length ? part : [makeBlock(schema, 'paragraph')]));
      }
      const cl = schema.nodes.columnList.create({ id: newId() }, cols);
      tr.replaceWith(from, to, cl);
      tr.setSelection(BlockSelection.create(tr.doc, from));
      return { ok: true, pages: [] };
    }
    const pages = [];
    const runs = nodesIn(tr.doc, from, to).filter((x) => x.node.type.name === 'block').reverse();
    for (const { node, pos } of runs) {
      const c = node.child(0);
      // A picture, a video, a sound, a file or a block of a newer Lex turn into nothing (Notion has no Turn into for them).
      if (isMedia(c) || c.type.name === 'opaque') continue;
      if (kind === 'divider') {
        tr.replaceWith(pos + 1, pos + 1 + c.nodeSize, schema.nodes.divider.create());
        continue;
      }
      if (kind === 'page') {
        if (c.type.name === 'page') continue;
        const kids = node.childCount > 1 ? toBlocks({ content: node.child(1).toJSON().content }) : [];
        pages.push({ id: node.attrs.id, title: c.textContent, blocks: stripIds(kids) });
        tr.replaceWith(pos + 1, pos + node.nodeSize - 1, schema.nodes.page.create({ pageId: null, title: c.textContent, icon: '' }));
        continue;
      }
      const line = lineFor(kind, c, node.childCount > 1);
      if (!line) continue;
      const type = schema.nodes[line.type];
      if (c.isTextblock) tr.setNodeMarkup(pos + 1, type, line.attrs);
      else {
        const text = c.type.name === 'page' && c.attrs.title ? schema.text(c.attrs.title) : null;
        tr.replaceWith(pos + 1, pos + 1 + c.nodeSize, type.create(line.attrs, text));
      }
    }
    const newTo = tr.mapping.map(to, -1);
    if (before instanceof BlockSelection) keepChoice(tr, before, from, newTo);
    return { ok: true, pages };
  }
  // `from` — the id the block had here: a file still on its way follows the block to its new page (lex-doc-session.js).
  function stripIds(list) {
    return list.map((b) => ({ ...b, id: undefined, from: b.id, children: stripIds(b.children || []) }));
  }
  // A deep copy of blocks with no ids: the normalisation gives them fresh ones.
  function withoutIds(node) {
    let attrs = hasId(node) ? { ...node.attrs, id: null } : node.attrs;
    // A copy of a block whose file is on its way is an empty block: the upload fills the block it was started for.
    if (isMedia(node) && node.attrs.pending) attrs = { ...attrs, pending: null };
    if (node.isText) return node;
    const kids = [];
    node.content.forEach((k) => kids.push(withoutIds(k)));
    return node.type.create(attrs, Fragment.fromArray(kids), node.marks);
  }

  // ── Colours of a block and of a piece of text ─────────────────────────────────────────────
  const LAST_COLOR_KEY = 'lex-doc-last-color';
  function readLastColor() {
    try { const v = JSON.parse(localStorage.getItem(LAST_COLOR_KEY) || 'null'); return v && (v.text !== undefined || v.bg !== undefined) ? v : null; } catch (_) { return null; }
  }
  function writeLastColor(v) { try { localStorage.setItem(LAST_COLOR_KEY, JSON.stringify(v)); } catch (_) { /* a private window */ } }

  // ── Small drawings of the menus (16 inside a 24 box, the page's stroke) ───────────────────
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const PATHS = {
    page: 'M6 2.5h8l4.5 4.5v14.5H6zM14 2.5V7h4.5M9 12h6M9 16h6',
    bullet: 'M10 6h10M10 12h10M10 18h10M4.5 6h.01M4.5 12h.01M4.5 18h.01',
    numbered: 'M11 6h9M11 12h9M11 18h9M4 4.5l1.6-1v5.5M3.6 9h4M4 14.5c0-.8.7-1.5 1.6-1.5s1.6.6 1.6 1.4c0 1.4-3.2 2.4-3.2 4.1h3.4',
    todo: 'M4 4h16v16H4zM8 12.2l2.8 2.8L16 9.5',
    toggle: 'M9 6.5l6.5 5.5L9 17.5z',
    quote: 'M6 5v14M10.5 8h8M10.5 12h8M10.5 16h5',
    callout: 'M3.5 6.5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2zM7.5 9.5h.01M10.5 9.5h6M10.5 13.5h6',
    divider: 'M3 12h18',
    col2: 'M4 4h6.5v16H4zM13.5 4H20v16h-6.5z',
    col3: 'M3.5 4h4.5v16H3.5zM9.75 4h4.5v16h-4.5zM16 4h4.5v16H16z',
    col4: 'M3 4h3.5v16H3zM8 4h3.5v16H8zM12.5 4H16v16h-3.5zM17.5 4H21v16h-3.5z',
    col5: 'M2.5 4h3v16h-3zM6.75 4h3v16h-3zM11 4h3v16h-3zM15.25 4h3v16h-3zM19.5 4h3v16h-3z',
    turn: 'M4 8h13.5l-3.5-3.5M20 16H6.5l3.5 3.5',
    palette: 'M12 3a9 9 0 1 0 0 18c1 0 1.6-.7 1.6-1.5 0-.5-.3-.9-.3-1.3 0-.8.6-1.4 1.4-1.4H17a4 4 0 0 0 4-4C21 7.6 17 3 12 3zM7.5 11.5h.01M9.5 7.5h.01M14.5 7.5h.01M17 11h.01',
    smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 14.5s1.3 1.8 3.5 1.8 3.5-1.8 3.5-1.8M9 9.5h.01M15 9.5h.01',
    copy: 'M9 9h10v10H9zM5 15V5h10',
    trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6',
    link: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1',
    open: 'M7 17L17 7M8 7h9v9',
    unlink: 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-5.5-8M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 5.5 8M3 3l18 18',
    code: 'M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5',
    image: 'M3 5h18v14H3zM3 15l5-5 4 4 3-3 6 6',
    upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
    shuffle: 'M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5',
    video: 'M3 6h13v12H3zM16 10.5l5-3v9l-5-3',
    audio: 'M9 18V6l11-2v12M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
    file: 'M6 2.5h8l4.5 4.5v14.5H6zM14 2.5V7h4.5',
    download: 'M12 4v11M7 10.5l5 5 5-5M5 20h14',
    expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    caption: 'M4 4.5h16v11H4zM7 19.5h10',
    alignLeft: 'M4 6h16M4 10h10M4 14h16M4 18h10',
    alignCenter: 'M4 6h16M7 10h10M4 14h16M7 18h10',
    alignRight: 'M4 6h16M10 10h10M4 14h16M10 18h10',
    dots: 'M5 12h.01M12 12h.01M19 12h.01',
    alert: 'M12 3.5l9 16H3zM12 10v4M12 17h.01',
    play: 'M8 5.5v13l10.5-6.5z',
  };
  function svg(name) {
    const n = document.createElementNS(SVG_NS, 'svg');
    n.setAttribute('viewBox', '0 0 24 24'); n.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVG_NS, 'path'); p.setAttribute('d', PATHS[name]);
    n.append(p);
    return n;
  }
  // Letters drawn as a mark: «H1», «Aa», «▸1».
  // A mark of letters (Aa, H1); «▸H1» — a toggle heading: a small triangle before the letters.
  function glyph(text) {
    const n = document.createElementNS(SVG_NS, 'svg');
    n.setAttribute('viewBox', '0 0 24 24'); n.setAttribute('aria-hidden', 'true');
    const fold = text.startsWith('▸');
    if (fold) {
      text = text.slice(1);
      const tri = document.createElementNS(SVG_NS, 'path');
      tri.setAttribute('d', 'M0.5 8.5l5 3.5-5 3.5z');
      tri.setAttribute('style', 'fill: currentColor; stroke: none');
      n.append(tri);
    }
    const t = document.createElementNS(SVG_NS, 'text');
    t.setAttribute('x', fold ? '15' : '12'); t.setAttribute('y', '17'); t.setAttribute('text-anchor', 'middle');
    t.setAttribute('font-size', fold ? '12.5' : '14'); t.setAttribute('font-weight', '600');
    t.setAttribute('style', 'fill: currentColor; stroke: none; font-family: inherit');
    t.textContent = text;
    n.append(t);
    return n;
  }
  // The sample of a colour: the letter A in the colour (ink) or on the ground (wash), in a box of 20.
  function swatch(name, wash) {
    const n = document.createElementNS(SVG_NS, 'svg');
    n.setAttribute('viewBox', '0 0 24 24'); n.setAttribute('aria-hidden', 'true');
    n.setAttribute('class', 'lx-swatch');
    const r = document.createElementNS(SVG_NS, 'rect');
    r.setAttribute('x', '2.5'); r.setAttribute('y', '2.5'); r.setAttribute('width', '19'); r.setAttribute('height', '19'); r.setAttribute('rx', '5');
    r.setAttribute('style', `fill: ${wash && name ? `var(--doc-${name}-bg)` : 'transparent'}; stroke: var(--line-strong); stroke-width: 1`);
    const t = document.createElementNS(SVG_NS, 'text');
    t.setAttribute('x', '12'); t.setAttribute('y', '16.5'); t.setAttribute('text-anchor', 'middle'); t.setAttribute('font-size', '12'); t.setAttribute('font-weight', '600');
    t.setAttribute('style', `fill: ${!wash && name ? `var(--doc-${name})` : 'var(--fg)'}; stroke: none; font-family: inherit`);
    t.textContent = 'A';
    n.append(r, t);
    return n;
  }
  const kindMark = (k) => (k.glyph ? glyph(k.glyph) : svg(k.icon));

  // ── Emoji of the icon of a callout and of a page ──────────────────────────────────────────
  // A compact set; any other emoji can be typed or pasted into the field. «emoji words» per line.
  const EMOJI = `💡 idea light bulb лампа идея|📌 pin булавка|⭐ star звезда|🔥 fire огонь|✅ check done готово галочка|❗ important exclamation важно|⚠️ warning внимание|❓ question вопрос|📝 note memo заметка|📄 page document страница документ|📁 folder папка|📅 calendar date календарь|⏰ alarm clock будильник время|🎯 target goal цель|🚀 rocket launch ракета запуск|💬 chat comment чат сообщение|📣 announce megaphone объявление|🔔 bell notification колокол|🔑 key ключ|🔒 lock замок|🧠 brain мозг|💼 work briefcase работа портфель|💰 money деньги|📈 chart growth рост график|📊 chart stats статистика|🛠️ tools инструменты|⚙️ gear settings настройки|🧩 puzzle пазл|📚 books книги|🎓 study graduate учёба|✏️ pencil карандаш|🗂️ index cards карточки|🏠 home дом|❤️ heart love сердце|👍 thumbs up like лайк|👋 wave hello привет|🙏 thanks pray спасибо|😀 smile happy улыбка|😎 cool sunglasses круто|🤔 thinking думаю|😅 sweat smile|😍 love eyes|🎉 party celebrate праздник|🌱 seedling grow росток|🌟 glowing star сияние|☀️ sun солнце|🌙 moon луна|🌈 rainbow радуга|☕ coffee кофе|🍎 apple яблоко|⚡ zap energy молния|🎨 art palette искусство|🎵 music музыка|📷 camera фото|🎬 film кино|✈️ plane travel самолёт путешествие|🗺️ map карта|🧭 compass компас|🏆 trophy win кубок победа|💎 gem diamond алмаз|🔍 search лупа поиск|📎 clip скрепка|🧪 test experiment опыт|🤝 handshake deal сделка|👤 person человек|👥 people group люди|🧑‍💻 developer coder разработчик|🤖 robot bot робот|🗣️ speak говорить|👀 eyes look смотреть|🟣 purple circle фиолетовый|🔵 blue circle синий|🟢 green circle зелёный|🟡 yellow circle жёлтый|🔴 red circle красный`
    .split('|').map((l) => { const i = l.indexOf(' '); return { e: l.slice(0, i), k: l.slice(i + 1) }; });
  const isEmoji = (v) => /\p{Extended_Pictographic}/u.test(v || '') && [...(v || '').trim()].length <= 8 && !/[A-Za-zА-Яа-я0-9]/.test(v);

  // ── The «/» menu ──────────────────────────────────────────────────────────────────────────
  // Typed «/» at the start of a line or after a space opens it at the caret; the words after it filter the kinds;
  // ↑ ↓ choose, Enter or Tab takes, Esc closes, a space after a word with nothing found closes.
  const slashKey = new PluginKey('lxSlash');
  function slashMatches(q) {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return KINDS;
    return KINDS.filter((k) => {
      const hay = `${k.label} ${k.keys} ${k.md || ''}`.toLowerCase().split(/\s+/);
      return words.every((w) => hay.some((h) => h.startsWith(w)));
    });
  }
  function slashPlugin(editor) {
    return new Plugin({
      key: slashKey,
      state: {
        init: () => null,
        apply(tr, v, _old, state) {
          const m = tr.getMeta(slashKey);
          if (m && m.open != null) return { from: m.open };
          if (m && m.close) return null;
          if (!v) return v;
          const from = tr.mapping.map(v.from);
          const sel = state.selection;
          if (!(sel instanceof TextSelection) || !sel.empty || sel.from <= from) return null;
          const $f = state.doc.resolve(from);
          if (!$f.parent.isTextblock || $f.parent !== sel.$from.parent || state.doc.textBetween(from, from + 1) !== '/') return null;
          return { from };
        },
      },
      props: {
        handleTextInput(view, from, to, text) {
          if (text !== '/' || view.state.selection instanceof BlockSelection) return false;
          const $f = view.state.doc.resolve(from);
          if (!$f.parent.isTextblock) return false;
          const before = $f.parent.textBetween(0, $f.parentOffset, '\n', '\n');
          if (before && !/\s$/.test(before)) return false;
          view.dispatch(view.state.tr.insertText('/', from, to).setMeta(slashKey, { open: from }));
          return true;
        },
        handleKeyDown(view, e) {
          const st = slashKey.getState(view.state);
          const ui = editor.lxUi;
          if (!st || !ui || !ui.slash) return false;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); ui.slash.move(e.key === 'ArrowDown' ? 1 : -1); return true; }
          if ((e.key === 'Enter' || e.key === 'Tab') && !e.isComposing) {
            e.preventDefault();
            if (!ui.slash.pick()) ui.closeSlash();
            return true;
          }
          if (e.key === 'Escape') { e.preventDefault(); ui.closeSlash(); return true; }
          return false;
        },
      },
      view() {
        return {
          update(view) {
            const ui = editor.lxUi;
            if (ui) ui.paintSlash(slashKey.getState(view.state));
          },
          destroy() { const ui = editor.lxUi; if (ui) ui.paintSlash(null); },
        };
      },
    });
  }

  // ── The bar over chosen text ──────────────────────────────────────────────────────────────
  function barPlugin(editor) {
    return new Plugin({
      view(view) {
        const later = () => setTimeout(() => editor.lxUi && editor.lxUi.paintBar(), 0);
        view.dom.addEventListener('mouseup', later);
        view.dom.addEventListener('keyup', later);
        const blur = () => setTimeout(() => editor.lxUi && editor.lxUi.paintBar(), 0);
        view.dom.addEventListener('blur', blur);
        return {
          update() { if (editor.lxUi && !view.lxPressed) editor.lxUi.paintBar(); },
          destroy() {
            view.dom.removeEventListener('mouseup', later);
            view.dom.removeEventListener('keyup', later);
            view.dom.removeEventListener('blur', blur);
          },
        };
      },
    });
  }

  // ── A link under the mouse: one small button Copy link next to the pointer ──────────────────────────────────────────
  // The pointer rests on a link for LINK_HOVER_MS: a button with the copy icon stands down and right of the pointer
  // (Gennady, 05.12.2026: no address, no more than Copy — one short move reaches it); a press puts the whole address
  // on the clipboard, «Copied link to clipboard». It stays while the pointer is on the link or on it; it goes on a key,
  // a press in the text, a scroll. Not on a phone (no hover there). The link opens with Cmd+press, as before.
  const LINK_HOVER_MS = 400;
  const LINK_BTN_DX = 10, LINK_BTN_DY = 14;   // from the tip of the pointer to the button's corner
  class LinkCard {
    constructor(view, toast) {
      this.view = view; this.toast = toast;
      this.el = el('div', 'wc-menu is-bar lx-link-card'); this.el.hidden = true; this.el.setAttribute('role', 'toolbar');
      this.copyBtn = el('button', 'wc-menu-item is-tool lx-link-card-copy');
      this.copyBtn.title = 'Copy link'; this.copyBtn.setAttribute('aria-label', 'Copy link');
      this.copyBtn.append(svg('copy'));
      this.el.append(this.copyBtn);
      document.body.appendChild(this.el);
      this.link = null; this.pending = null; this.href = ''; this.showT = 0; this.hideT = 0; this.at = null;
      this.over = (e) => {
        const a = e.target.closest && e.target.closest('a[href]');
        if (!a || !this.view.dom.contains(a) || e.buttons) return;
        this.at = { x: e.clientX, y: e.clientY };
        clearTimeout(this.hideT);
        if (a === this.link && !this.el.hidden) {
          // Far along a long link from the button: it comes to the pointer again.
          const m = this.el.getBoundingClientRect();
          if (Math.hypot(m.left - e.clientX, m.top - e.clientY) > 160) this.place();
          return;
        }
        // Every move over a link counts, not only the entry: after a click or typing in the link the pointer is
        // already on it and no new mouseover comes.
        if (a === this.pending) return;
        clearTimeout(this.showT);
        this.pending = a;
        this.showT = setTimeout(() => { this.pending = null; this.show(a); }, this.el.hidden ? LINK_HOVER_MS : 0);
      };
      this.out = (e) => {
        const a = e.target.closest && e.target.closest('a[href]');
        const to = e.relatedTarget;
        if (!a || (to && (a.contains(to) || this.el.contains(to)))) return;
        this.leave();
      };
      this.close = () => { clearTimeout(this.showT); clearTimeout(this.hideT); this.el.hidden = true; this.link = null; this.pending = null; };
      this.view.dom.addEventListener('mouseover', this.over);
      this.view.dom.addEventListener('mousemove', this.over);
      this.view.dom.addEventListener('mouseout', this.out);
      this.view.dom.addEventListener('mousedown', this.close);
      document.addEventListener('keydown', this.close, true);
      window.addEventListener('scroll', this.close, true);
      window.addEventListener('blur', this.close);
      this.el.addEventListener('mouseenter', () => clearTimeout(this.hideT));
      this.el.addEventListener('mouseleave', (e) => { if (!(this.link && e.relatedTarget && this.link.contains(e.relatedTarget))) this.leave(); });
      this.copyBtn.addEventListener('mousedown', (e) => e.preventDefault());
      this.copyBtn.addEventListener('click', () => this.copy());
    }
    leave() { clearTimeout(this.showT); this.pending = null; clearTimeout(this.hideT); this.hideT = setTimeout(this.close, 250); }
    show(a) {
      if (!a.isConnected) return;
      const href = a.getAttribute('href') || '';
      if (!href) return;
      this.link = a; this.href = href;
      this.copyBtn.title = 'Copy link\n' + href;
      this.el.hidden = false;
      this.place();
    }
    // Down and right of the pointer; at the right or the bottom edge of the window — to the left or above it.
    place() {
      const p = this.at; if (!p) return;
      const m = this.el.getBoundingClientRect();
      const pad = 8;
      let left = p.x + LINK_BTN_DX, top = p.y + LINK_BTN_DY;
      if (left + m.width > window.innerWidth - pad) left = p.x - LINK_BTN_DX - m.width;
      if (top + m.height > window.innerHeight - pad) top = p.y - LINK_BTN_DY - m.height;
      this.el.style.left = Math.round(Math.max(pad, left)) + 'px'; this.el.style.top = Math.round(Math.max(pad, top)) + 'px';
    }
    async copy() {
      const h = this.href;
      let done = false;
      try { await navigator.clipboard.writeText(h); done = true; } catch (_) {
        // A page without the clipboard API (an old browser, a frame without the right): the old way.
        const t = document.createElement('textarea'); t.value = h; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;left:-9999px;top:0';
        document.body.appendChild(t); t.select();
        try { done = document.execCommand('copy'); } catch (__) { done = false; }
        t.remove();
      }
      this.close();
      this.toast(done ? 'Copied link to clipboard' : 'The link couldn’t be copied.');
    }
    destroy() {
      this.close();
      this.view.dom.removeEventListener('mouseover', this.over);
      this.view.dom.removeEventListener('mousemove', this.over);
      this.view.dom.removeEventListener('mouseout', this.out);
      this.view.dom.removeEventListener('mousedown', this.close);
      document.removeEventListener('keydown', this.close, true);
      window.removeEventListener('scroll', this.close, true);
      window.removeEventListener('blur', this.close);
      this.el.remove();
    }
  }

  // ── The menus of the editor and the head of a page ───────────────────────────────────────
  // Every menu is the menu of the page (WcUI.menu, В7.8) and the bar is WcUI.toolbar (В7.91): no menu of its own.
  class DocUI {
    constructor(editor, wrap, opts, api) {
      this.editor = editor; this.view = editor.view; this.wrap = wrap; this.opts = opts; this.api = api;
      this.ui = window.WcUI;
      if (!this.ui || !this.ui.menu) console.error('lex-doc-editor: webchat/wc-ui.js is not loaded, the menus are off');
      this.slash = null; this.bar = null; this.linkOpen = false;
      this.lastColor = readLastColor();
      editor.lxUi = this;
    }
    destroy() {
      this.closeSlash();
      if (this.bar) { this.bar.close(); this.bar = null; }
      if (this.ui && this.ui.closeMenu) this.ui.closeMenu();
      this.editor.lxUi = null;
    }
    get state() { return this.view.state; }
    blockRect(id) {
      const n = this.view.dom.querySelector(`[data-id="${CSS.escape(id)}"]`);
      return n ? (n.firstElementChild || n).getBoundingClientRect() : null;
    }

    // ── Menu of a block (the six dots) ──
    // Notion's order: Turn into, Color (Icon for a callout), Duplicate, Delete. With several blocks chosen every
    // item works on all of them.
    blockMenu(anchor) {
      if (!this.ui) return;
      const st = this.state;
      const r = runOf(st);
      if (!r) return;
      const nodes = nodesIn(st.doc, r.from, r.to);
      const ids = nodes.map((n) => n.node.attrs.id);
      const blocks = nodes.filter((n) => n.node.type.name === 'block');
      const lines = blocks.map((b) => b.node.child(0));
      const one = nodes.length === 1 && blocks.length === 1 ? lines[0] : null;
      const kinds = new Set(lines.map(kindOf));
      const head = nodes.length > 1 ? `${nodes.length} blocks` : one ? (KIND[kindOf(one)] || {}).label || 'Block' : 'Columns';
      // One picture, video, sound or file: its own menu (Replace, Download, Caption…), as in Notion.
      const m = this.editor.lxMedia;
      if (one && isMedia(one) && m) {
        this.ui.menu(anchor, m.items(ids[0]), { width: 264, label: 'Block', onClose: () => this.view.focus() });
        return;
      }
      // With one of them among the chosen blocks there is no Turn into and no Color (they have neither).
      const plain = !lines.some((c) => isMedia(c) || c.type.name === 'opaque');
      const items = [{ head }];
      if (blocks.length && plain) {
        items.push({ label: 'Turn into', svg: svg('turn'), items: () => this.kindItems(kinds.size === 1 ? [...kinds][0] : null, (k) => this.api.turnInto(k, ids), true) });
        items.push({ label: 'Color', svg: svg('palette'), items: () => this.colorItems(blocks.map((b) => b.node.attrs), (c) => this.api.setColor(c, ids)) });
      }
      if (one && one.type.name === 'callout') {
        items.push({ label: 'Icon', svg: svg('smile'), items: () => this.emojiItems(one.attrs.icon, (e) => this.api.setIcon(e, ids[0]), true) });
      }
      items.push({ separator: true });
      items.push({ label: 'Duplicate', svg: svg('copy'), kbd: '⌘D', onSelect: () => this.api.duplicate(ids) });
      items.push({ label: 'Delete', svg: svg('trash'), kbd: 'Del', danger: true, onSelect: () => this.api.remove(ids) });
      // The menu takes the focus, yet the keys of the chosen blocks still work while it is open, as in Notion:
      // Backspace and Delete take them away, Cmd+D copies them; the menu closes. A field of a submenu (the icon's)
      // keeps its own Backspace.
      const onKey = (e) => {
        const del = (e.key === 'Backspace' || e.key === 'Delete') && !e.metaKey && !e.ctrlKey && !e.altKey;
        const dup = (e.code === 'KeyD' || e.key === 'd' || e.key === 'D') && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
        if (!del && !dup) return;
        const t = document.activeElement;
        if (t && t.matches && t.matches('input, textarea')) return;
        e.preventDefault(); e.stopPropagation();
        if (ctl) ctl.close();
        if (del) this.api.remove(ids); else this.api.duplicate(ids);
      };
      const ctl = this.ui.menu(anchor, items, {
        width: 264, label: 'Block',
        onClose: () => { document.removeEventListener('keydown', onKey, true); this.view.focus(); },
      });
      document.addEventListener('keydown', onKey, true);
    }

    kindItems(current, pick, turn) {
      return KINDS.filter((k) => !(turn && k.slashOnly)).map((k) => ({
        label: k.label, svg: kindMark(k), keys: k.keys, checked: turn ? k.kind === current : undefined,
        kbd: turn ? undefined : k.md, onSelect: () => pick(k.kind),
      }));
    }

    // Text colour and background, Notion's ten each, the last used on top. `attrs` — the colours now (to check).
    colorItems(attrsList, pick) {
      const same = (key) => { const v = attrsList.map((a) => a[key] || null); return v.every((x) => x === v[0]) ? v[0] : undefined; };
      const curText = same('textColor'), curBg = same('bgColor');
      const choose = (c) => { this.lastColor = c; writeLastColor(c); pick(c); };
      const items = [];
      if (this.lastColor) {
        const lc = this.lastColor;
        const isBg = lc.bg !== undefined;
        const name = isBg ? lc.bg : lc.text;
        items.push({ head: 'Last used' });
        items.push({ label: `${name ? COLOR_NAMES[name] : 'Default'}${isBg ? ' background' : ''}`, svg: swatch(name, isBg), onSelect: () => choose(lc) });
      }
      items.push({ head: 'Text color' });
      for (const name of [null, ...COLORS]) {
        items.push({ label: name ? COLOR_NAMES[name] : 'Default', svg: swatch(name, false), checked: curText === undefined ? undefined : curText === name, keys: 'text', onSelect: () => choose({ text: name }) });
      }
      items.push({ head: 'Background color' });
      for (const name of [null, ...COLORS]) {
        items.push({ label: `${name ? COLOR_NAMES[name] : 'Default'} background`, svg: swatch(name, true), checked: curBg === undefined ? undefined : curBg === name, keys: 'background', onSelect: () => choose({ bg: name }) });
      }
      return items;
    }

    emojiItems(current, pick, removable) {
      const items = [
        { field: { placeholder: 'Filter… or type an emoji', filter: true, onEnter: (v) => {
          if (isEmoji(v)) { pick(v.trim()); return true; }
          const first = this.ui.menu && document.querySelector('#wc-menu-sub .is-cell:not([hidden]), #wc-menu .is-cell:not([hidden])');
          if (first) first.click();
          return false;
        } } },
        { grid: EMOJI.map((x) => ({ label: x.e, title: x.k.split(' ')[0], keys: x.k, onSelect: () => pick(x.e) })) },
      ];
      if (removable && current) items.push({ separator: true }, { label: 'Remove', svg: svg('trash'), onSelect: () => pick('') });
      return items;
    }

    // ── The «/» menu ──
    paintSlash(st) {
      if (!this.ui) return;
      if (!st) { if (this.slash) { const s = this.slash; this.slash = null; if (s.open) s.close(); } return; }
      const q = this.state.doc.textBetween(st.from + 1, this.state.selection.from, '\n', '\n');
      if (/^\s/.test(q) || q.length > 40) { this.closeSlash(); return; }
      const found = slashMatches(q);
      if (!found.length && /\s$/.test(q)) { this.closeSlash(); return; }
      const items = found.length
        ? [{ head: q ? 'Blocks' : 'Basic blocks' }, ...found.map((k) => ({ label: k.label, svg: kindMark(k), kbd: k.md, onSelect: () => this.takeSlash(k.kind) }))]
        : [{ head: 'No results' }];
      const key = found.map((k) => k.kind).join(',');
      if (this.slash && this.slash.open && this.slash.lxKey === key) return;
      if (this.slash && this.slash.open) { this.slash.update(items); this.slash.lxKey = key; return; }
      const c = this.view.coordsAtPos(st.from);
      const ctl = this.ui.menu({ left: c.left, top: c.top, right: c.right, bottom: c.bottom }, items, {
        focus: false, width: 300, maxHeight: 360, label: 'Blocks',
        // Closed by a press elsewhere or by a pick: the «/» state goes a moment later, so a pick (which runs right
        // after the close) still finds where the «/» stands.
        onClose: () => { if (this.slash === ctl) this.slash = null; setTimeout(() => this.dropSlash(), 0); },
      });
      this.slash = ctl;
      this.slash.lxKey = key;
    }
    dropSlash() {
      if (!this.editor.lxUi || this.view.isDestroyed || this.slash) return;
      if (slashKey.getState(this.state)) this.view.dispatch(this.state.tr.setMeta(slashKey, { close: true }));
    }
    closeSlash() {
      const s = this.slash;
      this.slash = null;
      if (s && s.open) s.close();
      this.dropSlash();
    }
    // The chosen kind: the «/word» goes; an empty line turns into it, a line with text gets a new block of it below.
    // «/Image», «/Video», «/Audio», «/File»: an empty block of that kind takes the place of an empty line (else it goes
    // under the line), is chosen, and its window (Upload | Link) opens under it — as in Notion.
    takeMedia(tr, b, kind) {
      const c = b.node.child(0);
      const nb = makeBlock(tr.doc.type.schema, kind);
      let at;
      if (c.type.name === 'paragraph' && !c.content.size && b.node.childCount === 1) { at = b.pos; tr.replaceWith(at, at + b.node.nodeSize, nb); }
      else { at = b.pos + b.node.nodeSize; tr.insert(at, nb); }
      tr.setSelection(BlockSelection.create(tr.doc, at));
      this.view.dispatch(tr.scrollIntoView());
      this.view.focus();
      const id = nb.attrs.id, m = this.editor.lxMedia;
      if (!m) return;
      requestAnimationFrame(() => { const v = m.viewOf(id); m.popover(id, v ? v.dom.querySelector('.lx-media-ph') || v.dom : null); });
    }
    takeSlash(kind) {
      const st = slashKey.getState(this.state);
      this.slash = null;
      if (!st) return;
      let tr = this.state.tr.delete(st.from, this.state.selection.from).setMeta(slashKey, { close: true });
      const b = blockAround(tr.doc.resolve(st.from));
      if (!b) { this.view.dispatch(tr); return; }
      const schema = tr.doc.type.schema;
      if (MEDIA.includes(kind)) { this.takeMedia(tr, b, kind); return; }
      const empty = b.node.child(0).content.size === 0;
      let at = b.pos;
      if (!empty) {
        at = b.pos + b.node.nodeSize;
        tr.insert(at, makeBlock(schema, 'paragraph'));
      }
      tr.setSelection(TextSelection.create(tr.doc, at + 2));
      const res = turnRun(tr, at, at + tr.doc.nodeAt(at).nodeSize, kind);
      const node = tr.doc.nodeAt(at);
      if (kind === 'divider') {
        const after = at + node.nodeSize;
        tr.insert(after, makeBlock(schema, 'paragraph'));
        tr.setSelection(TextSelection.create(tr.doc, after + 2));
      } else if (/^columns/.test(kind)) {
        if (node && node.type.name === 'columnList') tr.setSelection(TextSelection.create(tr.doc, at + 4));
      } else if (kind === 'page') {
        tr.setSelection(BlockSelection.create(tr.doc, at));
      } else if (node && node.child(0).isTextblock) {
        tr.setSelection(TextSelection.create(tr.doc, at + 2));
      }
      this.view.dispatch(tr.scrollIntoView());
      this.view.focus();
      if (res.pages) res.pages.forEach((p) => this.api._makePage(p));
    }

    // ── The bar over chosen text: B I U S code link colour, and the kind of the line ──
    paintBar() {
      if (!this.ui || !this.ui.toolbar) return;
      const st = this.state, sel = st.selection;
      const focused = this.view.hasFocus();
      const show = this.view.editable && focused && !this.linkOpen && sel instanceof TextSelection && !sel.empty
        && sel.$from.parent.isTextblock && sel.$to.parent.isTextblock && st.doc.textBetween(sel.from, sel.to).trim().length > 0;
      if (!show) {
        // A press inside the bar or its menu keeps it.
        const a = document.activeElement;
        if (this.bar && !(a && a.closest && (a.closest('#wc-toolbar') || a.closest('#wc-menu')))) { this.bar.close(); this.bar = null; }
        return;
      }
      const a = this.view.coordsAtPos(sel.from), z = this.view.coordsAtPos(sel.to);
      const rect = { left: Math.min(a.left, z.left), top: Math.min(a.top, z.top), right: Math.max(a.right, z.right), bottom: Math.max(a.bottom, z.bottom) };
      if (a.top !== z.top) rect.left = a.left;
      const has = (name) => {
        const type = st.schema.marks[name];
        let all = true;
        st.doc.nodesBetween(sel.from, sel.to, (n) => { if (n.isText && !type.isInSet(n.marks)) all = false; });
        return all;
      };
      const b = blockAround(sel.$from);
      const kind = b ? kindOf(b.node.child(0)) : 'paragraph';
      const mark = (name) => () => { this.editor.chain().focus().toggleMark(name).run(); };
      const items = [
        { label: (KIND[kind] || KIND.paragraph).label, svg: null, title: 'Turn into', onSelect: (btn) => this.ui.menu(btn, this.kindItems(kind, (k) => this.api.turnInto(k), true), { width: 264, onClose: () => this.view.focus() }) },
        { separator: true },
        { glyph: 'B', glyphStyle: 'b', title: 'Bold', kbd: '⌘B', on: has('bold'), onSelect: mark('bold') },
        { glyph: 'i', glyphStyle: 'i', title: 'Italic', kbd: '⌘I', on: has('italic'), onSelect: mark('italic') },
        { glyph: 'U', glyphStyle: 'u', title: 'Underline', kbd: '⌘U', on: has('underline'), onSelect: mark('underline') },
        { glyph: 'S', glyphStyle: 's', title: 'Strikethrough', kbd: '⌘⇧S', on: has('strike'), onSelect: mark('strike') },
        { svg: svg('code'), title: 'Code', kbd: '⌘E', on: has('code'), onSelect: mark('code') },
        { svg: svg('link'), title: 'Link', kbd: '⌘K', on: has('link'), onSelect: () => this.openLink() },
        { separator: true },
        { glyph: 'A', glyphStyle: 'b', title: 'Text color', onSelect: (btn) => this.inlineColorMenu(btn) },
      ];
      if (this.bar) { this.bar.update(items); this.bar.place(rect); } else this.bar = this.ui.toolbar(rect, items);
    }
    inlineColorMenu(btn) {
      const st = this.state, sel = st.selection;
      const now = (name) => { let v; st.doc.nodesBetween(sel.from, sel.to, (n) => { if (n.isText) { const m = st.schema.marks[name].isInSet(n.marks); const c = m ? m.attrs.color : null; v = v === undefined ? c : (v === c ? v : null); } }); return v || null; };
      const items = this.colorItems([{ textColor: now('ink'), bgColor: now('wash') }], (c) => {
        const chain = this.editor.chain().focus();
        if (c.text !== undefined) (c.text ? chain.setMark('ink', { color: c.text }) : chain.unsetMark('ink')).run();
        else (c.bg ? chain.setMark('wash', { color: c.bg }) : chain.unsetMark('wash')).run();
      });
      this.ui.menu(btn, items, { width: 240, maxHeight: Math.min(560, window.innerHeight - 16), onClose: () => this.view.focus() });
    }

    // ── A link: Cmd+K or the bar. The field takes an address; Open and Remove for a link already there ──
    openLink() {
      if (!this.ui) return;
      const st = this.state;
      let { from, to } = st.selection;
      const type = st.schema.marks.link;
      if (!(st.selection instanceof TextSelection)) return;
      let href = '';
      const $p = st.doc.resolve(from);
      const m = type.isInSet($p.marks()) || (st.doc.nodeAt(from) && type.isInSet(st.doc.nodeAt(from).marks));
      if (m) {
        href = m.attrs.href;
        if (from === to) {
          const r = T.getMarkRange($p, type, m.attrs) || T.getMarkRange(st.doc.resolve(from + 1), type, m.attrs);
          if (r) { from = r.from; to = r.to; }
        }
      }
      const a = this.view.coordsAtPos(from), z = this.view.coordsAtPos(to);
      const rect = { left: a.left, top: Math.min(a.top, z.top), right: z.right, bottom: Math.max(a.bottom, z.bottom) };
      const apply = (v) => {
        v = (v || '').trim();
        const tr = this.state.tr;
        if (!v) tr.removeMark(from, to, type);
        else {
          const url = /^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('/') || v.startsWith('#') ? v : (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? 'mailto:' + v : 'https://' + v);
          if (from === to) {
            tr.insertText(v, from);
            tr.addMark(from, from + v.length, type.create({ href: url }));
            tr.setSelection(TextSelection.create(tr.doc, from + v.length));
          } else tr.addMark(from, to, type.create({ href: url }));
        }
        this.view.dispatch(tr);
      };
      const items = [{ field: { value: href, placeholder: 'Paste link', onEnter: (v) => { apply(v); return true; } } }];
      if (href) {
        items.push({ label: 'Open link', svg: svg('open'), onSelect: () => window.open(href, '_blank', 'noopener') });
        items.push({ label: 'Remove link', svg: svg('unlink'), onSelect: () => apply('') });
      }
      this.linkOpen = true;
      if (this.bar) { this.bar.close(); this.bar = null; }
      this.ui.menu(rect, items, { width: 320, label: 'Link', onClose: () => { this.linkOpen = false; this.view.focus(); } });
    }

    upToTitle() {
      const head = this.api._head;
      if (!head) return false;
      const sel = this.state.selection;
      if (!(sel instanceof TextSelection) || !sel.empty) return false;
      let first = null;
      this.state.doc.descendants((n, p) => { if (first == null && n.isTextblock) first = p; return first == null; });
      if (first == null || sel.$from.before() !== first || !this.view.endOfTextblock('up')) return false;
      head.focusTitle(true);
      return true;
    }
  }

  // ── The head of a page: cover, icon, title (Notion's) ─────────────────────────────────────
  class PageHead {
    constructor(api, wrap, before, opts, ui) {
      this.api = api; this.opts = opts; this.ui = ui;
      this.meta = { title: '', icon: '', cover: '', ...(opts.meta || {}) };
      this.root = el('div', 'lx-head');
      this.coverEl = el('div', 'lx-cover');
      this.coverImg = document.createElement('img'); this.coverImg.alt = ''; this.coverImg.draggable = false;
      this.coverBar = el('div', 'lx-cover-bar');
      this.coverBar.append(this.btn('Change cover', null, (b) => this.coverMenu(b)), this.btn('Remove', null, () => this.set({ cover: '' })));
      this.coverEl.append(this.coverImg, this.coverBar);
      this.inner = el('div', 'lx-head-inner');
      this.iconBtn = el('button', 'lx-head-icon'); this.iconBtn.setAttribute('aria-label', 'Change icon');
      this.iconBtn.addEventListener('click', () => this.iconMenu(this.iconBtn));
      this.actions = el('div', 'lx-head-actions');
      // As in Notion: a press puts a random emoji at once; a press on it changes it.
      this.addIcon = this.btn('Add icon', 'smile', () => this.set({ icon: EMOJI[Math.floor(Math.random() * EMOJI.length)].e }));
      this.addCover = this.btn('Add cover', 'image', (b) => this.coverMenu(b));
      this.actions.append(this.addIcon, this.addCover);
      this.title = el('div', 'lx-title');
      this.title.setAttribute('contenteditable', 'plaintext-only');
      this.title.setAttribute('role', 'textbox');
      this.title.setAttribute('aria-label', 'Title');
      this.title.dataset.placeholder = 'Untitled';
      this.title.spellcheck = true;
      this.title.addEventListener('input', () => {
        const t = this.title.textContent.replace(/\n/g, ' ');
        if (!t && this.title.firstChild) this.title.replaceChildren();
        this.meta.title = t;
        this.emit();
      });
      this.title.addEventListener('keydown', (e) => {
        if (e.isComposing) return;
        if (e.key === 'Enter' || (e.key === 'ArrowDown' && this.caretAtEnd())) { e.preventDefault(); this.api._focusStart(); }
      });
      this.title.addEventListener('paste', (e) => {
        e.preventDefault();
        const t = (e.clipboardData.getData('text/plain') || '').replace(/\s*\n\s*/g, ' ');
        document.execCommand('insertText', false, t);
      });
      this.inner.append(this.iconBtn, this.actions, this.title);
      this.root.append(this.coverEl, this.inner);
      wrap.insertBefore(this.root, before);
      this.paint();
    }
    btn(label, icon, on) {
      const b = el('button', 'lx-head-btn');
      const face = el('span', 'lx-head-btn-face');
      if (icon) face.append(svg(icon));
      face.append(document.createTextNode(label));
      b.append(face);
      b.addEventListener('click', () => on(b));
      return b;
    }
    caretAtEnd() {
      const s = window.getSelection();
      return !s.rangeCount || (s.isCollapsed && s.focusOffset === (s.focusNode.textContent || '').length);
    }
    focusTitle(end) {
      this.title.focus();
      const r = document.createRange(); r.selectNodeContents(this.title); r.collapse(!end);
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    }
    paint() {
      const m = this.meta;
      if (this.title.textContent !== m.title) this.title.textContent = m.title || '';
      this.root.classList.toggle('has-cover', !!m.cover);
      this.root.classList.toggle('has-icon', !!m.icon);
      this.coverEl.hidden = !m.cover;
      if (m.cover && this.coverImg.getAttribute('src') !== m.cover) this.coverImg.src = m.cover;
      this.iconBtn.hidden = !m.icon;
      this.iconBtn.textContent = m.icon || '';
      this.addIcon.hidden = !!m.icon;
      this.addCover.hidden = !!m.cover;
    }
    set(patch, quiet) {
      Object.assign(this.meta, patch);
      this.paint();
      if (!quiet) this.emit();
    }
    emit() { if (this.opts.onMetaChange) this.opts.onMetaChange({ ...this.meta }); }
    setEditable(on) {
      this.title.setAttribute('contenteditable', on ? 'plaintext-only' : 'false');
      this.root.classList.toggle('is-readonly', !on);
    }
    iconMenu(anchor) {
      if (!this.ui.ui) return;
      this.ui.ui.menu(anchor, this.ui.emojiItems(this.meta.icon, (e) => this.set({ icon: e }), true), { width: 420, label: 'Icon' });
    }
    coverMenu(anchor) {
      if (!this.ui.ui) return;
      const items = [
        { field: { placeholder: 'Paste an image link', onEnter: (v) => { v = v.trim(); if (/^(https?:|data:image\/|blob:|\/)/i.test(v)) this.set({ cover: v }); return true; } } },
        { label: 'Upload file', svg: svg('upload'), onSelect: () => this.pickFile() },
      ];
      if (this.meta.cover) items.push({ separator: true }, { label: 'Remove', svg: svg('trash'), onSelect: () => this.set({ cover: '' }) });
      this.ui.ui.menu(anchor, items, { width: 320, label: 'Cover' });
    }
    pickFile() {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/*';
      input.addEventListener('change', async () => {
        const f = input.files && input.files[0];
        if (!f) return;
        try {
          const url = this.opts.onUploadCover ? await this.opts.onUploadCover(f) : URL.createObjectURL(f);
          if (url) this.set({ cover: String(url) });
        } catch (err) { console.error('lex-doc-editor: cover upload', err); }
      });
      this.lastInput = input;
      input.click();
    }
  }

  // ── Blocks tree ↔ editor JSON ─────────────────────────────────────────────────────────────
  function toBlocks(json) {
    const one = (n) => {
      if (n.type === 'columnList') {
        return { id: n.attrs.id, type: 'column_list', props: {}, content: [], children: (n.content || []).map((c) => ({
          id: c.attrs.id, type: 'column', props: { width: c.attrs.width }, content: [], children: (c.content || []).map(one),
        })) };
      }
      const [c, kids] = n.content;
      const children = kids ? kids.content.map(one) : [];
      // A row of a kind this editor does not know goes back as it came.
      if (c.type === 'opaque') {
        const raw = (c.attrs && c.attrs.raw) || {};
        return { id: n.attrs.id, type: raw.type, props: raw.props === undefined ? {} : raw.props, content: raw.content === undefined ? [] : raw.content, children };
      }
      // A media block keeps no colours and no text (the guard of the base, docs/spec/22-documents.md «Картинки и файлы»).
      if (MEDIA.includes(c.type)) return { id: n.attrs.id, type: c.type, props: savedProps(c.attrs || {}), content: [], children };
      const props = { ...(c.attrs || {}) };
      if (n.attrs.textColor) props.textColor = n.attrs.textColor;
      if (n.attrs.bgColor) props.bgColor = n.attrs.bgColor;
      return { id: n.attrs.id, type: c.type, props, content: c.content || [], children };
    };
    return (json.content || []).map(one);
  }
  // Inline text from outside (agents, older writers) is cut to this schema: a node or mark the editor does not know
  // would make Tiptap drop the whole doc and show an empty page. textStyle {color, backgroundColor} — the colour mark
  // of older writers — becomes ink / wash; any other unknown mark is dropped alone, the text stays.
  const INLINE_MARKS = ['bold', 'italic', 'underline', 'strike', 'code', 'link', 'ink', 'wash'];
  function cleanInline(content) {
    const out = [];
    for (const n of Array.isArray(content) ? content : []) {
      if (!n || (n.type !== 'text' && n.type !== 'hardBreak')) continue;
      if (n.type === 'hardBreak') { out.push({ type: 'hardBreak' }); continue; }
      if (typeof n.text !== 'string' || n.text === '') continue;
      const marks = [];
      for (const m of Array.isArray(n.marks) ? n.marks : []) {
        if (!m) continue;
        if (m.type === 'textStyle') {
          const a = m.attrs || {};
          if (COLORS.includes(a.color)) marks.push({ type: 'ink', attrs: { color: a.color } });
          if (COLORS.includes(a.backgroundColor)) marks.push({ type: 'wash', attrs: { color: a.backgroundColor } });
        } else if (INLINE_MARKS.includes(m.type)) {
          if ((m.type === 'ink' || m.type === 'wash') && !COLORS.includes(m.attrs && m.attrs.color)) continue;
          marks.push(m);
        }
      }
      out.push(marks.length ? { type: 'text', text: n.text, marks } : { type: 'text', text: n.text });
    }
    return out;
  }
  function fromBlocks(blocks) {
    const one = (b) => {
      if (b.type === 'column_list') {
        return { type: 'columnList', attrs: { id: b.id || null }, content: (b.children || []).map((c) => ({
          type: 'column', attrs: { id: c.id || null, width: (c.props && c.props.width) || 1 }, content: (c.children || []).map(one),
        })) };
      }
      const kids = () => (b.children && b.children.length ? [{ type: 'blockChildren', content: b.children.map(one) }] : []);
      // A kind written by a newer client or an agent: kept whole, not turned into text (saving that back would lose it).
      if (b.type && !CONTENT_TYPES.includes(b.type)) {
        // Its props and content exactly as they came (a null, content that is not a list): the row goes back the same.
        const raw = { type: b.type, props: b.props === undefined ? {} : b.props, content: b.content === undefined ? [] : b.content };
        return { type: 'block', attrs: { id: b.id || null, textColor: null, bgColor: null }, content: [{ type: 'opaque', attrs: { raw } }, ...kids()] };
      }
      const { textColor = null, bgColor = null, ...rest } = b.props || {};
      const type = b.type || 'paragraph';
      if (MEDIA.includes(type)) {
        const attrs = {};
        for (const k of MEDIA_ATTRS) if (rest[k] != null) attrs[k] = rest[k];
        const extra = extraOf(rest);
        if (extra) attrs.extra = extra;
        return { type: 'block', attrs: { id: b.id || null, textColor: null, bgColor: null }, content: [{ type, attrs }, ...kids()] };
      }
      const inline = cleanInline(b.content);
      const content = [{ type, attrs: rest, content: inline.length ? inline : undefined }];
      if (b.children && b.children.length) content.push({ type: 'blockChildren', content: b.children.map(one) });
      return { type: 'block', attrs: { id: b.id || null, textColor, bgColor }, content };
    };
    const list = (blocks && blocks.length ? blocks : [{ type: 'paragraph' }]).map(one);
    return { type: 'doc', content: list };
  }
  function toRows(blocks, pageId) {
    const rows = [];
    const walk = (list, parent) => list.forEach((b, i) => {
      rows.push({ id: b.id, page_id: pageId, parent_id: parent, position: i, type: b.type, props: b.props, content: b.content });
      walk(b.children || [], b.id);
    });
    walk(blocks, null);
    return rows;
  }
  function fromRows(rows) {
    const kids = new Map();
    rows.forEach((r) => { const k = r.parent_id || ''; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(r); });
    const build = (k) => (kids.get(k) || []).sort((a, b) => a.position - b.position)
      .map((r) => ({ id: r.id, type: r.type, props: r.props || {}, content: r.content || [], children: build(r.id) }));
    return build('');
  }

  // ── Pointer layer: gutter, drag and drop, block selection with the mouse, column resize ────
  const ICON_PLUS = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>';
  const ICON_GRIP = '<svg viewBox="0 0 10 16" width="10" height="16" aria-hidden="true">' +
    [3, 8, 13].map((y) => `<circle cx="2.5" cy="${y}" r="1.4" fill="currentColor"/><circle cx="7.5" cy="${y}" r="1.4" fill="currentColor"/>`).join('') + '</svg>';

  const items = (el) => Array.from(el.children).filter((c) => c.classList.contains('lx-block') || c.classList.contains('lx-columns'));
  const shown = (el) => !!el && el.getClientRects().length > 0;
  const rowOf = (blockEl) => blockEl.firstElementChild;
  const FILE_DRAG = ['dragenter', 'dragover', 'dragleave', 'drop'];
  const kidsOf = (blockEl) => { const k = blockEl.children[1]; return k && k.classList.contains('lx-children') ? k : null; };
  const typeOf = (blockEl) => (blockEl.classList.contains('lx-columns') ? 'columnList' : rowOf(blockEl).dataset.type);
  // The blocks of a callout's card (its lx-children).
  const isCardKids = (el) => !!el.parentElement && !!el.parentElement.firstElementChild && el.parentElement.firstElementChild.dataset.type === 'callout';
  // The callout whose card holds this block right inside it, or null.
  const cardOf = (blockEl) => {
    const kids = blockEl.parentElement;
    return kids && kids.classList.contains('lx-children') && isCardKids(kids) ? kids.parentElement : null;
  };
  // What a block's handle stands left of: a callout's card for the callout and for the blocks right inside it (as in
  // Notion), else the block's own line. A drag from the handle starts there, so a column at the side begins only
  // further left (SIDE_LEFT).
  const handleBase = (blockEl) => (rowOf(blockEl).dataset.type === 'callout' ? blockEl : cardOf(blockEl) || rowOf(blockEl));
  const opensInside = (blockEl) => {
    if (!blockEl.classList.contains('lx-block')) return false;
    const r = rowOf(blockEl);
    return r.dataset.type === 'callout' || r.dataset.open === 'true';
  };

  class PointerLayer {
    constructor(editor, wrap, opts, hooks) {
      this.editor = editor; this.view = editor.view; this.wrap = wrap; this.opts = opts; this.hooks = hooks || {};
      // A phone (opts.touch): no hover — the handle follows the caret; the toolbar of the host does the rest.
      this.touch = !!opts.touch;
      // Where a press starts a selection band: the editor, or a larger area the page names
      // (in Notion the whole page around the text).
      this.area = opts.selectionArea || wrap;
      this.hoverEl = null; this.drag = null; this.band = null; this.resize = null;
      this.gutter = el('div', 'lx-gutter');
      // Each button is a zone of 44 in height (ios/Lex/STANDARD.md В5) around a face of 24 (Notion's): «+» is 44 wide
      // too, reaching into the margin; the handle is 26 — it stands right at the text, a wider zone would cover it.
      this.plus = el('button', 'lx-gutter-btn lx-plus'); this.plus.innerHTML = `<span class="lx-gutter-face">${ICON_PLUS}</span>`;
      this.plus.title = 'Click to add below\nAlt-click to add above'; this.plus.setAttribute('aria-label', 'Add block');
      this.grip = el('button', 'lx-gutter-btn lx-grip'); this.grip.innerHTML = `<span class="lx-gutter-face">${ICON_GRIP}</span>`;
      this.grip.title = 'Drag to move\nClick to open menu'; this.grip.setAttribute('aria-label', 'Drag block');
      this.plus.tabIndex = -1; this.grip.tabIndex = -1;
      this.gutter.append(this.plus, this.grip);
      this.line = el('div', 'lx-drop-line');
      this.bandEl = el('div', 'lx-band');
      this.resizer = el('div', 'lx-col-resizer');
      wrap.append(this.gutter, this.line, this.bandEl, this.resizer);

      this.onMove = this.onMove.bind(this);
      this.onLeave = () => { if (!this.drag && !this.band && !this.resize) { this.hideGutter(); this.resizer.classList.remove('is-on'); } };
      this.onDown = this.onDown.bind(this);
      this.onKey = () => { if (!this.drag) this.hideGutter(); };
      // A press this layer took (band, Shift+click) must not reach ProseMirror as a mousedown.
      this.onMouseDown = (e) => { if (this.eatMouse) { this.eatMouse = false; e.preventDefault(); e.stopPropagation(); } };
      wrap.addEventListener('pointermove', this.onMove);
      wrap.addEventListener('pointerleave', this.onLeave);
      this.area.addEventListener('pointerdown', this.onDown, true);
      this.area.addEventListener('mousedown', this.onMouseDown, true);
      this.view.dom.addEventListener('keydown', this.onKey);
      for (const b of [this.plus, this.grip]) b.addEventListener('mousedown', (e) => e.preventDefault());
      this.plus.addEventListener('click', (e) => this.addBlock(e.altKey));
      this.grip.addEventListener('pointerdown', (e) => this.gripDown(e));
      this.resizer.addEventListener('pointerdown', (e) => this.resizeDown(e));
      // Files dragged in from the disk (not a block by its handle): they go where the drop line stands.
      this.onFileDrag = this.onFileDrag.bind(this);
      for (const t of FILE_DRAG) this.area.addEventListener(t, this.onFileDrag, true);
      if (this.touch) {
        this.followCaret = this.followCaret.bind(this);
        editor.on('selectionUpdate', this.followCaret);
        editor.on('focus', this.followCaret);
        editor.on('update', this.followCaret);
      }
    }
    // Touch: the handle at the block that holds the caret; none while blocks are chosen or nothing is focused.
    followCaret() {
      if (this.drag) return;
      const st = this.view.state;
      if (!this.view.hasFocus() || st.selection instanceof BlockSelection) { this.hideGutter(); return; }
      const b = blockAround(st.selection.$from);
      const dom = b && this.view.nodeDOM(b.pos);
      if (dom && dom.classList && dom.classList.contains('lx-block')) this.showGutter(dom); else this.hideGutter();
    }
    destroy() {
      if (this.touch) {
        this.editor.off('selectionUpdate', this.followCaret);
        this.editor.off('focus', this.followCaret);
        this.editor.off('update', this.followCaret);
      }
      this.wrap.removeEventListener('pointermove', this.onMove);
      this.wrap.removeEventListener('pointerleave', this.onLeave);
      this.area.removeEventListener('pointerdown', this.onDown, true);
      this.area.removeEventListener('mousedown', this.onMouseDown, true);
      this.view.dom.removeEventListener('keydown', this.onKey);
      for (const t of FILE_DRAG) this.area.removeEventListener(t, this.onFileDrag, true);
      this.fileDragEnd();
      [this.gutter, this.line, this.bandEl, this.resizer].forEach((n) => n.remove());
    }
    local(r) {
      const w = this.wrap.getBoundingClientRect();
      return { left: r.left - w.left, top: r.top - w.top, width: r.width, height: r.height, right: r.right - w.left, bottom: r.bottom - w.top };
    }

    // The deepest block whose own line is at this point (the gutter counts as part of the line).
    blockAt(x, y) {
      let best = null;
      for (const b of this.view.dom.querySelectorAll('.lx-block')) {
        if (!shown(b)) continue;
        const r = rowOf(b).getBoundingClientRect();
        const bottom = Math.max(r.bottom, b.getBoundingClientRect().bottom);
        if (y >= r.top && y <= (opensInside(b) && !kidsOf(b) ? bottom : r.bottom) && x >= r.left - GUTTER - 6 && x <= r.right) best = b;
      }
      return this.calloutAt(x, y) || best;
    }

    // A callout is one block with its first line, as in Notion: over that line (and the padding above it, and the
    // margin left of the card) the handle is the callout's — also when its own empty line folded away (lx-hollow)
    // and its first block stands there by the icon. Its other blocks keep their own handles.
    // The bottom of a callout's first line (its own line, or its first block's when the own line folded); null for
    // any other block.
    calloutLine(b) {
      const row = rowOf(b);
      if (row.dataset.type !== 'callout') return null;
      let bottom = row.getBoundingClientRect().bottom;
      if (row.classList.contains('lx-hollow')) {
        const kids = kidsOf(b);
        const first = kids && kids.firstElementChild;
        if (first) bottom = first.classList.contains('lx-block') ? rowOf(first).getBoundingClientRect().bottom : first.getBoundingClientRect().top + 24;
      }
      return bottom;
    }

    calloutAt(x, y) {
      let hit = null;
      for (const b of this.view.dom.querySelectorAll('.lx-block')) {
        const row = rowOf(b);
        if (row.dataset.type !== 'callout' || !shown(b)) continue;
        const box = b.getBoundingClientRect();
        const lineBottom = this.calloutLine(b);
        if (y >= box.top && y <= lineBottom && x >= box.left - GUTTER - 6 && x <= box.right) hit = b;
      }
      return hit;
    }

    onMove(e) {
      if (this.drag || this.band || this.resize) return;
      // A finger has no hover: on a phone the gutter stands at the block of the caret (followCaret).
      if (this.touch && e.pointerType !== 'mouse') return;
      // The gap between columns belongs to the resize handle, even under a block's gutter.
      if (this.hoverResize(e.clientX, e.clientY)) { this.hideGutter(); return; }
      if (e.target.closest && e.target.closest('.lx-gutter')) return;
      const b = this.blockAt(e.clientX, e.clientY);
      if (b) this.showGutter(b); else this.hideGutter();
    }
    showGutter(b) {
      this.hoverEl = b;
      this.gutter.classList.toggle('is-touch', !!this.touch);
      const row = rowOf(b);
      const text = row.querySelector('.lx-text') || row;
      const cs = getComputedStyle(text);
      const lh = parseFloat(cs.lineHeight) || 24;
      // A callout's handle stands left of its card, as in Notion, not over its icon; so do the handles of the blocks
      // right inside it (the card's padding is too narrow for them).
      const r = this.local(handleBase(b).getBoundingClientRect());
      const tr = this.local(text.getBoundingClientRect());
      const top = tr.top + (lh - 24) / 2 - (GUTTER_ZONE_H - 24) / 2;
      // Touch: only the handle stands, right at the text («+» is the toolbar's over the keyboard).
      const x = this.touch ? r.left - GRIP_ZONE_W : r.left - GUTTER - (GUTTER_ZONE_W - 24);
      this.gutter.style.transform = `translate(${Math.round(x)}px, ${Math.round(top)}px)`;
      this.gutter.classList.add('is-on');
    }
    hideGutter() { this.gutter.classList.remove('is-on'); this.hoverEl = null; }

    // «+»: a new line below (Option: above) with the «/» menu open in it, as in Notion; an empty line of text takes
    // the menu itself.
    addBlock(above) {
      const b = this.hoverEl; if (!b) return;
      const hit = findById(this.view.state.doc, b.dataset.id); if (!hit) return;
      const c0 = hit.node.child(0);
      if (c0.type.name === 'paragraph' && c0.content.size === 0 && hit.node.childCount === 1) {
        this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, hit.pos + 2)));
        this.view.focus();
        if (this.hooks.slashHere) this.hooks.slashHere();
        return;
      }
      const nb = makeBlock(this.view.state.schema, 'paragraph');
      const at = above ? hit.pos : hit.pos + hit.node.nodeSize;
      const tr = this.view.state.tr.insert(at, nb);
      tr.setSelection(TextSelection.create(tr.doc, at + 2));
      this.view.dispatch(tr.scrollIntoView());
      this.view.focus();
      if (this.hooks.slashHere) this.hooks.slashHere();
      if (this.opts.onAddBlock) this.opts.onAddBlock(nb.attrs.id);
    }

    // ── Drag by the handle ──
    gripDown(e) {
      if (e.button !== 0 || !this.hoverEl) return;
      e.preventDefault(); e.stopPropagation();
      const blockEl = this.hoverEl;
      const start = { x: e.clientX, y: e.clientY };
      const move = (ev) => {
        if (!this.drag && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_START) return;
        if (!this.drag) this.startDrag(blockEl, start);
        this.dragMove(ev.clientX, ev.clientY);
      };
      const up = (ev) => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('keydown', esc, true);
        if (this.drag) this.endDrag(ev.clientX, ev.clientY, false);
        else this.clickGrip(blockEl, ev.shiftKey);
      };
      const esc = (ev) => { if (ev.key === 'Escape' && this.drag) { ev.preventDefault(); ev.stopPropagation(); this.endDrag(0, 0, true); up(ev); } };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('keydown', esc, true);
    }

    clickGrip(blockEl, shift) {
      const st = this.view.state;
      const hit = findById(st.doc, blockEl.dataset.id); if (!hit) return;
      let sel;
      if (shift && st.selection instanceof BlockSelection) {
        const r = blockRange(st.doc, st.selection.anchor, hit.pos); sel = BlockSelection.create(st.doc, r.anchor, r.head);
      } else if (shift) {
        const cur = blockAround(st.selection.$from);
        const r = blockRange(st.doc, cur ? cur.pos : hit.pos, hit.pos); sel = BlockSelection.create(st.doc, r.anchor, r.head);
      } else if (st.selection instanceof BlockSelection && st.selection.nodes.some((n) => n.pos === hit.pos)) {
        sel = st.selection; // the handle of a chosen block: the menu is for all the chosen ones
      } else sel = BlockSelection.create(st.doc, hit.pos);
      if (!sel.eq(st.selection)) this.view.dispatch(st.tr.setSelection(sel));
      this.view.focus();
      if (!shift && this.hooks.grip) this.hooks.grip(blockEl.dataset.id, this.grip.getBoundingClientRect());
      else if (!shift && this.opts.onBlockMenu) this.opts.onBlockMenu(blockEl.dataset.id, this.grip.getBoundingClientRect());
    }

    startDrag(blockEl, start) {
      const st = this.view.state;
      const hit = findById(st.doc, blockEl.dataset.id);
      let sources;
      const sel = st.selection;
      if (sel instanceof BlockSelection && sel.nodes.some((n) => n.pos === hit.pos)) sources = sel.nodes;
      else sources = [hit];
      // Caret inside a single dragged block comes back to the same place after the drop.
      let caret = null;
      if (sources.length === 1 && sel instanceof TextSelection && sel.from > hit.pos && sel.to < hit.pos + hit.node.nodeSize) {
        caret = { anchor: sel.anchor - hit.pos, head: sel.head - hit.pos };
      }
      const ids = sources.map((s) => s.node.attrs.id);
      const els = ids.map((id) => this.view.dom.querySelector(`[data-id="${CSS.escape(id)}"]`)).filter(Boolean);
      const first = els[0].getBoundingClientRect();
      const ghost = el('div', 'lx-ghost');
      ghost.style.width = first.width + 'px';
      els.forEach((n) => { const c = n.cloneNode(true); c.classList.remove('lx-selected'); ghost.appendChild(c); });
      document.body.appendChild(ghost);
      this.drag = { ids, els, sources, caret, ghost, off: { x: start.x - first.left, y: start.y - first.top }, target: null, x: start.x, y: start.y };
      this.hideGutter();
      document.documentElement.classList.add('lx-grabbing');
      this.view.dispatch(st.tr.setMeta(uiKey, { dragIds: ids }));
      this.scroller = scrollParent(this.wrap);
      const tick = () => { if (!this.drag) return; this.autoScroll(); this.drag.raf = requestAnimationFrame(tick); };
      this.drag.raf = requestAnimationFrame(tick);
    }

    dragMove(x, y) {
      const d = this.drag; d.x = x; d.y = y;
      d.ghost.style.transform = `translate3d(${Math.round(x - d.off.x)}px, ${Math.round(y - d.off.y)}px, 0)`;
      d.target = this.locate(x, y);
      this.paintLine(d.target);
    }

    autoScroll() {
      const d = this.drag; if (!d) return;
      if (edgeScroll(this.scroller, d.y, d)) this.dragMove(d.x, d.y);
    }

    endDrag(x, y, cancel) {
      const d = this.drag;
      // The target is found while the drag is still known (its sources are banned as targets).
      const target = cancel ? null : this.locate(x, y);
      this.drag = null;
      cancelAnimationFrame(d.raf);
      d.ghost.remove();
      this.line.classList.remove('is-on');
      document.documentElement.classList.remove('lx-grabbing');
      const st = this.view.state;
      let tr = null;
      try { tr = target ? this.dropTransaction(st, d, target) : null; } catch (err) { console.error('lex-doc-editor: drop', err); }
      if (!tr) tr = st.tr;
      tr.setMeta(uiKey, { dragIds: null });
      this.view.dispatch(tr);
      this.view.focus();
    }

    // Where a drop at (x, y) goes. Walks containers top-down: the doc, then into a column or the
    // children of a block, choosing by y; then the zone of the target line decides.
    locate(x, y) {
      const d = this.drag;
      const banned = (n) => d && d.els.some((s) => s === n || s.contains(n));
      let container = this.view.dom;
      for (let guard = 0; guard < 64; guard++) {
        const list = items(container).filter(shown);
        if (!list.length) return null;
        let idx = list.findIndex((n) => y <= n.getBoundingClientRect().bottom);
        if (idx === -1) return this.lift(list[list.length - 1], 'after', container, x, y, banned);
        const item = list[idx];
        const rect = item.getBoundingClientRect();
        if (y < rect.top) return this.finish(item, 'before', container, banned);
        if (item.classList.contains('lx-columns')) {
          if (banned(item)) return null;
          // As in Notion, a row of columns is also one block: at its top and bottom edge (rows of columns touch, so
          // this band is the only place between two of them) the line goes over the whole width — before or after
          // the row, outside its columns.
          if (y - rect.top < ROW_EDGE) return this.finish(item, 'before', container, banned);
          if (rect.bottom - y < ROW_EDGE) return this.finish(item, 'after', container, banned);
          const cols = Array.from(item.children).filter((c) => c.classList.contains('lx-column'));
          // Side by side the column is chosen by x; stacked on a narrow page (one under another) — by y.
          const stacked = this.narrow();
          let best = cols[0], dist = Infinity;
          for (const c of cols) {
            const r = c.getBoundingClientRect();
            const dd = stacked ? (y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0)
              : (x < r.left ? r.left - x : x > r.right ? x - r.right : 0);
            if (dd < dist) { dist = dd; best = c; }
          }
          if (!items(best).length) return null;
          container = best; continue;
        }
        if (banned(item)) return null;
        // A callout's first line is the callout itself (as its handle, calloutAt): over the upper half of that line
        // the block goes before the callout, at its sides — into a column next to the callout, not inside it. Left
        // of the card stand the handles of the callout and of its blocks: a block taken there moves up and down, a
        // column on the left begins only further left, as for any line — or over the icon of the first line.
        const line = this.calloutLine(item);
        if (line) {
          if (this.sideOk(item, container)) {
            if (x < rect.left - SIDE_LEFT || (y <= line && x >= rect.left && x < rect.left + CALLOUT_SIDE)) return this.finish(item, 'left', container, banned);
            const edge = Math.max(24, Math.min(SIDE_RIGHT_MAX, rect.width * 0.25));
            if (x > rect.right - edge) return this.finish(item, 'right', container, banned);
          }
          if (y < (rect.top + line) / 2) return this.finish(item, 'before', container, banned);
        }
        const row = rowOf(item).getBoundingClientRect();
        const kids = kidsOf(item);
        if (y > row.bottom && kids && shown(kids)) {
          if (y >= kids.getBoundingClientRect().top) { container = kids; continue; }
          return this.finish(item, 'inside', container, banned);
        }
        // Side zones: a column next to this block (left: further left than where its handle stands).
        if (this.sideOk(item, container)) {
          if (x < handleBase(item).getBoundingClientRect().left - SIDE_LEFT) return this.finish(item, 'left', container, banned);
          const edge = Math.max(24, Math.min(SIDE_RIGHT_MAX, row.width * 0.25));
          if (x > row.right - edge) return this.finish(item, 'right', container, banned);
        }
        if (y < row.top + row.height / 2) return this.finish(item, 'before', container, banned);
        return this.lift(item, opensInside(item) ? 'inside' : 'after', container, x, y, banned);
      }
      return null;
    }
    // After the last child, a pointer left of the children's edge means «after the parent». Not out of a callout's
    // card: its blocks' handles stand left of it, so the pointer is there anyway; below the card is after it.
    lift(item, kind, container, x, y, banned) {
      while (kind === 'after' && container.classList.contains('lx-children') && !isCardKids(container) && items(container).filter(shown).pop() === item) {
        const cr = container.getBoundingClientRect();
        if (x >= cr.left - 4) break;
        item = container.parentElement;
        container = item.parentElement;
      }
      void y;
      return this.finish(item, kind, container, banned);
    }
    // A narrow page stacks columns: no side zones there (a finger at the right edge would make columns by chance).
    narrow() { return this.wrap.classList.contains('is-narrow'); }
    sideOk(item, container) {
      const d = this.drag;
      if (!d || this.narrow() || d.sources.some((s) => s.node.type.name === 'columnList')) return false;
      if (container.classList.contains('lx-column')) {
        const list = container.parentElement;
        const cols = Array.from(list.children).filter((c) => c.classList.contains('lx-column'));
        const emptied = cols.filter((c) => items(c).every((n) => d.els.includes(n))).length;
        return cols.length - emptied < MAX_COLUMNS;
      }
      return true;
    }
    finish(item, kind, container, banned) {
      if (!item || banned(item)) return null;
      const d = this.drag;
      const movesList = d && d.sources.some((s) => s.node.type.name === 'columnList');
      if (movesList && container.classList.contains('lx-column') && kind !== 'left' && kind !== 'right') return null;
      if (kind === 'inside' && !opensInside(item)) kind = 'after';
      const inColumn = container.classList.contains('lx-column');
      return { el: item, id: item.dataset.id, kind, container, column: inColumn ? container : null };
    }

    paintLine(t) {
      const line = this.line;
      if (!t) { line.classList.remove('is-on'); return; }
      const r = this.local(t.el.getBoundingClientRect());
      const card = t.kind !== 'inside' && t.el.classList.contains('lx-block') && rowOf(t.el).dataset.type === 'callout';
      const row = t.el.classList.contains('lx-block') && !card ? this.local(rowOf(t.el).getBoundingClientRect()) : r;
      let left, top, width, height;
      if (t.kind === 'left' || t.kind === 'right') {
        if (t.column) {
          // A new column next to this one: the line stands in the middle of the gap.
          const c = this.local(t.column.getBoundingClientRect());
          const list = this.local(t.column.parentElement.getBoundingClientRect());
          left = (t.kind === 'left' ? c.left - COLUMN_GAP / 2 : c.right + COLUMN_GAP / 2) - 2;
          top = list.top; height = list.height;
        } else {
          left = t.kind === 'left' ? row.left - 10 : row.right + 2;
          top = r.top; height = r.height;
        }
        width = 4;
        line.classList.add('is-v');
      } else {
        line.classList.remove('is-v');
        let y;
        if (t.kind === 'inside') {
          y = row.bottom + 2;
          const kids = kidsOf(t.el);
          left = kids ? this.local(kids.getBoundingClientRect()).left : row.left + (rowOf(t.el).dataset.type === 'callout' ? 32 : 24);
          width = row.right - left;
        } else {
          const sib = t.kind === 'before' ? prevShown(t.el) : nextShown(t.el);
          const sr = sib ? this.local(sib.getBoundingClientRect()) : null;
          if (t.kind === 'before') y = sr ? (sr.bottom + r.top) / 2 : r.top;
          else y = sr ? (r.bottom + sr.top) / 2 : r.bottom;
          left = row.left; width = row.right - row.left;
        }
        top = y - 2; height = 4;
      }
      line.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
      line.style.width = Math.round(width) + 'px';
      line.style.height = Math.round(height) + 'px';
      line.classList.add('is-on');
    }

    // One transaction: take the sources out, find the target again by id, put them in.
    dropTransaction(state, d, t) {
      const sources = d.sources.map((s) => findById(state.doc, s.node.attrs.id)).filter(Boolean).sort((a, b) => a.pos - b.pos);
      if (!sources.length) return null;
      const target = findById(state.doc, t.id);
      if (!target) return null;
      // A drop that changes nothing (right before or after itself) is not a step.
      if (t.kind === 'before' || t.kind === 'after') {
        const at = t.kind === 'before' ? target.pos : target.pos + target.node.nodeSize;
        const lo = sources[0].pos, last = sources[sources.length - 1];
        const contiguous = sources.every((s, i) => i === 0 || s.pos === sources[i - 1].pos + sources[i - 1].node.nodeSize);
        if (contiguous && (at === lo || at === last.pos + last.node.nodeSize)) return null;
      }
      const tr = state.tr;
      for (const s of [...sources].reverse()) {
        const from = tr.mapping.map(s.pos, 1), to = tr.mapping.map(s.pos + s.node.nodeSize, -1);
        deleteRange(tr, from, to);
      }
      const nodes = Fragment.fromArray(sources.map((s) => s.node));
      const first = placeNodes(tr, nodes, t);
      if (first == null) return null;
      const lastStart = first + nodes.size - nodes.lastChild.nodeSize;
      if (d.caret && sources.length === 1) {
        tr.setSelection(TextSelection.create(tr.doc, first + d.caret.anchor, first + d.caret.head));
      } else {
        tr.setSelection(BlockSelection.create(tr.doc, first, lastStart));
      }
      return tr;
    }

    // ── Files from the disk: the drop line as for a block, a picture under them is replaced, an empty line is taken ──
    onFileDrag(e) {
      const dt = e.dataTransfer;
      if (this.drag || !dt || !Array.from(dt.types || []).includes('Files')) return;
      const m = this.editor.lxMedia;
      // Never the browser's own drop (it would open the file instead of the page), nor the page's under the editor.
      e.preventDefault(); e.stopPropagation();
      if (!m || !this.view.editable || !m.canUpload()) { dt.dropEffect = 'none'; return; }
      if (e.type === 'dragleave') {
        if (!e.relatedTarget || !this.area.contains(e.relatedTarget)) this.fileDragEnd();
        return;
      }
      const where = this.fileWhere(e.clientX, e.clientY, e.target);
      if (e.type === 'drop') {
        this.fileDragEnd();
        const files = Array.from(dt.files || []);
        if (files.length) m.dropFiles(files, where);
        return;
      }
      dt.dropEffect = 'copy';
      const hi = where.replaceId ? this.view.dom.querySelector(`.lx-block[data-id="${where.replaceId}"] > .lx-media`) : null;
      if (hi !== this.fileHi) {
        if (this.fileHi) this.fileHi.classList.remove('is-drop');
        if (hi) hi.classList.add('is-drop');
        this.fileHi = hi;
      }
      this.paintLine(hi ? null : where.t || null);
    }
    fileDragEnd() {
      if (this.fileHi) this.fileHi.classList.remove('is-drop');
      this.fileHi = null;
      this.line.classList.remove('is-on');
    }
    // Where files dropped at (x, y) go: { replaceId } a picture, { replace: id, t } an empty line, { t } the drop
    // line's place (as `locate` finds it for a block with no sources), {} the end of the page.
    fileWhere(x, y, target) {
      const box = target && target.closest ? target.closest('.lx-media[data-type="image"]') : null;
      if (box && this.view.dom.contains(box) && box.dataset.state === 'ready') {
        const b = box.closest('.lx-block');
        if (b) return { replaceId: b.dataset.id };
      }
      const saved = this.drag;
      this.drag = { els: [], sources: [], ids: [] };
      let t = null;
      try { t = this.locate(x, y); } finally { this.drag = saved; }
      if (!t) return {};
      if ((t.kind === 'before' || t.kind === 'after') && t.el.classList.contains('lx-block')) {
        const r = rowOf(t.el).getBoundingClientRect();
        const h = y >= r.top && y <= r.bottom && findById(this.view.state.doc, t.id);
        const c = h && h.node.child(0);
        if (c && c.type.name === 'paragraph' && !c.content.size && h.node.childCount === 1) return { replace: t.id, t };
      }
      return { t };
    }

    // ── Choosing blocks with the mouse from the margin; Shift+click ──
    onDown(e) {
      if (e.button !== 0 || this.drag) return;
      const t = e.target;
      if (t.closest('.lx-gutter') || t.closest('.lx-col-resizer')) return;
      if (!this.view.dom.contains(t) && t.closest('button, a, input, textarea, select, [contenteditable]')) return;
      const vr = this.view.dom.getBoundingClientRect();
      if (e.clientY < vr.top || e.clientY > vr.bottom) return;
      const st = this.view.state;
      // A press on a page block opens the page (Shift+press chooses it, as any block).
      const pageRow = t.closest('.lx-c[data-type="page"]');
      if (pageRow && this.view.dom.contains(pageRow) && !e.shiftKey) {
        e.preventDefault(); e.stopPropagation(); this.eatMouse = true;
        if (this.hooks.openPage) this.hooks.openPage(pageRow.parentElement.dataset.id);
        return;
      }
      const inText = t.closest('.lx-text') || t.closest('.lx-mark');
      // Shift+click on a block while blocks are chosen: extend the choice.
      if (e.shiftKey && st.selection instanceof BlockSelection) {
        const b = this.blockAt(e.clientX, e.clientY) || (inText && t.closest('.lx-block'));
        const hit = b && findById(st.doc, b.dataset.id);
        if (hit) {
          e.preventDefault(); e.stopPropagation(); this.eatMouse = true;
          const r = blockRange(st.doc, st.selection.anchor, hit.pos);
          this.view.dispatch(st.tr.setSelection(BlockSelection.create(st.doc, r.anchor, r.head)));
          this.view.focus();
          return;
        }
      }
      // A press on a picture, a video's frame, a sound's or a file's card (not on what works inside it): the block is
      // chosen, as in Notion; with Shift the choice grows to it.
      const mediaEl = t.closest('.lx-media');
      if (mediaEl && this.view.dom.contains(mediaEl) && !t.closest('.lx-media-live')) {
        const b = mediaEl.closest('.lx-block');
        const hit = b && findById(st.doc, b.dataset.id);
        if (hit) {
          e.preventDefault(); e.stopPropagation(); this.eatMouse = true;
          const anchor = e.shiftKey && st.selection instanceof BlockSelection ? blockRange(st.doc, st.selection.anchor, hit.pos) : null;
          this.view.dispatch(st.tr.setSelection(anchor ? BlockSelection.create(st.doc, anchor.anchor, anchor.head) : BlockSelection.create(st.doc, hit.pos)));
          this.view.focus();
          return;
        }
      }
      // A click on «Empty toggle» under an open toggle: its first child.
      const blockEl = t.classList && t.classList.contains('lx-block') ? t : null;
      if (blockEl && rowOf(blockEl).dataset.open === 'true' && !kidsOf(blockEl) && e.clientY > rowOf(blockEl).getBoundingClientRect().bottom) {
        const hit = findById(st.doc, blockEl.dataset.id);
        if (hit) {
          e.preventDefault(); e.stopPropagation(); this.eatMouse = true;
          const at = hit.pos + 1 + hit.node.child(0).nodeSize;
          const tr = st.tr.insert(at, st.schema.nodes.blockChildren.create(null, makeBlock(st.schema, 'paragraph')));
          tr.setSelection(TextSelection.create(tr.doc, at + 3));
          this.view.dispatch(tr); this.view.focus();
          return;
        }
      }
      if (inText) { if (!this.touch && (!e.pointerType || e.pointerType === 'mouse')) this.textScroll(e); return; }
      // A finger in the margin scrolls the page: no band (blocks are chosen with the handle's menu).
      if (e.pointerType && e.pointerType !== 'mouse') return;
      // Press in the margin or on the frame of a block: a selection band. Its start is kept in the content's
      // coordinates, so the band stays on its block while the page scrolls under it.
      e.preventDefault(); this.eatMouse = true;
      document.documentElement.classList.add('lx-banding');
      const x0 = e.clientX, y0 = e.clientY;
      const sc = scrollParent(this.wrap);
      const top0 = sc.scrollTop;
      const p = { x: x0, y: y0, y0, t: 0 };
      let moved = false, raf = 0;
      const paint = () => {
        const ay = y0 - (sc.scrollTop - top0);
        const a = this.local({ left: Math.min(x0, p.x), top: Math.min(ay, p.y), right: Math.max(x0, p.x), bottom: Math.max(ay, p.y), width: Math.abs(p.x - x0), height: Math.abs(p.y - ay) });
        Object.assign(this.bandEl.style, { transform: `translate(${a.left}px, ${a.top}px)`, width: a.width + 'px', height: a.height + 'px' });
        this.bandEl.classList.add('is-on');
        this.bandSelect(x0, ay, p.x, p.y);
      };
      const tick = () => { if (!this.band) return; if (edgeScroll(sc, p.y, p)) paint(); raf = requestAnimationFrame(tick); };
      const move = (ev) => {
        p.x = ev.clientX; p.y = ev.clientY;
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_START) return;
        if (!moved) { moved = true; this.band = true; this.hideGutter(); raf = requestAnimationFrame(tick); }
        paint();
      };
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        cancelAnimationFrame(raf);
        this.band = null; this.eatMouse = false;
        this.bandEl.classList.remove('is-on');
        document.documentElement.classList.remove('lx-banding');
        if (!moved) {
          // A plain click in the margin: the caret goes to the nearest line.
          const b = this.nearestBlock(x0, y0);
          const hit = b && findById(this.view.state.doc, b.dataset.id);
          if (hit) {
            const c = hit.node.child(0);
            const leftSide = x0 < rowOf(b).getBoundingClientRect().left;
            const st2 = this.view.state;
            if (!c.isTextblock) this.view.dispatch(st2.tr.setSelection(BlockSelection.create(st2.doc, hit.pos)));
            else {
              const pos = leftSide ? hit.pos + 2 : hit.pos + 1 + c.nodeSize - 1;
              this.view.dispatch(st2.tr.setSelection(TextSelection.create(st2.doc, pos)));
            }
          }
        }
        this.view.focus();
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    }
    // Text chosen with the mouse is the browser's own selection, and the browser scrolls only while the pointer is
    // out of the scroller, and soon stops. Here, as in Notion, the page moves every frame while the button is held near
    // an edge, and the head of the selection follows the line under the pointer.
    textScroll(e) {
      const sc = scrollParent(this.wrap);
      const p = { x: e.clientX, y: e.clientY, y0: e.clientY, t: 0 };
      let moved = false, raf = 0;
      const tick = () => { if (moved && edgeScroll(sc, p.y, p)) this.followText(sc, p); raf = requestAnimationFrame(tick); };
      const move = (ev) => { p.x = ev.clientX; p.y = ev.clientY; if (!moved && Math.hypot(p.x - e.clientX, p.y - e.clientY) >= DRAG_START) moved = true; };
      const stop = () => {
        cancelAnimationFrame(raf);
        document.removeEventListener('pointermove', move);
        for (const n of ['pointerup', 'pointercancel', 'dragstart']) document.removeEventListener(n, stop, true);
        window.removeEventListener('blur', stop);
      };
      document.addEventListener('pointermove', move);
      for (const n of ['pointerup', 'pointercancel', 'dragstart']) document.addEventListener(n, stop, true);
      window.addEventListener('blur', stop);
      raf = requestAnimationFrame(tick);
    }
    followText(sc, p) {
      const sel = this.view.state.selection;
      if (!(sel instanceof TextSelection)) return;
      const whole = sc === document.scrollingElement || sc === document.body;
      const r = whole ? { top: 0, bottom: window.innerHeight } : sc.getBoundingClientRect();
      const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, window.innerHeight);
      const vr = this.view.dom.getBoundingClientRect();
      const x = Math.min(Math.max(p.x, vr.left + 1), vr.right - 1);
      // The nearest line of text inside the window, toward the pointer (a bar over the top of the scroller is skipped).
      const up = p.y < p.y0, y0 = Math.min(Math.max(p.y, top + 2), bottom - 2);
      let at = null;
      for (let i = 0; i < 24 && !at; i++) {
        const y = up ? y0 + i * 8 : y0 - i * 8;
        const hit = this.view.posAtCoords({ left: x, top: y });
        if (hit && hit.inside >= 0 || hit && this.view.state.doc.resolve(hit.pos).parent.isTextblock) at = hit;
      }
      if (!at || at.pos === sel.head) return;
      try { this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, sel.anchor, at.pos))); } catch (_) { /* a position between blocks */ }
    }
    nearestBlock(x, y) {
      let best = null, dist = Infinity;
      for (const b of this.view.dom.querySelectorAll('.lx-block')) {
        if (!shown(b)) continue;
        const r = rowOf(b).getBoundingClientRect();
        const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
        const dx = x < r.left - GUTTER ? r.left - GUTTER - x : x > r.right ? x - r.right : 0;
        const dd = dy * 4 + dx;
        if (dd <= dist) { dist = dd; best = b; }
      }
      return best;
    }
    bandSelect(x0, y0, x1, y1) {
      const top = Math.min(y0, y1), bottom = Math.max(y0, y1), left = Math.min(x0, x1), right = Math.max(x0, x1);
      const hits = [];
      for (const b of this.view.dom.querySelectorAll('.lx-block')) {
        if (!shown(b)) continue;
        const r = rowOf(b).getBoundingClientRect();
        if (r.bottom >= top && r.top <= bottom && r.right >= left - GUTTER && r.left <= right + 2000) hits.push(b);
      }
      const st = this.view.state;
      if (!hits.length) return;
      const a = findById(st.doc, hits[0].dataset.id), z = findById(st.doc, hits[hits.length - 1].dataset.id);
      if (!a || !z) return;
      const r = blockRange(st.doc, a.pos, z.pos);
      const lo = Math.min(r.anchor, r.head), hi = Math.max(r.anchor, r.head);
      const anchor = y1 >= y0 ? lo : hi, head = y1 >= y0 ? hi : lo;
      const sel = BlockSelection.create(st.doc, anchor, head);
      if (!sel.eq(st.selection)) this.view.dispatch(st.tr.setSelection(sel));
    }

    // ── Column widths: drag the gap between two columns ──
    hoverResize(x, y) {
      // Stacked columns (a narrow page) have no gap between them to drag.
      const lists = this.narrow() ? [] : this.view.dom.querySelectorAll('.lx-columns');
      for (const list of lists) {
        const lr = list.getBoundingClientRect();
        if (y < lr.top || y > lr.bottom) continue;
        const cols = Array.from(list.children).filter((c) => c.classList.contains('lx-column'));
        for (let i = 0; i < cols.length - 1; i++) {
          const a = cols[i].getBoundingClientRect(), b = cols[i + 1].getBoundingClientRect();
          const mid = (a.right + b.left) / 2;
          if (Math.abs(x - mid) <= 8) {
            const g = this.local({ left: (a.right + b.left) / 2, top: lr.top, right: 0, bottom: lr.bottom, width: 0, height: lr.height });
            this.resizer.style.transform = `translate(${Math.round(g.left - 8)}px, ${Math.round(g.top)}px)`;
            this.resizer.style.height = Math.round(lr.height) + 'px';
            this.resizer.classList.add('is-on');
            this.resizeAt = { list, i };
            return true;
          }
        }
      }
      this.resizer.classList.remove('is-on');
      this.resizeAt = null;
      return false;
    }
    resizeDown(e) {
      if (!this.resizeAt || e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const { list, i } = this.resizeAt;
      const cols = Array.from(list.children).filter((c) => c.classList.contains('lx-column'));
      const A = cols[i], B = cols[i + 1];
      const wa = parseFloat(A.style.flexGrow) || 1, wb = parseFloat(B.style.flexGrow) || 1;
      const pa = A.getBoundingClientRect().width, pb = B.getBoundingClientRect().width;
      const x0 = e.clientX;
      const MIN = 48;
      this.resize = { A, B, wa, wb };
      this.resizer.classList.add('is-active');
      document.documentElement.classList.add('lx-col-resizing');
      const move = (ev) => {
        const na = Math.max(MIN, Math.min(pa + pb - MIN, pa + ev.clientX - x0));
        const sum = wa + wb;
        this.resize.na = Math.round(sum * na / (pa + pb) * 1000) / 1000;
        this.resize.nb = Math.round((sum - this.resize.na) * 1000) / 1000;
        A.style.flexGrow = String(this.resize.na);
        B.style.flexGrow = String(this.resize.nb);
        this.hoverResize(ev.clientX, ev.clientY);
        this.resizer.classList.add('is-on');
      };
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        this.resizer.classList.remove('is-active');
        document.documentElement.classList.remove('lx-col-resizing');
        const r = this.resize; this.resize = null;
        if (r.na == null) return;
        const st = this.view.state;
        const ha = findById(st.doc, A.dataset.id), hb = findById(st.doc, B.dataset.id);
        if (!ha || !hb) return;
        const tr = st.tr.setNodeMarkup(ha.pos, null, { ...ha.node.attrs, width: r.na })
          .setNodeMarkup(hb.pos, null, { ...hb.node.attrs, width: r.nb });
        this.view.dispatch(tr);
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    }
  }

  function el(tag, cls) { const n = document.createElement(tag); n.className = cls; if (tag === 'button') n.type = 'button'; return n; }
  function prevShown(n) { let p = n.previousElementSibling; while (p && !shown(p)) p = p.previousElementSibling; return p; }
  function nextShown(n) { let p = n.nextElementSibling; while (p && !shown(p)) p = p.nextElementSibling; return p; }
  function scrollParent(n) {
    for (let p = n.parentElement; p; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY;
      if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p;
    }
    return document.scrollingElement;
  }
  // One frame of edge scrolling of `s` for a pointer at height y; `st` keeps the time of the last frame (st.t).
  // True when the page moved. The zone is the part of the scroller seen in the window.
  function edgeScroll(s, y, st) {
    const now = performance.now(), dt = st.t ? Math.min(now - st.t, 50) : 16; st.t = now;
    if (!s) return false;
    const doc = s === document.scrollingElement || s === document.body;
    const r = doc ? { top: 0, bottom: window.innerHeight } : s.getBoundingClientRect();
    const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, window.innerHeight);
    const zone = Math.min(SCROLL_EDGE, (bottom - top) / 4);
    let depth = 0;
    if (y < top + zone) depth = -(top + zone - y);
    else if (y > bottom - zone) depth = y - (bottom - zone);
    // A press near an edge scrolls only toward where the pointer went from the press (st.y0), never back.
    if (depth && st.y0 != null && Math.sign(depth) !== Math.sign(y - st.y0)) depth = 0;
    if (!depth) { st.rest = 0; return false; }
    const f = Math.abs(depth) / zone;    // 0..1 in the zone, more past the edge
    const speed = f <= 1 ? SCROLL_SLOW + (SCROLL_FAST - SCROLL_SLOW) * f : Math.min(SCROLL_TOP, SCROLL_FAST + (f - 1) * SCROLL_FAST);
    const want = Math.sign(depth) * speed * dt / 1000 + (st.rest || 0);
    const step = Math.trunc(want); st.rest = want - step;
    if (!step) return false;
    const before = s.scrollTop;
    s.scrollTop = before + step;
    return s.scrollTop !== before;
  }

  // ── Media: images, video, audio and files, as Notion has them (docs/spec/22-documents.md, «Картинки и файлы») ────────
  // The way of a file (BlockNote's handleFileInsertion): its block goes in at once — a picture shows its own blob, the
  // block says `pending` — and is chosen; the file goes up (opts.upload, with its share); the path is written into the
  // block found again by its id, a transaction that is no step of the undo. The blob, the share and an error stay in
  // the side map by block id (Media.side), never in the doc, so nothing of them is saved.
  const MB = 1024 * 1024;
  // What attach-upload takes per kind (supabase/functions/attach-upload): a picture 10 MB, a sound 25 MB, any file 50 MB.
  const UP_MAX = { image: 10 * MB, audio: 25 * MB, file: 50 * MB };
  const UP_IMAGE = /^image\/(jpeg|png|webp|gif)$/;
  const UP_AUDIO = /^audio\/(wav|wave|x-wav|webm|mp4|mpeg)$/;
  const HEIC_RE = /^image\/hei[cf](-sequence)?$/;
  // Pictures a browser draws. Never svg: it is kept as plain bytes and is a file (OWASP: a file is not run).
  const DRAWN = /^image\/(jpeg|png|webp|gif|avif|bmp|apng|x-icon|vnd\.microsoft\.icon)$/;
  const BY_EXT = {
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
    heic: 'image/heic', heif: 'image/heif', svg: 'image/svg+xml', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime',
    webm: 'video/webm', ogv: 'video/ogg', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', oga: 'audio/ogg',
    flac: 'audio/flac', aac: 'audio/aac', pdf: 'application/pdf',
  };
  const extOf = (name) => { const m = /\.([a-z0-9]{1,8})$/i.exec(name || ''); return m ? m[1].toLowerCase() : ''; };
  const mimeOf = (f) => String((f && f.type) || BY_EXT[extOf(f && f.name)] || '').toLowerCase();
  const NOT_SUPPORTED = 'Sorry, that file type is not supported.';
  const SAFE_SRC = /^(https?:|blob:|data:image\/)/i;
  // What a file becomes: { block (the kind of its block), kind (of attach-upload), mime } — or { refuse: words }.
  function mediaPlan(file) {
    if (!file) return { refuse: NOT_SUPPORTED };
    if (!file.size) return { refuse: 'This file is empty.' };
    if (file.size > UP_MAX.file) return { refuse: 'This file is larger than 50 MB. Lex takes files up to 50 MB.' };
    const mime = mimeOf(file);
    // HEIC (an iPhone's photo): the page turns it into a JPEG before the upload (its upload, webchat/wc-history.js).
    if (HEIC_RE.test(mime) || /^hei[cf]$/.test(extOf(file.name))) return { block: 'image', kind: 'image', mime: 'image/heic', heic: true };
    if (UP_IMAGE.test(mime)) return { block: 'image', kind: file.size <= UP_MAX.image ? 'image' : 'file', mime };
    if (DRAWN.test(mime)) return { block: 'image', kind: 'file', mime };
    if (/^video\//.test(mime)) return { block: 'video', kind: 'file', mime };
    if (/^audio\//.test(mime)) return { block: 'audio', kind: UP_AUDIO.test(mime) && file.size <= UP_MAX.audio ? 'audio' : 'file', mime };
    return { block: 'file', kind: 'file', mime: mime || 'application/octet-stream' };
  }
  // A picture inside pasted HTML (data:) → a file to upload.
  function dataFile(src) {
    const m = /^data:([^;,]+);base64,(.*)$/is.exec(src || '');
    if (!m) return null;
    try {
      const bin = atob(m[2]);
      const u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      const ext = (m[1].split('/')[1] || 'png').replace('jpeg', 'jpg');
      return new File([u], `image.${ext}`, { type: m[1].toLowerCase() });
    } catch (_) { return null; }
  }
  // The natural size of a picture or a video, read from the file while it goes up.
  function sizeOf(file, kind) {
    return new Promise((done) => {
      const url = URL.createObjectURL(file);
      const end = (v) => { clearTimeout(t); URL.revokeObjectURL(url); done(v); };
      const t = setTimeout(() => end(null), 10000);
      if (kind === 'video') {
        const v = document.createElement('video');
        v.preload = 'metadata'; v.muted = true;
        v.onloadedmetadata = () => end(v.videoWidth ? { w: v.videoWidth, h: v.videoHeight } : null);
        v.onerror = () => end(null);
        v.src = url;
      } else {
        const i = new Image();
        i.onload = () => end(i.naturalWidth ? { w: i.naturalWidth, h: i.naturalHeight } : null);
        i.onerror = () => end(null);
        i.src = url;
      }
    });
  }
  const fmtSize = (n) => {
    n = Number(n) || 0;
    if (n < 1024) return `${n} B`;
    if (n < MB) return `${Math.round(n / 1024)} KiB`;
    return `${(n / MB).toFixed(n < 10 * MB ? 1 : 0)} MiB`;
  };
  const MEDIA_NAME = { image: 'Image', video: 'Video', audio: 'Audio', file: 'File' };
  // Notion's words of an empty block and of its window (Upload / Link). The picker's types name the extensions too:
  // Safari on the iPhone greys out an .m4a under "audio/*" alone in Files.
  const MEDIA_WORDS = {
    image: { ph: 'Add an image', choose: 'Upload file', field: 'Paste the image link…', button: 'Embed image', note: 'Works with any image from the web', accept: 'image/*,.heic,.heif', width: 540 },
    video: { ph: 'Embed or upload a video', choose: 'Choose a video', field: 'Paste the video link…', button: 'Embed video', note: 'Works with YouTube, Vimeo, and more', accept: 'video/*,.mp4,.mov,.m4v,.webm', width: 300 },
    audio: { ph: 'Add an audio file', choose: 'Choose a file', field: 'https://…', button: 'Embed audio', note: 'Works with .MP3s, .WAVs, and .OGGs', accept: 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.flac', width: 300 },
    file: { ph: 'Upload or embed a file', choose: 'Choose a file', field: 'Paste a file link…', button: 'Embed link', note: 'Works with links of PDFs, Google Drive, Google Maps, CodePen…', accept: '', width: 300 },
  };
  // A video of a site (not a file): a card that opens it outside — the Mac app stops frames of other sites
  // (macos/electron/navigation.js), so no surface plays them inside the page.
  const VIDEO_SITE = /^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com|vimeo\.com|player\.vimeo\.com)\//i;
  const hostOf = (u) => { try { return new URL(u).host.replace(/^www\./, ''); } catch (_) { return ''; } };
  const nameOfLink = (u) => {
    try { const p = new URL(u).pathname.split('/').filter(Boolean).pop(); return p ? decodeURIComponent(p) : hostOf(u); } catch (_) { return u; }
  };
  // A file of this page (an object URL) is saved under its name; a link opens in a new tab (the Mac app: the system's
  // browser), as LexMessage's openAddress does.
  function saveAddress(url, name) {
    const a = document.createElement('a');
    a.href = url;
    a.rel = 'noopener noreferrer';
    if (/^blob:/.test(url)) a.download = name || 'file'; else a.target = '_blank';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // The side map and the acts of the media of one editor.
  class Media {
    constructor(editor, opts, api) {
      this.editor = editor; this.view = editor.view; this.opts = opts; this.api = api;
      // block id → { file, blob, blobUrl, busy, progress, error, heic, was, look, path }: was — the path and link of a
      // block whose file is being replaced (it keeps them until the new file is up), look — the new file's name and
      // size shown meanwhile, path — the file the blob is of, once it is up.
      this.side = new Map();
      this.done = new Map();   // block id → the props of its finished upload (a block undone meanwhile gets them back)
      this.queue = new Map();  // block id → { file, plan }: pictures of a paste (data:) to send up
      this.urls = new Map();   // path → Promise of a URL to show
      this.made = new Set();   // the object URLs of those: let go with the editor
      this.lastInput = null;
      this.dead = false;
      editor.lxMedia = this;
      this.view.lxMedia = this;
      this.paintAll();
    }
    views() { return this.editor.lxMediaViews || new Set(); }
    // The editor goes (another page, the tile closed). An upload on its way goes on: its end is told to the session
    // (opts.uploaded), which saves the file into the page wherever the block is then.
    destroy() {
      this.dead = true;
      // The object URLs are let go a little later: a picture of this editor that is still loading (a page left at once)
      // would fail on an address revoked under it.
      const gone = [...this.made];
      for (const s of this.side.values()) if (s.blobUrl) { gone.push(s.blobUrl); s.blobUrl = null; }
      this.made.clear();
      setTimeout(() => { for (const u of gone) URL.revokeObjectURL(u); }, 5000);
      this.urls.clear();
      // Only a menu of this editor that is still open: a menu of another place opened since is left alone.
      for (const m of [this.lastPopover, this.lastMenu]) if (m && m.open) m.close();
      this.editor.lxMedia = null;
      this.view.lxMedia = null;
    }
    // The side of a block goes, with the object URL of its blob.
    dropSide(id) {
      const s = this.side.get(id);
      if (s && s.blobUrl) URL.revokeObjectURL(s.blobUrl);
      this.side.delete(id);
    }
    // The share of an upload of a block that goes on outside this editor (it started in an editor of this page that
    // went): a number 0…1, or null.
    elsewhere(id) {
      const fn = this.opts.uploading;
      const x = typeof fn === 'function' && id ? fn(id) : null;
      return typeof x === 'number' ? x : null;
    }
    progressOf(id) {
      const s = this.side.get(id);
      if (s && s.busy) return s.progress || 0;
      return this.elsewhere(id) || 0;
    }
    tellProgress(id, x) { for (const v of this.views()) if (v.id() === id) v.progress(x); }
    // The end of an upload that went on outside this editor: the block takes its file if it still waits for it.
    finish(id, patch) {
      const h = this.hit(id);
      if (!h || this.dead || !h.node.attrs.pending || h.node.attrs.path || h.node.attrs.url) return false;
      this.done.set(id, patch);
      return this.setProps(id, patch, false);
    }
    paintAll() { for (const v of this.views()) v.render(); }
    paint(id) { for (const v of this.views()) if (v.id() === id) v.render(); }
    viewOf(id) { for (const v of this.views()) if (v.id() === id) return v; return null; }
    canUpload() { return typeof this.opts.upload === 'function'; }
    opensFiles() { return typeof this.opts.open === 'function'; }
    viewer() { return this.opts.viewer || (window.LexMessage && window.LexMessage.viewer) || null; }
    toast(text) {
      if (this.opts.toast) { this.opts.toast(text); return; }
      if (window.WcUI && window.WcUI.toast && document.getElementById('wc-toast')) { window.WcUI.toast(text); return; }
      console.warn('lex-doc-editor:', text);
    }
    hit(id) {
      const h = id && findById(this.view.state.doc, id);
      return h && isMedia(h.node.child(0)) ? { pos: h.pos, block: h.node, node: h.node.child(0), kind: h.node.child(0).type.name } : null;
    }
    // Props of a media block by id; history false — no step of the undo.
    setProps(id, patch, history = true) {
      const h = this.hit(id);
      if (!h) return false;
      const tr = this.view.state.tr.setNodeMarkup(h.pos + 1, null, { ...h.node.attrs, ...patch });
      if (!history) tr.setMeta('addToHistory', false);
      this.view.dispatch(tr);
      return true;
    }
    // A file of the account → a URL to show (one ask per path).
    url(path) {
      if (!path) return Promise.resolve(null);
      if (!this.urls.has(path)) {
        const fn = this.opts.resolve;
        const p = Promise.resolve(fn ? fn(path) : null).catch(() => null).then((u) => {
          if (!u) { this.urls.delete(path); return null; }
          if (/^blob:/i.test(u)) { if (this.dead) { URL.revokeObjectURL(u); return null; } this.made.add(u); }
          return u;
        });
        this.urls.set(path, p);
      }
      return this.urls.get(path);
    }
    // What a block shows: the blob of its upload here (no second fetch) — while it goes up, or when the block holds
    // the file it went up as (not after an undo of the replace) —, else its link, else its file.
    src(id, a) {
      const s = id && this.side.get(id);
      if (s && s.blob && !this.dead && (s.busy || (a.pending && !a.path) || (s.path && s.path === a.path))) {
        if (!s.blobUrl) s.blobUrl = URL.createObjectURL(s.blob);
        return Promise.resolve(s.blobUrl);
      }
      // A link written by someone else (an agent, the server, a paste) is shown only when it is a picture's own kind of
      // address: never `javascript:` and the like.
      if (a.url) return Promise.resolve(SAFE_SRC.test(a.url) ? a.url : null);
      return this.url(a.path);
    }

    // Where files go from the caret (a paste): an empty line takes them in its place, else they go after its block.
    caretPlace(state) {
      const sel = state.selection;
      if (sel instanceof BlockSelection) return { at: sel.to };
      const b = blockAround(sel.$from);
      if (!b) return { at: state.doc.content.size };
      const c = b.node.child(0);
      if (c.type.name === 'paragraph' && !c.content.size && b.node.childCount === 1) return { replace: b.pos };
      return { at: b.pos + b.node.nodeSize };
    }
    // Files → blocks in their order at a place ({ at } | { replace: pos } | { target } of the drop line); they are
    // chosen, then each goes up. False when nothing went in.
    insertFiles(list, where) {
      if (!this.view.editable) return false;
      const plans = [];
      let refused = null;
      for (const f of list) {
        const p = mediaPlan(f);
        if (p.refuse) refused = refused || p.refuse; else plans.push({ file: f, ...p });
      }
      if (refused) this.toast(refused);
      if (!plans.length) return false;
      const schema = this.view.state.schema;
      const nodes = plans.map((p) => {
        const b = makeBlock(schema, p.block, { name: p.file.name || null, size: p.file.size, mime: p.mime || null, pending: true });
        p.id = b.attrs.id;
        return b;
      });
      const frag = Fragment.fromArray(nodes);
      const tr = this.view.state.tr;
      let first = null;
      if (where.replace != null) {
        const n = tr.doc.nodeAt(where.replace);
        tr.replaceWith(where.replace, where.replace + n.nodeSize, frag);
        first = where.replace;
      } else if (where.at != null) {
        tr.insert(where.at, frag);
        first = where.at;
      } else if (where.target) first = placeNodes(tr, frag, where.target);
      if (first == null) return false;
      tr.setSelection(BlockSelection.create(tr.doc, first, first + frag.size - nodes[nodes.length - 1].nodeSize));
      this.view.dispatch(tr.scrollIntoView());
      this.view.focus();
      for (const p of plans) this.start(p.id, p.file, p);
      return true;
    }
    // A file into a block that stands (its window's Upload, Replace, a drop on a picture).
    fill(id, file) {
      const h = this.hit(id);
      if (!h || !this.view.editable) return false;
      const p = mediaPlan(file);
      if (p.refuse) { this.toast(p.refuse); return false; }
      if (h.kind !== 'file' && p.block !== h.kind) { this.toast(NOT_SUPPORTED); return false; }
      this.dropSide(id);
      this.done.delete(id);
      const a = h.node.attrs, look = { name: file.name || null, size: file.size, mime: p.mime || null };
      // A block with a file or a link keeps them until the new file is up (a failed upload leaves it as it was); the
      // new file goes in as one step of the undo. An empty block waits for it (pending), as a new one does.
      if (a.path || a.url) this.start(id, file, p, { was: { path: a.path || null, url: a.url || null }, look });
      else {
        this.setProps(id, { ...look, path: null, url: null, w: null, h: null, pending: true });
        this.start(id, file, p);
      }
      return true;
    }
    // A link into a block: a picture, a video or a sound of the web is shown by its link (the page has no CSP);
    // a video of YouTube or Vimeo is a card that opens it; any other link is a file card that opens it.
    embed(id, v) {
      v = String(v || '').trim();
      if (!v) return false;
      if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) v = 'https://' + v;
      if (!/^https?:\/\/[^\s]+$/i.test(v)) { this.toast('Paste a link that starts with https://'); return false; }
      this.dropSide(id);
      return this.setProps(id, { url: v, path: null, pending: null, name: nameOfLink(v), size: null, mime: null, w: null, h: null });
    }
    pick(id, kind) {
      const input = document.createElement('input');
      input.type = 'file';
      const acc = MEDIA_WORDS[kind] && MEDIA_WORDS[kind].accept;
      if (acc) input.accept = acc;
      input.addEventListener('change', () => { const f = input.files && input.files[0]; if (f) this.fill(id, f); });
      this.lastInput = input;
      input.click();
    }

    // An upload of a block. replace — { was, look } of a block that keeps its file until this one is up (fill).
    async start(id, file, plan, replace) {
      const s = { file, blob: plan.block === 'image' || plan.block === 'video' || plan.block === 'audio' ? file : null, blobUrl: null, busy: true, progress: 0, error: null, heic: !!plan.heic,
        was: replace ? replace.was : null, look: replace ? replace.look : null, path: null };
      const old = this.side.get(id);
      if (old && old.blobUrl) URL.revokeObjectURL(old.blobUrl);
      this.side.set(id, s);
      this.paint(id);
      const dims = plan.block === 'image' || plan.block === 'video' ? sizeOf(file, plan.block) : Promise.resolve(null);
      const mine = () => this.side.get(id) === s;   // not replaced meanwhile (another file, a link)
      let r;
      try {
        if (!this.canUpload()) throw new Error('Files cannot be uploaded here.');
        r = await this.opts.upload(file, { kind: plan.kind, block: id, onProgress: (x) => { s.progress = x; if (!this.dead && mine()) this.tellProgress(id, x); } });
        if (typeof r === 'string') r = { path: r };
        if (!r || !r.path) throw new Error('The file did not upload.');
      } catch (err) {
        if (!mine()) return;
        s.busy = false;
        const why = (err && err.message) || 'The file did not upload.';
        // A replace that failed: the block shows its file as before, the reason is said once.
        if (s.was) { this.dropSide(id); if (!this.dead) { this.paint(id); this.toast(why); } return; }
        s.error = why;
        if (!this.dead) this.paint(id);
        return;
      }
      const d = await dims.catch(() => null);
      if (!mine()) return;
      s.busy = false; s.progress = 1; s.path = r.path;
      // A HEIC went up as a JPEG: the blob of the disk cannot be drawn here, the file of the account can.
      if (s.heic) { if (s.blobUrl) URL.revokeObjectURL(s.blobUrl); s.blob = null; s.blobUrl = null; }
      const patch = { path: r.path, url: null, pending: null };
      if (s.look) Object.assign(patch, s.look, { w: null, h: null });
      if (r.mime) patch.mime = r.mime;
      if (r.name) patch.name = r.name;
      if (d) { patch.w = d.w; patch.h = d.h; }
      const was = s.was || { path: null, url: null };
      const tell = (applied) => { if (typeof this.opts.uploaded === 'function') this.opts.uploaded(id, patch, was, applied); };
      if (this.dead) { tell(false); return; }
      const h = this.hit(id);
      const a = h ? h.node.attrs : null;
      let applied = false;
      if (s.was) {
        // The block still shows the file it had (no undo, no other device changed it): the new one goes in, one step.
        if (a && (a.path || null) === was.path && (a.url || null) === was.url) applied = this.setProps(id, patch, true);
      } else {
        // A new block's file: only into the block that still waits for it; a block undone meanwhile gets it back when it
        // comes again (mediaPlugin).
        this.done.set(id, patch);
        if (a && !a.path && !a.url) applied = this.setProps(id, patch, false);
      }
      if (!applied && h) this.paint(id);
      tell(applied);
    }

    // ── acts of a block ──
    download(id) {
      const h = this.hit(id);
      if (!h) return;
      const a = h.node.attrs;
      if (a.url && !a.path) { if (/^https?:/i.test(a.url)) saveAddress(a.url, ''); return; }
      // A host that opens files itself (the iPhone: an <a download> of a web view saves nothing) gets the file's path.
      if (a.path && typeof this.opts.open === 'function') { this.opts.open({ path: a.path, name: a.name || '', mime: a.mime || '', kind: h.kind }); return; }
      this.src(id, a).then((u) => {
        if (!u) { this.toast('This file couldn’t be loaded.'); return; }
        saveAddress(u, a.name || `${h.kind}`);
      });
    }
    async copyImage(id) {
      const h = this.hit(id);
      if (!h) return;
      try {
        const u = await this.src(id, h.node.attrs);
        if (!u) throw new Error('no picture');
        let blob = await (await fetch(u)).blob();
        if (blob.type !== 'image/png') {
          const bmp = await createImageBitmap(blob);
          const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
          c.getContext('2d').drawImage(bmp, 0, 0);
          blob = await new Promise((r) => c.toBlob(r, 'image/png'));
        }
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        this.toast('Copied image');
      } catch (_) { this.toast('The image couldn’t be copied.'); }
    }
    full(id) {
      const h = this.hit(id);
      const viewer = this.viewer();
      if (!h || h.kind !== 'image' || !viewer) return false;
      const a = h.node.attrs;
      this.src(id, a).then((u) => { if (u) viewer([{ src: u, name: a.name || 'image', width: a.w || 0, height: a.h || 0 }], 0, { caption: a.caption || '' }); });
      return true;
    }
    caption(id) { const v = this.viewOf(id); if (v) v.openCaption(); }
    align(id, anchor) {
      const ui = window.WcUI;
      const h = this.hit(id);
      if (!ui || !ui.menu || !h) return;
      const now = h.node.attrs.align || 'center';
      const one = (value, label, icon) => ({ label, svg: svg(icon), checked: now === value, onSelect: () => this.setProps(id, { align: value === 'center' ? null : value }) });
      ui.menu(anchor, [one('left', 'Left', 'alignLeft'), one('center', 'Center', 'alignCenter'), one('right', 'Right', 'alignRight')], { width: 200, label: 'Alignment' });
    }
    // The items of ••• and of the handle's menu of a media block (Notion's, without what Lex has not: comments, AI,
    // a link to the block, Move to).
    items(id) {
      const h = this.hit(id);
      if (!h) return [];
      const a = h.node.attrs, kind = h.kind, has = !!(a.path || a.url) && !a.pending, edit = this.view.editable;
      const out = [{ head: MEDIA_NAME[kind] }];
      if (edit) out.push({ label: 'Replace', svg: svg('upload'), onSelect: () => { const v = this.viewOf(id); this.popover(id, v ? v.anchor() : null); } });
      if (kind === 'image' && has) out.push({ label: 'Copy image', svg: svg('copy'), onSelect: () => this.copyImage(id) });
      if (has) out.push({ label: this.opensFiles() ? 'Open' : 'Download', svg: svg('download'), onSelect: () => this.download(id) });
      if ((kind === 'image' || kind === 'video') && has && edit) out.push({ label: 'Caption', svg: svg('caption'), kbd: '⌘⌥M', onSelect: () => this.caption(id) });
      if (kind === 'image' && has && this.viewer()) out.push({ label: 'Full screen', svg: svg('expand'), kbd: 'Space', onSelect: () => this.full(id) });
      if (edit) {
        out.push({ separator: true });
        out.push({ label: 'Duplicate', svg: svg('copy'), kbd: '⌘D', onSelect: () => this.api.duplicate([id]) });
        out.push({ label: 'Delete', svg: svg('trash'), kbd: 'Del', danger: true, onSelect: () => this.api.remove([id]) });
      }
      return out;
    }
    more(id, anchor) {
      const ui = window.WcUI;
      if (!ui || !ui.menu) return;
      const st = this.view.state, h = this.hit(id);
      if (h && !(st.selection instanceof BlockSelection && st.selection.nodes.some((n) => n.pos === h.pos))) this.view.dispatch(st.tr.setSelection(BlockSelection.create(st.doc, h.pos)));
      this.lastMenu = ui.menu(anchor, this.items(id), { width: 264, label: MEDIA_NAME[h ? h.kind : 'file'], onClose: () => { if (!this.dead && !this.view.isDestroyed) this.view.focus(); } });
    }
    // The window of an empty block and of Replace: Upload | Link, Notion's words (the menu of the page, В7.8, with
    // its row of tabs, В7.27).
    popover(id, anchor, settled) {
      const ui = window.WcUI;
      const h = this.hit(id);
      if (!ui || !ui.menu || !h || !this.view.editable) return;
      // A phone with the keyboard up: the keyboard goes down first, the window opens when the page has its height
      // and its scroll again (a window closes when the page changes its size or scrolls, wc-ui.js).
      if (this.opts.touch && !settled && this.view.hasFocus()) {
        this.view.dom.blur();
        const go = () => {
          window.removeEventListener('resize', settle);
          window.removeEventListener('scroll', settle, true);
          const v = this.viewOf(id);
          const a = anchor && anchor.nodeType && !anchor.isConnected ? (v ? v.dom.querySelector('.lx-media-ph') || v.dom : null) : anchor;
          this.popover(id, a, true);
        };
        let timer = setTimeout(go, 700);
        const settle = () => { clearTimeout(timer); timer = setTimeout(go, 300); };
        window.addEventListener('resize', settle);
        window.addEventListener('scroll', settle, true);
        return;
      }
      const kind = h.kind, W = MEDIA_WORDS[kind];
      const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : (anchor || this.view.dom.getBoundingClientRect());
      const width = Math.max(240, Math.min(W.width, r.width || W.width));
      const left = r.left + Math.max(0, ((r.right - r.left) - width) / 2);
      const rect = { left, right: left + width, top: r.top, bottom: r.bottom };
      let tab = 'upload';
      let typed = '';
      let ctl = null;
      const embed = (v) => { if (ctl) ctl.close(); this.embed(id, v); };
      const items = () => {
        const tabs = { tabs: [{ id: 'upload', label: 'Upload' }, { id: 'link', label: 'Link' }], selected: tab, label: MEDIA_NAME[kind],
          onSelect: (t) => {
            tab = t; typed = '';
            ctl.update(items());
            const f = ctl.el.querySelector('.wc-menu-field');
            if (f) f.focus();
          } };
        if (tab === 'upload') return [tabs, { label: W.choose, svg: svg('upload'), strong: true, onSelect: () => this.pick(id, kind) }];
        return [tabs,
          { field: { placeholder: W.field, onInput: (v) => { typed = v; }, onEnter: (v) => { embed(v); return true; } } },
          { label: W.button, svg: svg('link'), strong: true, onSelect: () => embed(typed) },
          { hint: W.note }];
      };
      // Closed, the window gives the keys back to the page — unless they went somewhere of their own meanwhile (the
      // caption, a field): the menu empties itself before this, so the focus is then on nothing (the body) or still in
      // the page. Not on a phone, where the caret would raise the keyboard over the system's file picker.
      const back = () => {
        if (this.opts.touch || this.dead || this.view.isDestroyed || this.view.hasFocus()) return;
        const f = document.activeElement;
        if (!f || f === document.body || (this.view.dom.contains(f) && !f.closest('.lx-caption'))) this.view.focus();
      };
      ctl = ui.menu(rect, items(), { width, label: MEDIA_NAME[kind], onClose: back });
      this.lastPopover = ctl;
    }
    // Files dropped: on a picture — its file is replaced; on an empty line — they take its place; else where the
    // drop line stood (before, after, inside, a column at a side), as a block dragged by its handle.
    dropFiles(files, where) {
      if (!files.length) return false;
      if (where.replaceId) {
        const f = files.find((x) => mediaPlan(x).block === 'image');
        if (!f) { this.toast(NOT_SUPPORTED); return false; }
        return this.fill(where.replaceId, f);
      }
      if (where.replace) {
        const h = findById(this.view.state.doc, where.replace);
        if (h) return this.insertFiles(files, { replace: h.pos });
      }
      if (where.t) return this.insertFiles(files, { target: where.t });
      return this.insertFiles(files, { at: this.view.state.doc.content.size });
    }
  }

  // The view of a media block: its empty window, its picture, video, sound or file card, the bar over it, the caption,
  // the pills that size it. The parts a press works in (`lx-media-live`) are its own: ProseMirror leaves them alone.
  class MediaView {
    constructor(p, kind) {
      this.kind = kind; this.node = p.node; this.editor = p.editor; this.pm = p.view; this.getPos = p.getPos;
      this.dom = el('div', 'lx-c lx-media');
      this.dom.dataset.type = kind;
      this.dom.setAttribute('contenteditable', 'false');
      this.key = null; this.captionOpen = false; this.cap = null; this.box = null; this.tools = null;
      (this.editor.lxMediaViews = this.editor.lxMediaViews || new Set()).add(this);
      this.render();
    }
    get media() { return this.editor.lxMedia || null; }
    id() {
      try {
        const pos = this.getPos();
        if (typeof pos === 'number') { const b = this.pm.state.doc.resolve(pos).parent; if (b && b.type.name === 'block' && b.attrs.id) this._id = b.attrs.id; }
      } catch (_) { /* gone */ }
      return this._id || null;
    }
    side() { const m = this.media, id = this.id(); return (m && id && m.side.get(id)) || null; }
    state() {
      const a = this.node.attrs, s = this.side();
      if (s && s.busy) return 'busy';
      if (s && s.error) return 'error';
      if (a.pending && !a.path && this.media && this.media.elsewhere(this.id()) != null) return 'busy';
      if (a.pending) return 'stale';
      if (a.path || a.url) return 'ready';
      return 'empty';
    }
    // The props shown: a file being replaced shows the new file's name and size while it goes up.
    look() {
      const s = this.side();
      return s && s.busy && s.look ? { ...this.node.attrs, ...s.look, w: null, h: null } : this.node.attrs;
    }
    editable() { return !!this.pm.editable; }
    anchor() { return this.box || this.dom; }
    render() {
      const a = this.look(), st = this.state();
      const key = [st, a.path, a.url, a.mime, a.name, a.size, !!this.media, this.editable(), !!(this.media && this.media.viewer())].join('|');
      if (key !== this.key) { this.key = key; this.build(st); }
      this.fit();
    }
    btn(icon, label, fn) {
      const b = el('button', 'lx-media-btn lx-media-live');
      b.title = label; b.setAttribute('aria-label', label);
      const face = el('span', 'lx-media-face');
      face.append(svg(icon));
      b.append(face);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); fn(b); });
      return b;
    }
    build(st) {
      const k = this.kind, a = this.look();
      this.dom.replaceChildren();
      this.box = null; this.tools = null; this.cap = null; this.veil = null; this.alignBtn = null;
      this.dom.dataset.state = st;
      if (st === 'empty') {
        const bar = el('div', 'lx-media-ph lx-media-live');
        const words = el('span', 'lx-media-ph-words');
        words.textContent = MEDIA_WORDS[k].ph;
        bar.append(svg(k === 'image' ? 'image' : k), words);
        bar.addEventListener('click', () => { if (this.media && this.editable()) this.media.popover(this.id(), bar); });
        this.dom.append(bar);
        return;
      }
      if (st === 'error' || st === 'stale') {
        const s = this.side();
        this.dom.append(this.trouble(st === 'error' ? 'The file did not upload.' : 'Upload didn’t finish.', (s && s.error && s.error !== 'The file did not upload.') ? s.error : (a.name || ''), st === 'error'));
        return;
      }
      if (k === 'file' || (k === 'image' && a.mime && !DRAWN.test(a.mime) && !HEIC_RE.test(a.mime))) { this.fileCard(st); return; }
      if (k === 'audio') { this.audio(st); return; }
      if (k === 'video' && VIDEO_SITE.test(a.url || '')) { this.site(); return; }
      this.picture(st);
    }
    // The box of a picture or a video, its bar, pills and caption.
    picture(st) {
      const k = this.kind, a = this.look(), id = this.id();
      const box = el('div', 'lx-media-box');
      this.box = box;
      let shown;
      if (k === 'image') {
        const img = document.createElement('img');
        img.className = 'lx-media-img';
        img.alt = a.caption || a.name || '';
        img.draggable = false;
        if (a.w && a.h) img.style.aspectRatio = `${a.w} / ${a.h}`;
        img.addEventListener('error', () => { if (this.box === box) this.broken(box, st); });
        shown = img;
      } else {
        box.classList.add('is-video');
        const v = document.createElement('video');
        v.className = 'lx-media-video lx-media-live';
        v.controls = true; v.preload = 'metadata'; v.playsInline = true;
        v.addEventListener('error', () => { if (this.box === box && st === 'ready') this.broken(box, st); });
        shown = v;
      }
      box.append(shown);
      if (this.media) this.media.src(id, a).then((u) => { if (this.box !== box) return; if (u) shown.src = u; else if (st === 'ready') this.broken(box, st); });
      if (st === 'busy') { this.veil = this.veilEl(); box.append(this.veil); box.classList.add('is-busy'); }
      this.tools = el('div', 'lx-media-tools');
      box.append(this.tools);
      if (this.editable() && st === 'ready') box.append(this.pill('l'), this.pill('r'));
      this.dom.append(box);
      this.paintTools(st);
    }
    paintTools(st) {
      if (!this.tools) return;
      const k = this.kind, a = this.node.attrs, id = this.id(), m = this.media;
      const kids = [];
      if (st === 'ready' && m) {
        if ((k === 'image' || k === 'video') && this.editable()) {
          this.alignBtn = this.btn(a.align === 'left' ? 'alignLeft' : a.align === 'right' ? 'alignRight' : 'alignCenter', 'Alignment', (b) => m.align(this.id(), b));
          kids.push(this.alignBtn);
          kids.push(this.btn('caption', 'Caption', () => this.openCaption()));
        }
        if (k === 'image' && m.viewer()) kids.push(this.btn('expand', 'Full screen', () => m.full(this.id())));
        kids.push(this.btn('download', m.opensFiles() ? 'Open' : 'Download', () => m.download(this.id())));
      }
      if (m && (this.editable() || st === 'ready')) kids.push(this.btn('dots', 'More actions', (b) => m.more(id || this.id(), b)));
      this.tools.replaceChildren(...kids);
    }
    veilEl() {
      const v = el('div', 'lx-media-veil');
      v.textContent = `Uploading ${Math.round((this.media ? this.media.progressOf(this.id()) : 0) * 100)}%`;
      return v;
    }
    progress(x) {
      const pc = `${Math.round((x || 0) * 100)}%`;
      if (this.veil) this.veil.textContent = `Uploading ${pc}`;
      if (this.sizeEl && this.state() === 'busy') this.sizeEl.textContent = `${fmtSize(this.look().size)} – Uploading ${pc}`;
    }
    pill(side) {
      const p = el('span', `lx-media-pill lx-media-live is-${side}`);
      p.addEventListener('pointerdown', (e) => this.resize(e, side));
      return p;
    }
    // A pill drags the width; a centred block sizes on both sides at once (Notion's), at least 64.
    resize(e, side) {
      if (e.button !== 0 || !this.box) return;
      e.preventDefault(); e.stopPropagation();
      const box = this.box, col = this.dom.clientWidth;
      const start = box.getBoundingClientRect().width, x0 = e.clientX;
      const k = (this.node.attrs.align || 'center') === 'center' ? 2 : 1, sign = side === 'r' ? 1 : -1;
      let w = start;
      this.dom.classList.add('is-resizing');
      document.documentElement.classList.add('lx-col-resizing');
      const move = (ev) => { w = Math.round(Math.max(64, Math.min(col, start + sign * k * (ev.clientX - x0)))); box.style.width = `${w}px`; if (this.cap) this.cap.style.width = `${w}px`; };
      const up = () => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        this.dom.classList.remove('is-resizing');
        document.documentElement.classList.remove('lx-col-resizing');
        if (Math.abs(w - start) < 1 || !this.media) return;
        this.media.setProps(this.id(), { width: w >= col - 1 ? null : w });
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    }
    // The picture did not come (another account's file, a dead link): Notion's words.
    broken(box, st) {
      if (st !== 'ready') { box.classList.add('is-blank'); return; }
      const a = this.node.attrs;
      const t = this.trouble(this.kind === 'image' ? 'This image couldn’t be loaded.' : 'This video couldn’t be loaded.', a.url ? hostOf(a.url) : (a.name || ''), false, true);
      box.replaceWith(t);
      this.box = null;
      if (this.cap) this.cap.remove();
      this.cap = null;
    }
    trouble(head, line, canDelete, quiet) {
      const t = el('div', 'lx-media-trouble');
      const ic = el('span', 'lx-media-trouble-icon');
      ic.append(svg('alert'));
      const words = el('div', 'lx-media-trouble-words');
      const b = el('b', ''); b.textContent = head;
      words.append(b);
      if (line) { const s = el('span', ''); s.textContent = line; words.append(s); }
      t.append(ic, words);
      const m = this.media;
      if (m && this.editable() && !quiet) {
        const acts = el('div', 'lx-media-acts');
        const act = (label, fn) => { const x = el('button', 'lx-media-act lx-media-live'); x.textContent = label; x.addEventListener('click', (e) => { e.preventDefault(); fn(x); }); return x; };
        acts.append(act('Replace', (x) => m.popover(this.id(), x)));
        if (canDelete) acts.append(act('Delete', () => m.api.remove([this.id()])));
        t.append(acts);
      } else if (m && quiet && this.editable()) {
        this.tools = el('div', 'lx-media-tools');
        t.append(this.tools);
        this.paintTools('broken');
      }
      return t;
    }
    fileCard(st) {
      const a = this.look();
      const card = el('div', 'lx-file lx-media-live');
      card.setAttribute('role', 'button');
      card.tabIndex = -1;
      const ic = el('span', 'lx-file-icon');
      ic.append(svg('file'));
      const name = el('span', 'lx-file-name');
      name.textContent = a.name || (a.url ? nameOfLink(a.url) : 'File');
      const size = el('span', 'lx-file-size');
      this.sizeEl = size;
      size.textContent = st === 'busy' ? `${fmtSize(a.size)} – Uploading ${Math.round((this.media ? this.media.progressOf(this.id()) : 0) * 100)}%` : (a.size ? fmtSize(a.size) : (a.url ? hostOf(a.url) : ''));
      card.append(ic, name, size);
      card.addEventListener('click', (e) => {
        if (e.target.closest('.lx-media-tools')) return;
        if (this.state() === 'ready' && this.media) this.media.download(this.id());
      });
      this.tools = el('div', 'lx-media-tools');
      card.append(this.tools);
      this.box = null;
      this.dom.append(card);
      this.paintTools(st === 'ready' ? 'file' : st);
    }
    audio(st) {
      const a = this.look(), id = this.id();
      const box = el('div', 'lx-media-box is-audio');
      this.box = box;
      const au = document.createElement('audio');
      au.className = 'lx-media-audio lx-media-live';
      au.controls = true; au.preload = 'metadata';
      box.append(au);
      if (this.media) this.media.src(id, a).then((u) => { if (this.box === box && u) au.src = u; });
      if (st === 'busy') { this.veil = this.veilEl(); box.append(this.veil); box.classList.add('is-busy'); }
      this.tools = el('div', 'lx-media-tools');
      box.append(this.tools);
      this.dom.append(box);
      this.paintTools(st);
    }
    // A video of YouTube or Vimeo: a card of its link that opens it outside (frames of other sites are stopped in the
    // Mac app).
    site() {
      const a = this.node.attrs;
      const box = el('div', 'lx-media-box is-video');
      this.box = box;
      const card = el('div', 'lx-media-site lx-media-live');
      card.setAttribute('role', 'link');
      const play = el('span', 'lx-media-site-play');
      play.append(svg('play'));
      const words = el('span', 'lx-media-site-words');
      words.textContent = `${hostOf(a.url)} · ${a.url}`;
      card.append(play, words);
      card.addEventListener('click', () => window.open(a.url, '_blank', 'noopener'));
      box.append(card);
      this.tools = el('div', 'lx-media-tools');
      box.append(this.tools);
      this.dom.append(box);
      this.paintTools('site');
    }
    // Width, alignment, caption: drawn on every update without building the block again.
    fit() {
      const a = this.node.attrs;
      this.dom.dataset.align = a.align || 'center';
      const sized = this.box && (this.kind === 'image' || this.kind === 'video');
      if (sized && !this.dom.classList.contains('is-resizing')) this.box.style.width = a.width ? `${a.width}px` : '';
      if (this.alignBtn) {
        this.alignBtn.hidden = !a.width;   // Notion hides Alignment while the block fills the column
        this.alignBtn.querySelector('svg').replaceWith(svg(a.align === 'left' ? 'alignLeft' : a.align === 'right' ? 'alignRight' : 'alignCenter'));
      }
      this.paintCaption();
    }
    paintCaption() {
      const a = this.node.attrs;
      const can = (this.kind === 'image' || this.kind === 'video') && this.box && this.state() === 'ready';
      const show = can && (!!a.caption || this.captionOpen);
      if (!show) { if (this.cap) { this.cap.remove(); this.cap = null; } return; }
      if (!this.cap) {
        const c = el('div', 'lx-caption lx-media-live');
        c.dataset.placeholder = 'Write a caption…';
        if (this.editable()) c.setAttribute('contenteditable', 'plaintext-only');
        c.spellcheck = true;
        c.addEventListener('input', () => {
          const t = c.textContent.replace(/\n/g, ' ');
          c.classList.toggle('is-empty', !t);
          if (this.media) this.media.setProps(this.id(), { caption: t || null });
        });
        c.addEventListener('keydown', (e) => {
          if (e.isComposing) return;
          if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); c.blur(); }
        });
        c.addEventListener('blur', () => { this.captionOpen = false; if (!this.node.attrs.caption) this.paintCaption(); });
        this.cap = c;
        this.dom.append(c);
      }
      if (document.activeElement !== this.cap && this.cap.textContent !== (a.caption || '')) this.cap.textContent = a.caption || '';
      this.cap.classList.toggle('is-empty', !this.cap.textContent);
      this.cap.style.width = a.width ? `${a.width}px` : '';
    }
    openCaption() {
      if (!this.editable()) return;
      this.captionOpen = true;
      this.paintCaption();
      if (!this.cap) return;
      this.cap.focus();
      const r = document.createRange(); r.selectNodeContents(this.cap); r.collapse(false);
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    }
    update(node) {
      if (node.type !== this.node.type) return false;
      this.node = node;
      this.render();
      return true;
    }
    stopEvent(e) { const t = e.target; return !!(t && t.closest && t.closest('.lx-media-live')); }
    ignoreMutation() { return true; }
    destroy() {
      const set = this.editor.lxMediaViews;
      if (set) set.delete(this);
    }
  }

  // Blocks put at a place `locate` found (by the target's id): before or after it, inside it, in a new column at a
  // side of it. → the position of the first one, or null. A block dragged by its handle and files dropped go so.
  function placeNodes(tr, nodes, t) {
    const schema = tr.doc.type.schema;
    const tgt = findById(tr.doc, t.id);
    if (!tgt) return null;
    let first;
    if (t.kind === 'before' || t.kind === 'after') {
      first = t.kind === 'before' ? tgt.pos : tgt.pos + tgt.node.nodeSize;
      tr.insert(first, nodes);
    } else if (t.kind === 'inside') {
      const c = tgt.node.child(0);
      if (tgt.node.childCount > 1) { first = tgt.pos + 1 + c.nodeSize + 1; tr.insert(first, nodes); }
      else { tr.insert(tgt.pos + 1 + c.nodeSize, schema.nodes.blockChildren.create(null, nodes)); first = tgt.pos + 1 + c.nodeSize + 1; }
      if (isClosedFold(c)) tr.setNodeMarkup(tgt.pos + 1, null, { ...c.attrs, open: true });
    } else if (t.column) {
      const col = findById(tr.doc, t.column.dataset.id);
      if (!col) return null;
      const at = t.kind === 'left' ? col.pos : col.pos + col.node.nodeSize;
      tr.insert(at, schema.nodes.column.create({ id: newId(), width: 1 }, nodes));
      first = at + 1;
      const list = tr.doc.resolve(at).parent;
      const listPos = tr.doc.resolve(at).before();
      let p = listPos + 1;
      list.forEach((cn) => { if (cn.attrs.width !== 1) tr.setNodeMarkup(p, null, { ...cn.attrs, width: 1 }); p += cn.nodeSize; });
    } else {
      const colT = schema.nodes.column.create({ id: newId(), width: 1 }, tgt.node);
      const colN = schema.nodes.column.create({ id: newId(), width: 1 }, nodes);
      const cols = t.kind === 'left' ? [colN, colT] : [colT, colN];
      tr.replaceWith(tgt.pos, tgt.pos + tgt.node.nodeSize, schema.nodes.columnList.create({ id: newId() }, cols));
      first = tgt.pos + 2 + (t.kind === 'left' ? 0 : colT.nodeSize);
    }
    return first;
  }

  // Pictures of a paste (data:) become uploads; a block whose upload finished while it was undone gets its file back
  // when it comes again (redo).
  function mediaPlugin() {
    let pv = null;
    return new Plugin({
      appendTransaction(trs, _old, state) {
        const m = pv && pv.lxMedia;
        if (!m || !trs.some((t) => t.docChanged)) return null;
        let tr = null;
        state.doc.descendants((n, pos) => {
          if (n.type.name !== 'block') return n.type.name !== 'text';
          const c = n.child(0), id = n.attrs.id;
          if (!isMedia(c) || !id) return true;
          if (c.type.name === 'image' && c.attrs.url && /^data:/i.test(c.attrs.url)) {
            const file = dataFile(c.attrs.url);
            const plan = file && mediaPlan(file);
            tr = tr || state.tr;
            if (!plan || plan.refuse || !m.canUpload()) tr.setNodeMarkup(pos + 1, null, { ...c.attrs, url: null });
            else {
              tr.setNodeMarkup(pos + 1, null, { ...c.attrs, url: null, pending: true, name: file.name, size: file.size, mime: plan.mime });
              m.queue.set(id, { file, plan });
            }
          } else if (c.attrs.pending && m.done.has(id) && !((m.side.get(id) || {}).busy)) {
            tr = tr || state.tr;
            tr.setNodeMarkup(pos + 1, null, { ...c.attrs, ...m.done.get(id) });
          }
          return true;
        });
        return tr;
      },
      view(v) {
        pv = v;
        return {
          update() {
            const m = pv.lxMedia;
            if (!m || !m.queue.size) return;
            const list = [...m.queue];
            m.queue.clear();
            for (const [id, x] of list) m.start(id, x.file, x.plan);
          },
        };
      },
    });
  }

  // ── Public ────────────────────────────────────────────────────────────────────────────────
  function create(element, opts = {}) {
    const wrap = document.createElement('div');
    wrap.className = opts.touch ? 'lx-doc is-touch' : 'lx-doc';
    element.appendChild(wrap);
    // A narrow page (a phone, a narrow window): its columns stand one under another, as Notion's app has them on a
    // phone; a wide one keeps them side by side. By the width of the page itself, whatever holds it.
    const fitWidth = () => { const w = wrap.clientWidth; wrap.classList.toggle('is-narrow', w > 0 && w < NARROW_W); };
    fitWidth();
    const widthWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(fitWidth) : null;
    if (widthWatch) widthWatch.observe(wrap);
    const mount = document.createElement('div');
    wrap.appendChild(mount);
    const content = opts.blocks ? fromBlocks(opts.blocks) : (opts.json || fromBlocks([]));
    const editor = new Editor({
      element: mount,
      injectCSS: false,
      content,
      extensions: [
        Doc, Text, Block, BlockChildren, ColumnList, Column,
        Paragraph, Heading, Bullet, Numbered, Todo, Toggle, Callout, Quote, Divider, PageLink,
        ImageNode, VideoNode, AudioNode, FileNode, Opaque,
        // Code goes with bold, colour and a link, as in Notion (Tiptap's own excludes every other mark).
        T.HardBreak, T.Bold, T.Italic, T.Underline, T.Strike, T.Code.extend({ excludes: '' }),
        T.Link.configure({ openOnClick: false, autolink: true, defaultProtocol: 'https', shouldAutoLink: isAddress, HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer nofollow' } }),
        Ink, Wash,
        T.UndoRedo,
        MenuKeys, Keys,
      ].concat(opts.extensions || []),
      editorProps: { attributes: { class: 'lx-root', spellcheck: 'true' } },
      onUpdate: ({ editor: ed }) => { if (opts.onChange) opts.onChange(toBlocks(ed.getJSON())); },
    });
    const view = editor.view;
    // Ids for a doc that came without them (normalisation runs only after a change).
    const fixIds = editor.state.tr;
    editor.state.doc.descendants((n, p) => { if (hasId(n) && !n.attrs.id) fixIds.setNodeMarkup(p, null, { ...n.attrs, id: newId() }); });
    if (fixIds.docChanged) view.dispatch(fixIds.setMeta('addToHistory', false));

    const focus = () => view.focus();
    // ⌘Z and ⌘⇧Z with nothing in focus after chosen blocks went or were let go (letGo): this editor's own undo and
    // redo, and the focus comes back to it, as in Notion. The focus anywhere else ends that. What this editor cannot
    // undo any more is left to the page that holds it (it may listen for the same keys).
    const onLetGoKey = (e) => {
      if (!view.lxLetGo || e.defaultPrevented || e.altKey || !(e.metaKey || e.ctrlKey)) return;
      if ((e.key || '').toLowerCase() !== 'z' && e.code !== 'KeyZ') return;
      const a = document.activeElement;
      if ((a && a !== document.body && a !== document.documentElement) || !view.dom.isConnected || !editor.isEditable) return;
      const can = editor.can();
      if (e.shiftKey ? !can.redo() : !can.undo()) return;
      e.preventDefault(); e.stopImmediatePropagation();
      view.lxLetGo = false;
      if (e.shiftKey) editor.commands.redo(); else editor.commands.undo();
      view.focus();
    };
    const onFocusIn = () => { view.lxLetGo = false; };
    document.addEventListener('keydown', onLetGoKey, true);
    document.addEventListener('focusin', onFocusIn, true);
    const api = {
      editor,
      getBlocks: () => toBlocks(editor.getJSON()),
      setBlocks: (blocks) => editor.commands.setContent(fromBlocks(blocks)),
      getMeta: () => (api._head ? { ...api._head.meta } : { title: '', icon: '', cover: '', ...(opts.meta || {}) }),
      // Quiet: a meta set from outside is not told back through onMetaChange.
      setMeta(meta) { if (api._head) api._head.set(meta || {}, true); },
      selectBlocks(ids) {
        const st = editor.state;
        const hits = ids.map((id) => findById(st.doc, id)).filter(Boolean).sort((a, b) => a.pos - b.pos);
        if (!hits.length) return;
        const r = blockRange(st.doc, hits[0].pos, hits[hits.length - 1].pos);
        view.dispatch(st.tr.setSelection(BlockSelection.create(st.doc, r.anchor, r.head)));
        focus();
      },
      selectedIds() {
        const sel = editor.state.selection;
        return sel instanceof BlockSelection ? sel.nodes.map((n) => n.node.attrs.id) : [];
      },
      // Turn blocks into a kind (KINDS: paragraph, heading1–4, page, bullet, numbered, todo, toggle, quote, callout,
      // divider, toggleHeading1–4, columns2–5). ids — the blocks; none — the chosen ones or the block of the caret.
      turnInto(kind, ids) {
        const st = editor.state;
        const r = runOf(st, ids);
        if (!r) return false;
        const tr = st.tr;
        const res = turnRun(tr, r.from, r.to, kind);
        if (!res.ok) return false;
        view.dispatch(tr.scrollIntoView());
        focus();
        res.pages.forEach((p) => api._makePage(p));
        return true;
      },
      // { text: name | null } or { bg: name | null } — COLORS, null is the default.
      setColor(c, ids) {
        const st = editor.state;
        const r = runOf(st, ids);
        if (!r || !c) return;
        const tr = st.tr;
        for (const { node, pos } of nodesIn(st.doc, r.from, r.to)) {
          if (node.type.name !== 'block' || isMedia(node.child(0)) || node.child(0).type.name === 'opaque') continue;
          const attrs = { ...node.attrs };
          if (c.text !== undefined) attrs.textColor = COLORS.includes(c.text) ? c.text : null;
          if (c.bg !== undefined) attrs.bgColor = COLORS.includes(c.bg) ? c.bg : null;
          tr.setNodeMarkup(pos, null, attrs);
        }
        if (st.selection instanceof BlockSelection) keepChoice(tr, st.selection, r.from, r.to);
        view.dispatch(tr);
        focus();
      },
      setIcon(icon, id) {
        const st = editor.state;
        const hit = id ? findById(st.doc, id) : null;
        const r = hit ? { from: hit.pos } : runOf(st);
        if (!r) return;
        const node = st.doc.nodeAt(r.from);
        if (!node || node.type.name !== 'block' || node.child(0).type.name !== 'callout') return;
        view.dispatch(st.tr.setNodeMarkup(r.from + 1, null, { ...node.child(0).attrs, icon: icon || '' }));
        focus();
      },
      // Copies of the blocks right after them, with new ids; the copies are chosen. With a caret in the text (no ids,
      // no block chosen), as in Notion, the caret stays where it was.
      duplicate(ids) {
        const st = editor.state;
        const r = runOf(st, ids);
        if (!r) return;
        const nodes = nodesIn(st.doc, r.from, r.to).map((x) => withoutIds(x.node));
        const frag = Fragment.fromArray(nodes);
        const tr = st.tr.insert(r.to, frag);
        if ((ids && ids.length) || !(st.selection instanceof TextSelection)) {
          tr.setSelection(BlockSelection.create(tr.doc, r.to, r.to + frag.size - nodes[nodes.length - 1].nodeSize));
        }
        view.dispatch(tr.scrollIntoView());
        focus();
      },
      // The blocks go and nothing keeps the focus, as with Backspace on chosen blocks (letGo).
      remove(ids) {
        const st = editor.state;
        const r = runOf(st, ids);
        if (!r) return;
        const tr = st.tr.setSelection(BlockSelection.create(st.doc, r.from, lastSiblingStart(st.doc, r.from, r.to)));
        tr.deleteSelection();
        view.dispatch(tr.scrollIntoView());
        letGo(view);
      },
      // The page of a page block, filled in when the one who embeds the editor made it (not a step of the undo).
      setPageLink(blockId, link) {
        const st = editor.state;
        const hit = findById(st.doc, blockId);
        if (!hit || hit.node.child(0).type.name !== 'page') return false;
        const a = hit.node.child(0).attrs;
        view.dispatch(st.tr.setNodeMarkup(hit.pos + 1, null, { ...a, ...link }).setMeta('addToHistory', false));
        return true;
      },
      // The block of the caret (or the first chosen one): its id, or null. For the toolbar of a phone.
      caretId() {
        const st = editor.state;
        if (st.selection instanceof BlockSelection) return st.selection.nodes.length ? st.selection.nodes[0].node.attrs.id : null;
        // A tap under a picture at the end of the page: the browser's caret has no text to stand in, the block itself
        // is chosen as a node.
        const n = st.selection.node;
        if (n && isBlockish(n)) return n.attrs.id;
        const b = blockAround(st.selection.$from);
        return b ? b.node.attrs.id : null;
      },
      // A tap under the last block (a phone): a new line under it when the page ends in a block without text (a
      // picture, a file), as in Notion; the web view's own tap then puts the caret in it, with the keyboard. False when
      // the page already ends in a line of text.
      endLine() {
        const st = editor.state;
        const last = st.doc.lastChild;
        if (!last || !view.editable) return false;
        const c0 = last.type.name === 'block' && last.childCount ? last.child(0) : null;
        if (c0 && c0.isTextblock) return false;
        const at = st.doc.content.size;
        const tr = st.tr.insert(at, makeBlock(st.schema, 'paragraph'));
        tr.setSelection(TextSelection.create(tr.doc, at + 2));
        view.dispatch(tr);
        return true;
      },
      // «+» of a phone's toolbar: a new line under the block of the caret with the «/» menu open in it (as «+» of the
      // gutter does on a computer).
      addBelow(id) {
        const el = id || api.caretId();
        const dom = el && view.dom.querySelector(`.lx-block[data-id="${CSS.escape(el)}"]`);
        if (!dom) return false;
        layer.hoverEl = dom;
        layer.addBlock(false);
        return true;
      },
      // Tab and Shift+Tab of a phone's toolbar: into the block above (a toggle, a list), or out of its parent.
      indent(out) {
        const ok = cmdIndent(editor.state, view.dispatch, !!out);
        focus();
        return ok;
      },
      blur() { view.dom.blur(); },
      openBlockMenu(id) {
        const st = editor.state;
        const hit = id ? findById(st.doc, id) : null;
        if (hit && !(st.selection instanceof BlockSelection && st.selection.nodes.some((n) => n.pos === hit.pos))) {
          view.dispatch(st.tr.setSelection(BlockSelection.create(st.doc, hit.pos)));
        }
        const r = (id && ui.blockRect(id)) || (view.dom.getBoundingClientRect());
        ui.blockMenu(r);
      },
      setEditable(on) {
        editor.setEditable(!!on);
        wrap.classList.toggle('is-readonly', !on);
        if (api._head) api._head.setEditable(!!on);
        media.paintAll();
      },
      // Files into the page as blocks (as a paste does): at the caret, or at the end of the page.
      insertFiles(files, ids) {
        const list = Array.from(files || []);
        const hit = ids && ids[0] ? findById(editor.state.doc, ids[0]) : null;
        return media.insertFiles(list, hit ? { at: hit.pos + hit.node.nodeSize } : media.caretPlace(editor.state));
      },
      // An upload of a block of this page that started in an editor that went (the session goes on with it): its
      // share (null — it ended: the block is drawn again), its end (the block takes the file if it still waits).
      uploadState(id, x) { if (x == null) media.paint(id); else media.tellProgress(id, x); },
      finishUpload(id, patch) { return media.finish(id, patch); },
      destroy() {
        document.removeEventListener('keydown', onLetGoKey, true);
        document.removeEventListener('focusin', onFocusIn, true);
        if (widthWatch) widthWatch.disconnect(); ui.destroy(); layer.destroy(); if (linkCard) linkCard.destroy(); media.destroy(); editor.destroy(); wrap.remove();
      },
      _makePage(p) {
        const done = (v) => {
          if (!v) return;
          const o = typeof v === 'object' ? v : { pageId: String(v) };
          api.setPageLink(p.id, { pageId: o.pageId || o.id || null, title: o.title != null ? o.title : p.title, icon: o.icon || '' });
        };
        if (!opts.onCreatePage) return;
        try {
          const res = opts.onCreatePage(p.id, { title: p.title, icon: '', blocks: p.blocks });
          if (res && typeof res.then === 'function') res.then(done, (err) => console.error('lex-doc-editor: onCreatePage', err));
          else done(res);
        } catch (err) { console.error('lex-doc-editor: onCreatePage', err); }
      },
      _focusStart() {
        let first = null;
        editor.state.doc.descendants((n, p) => { if (first == null && n.isTextblock) first = p; return first == null; });
        if (first != null) view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, first + 1)).scrollIntoView());
        focus();
      },
    };
    const ui = new DocUI(editor, wrap, opts, api);
    const media = new Media(editor, opts, api);
    const linkCard = opts.touch ? null : new LinkCard(view, (t) => media.toast(t));
    if (opts.head !== false) api._head = new PageHead(api, wrap, mount, opts, ui);
    view.lxHooks = {
      calloutIcon(id, anchor) {
        const hit = findById(editor.state.doc, id);
        if (!hit || !ui.ui) return;
        ui.ui.menu(anchor, ui.emojiItems(hit.node.child(0).attrs.icon, (e) => api.setIcon(e, id), true), { width: 420, label: 'Icon', onClose: focus });
      },
    };
    const layer = new PointerLayer(editor, wrap, opts, {
      grip(id, rect) {
        ui.blockMenu(rect);
        if (opts.onBlockMenu) opts.onBlockMenu(id, rect);
      },
      slashHere() {
        const st = editor.state;
        const from = st.selection.from;
        view.dispatch(st.tr.insertText('/', from).setMeta(slashKey, { open: from }));
      },
      openPage(id) {
        const hit = findById(editor.state.doc, id);
        if (hit && opts.onOpenPage) opts.onOpenPage(hit.node.child(0).attrs.pageId, id);
      },
    });
    api._layer = layer;
    return api;
  }

  // What a file becomes, for the page's upload: { block, kind, mime } (kind — of attach-upload) or { refuse }.
  const uploadKind = (file) => mediaPlan(file);
  window.LexDocEditor = { create, toBlocks, fromBlocks, toRows, fromRows, BlockSelection, newId, KINDS: KINDS.map((k) => k.kind), COLORS, uploadKind, MEDIA, TYPES: CONTENT_TYPES.slice() };
})();
