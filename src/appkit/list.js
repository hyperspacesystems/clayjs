import { bevelBox, setShown } from "../ui/bevel-controls.js";
import { TOKENS } from "../ui/bevel.js";
import { set } from "../lib/hostile-css.js";

// How the pages of a file are moved and asked about, the same for a sheet's tabs at the bottom and for the
// slides at the side. The app draws the buttons and says what a press on one does. This file knows a drag, a
// right click, a long press and the Menu key.
//   holder    the element with the buttons, positioned, so the mark for a drop can be put in it
//   attr      the attribute that says which page a button is for
//   down()    true when the pages stand under one another
//   scroller  what scrolls when a page is dragged to its edge
//   onOpen(id)                 a double click
//   onMenu(id, button, x, y)   its menu: at a place on the screen, or 0, 0 when it was asked for by key
//   onMove(id, by, gap)        it was dragged that many places on, or back when by is less than 0. gap is how many
//                              pages stood before the place where it was let go
const LONG_PRESS_MS = 420;
const SLOP = 6; // a press that moves less is a click
const EDGE = 28; // how near the edge a drag begins to scroll, and how far each time
const STEP = 12;

export function createList({ holder, attr, win, theme, tone, down = () => false, scroller = holder, onOpen = null, onMenu = null, onMove = null }) {
  let longPress = null;
  let drag = null;
  let scrolling = null;

  const mark = bevelBox("div", ["position:absolute", "pointer-events:none", `background:${tone("accent", TOKENS.brass)}`], { theme });
  mark.setAttribute("data-list-drop", "");
  mark.setAttribute("aria-hidden", "true");
  setShown(mark, false);

  const buttonOf = (event) => event.target?.closest?.(`[${attr}]`) ?? null;
  const buttons = () => [...holder.querySelectorAll(`[${attr}]`)];
  const idOf = (button) => button.getAttribute(attr);

  function stopLongPress() {
    clearTimeout(longPress);
    longPress = null;
  }
  function stopScrolling() {
    clearInterval(scrolling);
    scrolling = null;
  }
  function endDrag() {
    drag = null;
    stopScrolling();
    setShown(mark, false);
  }

  // The gap the pointer is over: 0 is before the first page, n after the last.
  function slotAt({ x, y }) {
    return buttons().filter((button) => {
      const { left, top, width, height } = button.getBoundingClientRect();
      return down() ? y > top + height / 2 : x > left + width / 2;
    }).length;
  }

  function showDrop() {
    drag.slot = slotAt(drag.at);
    const all = buttons();
    const [next, last] = [all[drag.slot], all.at(-1)];
    const [from, size] = down() ? ["offsetTop", "offsetHeight"] : ["offsetLeft", "offsetWidth"];
    const at = next ? next[from] - 2 : last ? last[from] + last[size] : 0;
    const place = down() ? { top: `${at}px`, left: "2px", right: "2px", bottom: "auto", height: "2px", width: "auto" } : { left: `${at}px`, top: "2px", bottom: "2px", right: "auto", width: "2px", height: "auto" };
    for (const [name, value] of Object.entries(place)) set(mark, name, value);
    if (!mark.isConnected) holder.append(mark);
    setShown(mark, true);
  }

  function scrollAtEdge() {
    const box = scroller.getBoundingClientRect();
    const [at, from, to] = down() ? [drag.at.y, box.top, box.bottom] : [drag.at.x, box.left, box.right];
    const by = at < from + EDGE ? -STEP : at > to - EDGE ? STEP : 0;
    stopScrolling();
    if (!by || to - from < EDGE * 3) return;
    scrolling = setInterval(() => {
      scroller[down() ? "scrollTop" : "scrollLeft"] += by;
      showDrop();
    }, 30);
  }

  function onDown(event) {
    const button = buttonOf(event);
    if (!button || (event.button !== undefined && event.button !== 0)) return;
    stopLongPress();
    const at = { x: event.clientX ?? 0, y: event.clientY ?? 0 };
    const mouse = event.pointerType === "mouse";
    // A finger that scrolls the list never moves a page: its menu has the moves.
    drag = mouse ? { id: idOf(button), pointer: event.pointerId, from: at, at, moved: false, slot: -1 } : null;
    if (mouse) return;
    longPress = setTimeout(() => {
      longPress = null;
      onMenu?.(idOf(button), button, at.x, at.y);
    }, LONG_PRESS_MS);
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag.at = { x: event.clientX ?? 0, y: event.clientY ?? 0 };
    if (!drag.moved) {
      if (Math.abs(down() ? drag.at.y - drag.from.y : drag.at.x - drag.from.x) < SLOP) return;
      drag.moved = true;
      stopLongPress();
      holder.setPointerCapture?.(event.pointerId);
    }
    showDrop();
    scrollAtEdge();
  }

  function onUp(event) {
    stopLongPress();
    const was = drag;
    endDrag();
    if (!was?.moved || event.pointerId !== was.pointer) return;
    const from = buttons().findIndex((button) => idOf(button) === was.id);
    const to = was.slot > from ? was.slot - 1 : was.slot;
    if (from !== -1 && to !== from) onMove?.(was.id, to - from, was.slot);
  }

  function onLost() {
    stopLongPress();
    endDrag();
  }

  const on = {
    mousedown: (event) => buttonOf(event) && event.preventDefault(),
    dblclick(event) {
      const button = buttonOf(event);
      if (!button) return;
      event.preventDefault();
      onOpen?.(idOf(button));
    },
    keydown(event) {
      const button = buttonOf(event);
      if (!button || !(event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey))) return;
      event.preventDefault();
      onMenu?.(idOf(button), button, 0, 0);
    },
    contextmenu(event) {
      const button = buttonOf(event);
      if (!button) return;
      stopLongPress();
      event.preventDefault();
      event.stopPropagation();
      onMenu?.(idOf(button), button, event.clientX ?? 0, event.clientY ?? 0);
    },
    pointerdown: onDown,
    pointermove: onPointerMove,
    pointerup: onUp,
    pointercancel: onLost,
    lostpointercapture: onLost,
    pointerout(event) {
      if (!buttonOf(event)?.contains(event.relatedTarget)) stopLongPress();
    },
  };
  for (const [type, fn] of Object.entries(on)) holder.addEventListener(type, fn);

  // Before a drag captures the pointer, a release off the list never reaches it.
  const onOutside = (event) => {
    if (drag && !event.composedPath?.().includes(holder)) endDrag();
  };
  win.addEventListener("pointerup", onOutside, true);
  win.addEventListener("pointercancel", onOutside, true);

  return {
    mark,
    // The app draws its buttons again.
    cancel: endDrag,
    dispose() {
      onLost();
      for (const [type, fn] of Object.entries(on)) holder.removeEventListener(type, fn);
      win.removeEventListener("pointerup", onOutside, true);
      win.removeEventListener("pointercancel", onOutside, true);
    },
  };
}
