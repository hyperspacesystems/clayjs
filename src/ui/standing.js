import { pageCss } from "./page-css.js";

// What stands over the page now: dialogs, hanging panels and menus, whoever drew them. What opens later stands over
// what is there, and while it does, Escape, Tab and a press outside are for that one alone.
const standing = new Map(); // element -> z-index

// Returns the z-index to draw it with.
export function standOver(el, zIndex) {
  for (const other of standing.keys()) if (!other.isConnected) standing.delete(other);
  const z = Math.max(Number(zIndex) || 0, ...[...standing.values()].map((under) => under + 1));
  standing.set(el, z);
  for (const type of ["pointerdown", "mousedown"]) el.ownerDocument.defaultView.addEventListener(type, onPress, true);
  return z;
}
// For what stays on the page when it closes.
export const stepDown = (el) => standing.delete(el);
export const isCovered = (el) => [...standing].some(([other, z]) => other.isConnected && z > standing.get(el));
export const standsAnything = (but) => [...standing.keys()].some((el) => el !== but && el.isConnected);

// The press that closes a menu over a dialog is not one on the dialog, so a press asks what was covered when it began.
let covered = new Set();
let began = "";
function onPress({ type }) {
  // A mouse and a finger send pointerdown, and then mousedown for the same press.
  if (began !== "pointerdown" || type === began) covered = new Set([...standing.keys()].filter(isCovered));
  began = type === "pointerdown" ? type : "";
}
export const wasCovered = (el) => covered.has(el);

// Keeps the page still behind `over`, until somebody calls what this returns or `over` leaves the page. What is
// written on <body> itself would be in Undo, and in the file with the next save.
export function holdScroll(over) {
  const css = pageCss(over.ownerDocument);
  over.setAttribute("data-clay-holds-page", "");
  css.set("body:has([data-clay-holds-page]) { overflow: hidden !important; }");
  return css.remove;
}
