import { TOKENS } from "../ui/bevel.js";

// A round mark at each thing that has a comment, with the initials of who began it. It sits beside the top
// right corner, clear of the handles, and never outside of what can be scrolled to.
//   pins()      [{ id, on, x, y, initials, color, label, now }]: now is the one that is open
//   onPress(id)
const SIZE = 26;
const BESIDE = 6;
const APART = 20;

export const pins = ({ pins: list, onPress }) => ({
  css: PINS_CSS,
  create({ over, rectOf, pointOf }) {
    const doc = over.ownerDocument;
    const box = doc.createElement("div");
    over.append(box);
    const made = new Map();

    function placeOf({ on, x, y }) {
      const thing = on === null ? null : rectOf(on);
      const { left, top } = thing ? { left: thing.left + thing.width + BESIDE, top: thing.top - SIZE / 2 } : pointOf(x, y);
      const most = Math.max(0, over.clientWidth - SIZE - 2);
      return { left: Math.min(most, Math.max(2, left)), top: Math.max(2, top) };
    }

    function draw() {
      const all = list();
      const ids = new Set(all.map(({ id }) => id));
      for (const [id, el] of made) if (!ids.has(id)) made.delete(id), el.remove();
      const taken = new Map();
      all.forEach((pin, at) => {
        let el = made.get(pin.id);
        if (!el) {
          el = doc.createElement("button");
          el.type = "button";
          el.className = "pin";
          el.addEventListener("click", () => onPress(pin.id));
          made.set(pin.id, el);
        }
        if (box.children[at] !== el) box.insertBefore(el, box.children[at] ?? null);
        const { left, top } = placeOf(pin);
        // Several at one thing stand under one another.
        const key = Math.round(left) + "," + Math.round(top);
        const before = taken.get(key) ?? 0;
        taken.set(key, before + 1);
        el.style.cssText = "left:" + left + "px;top:" + (top + before * APART) + "px;--pin:" + pin.color;
        if (el.textContent !== pin.initials) el.textContent = pin.initials;
        if (el.getAttribute("aria-label") !== pin.label) el.setAttribute("aria-label", (el.title = pin.label));
        el.setAttribute("aria-pressed", String(pin.now));
      });
    }

    // A press on one is not a press on what lies under it, and words somebody types in keep their place until
    // the comment opens.
    const stop = (event) => event.stopPropagation();
    for (const type of ["pointerdown", "mousedown", "dblclick"]) box.addEventListener(type, stop);
    draw();
    return { draw, dispose: () => box.remove() };
  },
});

const PINS_CSS = `
.pin { position: absolute; box-sizing: border-box; display: grid; place-items: center; width: ${SIZE}px; height: ${SIZE}px; margin: 0; padding: 0; border: 2px solid ${TOKENS.ground}; border-radius: 50% 50% 50% 0; background: var(--pin); color: #F6F7F9; font: 600 10px/1 system-ui, sans-serif; cursor: pointer; pointer-events: auto; touch-action: manipulation; user-select: none; -webkit-user-select: none; }
.pin::after { content: ""; position: absolute; inset: -4px; }
.pin:hover, .pin[aria-pressed="true"] { z-index: 1; }
.pin[aria-pressed="true"], .pin:focus-visible { outline: 2px solid var(--pin); outline-offset: 1px; }
@media (pointer: coarse) { .pin::after { inset: -11px; } }
`;
