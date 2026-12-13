import { isDraftMode } from "./is-edit-mode.js";
import { keptMode, insideKept, KEPT_SELECTOR, STRIP_FROM_SAVE, SNAPSHOT_REMOVE_SELECTOR, FREEZE_SELECTOR } from "../lib/region-policy.js";
import { hasOwnedRegions, onOwnedRegister } from "../lib/owned-regions.js";
import { toastPersistent, dismissPersistent } from "../ui/toast-lazy.js";

// In a file that saves only its marked parts (<html save="marked">), work done anywhere
// else stays in this tab. This tells the owner when that happens through a person's own
// action (typing in editable text, a drag into a sortable list, pressing save with nothing
// marked changed), and tells the author about marking mistakes in the console. It never
// listens to mutations to warn the owner: scripts redraw unmarked parts all the time.

export const OUTSIDE_TEXT = "Edits here won't be saved.";
export const UNMATCHED_TEXT = "Some added or removed parts stay unsaved. They need a kept container.";
const GESTURE_MS = 1000;
const QUIET = `${STRIP_FROM_SAVE}, ${SNAPSHOT_REMOVE_SELECTOR}, ${FREEZE_SELECTOR}, clay-editor-ui`;

const warned = new WeakSet();
const warnedParents = new WeakSet();
let lastGesture = -Infinity;
let touchedOutside = false;
let changedBeforeGesture = false;
let unmatchedShown = false;
let authored = false;
let observer = null;
let narrowed = false;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const editing = () => window.clay?.isEditMode === true;
const outside = (el) => !!el && el.nodeType === 1 && !insideKept(el) && !el.closest(QUIET);

// A quiet region inside a kept part (frozen, removed, editor chrome) is not the author's
// markup, so what changes there says nothing about a script drawing the kept part. The
// kept part itself is the boundary: it carries the same save capability QUIET matches.
const quietBelow = (el) => {
  for (let node = el; node && !node.matches(KEPT_SELECTOR); node = node.parentElement) {
    if (node.matches(QUIET)) return true;
  }
  return false;
};

function warn(key) {
  if (warned.has(key)) return;
  warned.add(key);
  dismissPersistent(OUTSIDE_TEXT);
  void toastPersistent(OUTSIDE_TEXT, "warning");
  console.warn("clayjs: this edit is outside every part marked save, so it will not be saved. Mark the element (or a container around it) with save:", key);
}

export function noteGesture(event) {
  if (!event.isTrusted) return;
  lastGesture = now();
  if (!observer || narrowed) return;
  narrowed = true;
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

export function onBeforeInput(event) {
  if (!event.isTrusted || !editing()) return;
  const el = event.target;
  if (!el || el.nodeType !== 1 || !el.isContentEditable || el.matches("input, textarea")) return;
  if (!outside(el)) return;
  touchedOutside = true;
  warn(el);
}

export function onSorted(event) {
  if (!editing()) return;
  const to = event.detail && event.detail.to;
  if (now() - lastGesture > GESTURE_MS) return;
  if (!outside(to)) return;
  touchedOutside = true;
  warn(to);
}

export function onSaveSkipped(event) {
  if (!editing() || !event.detail || event.detail.explicit !== true || !touchedOutside) return;
  touchedOutside = false;
  dismissPersistent(OUTSIDE_TEXT);
  void toastPersistent(OUTSIDE_TEXT, "warning");
}

export function onSaved() {
  touchedOutside = false;
}

export function onUnmatched(event) {
  const detail = event.detail || {};
  console.warn("clayjs: a save left out parts marked save that it could not place in the stored file. Added:", detail.elements || [], "Removed (ids):", detail.removed || []);
  if (unmatchedShown) return;
  unmatchedShown = true;
  void toastPersistent(UNMATCHED_TEXT, "warning");
}

// Script writes: a marked element inserted under an unmarked parent is never saved, and a
// kept part a script changed before anyone touched the page is saved on the next save.
export function onRecords(records) {
  for (const record of records) {
    const target = record.target && record.target.nodeType === 1 ? record.target : record.target?.parentElement;
    if (target && quietBelow(target)) continue;
    if (record.type === "childList") {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || !node.matches(KEPT_SELECTOR)) continue;
        const parent = node.parentElement;
        if (!parent || insideKept(parent) || parent.closest(QUIET) || warnedParents.has(parent)) continue;
        warnedParents.add(parent);
        console.warn("clayjs: an element marked save was added inside an element that is not marked, so it will not be saved. Mark the container with save instead:", parent);
      }
    }
    if (authored && !changedBeforeGesture && lastGesture === -Infinity && insideKept(record.target)) {
      changedBeforeGesture = true;
      console.warn("clayjs: a script changed a part marked save before anyone edited the page, so the next save writes that change into the file. If the script draws it on every load, keep that markup out of the marked part:", record.target);
    }
  }
}

function sameSignature(a, b) {
  if (a.localName !== b.localName || a.attributes.length !== b.attributes.length) return false;
  for (const { name, value } of a.attributes) if (b.getAttribute(name) !== value) return false;
  return true;
}

// The checks an author needs once per edit boot.
export function bootChecks(doc = document) {
  const root = doc.documentElement;
  const markedRoots = [root.matches("[editable], [clay-editable], [persist], [clay-persist]") ? root : null, doc.head?.matches(KEPT_SELECTOR) ? doc.head : null, doc.body?.matches(KEPT_SELECTOR) ? doc.body : null].filter(Boolean);
  if (markedRoots.length) console.error("clayjs: html, head and body cannot be marked save in a file with save=\"marked\"; every save will be refused. Mark the parts inside them instead:", markedRoots);
  const top = [...doc.querySelectorAll(KEPT_SELECTOR)].filter((el) => !el.parentElement?.closest(KEPT_SELECTOR));
  const ids = new Map();
  for (const el of top) if (el.id) ids.set(el.id, (ids.get(el.id) || 0) + 1);
  const dupes = [...ids].filter(([, n]) => n > 1).map(([id]) => id);
  if (dupes.length) console.error("clayjs: two parts marked save share an id, so every save will be refused. Give each one its own id:", dupes);
  const twins = top.filter((el) => !el.id && [...(el.parentElement?.children || [])].some((sib) => sib !== el && sameSignature(sib, el) && top.includes(sib)));
  if (twins.length) console.warn("clayjs: parts marked save with no id sit next to identical siblings; give each an id so a save can always tell them apart:", twins);
  if (hasOwnedRegions()) console.error("clayjs: a block editor or sheet region cannot be used in a file with save=\"marked\" yet; every save will be refused.");
  const loose = [...doc.querySelectorAll('[contenteditable]:not([contenteditable="false"])')].filter((el) => outside(el) && !el.closest("[cms-template]"));
  if (loose.length) console.warn("clayjs: these editable areas are outside every part marked save, so edits in them will not be saved:", loose);
  return { markedRoots, dupes, twins, loose };
}

export function sourceCheck() {
  if (!window.clay?.plugins?.includes("source")) console.error("clayjs: a file with save=\"marked\" needs the source plugin (remove exclude=source); every save will be refused without it.");
}

let started = false;
export function startKeptNotice() {
  if (started || isDraftMode || !keptMode()) return;
  started = true;
  for (const type of ["pointerdown", "pointerup", "keydown", "keyup", "drop", "dragend", "touchend"]) document.addEventListener(type, noteGesture, true);
  document.addEventListener("beforeinput", onBeforeInput, true);
  document.addEventListener("clay:sorted", onSorted);
  document.addEventListener("clay:save-skipped", onSaveSkipped);
  document.addEventListener("clay:save-saved", onSaved);
  document.addEventListener("clay:kept-unmatched", onUnmatched);
  const run = () => {
    bootChecks();
    observer = new MutationObserver(onRecords);
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    let ownedWarned = false;
    onOwnedRegister(() => {
      if (ownedWarned || !hasOwnedRegions()) return;
      ownedWarned = true;
      console.error("clayjs: a block editor or sheet region cannot be used in a file with save=\"marked\" yet; every save will be refused.");
    });
    const whenReady = () => {
      authored = true;
      sourceCheck();
    };
    Promise.resolve(window.clay?.ready).then(whenReady, whenReady);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run, { once: true });
  else run();
}

startKeptNotice();
