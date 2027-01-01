// What is selected on a stage (src/appkit/objects/selection.js).
import { createSelection } from "../../../src/appkit/objects/selection.js";

function stage(...things) {
  const list = things.map((one) => (typeof one === "string" ? { id: one } : one));
  let changes = 0;
  const selection = createSelection({ objects: () => list, onChange: () => changes++ });
  return { list, selection, changes: () => changes };
}
const pair = () => stage("back", { id: "a", group: "g" }, { id: "b", group: "g" }, "front");

test("a click takes one thing, Shift adds and takes away, and a click on nothing takes nothing", () => {
  const { selection } = stage("a", "b", "c");
  selection.press("b");
  expect(selection.ids()).toEqual(["b"]);
  selection.press("a", { add: true });
  expect(selection.ids()).toEqual(["a", "b"]);
  selection.press("b", { add: true });
  expect(selection.ids()).toEqual(["a"]);
  selection.press(null, { add: true });
  expect(selection.ids()).toEqual(["a"]);
  selection.press(null);
  expect(selection.ids()).toEqual([]);
});

// Bug it catches: dragging one of three selected things moves only that one.
test("pressing one of several keeps them all for a drag, and only a click without a drag goes to the one", () => {
  const { selection } = stage("a", "b", "c");
  selection.set(["a", "b"]);
  selection.press("a");
  expect(selection.ids()).toEqual(["a", "b"]);
  selection.again("a");
  expect(selection.ids()).toEqual(["a"]);
});

test("choosing what is chosen already says nothing changed", () => {
  const { selection, changes } = stage("a", "b");
  selection.clear();
  selection.set(["a"]);
  selection.set(["a"]);
  selection.press("a");
  expect(changes()).toBe(1);
});

test("a group is taken whole, a second click goes to one thing in it, and a click elsewhere leaves it", () => {
  const { selection } = pair();
  selection.press("a");
  expect(selection.ids()).toEqual(["a", "b"]);
  expect(selection.units()).toEqual([["a", "b"]]);
  selection.again("b");
  expect(selection.ids()).toEqual(["b"]);
  selection.press("a");
  expect(selection.ids()).toEqual(["a"]);
  selection.press("front");
  selection.press("a");
  expect(selection.ids()).toEqual(["a", "b"]);
});

// Bug it catches: a background picture somebody locked comes along with every dragged box.
test("a dragged box takes what it touches, whole groups too, but nothing that is locked", () => {
  const { selection } = stage({ id: "photo", locked: true }, { id: "a", group: "g" }, { id: "b", group: "g" }, "c");
  selection.around((id) => ["photo", "a"].includes(id));
  expect(selection.ids()).toEqual(["a", "b"]);
  selection.around((id) => id === "c", { keep: selection.ids() });
  expect(selection.ids()).toEqual(["a", "b", "c"]);
  selection.all();
  expect(selection.ids()).toEqual(["a", "b", "c"]);
  selection.press("photo");
  expect(selection.ids()).toEqual(["photo"]);
  expect(selection.units()).toEqual([]);
});

test("Tab goes from the back to the front, a group as one, and has nowhere to go at the ends", () => {
  const { selection } = pair();
  const seen = [];
  while (selection.beside(1)) {
    selection.step(1);
    seen.push(selection.ids().join("+"));
  }
  expect(seen).toEqual(["back", "a+b", "front"]);
  selection.step(1);
  expect(selection.ids()).toEqual(["front"]);
  selection.clear();
  selection.step(-1);
  expect(selection.ids()).toEqual(["front"]);
});

test("Escape goes from one thing in a group to the group, and then to nothing", () => {
  const { selection } = pair();
  selection.press("a");
  selection.again("a");
  selection.leave();
  expect(selection.ids()).toEqual(["a", "b"]);
  selection.leave();
  expect(selection.ids()).toEqual([]);
});

test("for the layer order a group is one while its things lie together, and only until somebody goes into it", () => {
  const { selection } = stage("back", { id: "a", group: "g" }, { id: "b", group: "g" }, "front", { id: "c", group: "g" });
  expect(selection.layers()).toEqual([["back"], ["a", "b"], ["front"], ["c"]]);
  selection.press("a");
  selection.again("a");
  expect(selection.layers()).toEqual([["back"], ["a"], ["b"], ["front"], ["c"]]);
});

// Bug it catches: Delete after a coworker deleted the same thing, or a group that is no longer one.
test("what a coworker takes away or ungroups is not selected as before", () => {
  const { list, selection, changes } = pair();
  selection.press("a");
  selection.again("a");
  const before = changes();
  list.splice(1, 1);
  selection.refresh();
  expect(selection.ids()).toEqual([]);
  expect(changes()).toBe(before + 1);
  selection.refresh();
  expect(changes()).toBe(before + 1);
});
