// editable="blocks": edit a finished page as it is. One richclay inline editor at a
// time, mounted on the block a person clicks; Enter, Backspace, Delete and the arrows
// at a block's edge make, join and leave blocks, each one step of the page's undo
// history. Nothing scans or rewrites the page on open: blocks are found on demand,
// walking up from a click or a caret (./blocks/rules.js).
import { startsAtImport } from "../core/is-edit-mode.js";
import { borrow, host } from "./blocks/host.js";
import { BLOCKS, CHROME, blockOf, blocksIn, canRepeat, isBlockField, unitOf } from "./blocks/rules.js";
import { edge, enter, join, pointAt, removeUnit, textOffset } from "./blocks/edit.js";
import { createOverlay } from "./blocks/overlay.js";

const TOOLBAR = ["bold", "italic", "code", "link"];
const ARROWS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]);
const MODIFIERS = new Set(["Shift", "Meta", "Control", "Alt", "CapsLock"]);

const inChrome = (event) => event.composedPath().some((node) => node.nodeType === 1 && node.matches(CHROME));
const tokensOf = (container) => (container.getAttribute("editable") ?? container.getAttribute("clay-editable") ?? "").split(/\s+/);
const optionsFor = (container) => ({ inline: true, keepTextShape: true, toolbarOnSelect: true, toolbar: tokensOf(container).includes("no-toolbar") ? false : TOOLBAR });

// Moving the editor from one block to another is not an edit: the mount, the strip
// and the zero-width cleanup Squire does on blur stay out of history.
const quietly = (fn) => {
  const hub = window.clay?.Mutation;
  if (typeof hub?.pause !== "function") return fn();
  hub.pause();
  try {
    return fn();
  } finally {
    hub.resume();
  }
};

// The undo commit for one structural step, and the id of the entry it made (null
// when it changed nothing, or the page has no undo).
function step(label, fn) {
  const undo = window.clay?.undo;
  if (typeof undo?.commit !== "function") return { result: fn(), id: null };
  const before = undo.history.at(-1)?.id ?? null;
  let result;
  undo.commit(label, () => { result = fn(); });
  const id = undo.history.at(-1)?.id ?? null;
  return { result, id: id !== before ? id : null };
}

function caretOffset(block) {
  const selection = block.ownerDocument.getSelection();
  if (!selection?.rangeCount || !block.contains(selection.anchorNode)) return 0;
  return textOffset(block, selection.anchorNode, selection.anchorOffset);
}

function place(block, point) {
  if (!point) return;
  block.ownerDocument.getSelection()?.collapse(point.node, point.offset);
}

// The caret position under a screen point, inside `block`, or null.
function pointUnder(block, x, y) {
  const doc = block.ownerDocument;
  const position = doc.caretPositionFromPoint?.(x, y);
  const range = position ? null : doc.caretRangeFromPoint?.(x, y);
  const node = position ? position.offsetNode : range?.startContainer;
  const offset = position ? position.offset : range?.startOffset;
  return node && block.contains(node) ? { node, offset } : null;
}

// Up and Down land in the next block at the caret's own horizontal spot, on its
// last line going up and its first line going down.
function pointFrom(block, x, up) {
  const box = block.getBoundingClientRect();
  if (!box.height) return null;
  return pointUnder(block, Math.min(Math.max(x, box.left + 1), box.right - 1), up ? box.bottom - 2 : box.top + 2);
}

let session = null;

function createSession(root) {
  return { root, admitted: false, block: null, container: null, leaving: null, selected: null, typing: false, overlay: null, steps: new Map(), off: [], undo: null };
}

function mount(record, block, container, point) {
  if (record.block === block) {
    place(block, point);
    return;
  }
  const previous = record.block;
  const previousContainer = record.container;
  const mounted = quietly(() => {
    record.block = block;
    record.container = container;
    const editor = new host.RichClay(block, optionsFor(container));
    if (editor.unsupported) {
      // A block richclay refuses (one holding its own editable field) gets no editor,
      // and the previous block keeps its own.
      host.RichClay.stripElement(block);
      record.block = previous;
      record.container = previousContainer;
      return false;
    }
    block.addEventListener("richclay:unmount", () => gone(record, block), { once: true });
    block.focus({ preventScroll: true });
    place(block, point);
    if (previous) host.RichClay.stripElement(previous);
    return true;
  });
  if (!mounted) return;
  record.typing = true;
  record.overlay?.show("focus", block);
}

// The editor went away. When the layer asked (`unmount`), the block is done. Otherwise
// something else ended it: undo removed the block, the page left Edit, or a live sync
// update stripped the editor from the block the person is typing in. A block still on
// the page in an admitted session gets its editor back, with the caret where it was.
function gone(record, block) {
  if (record.block !== block) return;
  const asked = record.leaving === block;
  const offset = asked ? 0 : caretOffset(block);
  record.leaving = null;
  record.block = null;
  record.overlay?.show("focus", null);
  if (asked) return;
  queueMicrotask(() => {
    if (!record.admitted || record.block || !block.isConnected) return;
    const container = block.closest(BLOCKS);
    if (container && isBlockField(block)) mount(record, block, container, pointAt(block, offset));
  });
}

function unmount(record) {
  record.typing = false;
  const block = record.block;
  if (!block) return;
  record.leaving = block;
  quietly(() => host.RichClay.stripElement(block));
  gone(record, block);
}

function select(record, unit) {
  record.selected = unit;
  record.overlay?.show("selected", unit);
}

function onPointerDown(record, event) {
  if (!record.admitted || event.button !== 0 || inChrome(event)) return;
  const container = event.target.closest?.(BLOCKS);
  const hit = container && blockOf(event.target, container);
  select(record, null);
  if (!hit) return unmount(record);
  if (hit.media) {
    unmount(record);
    const unit = unitOf(hit.block, container);
    return select(record, canRepeat(unit) ? unit : hit.block);
  }
  // A touch mounts on the click that ends a tap, so a scroll never opens the keyboard.
  if (hit.block !== record.block && event.pointerType !== "touch") mount(record, hit.block, container);
}

// A plain click on a link in a block would leave the page; Cmd or Ctrl still opens it.
function onClick(record, event) {
  if (!record.admitted || inChrome(event)) return;
  const container = event.target.closest?.(BLOCKS);
  const hit = container && blockOf(event.target, container);
  if (!hit) return;
  if (event.target.closest("a[href]") && !event.metaKey && !event.ctrlKey && !event.shiftKey) event.preventDefault();
  if (hit.media) return;
  if (hit.block !== record.block) mount(record, hit.block, container);
  const selection = hit.block.ownerDocument.getSelection();
  if (!selection?.rangeCount || !hit.block.contains(selection.anchorNode)) place(hit.block, pointUnder(hit.block, event.clientX, event.clientY) ?? pointAt(hit.block, Infinity));
}

// Focus that moves to a page control or another field ends the block's editor and
// the highlight. Focus in ClayJS's own interface keeps both.
function onFocusIn(record, event) {
  if (inChrome(event)) return;
  if (record.block && !record.block.contains(event.target)) unmount(record);
  if (record.selected && !record.selected.contains(event.target)) select(record, null);
}

// A key typed in ClayJS's own interface, or in a field that is not the mounted block,
// is never a key for the highlighted block.
function typesElsewhere(record, event) {
  if (inChrome(event)) return true;
  const target = event.composedPath()[0];
  if (target?.nodeType !== 1 || record.block?.contains(target)) return false;
  return target.matches("input, textarea, select") || Boolean(target.closest('[contenteditable]:not([contenteditable="false"])'));
}

function onKeyDown(record, event) {
  if (!record.selected || MODIFIERS.has(event.key) || typesElsewhere(record, event)) return;
  if (event.key === "Escape") return select(record, null);
  if ((event.key === "Backspace" || event.key === "Delete") && !record.block) {
    event.preventDefault();
    const unit = record.selected;
    select(record, null);
    step("Delete", () => removeUnit(unit, unit.closest(BLOCKS)));
    return;
  }
  // The second Backspace or Delete arrives as a richclay:edge and removes it there.
  if (event.key !== "Backspace" && event.key !== "Delete") select(record, null);
}

function onEdge(record, event) {
  const block = event.target;
  if (!record.admitted || block !== record.block) return;
  const container = record.container;
  const { key, range, atStart, atEnd, rect, repeat } = event.detail;
  if (ARROWS.has(key)) return move(record, event, block, container, key, rect);
  const before = { block, offset: caretOffset(block) };
  const label = key === "Enter" ? "New block" : "Delete";
  const { result, id } = step(label, () => {
    const done = key === "Enter" ? enter(block, container, range, { atStart, atEnd }) : edge(block, container, key === "Backspace", record.selected, repeat);
    if (!done?.join) return done;
    const [into, from] = done.join;
    mount(record, into, container, null);
    return join(into, from, container);
  });
  if (!result) return;
  event.preventDefault();
  if (result.stay) return;
  select(record, result.select ?? null);
  if (result.block) {
    mount(record, result.block, container, pointAt(result.block, result.offset));
    if (id) record.steps.set(id, { before, after: { block: result.block, offset: result.offset } });
  }
}

function move(record, event, block, container, key, rect) {
  const blocks = blocksIn(container).filter((entry) => !entry.media);
  const at = blocks.findIndex((entry) => entry.block === block);
  const back = key === "ArrowUp" || key === "ArrowLeft";
  const next = blocks[at + (back ? -1 : 1)]?.block;
  if (!next) return;
  event.preventDefault();
  const vertical = key === "ArrowUp" || key === "ArrowDown";
  mount(record, next, container, (vertical && rect && pointFrom(next, rect.left, back)) || pointAt(next, back ? Infinity : 0));
}

// After an undo or redo, the caret goes back into the block it belongs to, mounting
// that block, but only when the person was typing in a block when they asked.
function onReplay(record, receipt) {
  if (!receipt?.ok || !record.typing) return;
  const own = record.steps.get(receipt.entryId);
  const hint = receipt.caret;
  const target = own
    ? own[receipt.direction === "redo" ? "after" : "before"]
    : hint?.root ? { block: hint.root, offset: hint.textOffset } : null;
  const block = target?.block;
  const container = block?.isConnected && block.closest(BLOCKS);
  if (!container || !isBlockField(block)) return;
  mount(record, block, container, pointAt(block, target.offset));
}

// A block that a structural step holds reads the same to undo whether its editor is
// mounted or not: the content it would save.
const blockForm = (node, parent) => (isBlockField(node, parent) ? host.fieldForm(node) : undefined);

function follow(record) {
  const undo = window.clay?.undo;
  if (!record.admitted || !undo?.addDurableForm || record.undo?.engine === undo) return;
  unfollow(record);
  const replay = (receipt) => onReplay(record, receipt);
  const forget = undo.addDurableForm(blockForm);
  undo.on("undo", replay);
  undo.on("redo", replay);
  record.undo = { engine: undo, stop: () => { forget(); undo.off("undo", replay); undo.off("redo", replay); } };
}

function unfollow(record) {
  record.undo?.stop();
  record.undo = null;
}

function listen(record) {
  const doc = record.root.ownerDocument || record.root;
  const on = (target, type, handler, options) => {
    const listener = (event) => handler(record, event);
    target.addEventListener(type, listener, options);
    record.off.push(() => target.removeEventListener(type, listener, options));
  };
  on(doc, "pointerdown", onPointerDown, true);
  on(doc, "click", onClick, true);
  on(doc, "focusin", onFocusIn, true);
  on(doc, "keydown", onKeyDown, true);
  on(doc, "richclay:edge", onEdge, false);
  on(doc, "clay:undo-session", follow, false);
  on(doc, "clay:ready", follow, false);
}

// One edit session. `enable` starts listening and follows the page's undo; `quiesce`
// stops mounting; `resume` is the refused exit; `dispose` unmounts the block, removes
// the overlay and every listener, and forgets the steps.
function blocksLease(record) {
  return {
    enable() {
      if (record.admitted) return;
      record.admitted = true;
      record.overlay = createOverlay(record.root.ownerDocument || record.root);
      listen(record);
      follow(record);
    },
    quiesce() {
      record.admitted = false;
    },
    resume() {
      record.admitted = true;
    },
    dispose() {
      record.admitted = false;
      unmount(record);
      select(record, null);
      for (const off of record.off.splice(0)) off();
      unfollow(record);
      record.overlay?.remove();
      record.overlay = null;
      record.steps.clear();
      if (session === record) session = null;
    },
  };
}

const isStale = (context) => Boolean(context?.signal?.aborted || (typeof context?.isCurrent === "function" && !context.isCurrent()));

export function blocksParticipant(root = document) {
  return {
    id: "clay:blocks",
    order: 360,
    async prepare(context = {}) {
      if (context.initial === true) return adopt();
      await borrow();
      if (isStale(context)) throw Object.assign(new Error("clay:blocks prepared for a stale generation"), { code: "stale-document" });
      return blocksLease(session || (session = createSession(root)));
    },
  };
}

async function adopt() {
  const lease = await ready;
  return { enable() {}, quiesce: () => lease?.quiesce(), resume: () => lease?.resume(), dispose: () => lease?.dispose() };
}

async function init() {
  if (!startsAtImport()) return null;
  const lease = await blocksParticipant().prepare();
  lease.enable();
  return lease;
}

const ready = init();

export { init, ready };
export { blocksParticipant as modeParticipant };
export default init;
