import { bevelButton } from "../ui/bevel-controls.js";
import { dismissOf, onPressBeside } from "../ui/bevel-dialog.js";
import { mountEditorUI } from "../ui/editor-ui.js";
import { isCovered, standOver, stepDown, wasCovered } from "../ui/standing.js";
import { set } from "../lib/hostile-css.js";
import { deepActiveElement } from "../dom/active-element.js";
import { isComposing } from "./keys.js";

// What opens over an app: a dialog in the middle of the page, and a panel beside its button. Both
// keep Tab inside and close on Escape and on a press outside, while nothing stands over them (standing.js).

const STOPS = 'button, input:not([type="hidden"]), select, textarea, a[href], [tabindex="0"]';
// A library draws its fields and buttons in elements of its own, or such an element takes the keys itself. What has the
// keys now is one of them too.
const stopsIn = (box, active) =>
  [...box.querySelectorAll("*")].filter((el) => !el.disabled && !el.closest("[hidden]") && el.getAttribute("aria-disabled") !== "true").flatMap((el) => {
    const inner = el.shadowRoot ? stopsIn(el.shadowRoot, active) : [];
    return el === active || (!inner.length && el.matches(STOPS) && el.tabIndex >= 0) ? [el, ...inner] : inner;
  });

// Where Undo is for what somebody typed.
const WRITTEN = "textarea, [contenteditable]:not([contenteditable='false']), input:not([type='checkbox'], [type='radio'], [type='range'], [type='color'], [type='file'], [type='button'], [type='submit'])";

function keepTab(box, event, everyStop = false) {
  const active = deepActiveElement(box.ownerDocument);
  const stops = stopsIn(box, active);
  if (!stops.length) return;
  event.stopPropagation();
  const at = stops.indexOf(active);
  const last = stops.length - 1;
  let next = null;
  if (at === -1) next = 0;
  else if (event.shiftKey && at === 0) next = last;
  else if (!event.shiftKey && at === last) next = 0;
  else if (everyStop) next = at + (event.shiftKey ? -1 : 1);
  if (next === null) return;
  event.preventDefault();
  stops[next].focus();
}

// Shows a dialog (`shell` is a bevelDialog() whose body the app has filled) and settles it once:
// onConfirm for its main button or Enter, onCancel for every other way out. With no confirmLabel the
// dialog only tells the person something, and its one button is Close. allow() is asked before the dialog closes
// for its main button, and can say no, or promise an answer: what somebody wrote is still there then. Until the answer
// comes nobody can write, because those words would go with the dialog.
export function mountDialog(doc, shell, { name, title, confirmLabel = null, confirmVariant = "primary", allow = null, onConfirm, onCancel, getReturnFocus, container = null }) {
  shell.root.setAttribute("sap-ignore", "");
  shell.heading.textContent = title;
  shell.panel.setAttribute("aria-label", title);

  const look = { theme: shell.theme, parts: ["dialog.button"], labelParts: ["dialog.buttonLabel"] };
  const cancelBtn = bevelButton(confirmLabel ? "Cancel" : "Close", { ...look, variant: confirmLabel ? "default" : "primary", onClick: () => settle(false) });
  const confirmBtn = confirmLabel ? bevelButton(confirmLabel, { ...look, variant: confirmVariant }) : null;
  if (confirmBtn) confirmBtn.type = "submit";
  shell.footer.append(cancelBtn, ...(confirmBtn ? [confirmBtn] : []));

  let done = false;
  let asking = false;
  let detach = null;

  function onKeyDown(event) {
    if (isCovered(shell.root) || isComposing(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      settle(false);
    } else if (event.key === "Tab") keepTab(shell.panel, event);
    // The browser's own Undo would find what was typed in the page behind.
    else if ((event.metaKey || event.ctrlKey) && /^[zy]$/i.test(event.key) && !event.composedPath()[0].closest?.(WRITTEN)) event.preventDefault();
  }

  function settle(confirmed) {
    if (done) return;
    done = true;
    doc.removeEventListener("keydown", onKeyDown, true);
    const host = shell.root.getRootNode().host;
    const isUnder = isCovered(shell.root);
    detach();
    if (!host?.shadowRoot.querySelector("[data-clay-modal]")) host?.removeAttribute("data-clay-dialog");
    if (!isUnder) getReturnFocus?.()?.focus?.();
    if (confirmed) onConfirm?.();
    else onCancel?.();
  }

  shell.close?.addEventListener("click", () => settle(false));
  shell.panel.addEventListener("submit", (event) => {
    // A small form in the dialog that the app handles itself.
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (!confirmBtn || !allow) return settle(Boolean(confirmBtn));
    if (asking) return;
    const said = allow();
    if (typeof said?.then !== "function") return void (said && settle(true));
    const had = shell.root.getRootNode().activeElement;
    const wait = (on) => {
      asking = on;
      shell.body.toggleAttribute("inert", on);
      confirmBtn.setDisabled(on);
    };
    wait(true);
    said.then((yes) => yes && settle(true)).finally(() => {
      wait(false);
      if (!done) had?.focus?.();
    });
  });
  onPressBeside(shell, () => settle(false));
  doc.addEventListener("keydown", onKeyDown, true);
  dismissOf.set(shell.root, () => settle(false));

  shell.root.setAttribute("aria-hidden", "false");
  if (container) {
    container.append(shell.root);
    detach = () => shell.root.remove();
  } else {
    detach = mountEditorUI({ name, content: shell.root, parent: doc.body, attributes: { "sap-ignore": "" } }).remove;
  }

  // Undo would take back what is behind the dialog (plugins/undo.js).
  const host = shell.root.getRootNode().host;
  host?.setAttribute("data-clay-dialog", "");
  return { shell, confirmBtn, cancelBtn, close: () => settle(false) };
}

// The box a panel hangs from: an element's, or one given as { left, top, width, height }. Null when
// the element is not on the screen.
export function anchorRect(anchor) {
  const box = anchor?.getBoundingClientRect?.();
  if (box) return box.width > 0 || box.height > 0 || box.left !== 0 || box.top !== 0 ? box : null;
  if (typeof anchor?.left !== "number" || typeof anchor.top !== "number") return null;
  const { left, top, width = 0, height = 0 } = anchor;
  return { left, top, right: left + width, bottom: top + height, width, height };
}

// Places a fixed panel below `rect`, or above it when there is more room there, inside the window.
// `beside`: a thing more than `tall` high (a chart, a picture) keeps its panel at its side when there is room, so
// the panel does not cover what it changes.
export function placePanel(panel, rect, { width: wanted = 300, maxHeight: cap = 480, beside = false, tall = 120 } = {}) {
  const win = panel.ownerDocument.defaultView;
  const vw = win.innerWidth || 1024;
  const vh = win.innerHeight || 768;
  const width = Math.min(wanted, Math.max(180, vw - 16));
  const put = (left, top, maxHeight) => {
    for (const [prop, value] of Object.entries({ left, top, width, "max-height": maxHeight })) set(panel, prop, `${value}px`);
  };

  const roomRight = vw - rect.right - 8;
  const roomLeft = rect.left - 8;
  if (beside && rect.height > tall && Math.max(roomRight, roomLeft) >= width + 4) {
    const top = Math.max(8, Math.min(rect.top, vh - Math.min(panel.scrollHeight || 320, cap) - 8));
    put(roomRight >= width + 4 ? rect.right + 6 : Math.max(8, rect.left - width - 6), top, Math.min(cap, Math.max(120, vh - top - 8)));
    return;
  }
  const roomBelow = vh - rect.bottom - 8;
  const roomAbove = rect.top - 8;
  const below = roomBelow >= 160 || roomBelow >= roomAbove;
  const maxHeight = Math.min(cap, Math.max(120, below ? roomBelow : roomAbove));
  const top = below ? rect.bottom + 4 : Math.max(8, rect.top - 4 - Math.min(panel.scrollHeight || maxHeight, maxHeight));
  put(Math.max(8, Math.min(rect.left, vw - width - 8)), top, maxHeight);
}

// Listens for what closes an open panel: onClose(true) on Escape, when the keys go back to the app,
// and onClose(false, event) on a press outside. onKey gets every other key. `everyStop`: Tab goes to each
// control in turn, the buttons too, which Safari passes over on its own. isOwn(path): a press on these elements
// is no press outside, such as one on the button that opened the panel. Returns what stops it.
export function guardPanel(panel, { onClose, onKey = null, everyStop = false, isOwn = () => false }) {
  const doc = panel.ownerDocument;
  function onPress(event) {
    if (wasCovered(panel)) return;
    const path = event.composedPath();
    if (!path.includes(panel) && !isOwn(path)) onClose(false, event);
  }
  function onKeyDown(event) {
    if (isCovered(panel) || isComposing(event)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    } else if (event.key === "Tab") keepTab(panel, event, everyStop);
    else onKey?.(event);
  }
  const heard = [["mousedown", onPress], ["pointerdown", onPress], ["keydown", onKeyDown]];
  set(panel, "z-index", `${standOver(panel, panel.style.zIndex)}`);
  for (const [type, fn] of heard) doc.addEventListener(type, fn, true);
  return () => {
    stepDown(panel);
    for (const [type, fn] of heard) doc.removeEventListener(type, fn, true);
  };
}
