// The in-cell editor's size: at least its cell, as wide as its text up to the room it has
// to its right, then wrapping and growing down.

export function editorBox({ cellWidth, textWidth, room }) {
  const most = Math.max(cellWidth, room);
  return { width: Math.min(most, Math.max(cellWidth, textWidth)), wrap: textWidth > most };
}

// Sizes the editor's field over the cells to its right. `slot` is the box the overlay
// layer keeps on the edited cell; `rightEdge` is the scroll area's right edge on screen.
export function fitEditor(field, slot, rightEdge) {
  const cell = slot.getBoundingClientRect();
  if (cell.width <= 0) return;
  field.style.whiteSpace = "pre";
  field.style.width = "0px";
  const frame = field.offsetWidth - field.clientWidth;
  const box = editorBox({ cellWidth: cell.width, textWidth: field.scrollWidth + frame, room: rightEdge - cell.left });
  field.style.width = `${box.width}px`;
  field.style.whiteSpace = box.wrap ? "pre-wrap" : "pre";
  field.style.overflowWrap = box.wrap ? "anywhere" : "normal";
  field.style.height = "0px";
  field.style.height = `${Math.max(cell.height, field.scrollHeight + (field.offsetHeight - field.clientHeight))}px`;
}
