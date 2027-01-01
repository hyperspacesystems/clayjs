import { inOrder } from "./deck-doc.js";

// The lines between the columns of the chosen table. Dragging one makes the column at one side of it wider
// and the one at the other side narrower; the table keeps its width.
//   over       the element over the slide that they are in
//   table()    the table they are for, as { el, place, node }, or null
//   commit(actions)
const LEAST = 0.03; // of the table
const WIDTH = "css:width";

export function createRails({ over, table, commit }) {
  const doc = over.ownerDocument;
  const win = doc.defaultView;
  const box = doc.createElement("div");
  over.append(box);
  let drag = null;

  const widthsOf = (el) => [...(el.rows[0]?.cells ?? [])].map((cell) => cell.getBoundingClientRect().width);
  const colsIn = (el) => [...el.querySelectorAll(":scope > colgroup > col")];

  function draw() {
    const now = table();
    const cells = now && !now.node.props.r ? [...(now.el.rows[0]?.cells ?? [])] : [];
    while (box.children.length > Math.max(0, cells.length - 1)) box.lastChild.remove();
    if (cells.length < 2) return;
    const zero = over.getBoundingClientRect();
    const { top, height } = now.el.getBoundingClientRect();
    cells.slice(0, -1).forEach((cell, at) => {
      const rail = box.children[at] ?? box.appendChild(doc.createElement("div"));
      rail.className = "rail";
      rail.dataset.rail = at;
      rail.style.cssText = `left:${cell.getBoundingClientRect().right - zero.left}px;top:${top - zero.top}px;height:${height}px`;
    });
  }

  function show(el, shares) {
    colsIn(el).forEach((col, at) => (col.style.width = shares[at] * 100 + "%"));
    draw();
  }
  function onMove(event) {
    if (event.pointerId !== drag.pointer) return;
    if (!event.buttons) return end(false);
    const { el, at, from, x, all } = drag;
    const pair = from[at] + from[at + 1];
    const first = Math.min(pair - LEAST, Math.max(LEAST, from[at] + (event.clientX - x) / all));
    drag.to = from.map((one, n) => (n === at ? first : n === at + 1 ? pair - first : one));
    show(el, drag.to);
  }
  function end(keep) {
    const { el, place, to } = drag;
    win.removeEventListener("pointermove", onMove);
    win.removeEventListener("pointerup", onUp);
    win.removeEventListener("pointercancel", onLost);
    win.removeEventListener("keydown", onKey, true);
    drag = null;
    const now = table();
    if (!now || now.place.obj !== place.obj) return;
    const cols = inOrder(now.node.grid.cols);
    // The view thinks that the widths are as the deck says.
    colsIn(el).forEach((col, at) => (cols[at]?.[1].props[WIDTH] ? (col.style.width = cols[at][1].props[WIDTH]) : col.style.removeProperty("width")));
    if (keep && to && cols.length === to.length) commit(cols.map(([col], at) => ({ t: "set", ...place, col, props: { [WIDTH]: Math.round(to[at] * 1e5) / 1e3 + "%" } })));
    draw();
  }
  const onUp = (event) => event.pointerId === drag.pointer && end(true);
  const onLost = (event) => event.pointerId === drag.pointer && end(false);
  function onKey(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    end(false);
  }

  function onDown(event) {
    event.stopPropagation();
    if (event.button || drag || event.target.dataset.rail === undefined) return;
    const now = table();
    if (!now) return;
    const widths = widthsOf(now.el);
    const all = widths.reduce((sum, one) => sum + one, 0);
    if (!all) return;
    drag = { ...now, pointer: event.pointerId, at: Number(event.target.dataset.rail), x: event.clientX, all, from: widths.map((one) => one / all), to: null };
    win.addEventListener("pointermove", onMove);
    win.addEventListener("pointerup", onUp);
    win.addEventListener("pointercancel", onLost);
    win.addEventListener("keydown", onKey, true);
  }
  // The words somebody types in keep the keys.
  const onMouse = (event) => (event.preventDefault(), event.stopPropagation());
  box.addEventListener("pointerdown", onDown);
  box.addEventListener("mousedown", onMouse);

  return {
    draw: () => !drag && draw(),
    hide: () => box.replaceChildren(),
    dispose: () => box.remove(),
  };
}

export const RAILS_CSS = `
.rail { position: absolute; box-sizing: border-box; width: 0; pointer-events: auto; cursor: col-resize; touch-action: none; }
.rail::after { content: ""; position: absolute; inset: 0 -5px; }
@media (pointer: coarse) { .rail::after { inset: 0 -11px; } }
`;
