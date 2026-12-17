import { startDrag } from "../../src/ui/drag-gesture.js";

/**
 * The one drag gesture behind every ClayJS grip: a mouse drags past four pixels, a
 * touch drags after holding still for a quarter second, a press that never drags is
 * a click, and Escape cancels a drag in progress. Layout is a browser's to prove;
 * these are the gesture's decisions, with synthetic pointer events.
 */

beforeEach(() => {
  Object.defineProperty(document, "scrollingElement", { configurable: true, value: document.documentElement });
  document.body.innerHTML = '<button id="grip" type="button">Grip</button>';
});

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const grip = () => document.getElementById("grip");

const ptr = (type, { x = 0, y = 0, pointerId = 1, pointerType = "mouse" } = {}) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  Object.defineProperty(e, "pointerId", { value: pointerId });
  Object.defineProperty(e, "pointerType", { value: pointerType });
  return e;
};

// Starts a gesture from a press at (100, 100) and records every callback by name.
function press(pointerType = "mouse") {
  const calls = [];
  const note = (name) => () => calls.push(name);
  const event = ptr("pointerdown", { x: 100, y: 100, pointerType });
  const s = startDrag({
    handle: grip(),
    event,
    onStart: note("start"),
    onMove: note("move"),
    onDrop: note("drop"),
    onClick: note("click"),
    onCancel: note("cancel"),
    onEnd: note("end"),
  });
  return { s, calls, event };
}

const to = (x, y, pointerType = "mouse") => grip().dispatchEvent(ptr("pointermove", { x, y, pointerType }));
const release = (x, y, pointerType = "mouse") => grip().dispatchEvent(ptr("pointerup", { x, y, pointerType }));

test("a mouse drags only past four pixels, and drops on release", () => {
  const { s, calls, event } = press();
  expect(event.defaultPrevented).toBe(true);
  to(103, 100);
  expect(s.active).toBe(false);
  expect(calls).toEqual([]);
  to(106, 100);
  expect(s.active).toBe(true);
  expect(calls).toEqual(["start", "move"]);
  release(106, 100);
  expect(calls).toEqual(["start", "move", "move", "end", "drop"]);
  to(140, 140);
  expect(calls).toHaveLength(5);
});

test("a press released without a drag is a click, never a drop", () => {
  const { calls } = press();
  to(102, 101);
  release(102, 101);
  expect(calls).toEqual(["end", "click"]);
});

test("a touch drags only after holding still for a quarter second", async () => {
  const held = press("touch");
  to(105, 100, "touch");
  expect(held.calls).toEqual([]);
  await wait(150);
  expect(held.s.active).toBe(false);
  await wait(150);
  expect(held.s.active).toBe(true);
  expect(held.calls).toEqual(["start", "move"]);
  held.s.stop();

  const scrolled = press("touch");
  to(100, 112, "touch");
  expect(scrolled.calls).toEqual(["end"]);
  await wait(300);
  expect(scrolled.calls).toEqual(["end"]);
});

test("Escape cancels a drag in progress, and the release after it drops nothing", () => {
  const { s, calls } = press();
  to(120, 100);
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  document.body.dispatchEvent(escape);
  expect(escape.defaultPrevented).toBe(true);
  expect(s.ended).toBe(true);
  expect(calls).toEqual(["start", "move", "end", "cancel"]);
  release(120, 100);
  expect(calls).toEqual(["start", "move", "end", "cancel"]);
});
