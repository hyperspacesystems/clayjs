// The in-cell editor's size: at least its cell, as wide as its text up to the room it has
// to its right, then wrapping and growing down.

import { set } from "../lib/hostile-css.js";

export function editorBox({ cellWidth, textWidth, room }) {
  const most = Math.max(cellWidth, room);
  return { width: Math.min(most, Math.max(cellWidth, textWidth)), wrap: textWidth > most };
}

// Sizes the editor's field over the cells to its right. `slot` is the box the overlay
// layer keeps on the edited cell; `rightEdge` is the scroll area's right edge on screen.
// The field is a Bevel control, whose styles are all !important, so each size goes on as
// !important too: a plain style.width loses to them and the editor never grows.
export function fitEditor(field, slot, rightEdge) {
  const cell = slot.getBoundingClientRect();
  if (cell.width <= 0) return;
  set(field, "white-space", "pre");
  set(field, "width", "0px");
  const frame = field.offsetWidth - field.clientWidth;
  const box = editorBox({ cellWidth: cell.width, textWidth: field.scrollWidth + frame, room: rightEdge - cell.left });
  set(field, "width", `${box.width}px`);
  set(field, "white-space", box.wrap ? "pre-wrap" : "pre");
  set(field, "overflow-wrap", box.wrap ? "anywhere" : "normal");
  set(field, "height", "0px");
  set(field, "height", `${Math.max(cell.height, field.scrollHeight + (field.offsetHeight - field.clientHeight))}px`);
}
